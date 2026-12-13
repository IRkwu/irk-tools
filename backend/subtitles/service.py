from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from ..core.config import Settings
from ..core.jobs import CodedProcessingError, JobCancelledError, ProcessingError, Result, safe_output_name
from ..shared.ffmpeg import (
    ProgressCallback,
    _find_executable,
    _ignore_progress,
    _run_output,
    _validate_video_source,
)
from ..shared.media_info import summarize_media
from .ass import build_ass
from .cues import CueData, Word, normalize_words, segment_words
from .fonts import InstalledFont
from .framing import even, framing_filter, output_size

MAX_DURATION_S = 30 * 60
DURATION_TOLERANCE_S = 0.5
EXPORT_CRF = 18
EXPORT_AUDIO_KBPS = 192
THUMBNAIL_SIDE = 360

TOO_LONG_MESSAGE = "Por ahora admite videos de hasta 30 minutos. Recórtalo primero."
NO_AUDIO_MESSAGE = "Este video no tiene audio para transcribir."
NO_SPEECH_MESSAGE = "No se detectó voz en el video."


@dataclass(frozen=True)
class VideoInfo:
    duration: float
    width: int
    height: int
    audio_codec: str | None
    demuxer: str

    def matches(self, duration: float, width: int, height: int) -> bool:
        return self.same_duration(duration) and (self.width, self.height) == (width, height)

    def same_duration(self, duration: float) -> bool:
        return abs(self.duration - duration) <= DURATION_TOLERANCE_S


def _video_stream(metadata: Mapping[str, Any]) -> Mapping[str, Any]:
    for stream in metadata["streams"]:
        if stream.get("codec_type") == "video" and not stream.get("disposition", {}).get("attached_pic"):
            return stream
    return {}


def _is_sideways(stream: Mapping[str, Any]) -> bool:
    angles = [item.get("rotation") for item in stream.get("side_data_list", [])]
    angles.append(stream.get("tags", {}).get("rotate"))
    for angle in angles:
        try:
            if angle is not None and round(float(angle)) % 180 == 90:
                return True
        except (TypeError, ValueError):
            continue
    return False


def _pixel_ratio(stream: Mapping[str, Any]) -> float:
    top, _, bottom = str(stream.get("sample_aspect_ratio", "")).partition(":")
    try:
        ratio = int(top) / int(bottom)
    except (ValueError, ZeroDivisionError):
        return 1.0
    return ratio if ratio > 0 else 1.0


def inspect_video(source: Path, name: str, settings: Settings) -> VideoInfo:
    _path, _display, metadata, duration, demuxer = _validate_video_source(
        source, name, settings, _find_executable("ffprobe")
    )
    summary = summarize_media(metadata)
    if not summary["width"] or not summary["height"]:
        raise ProcessingError("No se pudieron leer las medidas del video.")
    stream = _video_stream(metadata)
    width, height = summary["width"] * _pixel_ratio(stream), summary["height"]
    if _is_sideways(stream):
        width, height = height, width
    return VideoInfo(duration, even(width), even(height), summary["audio_codec"], demuxer)


def check_transcribable(info: VideoInfo) -> None:
    if info.duration > MAX_DURATION_S:
        raise ProcessingError(TOO_LONG_MESSAGE)
    if info.audio_codec is None:
        raise ProcessingError(NO_AUDIO_MESSAGE)


def _input_args(source: Path, info: VideoInfo) -> list[str]:
    return [
        "-nostdin",
        "-y",
        "-v",
        "error",
        "-protocol_whitelist",
        "file,pipe",
        "-f",
        info.demuxer,
        "-i",
        str(source),
    ]


def extract_audio_track(
    source: Path, name: str, info: VideoInfo, destination: Path, settings: Settings
) -> Path:
    output = destination / "audio.mp3"
    _run_output(
        _find_executable("ffmpeg"),
        [
            *_input_args(source, info),
            "-map",
            "0:a:0",
            "-vn",
            "-af",
            "aresample=async=1:first_pts=0",
            "-c:a",
            "libmp3lame",
            "-q:a",
            "2",
            str(output),
        ],
        settings.process_timeout_seconds,
        "extraer el audio de",
        name,
        output,
        info.duration,
        _ignore_progress,
    )
    return output


def make_thumbnail(
    source: Path, name: str, info: VideoInfo, destination: Path, settings: Settings
) -> Path | None:
    output = destination / "miniatura.jpg"
    scale = THUMBNAIL_SIDE / max(info.width, info.height)
    try:
        _run_output(
            _find_executable("ffmpeg"),
            [
                "-ss",
                f"{info.duration * 0.1:.3f}",
                *_input_args(source, info),
                "-frames:v",
                "1",
                "-vf",
                f"scale={round(info.width * scale)}:{round(info.height * scale)},setsar=1",
                "-q:v",
                "4",
                str(output),
            ],
            settings.process_timeout_seconds,
            "crear la miniatura de",
            name,
            output,
            info.duration,
            _ignore_progress,
        )
    except JobCancelledError:
        raise
    except ProcessingError:
        return None
    return output


def words_from_segments(segments: Iterable[Mapping[str, Any]], duration: float) -> list[Word]:
    words = normalize_words(segment_words(segments), duration)
    if not words:
        raise CodedProcessingError(NO_SPEECH_MESSAGE, "no_speech")
    return words


def _filter_path(path: Path) -> str:
    return path.as_posix().replace(":", "\\:")


def burn_subtitles(
    source: Path,
    source_name: str,
    info: VideoInfo,
    project_name: str,
    cues: Sequence[CueData],
    line_breaks: Sequence[Sequence[int]],
    style: dict[str, Any],
    framing: dict[str, Any],
    font: InstalledFont,
    destination: Path,
    settings: Settings,
    *,
    on_progress: ProgressCallback = _ignore_progress,
) -> Result:
    source_size = (info.width, info.height)
    script = destination / "subtitulos.ass"
    script.write_text(
        build_ass(cues, line_breaks, style, output_size(framing, source_size), font),
        encoding="utf-8",
        newline="\n",
    )
    filters = [
        f"scale={info.width}:{info.height},setsar=1",
        framing_filter(framing, source_size),
        f"ass='{_filter_path(script)}'",
    ]
    output = destination / safe_output_name(f"{project_name}-subtitulado.mp4", "mp4", set())
    if info.audio_codec is None:
        audio = ["-an"]
    elif info.audio_codec == "aac":
        audio = ["-map", "0:a:0", "-c:a", "copy"]
    else:
        audio = ["-map", "0:a:0", "-c:a", "aac", "-b:a", f"{EXPORT_AUDIO_KBPS}k"]
    _run_output(
        _find_executable("ffmpeg"),
        [
            *_input_args(source, info),
            "-map",
            "0:V:0",
            *audio,
            "-vf",
            ",".join(part for part in filters if part),
            "-c:v",
            "libx264",
            "-preset",
            "medium",
            "-crf",
            str(EXPORT_CRF),
            "-pix_fmt",
            "yuv420p",
            "-movflags",
            "+faststart",
            str(output),
        ],
        settings.video_process_timeout_seconds,
        "quemar los subtítulos de",
        source_name,
        output,
        info.duration,
        on_progress,
    )
    return Result(output, output.name, "video/mp4")
