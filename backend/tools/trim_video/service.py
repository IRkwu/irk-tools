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
from ...shared.trim import _validated_trim_range


def trim_video(
    source: str | Path,
    original_filename: str | Path,
    options: TrimOptions,
    destination: str | Path,
    settings: Settings | None = None,
    *,
    on_progress: ProgressCallback = _ignore_progress,
) -> Result:
    """Transcode a requested time range from a validated MP4 into MP4."""
    limits = settings or Settings()
    ffmpeg = _find_executable("ffmpeg")
    ffprobe = _find_executable("ffprobe")
    source_path, display_name, _metadata, duration = _validate_video_source(
        source,
        original_filename,
        limits,
        ffprobe,
    )
    start, end = _validated_trim_range(options, duration, display_name)

    output_dir = Path(destination).resolve()
    output_dir.mkdir(parents=True, exist_ok=True)
    used_names = _used_names(output_dir)
    trim_name = f"{Path(display_name).stem}-recorte.mp4"
    output_name = safe_output_name(trim_name, "mp4", used_names)
    output = output_dir / output_name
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
        "mov",
        "-i",
        str(source_path),
        "-t",
        str(end - start),
        "-map",
        "0:v:0",
        "-map",
        "0:a:0?",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "18",
        "-vf",
        "pad=ceil(iw/2)*2:ceil(ih/2)*2",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-movflags",
        "+faststart",
        str(output),
    ]
    _run_output(
        ffmpeg,
        args,
        limits.video_process_timeout_seconds,
        "recortar el video de",
        display_name,
        output,
        end - start,
        on_progress,
    )
    return Result(output, output.name, "video/mp4")
