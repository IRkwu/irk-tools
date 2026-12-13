from __future__ import annotations

from collections.abc import Sequence
from typing import Any

from .cues import CueData, cue_start, display_end, without_final_mark
from .fonts import InstalledFont

BOX_PADDING = 0.27
ALIGNMENTS = {"bottom": 2, "center": 5, "top": 8}
WORD_JOINER = "\u2060"

HEADER = """[Script Info]
ScriptType: v4.00+
PlayResX: {width}
PlayResY: {height}
WrapStyle: 2
ScaledBorderAndShadow: yes
YCbCr Matrix: None

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
{style}

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""


def ass_time(seconds: float) -> str:
    total = round(max(seconds, 0) * 100)
    minutes, centiseconds = divmod(total, 6000)
    hours, minutes = divmod(minutes, 60)
    return f"{hours}:{minutes:02}:{centiseconds // 100:02}.{centiseconds % 100:02}"


def _bgr(color: str) -> str:
    return (color[5:7] + color[3:5] + color[1:3]).upper()


def ass_color(color: str, opacity: int = 100) -> str:
    return f"&H{round(255 * (100 - opacity) / 100):02X}{_bgr(color)}"


def escape_text(text: str) -> str:
    return text.replace("\\", f"\\{WORD_JOINER}").replace("{", "\\{").replace("}", "\\}")


def _number(value: float) -> str:
    return f"{value:.2f}".rstrip("0").rstrip(".")


def _style_line(style: dict[str, Any], font: InstalledFont) -> str:
    box = style["box"]
    fields = [
        "Subtitulo",
        font.font.name,
        _number(style["size"] * font.factor),
        ass_color(style["color"]),
        ass_color(style["color"]),
        ass_color(style["stroke_color"]),
        ass_color("#000000", style["box_opacity"] if box else 100),
        "-1" if font.font.bold else "0",
        "0",
        "0",
        "0",
        "100",
        "100",
        "0",
        "0",
        "4" if box else "1",
        _number(style["stroke"]),
        _number(style["size"] * BOX_PADDING) if box else "0",
        str(ALIGNMENTS[style["position"]]),
        "0",
        "0",
        "0" if style["position"] == "center" else str(round(style["margin"])),
        "1",
    ]
    return "Style: " + ",".join(fields)


def _cue_text(
    cue: CueData, breaks: Sequence[int], style: dict[str, Any], shadow: str, active: int | None
) -> str:
    words = cue["words"]
    highlight = _bgr(cue.get("highlight_color", style["highlight_color"]))
    parts = [f"{{{shadow}}}"] if shadow else []
    for index, (text, _start, _end) in enumerate(words):
        if index:
            parts.append("\\N" if index in breaks else " ")
        if index == len(words) - 1:
            text = without_final_mark(text)
        shown = escape_text(text.upper() if style["uppercase"] else text)
        if index == active:
            shown = f"{{\\c&H{highlight}&}}{shown}{{\\r{shadow}}}"
        parts.append(shown)
    return "".join(parts)


def build_ass(
    cues: Sequence[CueData],
    line_breaks: Sequence[Sequence[int]],
    style: dict[str, Any],
    size: tuple[int, int],
    font: InstalledFont,
) -> str:
    shadow = "" if style["box"] or not style["shadow"] else f"\\xshad0\\yshad{_number(style['shadow'])}"
    lines: list[str] = []

    def add(start: float, end: float, text: str) -> None:
        first, last = ass_time(start), ass_time(end)
        if first != last:
            lines.append(f"Dialogue: 0,{first},{last},Subtitulo,,0,0,0,,{text}\n")

    for index, cue in enumerate(cues):
        words = cue["words"]
        breaks = line_breaks[index]
        end = display_end(cues, index)
        if not style["highlight"]:
            add(cue_start(cue), end, _cue_text(cue, breaks, style, shadow, None))
            continue
        for position, word in enumerate(words):
            finish = words[position + 1][1] if position + 1 < len(words) else end
            add(word[1], finish, _cue_text(cue, breaks, style, shadow, position))
    return HEADER.format(width=size[0], height=size[1], style=_style_line(style, font)) + "".join(lines)
