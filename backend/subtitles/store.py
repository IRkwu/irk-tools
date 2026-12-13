from __future__ import annotations

from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import datetime, timezone
import json
from pathlib import Path
import secrets
import shutil
import sqlite3
import threading
from typing import Any
import uuid

from .cues import CueData, cues_are_valid, fit_cues
from .framing import output_size
from .schemas import ProjectSave, default_style, rescale_style, style_fits

SCHEMA_VERSION = 2
MAX_NAME_LENGTH = 80
FALLBACK_NAME = "Video"
THUMBNAIL_NAME = "miniatura.jpg"

OPEN_ERROR_MESSAGE = "No se pudieron abrir los proyectos."
OPERATION_ERROR_MESSAGE = "No se pudo completar la operación en los proyectos."
NOT_FOUND_MESSAGE = "No se encontró el proyecto."
MISSING_VIDEO_MESSAGE = "No se encontró el video."
CONFLICT_MESSAGE = "Este proyecto cambió en otra ventana."
BUSY_MESSAGE = "Espera a que termine el trabajo de este proyecto."
INVALID_DATA_MESSAGE = "Revisa los datos."
PROJECT_COPY_MESSAGE = "Ese video es la copia de un proyecto. Elige el archivo original."

ORIGINAL_FRAMING = '{"format":"original","zoom":1,"x":0,"y":0}'
LAST_STYLE_TABLE = """
CREATE TABLE last_style (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    style_json TEXT NOT NULL,
    preset TEXT,
    width INTEGER NOT NULL,
    height INTEGER NOT NULL
);
"""

SCHEMA = f"""
BEGIN;
CREATE TABLE projects (
    id TEXT PRIMARY KEY,
    job_id TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    source_name TEXT NOT NULL,
    source_kind TEXT NOT NULL CHECK (source_kind IN ('path', 'copy')),
    source_path TEXT NOT NULL,
    duration_s REAL NOT NULL,
    width INTEGER NOT NULL,
    height INTEGER NOT NULL,
    language TEXT NOT NULL,
    model TEXT NOT NULL,
    words_per_cue INTEGER NOT NULL,
    cues_json TEXT NOT NULL,
    style_json TEXT NOT NULL,
    preset TEXT,
    framing_json TEXT NOT NULL DEFAULT '{ORIGINAL_FRAMING}',
    revision INTEGER NOT NULL,
    exported_revision INTEGER,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
{LAST_STYLE_TABLE}
PRAGMA user_version = {SCHEMA_VERSION};
COMMIT;
"""

MIGRATION_FROM_1 = f"""
BEGIN;
ALTER TABLE projects ADD COLUMN framing_json TEXT NOT NULL DEFAULT '{ORIGINAL_FRAMING}';
{LAST_STYLE_TABLE}
PRAGMA user_version = 2;
COMMIT;
"""


class ProjectError(Exception):
    def __init__(self, status_code: int, message: str) -> None:
        super().__init__(message)
        self.status_code = status_code


@dataclass(frozen=True)
class VideoSource:
    name: str
    path: Path
    duration: float
    width: int
    height: int
    adopt: Callable[[Path], None] | None


@dataclass(frozen=True)
class NewProject:
    job_id: str
    source: VideoSource
    language: str
    model: str
    words_per_cue: int
    cues: list[CueData]
    style: dict[str, Any]
    preset: str | None


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


def _dump(value: object) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


