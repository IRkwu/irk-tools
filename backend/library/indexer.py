from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
import logging
import threading
from typing import Protocol

from .chunks import build_chunks, embed_text, pack_vector
from .ollama import OllamaError
from .store import Library, LibraryError
from .summaries import (
    SUMMARY_SCHEMA,
    SUMMARY_VERSION,
    SummaryFormatError,
    build_sections,
    combine_steps,
    summarize_transcript,
)

logger = logging.getLogger(__name__)

BATCH_SIZE = 4
BUSY_WAIT_SECONDS = 5.0
ANSWER_WAIT_SECONDS = 1.0
RETRY_SECONDS = 60.0
CLOSE_TIMEOUT_SECONDS = 10.0
INTERNAL_FAILURE_LIMIT = 3
INDEX_STAGE = "index"
SUMMARY_STAGE = "summary"


class Embedder(Protocol):
    def embed(self, model: str, texts: Sequence[str]) -> list[list[float]]: ...

    def chat(
        self, model: str, messages: Sequence[Mapping[str, str]], schema: Mapping[str, object] | None = None
    ) -> str: ...


class _Stopped(Exception):
    pass


class Indexer:
    def __init__(
        self,
        library: Library,
        client: Embedder,
        model: str,
        is_busy: Callable[[], bool],
        *,
        busy_wait: float = BUSY_WAIT_SECONDS,
        retry_wait: float = RETRY_SECONDS,
        summary_model: str | None = None,
        is_answering: Callable[[], bool] | None = None,
        answer_wait: float = ANSWER_WAIT_SECONDS,
    ) -> None:
        self._library = library
        self._client = client
        self._model = model
        self._is_busy = is_busy
        self._busy_wait = busy_wait
        self._retry_wait = retry_wait
        self._summary_model = summary_model
        self._is_answering = is_answering
        self._answer_wait = answer_wait
        self._wake = threading.Event()
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self._current: tuple[str, str] | None = None
        self._failed: set[str] = set()
        self._summary_failed: set[str] = set()
        self._internal_failures: dict[tuple[str, str], int] = {}
        self._failed_lock = threading.Lock()
        self._progress: dict[str, object] | None = None
        self._progress_lock = threading.Lock()

    def start(self) -> None:
        self._thread = threading.Thread(target=self._loop, name="irk-indexer", daemon=True)
        self._thread.start()

    def wake(self) -> None:
        self._wake.set()

    def close(self) -> None:
        self._stop.set()
        self._wake.set()
        if self._thread is not None:
            self._thread.join(timeout=CLOSE_TIMEOUT_SECONDS)

    def failed_ids(self) -> set[str]:
        with self._failed_lock:
            return set(self._failed)

    def summary_failed_ids(self) -> set[str]:
        with self._failed_lock:
            return set(self._summary_failed)

    def progress(self) -> dict[str, object] | None:
        with self._progress_lock:
            return dict(self._progress) if self._progress is not None else None

    def _set_progress(self, value: dict[str, object] | None) -> None:
        with self._progress_lock:
            self._progress = value

    def _update_progress(self, **changes: object) -> None:
        with self._progress_lock:
            if self._progress is not None:
                self._progress.update(changes)

    def _advance(self) -> None:
        with self._progress_lock:
            if self._progress is not None:
                self._progress["done"] = int(self._progress["done"]) + 1

    def step(self) -> bool:
        return self.index_next() or self.summarize_next()

    def index_next(self) -> bool:
        failed = self.failed_ids()
        pending = [item for item in self._library.pending_transcripts(self._model) if item not in failed]
        if not pending:
            return False
        self._current = (INDEX_STAGE, pending[0])
        transcript = self._library.get_transcript(pending[0])
        title = str(transcript["title"])
        chunks = build_chunks(transcript["segments"])
        self._set_progress(
            {
                "transcript_id": str(transcript["id"]),
                "catalog_id": transcript["catalog_id"],
                "title": title,
                "stage": INDEX_STAGE,
                "done": 0,
                "total": len(chunks),
                "paused": False,
            }
        )
        try:
            vectors: list[bytes] = []
            for start in range(0, len(chunks), BATCH_SIZE):
                self._wait_while_busy()
                if self._stop.is_set():
                    return False
                batch = chunks[start : start + BATCH_SIZE]
                embeddings = self._client.embed(self._model, [embed_text(title, chunk.text) for chunk in batch])
                vectors.extend(pack_vector(vector) for vector in embeddings)
                self._update_progress(done=len(vectors))
            self._library.replace_chunks(
                str(transcript["id"]), self._model, chunks, vectors, int(transcript["text_revision"])
            )
        finally:
            self._set_progress(None)
        self._internal_failures.pop((INDEX_STAGE, pending[0]), None)
        self._current = None
        return True

    def summarize_next(self) -> bool:
        if self._summary_model is None:
            return False
        failed = self.summary_failed_ids()
        pending = [
            item
            for item in self._library.pending_summaries(self._summary_model, SUMMARY_VERSION)
            if item not in failed
        ]
        if not pending:
            return False
        transcript_id = pending[0]
        self._current = (SUMMARY_STAGE, transcript_id)
        transcript = self._library.get_transcript(transcript_id)
        sections = build_sections(transcript["segments"])
        self._set_progress(
            {
                "transcript_id": str(transcript["id"]),
                "catalog_id": transcript["catalog_id"],
                "title": str(transcript["title"]),
                "stage": SUMMARY_STAGE,
                "done": 0,
                "total": len(sections) + combine_steps(len(sections)),
                "paused": False,
            }
        )
        try:
            summary = summarize_transcript(str(transcript["title"]), sections, self._ask_summary, self._advance)
            self._library.save_summary(
                transcript_id, self._summary_model, SUMMARY_VERSION, summary, int(transcript["text_revision"])
            )
        except _Stopped:
            return False
        finally:
            self._set_progress(None)
        self._internal_failures.pop((SUMMARY_STAGE, transcript_id), None)
        self._current = None
        return True

    def _ask_summary(self, messages: list[dict[str, str]]) -> str:
        self._wait_while_busy()
        self._wait_while_answering()
        if self._stop.is_set():
            raise _Stopped
        return self._client.chat(str(self._summary_model), messages, schema=SUMMARY_SCHEMA)

    def _wait_while_busy(self) -> None:
        while not self._stop.is_set() and self._is_busy():
            self._update_progress(paused=True)
            self._stop.wait(self._busy_wait)
        self._update_progress(paused=False)

    def _wait_while_answering(self) -> None:
        while self._is_answering is not None and not self._stop.is_set() and self._is_answering():
            self._stop.wait(self._answer_wait)

    def _skip_current(self) -> None:
        if self._current is None:
            return
        stage, transcript_id = self._current
        with self._failed_lock:
            (self._summary_failed if stage == SUMMARY_STAGE else self._failed).add(transcript_id)

    def _record_internal_failure(self) -> None:
        if self._current is None:
            return
        count = self._internal_failures.get(self._current, 0) + 1
        if count >= INTERNAL_FAILURE_LIMIT:
            self._internal_failures.pop(self._current, None)
            self._skip_current()
        else:
            self._internal_failures[self._current] = count

    def _loop(self) -> None:
        while not self._stop.is_set():
            self._wake.clear()
            if self._stop.is_set():
                break
            try:
                while self.step():
                    pass
            except LibraryError as exc:
                if exc.status_code == 404:
                    continue
                logger.exception("No se pudo indexar una transcripción.")
                self._skip_current()
                self._stop.wait(self._retry_wait)
                continue
            except OllamaError as exc:
                logger.warning("Indexado en pausa: %s", exc)
                if exc.code == "internal":
                    self._record_internal_failure()
                self._stop.wait(self._retry_wait)
                continue
            except SummaryFormatError:
                logger.warning("Ollama devolvió una ficha inválida; se reintentará.")
                self._record_internal_failure()
                self._stop.wait(self._retry_wait)
                continue
            except Exception:
                logger.exception("No se pudo indexar una transcripción.")
                self._skip_current()
                self._stop.wait(self._retry_wait)
                continue
            self._wake.wait()
