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
    _validate_audio_source,
)
from ...shared.trim import _validated_trim_range, audio_concat_filter, kept_segments


def trim_audio(
    source: str | Path,
    original_filename: str | Path,
    options: TrimOptions,
    destination: str | Path,
    settings: Settings | None = None,
    *,
    on_progress: ProgressCallback = _ignore_progress,
) -> Result:
    """Transcode a requested time range from MP3, WAV, or M4A into MP3."""
    limits = settings or Settings()
    ffmpeg = _find_executable("ffmpeg")
    ffprobe = _find_executable("ffprobe")
    source_path, display_name, _metadata, duration, demuxer = _validate_audio_source(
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
    trim_name = f"{Path(display_name).stem}-recorte.mp3"
    output_name = safe_output_name(trim_name, "mp3", used_names)
    output = output_dir / output_name
    if segments is None:
        output_seconds = end - start
        args = [
            "-nostdin",
            "-y",
            "-v",
            "error",
            "-ss",
            str(start),
            "-protocol_whitelist",
            "file,pipe",
            "-f",
            demuxer,
            "-i",
            str(source_path),
            "-t",
            str(end - start),
            "-map",
            "0:a:0",
            "-vn",
            "-c:a",
            "libmp3lame",
            "-q:a",
            "2",
            str(output),
        ]
    else:
        output_seconds = sum(last - first for first, last in segments)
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
            audio_concat_filter(segments),
            "-map",
            "[a]",
            "-vn",
            "-c:a",
            "libmp3lame",
            "-q:a",
            "2",
            str(output),
        ]
    _run_output(
        ffmpeg,
        args,
        limits.process_timeout_seconds,
        "recortar el audio de",
        display_name,
        output,
        output_seconds,
        on_progress,
    )
    return Result(output, output.name, "audio/mpeg")
