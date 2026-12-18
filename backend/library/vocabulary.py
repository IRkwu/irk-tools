from __future__ import annotations

from bisect import bisect_right
from collections.abc import Iterable, Iterator, Sequence
from itertools import accumulate
import json
import sqlite3
from typing import TYPE_CHECKING
import uuid

from .phonetics import TOKEN, Entry, Hit, Matcher, fold, replace_text, replace_words
from .schemas import MAX_WORD_LENGTH
from .store import INVALID_DATA_MESSAGE, NOT_FOUND_MESSAGE, Library, LibraryError, search_text_of, utc_now

if TYPE_CHECKING:
    from .schemas import VocabularyChange

MAX_WORDS = 200
MAX_HINT_LENGTH = 600
PAUSE_S = 0.5
HINT_SEPARATOR = ", "
DUPLICATE_WORD_MESSAGE = "Esa palabra ya está en la lista."
FULL_MESSAGE = f"Llegaste al máximo de {MAX_WORDS} palabras."
SAME_VARIANT_MESSAGE = "El error y la palabra son iguales."


def _entries(connection: sqlite3.Connection) -> list[Entry]:
    rows = connection.execute("SELECT id, text, variant FROM vocabulary ORDER BY created_at DESC, rowid DESC")
    return [Entry(row["id"], row["text"], row["variant"]) for row in rows]


def _rejected(connection: sqlite3.Connection) -> set[tuple[str, str]]:
    return {tuple(row) for row in connection.execute("SELECT word_id, found_key FROM vocabulary_rejections")}


def _hint(entries: Iterable[Entry]) -> tuple[str, bool]:
    hint = ""
    for entry in entries:
        longer = f"{hint}{HINT_SEPARATOR}{entry.text}" if hint else entry.text
        if len(longer) > MAX_HINT_LENGTH:
            return hint, False
        hint = longer
    return hint, True


def hint(library: Library) -> str:
    with library.read() as connection:
        return _hint(_entries(connection))[0]


def list_words(library: Library) -> dict[str, object]:
    with library.read() as connection:
        entries = _entries(connection)
    return {
        "words": [{"id": entry.id, "text": entry.text, "variant": entry.variant} for entry in entries],
        "hint_complete": _hint(entries)[1],
    }


def add_word(library: Library, text: str, variant: str) -> dict[str, object]:
    clean_text = " ".join(text.split())
    clean_variant = " ".join(variant.split())
    text_key = fold(clean_text)
    if not text_key or (clean_variant and not fold(clean_variant)):
        raise LibraryError(422, INVALID_DATA_MESSAGE)
    if fold(clean_variant) == text_key:
        raise LibraryError(422, SAME_VARIANT_MESSAGE)
    word_id = str(uuid.uuid4())
    with library.write() as connection:
        if connection.execute("SELECT 1 FROM vocabulary WHERE text_key = ?", (text_key,)).fetchone():
            raise LibraryError(409, DUPLICATE_WORD_MESSAGE)
        if connection.execute("SELECT COUNT(*) FROM vocabulary").fetchone()[0] >= MAX_WORDS:
            raise LibraryError(422, FULL_MESSAGE)
        connection.execute(
            "INSERT INTO vocabulary (id, text, text_key, variant, created_at) VALUES (?, ?, ?, ?, ?)",
            (word_id, clean_text, text_key, clean_variant, utc_now()),
        )
    return {"id": word_id, "text": clean_text, "variant": clean_variant}


def delete_word(library: Library, word_id: str) -> None:
    with library.write() as connection:
        if connection.execute("DELETE FROM vocabulary WHERE id = ?", (word_id,)).rowcount == 0:
            raise LibraryError(404, NOT_FOUND_MESSAGE)


def reject(library: Library, word_id: str, found: str) -> None:
    with library.write() as connection:
        if not connection.execute("SELECT 1 FROM vocabulary WHERE id = ?", (word_id,)).fetchone():
            raise LibraryError(404, NOT_FOUND_MESSAGE)
        connection.execute(
            "INSERT OR IGNORE INTO vocabulary_rejections (word_id, found_key) VALUES (?, ?)", (word_id, found)
        )


def undo_rejection(library: Library, word_id: str, found: str) -> None:
    with library.write() as connection:
        connection.execute(
            "DELETE FROM vocabulary_rejections WHERE word_id = ? AND found_key = ?", (word_id, found)
        )


