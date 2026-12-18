from __future__ import annotations

from collections.abc import Callable
import json
import math
import os
from pathlib import Path
import shutil
import subprocess
import threading

from ...core.config import Settings
from ...core.jobs import (
    CodedProcessingError,
    JobCancelledError,
    MissingExecutableError,
    ProcessingError,
    Result,
    safe_output_name,
)
from ...shared.ffmpeg import (
    CONVERT_AUDIO_DEMUXERS,
    CONVERT_VIDEO_DEMUXERS,
    NoAudioTrackError,
    _creation_options,
    _find_executable,
    _ignore_progress,
    _run_output,
    validate_audio_or_video_source,
)
from .schemas import TranscribeOptions


WORKER_PATH = Path(__file__).with_name("worker.py")
MISSING_WHISPER_MESSAGE = "No se encontró Whisper. Conecta el disco E y reinicia irk-tools."
NO_SPEECH_MESSAGE = "No se detectó voz en el audio."
MODEL_NAMES = {"small": "small", "base": "base", "turbo": "large-v3-turbo"}
ERROR_MESSAGES = {
    "gpu_memory": "La GPU se quedó sin memoria. Cierra Ollama u otra app que la esté usando, o continúa con CPU.",
    "gpu_unavailable": "No se pudo usar la GPU. Puedes continuar con CPU.",
    "model_missing": "El modelo elegido no está instalado.",
    "audio_invalid": "No se pudo leer el audio. Comprueba que el archivo sea válido.",
    "internal": "No se pudo completar la transcripción.",
}

Segment = dict[str, object]


def whisper_available() -> bool:
    return shutil.which("whisper-py") is not None


def launcher_command() -> list[str]:
    launcher = shutil.which("whisper-py")
    if launcher is None:
        raise MissingExecutableError(MISSING_WHISPER_MESSAGE)
    return [launcher]


def format_srt_time(seconds: float) -> str:
    total_ms = round(max(seconds, 0) * 1000)
    hours, remainder = divmod(total_ms, 3_600_000)
    minutes, remainder = divmod(remainder, 60_000)
    whole_seconds, milliseconds = divmod(remainder, 1000)
    return f"{hours:02}:{minutes:02}:{whole_seconds:02},{milliseconds:03}"


def format_txt(segments: list[Segment]) -> str:
    return "".join(f"{segment['text']}\n" for segment in segments)


def format_srt(segments: list[Segment]) -> str:
    blocks = [
        f"{index}\n{format_srt_time(float(segment['start']))} --> "
        f"{format_srt_time(float(segment['end']))}\n{segment['text']}\n"
        for index, segment in enumerate(segments, start=1)
    ]
    return "\n".join(blocks)


def _parse_event(line: str) -> dict[str, object] | None:
    try:
        event = json.loads(line)
    except json.JSONDecodeError:
        return None
    return event if isinstance(event, dict) else None


def _is_time(value: object) -> bool:
    return (
        isinstance(value, (int, float))
        and not isinstance(value, bool)
        and math.isfinite(value)
    )


def _parse_words(value: object) -> list[list[object]] | None:
    if not isinstance(value, list) or not value:
        return None
    words: list[list[object]] = []
    for item in value:
        if not isinstance(item, list) or len(item) != 3:
            return None
        text, start, end = item
        if not isinstance(text, str) or not text.strip():
            return None
        if not _is_time(start) or not _is_time(end) or start > end:
            return None
        words.append([text.strip(), float(start), float(end)])
    return words


def _parse_segment(event: dict[str, object]) -> Segment | None:
    start = event.get("start")
    end = event.get("end")
    text = event.get("text")
    if not isinstance(start, (int, float)) or not isinstance(end, (int, float)):
        return None
    if not math.isfinite(start) or not math.isfinite(end) or not isinstance(text, str):
        return None
    clean_text = text.strip()
    if not clean_text:
        return None
    segment: Segment = {"start": float(start), "end": float(end), "text": clean_text}
    words = _parse_words(event.get("words"))
    if words:
        segment["words"] = words
    return segment


def _stop_process(process: subprocess.Popen[str]) -> None:
    if process.poll() is not None:
        return
    if os.name == "nt":
        try:
            subprocess.run(
                ["taskkill", "/PID", str(process.pid), "/T", "/F"],
                capture_output=True,
                timeout=15,
                **_creation_options(),
            )
        except (OSError, subprocess.SubprocessError):
            pass
    if process.poll() is None:
        try:
            process.kill()
        except OSError:
            pass


def _write_outputs(
    segments: list[Segment],
    original_filename: str | Path,
    output_dir: Path,
    metadata: dict[str, object],
) -> Result:
    used_names = {path.name for path in output_dir.iterdir()}
    txt_name = safe_output_name(original_filename, "txt", used_names)
    srt_name = safe_output_name(original_filename, "srt", used_names)
    txt_path = output_dir / txt_name
    srt_path = output_dir / srt_name
    txt_path.write_text(format_txt(segments), encoding="utf-8", newline="\n")
    srt_path.write_text(format_srt(segments), encoding="utf-8", newline="\n")
    txt_result = Result(txt_path, txt_name, "text/plain")
    srt_result = Result(srt_path, srt_name, "application/x-subrip")
    return Result(
        txt_path,
        txt_name,
        "text/plain",
        alternates={"txt": txt_result, "srt": srt_result},
        message=None if segments else NO_SPEECH_MESSAGE,
        metadata=metadata,
    )


TRANSCRIBE_SUFFIXES = set(CONVERT_AUDIO_DEMUXERS) | set(CONVERT_VIDEO_DEMUXERS)
TRANSCRIBE_EXTENSION_ERROR = "Usa un audio MP3, WAV, M4A, FLAC, OGG, OPUS o AAC, o un video MP4, MOV, MKV, WebM o AVI."


