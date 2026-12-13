from __future__ import annotations

from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, FiniteFloat

FontId = Literal["arial-black", "impact", "segoe-ui", "verdana", "trebuchet-ms", "georgia", "comic-sans-ms"]
PresetId = Literal["tiktok", "karaoke", "caja", "clasico"]
WordsPerCue = Literal[1, 3, 6]
Color = Annotated[str, Field(pattern=r"^#[0-9a-fA-F]{6}$")]
Seconds = Annotated[FiniteFloat, Field(ge=0)]
WordText = Annotated[str, Field(min_length=1, max_length=200, pattern=r"^\S+$")]
Word = tuple[WordText, Seconds, Seconds]

MAX_CUES = 20_000
SIZE_RANGE = (24, 160)
EDGE_MAX = 14
OFFSET_MAX = 2.01


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Cue(_Strict):
    words: list[Word] = Field(min_length=1, max_length=500)
    highlight_color: Color | None = None


class Style(_Strict):
    font: FontId
    size: FiniteFloat = Field(gt=0)
    uppercase: bool
    color: Color
    highlight: bool
    highlight_color: Color
    stroke: FiniteFloat = Field(ge=0)
    stroke_color: Color
    shadow: FiniteFloat = Field(ge=0)
    box: bool
    box_opacity: int = Field(ge=20, le=100)
    position: Literal["top", "center", "bottom"]
    margin: FiniteFloat = Field(ge=0)


class Framing(_Strict):
    format: Literal["original", "vertical", "horizontal"] = "original"
    zoom: FiniteFloat = Field(default=1, ge=1, le=5)
    x: FiniteFloat = Field(default=0, ge=-OFFSET_MAX, le=OFFSET_MAX)
    y: FiniteFloat = Field(default=0, ge=-OFFSET_MAX, le=OFFSET_MAX)


class TranscriptionChoice(_Strict):
    model: Literal["small", "base", "turbo"] = "small"
    language: Literal["es", "auto", "en", "pt"] = "es"
    device: Literal["gpu", "cpu"] = "gpu"


class ProjectCreate(_Strict):
    token: str = Field(min_length=1, max_length=128)
    options: TranscriptionChoice
    words_per_cue: WordsPerCue = 3


class ProjectSave(_Strict):
    revision: int = Field(ge=1)
    cues: list[Cue] = Field(max_length=MAX_CUES)
    style: Style
    preset: PresetId | None
    framing: Framing
    words_per_cue: WordsPerCue


class ProjectRename(_Strict):
    name: str = Field(max_length=200)


class ProjectRelocate(_Strict):
    token: str = Field(min_length=1, max_length=128)
    accept_duration: bool = False


class ProjectExport(_Strict):
    revision: int = Field(ge=1)
    line_breaks: list[list[int]] = Field(max_length=MAX_CUES)


def style_scale(width: int, height: int) -> float:
    return min(width, height) / 1080


def default_style(width: int, height: int) -> dict[str, Any]:
    scale = style_scale(width, height)
    return {
        "font": "arial-black",
        "size": round(84 * scale),
        "uppercase": False,
        "color": "#ffffff",
        "highlight": True,
        "highlight_color": "#25f4ee",
        "stroke": round(7 * scale),
        "stroke_color": "#000000",
        "shadow": 0,
        "box": False,
        "box_opacity": 65,
        "position": "center",
        "margin": round(360 * height / 1920),
    }


def style_ranges(width: int, height: int) -> dict[str, tuple[float, float]]:
    scale = style_scale(width, height)
    edge = (0, EDGE_MAX * scale)
    return {
        "size": (SIZE_RANGE[0] * scale, SIZE_RANGE[1] * scale),
        "stroke": edge,
        "shadow": edge,
        "margin": (0, height / 2),
    }


def rescale_style(
    style: dict[str, Any], old: tuple[int, int], new: tuple[int, int]
) -> dict[str, Any]:
    ratio = style_scale(*new) / style_scale(*old)
    ratios = {"size": ratio, "stroke": ratio, "shadow": ratio, "margin": new[1] / old[1]}
    ranges = style_ranges(*new)
    return {
        **style,
        **{key: round(min(max(style[key] * ratios[key], low), high)) for key, (low, high) in ranges.items()},
    }


def style_fits(style: Style, width: int, height: int) -> bool:
    return all(
        low - 1 <= getattr(style, key) <= high + 1
        for key, (low, high) in style_ranges(width, height).items()
    )
