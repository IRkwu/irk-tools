from __future__ import annotations

import os
from pathlib import Path
from typing import Any

from ...core.config import Settings
from ...core.jobs import ProcessingError, Result, safe_output_name
from ...shared.ffmpeg import (
    ProgressCallback,
    _execute_ffmpeg,
    _find_executable,
    _ignore_progress,
    _run_output,
    _used_names,
    _validate_video_source,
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
from .schemas import CompressOptions

QUALITY_CRF = {"high": 20, "medium": 24, "low": 28}
AUDIO_KBPS = 128
MIN_VIDEO_BPS = 100_000
_CONTAINER_MARGIN = 0.97
_MIB = 1024**2
_EVEN_PAD = "pad=ceil(iw/2)*2:ceil(ih/2)*2"
_OPERATION = "comprimir el video de"


def video_filters(
    width: int | None,
    height: int | None,
    fps: float | None,
    options: CompressOptions,
) -> str:
    filters: list[str] = []
    if options.resolution != "original" and width and height:
        target = int(options.resolution)
        if min(width, height) > target:
            filters.append(f"scale=w='if(gte(iw,ih),-2,{target})':h='if(gte(iw,ih),{target},-2)'")
    if options.fps != "original" and fps is not None and fps > int(options.fps):
        filters.append(f"fps={options.fps}")
    filters.append(_EVEN_PAD)
    return ",".join(filters)


def video_encode_args(info: dict[str, Any], options: CompressOptions, extension: str = "mp4") -> list[str]:
    return [
        "-vf",
        video_filters(info["width"], info["height"], info["fps"], options),
        *video_encoder_args(extension, "medium"),
        "-pix_fmt",
        "yuv420p",
    ]


def target_video_bitrate(target_mib: float, duration: float, audio_kbps: int) -> int:
    total = target_mib * _MIB * 8 * _CONTAINER_MARGIN / duration
    video = int(total - audio_kbps * 1000)
    if video < MIN_VIDEO_BPS:
        raise ProcessingError(
            "El tamaño objetivo es demasiado chico para la duración del video."
        )
    return video


def _has_audio(metadata: dict[str, Any]) -> bool:
    streams = metadata.get("streams")
    return isinstance(streams, list) and any(
        isinstance(stream, dict) and stream.get("codec_type") == "audio"
        for stream in streams
    )


def _phase(on_progress: ProgressCallback, offset: float, label: str) -> ProgressCallback:
    def report(value: float, detail: str | None = None) -> None:
        on_progress(offset + value / 2, f"{label} · {detail}" if detail else label)

    return report


def _remove_pass_logs(directory: Path, prefix: str) -> None:
    for path in directory.iterdir():
        if not path.name.startswith(prefix):
            continue
        try:
            path.unlink(missing_ok=True)
        except OSError:
            pass


def compress_video(
    source: str | Path,
    original_filename: str | Path,
    options: CompressOptions,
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
    keep_audio = not options.remove_audio and _has_audio(metadata)
    bitrate: int | None = None
    if options.mode == "size":
        if options.target_mib * _MIB >= source_path.stat().st_size:
            raise ProcessingError("El tamaño objetivo debe ser menor que el original.")
        bitrate = target_video_bitrate(
            options.target_mib, duration, AUDIO_KBPS if keep_audio else 0
        )

    extension = video_extension(display_name)
    output_dir = Path(destination).resolve()
    output_dir.mkdir(parents=True, exist_ok=True)
    output_name = safe_output_name(
        f"{Path(display_name).stem}-comprimido.{extension}", extension, _used_names(output_dir)
    )
    output = output_dir / output_name
    source_args = [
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
    ]
    video_args = video_encode_args(info, options, extension)
    audio_args = (
        ["-map", "0:a:0", *audio_encoder_args(extension, AUDIO_KBPS)]
        if keep_audio
        else ["-an"]
    )
    final_args = [*audio_args, *container_args(extension), str(output)]
    timeout = limits.video_process_timeout_seconds

    if bitrate is None:
        args = [
            *source_args,
            *video_args,
            *video_quality_args(extension, QUALITY_CRF[options.quality]),
            *final_args,
        ]
        _run_output(
            ffmpeg, args, timeout, _OPERATION, display_name, output, duration, on_progress
        )
        return Result(output, output.name, VIDEO_MEDIA_TYPES[extension])

    prefix = f".{output.stem}-pass"
    rate_args = ["-b:v", str(bitrate), "-passlogfile", str(output_dir / prefix)]
    try:
        _execute_ffmpeg(
            ffmpeg,
            [*source_args, *video_args, *rate_args, "-pass", "1", "-an", "-f", "null", os.devnull],
            timeout,
            _OPERATION,
            display_name,
            duration,
            _phase(on_progress, 0, "Primera pasada"),
        )
        _run_output(
            ffmpeg,
            [*source_args, *video_args, *rate_args, "-pass", "2", *final_args],
            timeout,
            _OPERATION,
            display_name,
            output,
            duration,
            _phase(on_progress, 50, "Segunda pasada"),
        )
    finally:
        _remove_pass_logs(output_dir, prefix)
    return Result(output, output.name, VIDEO_MEDIA_TYPES[extension])
