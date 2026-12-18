from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager, suppress
from functools import partial
import json
import logging
import re
import shutil
import sqlite3
import tempfile
from pathlib import Path
from typing import Annotated, Literal
from urllib.parse import urlsplit

from fastapi import Depends, FastAPI, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import ValidationError
from starlette.datastructures import MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from .core.access import AccessGuardMiddleware, is_loopback_client
from .core.config import (
    MAX_AUDIO_BYTES,
    MAX_VIDEO_BYTES,
    MULTIPART_MARGIN_BYTES,
    UPLOAD_CHUNK_BYTES,
    Settings,
)
from .tools.images.service import process_images
from .tools.convert_audio.service import convert_audios
from .tools.convert_video.service import convert_video
from .core.jobs import (
    BusyError,
    Job,
    JobManager,
    MissingExecutableError,
    NotReadyError,
    ProcessingError,
    UnknownJobError,
)
from .library.ask import Activity, AskService
from .library.indexer import Indexer
from .library.ollama import OllamaClient
from .library.store import Library, LibraryError
from .library.router import router as library_router
from .library.vocabulary import hint as vocabulary_hint
from .subtitles.router import router as subtitles_router
from .subtitles.store import ProjectError, SubtitleProjects
from .tools.mp4_to_mp3.service import extract_audio
from .tools.trim_audio.service import trim_audio
from .tools.trim_video.service import trim_video
from .tools.compress_video.service import compress_video
from .tools.change_speed.service import change_audio_speed, change_speed
from .shared.local_files import (
    LocalTool,
    WaveformTool,
    LocalJobRequest,
    LocalPickRequest,
    PreviewResponse,
    PreviewStreams,
    PreviewTool,
    regular_file_stat,
)
from .shared.uploads import UploadCreate, UploadError, UploadStore
from .shared.ffmpeg import (
    CONVERT_AUDIO_DEMUXERS,
    CONVERT_VIDEO_DEMUXERS,
    _find_executable,
    probe_media,
    validate_audio_or_video_source,
    validate_convert_audio_source,
)
from .shared.hardware import detect_hardware
from .shared.media_info import summarize_media
from .shared.waveform import WaveformRunner
from .tools.mp4_to_mp3.schemas import AudioOptions
from .tools.compress_video.schemas import CompressOptions
from .tools.change_speed.schemas import SpeedAudioOptions, SpeedOptions
from .tools.images.schemas import ImageOptions
from .tools.convert_audio.schemas import ConvertAudioOptions
from .tools.convert_video.schemas import ConvertVideoOptions
from .core.jobs import JobView
from .tools.transcribe.schemas import TranscribeOptions
from .shared.trim import TrimOptions
from .shared.file_picker import (
    LocalSelections,
    NativeFilePicker,
    PickerBusyError,
    PickerUnavailableError,
    Selection,
)
from .core.runtime import exclusive_lock, runtime_lock_path
from .tools.transcribe.service import (
    MISSING_WHISPER_MESSAGE,
    TRANSCRIBE_EXTENSION_ERROR,
    transcribe_audio,
    whisper_available,
)


