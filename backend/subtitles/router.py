from __future__ import annotations

from collections.abc import Callable, Iterator
from contextlib import contextmanager
from functools import lru_cache
import logging
from pathlib import Path
import sqlite3
from typing import Any, TypeVar

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import FileResponse
from pydantic import BaseModel, ValidationError

from ..core.access import is_loopback_client
from ..core.jobs import BusyError, JobManager, MissingExecutableError, ProcessingError, Result
from ..shared.file_picker import Selection
from ..shared.local_files import PreviewResponse
from ..shared.uploads import UploadError
from ..shared.video_output import VIDEO_MEDIA_TYPES, video_extension
from .cues import build_cues
from .fonts import InstalledFont, installed_fonts
from .schemas import (
    ProjectCreate,
    ProjectExport,
    ProjectRelocate,
    ProjectRename,
    ProjectSave,
)
from .service import (
    VideoInfo,
    burn_subtitles,
    check_transcribable,
    extract_audio_track,
    inspect_video,
    make_thumbnail,
    words_from_segments,
)
from .store import (
    INVALID_DATA_MESSAGE,
    MISSING_VIDEO_MESSAGE,
    OPEN_ERROR_MESSAGE,
    OPERATION_ERROR_MESSAGE,
    NewProject,
    ProjectError,
    SubtitleProjects,
    VideoSource,
)

logger = logging.getLogger(__name__)

TOOL = "subtitles"
EXPORT_TOOL = "subtitles_export"
MISSING_SELECTION_MESSAGE = "Vuelve a seleccionar el archivo."
CHANGED_VIDEO_MESSAGE = "El video cambió desde que se transcribió. Usa «Buscar video…»."
NO_CUES_MESSAGE = "No hay subtítulos para quemar."
MISSING_FONT_MESSAGE = "La fuente elegida no está instalada en el PC."

ModelT = TypeVar("ModelT", bound=BaseModel)

router = APIRouter(prefix="/api/subtitles")


@lru_cache(maxsize=1)
def available_fonts() -> dict[str, InstalledFont]:
    return installed_fonts()


def _json(model: type[ModelT]) -> Any:
    async def read(request: Request) -> ModelT:
        content_type = request.headers.get("content-type", "").split(";", 1)[0].strip().casefold()
        if content_type != "application/json":
            raise HTTPException(status_code=422, detail=INVALID_DATA_MESSAGE)
        try:
            return model.model_validate(await request.json())
        except (ValueError, ValidationError) as exc:
            raise HTTPException(status_code=422, detail=INVALID_DATA_MESSAGE) from exc

    return Depends(read)


@contextmanager
def _http_errors() -> Iterator[None]:
    try:
        yield
    except (ProjectError, UploadError) as exc:
        raise HTTPException(
            status_code=exc.status_code if isinstance(exc, ProjectError) else exc.status, detail=str(exc)
        ) from exc
    except BusyError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except MissingExecutableError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except ProcessingError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except (sqlite3.Error, OSError) as exc:
        logger.exception("Falló una operación de los proyectos de subtítulos.")
        raise HTTPException(status_code=503, detail=OPERATION_ERROR_MESSAGE) from exc


def _store(request: Request) -> SubtitleProjects:
    store: SubtitleProjects | None = request.app.state.subtitle_projects
    if store is None:
        raise HTTPException(status_code=503, detail=OPEN_ERROR_MESSAGE)
    return store


def _visible(request: Request, project: dict[str, Any]) -> dict[str, Any]:
    return project if is_loopback_client(request.scope) else {**project, "source_path": None}


def _selection(request: Request, token: str) -> Selection:
    selection = request.app.state.local_selections.lookup(TOOL, token)
    if selection is None or (selection.kind != "upload" and not is_loopback_client(request.scope)):
        raise HTTPException(status_code=404, detail=MISSING_SELECTION_MESSAGE)
    return selection


def _video_source(request: Request, token: str, selection: Selection, info: VideoInfo) -> VideoSource:
    uploads = request.app.state.uploads
    adopt = (lambda target: uploads.adopt(token, target)) if selection.kind == "upload" else None
    return VideoSource(selection.name, selection.path, info.duration, info.width, info.height, adopt)


def _launch(
    manager: JobManager,
    tool: str,
    run: Callable[[str, Path], Result],
    finish: Callable[[], None],
) -> dict[str, str]:
    try:
        job = manager.reserve(tool)
    except BaseException:
        finish()
        raise

    def execute(destination: Path) -> Result:
        try:
            return run(job.id, destination)
        finally:
            finish()

    try:
        manager.start(job.id, execute)
    except BaseException:
        finish()
        raise
    return {"id": job.id, "status": "processing"}


@router.get("/projects")
def list_projects(request: Request) -> dict[str, Any]:
    with _http_errors():
        return {"projects": [_visible(request, project) for project in _store(request).list()]}


@router.post("/projects", status_code=202)
def create_project(request: Request, payload: ProjectCreate = _json(ProjectCreate)) -> dict[str, str]:
    store = _store(request)
    selection = _selection(request, payload.token)
    state = request.app.state
    settings = state.settings
    manager: JobManager = state.manager
    with _http_errors():
        info = inspect_video(selection.path, selection.name, settings)
        check_transcribable(info)
        transcribe = state.subtitle_transcriber()
        source = _video_source(request, payload.token, selection, info)
        store.check_source(source)
        finish: Callable[[], None] = lambda: None
        if selection.kind == "upload":
            state.uploads.pin(payload.token)
            finish = lambda: state.uploads.unpin(payload.token)

        def run(job_id: str, destination: Path) -> Result:
            audio = extract_audio_track(selection.path, selection.name, info, destination, settings)
            transcript = transcribe(
                job_id, audio, audio.name, payload.options.model_dump(), destination / "transcripcion"
            )
            segments, _total = manager.segments(job_id)
            words = words_from_segments(segments, info.duration)
            thumbnail = make_thumbnail(selection.path, selection.name, info, destination, settings)
            style, preset = store.starting_style(info.width, info.height)
            store.create(
                NewProject(
                    job_id,
                    source,
                    str(transcript.metadata.get("language", payload.options.language)),
                    payload.options.model,
                    payload.words_per_cue,
                    build_cues(words, payload.words_per_cue),
                    style,
                    preset,
                ),
                thumbnail,
            )
            return Result(audio, audio.name, "audio/mpeg", message="Proyecto creado.")

        return _launch(manager, TOOL, run, finish)


