from __future__ import annotations

from collections.abc import Iterable, Iterator, Mapping, Sequence
from contextlib import AbstractContextManager, contextmanager
from datetime import datetime, timezone
import errno
import json
import logging
import os
from pathlib import Path
import shutil
import sqlite3
import threading
import unicodedata
import uuid
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from .chunks import Chunk

logger = logging.getLogger(__name__)

SCHEMA_VERSION = 5
CATALOG_TONES = ("moss", "clay", "plum", "slate", "ochre")
MAX_TITLE_LENGTH = 120
SPACE_MARGIN_BYTES = 100 * 1024**2
FALLBACK_TITLE = "Transcripción"
NEW_CONVERSATION_TITLE = "Conversación nueva"
AUTO_TITLE_LENGTH = 60

OPEN_ERROR_MESSAGE = "No se pudo abrir la biblioteca."
OPERATION_ERROR_MESSAGE = "No se pudo completar la operación en la biblioteca."
EXPIRED_MESSAGE = "Esta transcripción ya expiró. Transcríbela de nuevo."
UNFINISHED_MESSAGE = "La transcripción todavía no termina."
NOTHING_TO_SAVE_MESSAGE = "No hay una transcripción para guardar."
DUPLICATE_NAME_MESSAGE = "Ya existe un catálogo con ese nombre."
INVALID_DATA_MESSAGE = "Revisa los datos."
NOT_FOUND_MESSAGE = "No se encontró."
NO_SPACE_MESSAGE = "No hay espacio suficiente para guardar el audio."
MISSING_AUDIO_MESSAGE = "No se encontró el audio"

SCHEMA = """
BEGIN;
CREATE TABLE catalogs (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    name_key TEXT NOT NULL UNIQUE,
    icon TEXT NOT NULL,
    tone TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE TABLE transcripts (
    id TEXT PRIMARY KEY,
    catalog_id TEXT REFERENCES catalogs(id) ON DELETE SET NULL,
    job_id TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    source_name TEXT NOT NULL,
    language TEXT NOT NULL,
    model TEXT NOT NULL,
    device TEXT NOT NULL,
    duration_seconds REAL NOT NULL,
    word_count INTEGER NOT NULL,
    audio_bytes INTEGER NOT NULL,
    search_text TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE INDEX transcripts_catalog ON transcripts(catalog_id, created_at);
CREATE TABLE segments (
    transcript_id TEXT NOT NULL REFERENCES transcripts(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    start_s REAL NOT NULL,
    end_s REAL NOT NULL,
    text TEXT NOT NULL,
    words_json TEXT NOT NULL,
    PRIMARY KEY (transcript_id, position)
) WITHOUT ROWID;
CREATE TABLE deleted_audio (transcript_id TEXT PRIMARY KEY);
PRAGMA user_version = 1;
COMMIT;
"""

MIGRATION_2 = """
BEGIN;
CREATE TABLE chunks (
    id INTEGER PRIMARY KEY,
    transcript_id TEXT NOT NULL REFERENCES transcripts(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    start_s REAL NOT NULL,
    end_s REAL NOT NULL,
    text TEXT NOT NULL,
    model TEXT NOT NULL,
    embedding BLOB NOT NULL,
    UNIQUE (transcript_id, position)
);
CREATE INDEX chunks_model ON chunks(model, transcript_id);
CREATE VIRTUAL TABLE chunks_fts USING fts5(text, tokenize = 'unicode61 remove_diacritics 2');
CREATE TRIGGER chunks_delete AFTER DELETE ON chunks BEGIN
    DELETE FROM chunks_fts WHERE rowid = old.id;
END;
CREATE TABLE conversations (
    id TEXT PRIMARY KEY,
    catalog_id TEXT NOT NULL REFERENCES catalogs(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX conversations_catalog ON conversations(catalog_id, updated_at);
CREATE TABLE messages (
    conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    text TEXT NOT NULL,
    sources_json TEXT NOT NULL DEFAULT '[]',
    stopped INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    PRIMARY KEY (conversation_id, position)
) WITHOUT ROWID;
PRAGMA user_version = 2;
COMMIT;
"""

MIGRATION_3 = """
BEGIN;
ALTER TABLE catalogs ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0;
ALTER TABLE transcripts ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0;
UPDATE catalogs SET sort_order = (
    SELECT COUNT(*) FROM catalogs AS other
    WHERE other.created_at < catalogs.created_at
       OR (other.created_at = catalogs.created_at AND other.rowid < catalogs.rowid)
);
UPDATE transcripts SET sort_order = (
    SELECT COUNT(*) FROM transcripts AS other
    WHERE other.catalog_id IS transcripts.catalog_id
      AND (other.created_at > transcripts.created_at
           OR (other.created_at = transcripts.created_at AND other.rowid > transcripts.rowid))
);
PRAGMA user_version = 3;
COMMIT;
"""