logger = logging.getLogger(__name__)
_CHUNK_SIZE = 1024 * 1024
_MAX_REQUEST_BYTES = max(MAX_VIDEO_BYTES, MAX_AUDIO_BYTES) + MULTIPART_MARGIN_BYTES
_CONTENT_LENGTH_RE = re.compile(r"[0-9]+", re.ASCII)
_IMAGE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".webp"}
_VIDEO_EXTENSIONS = set(CONVERT_VIDEO_DEMUXERS)
_CONVERT_AUDIO_EXTENSIONS = set(CONVERT_AUDIO_DEMUXERS)
_TRANSCRIBE_EXTENSIONS = _CONVERT_AUDIO_EXTENSIONS | _VIDEO_EXTENSIONS
_CONVERT_VIDEO_EXTENSIONS = set(CONVERT_VIDEO_DEMUXERS)
_CONVERT_AUDIO_EXTENSION_ERROR = "Usa archivos MP3, M4A, WAV, FLAC, OGG, OPUS o AAC."
_CONVERT_VIDEO_EXTENSION_ERROR = "Usa un video MP4, MOV, MKV, WebM o AVI."
_SPEED_AUDIO_EXTENSION_ERROR = "Usa un archivo MP3, WAV, M4A, FLAC, OGG, OPUS o AAC."
_LOCAL_EXTENSIONS = {
    "audio": _VIDEO_EXTENSIONS,
    "trim": _VIDEO_EXTENSIONS,
    "compress": _VIDEO_EXTENSIONS,
    "speed": _VIDEO_EXTENSIONS,
    "speed_audio": _CONVERT_AUDIO_EXTENSIONS,
    "trim_audio": _CONVERT_AUDIO_EXTENSIONS,
    "transcribe": _TRANSCRIBE_EXTENSIONS,
    "convert_video": _CONVERT_VIDEO_EXTENSIONS,
    "subtitles": _CONVERT_VIDEO_EXTENSIONS,
}
_LOCAL_EXTENSION_ERRORS = {
    "audio": _CONVERT_VIDEO_EXTENSION_ERROR,
    "trim": _CONVERT_VIDEO_EXTENSION_ERROR,
    "compress": _CONVERT_VIDEO_EXTENSION_ERROR,
    "speed": _CONVERT_VIDEO_EXTENSION_ERROR,
    "speed_audio": _SPEED_AUDIO_EXTENSION_ERROR,
    "trim_audio": _SPEED_AUDIO_EXTENSION_ERROR,
    "transcribe": TRANSCRIBE_EXTENSION_ERROR,
    "convert_video": _CONVERT_VIDEO_EXTENSION_ERROR,
    "subtitles": _CONVERT_VIDEO_EXTENSION_ERROR,
}
_PREVIEW_MEDIA_TYPES = {
    ".mp4": "video/mp4",
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav",
    ".m4a": "audio/mp4",
    ".flac": "audio/flac",
    ".ogg": "audio/ogg",
    ".opus": "audio/ogg",
    ".aac": "audio/aac",
    ".m4v": "video/mp4",
    ".mov": "video/quicktime",
    ".webm": "video/webm",
    ".mkv": "video/x-matroska",
    ".avi": "video/x-msvideo",
}
_MISSING_SELECTION = "Vuelve a seleccionar el archivo."
FRONTEND_ROUTES = (
    "/convertir",
    "/convertir/imagenes",
    "/convertir/audios",
    "/convertir/videos",
    "/extraer-audio",
    "/recortar",
    "/recortar/videos",
    "/recortar/audios",
    "/comprimir-video",
    "/cambiar-velocidad",
    "/cambiar-velocidad/videos",
    "/cambiar-velocidad/audios",
    "/transcribir",
    "/subtitular-video",
    "/biblioteca",
    "/vocabulario",
)


def parse_options(
    tool: str, raw: str
) -> (
    ImageOptions
    | AudioOptions
    | TrimOptions
    | CompressOptions
    | SpeedOptions
    | SpeedAudioOptions
    | TranscribeOptions
    | ConvertAudioOptions
    | ConvertVideoOptions
):
    models = {
        "images": ImageOptions,
        "audio": AudioOptions,
        "trim": TrimOptions,
        "compress": CompressOptions,
        "speed": SpeedOptions,
        "speed_audio": SpeedAudioOptions,
        "trim_audio": TrimOptions,
        "transcribe": TranscribeOptions,
        "convert_audio": ConvertAudioOptions,
        "convert_video": ConvertVideoOptions,
    }
    model = models.get(tool)
    if model is None:
        raise HTTPException(status_code=422, detail="Herramienta no válida.")
    try:
        data = json.loads(raw)
        return model.model_validate(data)
    except (json.JSONDecodeError, ValidationError, TypeError, ValueError) as exc:
        raise HTTPException(
            status_code=422, detail="Revisa las opciones de la herramienta."
        ) from exc


def _extension(filename: str | None) -> str:
    basename = (filename or "").replace("\\", "/").rsplit("/", 1)[-1]
    if not basename:
        return ""
    return Path(basename).suffix.casefold()


def _transcribe_limit(filename: str | None, limits: Settings) -> int:
    return limits.max_video_bytes if _extension(filename) in _VIDEO_EXTENSIONS else limits.max_audio_bytes


async def _ensure_client_connected(request: Request) -> None:
    if await request.is_disconnected():
        raise HTTPException(status_code=499, detail="La carga se canceló.")


