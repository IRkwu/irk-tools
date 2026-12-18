from __future__ import annotations

from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass
import re
import unicodedata

TOKEN = re.compile(r"[^\W_]+(?:[-'’][^\W_]+)*")
EXTRA_TOKENS = 2
MIN_SAME_KEY = 4
MIN_SIMILAR_KEY = 6
ENYE = "\x01"
CH = "\x02"
REASONS = ("variant", "same", "similar")
SOUND_RULES = tuple(
    (re.compile(pattern), replacement)
    for pattern, replacement in (
        (r"[cs]h", CH),
        (r"ph", "f"),
        (r"qu(?=[ei])", "k"),
        (r"gu(?=[ei])", "g"),
        (r"g(?=[ei])", "j"),
        (r"c(?=[eiy])", "s"),
        (r"[cq]", "k"),
        (r"ll", "y"),
        (r"^hi(?=[aeou])", "y"),
        (r"h", ""),
        (r"v", "b"),
        (r"w", "gu"),
        (r"z", "s"),
        (r"x", "ks"),
        (r"y$", "i"),
        (r"(?<=[aeou])y(?![aeiou])", "i"),
        (r"([^\d])\1+", r"\1"),
    )
)


@dataclass(frozen=True)
class Entry:
    id: str
    text: str
    variant: str = ""


@dataclass(frozen=True)
class Hit:
    word_id: str
    text: str
    found: str
    start: int
    end: int
    reason: str


def sound_key(word: str) -> str:
    decomposed = unicodedata.normalize("NFKD", word.casefold().replace("ñ", ENYE))
    key = re.sub(rf"[^a-z0-9{ENYE}]", "", decomposed)
    for pattern, replacement in SOUND_RULES:
        key = pattern.sub(replacement, key)
    return key


def fold(text: str) -> str:
    decomposed = unicodedata.normalize("NFKD", " ".join(TOKEN.findall(text)).casefold())
    return "".join(char for char in decomposed if not unicodedata.combining(char))


def one_letter_apart(first: str, second: str) -> bool:
    if first == second or abs(len(first) - len(second)) > 1:
        return False
    split = 0
    while split < min(len(first), len(second)) and first[split] == second[split]:
        split += 1
    return (
        first[split + 1 :] == second[split + 1 :]
        or first[split:] == second[split + 1 :]
        or first[split + 1 :] == second[split:]
    )


def _is_sentence_capital(found: str, text: str) -> bool:
    return text[0].islower() and found[0].lower() == text[0] and found[1:] == text[1:]


@dataclass(frozen=True)
class _Target:
    entry: Entry
    tokens: str
    size: int
    key: str


