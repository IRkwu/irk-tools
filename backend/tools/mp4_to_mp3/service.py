from __future__ import annotations

from pathlib import Path

from ...core.config import Settings
from ...core.jobs import ProcessingError, Result, safe_output_name
from .schemas import AudioOptions
from ...shared.ffmpeg import (
    ProgressCallback,
    _find_executable,
    _ignore_progress,
    _run_output,
    _used_names,
    _validate_video_source,
)


def extract_audio(
    source: str | Path,
    original_filename: str | Path,
    options: AudioOptions,
    destination: str | Path,
    settings: Settings | None = None,
    *,
    on_progress: ProgressCallback = _ignore_progress,
) -> Result:
    """Extract the first audio stream from a validated MP4 into an MP3 file."""
    limits = settings or Settings()
    ffmpeg = _find_executable("ffmpeg")
    ffprobe = _find_executable("ffprobe")
    source_path, display_name, metadata, duration = _validate_video_source(
        source,
        original_filename,
        limits,
        ffprobe,
    )
    streams = metadata["streams"]
    if not any(
        isinstance(stream, dict) and stream.get("codec_type") == "audio"
        for stream in streams
    ):
        raise ProcessingError(f"No se encontró una pista de audio en {display_name}.")

    output_dir = Path(destination).resolve()
    output_dir.mkdir(parents=True, exist_ok=True)
    used_names = _used_names(output_dir)
    output_name = safe_output_name(original_filename, "mp3", used_names)
    output = output_dir / output_name
    args = [
        "-nostdin",
        "-y",
        "-v",
        "error",
        "-protocol_whitelist",
        "file,pipe",
        "-f",
        "mov",
        "-i",
        str(source_path),
        "-map",
        "0:a:0",
        "-vn",
        "-c:a",
        "libmp3lame",
    ]
    args += (
        ["-q:a", "2"]
        if options.quality == "vbr"
        else ["-b:a", f"{options.quality}k"]
    )
    args += [str(output)]
    _run_output(
        ffmpeg,
        args,
        limits.video_process_timeout_seconds,
        "extraer el audio de",
        display_name,
        output,
        duration,
        on_progress,
    )
    return Result(output, output.name, "audio/mpeg")