def _validate_uploads(tool: str, files: list[UploadFile], settings: Settings) -> None:
    if not files:
        raise HTTPException(status_code=422, detail="Selecciona al menos un archivo.")

    if tool == "images":
        if len(files) > settings.max_images:
            raise HTTPException(
                status_code=422,
                detail=f"Selecciona como máximo {settings.max_images} imágenes.",
            )
        allowed_extensions = _IMAGE_EXTENSIONS
    elif tool == "trim_audio":
        if len(files) != 1:
            raise HTTPException(
                status_code=422,
                detail="Selecciona un solo archivo de audio.",
            )
        allowed_extensions = _CONVERT_AUDIO_EXTENSIONS
    elif tool == "transcribe":
        if len(files) != 1:
            raise HTTPException(
                status_code=422,
                detail="Selecciona un solo archivo.",
            )
        allowed_extensions = _TRANSCRIBE_EXTENSIONS
    elif tool == "speed_audio":
        if len(files) != 1:
            raise HTTPException(status_code=422, detail="Selecciona un solo archivo de audio.")
        allowed_extensions = _CONVERT_AUDIO_EXTENSIONS
    elif tool == "convert_audio":
        if len(files) > settings.max_convert_audio_files:
            raise HTTPException(
                status_code=422,
                detail=f"Selecciona como máximo {settings.max_convert_audio_files} audios.",
            )
        allowed_extensions = _CONVERT_AUDIO_EXTENSIONS
    elif tool == "convert_video":
        if len(files) != 1:
            raise HTTPException(status_code=422, detail="Selecciona un solo video.")
        allowed_extensions = _CONVERT_VIDEO_EXTENSIONS
    else:
        if len(files) != 1:
            raise HTTPException(
                status_code=422,
                detail="Selecciona un solo video.",
            )
        allowed_extensions = _VIDEO_EXTENSIONS

    for upload in files:
        if _extension(upload.filename) not in allowed_extensions:
            if tool == "images":
                detail = "Usa archivos PNG, JPEG o WebP."
            elif tool == "transcribe":
                detail = TRANSCRIBE_EXTENSION_ERROR
            elif tool in ("speed_audio", "trim_audio"):
                detail = _SPEED_AUDIO_EXTENSION_ERROR
            elif tool == "convert_audio":
                detail = _CONVERT_AUDIO_EXTENSION_ERROR
            elif tool == "convert_video":
                detail = _CONVERT_VIDEO_EXTENSION_ERROR
            else:
                detail = _CONVERT_VIDEO_EXTENSION_ERROR
            raise HTTPException(status_code=422, detail=detail)


def _require_video_executables() -> None:
    for name, label in (("ffmpeg", "FFmpeg"), ("ffprobe", "FFprobe")):
        if shutil.which(name) is None:
            raise MissingExecutableError(f"No se encontró {label} en PATH.")


async def _close_uploads(files: list[UploadFile]) -> None:
    import asyncio

    if not files:
        return
    closing = asyncio.gather(
        *(upload.close() for upload in files), return_exceptions=True
    )
    try:
        await asyncio.shield(closing)
    except asyncio.CancelledError:
        await closing
        raise


def _origin_matches_host(origin: str, host: str) -> bool:
    try:
        return urlsplit(origin).netloc == host
    except ValueError:
        return False


def _require_same_origin(request: Request) -> None:
    host = request.headers.get("host", "")
    origin = request.headers.get("origin")
    if origin is not None and not _origin_matches_host(origin, host):
        raise HTTPException(status_code=403, detail="Origen no permitido.")
    fetch_site = request.headers.get("sec-fetch-site")
    if fetch_site is not None and fetch_site != "same-origin":
        raise HTTPException(status_code=403, detail="Origen no permitido.")


_LOCAL_PICKER_ONLY = "El selector de archivos solo funciona en el propio PC."


def _require_loopback_client(request: Request) -> None:
    if not is_loopback_client(request.scope):
        raise HTTPException(status_code=403, detail=_LOCAL_PICKER_ONLY)


def _selection(request: Request, tool: str, token: str) -> Selection:
    selection = request.app.state.local_selections.lookup(tool, token)
    if selection is None or (selection.kind != "upload" and not is_loopback_client(request.scope)):
        raise HTTPException(status_code=404, detail=_MISSING_SELECTION)
    return selection


async def _clean_uploads_periodically(uploads: UploadStore, interval_seconds: float) -> None:
    while True:
        await asyncio.sleep(interval_seconds)
        try:
            await run_in_threadpool(uploads.cleanup)
        except OSError:
            logger.exception("No se pudieron limpiar las subidas vencidas.")


def _require_local_json(request: Request) -> None:
    _require_same_origin(request)
    content_type = request.headers.get("content-type", "").split(";", 1)[0].strip()
    if content_type.casefold() != "application/json":
        raise HTTPException(status_code=415, detail="La solicitud debe ser JSON.")


def _content_length_rejection(
    raw_length: str | None, limit: int = _MAX_REQUEST_BYTES
) -> JSONResponse | None:
    if raw_length is None:
        return JSONResponse(
            status_code=411,
            content={"detail": "La carga debe incluir Content-Length."},
        )
    if _CONTENT_LENGTH_RE.fullmatch(raw_length) is None:
        return JSONResponse(
            status_code=400,
            content={"detail": "Content-Length no es válido."},
        )
    try:
        content_length = int(raw_length)
    except ValueError:
        return JSONResponse(
            status_code=400,
            content={"detail": "Content-Length no es válido."},
        )
    if content_length > limit:
        return JSONResponse(
            status_code=413,
            content={"detail": "La carga supera el tamaño máximo permitido."},
        )
    return None


