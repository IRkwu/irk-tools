from __future__ import annotations

from pathlib import Path

from ...core.config import Settings
from ...core.jobs import Result, safe_output_name
from .schemas import TrimOptions
from ...shared.ffmpeg import (
    ProgressCallback,
    _find_executable,
    _ignore_progress,
    _run_output,
    _used_names,
    _validate_video_source,
)
from ...shared.video_output import (
    VIDEO_MEDIA_TYPES,
    audio_encoder_args,
    container_args,
    video_encoder_args,
    video_extension,
    video_quality_args,
)
from ...shared.trim import _validated_trim_range, kept_segments, video_concat_filter


def trim_video(
    source: str | Path,
    original_filename: str | Path,
    options: TrimOptions,
    destination: str | Path,
    settings: Settings | None = None,
    *,
    on_progress: ProgressCallback = _ignore_progress,
) -> Result:
    """Transcode a requested time range from a validated video into the same format."""
    limits = settings or Settings()
    ffmpeg = _find_executable("ffmpeg")
    ffprobe = _find_executable("ffprobe")
    source_path, display_name, metadata, duration, demuxer = _validate_video_source(
        source,
        original_filename,
        limits,
        ffprobe,
    )
    start, end = _validated_trim_range(options, duration, display_name)
    segments = (
        kept_segments(start, end, duration)
        if getattr(options, "mode", "keep") == "delete"
        else None
    )

    output_dir = Path(destination).resolve()
    output_dir.mkdir(parents=True, exist_ok=True)
    used_names = _used_names(output_dir)
    extension = video_extension(display_name)
    trim_name = f"{Path(display_name).stem}-recorte.{extension}"
    output_name = safe_output_name(trim_name, extension, used_names)
    output = output_dir / output_name
    if segments is None:
        output_seconds = end - start
        args = [
            "-nostdin",
            "-y",
            "-v",
            "error",
            "-ss",
            str(options.start),
            "-protocol_whitelist",
            "file,pipe",
            "-f",
            demuxer,
            "-i",
            str(source_path),
            "-t",
            str(end - start),
            "-map",
            "0:v:0",
            "-map",
            "0:a:0?",
            *video_encoder_args(extension, "veryfast"),
            *video_quality_args(extension, 18),
            "-vf",
            "pad=ceil(iw/2)*2:ceil(ih/2)*2",
            "-pix_fmt",
            "yuv420p",
            *audio_encoder_args(extension),
            *container_args(extension),
            str(output),
        ]
    else:
        output_seconds = sum(last - first for first, last in segments)
        has_audio = any(
            isinstance(stream, dict) and stream.get("codec_type") == "audio"
            for stream in metadata.get("streams", [])
        )
        audio_map = ["-map", "[a]", *audio_encoder_args(extension)] if has_audio else []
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
            "-filter_complex",
            video_concat_filter(segments, has_audio),
            "-map",
            "[v]",
            *audio_map,
            *video_encoder_args(extension, "veryfast"),
            *video_quality_args(extension, 18),
            "-pix_fmt",
            "yuv420p",
            *container_args(extension),
            str(output),
        ]
    _run_output(
        ffmpeg,
        args,
        limits.video_process_timeout_seconds,
        "recortar el video de",
        display_name,
        output,
        output_seconds,
        on_progress,
    )
    return Result(output, output.name, VIDEO_MEDIA_TYPES[extension])
