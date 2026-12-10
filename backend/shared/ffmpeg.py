from __future__ import annotations

import json
import math
import os
from pathlib import Path
import shutil
import subprocess
import threading
from typing import Any, Callable

from ..core.config import Settings
from ..core.jobs import (
    JOB_CANCELLED_MESSAGE,
    JobCancelledError,
    MissingExecutableError,
    ProcessingError,
    register_job_cancel,
    safe_output_name,
)


_AUDIO_DEMUXERS = {".mp3": "mp3", ".wav": "wav", ".m4a": "mov"}
CONVERT_AUDIO_DEMUXERS = {
    ".mp3": "mp3",
    ".wav": "wav",
    ".m4a": "mov",
    ".flac": "flac",
    ".ogg": "ogg",
    ".opus": "ogg",
    ".aac": "aac",
}
CONVERT_VIDEO_DEMUXERS = {
    ".mp4": "mov",
    ".m4v": "mov",
    ".mov": "mov",
    ".mkv": "matroska",
    ".webm": "matroska",
    ".avi": "avi",
}
_CONVERT_CONTAINERS = {"mov": {"mov", "mp4"}, "matroska": {"matroska", "webm"}, "avi": {"avi"}}

ProgressCallback = Callable[[float, str | None], None]


def _ignore_progress(_value: float, _detail: str | None = None) -> None:
    return None


def _creation_options() -> dict[str, int]:
    if os.name == "nt" and hasattr(subprocess, "CREATE_NO_WINDOW"):
        return {"creationflags": subprocess.CREATE_NO_WINDOW}
    return {}


def _find_executable(name: str) -> str:
    executable = shutil.which(name)
    if executable is None:
        label = "FFmpeg" if name == "ffmpeg" else "FFprobe"
        raise MissingExecutableError(f"No se encontró {label} en PATH.")
    return executable


def _safe_source_name(original_filename: str | Path) -> str:
    return safe_output_name(original_filename, "mp4", set())


def _run_probe(
    path: Path,
    executable: str,
    timeout: float,
    demuxer: str | None = None,
) -> dict[str, Any]:
    args = [
        "-v",
        "error",
        "-show_streams",
        "-show_format",
        "-of",
        "json",
        "-protocol_whitelist",
        "file,pipe",
    ]
    if demuxer is not None:
        args += ["-f", demuxer]
    command = [executable, *args, str(path)]
    try:
        completed = subprocess.run(
            command,
            check=True,
            capture_output=True,
            timeout=timeout,
            **_creation_options(),
        )
    except subprocess.TimeoutExpired as exc:
        raise ProcessingError("FFprobe excedió el tiempo límite.") from exc
    except subprocess.CalledProcessError as exc:
        raise ProcessingError("FFprobe no pudo analizar el archivo.") from exc
    except FileNotFoundError as exc:
        raise MissingExecutableError("No se pudo iniciar FFprobe.") from exc
    except OSError as exc:
        raise ProcessingError("No se pudo iniciar FFprobe.") from exc

    try:
        metadata = json.loads(completed.stdout)
    except (TypeError, ValueError, json.JSONDecodeError) as exc:
        raise ProcessingError("FFprobe devolvió metadatos inválidos.") from exc
    if not isinstance(metadata, dict):
        raise ProcessingError("FFprobe devolvió metadatos inválidos.")
    return metadata


def _media_duration(metadata: dict[str, Any]) -> float:
    format_info = metadata.get("format")
    if not isinstance(format_info, dict):
        raise ProcessingError("El archivo no tiene metadatos de formato válidos.")
    try:
        duration = float(format_info["duration"])
    except (KeyError, TypeError, ValueError, OverflowError) as exc:
        raise ProcessingError("El archivo no tiene una duración válida.") from exc
    if not math.isfinite(duration) or duration <= 0:
        raise ProcessingError("El archivo no tiene una duración válida.")
    return duration


