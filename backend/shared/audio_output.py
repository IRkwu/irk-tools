from __future__ import annotations

AUDIO_MEDIA_TYPES = {
    "mp3": "audio/mpeg",
    "m4a": "audio/mp4",
    "aac": "audio/aac",
    "flac": "audio/flac",
    "wav": "audio/wav",
    "ogg": "audio/ogg",
    "opus": "audio/ogg",
}
MP3_VBR_QUALITY = "2"
AAC_KBPS = 192
OPUS_KBPS = 160


def audio_codec_args(extension: str) -> list[str]:
    if extension == "mp3":
        return ["-c:a", "libmp3lame", "-q:a", MP3_VBR_QUALITY]
    if extension == "m4a":
        return ["-c:a", "aac", "-b:a", f"{AAC_KBPS}k", "-movflags", "+faststart"]
    if extension == "aac":
        return ["-c:a", "aac", "-b:a", f"{AAC_KBPS}k"]
    if extension in ("ogg", "opus"):
        return ["-c:a", "libopus", "-b:a", f"{OPUS_KBPS}k"]
    if extension == "flac":
        return ["-c:a", "flac"]
    return ["-c:a", "pcm_s16le"]
