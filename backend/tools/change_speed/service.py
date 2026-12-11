from __future__ import annotations

from pathlib import Path

from ...core.config import Settings
from ...core.jobs import Result, safe_output_name
from ...shared.audio_output import AUDIO_MEDIA_TYPES, audio_codec_args
from ...shared.ffmpeg import (
    ProgressCallback,
    _find_executable,
    _has_stream,
    _ignore_progress,
    _run_output,
    _used_names,
    _validate_video_source,
    validate_convert_audio_source,
)
from ...shared.media_info import summarize_media
from ...shared.video_output import (
    VIDEO_MEDIA_TYPES,
    audio_encoder_args,
    container_args,
    video_encoder_args,
    video_extension,
    video_quality_args,
)
from .schemas import SpeedAudioOptions, SpeedOptions

CRF = 20
AUDIO_KBPS = 128
DEFAULT_SAMPLE_RATE = 48000
_EVEN_PAD = "pad=ceil(iw/2)*2:ceil(ih/2)*2"
_OPERATION = "cambiar la velocidad de"


def _number(value: float) -> str:
    return f"{value:.6f}".rstrip("0").rstrip(".")


def atempo_chain(speed: float) -> str:
    factors: list[float] = []
    remaining = speed
    while remaining > 2:
        factors.append(2.0)
        remaining /= 2
    while remaining < 0.5:
        factors.append(0.5)
        remaining /= 0.5
    factors.append(remaining)
    return ",".join(f"atempo={_number(factor)}" for factor in factors)


def audio_filter(speed: float, mode: str, sample_rate: int | None) -> str | None:
    if mode == "none":
        return None
    if mode == "keep":
        return atempo_chain(speed)
    rate = sample_rate or DEFAULT_SAMPLE_RATE
    return f"asetrate={round(rate * speed)},aresample={rate}"


def video_filter(speed: float, fps: float | None) -> str:
    filters = [f"setpts=PTS/{_number(speed)}"]
    if fps:
        filters.append(f"fps={_number(fps)}")
    filters.append(_EVEN_PAD)
    return ",".join(filters)


def speed_label(speed: float) -> str:
    return _number(round(speed, 2))


def speed_output_name(stem: str, speed: float, extension: str = "mp4") -> str:
    return f"{stem}-{speed_label(speed)}x.{extension}"


def change_speed(
    source: str | Path,
    original_filename: str | Path,
    options: SpeedOptions,
    destination: str | Path,
    settings: Settings | None = None,
    *,
    on_progress: ProgressCallback = _ignore_progress,
) -> Result:
    limits = settings or Settings()
    ffmpeg = _find_executable("ffmpeg")
    ffprobe = _find_executable("ffprobe")
    source_path, display_name, metadata, duration, demuxer = _validate_video_source(
        source,
        original_filename,
        limits,
        ffprobe,
    )
    info = summarize_media(metadata)
    audio = (
        audio_filter(options.speed, options.audio, info["sample_rate"])
        if _has_stream(metadata, "audio")
        else None
    )
    output_dir = Path(destination).resolve()
    output_dir.mkdir(parents=True, exist_ok=True)
    extension = video_extension(display_name)
    output_name = safe_output_name(
        speed_output_name(Path(display_name).stem, options.speed, extension),
        extension,
        _used_names(output_dir),
    )
    output = output_dir / output_name
    audio_args = (
        ["-map", "0:a:0", "-af", audio, *audio_encoder_args(extension, AUDIO_KBPS)]
        if audio
        else ["-an"]
    )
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
        "0:v:0",
        "-vf",
        video_filter(options.speed, info["fps"]),
        *video_encoder_args(extension, "veryfast"),
        *video_quality_args(extension, CRF),
        "-pix_fmt",
        "yuv420p",
        *audio_args,
        *container_args(extension),
        str(output),
    ]
    _run_output(
        ffmpeg,
        args,
        limits.video_process_timeout_seconds,
        _OPERATION,
        display_name,
        output,
        duration / options.speed,
        on_progress,
    )
    return Result(output, output.name, VIDEO_MEDIA_TYPES[extension])


def change_audio_speed(
    source: str | Path,
    original_filename: str | Path,
    options: SpeedAudioOptions,
    destination: str | Path,
    settings: Settings | None = None,
    *,
    on_progress: ProgressCallback = _ignore_progress,
) -> Result:
    limits = settings or Settings()
    ffmpeg = _find_executable("ffmpeg")
    ffprobe = _find_executable("ffprobe")
    source_path, display_name, metadata, duration, demuxer = validate_convert_audio_source(
        source, original_filename, limits, ffprobe, limits.max_audio_bytes
    )
    extension = Path(display_name).suffix[1:]
    info = summarize_media(metadata)
    output_dir = Path(destination).resolve()
    output_dir.mkdir(parents=True, exist_ok=True)
    output_name = safe_output_name(
        speed_output_name(Path(display_name).stem, options.speed, extension),
        extension,
        _used_names(output_dir),
    )
    output = output_dir / output_name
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
        "-af",
        audio_filter(options.speed, options.audio, info["sample_rate"]),
        *audio_codec_args(extension),
        str(output),
    ]
    _run_output(
        ffmpeg,
        args,
        limits.video_process_timeout_seconds,
        _OPERATION,
        display_name,
        output,
        duration / options.speed,
        on_progress,
    )
    return Result(output, output.name, AUDIO_MEDIA_TYPES[extension])
