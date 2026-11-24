from __future__ import annotations

import math
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from ..core.jobs import ProcessingError

MIN_OUTPUT_SECONDS = 0.5
_MIN_SEGMENT_SECONDS = 0.01
_DURATION_TOLERANCE_SECONDS = 0.02


class TrimOptions(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    start: float = Field(ge=0)
    end: float = Field(gt=0)
    mode: Literal["keep", "delete"] = "keep"

    @model_validator(mode="after")
    def end_follows_start(self) -> TrimOptions:
        if self.end <= self.start:
            raise ValueError("end debe ser mayor que start")
        return self


def _validated_trim_range(
    options: TrimOptions,
    duration: float,
    display_name: str,
) -> tuple[float, float]:
    try:
        start = float(options.start)
        end = float(options.end)
    except (AttributeError, TypeError, ValueError, OverflowError) as exc:
        raise ProcessingError("El rango de recorte no es válido.") from exc
    if not math.isfinite(start) or not math.isfinite(end) or start < 0 or end <= start:
        raise ProcessingError("El rango de recorte no es válido.")
    if end > duration + _DURATION_TOLERANCE_SECONDS:
        raise ProcessingError(f"El fin solicitado supera la duración de {display_name}.")
    end = min(end, duration)
    if end <= start:
        raise ProcessingError("El rango de recorte no es válido.")
    return start, end


def kept_segments(
    start: float, end: float, duration: float
) -> list[tuple[float, float]]:
    candidates = [(0.0, start), (end, duration)]
    segments = [
        (first, last)
        for first, last in candidates
        if last - first >= _MIN_SEGMENT_SECONDS
    ]
    if sum(last - first for first, last in segments) < MIN_OUTPUT_SECONDS:
        raise ProcessingError(
            "La selección cubre todo el archivo. Deja al menos medio segundo."
        )
    return segments


def _audio_part(index: int, first: float, last: float) -> str:
    return (
        f"[0:a:0]atrim=start={first:.6f}:end={last:.6f},"
        f"asetpts=PTS-STARTPTS[a{index}]"
    )


def _video_part(index: int, first: float, last: float) -> str:
    return (
        f"[0:v:0]trim=start={first:.6f}:end={last:.6f},"
        f"setpts=PTS-STARTPTS[v{index}]"
    )


def audio_concat_filter(segments: list[tuple[float, float]]) -> str:
    parts = [_audio_part(index, *segment) for index, segment in enumerate(segments)]
    inputs = "".join(f"[a{index}]" for index in range(len(segments)))
    return ";".join([*parts, f"{inputs}concat=n={len(segments)}:v=0:a=1[a]"])


def video_concat_filter(
    segments: list[tuple[float, float]], has_audio: bool
) -> str:
    parts: list[str] = []
    inputs = ""
    for index, segment in enumerate(segments):
        parts.append(_video_part(index, *segment))
        inputs += f"[v{index}]"
        if has_audio:
            parts.append(_audio_part(index, *segment))
            inputs += f"[a{index}]"
    outputs = "[vc][a]" if has_audio else "[vc]"
    audio_count = 1 if has_audio else 0
    parts.append(f"{inputs}concat=n={len(segments)}:v=1:a={audio_count}{outputs}")
    parts.append("[vc]pad=ceil(iw/2)*2:ceil(ih/2)*2[v]")
    return ";".join(parts)