class UploadGuardMiddleware:
    def __init__(self, app: ASGIApp, chunk_limit: int = UPLOAD_CHUNK_BYTES) -> None:
        self.app = app
        self.chunk_limit = chunk_limit

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        request = Request(scope)
        path = request.url.path
        if request.method == "POST" and path == "/api/jobs":
            rejection = _content_length_rejection(request.headers.get("content-length"))
            if rejection is not None:
                await rejection(scope, receive, send)
                return

        if request.method == "PUT" and path.startswith("/api/uploads/"):
            rejection = _content_length_rejection(
                request.headers.get("content-length"), self.chunk_limit
            )
            if rejection is not None:
                await rejection(scope, receive, send)
                return

        if path != "/" and not path.startswith("/static/"):
            await self.app(scope, receive, send)
            return

        async def send_with_cache_policy(message: Message) -> None:
            if message["type"] == "http.response.start":
                message.setdefault("headers", [])
                MutableHeaders(scope=message)["Cache-Control"] = "no-cache"
            await send(message)

        await self.app(scope, receive, send_with_cache_policy)


def _is_transcribing(manager: JobManager) -> bool:
    view = manager.active_view()
    return view is not None and view["tool"] in {"transcribe", "subtitles"}


def create_app(settings: Settings | None = None) -> FastAPI:
    limits = settings or Settings()
    frontend_dir = Path(__file__).resolve().parents[1] / "frontend"
    index_path = frontend_dir / "index.html"
    upload_spool_dir = limits.root_dir.parent / "uploads"
    staged_dir = limits.root_dir.parent / "staged"

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        with exclusive_lock(runtime_lock_path(limits.root_dir)):
            previous_tempdir = tempfile.tempdir
            manager: JobManager | None = None
            upload_cleanup: asyncio.Task[None] | None = None
            try:
                upload_spool_dir.mkdir(parents=True, exist_ok=True)
                tempfile.tempdir = str(upload_spool_dir)
                manager = JobManager(
                    limits.root_dir,
                    ttl_seconds=limits.ttl_seconds,
                    cleanup_interval_seconds=limits.cleanup_interval_seconds,
                )
                app.state.manager = manager
                app.state.uploads = UploadStore(
                    staged_dir,
                    limits.upload_ttl_seconds,
                    on_remove=lambda upload: app.state.local_selections.forget(upload.tool, upload.token),
                )
                upload_cleanup = asyncio.create_task(
                    _clean_uploads_periodically(app.state.uploads, limits.cleanup_interval_seconds)
                )
                app.state.file_picker = NativeFilePicker()
                app.state.waveforms = WaveformRunner()
                try:
                    app.state.library = Library(limits.library_dir)
                except (LibraryError, sqlite3.Error, OSError):
                    logger.exception("No se pudo abrir la biblioteca.")
                    app.state.library = None
                try:
                    app.state.subtitle_projects = SubtitleProjects(limits.library_dir.parent / "subtitulos")
                except (ProjectError, sqlite3.Error, OSError):
                    logger.exception("No se pudieron abrir los proyectos de subtítulos.")
                    app.state.subtitle_projects = None
                if app.state.library is not None and limits.ollama_enabled:
                    ollama = OllamaClient(limits.ollama_url)
                    is_transcribing = partial(_is_transcribing, manager)
                    activity = Activity()
                    app.state.indexer = Indexer(
                        app.state.library,
                        ollama,
                        limits.embed_model,
                        is_transcribing,
                        summary_model=limits.ask_model,
                        is_answering=activity.active,
                    )
                    app.state.ask = AskService(
                        app.state.library,
                        ollama,
                        ask_model=limits.ask_model,
                        embed_model=limits.embed_model,
                        is_busy=is_transcribing,
                        skipped=app.state.indexer.failed_ids,
                        progress=app.state.indexer.progress,
                        summary_skipped=app.state.indexer.summary_failed_ids,
                        activity=activity,
                    )
                    app.state.indexer.start()
                yield
            finally:
                if upload_cleanup is not None:
                    upload_cleanup.cancel()
                    with suppress(asyncio.CancelledError):
                        await upload_cleanup
                try:
                    try:
                        if app.state.indexer is not None:
                            app.state.indexer.close()
                        if app.state.waveforms is not None:
                            app.state.waveforms.close()
                        if app.state.file_picker is not None:
                            app.state.file_picker.close()
                    finally:
                        if manager is not None:
                            manager.close()
                finally:
                    app.state.manager = None
                    app.state.uploads = None
                    app.state.file_picker = None
                    app.state.waveforms = None
                    app.state.library = None
                    app.state.subtitle_projects = None
                    app.state.ask = None
                    app.state.indexer = None
                    tempfile.tempdir = previous_tempdir

    app = FastAPI(lifespan=lifespan)
    app.state.settings = limits
    app.state.manager = None
    app.state.uploads = None
    app.state.library = None
    app.state.subtitle_projects = None
    app.state.ask = None
    app.state.indexer = None
    app.state.file_picker = None
    app.state.waveforms = None
    app.state.local_selections = LocalSelections()
    app.state.hardware = None
    app.state.preview_streams = PreviewStreams()
    app.state.upload_spool_dir = upload_spool_dir
    app.include_router(library_router)
    app.include_router(subtitles_router, dependencies=[Depends(_require_same_origin)])

    app.add_middleware(UploadGuardMiddleware, chunk_limit=limits.upload_chunk_bytes)
    app.add_middleware(AccessGuardMiddleware, settings=limits)

    def current_hotwords() -> str:
        library: Library | None = app.state.library
        if library is None:
            return ""
        try:
            return vocabulary_hint(library)
        except (sqlite3.Error, OSError):
            logger.exception("No se pudo leer el vocabulario.")
            return ""

    def run_transcription(
        job_id: str,
        source: Path,
        original_name: str,
        options,
        destination: Path,
    ):
        manager: JobManager = app.state.manager
        return transcribe_audio(
            source,
            original_name,
            options,
            destination,
            limits,
            on_progress=lambda value: manager.update_progress(job_id, value),
            on_segment=lambda segment: manager.append_segment(job_id, segment),
            register_cancel=lambda callback: manager.set_cancel_callback(
                job_id, callback
            ),
            hotwords=current_hotwords(),
        )

    def subtitle_transcriber():
        _require_video_executables()
        if not whisper_available():
            raise MissingExecutableError(MISSING_WHISPER_MESSAGE)

        def transcribe(job_id: str, source: Path, name: str, choice: dict[str, str], destination: Path):
            return run_transcription(
                job_id, source, name, TranscribeOptions(**choice, skip_silence=True), destination
            )

        return transcribe

    app.state.subtitle_transcriber = subtitle_transcriber

    @app.post("/api/jobs", status_code=202)
    async def submit_job(
        request: Request,
        tool: Annotated[str, Form()],
        options: Annotated[str, Form()],
        files: Annotated[list[UploadFile], File()],
    ) -> dict[str, str]:
        job: Job | None = None
        saved_inputs: list[Path] = []
        started = False
        manager: JobManager = request.app.state.manager
        try:
            parsed_options = parse_options(tool, options)
            _validate_uploads(tool, files, limits)
            if tool in {
                "audio",
                "trim",
                "compress",
                "speed",
                "speed_audio",
                "trim_audio",
                "transcribe",
                "convert_audio",
                "convert_video",
            }:
                try:
                    _require_video_executables()
                except MissingExecutableError as exc:
                    raise HTTPException(status_code=503, detail=str(exc)) from exc
            if tool == "transcribe" and not whisper_available():
                raise HTTPException(status_code=503, detail=MISSING_WHISPER_MESSAGE)

            try:
                job = manager.reserve(tool)
            except BusyError as exc:
                raise HTTPException(status_code=409, detail=str(exc)) from exc

            per_file_limit = (
                limits.max_image_bytes
                if tool == "images"
                else limits.max_convert_audio_bytes
                if tool == "convert_audio"
                else _transcribe_limit(files[0].filename, limits)
                if tool == "transcribe"
                else limits.max_audio_bytes
                if tool in {"trim_audio", "speed_audio"}
                else limits.max_video_bytes
            )
            batch_limit = (
                limits.max_batch_bytes
                if tool == "images"
                else limits.max_convert_audio_batch_bytes
                if tool == "convert_audio"
                else _transcribe_limit(files[0].filename, limits)
                if tool == "transcribe"
                else limits.max_audio_bytes
                if tool in {"trim_audio", "speed_audio"}
                else limits.max_video_bytes
            )
            total_bytes = 0
            input_specs: list[tuple[Path, str]] = []
            for index, upload in enumerate(files, start=1):
                input_path = job.directory / f"input-{index:03}.bin"
                saved_inputs.append(input_path)
                file_bytes = 0
                with input_path.open("xb") as destination:
                    while True:
                        chunk = await upload.read(_CHUNK_SIZE)
                        if not chunk:
                            break
                        await _ensure_client_connected(request)
                        file_bytes += len(chunk)
                        total_bytes += len(chunk)
                        if file_bytes > per_file_limit or total_bytes > batch_limit:
                            raise HTTPException(
                                status_code=413,
                                detail="El archivo supera el tamaño permitido.",
                            )
                        destination.write(chunk)
                input_specs.append((input_path, upload.filename or "archivo"))

            worker_options = parsed_options.model_copy(deep=True)

            def report_progress(value: float, detail: str | None = None) -> None:
                manager.update_progress(job.id, value, detail)

            def run(destination: Path):
                if tool == "images":
                    return process_images(
                        input_specs,
                        worker_options,
                        destination,
                        limits,
                        on_progress=report_progress,
                    )
                if tool == "convert_audio":
                    return convert_audios(
                        input_specs,
                        worker_options,
                        destination,
                        limits,
                        on_progress=report_progress,
                    )
                source, original_name = input_specs[0]
                if tool == "convert_video":
                    return convert_video(
                        source,
                        original_name,
                        worker_options,
                        destination,
                        limits,
                        on_progress=report_progress,
                    )
                if tool == "audio":
                    return extract_audio(
                        source,
                        original_name,
                        worker_options,
                        destination,
                        limits,
                        on_progress=report_progress,
                    )
                if tool == "trim_audio":
                    return trim_audio(
                        source,
                        original_name,
                        worker_options,
                        destination,
                        limits,
                        on_progress=report_progress,
                    )
                if tool == "transcribe":
                    return run_transcription(
                        job.id, source, original_name, worker_options, destination
                    )
                if tool == "speed_audio":
                    return change_audio_speed(
                        source,
                        original_name,
                        worker_options,
                        destination,
                        limits,
                        on_progress=report_progress,
                    )
                if tool == "speed":
                    return change_speed(
                        source,
                        original_name,
                        worker_options,
                        destination,
                        limits,
                        on_progress=report_progress,
                    )
                if tool == "compress":
                    return compress_video(
                        source,
                        original_name,
                        worker_options,
                        destination,
                        limits,
                        on_progress=report_progress,
                    )
                return trim_video(
                    source,
                    original_name,
                    worker_options,
                    destination,
                    limits,
                    on_progress=report_progress,
                )

            await _ensure_client_connected(request)
            manager.start(job.id, run)
            started = True
            return {"id": job.id, "status": "processing"}
        except BaseException:
            if job is not None and not started:
                for path in saved_inputs:
                    try:
                        path.unlink(missing_ok=True)
                    except OSError:
                        pass
                try:
                    manager.fail(job.id, "No se pudo guardar la carga.")
                except Exception:
                    pass
            raise
        finally:
            await _close_uploads(files)

    @app.get("/api/transcribe/hardware", dependencies=[Depends(_require_same_origin)])
    async def transcribe_hardware(request: Request) -> dict[str, object]:
        if request.app.state.hardware is not None:
            return request.app.state.hardware
        detected = await run_in_threadpool(detect_hardware)
        if detected["gpu"] is not None:
            request.app.state.hardware = detected
        return detected

    @app.post(
        "/api/local-files/pick",
        dependencies=[Depends(_require_loopback_client), Depends(_require_local_json)],
    )
    async def pick_local_file(
        payload: LocalPickRequest, request: Request
    ) -> dict[str, object]:
        try:
            selected = await run_in_threadpool(
                request.app.state.file_picker.pick, payload.tool
            )
        except PickerBusyError as exc:
            raise HTTPException(status_code=409, detail="Ya hay un selector abierto.") from exc
        except PickerUnavailableError as exc:
            raise HTTPException(
                status_code=503, detail="No se pudo abrir el selector de archivos."
            ) from exc
        if selected is None:
            return {"cancelled": True}
        if selected.suffix.casefold() not in _LOCAL_EXTENSIONS[payload.tool]:
            raise HTTPException(
                status_code=422, detail=_LOCAL_EXTENSION_ERRORS[payload.tool]
            )
        try:
            size = selected.stat().st_size
        except OSError as exc:
            raise HTTPException(status_code=422, detail="No se pudo leer el archivo.") from exc
        size_limit = (
            _transcribe_limit(selected.name, limits)
            if payload.tool == "transcribe"
            else limits.max_audio_bytes
            if payload.tool in {"trim_audio", "speed_audio"}
            else limits.max_video_bytes
        )
        if size > size_limit:
            raise HTTPException(status_code=413, detail="El archivo supera el tamaño permitido.")
        token = request.app.state.local_selections.remember(payload.tool, selected)
        return {"cancelled": False, "token": token, "name": selected.name, "size": size}

    @app.get(
        "/api/local-files/{tool}/{token}/preview",
        dependencies=[Depends(_require_same_origin)],
    )
    async def preview_local_file(
        tool: PreviewTool, token: str, request: Request
    ) -> PreviewResponse:
        source = _selection(request, tool, token).path
        source_stat = await run_in_threadpool(regular_file_stat, source)
        if source_stat is None:
            raise HTTPException(status_code=404, detail=_MISSING_SELECTION)
        media_type = _PREVIEW_MEDIA_TYPES.get(source.suffix.casefold())
        if media_type is None:
            raise HTTPException(status_code=404, detail=_MISSING_SELECTION)
        return PreviewResponse(
            source,
            streams=request.app.state.preview_streams,
            missing_detail=_MISSING_SELECTION,
            stat_result=source_stat,
            media_type=media_type,
            headers={"Cache-Control": "no-store"},
        )

    @app.get(
        "/api/local-files/{tool}/{token}/info",
        dependencies=[Depends(_require_same_origin)],
    )
    async def local_file_info(
        tool: LocalTool, token: str, request: Request
    ) -> dict[str, object]:
        source = _selection(request, tool, token).path
        if await run_in_threadpool(regular_file_stat, source) is None:
            raise HTTPException(status_code=404, detail=_MISSING_SELECTION)
        try:
            metadata = await run_in_threadpool(probe_media, source, limits)
        except MissingExecutableError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc
        except ProcessingError as exc:
            raise HTTPException(
                status_code=422, detail="No se pudo analizar el archivo."
            ) from exc
        return summarize_media(metadata)

    @app.get(
        "/api/local-files/{tool}/{token}/waveform",
        dependencies=[Depends(_require_same_origin)],
    )
    async def local_waveform(
        tool: WaveformTool, token: str, request: Request
    ) -> dict[str, list[float]]:
        source = _selection(request, tool, token).path
        runner: WaveformRunner = request.app.state.waveforms

        def build() -> list[float]:
            ffprobe = _find_executable("ffprobe")
            ffmpeg = _find_executable("ffmpeg")
            if tool == "transcribe":
                source_path, _name, _metadata, duration, demuxer = validate_audio_or_video_source(
                    source, source.name, limits, ffprobe
                )
            else:
                source_path, _name, _metadata, duration, demuxer = validate_convert_audio_source(
                    source, source.name, limits, ffprobe, limits.max_audio_bytes
                )
            return runner.peaks(
                ffmpeg,
                source_path,
                demuxer,
                duration,
                limits.process_timeout_seconds,
            )

        try:
            peaks = await run_in_threadpool(build)
        except MissingExecutableError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc
        except ProcessingError as exc:
            raise HTTPException(
                status_code=422, detail="No se pudo generar la onda."
            ) from exc
        return {"peaks": peaks}

    @app.post(
        "/api/jobs/local",
        status_code=202,
        dependencies=[Depends(_require_local_json)],
    )
    async def submit_local_job(
        payload: LocalJobRequest, request: Request
    ) -> dict[str, str]:
        selection = _selection(request, payload.tool, payload.token)
        source = selection.path
        worker_options = parse_options(payload.tool, json.dumps(payload.options))
        try:
            _require_video_executables()
        except MissingExecutableError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc
        if payload.tool == "transcribe" and not whisper_available():
            raise HTTPException(status_code=503, detail=MISSING_WHISPER_MESSAGE)
        manager: JobManager = request.app.state.manager
        try:
            job = manager.reserve(payload.tool)
        except BusyError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        started = False
        uploads: UploadStore | None = request.app.state.uploads
        pinned = False
        try:
            processor = {
                "audio": extract_audio,
                "trim": trim_video,
                "compress": compress_video,
                "speed": change_speed,
                "speed_audio": change_audio_speed,
                "trim_audio": trim_audio,
                "convert_video": convert_video,
            }.get(payload.tool)

            def report_progress(value: float, detail: str | None = None) -> None:
                manager.update_progress(job.id, value, detail)

            def run(destination: Path):
                try:
                    if payload.tool == "transcribe":
                        return run_transcription(
                            job.id, source, selection.name, worker_options, destination
                        )
                    return processor(
                        source,
                        selection.name,
                        worker_options,
                        destination,
                        limits,
                        on_progress=report_progress,
                    )
                finally:
                    if pinned:
                        uploads.unpin(payload.token)

            if selection.kind == "upload" and uploads is not None:
                try:
                    uploads.pin(payload.token)
                except UploadError as exc:
                    raise HTTPException(status_code=exc.status, detail=exc.detail) from exc
                pinned = True
            manager.start(job.id, run)
            started = True
        except BaseException:
            if not started:
                if pinned:
                    try:
                        uploads.unpin(payload.token)
                    except Exception:
                        pass
                try:
                    manager.fail(job.id, "No se pudo iniciar el trabajo.")
                except Exception:
                    pass
            raise
        return {"id": job.id, "status": "processing"}

    def _upload_store(request: Request) -> UploadStore:
        store = request.app.state.uploads
        if store is None:
            raise HTTPException(status_code=503, detail="La herramienta local no está lista.")
        return store

    @app.post("/api/uploads", status_code=201, dependencies=[Depends(_require_local_json)])
    async def create_upload(payload: UploadCreate, request: Request) -> dict[str, object]:
        extension = _extension(payload.name)
        if extension not in _LOCAL_EXTENSIONS[payload.tool]:
            raise HTTPException(status_code=422, detail=_LOCAL_EXTENSION_ERRORS[payload.tool])
        size_limit = (
            _transcribe_limit(payload.name, limits)
            if payload.tool == "transcribe"
            else limits.max_audio_bytes
            if payload.tool in {"trim_audio", "speed_audio"}
            else limits.max_video_bytes
        )
        if payload.size > size_limit:
            raise HTTPException(status_code=413, detail="El archivo supera el tamaño permitido.")
        name = payload.name.replace("\\", "/").rsplit("/", 1)[-1]
        try:
            upload = await run_in_threadpool(
                _upload_store(request).create, payload.tool, name, payload.size, extension
            )
        except UploadError as exc:
            raise HTTPException(status_code=exc.status, detail=exc.detail) from exc
        return {"token": upload.token, "chunk_size": limits.upload_chunk_bytes}

    @app.put("/api/uploads/{token}", dependencies=[Depends(_require_same_origin)])
    async def write_upload(
        token: str, request: Request, offset: Annotated[int, Query(ge=0)]
    ) -> dict[str, object]:
        content_type = request.headers.get("content-type", "").split(";", 1)[0].strip()
        if content_type.casefold() != "application/octet-stream":
            raise HTTPException(
                status_code=415, detail="La parte debe enviarse como application/octet-stream."
            )
        data = await request.body()
        if len(data) > limits.upload_chunk_bytes:
            raise HTTPException(status_code=413, detail="La carga supera el tamaño máximo permitido.")
        try:
            upload = await run_in_threadpool(_upload_store(request).write, token, offset, data)
        except UploadError as exc:
            raise HTTPException(status_code=exc.status, detail=exc.detail) from exc
        if upload.complete:
            request.app.state.local_selections.store(
                upload.tool, upload.token, upload.path, kind="upload", name=upload.name
            )
        return upload.status()

    @app.get("/api/uploads/{token}")
    async def upload_status(token: str, request: Request) -> dict[str, object]:
        try:
            return _upload_store(request).get(token).status()
        except UploadError as exc:
            raise HTTPException(status_code=exc.status, detail=exc.detail) from exc

    @app.delete("/api/uploads/{token}", status_code=204, dependencies=[Depends(_require_same_origin)])
    async def delete_upload(token: str, request: Request) -> Response:
        try:
            await run_in_threadpool(_upload_store(request).delete, token)
        except UploadError as exc:
            raise HTTPException(status_code=exc.status, detail=exc.detail) from exc
        return Response(status_code=204)

    @app.get("/api/jobs/active", dependencies=[Depends(_require_same_origin)])
    async def active_job(request: Request) -> dict[str, dict[str, object] | None]:
        manager: JobManager = request.app.state.manager
        return {"job": manager.active_view()}

    @app.get("/api/jobs/{job_id}", response_model=JobView)
    async def get_job(job_id: str, request: Request) -> dict[str, object]:
        manager: JobManager = request.app.state.manager
        manager.cleanup()
        try:
            return manager.view(job_id)
        except UnknownJobError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @app.get("/api/jobs/{job_id}/download")
    async def download_job(
        job_id: str,
        request: Request,
        output_format: Annotated[
            Literal["txt", "srt"] | None, Query(alias="format")
        ] = None,
    ) -> FileResponse:
        manager: JobManager = request.app.state.manager
        manager.cleanup()
        try:
            result = manager.result(job_id, output_format)
        except UnknownJobError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except NotReadyError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        return FileResponse(
            result.path,
            filename=result.filename,
            media_type=result.media_type,
        )

    @app.get("/api/jobs/{job_id}/transcript")
    async def get_transcript(
        job_id: str,
        request: Request,
        after: Annotated[int, Query(ge=0)] = 0,
    ) -> dict[str, object]:
        manager: JobManager = request.app.state.manager
        try:
            segments, total = manager.segments(job_id, after)
        except UnknownJobError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        return {"segments": segments, "total": total}

    @app.post("/api/jobs/{job_id}/cancel", status_code=202)
    async def cancel_job(job_id: str, request: Request) -> dict[str, str]:
        manager: JobManager = request.app.state.manager
        try:
            await run_in_threadpool(manager.cancel, job_id)
        except UnknownJobError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except NotReadyError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        return {"id": job_id, "status": "cancelling"}

    @app.get("/api/health")
    async def health(request: Request) -> dict[str, bool]:
        manager: JobManager = request.app.state.manager
        return {
            "ffmpeg": shutil.which("ffmpeg") is not None,
            "ffprobe": shutil.which("ffprobe") is not None,
            "whisper": whisper_available(),
            "busy": manager.is_busy,
        }

    @app.get("/", include_in_schema=False)
    async def index():
        if not index_path.is_file():
            return JSONResponse(
                status_code=404,
                content={"detail": "La interfaz local todavía no está disponible."},
            )
        return FileResponse(index_path, media_type="text/html")

    for route in FRONTEND_ROUTES:
        app.add_api_route(route, index, methods=["GET"], include_in_schema=False)

    app.mount(
        "/static",
        StaticFiles(directory=str(frontend_dir), check_dir=False),
        name="static",
    )
    return app


app = create_app()
