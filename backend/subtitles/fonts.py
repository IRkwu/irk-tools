from __future__ import annotations

from dataclasses import dataclass
import os
from pathlib import Path
import struct

FONTS_DIR = Path(os.environ.get("WINDIR", r"C:\Windows")) / "Fonts"


@dataclass(frozen=True)
class Font:
    id: str
    name: str
    file: str
    bold: bool = False


@dataclass(frozen=True)
class InstalledFont:
    font: Font
    path: Path
    factor: float


FONTS = (
    Font("arial-black", "Arial Black", "ariblk.ttf"),
    Font("impact", "Impact", "impact.ttf"),
    Font("segoe-ui", "Segoe UI", "segoeuib.ttf", bold=True),
    Font("verdana", "Verdana", "verdana.ttf"),
    Font("trebuchet-ms", "Trebuchet MS", "trebuc.ttf"),
    Font("georgia", "Georgia", "georgia.ttf"),
    Font("comic-sans-ms", "Comic Sans MS", "comic.ttf"),
)


def font_factor(path: Path) -> float:
    data = path.read_bytes()
    count = struct.unpack_from(">H", data, 4)[0]
    tables = {
        data[position:position + 4]: struct.unpack_from(">I", data, position + 8)[0]
        for position in range(12, 12 + 16 * count, 16)
    }
    units = struct.unpack_from(">H", data, tables[b"head"] + 18)[0]
    ascent, descent = struct.unpack_from(">HH", data, tables[b"OS/2"] + 74)
    return (ascent + descent) / units


def installed_fonts(directory: Path = FONTS_DIR) -> dict[str, InstalledFont]:
    found: dict[str, InstalledFont] = {}
    for font in FONTS:
        path = directory / font.file
        try:
            found[font.id] = InstalledFont(font, path, font_factor(path))
        except (OSError, KeyError, struct.error, ZeroDivisionError):
            continue
    return found