class Matcher:
    def __init__(self, entries: Iterable[Entry]) -> None:
        self._targets: list[_Target] = []
        self._variants: dict[str, list[_Target]] = {}
        for entry in entries:
            tokens = TOKEN.findall(entry.text)
            target = _Target(entry, " ".join(tokens), len(tokens), "".join(map(sound_key, tokens)))
            self._targets.append(target)
            if entry.variant:
                self._variants.setdefault(fold(entry.variant), []).append(target)
        self._exact = {target.tokens for target in self._targets}
        self._exact_sizes = {target.size for target in self._targets}
        sizes = [target.size + EXTRA_TOKENS for target in self._targets]
        sizes += [len(variant.split()) for variant in self._variants]
        self._max_size = max(sizes, default=0)
        self._keys: dict[str, str] = {}
        self._by_sound: dict[tuple[int, str], list[tuple[_Target, str]]] = {}

    def _key(self, token: str) -> str:
        if token not in self._keys:
            self._keys[token] = sound_key(token)
        return self._keys[token]

    def _sounding(self, size: int, key: str) -> list[tuple[_Target, str]]:
        known = self._by_sound.get((size, key))
        if known is None:
            known = []
            for target in self._targets:
                if len(target.key) >= MIN_SAME_KEY and target.key == key and size <= target.size + EXTRA_TOKENS:
                    known.append((target, "same"))
                elif size == target.size and len(target.key) >= MIN_SIMILAR_KEY and one_letter_apart(key, target.key):
                    known.append((target, "similar"))
            self._by_sound[(size, key)] = known
        return known

    def _exact_reach(self, text: str, tokens: Sequence[re.Match[str]]) -> list[int]:
        reach: list[int] = []
        furthest = -1
        for first, token in enumerate(tokens):
            for size in self._exact_sizes:
                last = min(first + size, len(tokens)) - 1
                if " ".join(text[token.start() : tokens[last].end()].split()) in self._exact:
                    furthest = max(furthest, last)
            reach.append(furthest)
        return reach

    def _candidates(self, text: str) -> Iterable[Hit]:
        tokens = list(TOKEN.finditer(text))
        exact_reach = self._exact_reach(text, tokens)
        for first in range(len(tokens)):
            key = ""
            for last in range(first, min(first + self._max_size, len(tokens))):
                if last > first and text[tokens[last - 1].end() : tokens[last].start()].strip():
                    break
                token_key = self._key(tokens[last][0])
                key += token_key
                found = " ".join(token[0] for token in tokens[first : last + 1])
                matches = [(target, "variant") for target in self._variants.get(fold(found), ())]
                if last > exact_reach[first] and token_key and self._key(tokens[first][0]):
                    matches += self._sounding(last - first + 1, key)
                for target, reason in matches:
                    if f" {target.tokens} " in f" {found} " or _is_sentence_capital(found, target.tokens):
                        continue
                    yield Hit(
                        target.entry.id,
                        target.entry.text,
                        found,
                        tokens[first].start(),
                        tokens[last].end(),
                        reason,
                    )

    def find(self, text: str, accept: Callable[[str, str], bool] = lambda _word_id, _found: True) -> list[Hit]:
        hits = [hit for hit in self._candidates(text) if accept(hit.word_id, hit.found)]
        hits.sort(key=lambda hit: (REASONS.index(hit.reason), hit.start - hit.end, hit.start))
        chosen: list[Hit] = []
        for hit in hits:
            if all(hit.end <= other.start or hit.start >= other.end for other in chosen):
                chosen.append(hit)
        return sorted(chosen, key=lambda hit: hit.start)


def replace_text(text: str, hits: Sequence[Hit], start: int = 0, end: int | None = None) -> str:
    pieces: list[str] = []
    cursor = start
    for hit in hits:
        pieces += [text[cursor : hit.start], hit.text]
        cursor = hit.end
    return "".join([*pieces, text[cursor : len(text) if end is None else end]])


def _word_spans(text: str, words: Sequence[Sequence[object]]) -> list[tuple[int, int]] | None:
    spans: list[tuple[int, int]] = []
    cursor = 0
    for word in words:
        while cursor < len(text) and text[cursor].isspace():
            cursor += 1
        value = str(word[0])
        if not text.startswith(value, cursor):
            return None
        spans.append((cursor, cursor + len(value)))
        cursor += len(value)
    return spans if not text[cursor:].strip() else None


def _spread(text: str, start: float, end: float) -> list[list[object]]:
    parts = text.split()
    total = sum(map(len, parts))
    words: list[list[object]] = []
    used = 0
    for part in parts:
        begin = start + (end - start) * used / total
        used += len(part)
        words.append([part, round(begin, 3), round(start + (end - start) * used / total, 3)])
    return words


def replace_words(
    text: str, words: Sequence[Sequence[object]], hits: Sequence[Hit], start: float, end: float
) -> list[list[object]]:
    if not words:
        return []
    spans = _word_spans(text, words)
    if spans is None:
        return _spread(replace_text(text, hits), start, end)
    result: list[list[object]] = []
    index = 0
    while index < len(words):
        begin, finish = spans[index]
        last = index
        inside: list[Hit] = []
        for hit in hits:
            if hit.start < finish and hit.end > begin:
                inside.append(hit)
                while finish < hit.end:
                    last += 1
                    finish = spans[last][1]
        if inside:
            result.append([replace_text(text, inside, begin, finish), words[index][1], words[last][2]])
        else:
            result.append(list(words[index]))
        index = last + 1
    return result
