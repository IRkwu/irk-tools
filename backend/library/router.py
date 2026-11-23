from __future__ import annotations

from collections.abc import Callable
import logging
import re
import sqlite3
from typing import Annotated, Literal, TypeVar

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse
from pydantic import BaseModel, ValidationError

from ..core.jobs import JobManager, UnknownJobError, safe_output_name
from .store import (
    EXPIRED_MESSAGE,
    INVALID_DATA_MESSAGE,
    NOTHING_TO_SAVE_MESSAGE,
    OPEN_ERROR_MESSAGE,
    OPERATION_ERROR_MESSAGE,
    UNFINISHED_MESSAGE,
    Library,
    LibraryError,
)
from .schemas import CatalogCreate, CatalogUpdate, TranscriptSave, TranscriptUpdate
from ..tools.transcribe.service import format_srt, format_txt


logger = logging.getLogger(__name__)

ModelT = TypeVar("ModelT", bound=BaseModel)
ResultT = TypeVar("ResultT")

LOCAL_HOST = re.compile(r"(?:127\.0\.0\.1|localhost)(?::\d{1,5})?", re.IGNORECASE)
FORBIDDEN_HOST_MESSAGE = "Origen no permitido."


def _require_local_host(request: Request) -> None:
    hosts = request.headers.getlist("host")
    if len(hosts) != 1 or LOCAL_HOST.fullmatch(hosts[0]) is None:
        raise HTTPException(status_code=403, detail=FORBIDDEN_HOST_MESSAGE)


router = APIRouter(prefix="/api/library", dependencies=[Depends(_require_local_host)])


async def _body(request: Request, model: type[ModelT]) -> ModelT:
    content_type = request.headers.get("content-type", "").split(";", 1)[0].strip().casefold()
    if content_type != "application/json":
        raise HTTPException(status_code=422, detail=INVALID_DATA_MESSAGE)
    try:
        return model.model_validate(await request.json())
    except (ValueError, ValidationError) as exc:
        raise HTTPException(status_code=422, detail=INVALID_DATA_MESSAGE) from exc


async def _call(
    request: Request, operation: Callable[..., ResultT], *args: object, **kwargs: object
) -> ResultT:
    library: Library | None = request.app.state.library
    if library is None:
        raise HTTPException(status_code=503, detail=OPEN_ERROR_MESSAGE)
    try:
        return await run_in_threadpool(operation, library, *args, **kwargs)
    except LibraryError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    except (sqlite3.Error, OSError) as exc:
        logger.exception("Falló una operación de la biblioteca.")
        raise HTTPException(status_code=503, detail=OPERATION_ERROR_MESSAGE) from exc


def _save_from_job(
    library: Library, manager: JobManager, payload: TranscriptSave
) -> tuple[dict[str, object], bool]:
    existing = library.find_by_job(payload.job_id)
    if existing is not None:
        return existing, False
    try:
        with manager.hold(payload.job_id):
            view = manager.view(payload.job_id)
            if view["tool"] != "transcribe":
                raise LibraryError(422, NOTHING_TO_SAVE_MESSAGE)
            if view["status"] == "processing":
                raise LibraryError(409, UNFINISHED_MESSAGE)
            if view["status"] != "completed":
                raise LibraryError(422, NOTHING_TO_SAVE_MESSAGE)
            segments, _total = manager.segments(payload.job_id)
            if not segments:
                raise LibraryError(422, NOTHING_TO_SAVE_MESSAGE)
            metadata = manager.result(payload.job_id).metadata
            return (
                library.save_transcript(payload.job_id, payload.catalog_id, metadata, segments),
                True,
            )
    except UnknownJobError as exc:
        raise LibraryError(404, EXPIRED_MESSAGE) from exc


@router.get("")
async def overview(request: Request) -> dict[str, object]:
    return await _call(request, Library.overview)


@router.post("/catalogs", status_code=201)
async def create_catalog(request: Request) -> dict[str, object]:
    payload = await _body(request, CatalogCreate)
    return await _call(request, Library.create_catalog, payload.name, payload.icon)


@router.patch("/catalogs/{catalog_id}")
async def update_catalog(catalog_id: str, request: Request) -> dict[str, object]:
    payload = await _body(request, CatalogUpdate)
    return await _call(
        request, Library.update_catalog, catalog_id, name=payload.name, icon=payload.icon
    )


@router.delete("/catalogs/{catalog_id}", status_code=204)
async def delete_catalog(catalog_id: str, request: Request) -> Response:
    await _call(request, Library.delete_catalog, catalog_id)
    return Response(status_code=204)


@router.get("/transcripts")
async def list_transcripts(
    request: Request, catalog: Annotated[str, Query()], q: Annotated[str, Query()] = ""
) -> dict[str, object]:
    return {"transcripts": await _call(request, Library.list_transcripts, catalog, q)}


@router.post("/transcripts", status_code=201)
async def save_transcript(request: Request, response: Response) -> dict[str, object]:
    payload = await _body(request, TranscriptSave)
    transcript, created = await _call(request, _save_from_job, request.app.state.manager, payload)
    if not created:
        response.status_code = 200
    return transcript


@router.get("/transcripts/{transcript_id}")
async def get_transcript(transcript_id: str, request: Request) -> dict[str, object]:
    return await _call(request, Library.get_transcript, transcript_id)


@router.patch("/transcripts/{transcript_id}")
async def update_transcript(transcript_id: str, request: Request) -> dict[str, object]:
    payload = await _body(request, TranscriptUpdate)
    return await _call(
        request,
        Library.update_transcript,
        transcript_id,
        title=payload.title,
        move="catalog_id" in payload.model_fields_set,
        catalog_id=payload.catalog_id,
    )


@router.delete("/transcripts/{transcript_id}", status_code=204)
async def delete_transcript(transcript_id: str, request: Request) -> Response:
    await _call(request, Library.delete_transcript, transcript_id)
    return Response(status_code=204)


@router.get("/transcripts/{transcript_id}/audio")
async def transcript_audio(transcript_id: str, request: Request) -> FileResponse:
    path = await _call(request, Library.audio_file, transcript_id)
    return FileResponse(path, media_type="audio/mpeg")


@router.get("/transcripts/{transcript_id}/download")
async def download_transcript(
    transcript_id: str,
    request: Request,
    output_format: Annotated[Literal["txt", "srt"], Query(alias="format")] = "txt",
) -> Response:
    transcript = await _call(request, Library.get_transcript, transcript_id)
    segments = transcript["segments"]
    body = format_srt(segments) if output_format == "srt" else format_txt(segments)
    media_type = "application/x-subrip" if output_format == "srt" else "text/plain"
    filename = safe_output_name(f"{transcript['title']}.{output_format}", output_format, set())
    return Response(
        content=body.encode("utf-8"),
        media_type=media_type,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
