from __future__ import annotations

from bisect import bisect_right
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
import json
import math
import re

from .chunks import format_clock

SUMMARY_VERSION = 1
SECTION_WORDS = 2000
SECTION_POINTS = 8
MAX_POINTS = 12
MAX_TOPICS = 6
COMBINE_GROUP = 8
BATCH_CHARS = 14000
KINDS = {"decision": "decision", "tarea": "task", "dato": "fact"}
KIND_LABELS = {"decision": "Decisión", "task": "Tarea", "fact": "Dato"}
CLOCK_TEXT = re.compile(r"(?:(\d{1,2}):)?(\d{1,3}):(\d{2})")
SUMMARY_SCHEMA = {
    "type": "object",
    "properties": {
        "resumen": {"type": "string"},
        "temas": {"type": "array", "items": {"type": "string"}},
        "puntos": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "minuto": {"type": "string"},
                    "tipo": {"type": "string", "enum": ["decision", "tarea", "dato"]},
                    "texto": {"type": "string"},
                },
                "required": ["minuto", "tipo", "texto"],
            },
        },
    },
    "required": ["resumen", "temas", "puntos"],
}
SECTION_PROMPT = (
    "Lees una parte de una transcripción en español. Cada línea empieza con el minuto del audio entre "
    "paréntesis. Devuelve JSON con: «resumen», un resumen de la parte en 80 palabras o menos; «temas», hasta "
    "6 temas cortos; «puntos», hasta 8 puntos importantes (decisiones, tareas o datos concretos como fechas, "
    "cifras o nombres), cada uno con «minuto» (el de la línea de donde sale, por ejemplo 04:21), «tipo» "
    "(decision, tarea o dato) y «texto» en una frase. Usa solo lo que dice la transcripción, sin inventar."
)
COMBINE_PROMPT = (
    "Recibes fichas parciales de una misma transcripción, en orden. Únelas en una sola ficha en JSON con: "
    "«resumen», en 120 palabras o menos; «temas», hasta 6 temas cortos; «puntos», hasta 12 de los puntos más "
    "importantes, copiando su minuto, tipo y texto. No inventes nada que no esté en las fichas."
)


class SummaryFormatError(ValueError):
    pass


@dataclass(frozen=True)
class Section:
    start: float
    end: float
    lines: tuple[tuple[float, str], ...]

    @property
    def text(self) -> str:
        return "\n".join(f"({format_clock(start)}) {text}" for start, text in self.lines)


def build_sections(segments: Sequence[Mapping[str, object]], limit: int = SECTION_WORDS) -> list[Section]:
    sections: list[Section] = []
    current: list[tuple[float, str]] = []
    words = 0
    end = 0.0
    for segment in segments:
        text = str(segment["text"]).strip()
        if not text:
            continue
        count = len(text.split())
        if current and words + count > limit:
            sections.append(Section(current[0][0], end, tuple(current)))
            current, words = [], 0
        current.append((float(segment["start"]), text))
        end = float(segment["end"])
        words += count
    if current:
        sections.append(Section(current[0][0], end, tuple(current)))
    return sections


def parse_clock(text: str) -> int | None:
    match = CLOCK_TEXT.fullmatch(text.strip())
    if match is None:
        return None
    hours, minutes, seconds = (int(value) if value else 0 for value in match.groups())
    if seconds >= 60 or (match.group(1) is not None and minutes >= 60):
        return None
    return hours * 3600 + minutes * 60 + seconds


def snap_moment(seconds: float, starts: Sequence[float], low: float, high: float) -> float | None:
    if seconds + 1 <= low or seconds > high:
        return None
    index = bisect_right(starts, seconds + 0.999) - 1
    return starts[max(index, 0)]


