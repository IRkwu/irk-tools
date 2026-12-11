from __future__ import annotations

import asyncio
import os
from pathlib import Path
import stat
import threading
from typing import Any, Callable, Literal

import anyio
from fastapi.responses import FileResponse, JSONResponse, Response
from pydantic import BaseModel, ConfigDict, Field
from starlette.types import Message, Receive, Scope, Send

LocalTool = Literal["audio", "trim", "compress", "speed", "speed_audio", "trim_audio", "transcribe", "convert_video"]
PreviewTool = Literal["audio", "trim", "compress", "speed", "speed_audio", "trim_audio", "transcribe", "convert_video"]
WaveformTool = Literal["trim_audio", "transcribe", "speed_audio"]


class LocalPickRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    tool: LocalTool


class LocalJobRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    tool: LocalTool
    token: str = Field(min_length=1, max_length=128)
    options: dict[str, Any]


class _PreviewStopped(Exception):
    pass


class _PreviewStream:
    def __init__(self, client: Any) -> None:
        self.client = client
        self.loop = asyncio.get_running_loop()
        self.stopped = False
        self._send_scope: anyio.CancelScope | None = None

    def stop(self, abort_client: Callable[[Any], None] | None = None) -> None:
        self.stopped = True
        if self._send_scope is not None:
            self._send_scope.cancel()
        if abort_client is not None and self.client is not None:
            abort_client(self.client)

    async def send(self, send: Send, message: Message) -> None:
        if self.stopped:
            raise _PreviewStopped
        with anyio.CancelScope() as self._send_scope:
            await send(message)
        self._send_scope = None
        if self.stopped:
            raise _PreviewStopped


class PreviewStreams:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._active: set[_PreviewStream] = set()
        self._closed = False

    def add(self, stream: _PreviewStream) -> bool:
        with self._lock:
            if self._closed:
                return False
            self._active.add(stream)
            return True

    def discard(self, stream: _PreviewStream) -> None:
        with self._lock:
            self._active.discard(stream)

    def close(self, abort_client: Callable[[Any], None] | None = None) -> None:
        with self._lock:
            self._closed = True
            streams = list(self._active)
        for stream in streams:
            try:
                stream.loop.call_soon_threadsafe(stream.stop, abort_client)
            except RuntimeError:
                pass


def regular_file_stat(path: Path) -> os.stat_result | None:
    try:
        result = path.stat()
    except OSError:
        return None
    return result if stat.S_ISREG(result.st_mode) else None


class PreviewResponse(FileResponse):
    def __init__(
        self, path: Path, *, streams: PreviewStreams, missing_detail: str, **kwargs: Any
    ) -> None:
        super().__init__(path, **kwargs)
        self._streams = streams
        self._missing_detail = missing_detail

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        stream = _PreviewStream(scope.get("client"))
        if not self._streams.add(stream):
            await Response(status_code=503)(scope, receive, send)
            return
        held_start: Message | None = None
        failure: Exception | None = None

        async def watch_disconnect() -> None:
            while (await receive())["type"] != "http.disconnect":
                pass
            stream.stop()

        async def guarded_send(message: Message) -> None:
            nonlocal held_start
            if message["type"] == "http.response.start":
                held_start = message
                return
            if held_start is not None:
                start, held_start = held_start, None
                await stream.send(send, start)
            await stream.send(send, message)

        try:
            async with anyio.create_task_group() as group:
                group.start_soon(watch_disconnect)
                try:
                    await super().__call__(scope, receive, guarded_send)
                except _PreviewStopped:
                    pass
                except Exception as error:
                    failure = error
                group.cancel_scope.cancel()
        finally:
            self._streams.discard(stream)
        if held_start is not None and isinstance(failure, OSError):
            await JSONResponse({"detail": self._missing_detail}, status_code=404)(
                scope, receive, send
            )
        elif failure is not None:
            raise failure
        elif held_start is not None:
            await Response(status_code=503)(scope, receive, send)