class SubtitleProjects:
    def __init__(self, directory: str | Path) -> None:
        self.directory = Path(directory).resolve()
        self.projects_dir = self.directory / "proyectos"
        self.database_path = self.directory / "subtitulos.sqlite3"
        self._lock = threading.RLock()
        self._working: set[str] = set()
        self.projects_dir.mkdir(parents=True, exist_ok=True)
        self._migrate()
        self._remove_orphans()

    @contextmanager
    def _connection(self) -> Iterator[sqlite3.Connection]:
        connection = sqlite3.connect(self.database_path, timeout=30)
        try:
            connection.row_factory = sqlite3.Row
            with connection:
                yield connection
        finally:
            connection.close()

    def _migrate(self) -> None:
        with self._connection() as connection:
            version = connection.execute("PRAGMA user_version").fetchone()[0]
            if version == 0:
                connection.executescript(SCHEMA)
            elif version == 1:
                connection.executescript(MIGRATION_FROM_1)
            elif version != SCHEMA_VERSION:
                raise ProjectError(503, OPEN_ERROR_MESSAGE)

    def _remove_orphans(self) -> None:
        with self._connection() as connection:
            known = {row["id"] for row in connection.execute("SELECT id FROM projects")}
        for folder in self.projects_dir.iterdir():
            if folder.is_dir() and not folder.is_symlink() and folder.name not in known:
                shutil.rmtree(folder, ignore_errors=True)

    def _row(self, project_id: str) -> sqlite3.Row:
        with self._connection() as connection:
            row = connection.execute("SELECT * FROM projects WHERE id = ?", (project_id,)).fetchone()
        if row is None:
            raise ProjectError(404, NOT_FOUND_MESSAGE)
        return row

    def _idle_row(self, project_id: str) -> sqlite3.Row:
        row = self._row(project_id)
        if project_id in self._working:
            raise ProjectError(409, BUSY_MESSAGE)
        return row

    def _row_video(self, row: sqlite3.Row) -> Path:
        if row["source_kind"] == "copy":
            return self.projects_dir / row["id"] / row["source_path"]
        return Path(row["source_path"])

    def _summary(self, row: sqlite3.Row) -> dict[str, Any]:
        video = self._row_video(row)
        if not video.is_file():
            status = "missing"
        elif row["exported_revision"] == row["revision"]:
            status = "exported"
        else:
            status = "editing"
        return {
            "id": row["id"],
            "name": row["name"],
            "source_name": row["source_name"],
            "source_path": None if row["source_kind"] == "copy" else str(video),
            "copied": row["source_kind"] == "copy",
            "duration": row["duration_s"],
            "width": row["width"],
            "height": row["height"],
            "revision": row["revision"],
            "status": status,
            "updated_at": row["updated_at"],
        }

    def list(self) -> list[dict[str, Any]]:
        with self._connection() as connection:
            rows = connection.execute(
                "SELECT id, name, source_name, source_kind, source_path, duration_s, width, height, revision,"
                " exported_revision, updated_at, json_array_length(cues_json) AS cue_count"
                " FROM projects ORDER BY updated_at DESC, created_at DESC"
            ).fetchall()
        return [{**self._summary(row), "cue_count": row["cue_count"]} for row in rows]

    def get(self, project_id: str) -> dict[str, Any]:
        row = self._row(project_id)
        return {
            **self._summary(row),
            "words_per_cue": row["words_per_cue"],
            "cues": json.loads(row["cues_json"]),
            "style": json.loads(row["style_json"]),
            "preset": row["preset"],
            "framing": json.loads(row["framing_json"]),
        }

    def starting_style(self, width: int, height: int) -> tuple[dict[str, Any], str | None]:
        with self._connection() as connection:
            row = connection.execute("SELECT * FROM last_style").fetchone()
        if row is None:
            return default_style(width, height), "tiktok"
        style = json.loads(row["style_json"])
        return rescale_style(style, (row["width"], row["height"]), (width, height)), row["preset"]

    def by_job(self, job_id: str) -> dict[str, Any]:
        with self._connection() as connection:
            row = connection.execute("SELECT id FROM projects WHERE job_id = ?", (job_id,)).fetchone()
        if row is None:
            raise ProjectError(404, NOT_FOUND_MESSAGE)
        return self.get(row["id"])

    def video_path(self, project_id: str) -> Path:
        path = self._row_video(self._row(project_id))
        if not path.is_file():
            raise ProjectError(404, MISSING_VIDEO_MESSAGE)
        return path

    def thumbnail_path(self, project_id: str) -> Path:
        self._row(project_id)
        path = self.projects_dir / project_id / THUMBNAIL_NAME
        if not path.is_file():
            raise ProjectError(404, MISSING_VIDEO_MESSAGE)
        return path

    def check_source(self, source: VideoSource) -> None:
        if source.adopt is None and source.path.resolve().is_relative_to(self.projects_dir):
            raise ProjectError(422, PROJECT_COPY_MESSAGE)

    def _place_video(self, folder: Path, source: VideoSource) -> tuple[str, str]:
        self.check_source(source)
        if source.adopt is None:
            return "path", str(source.path)
        name = f"video-{secrets.token_hex(4)}{Path(source.name).suffix.casefold()}"
        source.adopt(folder / name)
        return "copy", name

    def create(self, project: NewProject, thumbnail: Path | None) -> str:
        project_id = str(uuid.uuid4())
        folder = self.projects_dir / project_id
        folder.mkdir()
        source = project.source
        now = _now()
        try:
            if thumbnail is not None:
                shutil.copyfile(thumbnail, folder / THUMBNAIL_NAME)
            kind, path = self._place_video(folder, source)
            with self._lock, self._connection() as connection:
                connection.execute(
                    "INSERT INTO projects (id, job_id, name, source_name, source_kind, source_path, duration_s,"
                    " width, height, language, model, words_per_cue, cues_json, style_json, preset, revision,"
                    " exported_revision, created_at, updated_at)"
                    " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, NULL, ?, ?)",
                    (
                        project_id,
                        project.job_id,
                        Path(source.name).stem.strip()[:MAX_NAME_LENGTH] or FALLBACK_NAME,
                        source.name,
                        kind,
                        path,
                        source.duration,
                        source.width,
                        source.height,
                        project.language,
                        project.model,
                        project.words_per_cue,
                        _dump(project.cues),
                        _dump(project.style),
                        project.preset,
                        now,
                        now,
                    ),
                )
        except BaseException:
            shutil.rmtree(folder, ignore_errors=True)
            raise
        return project_id

    def save(self, project_id: str, data: ProjectSave) -> int:
        payload = data.model_dump(mode="json")
        payload["cues"] = [cue.model_dump(mode="json", exclude_none=True) for cue in data.cues]
        with self._lock:
            row = self._idle_row(project_id)
            if row["revision"] != data.revision:
                raise ProjectError(409, CONFLICT_MESSAGE)
            width, height = output_size(payload["framing"], (row["width"], row["height"]))
            if not cues_are_valid(payload["cues"], row["duration_s"]) or not style_fits(data.style, width, height):
                raise ProjectError(422, INVALID_DATA_MESSAGE)
            revision = data.revision + 1
            restyled = (json.loads(row["style_json"]), row["preset"]) != (payload["style"], data.preset)
            with self._connection() as connection:
                connection.execute(
                    "UPDATE projects SET cues_json = ?, style_json = ?, preset = ?, framing_json = ?,"
                    " words_per_cue = ?, revision = ?, updated_at = ? WHERE id = ?",
                    (
                        _dump(payload["cues"]),
                        _dump(payload["style"]),
                        data.preset,
                        _dump(payload["framing"]),
                        data.words_per_cue,
                        revision,
                        _now(),
                        project_id,
                    ),
                )
                if restyled:
                    connection.execute(
                        "REPLACE INTO last_style (id, style_json, preset, width, height) VALUES (1, ?, ?, ?, ?)",
                        (_dump(payload["style"]), data.preset, width, height),
                    )
        return revision

    def rename(self, project_id: str, name: str) -> dict[str, Any]:
        clean = name.strip()
        if not 1 <= len(clean) <= MAX_NAME_LENGTH:
            raise ProjectError(422, INVALID_DATA_MESSAGE)
        with self._lock:
            self._row(project_id)
            with self._connection() as connection:
                connection.execute("UPDATE projects SET name = ? WHERE id = ?", (clean, project_id))
        return self.get(project_id)

    def delete(self, project_id: str) -> None:
        with self._lock:
            self._idle_row(project_id)
            with self._connection() as connection:
                connection.execute("DELETE FROM projects WHERE id = ?", (project_id,))
        shutil.rmtree(self.projects_dir / project_id, ignore_errors=True)

    def relocate(self, project_id: str, source: VideoSource) -> dict[str, Any]:
        with self._lock:
            row = self._idle_row(project_id)
            folder = self.projects_dir / project_id
            folder.mkdir(exist_ok=True)
            old_copy = self._row_video(row) if row["source_kind"] == "copy" else None
            framing = json.loads(row["framing_json"])
            style = rescale_style(
                json.loads(row["style_json"]),
                output_size(framing, (row["width"], row["height"])),
                output_size(framing, (source.width, source.height)),
            )
            cues = fit_cues(json.loads(row["cues_json"]), source.duration)
            kind, path = self._place_video(folder, source)
            with self._connection() as connection:
                connection.execute(
                    "UPDATE projects SET source_name = ?, source_kind = ?, source_path = ?, duration_s = ?,"
                    " width = ?, height = ?, cues_json = ?, style_json = ?, revision = revision + 1,"
                    " updated_at = ? WHERE id = ?",
                    (
                        source.name,
                        kind,
                        path,
                        source.duration,
                        source.width,
                        source.height,
                        _dump(cues),
                        _dump(style),
                        _now(),
                        project_id,
                    ),
                )
        if old_copy is not None:
            try:
                old_copy.unlink(missing_ok=True)
            except OSError:
                pass
        return self.get(project_id)

    @contextmanager
    def working(self, project_id: str, revision: int) -> Iterator[dict[str, Any]]:
        project = self.begin(project_id, revision)
        try:
            yield project
        finally:
            self.end(project_id)

    def begin(self, project_id: str, revision: int) -> dict[str, Any]:
        with self._lock:
            row = self._idle_row(project_id)
            if row["revision"] != revision:
                raise ProjectError(409, CONFLICT_MESSAGE)
            project = self.get(project_id)
            self._working.add(project_id)
            return project

    def end(self, project_id: str) -> None:
        with self._lock:
            self._working.discard(project_id)

    def mark_exported(self, project_id: str, revision: int) -> None:
        with self._lock, self._connection() as connection:
            connection.execute(
                "UPDATE projects SET exported_revision = ? WHERE id = ?", (revision, project_id)
            )
