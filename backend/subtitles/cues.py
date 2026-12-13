from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
import re
from typing import Any, NotRequired, TypedDict

MIN_WORD_S = 0.05
PAUSE_S = 0.5
JOIN_GAP_S = 0.3
TOLERANCE_S = 0.01
SENTENCE_END = (".", ":", "?", "!", "…")
FINAL_MARK = re.compile(r"(?<=[^.,])[.,]\Z")

Word = list[Any]


class CueData(TypedDict):
    words: list[Word]
    highlight_color: NotRequired[str]


def without_final_mark(text: str) -> str:
    return FINAL_MARK.sub("", text)


def spread_words(texts: Sequence[str], start: float, end: float) -> list[Word]:
    weights = [len(text) + 2 for text in texts]
    total = sum(weights)
    words: list[Word] = []
    cursor = start
    for text, weight in zip(texts, weights):
        finish = cursor + (end - start) * weight / total
        words.append([text, cursor, finish])
        cursor = finish
    return words


def segment_words(segments: Iterable[Mapping[str, Any]]) -> list[Word]:
    words: list[Word] = []
    for segment in segments:
        timed = segment.get("words") or [[segment["text"], segment["start"], segment["end"]]]
        for text, start, end in timed:
            words.extend(spread_words(str(text).split(), float(start), float(end)))
    return words


def normalize_words(words: Iterable[Word], duration: float) -> list[Word]:
    result: list[Word] = []
    cursor = 0.0
    for text, start, end in words:
        start = max(start, cursor)
        end = max(end, start + MIN_WORD_S)
        result.append([text, start, end])
        cursor = end
    limit = duration
    for word in reversed(result):
        if word[2] <= limit:
            break
        word[2] = limit
        word[1] = max(0.0, min(word[1], limit - MIN_WORD_S))
        limit = word[1]
    return [[text, round(start, 3), round(end, 3)] for text, start, end in result]


def build_cues(words: Sequence[Word], words_per_cue: int) -> list[CueData]:
    cues: list[CueData] = []
    current: list[Word] = []
    for index, word in enumerate(words):
        current.append(list(word))
        following = words[index + 1] if index + 1 < len(words) else None
        closes = (
            following is None
            or len(current) >= words_per_cue
            or word[0].endswith(SENTENCE_END)
            or (words_per_cue > 1 and word[0].endswith(","))
            or following[1] - word[2] > PAUSE_S
        )
        if closes:
            cues.append({"words": current})
            current = []
    return cues


def cue_start(cue: CueData) -> float:
    return cue["words"][0][1]


def cue_end(cue: CueData) -> float:
    return cue["words"][-1][2]


def display_end(cues: Sequence[CueData], index: int) -> float:
    end = cue_end(cues[index])
    if index + 1 < len(cues):
        following = cue_start(cues[index + 1])
        if following - end <= JOIN_GAP_S + 1e-6:
            return following
    return end


def cues_are_valid(cues: Iterable[CueData], duration: float) -> bool:
    cursor = 0.0
    for cue in cues:
        for _text, start, end in cue["words"]:
            if start < cursor - TOLERANCE_S or end < start:
                return False
            cursor = end
    return cursor <= duration + TOLERANCE_S


def fit_cues(cues: Iterable[CueData], duration: float) -> list[CueData]:
    fitted: list[CueData] = []
    for cue in cues:
        words = [
            [text, start, min(end, duration)]
            for text, start, end in cue["words"]
            if start < duration - MIN_WORD_S
        ]
        if words:
            fitted.append({**cue, "words": words})
    return fitted