STRIP_METADATA_ARGS = (
    "-map_metadata", "-1",
    "-map_metadata:s", "-1",
    "-map_chapters", "-1",
    "-fflags", "+bitexact",
    "-flags:v", "+bitexact",
    "-flags:a", "+bitexact",
)


def metadata_args(strip: bool) -> list[str]:
    return list(STRIP_METADATA_ARGS) if strip else []


def probe_media(path: str | Path, settings: Settings | None = None) -> dict[str, Any]:
    """Return FFprobe metadata for a local media file, including non-MP4 outputs."""
    limits = settings or Settings()
    source = Path(path).resolve()
    if not source.is_file():
        raise ProcessingError("No se encontró el archivo para analizar.")
    metadata = _run_probe(
        source,
        _find_executable("ffprobe"),
        limits.process_timeout_seconds,
    )
    _media_duration(metadata)
    streams = metadata.get("streams")
    if not isinstance(streams, list):
        raise ProcessingError("FFprobe devolvió una lista de pistas inválida.")
    return metadata


def _validate_video_source(
    source: str | Path,
    original_filename: str | Path,
    settings: Settings,
    ffprobe: str,
) -> tuple[Path, str, dict[str, Any], float]:
    display_name = _safe_source_name(original_filename)
    original_path = str(original_filename).replace("\\", "/")
    if Path(original_path).suffix.casefold() != ".mp4":
        raise ProcessingError(f"El archivo {display_name} debe tener extensión MP4.")

    source_path = Path(source).resolve()
    if not source_path.is_file():
        raise ProcessingError(f"No se encontró el archivo {display_name}.")
    try:
        source_size = source_path.stat().st_size
    except OSError as exc:
        raise ProcessingError(f"No se pudo leer el archivo {display_name}.") from exc
    if source_size > settings.max_video_bytes:
        raise ProcessingError(f"El archivo {display_name} supera el límite permitido.")

    try:
        metadata = _run_probe(
            source_path,
            ffprobe,
            settings.process_timeout_seconds,
            "mov",
        )
        duration = _media_duration(metadata)
    except MissingExecutableError:
        raise
    except ProcessingError as exc:
        raise ProcessingError(f"No se pudo analizar {display_name}: {exc}") from exc

    format_info = metadata.get("format")
    format_name = (
        format_info.get("format_name") if isinstance(format_info, dict) else None
    )
    formats = set(format_name.split(",")) if isinstance(format_name, str) else set()
    if not formats.intersection({"mov", "mp4"}):
        raise ProcessingError(f"El archivo {display_name} no usa un contenedor MP4 válido.")
    streams = metadata.get("streams")
    if not isinstance(streams, list) or not any(
        isinstance(stream, dict) and stream.get("codec_type") == "video"
        for stream in streams
    ):
        raise ProcessingError(f"El archivo {display_name} no contiene una pista de video.")
    return source_path, display_name, metadata, duration


def _validate_audio_source(
    source: str | Path,
    original_filename: str | Path,
    settings: Settings,
    ffprobe: str,
) -> tuple[Path, str, dict[str, Any], float, str]:
    display_name = safe_output_name(original_filename, "mp3", set())
    original_path = str(original_filename).replace("\\", "/")
    demuxer = _AUDIO_DEMUXERS.get(Path(original_path).suffix.casefold())
    if demuxer is None:
        raise ProcessingError(
            f"El archivo {display_name} debe tener extensión MP3, WAV o M4A."
        )

    source_path = Path(source).resolve()
    if not source_path.is_file():
        raise ProcessingError(f"No se encontró el archivo {display_name}.")
    try:
        source_size = source_path.stat().st_size
    except OSError as exc:
        raise ProcessingError(f"No se pudo leer el archivo {display_name}.") from exc
    if source_size > settings.max_audio_bytes:
        raise ProcessingError(f"El archivo {display_name} supera el límite permitido.")

    try:
        metadata = _run_probe(
            source_path,
            ffprobe,
            settings.process_timeout_seconds,
            demuxer,
        )
        duration = _media_duration(metadata)
    except MissingExecutableError:
        raise
    except ProcessingError as exc:
        raise ProcessingError(f"No se pudo analizar {display_name}: {exc}") from exc

    streams = metadata.get("streams")
    if not isinstance(streams, list) or not any(
        isinstance(stream, dict) and stream.get("codec_type") == "audio"
        for stream in streams
    ):
        raise ProcessingError(f"El archivo {display_name} no contiene una pista de audio.")
    return source_path, display_name, metadata, duration, demuxer