def _parts(text: str, hits: Sequence[Hit]) -> list[dict[str, object]]:
    parts: list[dict[str, object]] = []
    cursor = 0
    for hit in hits:
        parts.append({"text": text[cursor : hit.start], "marked": False})
        parts.append({"text": text[hit.start : hit.end], "marked": True})
        cursor = hit.end
    parts.append({"text": text[cursor:], "marked": False})
    return [part for part in parts if part["text"]]


def _correction(corrections: dict[tuple[str, str], dict[str, object]], hit: Hit) -> dict[str, object]:
    return corrections.setdefault(
        (hit.word_id, hit.found),
        {"word_id": hit.word_id, "found": hit.found, "text": hit.text, "reason": hit.reason, "matches": []},
    )


def _by_frequency(corrections: dict[tuple[str, str], dict[str, object]]) -> list[dict[str, object]]:
    return sorted(corrections.values(), key=lambda item: -len(item["matches"]))


def review(library: Library, catalog: str) -> dict[str, object]:
    with library.read() as connection:
        condition, parameters = "1", ()
        if catalog != "all":
            catalog_id = None if catalog == "none" else catalog
            library.require_catalog(connection, catalog_id)
            condition, parameters = "transcripts.catalog_id IS ?", (catalog_id,)
        matcher = Matcher(_entries(connection))
        rejected = _rejected(connection)
        ignored = {
            tuple(row)
            for row in connection.execute(
                "SELECT word_id, found_key, transcript_id, position FROM vocabulary_ignored"
            )
        }
        total = connection.execute(f"SELECT COUNT(*) FROM transcripts WHERE {condition}", parameters).fetchone()[0]
        rows = connection.execute(
            "SELECT segments.transcript_id, segments.position, segments.start_s, segments.end_s, segments.text, "
            "transcripts.title FROM segments JOIN transcripts ON transcripts.id = segments.transcript_id "
            f"WHERE {condition} ORDER BY transcripts.created_at DESC, transcripts.rowid DESC, segments.position",
            parameters,
        ).fetchall()
    corrections: dict[tuple[str, str], dict[str, object]] = {}
    audio: dict[str, bool] = {}
    for row in rows:
        transcript_id, position = row["transcript_id"], row["position"]

        def accept(word_id: str, found: str) -> bool:
            return (word_id, found) not in rejected and (word_id, found, transcript_id, position) not in ignored

        hits = matcher.find(row["text"], accept)
        if hits and transcript_id not in audio:
            audio[transcript_id] = library.audio_path(transcript_id).is_file()
        for pair in dict.fromkeys((hit.word_id, hit.found) for hit in hits):
            own = [hit for hit in hits if (hit.word_id, hit.found) == pair]
            _correction(corrections, own[0])["matches"].append(
                {
                    "transcript_id": transcript_id,
                    "title": row["title"],
                    "position": position,
                    "start": row["start_s"],
                    "end": row["end_s"],
                    "parts": _parts(row["text"], own),
                    "ranges": [[hit.start, hit.end] for hit in own],
                    "audio": audio[transcript_id],
                }
            )
    return {"transcripts": total, "corrections": _by_frequency(corrections)}


def _spoken_runs(words: Sequence[tuple[str, float, float]]) -> Iterator[tuple[int, list[str]]]:
    first = 0
    for index in range(1, len(words) + 1):
        if index == len(words) or words[index][1] - words[index - 1][2] > PAUSE_S:
            yield first, [word[0] for word in words[first:index]]
            first = index


def check(library: Library, words: Sequence[tuple[str, float, float]]) -> dict[str, object]:
    with library.read() as connection:
        matcher = Matcher(_entries(connection))
        rejected = _rejected(connection)
    corrections: dict[tuple[str, str], dict[str, object]] = {}
    for first, texts in _spoken_runs(words):
        line = " ".join(texts)
        edges = [0, *accumulate(len(text) + 1 for text in texts)]
        free = 0
        for hit in matcher.find(line, lambda word_id, found: (word_id, found) not in rejected):
            start = bisect_right(edges, hit.start) - 1
            end = bisect_right(edges, hit.end - 1)
            fixed = replace_text(line, [hit], edges[start], edges[end] - 1).split()
            if start < free or any(len(text) > MAX_WORD_LENGTH for text in fixed):
                continue
            free = end
            _correction(corrections, hit)["matches"].append(
                {"first": first + start, "count": end - start, "texts": fixed}
            )
    return {"corrections": _by_frequency(corrections)}


