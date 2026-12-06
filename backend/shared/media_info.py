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
    }
