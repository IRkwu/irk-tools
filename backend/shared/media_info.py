from __future__ import annotations

import math
from typing import Any


def _positive_int(value: Any) -> int | None:
    if isinstance(value, bool):
        return None
    try:
        number = int(value)
    except (TypeError, ValueError, OverflowError):
        return None
    return number if number > 0 else None


def _positive_float(value: Any) -> float | None:
    if isinstance(value, bool):
        return None
    try:
        number = float(value)
    except (TypeError, ValueError, OverflowError):
        return None
    return number if math.isfinite(number) and number > 0 else None


def _frame_rate(stream: dict[str, Any]) -> float | None:
    for key in ("avg_frame_rate", "r_frame_rate"):
        text = stream.get(key)
        if not isinstance(text, str) or "/" not in text:
            continue
        numerator, _, denominator = text.partition("/")
        top = _positive_float(numerator)
        bottom = _positive_float(denominator)
        if top and bottom:
            return round(top / bottom, 2)
    return None


def _first_stream(streams: list[Any], kind: str) -> dict[str, Any]:
    for stream in streams:
        if not isinstance(stream, dict) or stream.get("codec_type") != kind:
            continue
        disposition = stream.get("disposition")
        if isinstance(disposition, dict) and disposition.get("attached_pic") == 1:
            continue
        return stream
    return {}


def _codec(stream: dict[str, Any]) -> str | None:
    name = stream.get("codec_name")
    return name if isinstance(name, str) and name else None


def _audio_codecs(streams: list[Any]) -> list[str]:
    return [
        codec
        for stream in streams
        if isinstance(stream, dict) and stream.get("codec_type") == "audio"
        for codec in [_codec(stream)]
        if codec is not None
    ]


_FOUND_KEYS: dict[str, frozenset[str]] = {
    "location": frozenset({"location", "location-eng", "com.apple.quicktime.location.iso6709"}),
    "device": frozenset({
        "make", "model", "com.apple.quicktime.make", "com.apple.quicktime.model",
        "com.android.manufacturer", "com.android.model",
    }),
    "date": frozenset({"creation_time", "date", "com.apple.quicktime.creationdate"}),
    "author": frozenset({"artist", "author", "album_artist", "composer", "copyright"}),
    "title": frozenset({"title", "album", "comment", "description"}),
    "software": frozenset({"encoder", "software", "com.apple.quicktime.software"}),
}
_BARE_ENCODERS = frozenset({"lavf", "lavc"})


def _tag_names(metadata: dict[str, Any]) -> set[str]:
    streams = metadata.get("streams")
    sources = [metadata.get("format"), *(streams if isinstance(streams, list) else [])]
    names: set[str] = set()
    for source in sources:
        tags = source.get("tags") if isinstance(source, dict) else None
        if not isinstance(tags, dict):
            continue
        for key, value in tags.items():
            if not isinstance(key, str) or not isinstance(value, str) or not value.strip():
                continue
            name = key.casefold()
            if name == "encoder" and value.strip().casefold() in _BARE_ENCODERS:
                continue
            names.add(name)
    return names


def metadata_found(metadata: dict[str, Any]) -> list[str]:
    names = _tag_names(metadata)
    return [category for category, keys in _FOUND_KEYS.items() if names & keys]


def summarize_media(metadata: dict[str, Any]) -> dict[str, Any]:
    streams = metadata.get("streams")
    streams = streams if isinstance(streams, list) else []
    format_info = metadata.get("format")
    format_info = format_info if isinstance(format_info, dict) else {}
    video = _first_stream(streams, "video")
    audio = _first_stream(streams, "audio")
    codec = audio.get("codec_name")
    return {
        "duration": _positive_float(format_info.get("duration")),
        "width": _positive_int(video.get("width")),
        "height": _positive_int(video.get("height")),
        "fps": _frame_rate(video) if video else None,
        "audio_codec": codec if isinstance(codec, str) and codec else None,
        "sample_rate": _positive_int(audio.get("sample_rate")),
        "channels": _positive_int(audio.get("channels")),
        "audio_bitrate": _positive_int(audio.get("bit_rate")),
        "video_codec": _codec(video),
        "audio_codecs": _audio_codecs(streams),
        "metadata_found": metadata_found(metadata),
    }
