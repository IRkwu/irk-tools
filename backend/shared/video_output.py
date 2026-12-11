from __future__ import annotations

from pathlib import Path

VIDEO_MEDIA_TYPES = {
    "mp4": "video/mp4",
    "m4v": "video/mp4",
    "mov": "video/quicktime",
    "mkv": "video/x-matroska",
    "webm": "video/webm",
    "avi": "video/x-msvideo",
}
VP9_CRF = {18: 28, 20: 31, 24: 36, 28: 41}
VP9_CPU_USED = {"veryfast": "5", "medium": "2"}
OPUS_KBPS = 128
_FASTSTART = {"mp4", "m4v", "mov"}


def video_extension(name: str | Path) -> str:
    return Path(str(name).replace("\\", "/")).suffix[1:].casefold()


def video_encoder_args(extension: str, preset: str) -> list[str]:
    if extension == "webm":
        return ["-c:v", "libvpx-vp9", "-deadline", "good", "-cpu-used", VP9_CPU_USED[preset], "-row-mt", "1"]
    return ["-c:v", "libx264", "-preset", preset]


def video_quality_args(extension: str, crf: int) -> list[str]:
    if extension == "webm":
        return ["-crf", str(VP9_CRF[crf]), "-b:v", "0"]
    return ["-crf", str(crf)]


def audio_encoder_args(extension: str, kbps: int | None = None) -> list[str]:
    bitrate = ["-b:a", f"{kbps}k"] if kbps else []
    if extension == "webm":
        return ["-c:a", "libopus", "-b:a", f"{kbps or OPUS_KBPS}k"]
    if extension == "avi":
        return ["-c:a", "libmp3lame", *(bitrate or ["-q:a", "2"])]
    return ["-c:a", "aac", *bitrate]


def container_args(extension: str) -> list[str]:
    return ["-movflags", "+faststart"] if extension in _FASTSTART else []