def _valid_hit(text: str, entry: Entry | None, found: str, start: int, end: int) -> Hit | None:
    if entry is None or not 0 <= start < end <= len(text):
        return None
    inside = [token for token in TOKEN.finditer(text) if token.start() < end and token.end() > start]
    if not inside or inside[0].start() != start or inside[-1].end() != end:
        return None
    if " ".join(token[0] for token in inside) != found:
        return None
    return Hit(entry.id, entry.text, found, start, end, "")


def _correct_segment(
    connection: sqlite3.Connection,
    entries: dict[str, Entry],
    transcript_id: str,
    position: int,
    wanted: dict[tuple[str, str], list[tuple[int, int]]],
) -> int:
    row = connection.execute(
        "SELECT start_s, end_s, text, words_json FROM segments WHERE transcript_id = ? AND position = ?",
        (transcript_id, position),
    ).fetchone()
    if not row:
        return 0
    hits: list[Hit] = []
    applied: set[tuple[str, str]] = set()
    for (word_id, found), ranges in wanted.items():
        for start, end in ranges:
            hit = _valid_hit(row["text"], entries.get(word_id), found, start, end)
            if hit and all(hit.end <= other.start or hit.start >= other.end for other in hits):
                hits.append(hit)
                applied.add((word_id, found))
    if not hits:
        return 0
    hits.sort(key=lambda hit: hit.start)
    words = replace_words(row["text"], json.loads(row["words_json"]), hits, row["start_s"], row["end_s"])
    connection.execute(
        "UPDATE segments SET text = ?, words_json = ? WHERE transcript_id = ? AND position = ?",
        (
            replace_text(row["text"], hits),
            json.dumps(words, ensure_ascii=False, separators=(",", ":")),
            transcript_id,
            position,
        ),
    )
    return len(applied)


def _refresh_transcript(connection: sqlite3.Connection, transcript_id: str) -> None:
    title = connection.execute("SELECT title FROM transcripts WHERE id = ?", (transcript_id,)).fetchone()["title"]
    rows = connection.execute(
        "SELECT text FROM segments WHERE transcript_id = ? ORDER BY position", (transcript_id,)
    )
    texts = [row["text"] for row in rows]
    connection.execute(
        "UPDATE transcripts SET search_text = ?, word_count = ?, text_revision = text_revision + 1 WHERE id = ?",
        (search_text_of(title, texts), sum(len(text.split()) for text in texts), transcript_id),
    )
    connection.execute("DELETE FROM chunks WHERE transcript_id = ?", (transcript_id,))
    connection.execute("DELETE FROM summaries WHERE transcript_id = ?", (transcript_id,))


def apply_changes(library: Library, changes: Sequence[VocabularyChange]) -> dict[str, int]:
    wanted: dict[tuple[str, int], dict[tuple[str, str], list[tuple[int, int]]]] = {}
    for change in changes:
        for match in change.approved:
            pair = wanted.setdefault((match.transcript_id, match.position), {}).setdefault(
                (change.word_id, change.found), []
            )
            pair.extend(match.ranges)
    applied = 0
    touched: set[str] = set()
    with library.write() as connection:
        entries = {entry.id: entry for entry in _entries(connection)}
        for (transcript_id, position), pairs in wanted.items():
            count = _correct_segment(connection, entries, transcript_id, position, pairs)
            if count:
                applied += count
                touched.add(transcript_id)
        for transcript_id in touched:
            _refresh_transcript(connection, transcript_id)
        connection.executemany(
            "INSERT OR IGNORE INTO vocabulary_ignored (word_id, found_key, transcript_id, position) "
            "SELECT vocabulary.id, ?, transcripts.id, ? FROM vocabulary, transcripts "
            "WHERE vocabulary.id = ? AND transcripts.id = ?",
            [
                (change.found, match.position, change.word_id, match.transcript_id)
                for change in changes
                for match in change.ignored
            ],
        )
    return {
        "applied": applied,
        "transcripts": len(touched),
        "missing": sum(map(len, wanted.values())) - applied,
    }
