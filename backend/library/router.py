from __future__ import annotations

from collections.abc import AsyncIterator, Callable
import json
import logging
import sqlite3
from typing import Annotated, Literal, TypeVar

import anyio
from fastapi import APIRouter, HTTPException, Query, Request, Response
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse, StreamingResponse
from pydantic import BaseModel, ValidationError
from starlette.concurrency import iterate_in_threadpool

from ..core.jobs import JobManager, UnknownJobError, safe_output_name
from . import vocabulary
from .ask import AskService
from .store import (
    EXPIRED_MESSAGE,
    INVALID_DATA_MESSAGE,
    NOT_FOUND_MESSAGE,
    NOTHING_TO_SAVE_MESSAGE,
    OPEN_ERROR_MESSAGE,
    OPERATION_ERROR_MESSAGE,
    UNFINISHED_MESSAGE,
    Library,
    LibraryError,
)
from .schemas import (
    CatalogCreate,
    CatalogOrder,
    CatalogUpdate,
    ConversationUpdate,
    QuestionCreate,
    TranscriptOrder,
    TranscriptSave,
    TranscriptUpdate,
    VocabularyApply,
    VocabularyCheck,
    VocabularyRejection,
    VocabularyWord,
)
from ..tools.transcribe.service import format_srt, format_txt


logger = logging.getLogger(__name__)

ModelT = TypeVar("ModelT", bound=BaseModel)
ResultT = TypeVar("ResultT")

router = APIRouter(prefix="/api/library")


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


def _ask(request: Request) -> AskService:
    service: AskService | None = request.app.state.ask
    if service is None:
        raise HTTPException(status_code=404, detail=NOT_FOUND_MESSAGE)
    return service


async def _call_ask(
    request: Request, operation: Callable[..., ResultT], *args: object
) -> ResultT:
    service = _ask(request)
    try:
        return await run_in_threadpool(operation, service, *args)
    except LibraryError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    except (sqlite3.Error, OSError) as exc:
        logger.exception("Falló una operación de Preguntar.")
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
    data = await _call(request, Library.overview)
    return {**data, "ask_enabled": request.app.state.ask is not None}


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


@router.put("/catalogs/order", status_code=204)
async def reorder_catalogs(request: Request) -> Response:
    payload = await _body(request, CatalogOrder)
    await _call(request, Library.reorder_catalogs, payload.ids)
    return Response(status_code=204)


@router.get("/transcripts")
async def list_transcripts(
    request: Request, catalog: Annotated[str, Query()], q: Annotated[str, Query()] = ""
) -> dict[str, object]:
    return {"transcripts": await _call(request, Library.list_transcripts, catalog, q)}


@router.put("/transcripts/order", status_code=204)
async def reorder_transcripts(request: Request) -> Response:
    payload = await _body(request, TranscriptOrder)
    await _call(request, Library.reorder_transcripts, payload.catalog, payload.ids)
    return Response(status_code=204)


@router.post("/transcripts", status_code=201)
async def save_transcript(request: Request, response: Response) -> dict[str, object]:
    payload = await _body(request, TranscriptSave)
    transcript, created = await _call(request, _save_from_job, request.app.state.manager, payload)
    if not created:
        response.status_code = 200
    indexer = request.app.state.indexer
    if created and indexer is not None:
        indexer.wake()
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


@router.get("/vocabulary")
async def list_vocabulary(request: Request) -> dict[str, object]:
    return await _call(request, vocabulary.list_words)


@router.post("/vocabulary", status_code=201)
async def add_vocabulary_word(request: Request) -> dict[str, object]:
    payload = await _body(request, VocabularyWord)
    return await _call(request, vocabulary.add_word, payload.text, payload.variant)


@router.get("/vocabulary/review")
async def review_vocabulary(request: Request, catalog: Annotated[str, Query()] = "all") -> dict[str, object]:
    return await _call(request, vocabulary.review, catalog)


@router.post("/vocabulary/rejections", status_code=204)
async def reject_correction(request: Request) -> Response:
    payload = await _body(request, VocabularyRejection)
    await _call(request, vocabulary.reject, payload.word_id, payload.found)
    return Response(status_code=204)


@router.delete("/vocabulary/rejections", status_code=204)
async def undo_rejection(
    request: Request, word_id: Annotated[str, Query()], found: Annotated[str, Query()]
) -> Response:
    await _call(request, vocabulary.undo_rejection, word_id, found)
    return Response(status_code=204)


@router.post("/vocabulary/check")
async def check_words(request: Request) -> dict[str, object]:
    payload = await _body(request, VocabularyCheck)
    return await _call(request, vocabulary.check, payload.words)


@router.post("/vocabulary/apply")
async def apply_vocabulary(request: Request) -> dict[str, int]:
    payload = await _body(request, VocabularyApply)
    result = await _call(request, vocabulary.apply_changes, payload.changes)
    indexer = request.app.state.indexer
    if result["transcripts"] and indexer is not None:
        indexer.wake()
    return result


@router.delete("/vocabulary/{word_id}", status_code=204)
async def delete_vocabulary_word(word_id: str, request: Request) -> Response:
    await _call(request, vocabulary.delete_word, word_id)
    return Response(status_code=204)


@router.get("/ask/status")
async def ask_status(request: Request, catalog: Annotated[str, Query()]) -> dict[str, object]:
    return await _call_ask(request, AskService.status, catalog)


@router.get("/catalogs/{catalog_id}/conversations")
async def list_conversations(catalog_id: str, request: Request) -> dict[str, object]:
    _ask(request)
    return {"conversations": await _call(request, Library.list_conversations, catalog_id)}


@router.post("/catalogs/{catalog_id}/conversations", status_code=201)
async def create_conversation(catalog_id: str, request: Request) -> dict[str, object]:
    _ask(request)
    return await _call(request, Library.create_conversation, catalog_id)


@router.get("/conversations/{conversation_id}")
async def get_conversation(conversation_id: str, request: Request) -> dict[str, object]:
    _ask(request)
    return await _call(request, Library.get_conversation, conversation_id)


@router.patch("/conversations/{conversation_id}")
async def rename_conversation(conversation_id: str, request: Request) -> dict[str, object]:
    _ask(request)
    payload = await _body(request, ConversationUpdate)
    return await _call(request, Library.rename_conversation, conversation_id, payload.title)


@router.delete("/conversations/{conversation_id}", status_code=204)
async def delete_conversation(conversation_id: str, request: Request) -> Response:
    _ask(request)
    await _call(request, Library.delete_conversation, conversation_id)
    return Response(status_code=204)


@router.post("/conversations/{conversation_id}/messages")
async def ask_question(conversation_id: str, request: Request) -> StreamingResponse:
    _ask(request)
    payload = await _body(request, QuestionCreate)
    run = await _call_ask(request, AskService.prepare, conversation_id, payload.question)

    async def body() -> AsyncIterator[str]:
        try:
            async for event in iterate_in_threadpool(run.events()):
                yield json.dumps(event, ensure_ascii=False) + "\n"
        finally:
            with anyio.CancelScope(shield=True):
                await run_in_threadpool(run.stop)

    return StreamingResponse(body(), media_type="application/x-ndjson")
