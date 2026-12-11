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


_MEDIA_TYPES = {"mp3": "audio/mpeg", "m4a": "audio/mp4", "opus": "audio/ogg", "flac": "audio/flac", "wav": "audio/wav"}


def _codec_args(options: AudioOptions, first_audio: dict) -> list[str]:
    if options.format == "mp3":
        if options.quality == "vbr":
            return ["-c:a", "libmp3lame", "-q:a", "2"]
        return ["-c:a", "libmp3lame", "-b:a", f"{options.quality}k"]
    if options.format == "m4a":
        if first_audio.get("codec_name") == "aac":
            return ["-c:a", "copy", "-movflags", "+faststart"]
        return ["-c:a", "aac", "-b:a", f"{options.quality}k", "-movflags", "+faststart"]
    if options.format == "opus":
        return ["-c:a", "libopus", "-b:a", f"{options.quality}k"]
    if options.format == "flac":
        return ["-c:a", "flac"]
    return ["-c:a", "pcm_s16le"]


def extract_audio(
    source: str | Path,
    original_filename: str | Path,
    options: AudioOptions,
    destination: str | Path,
    settings: Settings | None = None,
    *,
    on_progress: ProgressCallback = _ignore_progress,
) -> Result:
    """Extract the first audio stream from a validated video into an MP3, M4A, OPUS, FLAC or WAV file."""
    limits = settings or Settings()
    ffmpeg = _find_executable("ffmpeg")
    ffprobe = _find_executable("ffprobe")
    source_path, display_name, metadata, duration, demuxer = _validate_video_source(
        source,
        original_filename,
        limits,
        ffprobe,
    )
    streams = metadata["streams"]
    first_audio = next(
        (
            stream
            for stream in streams
            if isinstance(stream, dict) and stream.get("codec_type") == "audio"
        ),
        None,
    )
    if first_audio is None:
        raise ProcessingError(f"No se encontró una pista de audio en {display_name}.")

    output_dir = Path(destination).resolve()
    output_dir.mkdir(parents=True, exist_ok=True)
    used_names = _used_names(output_dir)
    output_name = safe_output_name(original_filename, options.format, used_names)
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
        *_codec_args(options, first_audio),
        str(output),
    ]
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
    return Result(output, output.name, _MEDIA_TYPES[options.format])