def _convert_to_mp3(
    source_path: Path, demuxer: str, display_name: str, output_dir: Path, limits: Settings, duration: float
) -> Path:
    output = output_dir / "audio.mp3"
    is_video = Path(display_name).suffix.casefold() in CONVERT_VIDEO_DEMUXERS
    timeout = limits.video_process_timeout_seconds if is_video else limits.process_timeout_seconds
    args = [
        "-nostdin",
        "-y",
        "-v",
        "error",
        "-protocol_whitelist",
        "file,pipe",
        "-f",
        demuxer,
        "-i",
        str(source_path),
        "-map",
        "0:a:0",
        "-vn",
        "-c:a",
        "libmp3lame",
        "-q:a",
        "2",
        str(output),
    ]
    _run_output(
        _find_executable("ffmpeg"),
        args,
        timeout,
        "convertir a MP3 el audio de",
        display_name,
        output,
        duration,
        _ignore_progress,
    )
    return output


def transcribe_audio(
    source: str | Path,
    original_filename: str | Path,
    options: TranscribeOptions,
    destination: str | Path,
    settings: Settings | None = None,
    *,
    on_progress: Callable[[float], None] = lambda _progress: None,
    on_segment: Callable[[Segment], None] = lambda _segment: None,
    register_cancel: Callable[[Callable[[], None]], None] = lambda _cancel: None,
    hotwords: str = "",
) -> Result:
    limits = settings or Settings()
    command = launcher_command()
    ffprobe = _find_executable("ffprobe")
    try:
        source_path, display_name, _metadata, probed_duration, demuxer = validate_audio_or_video_source(
            source, original_filename, limits, ffprobe
        )
    except (MissingExecutableError, NoAudioTrackError):
        raise
    except ProcessingError as exc:
        raise CodedProcessingError(ERROR_MESSAGES["audio_invalid"], "audio_invalid") from exc
    if Path(str(original_filename).replace("\\", "/")).suffix.casefold() not in TRANSCRIBE_SUFFIXES:
        raise ProcessingError(TRANSCRIBE_EXTENSION_ERROR)

    output_dir = Path(destination).resolve()
    output_dir.mkdir(parents=True, exist_ok=True)
    if demuxer != "mp3":
        source_path = _convert_to_mp3(source_path, demuxer, display_name, output_dir, limits, probed_duration)
    request_path = output_dir / "request.json"
    request_path.write_text(
        json.dumps(
            {
                "audio": str(source_path),
                "model": MODEL_NAMES[options.model],
                "language": None if options.language == "auto" else options.language,
                "skip_silence": options.skip_silence,
                "device": options.device,
                **({"hotwords": hotwords} if hotwords else {}),
            },
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )
    environment = {**os.environ, "PYTHONUTF8": "1", "PYTHONIOENCODING": "utf-8"}
    stop_lock = threading.Lock()
    stop_reason: list[str] = []
    segments: list[Segment] = []
    error_code: str | None = None
    finished = False
    duration = probed_duration
    detected_language = options.language

    with (output_dir / "worker.log").open("wb") as log:
        try:
            process = subprocess.Popen(
                [*command, "-P", str(WORKER_PATH), str(request_path)],
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=log,
                encoding="utf-8",
                errors="replace",
                bufsize=1,
                cwd=str(output_dir),
                env=environment,
                **_creation_options(),
            )
        except OSError as exc:
            raise MissingExecutableError(MISSING_WHISPER_MESSAGE) from exc

        def request_stop(reason: str) -> None:
            with stop_lock:
                if not stop_reason:
                    stop_reason.append(reason)
            _stop_process(process)

        timer = threading.Timer(
            limits.transcribe_timeout_seconds, request_stop, args=("timeout",)
        )
        timer.daemon = True
        timer.start()
        try:
            register_cancel(lambda: request_stop("cancelled"))
            assert process.stdout is not None
            for line in process.stdout:
                event = _parse_event(line)
                if event is None:
                    continue
                kind = event.get("type")
                if kind == "started":
                    reported = event.get("duration")
                    if isinstance(reported, (int, float)) and math.isfinite(reported) and reported > 0:
                        duration = float(reported)
                    language = event.get("language")
                    if isinstance(language, str) and language:
                        detected_language = language
                    on_progress(0.0)
                elif kind == "segment":
                    segment = _parse_segment(event)
                    if segment is not None:
                        segments.append(segment)
                        on_segment(segment)
                        on_progress(min(float(segment["end"]) / duration * 100, 99.0))
                elif kind == "error":
                    code = event.get("code")
                    error_code = code if code in ERROR_MESSAGES else "internal"
                elif kind == "done":
                    finished = True
            return_code = process.wait()
        finally:
            timer.cancel()
            if process.poll() is None:
                _stop_process(process)
                process.wait()
            if process.stdout is not None:
                process.stdout.close()

    if stop_reason and stop_reason[0] == "cancelled":
        raise JobCancelledError()
    if stop_reason and stop_reason[0] == "timeout":
        raise ProcessingError("La transcripción superó el límite de 6 horas.")
    if error_code is not None:
        raise CodedProcessingError(ERROR_MESSAGES[error_code], error_code)
    if not finished or return_code != 0:
        code = "gpu_unavailable" if options.device == "gpu" else "internal"
        raise CodedProcessingError(ERROR_MESSAGES[code], code)
    metadata: dict[str, object] = {
        "audio_path": str(source_path),
        "source_name": str(original_filename).replace("\\", "/").rsplit("/", 1)[-1],
        "language": detected_language,
        "model": options.model,
        "device": options.device,
        "duration": duration,
    }
    return _write_outputs(segments, original_filename, output_dir, metadata)