def _source_suffix(original_filename: str | Path) -> str:
    return Path(str(original_filename).replace("\\", "/")).suffix.casefold()


def _has_stream(metadata: dict[str, Any], kind: str) -> bool:
    streams = metadata.get("streams")
    return isinstance(streams, list) and any(
        isinstance(stream, dict) and stream.get("codec_type") == kind for stream in streams
    )


def _probed_source(
    source: str | Path,
    display_name: str,
    max_bytes: int,
    settings: Settings,
    ffprobe: str,
    demuxer: str,
) -> tuple[Path, dict[str, Any], float]:
    source_path = Path(source).resolve()
    if not source_path.is_file():
        raise ProcessingError(f"No se encontró el archivo {display_name}.")
    try:
        source_size = source_path.stat().st_size
    except OSError as exc:
        raise ProcessingError(f"No se pudo leer el archivo {display_name}.") from exc
    if source_size > max_bytes:
        raise ProcessingError(f"El archivo {display_name} supera el límite permitido.")
    try:
        metadata = _run_probe(source_path, ffprobe, settings.process_timeout_seconds, demuxer)
        duration = _media_duration(metadata)
    except MissingExecutableError:
        raise
    except ProcessingError as exc:
        raise ProcessingError(f"No se pudo analizar {display_name}: {exc}") from exc
    return source_path, metadata, duration


def validate_convert_audio_source(
    source: str | Path,
    original_filename: str | Path,
    settings: Settings,
    ffprobe: str,
    max_bytes: int,
) -> tuple[Path, str, dict[str, Any], float, str]:
    suffix = _source_suffix(original_filename)
    demuxer = CONVERT_AUDIO_DEMUXERS.get(suffix)
    display_name = safe_output_name(original_filename, suffix[1:] if demuxer else "audio", set())
    if demuxer is None:
        raise ProcessingError(
            f"El archivo {display_name} debe ser MP3, M4A, WAV, FLAC, OGG, OPUS o AAC."
        )
    source_path, metadata, duration = _probed_source(
        source, display_name, max_bytes, settings, ffprobe, demuxer
    )
    if not _has_stream(metadata, "audio"):
        raise ProcessingError(f"El archivo {display_name} no contiene una pista de audio.")
    return source_path, display_name, metadata, duration, demuxer


def validate_convert_video_source(
    source: str | Path,
    original_filename: str | Path,
    settings: Settings,
    ffprobe: str,
) -> tuple[Path, str, dict[str, Any], float, str]:
    suffix = _source_suffix(original_filename)
    demuxer = CONVERT_VIDEO_DEMUXERS.get(suffix)
    display_name = safe_output_name(original_filename, suffix[1:] if demuxer else "video", set())
    if demuxer is None:
        raise ProcessingError(f"No se puede convertir {display_name}. Usa un video MP4, MOV, MKV, WebM o AVI.")
    source_path, metadata, duration = _probed_source(
        source, display_name, settings.max_video_bytes, settings, ffprobe, demuxer
    )
    format_info = metadata.get("format")
    format_name = format_info.get("format_name") if isinstance(format_info, dict) else None
    formats = set(format_name.split(",")) if isinstance(format_name, str) else set()
    if not formats.intersection(_CONVERT_CONTAINERS[demuxer]):
        raise ProcessingError(f"El archivo {display_name} no usa un contenedor válido.")
    if not _has_stream(metadata, "video"):
        raise ProcessingError(f"El archivo {display_name} no contiene una pista de video.")
    return source_path, display_name, metadata, duration, demuxer