@router.get("/projects/by-job/{job_id}")
def project_by_job(job_id: str, request: Request) -> dict[str, Any]:
    with _http_errors():
        return _visible(request, _store(request).by_job(job_id))


@router.get("/projects/{project_id}")
def get_project(project_id: str, request: Request) -> dict[str, Any]:
    with _http_errors():
        return _visible(request, _store(request).get(project_id))


@router.put("/projects/{project_id}")
def save_project(
    project_id: str, request: Request, payload: ProjectSave = _json(ProjectSave)
) -> dict[str, int]:
    with _http_errors():
        return {"revision": _store(request).save(project_id, payload)}


@router.patch("/projects/{project_id}")
def rename_project(
    project_id: str, request: Request, payload: ProjectRename = _json(ProjectRename)
) -> dict[str, Any]:
    with _http_errors():
        return _visible(request, _store(request).rename(project_id, payload.name))


@router.delete("/projects/{project_id}", status_code=204)
def delete_project(project_id: str, request: Request) -> Response:
    with _http_errors():
        _store(request).delete(project_id)
    return Response(status_code=204)


@router.get("/projects/{project_id}/video")
def project_video(project_id: str, request: Request) -> PreviewResponse:
    with _http_errors():
        path = _store(request).video_path(project_id)
        return PreviewResponse(
            path,
            streams=request.app.state.preview_streams,
            missing_detail=MISSING_VIDEO_MESSAGE,
            stat_result=path.stat(),
            media_type=VIDEO_MEDIA_TYPES.get(video_extension(path.name), "application/octet-stream"),
            headers={"Cache-Control": "no-store"},
        )


@router.get("/projects/{project_id}/thumbnail")
def project_thumbnail(project_id: str, request: Request) -> FileResponse:
    with _http_errors():
        path = _store(request).thumbnail_path(project_id)
        return FileResponse(path, media_type="image/jpeg", headers={"Cache-Control": "no-cache"})


@router.post("/projects/{project_id}/relocate")
def relocate_project(
    project_id: str, request: Request, payload: ProjectRelocate = _json(ProjectRelocate)
) -> dict[str, Any]:
    store = _store(request)
    selection = _selection(request, payload.token)
    with _http_errors():
        project = store.get(project_id)
        info = inspect_video(selection.path, selection.name, request.app.state.settings)
        if not payload.accept_duration and not info.same_duration(project["duration"]):
            return {"needs_confirmation": True, "duration": info.duration}
        source = _video_source(request, payload.token, selection, info)
        return _visible(request, store.relocate(project_id, source))


def _breaks_are_valid(line_breaks: list[list[int]], cues: list[dict[str, Any]]) -> bool:
    return len(line_breaks) == len(cues) and all(
        breaks == sorted(set(breaks)) and all(0 < position < len(cue["words"]) for position in breaks)
        for breaks, cue in zip(line_breaks, cues)
    )


@router.post("/projects/{project_id}/export", status_code=202)
def export_project(
    project_id: str, request: Request, payload: ProjectExport = _json(ProjectExport)
) -> dict[str, str]:
    store = _store(request)
    settings = request.app.state.settings
    manager: JobManager = request.app.state.manager
    with _http_errors():
        project = store.begin(project_id, payload.revision)
        try:
            if not project["cues"]:
                raise ProjectError(422, NO_CUES_MESSAGE)
            if not _breaks_are_valid(payload.line_breaks, project["cues"]):
                raise ProjectError(422, INVALID_DATA_MESSAGE)
            font = available_fonts().get(project["style"]["font"])
            if font is None:
                raise ProjectError(422, MISSING_FONT_MESSAGE)
            path = store.video_path(project_id)
            info = inspect_video(path, path.name, settings)
            if not info.matches(project["duration"], project["width"], project["height"]):
                raise ProjectError(409, CHANGED_VIDEO_MESSAGE)
        except BaseException:
            store.end(project_id)
            raise

        def run(job_id: str, destination: Path) -> Result:
            result = burn_subtitles(
                path,
                project["source_name"],
                info,
                project["name"],
                project["cues"],
                payload.line_breaks,
                project["style"],
                project["framing"],
                font,
                destination,
                settings,
                on_progress=lambda value, detail=None: manager.update_progress(job_id, value, detail),
            )
            store.mark_exported(project_id, payload.revision)
            return result

        return _launch(manager, EXPORT_TOOL, run, lambda: store.end(project_id))


@router.get("/fonts")
def list_fonts() -> dict[str, Any]:
    return {
        "fonts": [
            {"id": item.font.id, "name": item.font.name, "factor": item.factor, "bold": item.font.bold}
            for item in available_fonts().values()
        ]
    }


@router.get("/fonts/{font_id}")
def get_font(font_id: str) -> FileResponse:
    font = available_fonts().get(font_id)
    if font is None:
        raise HTTPException(status_code=404, detail=MISSING_FONT_MESSAGE)
    return FileResponse(font.path, media_type="font/ttf", headers={"Cache-Control": "max-age=86400"})
