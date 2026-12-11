from __future__ import annotations

from pathlib import Path
from typing import Any
from zipfile import ZIP_STORED, ZipFile

from ...core.config import Settings
from ...core.jobs import Result, safe_output_name
from ...shared.ffmpeg import (
    ProgressCallback,
    _find_executable,
    _ignore_progress,
    _progress_clock,
    _run_output,
    _used_names,
    metadata_args,
    validate_convert_audio_source,
)
from .schemas import ConvertAudioOptions

MEDIA_TYPES = {
    "mp3": "audio/mpeg",
    "m4a": "audio/mp4",
    "opus": "audio/ogg",
    "flac": "audio/flac",
    "wav": "audio/wav",
    "ogg": "audio/ogg",
    "aac": "audio/aac",
}
ARCHIVE_NAME = "audios.zip"
_CHANNELS = {"mono": ["-ac", "1"], "stereo": ["-ac", "2"]}


def codec_args(options: ConvertAudioOptions, source_codec: str | None) -> list[str]:
    if options.format == "mp3":
        if options.quality == "vbr":
            return ["-c:a", "libmp3lame", "-q:a", "2"]
        return ["-c:a", "libmp3lame", "-b:a", f"{options.quality}k"]
    if options.format == "m4a":
        if source_codec == "aac" and options.channels == "original":
            return ["-c:a", "copy", "-movflags", "+faststart"]
        return ["-c:a", "aac", "-b:a", f"{options.quality}k", "-movflags", "+faststart"]
    if options.format == "opus":
        return ["-c:a", "libopus", "-b:a", f"{options.quality}k"]
    if options.format == "flac":
        return ["-c:a", "flac"]
    return ["-c:a", "pcm_s16le"]


def channel_args(options: ConvertAudioOptions) -> list[str]:
    return _CHANNELS.get(options.channels, [])


def same_format_args(extension: str) -> list[str]:
    return ["-c:a", "copy", *(["-movflags", "+faststart"] if extension == "m4a" else [])]


def _first_audio_codec(metadata: dict[str, Any]) -> str | None:
    for stream in metadata.get("streams") or []:
        if isinstance(stream, dict) and stream.get("codec_type") == "audio":
            name = stream.get("codec_name")
            return name if isinstance(name, str) else None
    return None


def _batch_progress(
    on_progress: ProgressCallback,
    offset: float,
    length: float,
    total: float,
    number: int,
    count: int,
) -> ProgressCallback:
    def report(value: float, _detail: str | None = None) -> None:
        processed = length * value / 100
        clock = f"{_progress_clock(processed)} de {_progress_clock(length)} procesados"
        detail = clock if count == 1 else f"Audio {number} de {count} · {clock}"
        on_progress(min((offset + processed) / total * 100, 99.0), detail)

    return report


def convert_audios(
    entries: list[tuple[Path, str]],
    options: ConvertAudioOptions,
    destination: str | Path,
    settings: Settings | None = None,
    *,
    on_progress: ProgressCallback = _ignore_progress,
) -> Result:
    """Convert one or more audio files to the requested format, zipping batches."""
    limits = settings or Settings()
    ffmpeg = _find_executable("ffmpeg")
    ffprobe = _find_executable("ffprobe")
    sources = [
        validate_convert_audio_source(source, name, limits, ffprobe, limits.max_convert_audio_bytes)
        for source, name in entries
    ]
    output_dir = Path(destination).resolve()
    output_dir.mkdir(parents=True, exist_ok=True)
    work_dir = output_dir if len(sources) == 1 else output_dir / "audios"
    work_dir.mkdir(exist_ok=True)
    used_names = _used_names(work_dir)
    total = sum(source[3] for source in sources)
    done = 0.0
    outputs: list[Path] = []
    for number, (source_path, display_name, metadata, duration, demuxer) in enumerate(sources, start=1):
        extension = Path(display_name).suffix[1:] if options.format == "same" else options.format
        output = work_dir / safe_output_name(display_name, extension, used_names)
        encoding = (
            same_format_args(extension)
            if options.format == "same"
            else [*codec_args(options, _first_audio_codec(metadata)), *channel_args(options)]
        )
        args = [
            "-nostdin", "-y", "-v", "error",
            "-protocol_whitelist", "file,pipe",
            "-f", demuxer, "-i", str(source_path),
            "-map", "0:a:0", "-vn",
            *encoding,
            *metadata_args(options.strip_metadata),
            str(output),
        ]
        _run_output(
            ffmpeg,
            args,
            limits.process_timeout_seconds,
            "convertir",
            display_name,
            output,
            duration,
            _batch_progress(on_progress, done, duration, total, number, len(sources)),
        )
        outputs.append(output)
        done += duration
    if len(outputs) == 1:
        return Result(outputs[0], outputs[0].name, MEDIA_TYPES[outputs[0].suffix[1:]])
    archive_path = output_dir / ARCHIVE_NAME
    with ZipFile(archive_path, "w", compression=ZIP_STORED) as archive:
        for output in outputs:
            archive.write(output, output.name)
    for output in outputs:
        output.unlink(missing_ok=True)
    work_dir.rmdir()
    return Result(archive_path, archive_path.name, "application/zip")