MIGRATION_4 = """
BEGIN;
CREATE TABLE summaries (
    transcript_id TEXT PRIMARY KEY REFERENCES transcripts(id) ON DELETE CASCADE,
    model TEXT NOT NULL,
    version INTEGER NOT NULL,
    summary_json TEXT NOT NULL,
    created_at TEXT NOT NULL
);
ALTER TABLE messages ADD COLUMN scope_json TEXT NOT NULL DEFAULT 'null';
PRAGMA user_version = 4;
COMMIT;
"""

MIGRATION_5 = """
BEGIN;
CREATE TABLE vocabulary (
    id TEXT PRIMARY KEY,
    text TEXT NOT NULL,
    text_key TEXT NOT NULL UNIQUE,
    variant TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);
CREATE TABLE vocabulary_rejections (
    word_id TEXT NOT NULL REFERENCES vocabulary(id) ON DELETE CASCADE,
    found_key TEXT NOT NULL,
    PRIMARY KEY (word_id, found_key)
);
CREATE TABLE vocabulary_ignored (
    word_id TEXT NOT NULL REFERENCES vocabulary(id) ON DELETE CASCADE,
    found_key TEXT NOT NULL,
    transcript_id TEXT NOT NULL REFERENCES transcripts(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    PRIMARY KEY (word_id, found_key, transcript_id, position)
);
ALTER TABLE transcripts ADD COLUMN text_revision INTEGER NOT NULL DEFAULT 0;
PRAGMA user_version = 5;
COMMIT;
"""

INDEXED_CONDITION = (
    "EXISTS (SELECT 1 FROM chunks WHERE chunks.transcript_id = transcripts.id AND chunks.model = ?) "
    "AND NOT EXISTS (SELECT 1 FROM chunks WHERE chunks.transcript_id = transcripts.id AND chunks.model <> ?)"
)

SUMMARY_CONDITION = (
    "EXISTS (SELECT 1 FROM summaries WHERE summaries.transcript_id = transcripts.id "
    "AND summaries.model = ? AND summaries.version = ?)"
)

TRANSCRIPT_COLUMNS = (
    "id, catalog_id, title, source_name, language, model, device, "
    "duration_seconds, word_count, audio_bytes, created_at, text_revision"
)


class LibraryError(Exception):
    def __init__(self, status_code: int, message: str) -> None:
        super().__init__(message)
        self.status_code = status_code


def normalize_text(value: str) -> str:
    decomposed = unicodedata.normalize("NFKD", value.casefold())
    return "".join(char for char in decomposed if not unicodedata.combining(char))


def search_text_of(title: str, texts: list[str]) -> str:
    return normalize_text("\n".join([title, *texts]))


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _title_from(source_name: str) -> str:
    return Path(source_name).stem[:MAX_TITLE_LENGTH].strip() or FALLBACK_TITLE


def _require_same_ids(ids: Sequence[str], current: set[str]) -> None:
    if len(ids) != len(set(ids)) or set(ids) != current:
        raise LibraryError(422, INVALID_DATA_MESSAGE)


def _conversation_title(question: str) -> str:
    title = " ".join(question.split())
    if len(title) <= AUTO_TITLE_LENGTH:
        return title
    return title[: AUTO_TITLE_LENGTH - 1].rstrip() + "…"


def _message(row: sqlite3.Row) -> dict[str, object]:
    return {
        "role": row["role"],
        "text": row["text"],
        "sources": json.loads(row["sources_json"]),
        "stopped": bool(row["stopped"]),
        "scope": json.loads(row["scope_json"]),
        "created_at": row["created_at"],
    }


