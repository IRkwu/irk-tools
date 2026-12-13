from __future__ import annotations

from typing import Any

Size = tuple[int, int]

OUTPUT_SIZES: dict[str, Size] = {"vertical": (1080, 1920), "horizontal": (1920, 1080)}
BACKDROP_REDUCTION = 8
BACKDROP_OVERSCAN = 1.16
BACKDROP_BLUR = 0.04
BACKDROP_LIGHT = 0.6


def even(value: float) -> int:
    whole = round(value)
    return whole + whole % 2


def output_size(framing: dict[str, Any], source: Size) -> Size:
    return OUTPUT_SIZES.get(framing["format"], source)


def _visible_part(picture: int, frame: int, offset: float, source: int) -> tuple[int, int, int, int]:
    limit = abs(picture - frame) / 2 / frame
    start = frame / 2 + min(max(offset, -limit), limit) * frame - picture / 2
    first, last = max(0.0, start), min(float(frame), start + picture)
    position = 2 * round(first / 2)
    return (
        round((first - start) / picture * source),
        max(2, round((last - first) / picture * source)),
        position,
        min(frame - position, even(last - first)),
    )


def _backdrop(width: int, height: int) -> str:
    small_width, small_height = even(width / BACKDROP_REDUCTION), even(height / BACKDROP_REDUCTION)
    chroma = f"(val-128)*{BACKDROP_LIGHT}+128"
    return (
        f"scale={even(small_width * BACKDROP_OVERSCAN)}:{even(small_height * BACKDROP_OVERSCAN)}"
        f":force_original_aspect_ratio=increase,crop={small_width}:{small_height},format=yuv420p,"
        f"gblur=sigma={small_width * BACKDROP_BLUR:.2f},"
        f"lutyuv=y=(val-minval)*{BACKDROP_LIGHT}+minval:u={chroma}:v={chroma},"
        f"scale={width}:{height},setsar=1"
    )


def framing_filter(framing: dict[str, Any], source: Size) -> str:
    if framing["format"] not in OUTPUT_SIZES:
        return ""
    width, height = output_size(framing, source)
    scale = min(width / source[0], height / source[1]) * framing["zoom"]
    crop_x, crop_width, left, shown_width = _visible_part(
        even(source[0] * scale), width, framing["x"], source[0]
    )
    crop_y, crop_height, top, shown_height = _visible_part(
        even(source[1] * scale), height, framing["y"], source[1]
    )
    picture = (
        f"crop={crop_width}:{crop_height}:{crop_x}:{crop_y}:exact=1,"
        f"scale={shown_width}:{shown_height},setsar=1"
    )
    if (shown_width, shown_height) == (width, height):
        return picture
    return (
        f"split[fondo][imagen];[fondo]{_backdrop(width, height)}[atras];"
        f"[imagen]{picture}[delante];[atras][delante]overlay={left}:{top}"
    )
