from __future__ import annotations

from pathlib import Path
from typing import Any

from ...core.config import Settings
from ...core.jobs import Result, safe_output_name
from ...shared.ffmpeg import (
    ProgressCallback,
    _find_executable,
    _ignore_progress,
    _run_output,
    _used_names,
    metadata_args,
    validate_convert_video_source,
)
from .schemas import ConvertVideoOptions

MEDIA_TYPES = {
    "mp4": "video/mp4",
    "webm": "video/webm",
    "mov": "video/quicktime",
    "mkv": "video/x-matroska",
    "m4v": "video/mp4",
    "avi": "video/x-msvideo",
}
H264_CRF = {"high": 20, "medium": 24}
VP9_CRF = {"high": 31, "medium": 36}
FALLBACK_MESSAGE = "Se recodificó en calidad Alta: el video no se podía copiar sin recodificar."
_EVEN_PAD = "pad=ceil(iw/2)*2:ceil(ih/2)*2"
_COPY_RULES = {
    "mp4": ({"h264", "hevc"}, {"aac", "mp3"}),
    "mov": ({"h264", "hevc"}, {"aac", "mp3"}),
    "webm": ({"vp8", "vp9", "av1"}, {"opus", "vorbis"}),
}


def can_copy(format: str, video_codec: str | None, audio_codecs: list[str]) -> bool:
    if format == "mkv":
        return True
    videos, audios = _COPY_RULES[format]
    return video_codec in videos and all(codec in audios for codec in audio_codecs)


def stream_codecs(metadata: dict[str, Any]) -> tuple[str | None, list[str]]:
    video_codec: str | None = None
    audio_codecs: list[str] = []
    for stream in metadata.get("streams") or []:
        if not isinstance(stream, dict):
            continue
        name = stream.get("codec_name")
        if not isinstance(name, str) or not name:
            continue
        disposition = stream.get("disposition")
        cover = isinstance(disposition, dict) and disposition.get("attached_pic") == 1
        if stream.get("codec_type") == "video" and video_codec is None and not cover:
            video_codec = name
        elif stream.get("codec_type") == "audio":
            audio_codecs.append(name)
    return video_codec, audio_codecs


def codec_arguments(
    format: str,
    quality: str,
    copying: bool,
    video_codec: str | None,
    subtitles: bool,
) -> list[str]:
    keep_subtitles = format == "mkv" and subtitles
    maps = ["-map", "0:v:0", "-map", "0:a?", *(["-map", "0:s?"] if keep_subtitles else [])]
    if copying:
        args = [*maps, "-c", "copy"]
    elif format == "webm":
        args = [
            *maps, "-vf", _EVEN_PAD,
            "-c:v", "libvpx-vp9", "-crf", str(VP9_CRF[quality]), "-b:v", "0", "-row-mt", "1",
            "-pix_fmt", "yuv420p", "-c:a", "libopus", "-b:a", "128k",
        ]
    else:
        args = [
            *maps, *(["-c:s", "copy"] if keep_subtitles else []), "-vf", _EVEN_PAD,
            "-c:v", "libx264", "-preset", "medium", "-crf", str(H264_CRF[quality]),
            "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k",
        ]
    if format in {"mp4", "mov"}:
        args += ["-movflags", "+faststart"]
        if copying and video_codec == "hevc":
            args += ["-tag:v", "hvc1"]
    return args


_FASTSTART = {"mp4", "m4v", "mov"}


_FONT_TYPES = ("font/", "application/x-truetype-font", "application/x-font", "application/font", "application/vnd.ms-opentype")


def font_attachments(metadata: dict[str, Any]) -> list[tuple[int, str, str]]:
    fonts: list[tuple[int, str, str]] = []
    for stream in metadata.get("streams") or []:
        if not isinstance(stream, dict) or stream.get("codec_type") != "attachment":
            continue
        index = stream.get("index")
        tags = stream.get("tags")
        if not isinstance(index, int) or not isinstance(tags, dict):
            continue
        lowered = {str(key).casefold(): value for key, value in tags.items()}
        raw_filename = lowered.get("filename")
        filename = raw_filename.replace("/", "\\").rsplit("\\", 1)[-1] if isinstance(raw_filename, str) else ""
        mimetype = lowered.get("mimetype")
        if (
            filename
            and isinstance(mimetype, str)
            and mimetype.casefold().startswith(_FONT_TYPES)
        ):
            fonts.append((index, filename, mimetype.split(";", 1)[0].strip()))
    return fonts


def same_format_arguments(extension: str, fonts: list[tuple[int, str, str]] | None = None) -> list[str]:
    fonts = fonts or [] if extension == "mkv" else []
    args = ["-map", "0:V", "-map", "0:a?", "-map", "0:s?"]
    for index, _filename, _mimetype in fonts:
        args += ["-map", f"0:{index}"]
    args += ["-c", "copy"]
    for position, (_index, filename, mimetype) in enumerate(fonts):
        args += [f"-metadata:s:t:{position}", f"filename={filename}"]
        args += [f"-metadata:s:t:{position}", f"mimetype={mimetype}"]
    if extension in _FASTSTART:
        args += ["-movflags", "+faststart"]
    return args


def convert_video(
    source: str | Path,
    original_filename: str | Path,
    options: ConvertVideoOptions,
    destination: str | Path,
    settings: Settings | None = None,
    *,
    on_progress: ProgressCallback = _ignore_progress,
) -> Result:
    """Convert a video to MP4, WebM, MOV or MKV, copying the streams when they fit."""
    limits = settings or Settings()
    ffmpeg = _find_executable("ffmpeg")
    ffprobe = _find_executable("ffprobe")
    source_path, display_name, metadata, duration, demuxer = validate_convert_video_source(
        source, original_filename, limits, ffprobe
    )
    video_codec, audio_codecs = stream_codecs(metadata)
    same = options.format == "same"
    extension = Path(display_name).suffix[1:] if same else options.format
    copying = not same and options.quality == "copy" and can_copy(options.format, video_codec, audio_codecs)
    quality = "high" if options.quality == "copy" else options.quality
    output_dir = Path(destination).resolve()
    output_dir.mkdir(parents=True, exist_ok=True)
    output = output_dir / safe_output_name(display_name, extension, _used_names(output_dir))
    encoding = (
        same_format_arguments(extension, font_attachments(metadata))
        if same
        else codec_arguments(options.format, quality, copying, video_codec, demuxer == "matroska")
    )
    args = [
        "-nostdin", "-y", "-v", "error",
        "-protocol_whitelist", "file,pipe",
        "-f", demuxer, "-i", str(source_path),
        *encoding,
        *metadata_args(options.strip_metadata),
        str(output),
    ]
    _run_output(
        ffmpeg,
        args,
        limits.video_process_timeout_seconds,
        "convertir el video",
        display_name,
        output,
        duration,
        on_progress,
    )
    message = FALLBACK_MESSAGE if not same and options.quality == "copy" and not copying else None
    return Result(output, output.name, MEDIA_TYPES[extension], message=message)