class Library:
    def __init__(self, directory: str | Path) -> None:
        self.directory = Path(directory).resolve()
        self.audio_dir = self.directory / "audio"
        self.database_path = self.directory / "biblioteca.sqlite3"
        self._write_lock = threading.Lock()
        self.audio_dir.mkdir(parents=True, exist_ok=True)
        self._migrate()
        self._remove_pending_audio()

    @contextmanager
    def _connection(self) -> Iterator[sqlite3.Connection]:
        connection = sqlite3.connect(self.database_path, timeout=30)
        try:
            connection.row_factory = sqlite3.Row
            connection.execute("PRAGMA foreign_keys = ON")
            with connection:
                yield connection
        finally:
            connection.close()

    def read(self) -> AbstractContextManager[sqlite3.Connection]:
        return self._connection()

    @contextmanager
    def write(self) -> Iterator[sqlite3.Connection]:
        with self._write_lock, self._connection() as connection:
            yield connection

    def _migrate(self) -> None:
        with self._connection() as connection:
            version = connection.execute("PRAGMA user_version").fetchone()[0]
            if version == 0:
                connection.executescript(SCHEMA)
                version = 1
            if version == 1:
                connection.executescript(MIGRATION_2)
                version = 2
            if version == 2:
                connection.executescript(MIGRATION_3)
                version = 3
            if version == 3:
                connection.executescript(MIGRATION_4)
                version = 4
            if version == 4:
                connection.executescript(MIGRATION_5)
            elif version != SCHEMA_VERSION:
                raise LibraryError(503, OPEN_ERROR_MESSAGE)

    def _remove_pending_audio(self) -> None:
        for path in self.audio_dir.iterdir():
            if path.is_file() and path.suffix == ".mp3" and path.name.startswith(".tmp-"):
                self._unlink_audio(path)
        with self._connection() as connection:
            marked = [
                row["transcript_id"]
                for row in connection.execute("SELECT transcript_id FROM deleted_audio")
            ]
        for transcript_id in marked:
            self._remove_marked_audio(transcript_id)

    @staticmethod
    def _unlink_audio(path: Path) -> bool:
        try:
            path.unlink(missing_ok=True)
        except OSError as exc:
            logger.warning("No se pudo borrar el audio %s: %s", path, exc)
            return False
        return True

    def _remove_marked_audio(self, transcript_id: str) -> None:
        if not self._unlink_audio(self.audio_path(transcript_id)):
            return
        with self._write_lock, self._connection() as connection:
            connection.execute(
                "DELETE FROM deleted_audio WHERE transcript_id = ?", (transcript_id,)
            )

    def audio_path(self, transcript_id: str) -> Path:
        return self.audio_dir / f"{transcript_id}.mp3"

    @staticmethod
    def require_catalog(connection: sqlite3.Connection, catalog_id: str | None) -> None:
        if catalog_id is None:
            return
        found = connection.execute("SELECT 1 FROM catalogs WHERE id = ?", (catalog_id,)).fetchone()
        if found is None:
            raise LibraryError(404, NOT_FOUND_MESSAGE)

    @staticmethod
    def _transcript_row(connection: sqlite3.Connection, transcript_id: str) -> sqlite3.Row:
        row = connection.execute(
            f"SELECT {TRANSCRIPT_COLUMNS} FROM transcripts WHERE id = ?", (transcript_id,)
        ).fetchone()
        if row is None:
            raise LibraryError(404, NOT_FOUND_MESSAGE)
        return row

    @staticmethod
    def _catalog_row(connection: sqlite3.Connection, catalog_id: str) -> dict[str, object]:
        row = connection.execute(
            "SELECT id, name, icon, tone FROM catalogs WHERE id = ?", (catalog_id,)
        ).fetchone()
        if row is None:
            raise LibraryError(404, NOT_FOUND_MESSAGE)
        return dict(row)

    def overview(self) -> dict[str, object]:
        with self._connection() as connection:
            catalogs = connection.execute(
                """
                SELECT catalogs.id, catalogs.name, catalogs.icon, catalogs.tone,
                       COUNT(transcripts.id) AS count,
                       COALESCE(SUM(transcripts.duration_seconds), 0) AS duration,
                       COALESCE(SUM(transcripts.word_count), 0) AS words
                FROM catalogs
                LEFT JOIN transcripts ON transcripts.catalog_id = catalogs.id
                GROUP BY catalogs.id
                ORDER BY catalogs.sort_order, catalogs.created_at, catalogs.rowid
                """
            ).fetchall()
            uncategorized = connection.execute(
                """
                SELECT COUNT(*) AS count,
                       COALESCE(SUM(duration_seconds), 0) AS duration,
                       COALESCE(SUM(word_count), 0) AS words
                FROM transcripts WHERE catalog_id IS NULL
                """
            ).fetchone()
        return {
            "catalogs": [dict(row) for row in catalogs],
            "uncategorized": dict(uncategorized),
        }

    def create_catalog(self, name: str, icon: str) -> dict[str, object]:
        catalog_id = str(uuid.uuid4())
        with self._write_lock, self._connection() as connection:
            count = connection.execute("SELECT COUNT(*) FROM catalogs").fetchone()[0]
            tone = CATALOG_TONES[count % len(CATALOG_TONES)]
            try:
                connection.execute(
                    "INSERT INTO catalogs (id, name, name_key, icon, tone, created_at, sort_order) "
                    "VALUES (?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(sort_order), -1) + 1 FROM catalogs))",
                    (catalog_id, name, normalize_text(name), icon, tone, utc_now()),
                )
            except sqlite3.IntegrityError as exc:
                raise LibraryError(409, DUPLICATE_NAME_MESSAGE) from exc
            return self._catalog_row(connection, catalog_id)

    def update_catalog(
        self, catalog_id: str, *, name: str | None = None, icon: str | None = None
    ) -> dict[str, object]:
        with self._write_lock, self._connection() as connection:
            self.require_catalog(connection, catalog_id)
            if name is not None:
                try:
                    connection.execute(
                        "UPDATE catalogs SET name = ?, name_key = ? WHERE id = ?",
                        (name, normalize_text(name), catalog_id),
                    )
                except sqlite3.IntegrityError as exc:
                    raise LibraryError(409, DUPLICATE_NAME_MESSAGE) from exc
            if icon is not None:
                connection.execute("UPDATE catalogs SET icon = ? WHERE id = ?", (icon, catalog_id))
            return self._catalog_row(connection, catalog_id)

    def delete_catalog(self, catalog_id: str) -> None:
        with self._write_lock, self._connection() as connection:
            highest = connection.execute(
                "SELECT MAX(sort_order) FROM transcripts WHERE catalog_id = ?", (catalog_id,)
            ).fetchone()[0]
            if highest is not None:
                lowest = connection.execute(
                    "SELECT COALESCE(MIN(sort_order), 0) FROM transcripts WHERE catalog_id IS NULL"
                ).fetchone()[0]
                connection.execute(
                    "UPDATE transcripts SET sort_order = sort_order + ? WHERE catalog_id = ?",
                    (min(lowest, 0) - highest - 1, catalog_id),
                )
            deleted = connection.execute("DELETE FROM catalogs WHERE id = ?", (catalog_id,))
            if deleted.rowcount == 0:
                raise LibraryError(404, NOT_FOUND_MESSAGE)

    def reorder_catalogs(self, ids: Sequence[str]) -> None:
        with self._write_lock, self._connection() as connection:
            current = {row[0] for row in connection.execute("SELECT id FROM catalogs")}
            _require_same_ids(ids, current)
            connection.executemany(
                "UPDATE catalogs SET sort_order = ? WHERE id = ?",
                [(index, catalog_id) for index, catalog_id in enumerate(ids)],
            )

    def list_transcripts(self, catalog: str, query: str = "") -> list[dict[str, object]]:
        catalog_id = None if catalog == "none" else catalog
        needle = normalize_text(query.strip())
        with self._connection() as connection:
            self.require_catalog(connection, catalog_id)
            rows = connection.execute(
                f"""
                SELECT {TRANSCRIPT_COLUMNS} FROM transcripts
                WHERE catalog_id IS ? AND (? = '' OR instr(search_text, ?) > 0)
                ORDER BY sort_order, created_at DESC, rowid DESC
                """,
                (catalog_id, needle, needle),
            ).fetchall()
        return [dict(row) for row in rows]

    def reorder_transcripts(self, catalog: str, ids: Sequence[str]) -> None:
        catalog_id = None if catalog == "none" else catalog
        with self._write_lock, self._connection() as connection:
            self.require_catalog(connection, catalog_id)
            current = {
                row[0]
                for row in connection.execute(
                    "SELECT id FROM transcripts WHERE catalog_id IS ?", (catalog_id,)
                )
            }
            _require_same_ids(ids, current)
            connection.executemany(
                "UPDATE transcripts SET sort_order = ? WHERE id = ?",
                [(index, transcript_id) for index, transcript_id in enumerate(ids)],
            )

    def find_by_job(self, job_id: str) -> dict[str, object] | None:
        with self._connection() as connection:
            row = connection.execute(
                f"SELECT {TRANSCRIPT_COLUMNS} FROM transcripts WHERE job_id = ?", (job_id,)
            ).fetchone()
        return dict(row) if row is not None else None

    def save_transcript(
        self,
        job_id: str,
        catalog_id: str | None,
        metadata: Mapping[str, object],
        segments: Sequence[Mapping[str, object]],
    ) -> dict[str, object]:
        existing = self.find_by_job(job_id)
        if existing is not None:
            return existing
        with self._connection() as connection:
            self.require_catalog(connection, catalog_id)
        source = Path(str(metadata["audio_path"]))
        if not source.is_file():
            raise LibraryError(404, EXPIRED_MESSAGE)
        audio_bytes = source.stat().st_size
        if shutil.disk_usage(self.audio_dir).free < audio_bytes + SPACE_MARGIN_BYTES:
            raise LibraryError(507, NO_SPACE_MESSAGE)

        transcript_id = str(uuid.uuid4())
        temporary = self.audio_dir / f".tmp-{transcript_id}.mp3"
        final = self.audio_path(transcript_id)

        def remove_copies() -> None:
            for path in (temporary, final):
                try:
                    path.unlink(missing_ok=True)
                except OSError as exc:
                    logger.warning("No se pudo borrar el audio %s: %s", path, exc)
                    continue

        try:
            shutil.copyfile(source, temporary)
            os.replace(temporary, final)
            self._insert_transcript(
                transcript_id, job_id, catalog_id, metadata, segments, audio_bytes
            )
        except sqlite3.IntegrityError:
            remove_copies()
            duplicate = self.find_by_job(job_id)
            if duplicate is None:
                raise
            return duplicate
        except OSError as exc:
            remove_copies()
            if exc.errno == errno.ENOSPC:
                raise LibraryError(507, NO_SPACE_MESSAGE) from exc
            raise
        except BaseException:
            remove_copies()
            raise
        return self.summary(transcript_id)

    def _insert_transcript(
        self,
        transcript_id: str,
        job_id: str,
        catalog_id: str | None,
        metadata: Mapping[str, object],
        segments: Sequence[Mapping[str, object]],
        audio_bytes: int,
    ) -> None:
        source_name = str(metadata["source_name"])
        title = _title_from(source_name)
        texts = [str(segment["text"]) for segment in segments]
        word_count = sum(len(text.split()) for text in texts)
        search_text = search_text_of(title, texts)
        with self._write_lock, self._connection() as connection:
            self.require_catalog(connection, catalog_id)
            connection.execute(
                """
                INSERT INTO transcripts (
                    id, catalog_id, job_id, title, source_name, language, model, device,
                    duration_seconds, word_count, audio_bytes, search_text, created_at, sort_order
                ) VALUES (
                    ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
                    (SELECT COALESCE(MIN(sort_order), 0) - 1 FROM transcripts WHERE catalog_id IS ?)
                )
                """,
                (
                    transcript_id,
                    catalog_id,
                    job_id,
                    title,
                    source_name,
                    str(metadata["language"]),
                    str(metadata["model"]),
                    str(metadata["device"]),
                    float(metadata["duration"]),
                    word_count,
                    audio_bytes,
                    search_text,
                    utc_now(),
                    catalog_id,
                ),
            )
            connection.executemany(
                "INSERT INTO segments (transcript_id, position, start_s, end_s, text, words_json) "
                "VALUES (?, ?, ?, ?, ?, ?)",
                [
                    (
                        transcript_id,
                        position,
                        float(segment["start"]),
                        float(segment["end"]),
                        str(segment["text"]),
                        json.dumps(
                            segment.get("words", []),
                            ensure_ascii=False,
                            separators=(",", ":"),
                        ),
                    )
                    for position, segment in enumerate(segments)
                ],
            )

    def summary(self, transcript_id: str) -> dict[str, object]:
        with self._connection() as connection:
            return dict(self._transcript_row(connection, transcript_id))

    def get_transcript(self, transcript_id: str) -> dict[str, object]:
        with self._connection() as connection:
            transcript = dict(self._transcript_row(connection, transcript_id))
            rows = connection.execute(
                "SELECT start_s, end_s, text, words_json FROM segments "
                "WHERE transcript_id = ? ORDER BY position",
                (transcript_id,),
            ).fetchall()
        transcript["segments"] = [
            {
                "start": row["start_s"],
                "end": row["end_s"],
                "text": row["text"],
                "words": json.loads(row["words_json"]),
            }
            for row in rows
        ]
        transcript["audio_available"] = self.audio_path(transcript_id).is_file()
        return transcript

    def update_transcript(
        self,
        transcript_id: str,
        *,
        title: str | None = None,
        move: bool = False,
        catalog_id: str | None = None,
    ) -> dict[str, object]:
        with self._write_lock, self._connection() as connection:
            self._transcript_row(connection, transcript_id)
            if move:
                self.require_catalog(connection, catalog_id)
                connection.execute(
                    "UPDATE transcripts SET catalog_id = ?, sort_order = "
                    "(SELECT COALESCE(MIN(sort_order), 0) - 1 FROM transcripts WHERE catalog_id IS ?) "
                    "WHERE id = ? AND catalog_id IS NOT ?",
                    (catalog_id, catalog_id, transcript_id, catalog_id),
                )
            if title is not None:
                texts = [
                    row["text"]
                    for row in connection.execute(
                        "SELECT text FROM segments WHERE transcript_id = ? ORDER BY position",
                        (transcript_id,),
                    )
                ]
                connection.execute(
                    "UPDATE transcripts SET title = ?, search_text = ? WHERE id = ?",
                    (title, search_text_of(title, texts), transcript_id),
                )
            return dict(self._transcript_row(connection, transcript_id))

    def delete_transcript(self, transcript_id: str) -> None:
        with self._write_lock, self._connection() as connection:
            deleted = connection.execute("DELETE FROM transcripts WHERE id = ?", (transcript_id,))
            if deleted.rowcount == 0:
                raise LibraryError(404, NOT_FOUND_MESSAGE)
            connection.execute(
                "INSERT INTO deleted_audio (transcript_id) VALUES (?)", (transcript_id,)
            )
        self._remove_marked_audio(transcript_id)

    def audio_file(self, transcript_id: str) -> Path:
        self.summary(transcript_id)
        path = self.audio_path(transcript_id)
        if not path.is_file():
            raise LibraryError(404, MISSING_AUDIO_MESSAGE)
        return path

    def catalog(self, catalog_id: str) -> dict[str, object]:
        with self._connection() as connection:
            return self._catalog_row(connection, catalog_id)

    def pending_transcripts(self, model: str) -> list[str]:
        with self._connection() as connection:
            rows = connection.execute(
                f"SELECT id FROM transcripts WHERE word_count > 0 AND NOT ({INDEXED_CONDITION}) "
                "ORDER BY created_at, rowid",
                (model, model),
            ).fetchall()
        return [row["id"] for row in rows]

    def replace_chunks(
        self,
        transcript_id: str,
        model: str,
        chunks: Sequence[Chunk],
        vectors: Sequence[bytes],
        revision: int | None = None,
    ) -> None:
        with self._write_lock, self._connection() as connection:
            row = self._transcript_row(connection, transcript_id)
            if revision is not None and row["text_revision"] != revision:
                return
            connection.execute("DELETE FROM chunks WHERE transcript_id = ?", (transcript_id,))
            for chunk, vector in zip(chunks, vectors, strict=True):
                cursor = connection.execute(
                    "INSERT INTO chunks (transcript_id, position, start_s, end_s, text, model, embedding) "
                    "VALUES (?, ?, ?, ?, ?, ?, ?)",
                    (transcript_id, chunk.position, chunk.start, chunk.end, chunk.text, model, vector),
                )
                connection.execute(
                    "INSERT INTO chunks_fts (rowid, text) VALUES (?, ?)",
                    (cursor.lastrowid, normalize_text(chunk.text)),
                )

    def index_counts(self, model: str, catalog_id: str) -> dict[str, int]:
        with self._connection() as connection:
            self.require_catalog(connection, catalog_id)
            row = connection.execute(
                f"SELECT COUNT(*) AS total, COALESCE(SUM({INDEXED_CONDITION}), 0) AS ready "
                "FROM transcripts WHERE catalog_id = ? AND word_count > 0",
                (model, model, catalog_id),
            ).fetchone()
        return {"ready": row["ready"], "pending": row["total"] - row["ready"]}

    def count_pending_among(self, model: str, catalog_id: str, ids: Iterable[str]) -> int:
        selected = list(ids)
        if not selected:
            return 0
        marks = ", ".join("?" for _item in selected)
        with self._connection() as connection:
            row = connection.execute(
                f"SELECT COUNT(*) AS total FROM transcripts WHERE catalog_id = ? AND word_count > 0 "
                f"AND id IN ({marks}) AND NOT ({INDEXED_CONDITION})",
                (catalog_id, *selected, model, model),
            ).fetchone()
        return row["total"]

    def chunk_vectors(self, catalog_id: str, model: str) -> list[tuple[int, bytes]]:
        with self._connection() as connection:
            rows = connection.execute(
                "SELECT chunks.id, chunks.embedding FROM chunks "
                "JOIN transcripts ON transcripts.id = chunks.transcript_id "
                "WHERE transcripts.catalog_id = ? AND chunks.model = ?",
                (catalog_id, model),
            ).fetchall()
        return [(row["id"], row["embedding"]) for row in rows]

    def fts_chunk_ids(self, catalog_id: str, model: str, match: str, limit: int) -> list[int]:
        with self._connection() as connection:
            rows = connection.execute(
                "SELECT chunks.id FROM chunks_fts "
                "JOIN chunks ON chunks.id = chunks_fts.rowid "
                "JOIN transcripts ON transcripts.id = chunks.transcript_id "
                "WHERE chunks_fts MATCH ? AND transcripts.catalog_id = ? AND chunks.model = ? "
                "ORDER BY bm25(chunks_fts) LIMIT ?",
                (match, catalog_id, model, limit),
            ).fetchall()
        return [row["id"] for row in rows]

    def chunks_by_ids(self, ids: Sequence[int]) -> dict[int, dict[str, object]]:
        if not ids:
            return {}
        marks = ",".join("?" * len(ids))
        with self._connection() as connection:
            rows = connection.execute(
                "SELECT chunks.id, chunks.transcript_id, transcripts.title, chunks.position, "
                "chunks.start_s, chunks.end_s, chunks.text FROM chunks "
                "JOIN transcripts ON transcripts.id = chunks.transcript_id "
                f"WHERE chunks.id IN ({marks})",
                tuple(ids),
            ).fetchall()
        return {row["id"]: dict(row) for row in rows}

    def segments_in(self, transcript_id: str, start_s: float, end_s: float) -> list[tuple[float, str]]:
        with self._connection() as connection:
            rows = connection.execute(
                "SELECT start_s, text FROM segments WHERE transcript_id = ? AND start_s >= ? AND end_s <= ? "
                "ORDER BY position",
                (transcript_id, start_s, end_s),
            ).fetchall()
        return [(row["start_s"], row["text"]) for row in rows]

    def pending_summaries(self, model: str, version: int) -> list[str]:
        with self._connection() as connection:
            rows = connection.execute(
                f"SELECT id FROM transcripts WHERE word_count > 0 AND NOT ({SUMMARY_CONDITION}) "
                "ORDER BY created_at, rowid",
                (model, version),
            ).fetchall()
        return [row["id"] for row in rows]

    def save_summary(
        self,
        transcript_id: str,
        model: str,
        version: int,
        summary: Mapping[str, object],
        revision: int | None = None,
    ) -> None:
        with self._write_lock, self._connection() as connection:
            row = self._transcript_row(connection, transcript_id)
            if revision is not None and row["text_revision"] != revision:
                return
            connection.execute(
                "INSERT INTO summaries (transcript_id, model, version, summary_json, created_at) "
                "VALUES (?, ?, ?, ?, ?) ON CONFLICT(transcript_id) DO UPDATE SET "
                "model = excluded.model, version = excluded.version, "
                "summary_json = excluded.summary_json, created_at = excluded.created_at",
                (transcript_id, model, version, json.dumps(dict(summary), ensure_ascii=False), utc_now()),
            )

    def summary_counts(self, model: str, version: int, catalog_id: str) -> dict[str, int]:
        with self._connection() as connection:
            self.require_catalog(connection, catalog_id)
            row = connection.execute(
                f"SELECT COUNT(*) AS total, COALESCE(SUM({SUMMARY_CONDITION}), 0) AS ready "
                "FROM transcripts WHERE catalog_id = ? AND word_count > 0",
                (model, version, catalog_id),
            ).fetchone()
        return {"ready": row["ready"], "pending": row["total"] - row["ready"]}

    def count_summary_pending_among(
        self, model: str, version: int, catalog_id: str, ids: Iterable[str]
    ) -> int:
        selected = list(ids)
        if not selected:
            return 0
        marks = ", ".join("?" for _item in selected)
        with self._connection() as connection:
            row = connection.execute(
                f"SELECT COUNT(*) AS total FROM transcripts WHERE catalog_id = ? AND word_count > 0 "
                f"AND id IN ({marks}) AND NOT ({SUMMARY_CONDITION})",
                (catalog_id, *selected, model, version),
            ).fetchone()
        return row["total"]

    def catalog_summaries(self, catalog_id: str, model: str, version: int) -> list[dict[str, object]]:
        with self._connection() as connection:
            rows = connection.execute(
                "SELECT transcripts.id, transcripts.title, transcripts.duration_seconds, summaries.summary_json "
                "FROM transcripts JOIN summaries ON summaries.transcript_id = transcripts.id "
                "WHERE transcripts.catalog_id = ? AND transcripts.word_count > 0 "
                "AND summaries.model = ? AND summaries.version = ? "
                "ORDER BY transcripts.sort_order, transcripts.created_at DESC, transcripts.rowid DESC",
                (catalog_id, model, version),
            ).fetchall()
        return [
            {
                "transcript_id": row["id"],
                "title": row["title"],
                "duration_seconds": row["duration_seconds"],
                "summary": json.loads(row["summary_json"]),
            }
            for row in rows
        ]

    @staticmethod
    def _conversation_summary(connection: sqlite3.Connection, conversation_id: str) -> dict[str, object]:
        row = connection.execute(
            """
            SELECT conversations.id, conversations.title, conversations.updated_at,
                   COUNT(messages.position) AS questions
            FROM conversations
            LEFT JOIN messages
              ON messages.conversation_id = conversations.id AND messages.role = 'user'
            WHERE conversations.id = ?
            GROUP BY conversations.id
            """,
            (conversation_id,),
        ).fetchone()
        if row is None:
            raise LibraryError(404, NOT_FOUND_MESSAGE)
        return dict(row)

    def list_conversations(self, catalog_id: str) -> list[dict[str, object]]:
        with self._connection() as connection:
            self.require_catalog(connection, catalog_id)
            rows = connection.execute(
                """
                SELECT conversations.id, conversations.title, conversations.updated_at,
                       COUNT(messages.position) AS questions
                FROM conversations
                LEFT JOIN messages
                  ON messages.conversation_id = conversations.id AND messages.role = 'user'
                WHERE conversations.catalog_id = ?
                GROUP BY conversations.id
                ORDER BY conversations.updated_at DESC, conversations.rowid DESC
                """,
                (catalog_id,),
            ).fetchall()
        return [dict(row) for row in rows]

    def create_conversation(self, catalog_id: str) -> dict[str, object]:
        conversation_id = str(uuid.uuid4())
        now = utc_now()
        with self._write_lock, self._connection() as connection:
            self.require_catalog(connection, catalog_id)
            connection.execute(
                "INSERT INTO conversations (id, catalog_id, title, created_at, updated_at) "
                "VALUES (?, ?, ?, ?, ?)",
                (conversation_id, catalog_id, NEW_CONVERSATION_TITLE, now, now),
            )
            return self._conversation_summary(connection, conversation_id)

    def get_conversation(self, conversation_id: str) -> dict[str, object]:
        with self._connection() as connection:
            row = connection.execute(
                "SELECT id, catalog_id, title, updated_at FROM conversations WHERE id = ?",
                (conversation_id,),
            ).fetchone()
            if row is None:
                raise LibraryError(404, NOT_FOUND_MESSAGE)
            messages = connection.execute(
                "SELECT role, text, sources_json, stopped, scope_json, created_at FROM messages "
                "WHERE conversation_id = ? ORDER BY position",
                (conversation_id,),
            ).fetchall()
        return {**dict(row), "messages": [_message(message) for message in messages]}

    def rename_conversation(self, conversation_id: str, title: str) -> dict[str, object]:
        with self._write_lock, self._connection() as connection:
            updated = connection.execute(
                "UPDATE conversations SET title = ? WHERE id = ?", (title, conversation_id)
            )
            if updated.rowcount == 0:
                raise LibraryError(404, NOT_FOUND_MESSAGE)
            return self._conversation_summary(connection, conversation_id)

    def delete_conversation(self, conversation_id: str) -> None:
        with self._write_lock, self._connection() as connection:
            deleted = connection.execute("DELETE FROM conversations WHERE id = ?", (conversation_id,))
            if deleted.rowcount == 0:
                raise LibraryError(404, NOT_FOUND_MESSAGE)

    def append_exchange(
        self,
        conversation_id: str,
        question: str,
        answer: str,
        sources: Sequence[Mapping[str, object]],
        stopped: bool,
        scope: Mapping[str, object] | None = None,
    ) -> dict[str, object]:
        now = utc_now()
        saved_sources = [dict(source) for source in sources]
        saved_scope = dict(scope) if scope else None
        with self._write_lock, self._connection() as connection:
            row = connection.execute(
                "SELECT title FROM conversations WHERE id = ?", (conversation_id,)
            ).fetchone()
            if row is None:
                raise LibraryError(404, NOT_FOUND_MESSAGE)
            position = connection.execute(
                "SELECT COALESCE(MAX(position) + 1, 0) FROM messages WHERE conversation_id = ?",
                (conversation_id,),
            ).fetchone()[0]
            connection.executemany(
                "INSERT INTO messages "
                "(conversation_id, position, role, text, sources_json, stopped, scope_json, created_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                [
                    (conversation_id, position, "user", question, "[]", 0, "null", now),
                    (
                        conversation_id,
                        position + 1,
                        "assistant",
                        answer,
                        json.dumps(saved_sources, ensure_ascii=False),
                        int(stopped),
                        json.dumps(saved_scope),
                        now,
                    ),
                ],
            )
            title = row["title"]
            if position == 0 and title == NEW_CONVERSATION_TITLE:
                title = _conversation_title(question)
            connection.execute(
                "UPDATE conversations SET title = ?, updated_at = ? WHERE id = ?",
                (title, now, conversation_id),
            )
        return {
            "role": "assistant",
            "text": answer,
            "sources": saved_sources,
            "stopped": stopped,
            "scope": saved_scope,
            "created_at": now,
        }
