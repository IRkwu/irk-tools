from __future__ import annotations

from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass, field
import logging
import math
from pathlib import Path
import re
import shutil
import threading
import time
import uuid
from typing import Callable, Literal, Mapping

from pydantic import BaseModel, ConfigDict


logger = logging.getLogger(__name__)

JOB_CANCELLED_MESSAGE = "Trabajo cancelado."
_cancel_registrar: ContextVar[Callable[[Callable[[], None]], None] | None] = ContextVar(
    "job_cancel_registrar", default=None
)


def register_job_cancel(callback: Callable[[], None]) -> None:
    registrar = _cancel_registrar.get()
    if registrar is not None:
        registrar(callback)


class JobView(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    tool: str
    status: Literal["processing", "completed", "failed"]
    message: str | None
    filename: str | None
    download_url: str | None
    progress: float | None = None
    progress_detail: str | None = None
    error_code: str | None = None
    segment_count: int = 0


class ProcessingError(Exception):
    """Input or processing error with a message suitable for the user."""


class BusyError(Exception):
    """Raised when the single local processing slot is already occupied."""


class UnknownJobError(Exception):
    """Raised when a job identifier is not present in the in-memory registry."""


class NotReadyError(Exception):
    """Raised when a requested result has not completed successfully."""


class MissingExecutableError(ProcessingError):
    """Raised when a required local executable cannot be found."""


class CodedProcessingError(ProcessingError):
    def __init__(self, message: str, code: str) -> None:
        super().__init__(message)
        self.code = code


class JobCancelledError(CodedProcessingError):
    def __init__(self, message: str = "Transcripción cancelada.") -> None:
        super().__init__(message, "cancelled")


@dataclass(frozen=True)
class Result:
    path: Path
    filename: str
    media_type: str
    alternates: Mapping[str, "Result"] = field(default_factory=dict)
    message: str | None = None
    metadata: Mapping[str, object] = field(default_factory=dict)


@dataclass
class Job:
    id: str
    tool: str
    directory: Path
    status: Literal["processing", "completed", "failed"] = "processing"
    message: str | None = "Procesando."
    filename: str | None = None
    download_url: str | None = None
    result: Result | None = None
    created_at: float = field(default_factory=time.time)
    finished_at: float | None = None
    progress: float | None = None
    progress_detail: str | None = None
    error_code: str | None = None
    segments: list[dict[str, object]] = field(default_factory=list)
    _started: bool = False
    _cancel_callback: Callable[[], None] | None = None
    _cancel_requested: bool = False
    _holds: int = 0


Processor = Callable[[Path], Result]


def safe_output_name(
    original: str | Path, extension: str, used_names: set[str]
) -> str:
    """Return a unique, safe basename with the requested extension."""
    raw_name = str(original).replace("\\", "/").rsplit("/", 1)[-1]
    raw_stem = Path(raw_name).stem
    stem = re.sub(r"[^A-Za-z0-9._-]+", "_", raw_stem).strip("._-")
    if stem in {"", ".", ".."}:
        stem = "output"
    if re.fullmatch(r"CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9]", stem.split(".", 1)[0], re.IGNORECASE):
        stem = f"_{stem}"

    normalized_extension = extension.lstrip(".")
    if not re.fullmatch(r"[A-Za-z0-9]+", normalized_extension):
        raise ValueError("La extensión de salida no es válida")

    base_name = f"{stem}.{normalized_extension}"
    used_keys = {name.casefold() for name in used_names}
    candidate = base_name
    index = 2
    while candidate.casefold() in used_keys:
        candidate = f"{stem}-{index}.{normalized_extension}"
        index += 1
    used_names.add(candidate)
    return candidate


class JobManager:
    """Thread-safe in-memory job registry with one worker and a cleanup loop."""

    def __init__(
        self,
        root_dir: Path,
        *,
        ttl_seconds: float = 3600,
        cleanup_interval_seconds: float = 60,
    ) -> None:
        if isinstance(ttl_seconds, bool) or not isinstance(ttl_seconds, (int, float)):
            raise TypeError("ttl_seconds debe ser un número finito")
        if not math.isfinite(ttl_seconds) or ttl_seconds <= 0:
            raise ValueError("ttl_seconds debe ser finito y mayor que cero")
        if isinstance(cleanup_interval_seconds, bool) or not isinstance(
            cleanup_interval_seconds, (int, float)
        ):
            raise TypeError("cleanup_interval_seconds debe ser un número finito")
        if not math.isfinite(cleanup_interval_seconds) or cleanup_interval_seconds <= 0:
            raise ValueError("cleanup_interval_seconds debe ser finito y mayor que cero")

        self.root_dir = Path(root_dir).resolve()
        self.ttl_seconds = float(ttl_seconds)
        self.cleanup_interval_seconds = float(cleanup_interval_seconds)
        self.root_dir.mkdir(parents=True, exist_ok=True)

        self._remove_uuid_directories()

        self._lock = threading.RLock()
        self._jobs: dict[str, Job] = {}
        self._active_job_id: str | None = None
        self._closed = False
        self._close_complete = threading.Event()
        self._cleanup_stop = threading.Event()
        self._executor = ThreadPoolExecutor(
            max_workers=1, thread_name_prefix="tools-web-job"
        )
        self._cleanup_thread = threading.Thread(
            target=self._cleanup_loop,
            name="tools-web-cleanup",
            daemon=True,
        )
        self._cleanup_thread.start()

    def reserve(self, tool: str) -> Job:
        if not isinstance(tool, str) or not tool.strip():
            raise ValueError("tool debe ser un nombre no vacío")
        with self._lock:
            self._ensure_open_locked()
            if self._active_job_id is not None:
                raise BusyError("Ya hay un trabajo en proceso.")

            job_id = str(uuid.uuid4())
            directory = self.root_dir / job_id
            directory.mkdir(parents=False, exist_ok=False)
            job = Job(id=job_id, tool=tool, directory=directory)
            self._jobs[job_id] = job
            self._active_job_id = job_id
            return job

    @property
    def is_busy(self) -> bool:
        """Whether the single processing slot is reserved or running."""
        with self._lock:
            return self._active_job_id is not None

    def active_view(self) -> dict[str, object] | None:
        with self._lock:
            job = self._jobs.get(self._active_job_id or "")
            if job is None or not job._started:
                return None
            return self.view(job.id)

    def start(self, job_id: str, run: Processor) -> None:
        if not callable(run):
            raise TypeError("run debe ser invocable")
        with self._lock:
            self._ensure_open_locked()
            job = self._get_job_locked(job_id)
            if job.status != "processing" or job._started:
                raise NotReadyError("El trabajo ya fue iniciado o terminó.")
            if self._active_job_id != job_id:
                raise NotReadyError("El trabajo no conserva la reserva activa.")
            job._started = True

        try:
            self._executor.submit(self._execute, job_id, run)
        except RuntimeError as exc:
            self._finish_failure(job_id, "El gestor de trabajos está cerrado.")
            raise RuntimeError("El gestor de trabajos está cerrado.") from exc

    def fail(self, job_id: str, message: str) -> None:
        with self._lock:
            self._ensure_open_locked()
            job = self._get_job_locked(job_id)
            if job._started or job.status != "processing":
                raise NotReadyError("Solo se puede fallar una reserva sin iniciar.")
            self._finish_locked(job, "failed", _message_or_default(message))
            self._release_slot_locked(job_id)

    def view(self, job_id: str) -> dict[str, object]:
        with self._lock:
            job = self._get_job_locked(job_id)
            return JobView(
                id=job.id,
                tool=job.tool,
                status=job.status,
                message=job.message,
                filename=job.filename,
                download_url=job.download_url,
                progress=job.progress,
                progress_detail=job.progress_detail,
                error_code=job.error_code,
                segment_count=len(job.segments),
            ).model_dump()

    def result(self, job_id: str, output_format: str | None = None) -> Result:
        with self._lock:
            job = self._get_job_locked(job_id)
            if job.status != "completed" or job.result is None:
                raise NotReadyError("El resultado todavía no está disponible.")
            if output_format is None:
                return job.result
            try:
                return job.result.alternates[output_format]
            except KeyError as exc:
                raise UnknownJobError("No existe ese formato de salida.") from exc

    def update_progress(
        self, job_id: str, progress: float, detail: str | None = None
    ) -> None:
        with self._lock:
            job = self._get_job_locked(job_id)
            job.progress = min(max(float(progress), 0.0), 100.0)
            if detail is not None:
                job.progress_detail = detail

    def append_segment(self, job_id: str, segment: dict[str, object]) -> None:
        with self._lock:
            self._get_job_locked(job_id).segments.append(dict(segment))

    def segments(
        self, job_id: str, after: int = 0
    ) -> tuple[list[dict[str, object]], int]:
        with self._lock:
            job = self._get_job_locked(job_id)
            return [dict(item) for item in job.segments[after:]], len(job.segments)

    def set_cancel_callback(self, job_id: str, callback: Callable[[], None]) -> None:
        with self._lock:
            job = self._get_job_locked(job_id)
            job._cancel_callback = callback
            should_cancel = job._cancel_requested
        if should_cancel:
            callback()

    def cancel(self, job_id: str) -> None:
        with self._lock:
            job = self._get_job_locked(job_id)
            if job.status != "processing" or not job._started:
                raise NotReadyError("El trabajo no se puede cancelar.")
            job._cancel_requested = True
            callback = job._cancel_callback
        if callback is not None:
            callback()

    @contextmanager
    def hold(self, job_id: str) -> Iterator[None]:
        with self._lock:
            job = self._get_job_locked(job_id)
            job._holds += 1
        try:
            yield
        finally:
            with self._lock:
                job._holds -= 1

    def cleanup(self, now: float | None = None) -> None:
        current_time = time.time() if now is None else now
        if isinstance(current_time, bool) or not isinstance(current_time, (int, float)):
            raise TypeError("now debe ser un número finito")
        if not math.isfinite(current_time):
            raise ValueError("now debe ser finito")

        expired: list[Job] = []
        with self._lock:
            for job_id, job in tuple(self._jobs.items()):
                if (
                    job.status in {"completed", "failed"}
                    and job.finished_at is not None
                    and job.finished_at + self.ttl_seconds <= current_time
                    and job_id != self._active_job_id
                    and job._holds == 0
                ):
                    expired.append(job)
                    del self._jobs[job_id]

        for job in expired:
            self._remove_job_directory(job.directory)

    def close(self) -> None:
        with self._lock:
            if self._closed:
                is_owner = False
            else:
                self._closed = True
                is_owner = True
        if not is_owner:
            self._close_complete.wait()
            return

        try:
            self._cleanup_stop.set()
            if self._cleanup_thread is not threading.current_thread():
                self._cleanup_thread.join()

            self._cancel_active_job()
            self._executor.shutdown(wait=True, cancel_futures=True)
            self._remove_uuid_directories()
            with self._lock:
                self._jobs.clear()
                self._active_job_id = None
        finally:
            self._close_complete.set()

    def _cancel_active_job(self) -> None:
        with self._lock:
            job = self._jobs.get(self._active_job_id or "")
            if job is None or not job._started:
                return
            job._cancel_requested = True
            callback = job._cancel_callback
        if callback is not None:
            try:
                callback()
            except Exception:
                logger.exception("No se pudo cancelar el trabajo activo al cerrar.")

    def _cleanup_loop(self) -> None:
        while not self._cleanup_stop.wait(self.cleanup_interval_seconds):
            try:
                self.cleanup()
            except OSError:
                continue

    def _execute(self, job_id: str, run: Processor) -> None:
        with self._lock:
            job = self._jobs.get(job_id)
            if job is None:
                return
            destination = job.directory

        try:
            token = _cancel_registrar.set(
                lambda callback: self.set_cancel_callback(job_id, callback)
            )
            try:
                result = run(destination)
            finally:
                _cancel_registrar.reset(token)
            if not isinstance(result, Result):
                raise TypeError("El procesador no devolvió un Result válido.")
            if not result.path.is_file():
                raise ProcessingError("No se encontró el archivo de salida.")
            resolved_output = result.path.resolve()
            resolved_destination = destination.resolve()
            if not resolved_output.is_relative_to(resolved_destination):
                raise ProcessingError("El archivo de salida está fuera del trabajo.")
            if not result.filename or Path(result.filename).name != result.filename:
                raise ProcessingError("El nombre del archivo de salida no es válido.")
        except ProcessingError as exc:
            message = _message_or_default(str(exc))
            self._finish_failure(job_id, message, getattr(exc, "code", None))
        except Exception:
            self._finish_failure(job_id, "No se pudo completar el trabajo.")
        else:
            self._finish_success(job_id, result)
        finally:
            with self._lock:
                self._release_slot_locked(job_id)

    def _finish_success(self, job_id: str, result: Result) -> None:
        with self._lock:
            job = self._jobs.get(job_id)
            if job is None:
                return
            job.result = result
            job.filename = result.filename
            job.download_url = f"/api/jobs/{job.id}/download"
            if job.progress is not None:
                job.progress = 100.0
            self._finish_locked(
                job, "completed", result.message or "Trabajo completado."
            )
            self._release_slot_locked(job_id)

    def _finish_failure(
        self, job_id: str, message: str, error_code: str | None = None
    ) -> None:
        with self._lock:
            job = self._jobs.get(job_id)
            if job is None:
                return
            try:
                self._remove_job_directory(job.directory)
            except OSError:
                pass
            job.error_code = error_code
            self._finish_locked(job, "failed", _message_or_default(message))
            self._release_slot_locked(job_id)

    def _finish_locked(
        self, job: Job, status: Literal["completed", "failed"], message: str
    ) -> None:
        job.status = status
        job.message = message
        job.finished_at = time.time()
        if status == "failed":
            job.result = None
            job.filename = None
            job.download_url = None

    def _release_slot_locked(self, job_id: str) -> None:
        if self._active_job_id == job_id:
            self._active_job_id = None

    def _get_job_locked(self, job_id: str) -> Job:
        try:
            return self._jobs[job_id]
        except KeyError as exc:
            raise UnknownJobError("No existe ese trabajo.") from exc

    def _ensure_open_locked(self) -> None:
        if self._closed:
            raise RuntimeError("El gestor de trabajos está cerrado.")

    def _remove_uuid_directories(self) -> None:
        for child in self.root_dir.iterdir():
            if not child.is_dir() or child.is_symlink():
                continue
            try:
                parsed = uuid.UUID(child.name)
            except (ValueError, AttributeError):
                continue
            if str(parsed) == child.name:
                try:
                    self._remove_job_directory(child)
                except OSError as exc:
                    logger.warning("No se pudo limpiar el directorio %s: %s", child, exc)

    @staticmethod
    def _remove_job_directory(directory: Path) -> None:
        if directory.is_dir() and not directory.is_symlink():
            shutil.rmtree(directory)


def _message_or_default(message: str) -> str:
    if isinstance(message, str) and message.strip():
        return message.strip()
    return "No se pudo completar el trabajo."
