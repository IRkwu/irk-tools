from __future__ import annotations

from collections.abc import Iterator, Mapping, Sequence
from contextlib import contextmanager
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

logger = logging.getLogger(__name__)

SCHEMA_VERSION = 1
CATALOG_TONES = ("moss", "clay", "plum", "slate", "ochre")
MAX_TITLE_LENGTH = 120
SPACE_MARGIN_BYTES = 100 * 1024**2
FALLBACK_TITLE = "Transcripción"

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

TRANSCRIPT_COLUMNS = (
    "id, catalog_id, title, source_name, language, model, device, "
    "duration_seconds, word_count, audio_bytes, created_at"
)


class LibraryError(Exception):
    def __init__(self, status_code: int, message: str) -> None:
        super().__init__(message)
        self.status_code = status_code


def normalize_text(value: str) -> str:
    decomposed = unicodedata.normalize("NFKD", value.casefold())
    return "".join(char for char in decomposed if not unicodedata.combining(char))


def _search_text(title: str, texts: list[str]) -> str:
    return normalize_text("\n".join([title, *texts]))


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _title_from(source_name: str) -> str:
    return Path(source_name).stem[:MAX_TITLE_LENGTH].strip() or FALLBACK_TITLE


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

    def _migrate(self) -> None:
        with self._connection() as connection:
            version = connection.execute("PRAGMA user_version").fetchone()[0]
            if version == 0:
                connection.executescript(SCHEMA)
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
    def _require_catalog(connection: sqlite3.Connection, catalog_id: str | None) -> None:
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
                ORDER BY catalogs.created_at, catalogs.rowid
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
                    "INSERT INTO catalogs (id, name, name_key, icon, tone, created_at) "
                    "VALUES (?, ?, ?, ?, ?, ?)",
                    (catalog_id, name, normalize_text(name), icon, tone, _now()),
                )
            except sqlite3.IntegrityError as exc:
                raise LibraryError(409, DUPLICATE_NAME_MESSAGE) from exc
            return self._catalog_row(connection, catalog_id)

    def update_catalog(
        self, catalog_id: str, *, name: str | None = None, icon: str | None = None
    ) -> dict[str, object]:
        with self._write_lock, self._connection() as connection:
            self._require_catalog(connection, catalog_id)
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
            deleted = connection.execute("DELETE FROM catalogs WHERE id = ?", (catalog_id,))
            if deleted.rowcount == 0:
                raise LibraryError(404, NOT_FOUND_MESSAGE)

    def list_transcripts(self, catalog: str, query: str = "") -> list[dict[str, object]]:
        catalog_id = None if catalog == "none" else catalog
        needle = normalize_text(query.strip())
        with self._connection() as connection:
            self._require_catalog(connection, catalog_id)
            rows = connection.execute(
                f"""
                SELECT {TRANSCRIPT_COLUMNS} FROM transcripts
                WHERE catalog_id IS ? AND (? = '' OR instr(search_text, ?) > 0)
                ORDER BY created_at DESC, rowid DESC
                """,
                (catalog_id, needle, needle),
            ).fetchall()
        return [dict(row) for row in rows]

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
            self._require_catalog(connection, catalog_id)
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
        search_text = _search_text(title, texts)
        with self._write_lock, self._connection() as connection:
            self._require_catalog(connection, catalog_id)
            connection.execute(
                """
                INSERT INTO transcripts (
                    id, catalog_id, job_id, title, source_name, language, model, device,
                    duration_seconds, word_count, audio_bytes, search_text, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
                    _now(),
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
                self._require_catalog(connection, catalog_id)
                connection.execute(
                    "UPDATE transcripts SET catalog_id = ? WHERE id = ?",
                    (catalog_id, transcript_id),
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
                    (title, _search_text(title, texts), transcript_id),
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