def _used_names(destination: Path) -> set[str]:
    return {path.name for path in destination.iterdir()}


def _progress_clock(seconds: float) -> str:
    whole = int(max(seconds, 0))
    hours, remainder = divmod(whole, 3600)
    minutes, rest = divmod(remainder, 60)
    if hours:
        return f"{hours}:{minutes:02}:{rest:02}"
    return f"{minutes:02}:{rest:02}"


def _parse_out_time(line: str) -> float | None:
    key, _separator, value = line.strip().partition("=")
    if key != "out_time_us":
        return None
    try:
        microseconds = int(value)
    except ValueError:
        return None
    return microseconds / 1_000_000 if microseconds >= 0 else None


def _run_ffmpeg_process(
    command: list[str],
    timeout: float,
    on_time: Callable[[float], None],
) -> None:
    process = subprocess.Popen(
        command,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        encoding="ascii",
        errors="replace",
        **_creation_options(),
    )
    timed_out = threading.Event()

    def stop() -> None:
        timed_out.set()
        process.kill()

    cancelled = threading.Event()

    def cancel() -> None:
        cancelled.set()
        process.kill()

    timer = threading.Timer(timeout, stop)
    timer.daemon = True
    try:
        timer.start()
        register_job_cancel(cancel)
        for line in process.stdout:
            seconds = _parse_out_time(line)
            if seconds is not None:
                on_time(seconds)
        return_code = process.wait()
    finally:
        timer.cancel()
        if process.poll() is None:
            process.kill()
            process.wait()
        process.stdout.close()
    if cancelled.is_set() and return_code != 0:
        raise JobCancelledError(JOB_CANCELLED_MESSAGE)
    if timed_out.is_set() and return_code != 0:
        raise subprocess.TimeoutExpired(command, timeout)
    if return_code != 0:
        raise subprocess.CalledProcessError(return_code, command)


def _execute_ffmpeg(
    executable: str,
    args: list[str],
    timeout: float,
    operation: str,
    display_name: str,
    duration: float,
    on_progress: ProgressCallback,
) -> None:
    def report(seconds: float) -> None:
        processed = min(seconds, duration)
        on_progress(
            min(processed / duration * 100, 99.0),
            f"{_progress_clock(processed)} de {_progress_clock(duration)} procesados",
        )

    try:
        _run_ffmpeg_process(
            [executable, "-progress", "pipe:1", "-nostats", *args], timeout, report
        )
    except subprocess.TimeoutExpired as exc:
        raise ProcessingError(
            f"FFmpeg excedió el tiempo límite al {operation} {display_name}."
        ) from exc
    except subprocess.CalledProcessError as exc:
        raise ProcessingError(
            f"No se pudo {operation} {display_name}. Comprueba que el archivo sea válido."
        ) from exc
    except FileNotFoundError as exc:
        raise MissingExecutableError("No se pudo iniciar FFmpeg.") from exc
    except OSError as exc:
        raise ProcessingError(f"No se pudo iniciar FFmpeg al {operation}.") from exc


def _run_output(
    executable: str,
    args: list[str],
    timeout: float,
    operation: str,
    display_name: str,
    output: Path,
    duration: float,
    on_progress: ProgressCallback,
) -> None:
    try:
        _execute_ffmpeg(
            executable, args, timeout, operation, display_name, duration, on_progress
        )
        if not output.is_file() or output.stat().st_size == 0:
            raise ProcessingError(f"FFmpeg no generó el resultado para {display_name}.")
    except Exception:
        try:
            output.unlink(missing_ok=True)
        except OSError:
            pass
        raise