def parse_summary(
    raw: str, starts: Sequence[float], low: float, high: float, max_points: int
) -> dict[str, object]:
    try:
        data = json.loads(raw)
    except ValueError as exc:
        raise SummaryFormatError("La ficha no es JSON.") from exc
    if (
        not isinstance(data, dict)
        or not isinstance(data.get("resumen"), str)
        or not isinstance(data.get("temas"), list)
        or not isinstance(data.get("puntos"), list)
    ):
        raise SummaryFormatError("La ficha no tiene el formato esperado.")
    topics = [topic.strip() for topic in data["temas"] if isinstance(topic, str) and topic.strip()][:MAX_TOPICS]
    points: list[dict[str, object]] = []
    for item in data["puntos"]:
        if not isinstance(item, dict):
            continue
        text = str(item.get("texto", "")).strip()
        seconds = parse_clock(str(item.get("minuto", "")))
        if not text or seconds is None:
            continue
        start = snap_moment(seconds, starts, low, high)
        if start is None:
            continue
        points.append({"start_s": start, "kind": KINDS.get(str(item.get("tipo", "")), "fact"), "text": text})
    return {"summary": data["resumen"].strip(), "topics": topics, "points": points[:max_points]}


def render_summary(summary: Mapping[str, object]) -> str:
    lines = [f"Resumen: {summary['summary']}"]
    topics = list(summary["topics"])
    if topics:
        lines.append("Temas: " + "; ".join(str(topic) for topic in topics))
    lines.extend(
        f"({format_clock(float(point['start_s']))}) {KIND_LABELS.get(str(point['kind']), 'Dato')}: {point['text']}"
        for point in summary["points"]
    )
    return "\n".join(lines)


def catalog_block(number: int, title: str, duration: float, summary: Mapping[str, object]) -> str:
    return f"[{number}] «{title}» · {format_clock(duration)}\n{render_summary(summary)}"


def section_messages(title: str, section: Section) -> list[dict[str, str]]:
    header = f"Transcripción «{title}», de {format_clock(section.start)} a {format_clock(section.end)}:"
    return [
        {"role": "system", "content": SECTION_PROMPT},
        {"role": "user", "content": f"{header}\n\n{section.text}"},
    ]


def combine_messages(title: str, parts: Sequence[Mapping[str, object]]) -> list[dict[str, str]]:
    blocks = "\n\n".join(f"Parte {index}\n{render_summary(part)}" for index, part in enumerate(parts, start=1))
    return [
        {"role": "system", "content": COMBINE_PROMPT},
        {"role": "user", "content": f"Fichas parciales de «{title}»:\n\n{blocks}"},
    ]


def combine_steps(count: int) -> int:
    total = 0
    while count > 1:
        count = math.ceil(count / COMBINE_GROUP)
        total += count
    return total


def summarize_transcript(
    title: str,
    sections: Sequence[Section],
    ask: Callable[[list[dict[str, str]]], str],
    step: Callable[[], None],
) -> dict[str, object]:
    if not sections:
        return {"summary": "", "topics": [], "points": []}
    starts = [start for section in sections for start, _text in section.lines]
    parts: list[dict[str, object]] = []
    for section in sections:
        section_starts = [start for start, _text in section.lines]
        raw = ask(section_messages(title, section))
        parts.append(parse_summary(raw, section_starts, section.start, section.end, SECTION_POINTS))
        step()
    while len(parts) > 1:
        merged: list[dict[str, object]] = []
        for index in range(0, len(parts), COMBINE_GROUP):
            raw = ask(combine_messages(title, parts[index : index + COMBINE_GROUP]))
            merged.append(parse_summary(raw, starts, sections[0].start, sections[-1].end, MAX_POINTS))
            step()
        parts = merged
    return parts[0]


def pack_batches(blocks: Sequence[str], limit: int) -> list[list[str]]:
    batches: list[list[str]] = []
    size = 0
    for block in blocks:
        extra = len(block) + (2 if batches and batches[-1] else 0)
        if batches and batches[-1] and size + extra <= limit:
            batches[-1].append(block)
            size += extra
        else:
            batches.append([block])
            size = len(block)
    return batches
