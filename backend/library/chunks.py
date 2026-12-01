from __future__ import annotations

from array import array
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
import math
import operator
import re

from .store import normalize_text

TARGET_WORDS = 300
MAX_WORDS = 400
OVERLAP_SEGMENTS = 2
RRF_K = 60
MAX_QUERY_TERMS = 20
MIN_TERM_LENGTH = 3
CITATION = re.compile(r"\[(\d+)\]")
CITATION_WITH_SPACE = re.compile(r"\s*\[\d+\]")
WORD = re.compile(r"\w+")


@dataclass(frozen=True)
class Chunk:
    position: int
    start: float
    end: float
    text: str


def build_chunks(segments: Sequence[Mapping[str, object]]) -> list[Chunk]:
    items = [
        (float(segment["start"]), float(segment["end"]), str(segment["text"]).strip())
        for segment in segments
        if str(segment["text"]).strip()
    ]
    chunks: list[Chunk] = []
    start = 0
    while start < len(items):
        end = start
        words = 0
        while end < len(items):
            count = len(items[end][2].split())
            if end > start and words + count > MAX_WORDS:
                break
            words += count
            end += 1
            if words >= TARGET_WORDS:
                break
        group = items[start:end]
        chunks.append(
            Chunk(len(chunks), group[0][0], group[-1][1], " ".join(item[2] for item in group))
        )
        if end >= len(items):
            break
        start = max(end - OVERLAP_SEGMENTS, start + 1)
    return chunks


def embed_text(title: str, text: str) -> str:
    return f"«{title}»\n{text}"


def pack_vector(values: Sequence[float]) -> bytes:
    norm = math.sqrt(sum(value * value for value in values)) or 1.0
    return array("f", (value / norm for value in values)).tobytes()


def unpack_vector(data: bytes) -> array:
    vector = array("f")
    vector.frombytes(data)
    return vector


def nearest(query: Sequence[float], rows: Iterable[tuple[int, bytes]], limit: int) -> list[int]:
    target = unpack_vector(pack_vector(query))
    scored = [
        (sum(map(operator.mul, target, unpack_vector(data))), chunk_id) for chunk_id, data in rows
    ]
    scored.sort(key=lambda item: item[0], reverse=True)
    return [chunk_id for _score, chunk_id in scored[:limit]]


def fuse_rankings(rankings: Sequence[Sequence[int]], limit: int, k: int = RRF_K) -> list[int]:
    scores: dict[int, float] = {}
    for ranking in rankings:
        for rank, item in enumerate(ranking, start=1):
            scores[item] = scores.get(item, 0.0) + 1.0 / (k + rank)
    return sorted(scores, key=lambda item: -scores[item])[:limit]


def fts_query(text: str) -> str | None:
    terms: list[str] = []
    for term in WORD.findall(normalize_text(text)):
        if len(term) >= MIN_TERM_LENGTH and term not in terms:
            terms.append(term)
    if not terms:
        return None
    return " OR ".join(f'"{term}"' for term in terms[:MAX_QUERY_TERMS])


def format_clock(seconds: float) -> str:
    whole = max(int(seconds), 0)
    hours, rest = divmod(whole, 3600)
    minutes, secs = divmod(rest, 60)
    return f"{hours}:{minutes:02}:{secs:02}" if hours else f"{minutes:02}:{secs:02}"


def cited_numbers(text: str) -> set[int]:
    return {int(match) for match in CITATION.findall(text)}


def strip_citations(text: str) -> str:
    return CITATION_WITH_SPACE.sub("", text).strip()
