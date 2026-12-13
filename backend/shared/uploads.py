from __future__ import annotations

from dataclasses import dataclass
import os
from pathlib import Path
import secrets
import shutil
import threading
import time
from typing import Callable

from pydantic import BaseModel, ConfigDict, Field

from .local_files import LocalTool

DISK_MARGIN_BYTES = 1024**3
MISSING_UPLOAD = "Vuelve a seleccionar el archivo."


class UploadCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    tool: LocalTool
    name: str = Field(min_length=1, max_length=255)
    size: int = Field(gt=0)


class UploadError(Exception):
    def __init__(self, status: int, detail: str) -> None:
        super().__init__(detail)
        self.status = status
        self.detail = detail


@dataclass
class Upload:
    token: str
    tool: str
    name: str
    size: int
    path: Path
    touched: float
    received: int = 0
    pins: int = 0

    @property
    def complete(self) -> bool:
        return self.received == self.size

    def status(self) -> dict[str, object]:
        return {"received": self.received, "size": self.size, "complete": self.complete}


class UploadStore:
    def __init__(
        self,
        directory: Path,
        ttl_seconds: float,
        clock: Callable[[], float] = time.monotonic,
        on_remove: Callable[[Upload], None] = lambda upload: None,
    ) -> None:
        self.directory = Path(directory)
        self._ttl = ttl_seconds
        self._clock = clock
        self._on_remove = on_remove
        self._lock = threading.Lock()
        self._uploads: dict[str, Upload] = {}
        shutil.rmtree(self.directory, ignore_errors=True)
        self.directory.mkdir(parents=True, exist_ok=True)

    def create(self, tool: str, name: str, size: int, extension: str) -> Upload:
        with self._lock:
            self._cleanup_locked()
            for upload in list(self._uploads.values()):
                if upload.tool == tool:
                    if upload.pins:
                        raise UploadError(409, "Hay un trabajo en curso con el archivo anterior.")
                    self._remove_locked(upload)
            if shutil.disk_usage(self.directory).free < size + DISK_MARGIN_BYTES:
                raise UploadError(507, "No hay espacio suficiente en el PC para este archivo.")
            token = secrets.token_urlsafe(32)
            path = self.directory / f"{token}{extension}"
            path.open("xb").close()
            upload = Upload(token, tool, name, size, path, touched=self._clock())
            self._uploads[token] = upload
            return upload

    def get(self, token: str) -> Upload:
        with self._lock:
            self._cleanup_locked()
            return self._require_locked(token)

    def write(self, token: str, offset: int, data: bytes) -> Upload:
        with self._lock:
            upload = self._require_locked(token)
            if offset > upload.received:
                raise UploadError(409, "La parte no sigue a la anterior.")
            chunk = data[upload.received - offset:]
            if upload.received + len(chunk) > upload.size:
                raise UploadError(422, "La parte supera el tamaño declarado.")
            if chunk:
                with upload.path.open("r+b") as destination:
                    destination.seek(upload.received)
                    destination.write(chunk)
                upload.received += len(chunk)
            upload.touched = self._clock()
            return upload

    def delete(self, token: str) -> None:
        with self._lock:
            upload = self._require_locked(token)
            if upload.pins:
                raise UploadError(409, "Hay un trabajo en curso con este archivo.")
            self._remove_locked(upload)

    def adopt(self, token: str, destination: Path) -> None:
        with self._lock:
            upload = self._require_locked(token)
            if not upload.complete:
                raise UploadError(409, "Espera a que termine la subida.")
            try:
                os.replace(upload.path, destination)
            except OSError:
                shutil.copyfile(upload.path, destination)
            self._remove_locked(upload)

    def pin(self, token: str) -> None:
        with self._lock:
            self._require_locked(token).pins += 1

    def unpin(self, token: str) -> None:
        with self._lock:
            upload = self._uploads.get(token)
            if upload is not None and upload.pins:
                upload.pins -= 1
                upload.touched = self._clock()

    def cleanup(self) -> None:
        with self._lock:
            self._cleanup_locked()

    def _require_locked(self, token: str) -> Upload:
        upload = self._uploads.get(token)
        if upload is None:
            raise UploadError(404, MISSING_UPLOAD)
        return upload

    def _cleanup_locked(self) -> None:
        now = self._clock()
        for upload in list(self._uploads.values()):
            if not upload.pins and now - upload.touched > self._ttl:
                self._remove_locked(upload)

    def _remove_locked(self, upload: Upload) -> None:
        self._uploads.pop(upload.token, None)
        try:
            upload.path.unlink(missing_ok=True)
        except OSError:
            pass
        self._on_remove(upload)
