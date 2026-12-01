from __future__ import annotations

from collections.abc import Callable, Iterator, Mapping, Sequence
from contextlib import closing
import re
import threading
from typing import Protocol

from .chunks import WORD, cited_numbers, format_clock, fts_query, fuse_rankings, nearest, strip_citations
from .ollama import OllamaError, model_installed
from .store import Library, LibraryError, normalize_text

CANDIDATES = 30
TOP_CHUNKS = 8
HISTORY_CHARS = 6000
REWRITE_MESSAGES = 6
REWRITE_ANSWER_CHARS = 500
QUERY_PREFIX = (
    "Instruct: Dada una pregunta, recupera fragmentos de transcripciones que la respondan\nQuery: "
)
BUSY_MESSAGE = "Espera a que termine la transcripción para preguntar."
NOT_READY_MESSAGE = "Todavía no hay transcripciones listas en este catálogo."
EMPTY_ANSWER_MESSAGE = "Ollama no devolvió una respuesta. Vuelve a intentar."
SYSTEM_PROMPT = (
    "Eres un asistente que responde preguntas sobre las transcripciones del catálogo «{catalog}». "
    "Responde en español, en texto plano sin Markdown, de forma breve y directa, usando solo la "
    "información de los fragmentos numerados que vienen con la pregunta. Cada línea de un fragmento "
    "empieza con el minuto del audio en que se dijo, entre paréntesis, por ejemplo (04:12); si "
    "preguntan cuándo se dijo algo, responde con ese minuto. Lo dicho más tarde puede corregir lo "
    "anterior, así que fíjate en el orden. Cita cada dato con el minuto de la línea de donde lo "
    "sacaste y el número de su fragmento, por ejemplo: quedaron a las tres y media (04:21) [2]. "
    "Si los fragmentos no contienen la "
    "respuesta, di: «No encontré eso en las transcripciones de {catalog}.» No inventes datos. Si te "
    "piden resumir todo el catálogo o listar sus temas generales, explica que solo ves algunos "
    "fragmentos relacionados con la pregunta y que no puedes resumir el catálogo completo."
)
REWRITE_PROMPT = (
    "Reescribe la última pregunta del usuario para que se entienda sin la conversación anterior. "
    "Responde solo con la pregunta reescrita, sin explicaciones."
)
PUBLIC_SOURCE_KEYS = ("n", "transcript_id", "title", "start_s", "end_s")
CLOCK = r"\d{1,2}:\d{2}(?::\d{2})?"
CLOCKS = re.compile(rf"\(({CLOCK}(?:,\s*{CLOCK})*)\)")


class AskClient(Protocol):
    def installed_models(self) -> set[str]: ...

    def embed(self, model: str, texts: Sequence[str]) -> list[list[float]]: ...

    def chat(self, model: str, messages: Sequence[Mapping[str, str]]) -> str: ...

    def stream_chat(self, model: str, messages: Sequence[Mapping[str, str]]) -> Iterator[str]: ...


def _history_content(message: Mapping[str, object]) -> str:
    text = str(message["text"])
    return strip_citations(text) if message["role"] == "assistant" else text


def history_window(
    messages: Sequence[Mapping[str, object]], limit: int = HISTORY_CHARS
) -> list[dict[str, str]]:
    selected: list[dict[str, str]] = []
    used = 0
    pairs = [messages[index : index + 2] for index in range(0, len(messages) - 1, 2)]
    for pair in reversed(pairs):
        size = sum(len(str(message["text"])) for message in pair)
        if used + size > limit:
            break
        selected[0:0] = [
            {"role": str(message["role"]), "content": _history_content(message)} for message in pair
        ]
        used += size
    return selected


def rewrite_messages(messages: Sequence[Mapping[str, object]], question: str) -> list[dict[str, str]]:
    lines = []
    for message in messages[-REWRITE_MESSAGES:]:
        if message["role"] == "user":
            lines.append(f"Usuario: {message['text']}")
        else:
            lines.append(f"Asistente: {_history_content(message)[:REWRITE_ANSWER_CHARS]}")
    conversation = "\n".join(lines)
    return [
        {"role": "system", "content": REWRITE_PROMPT},
        {"role": "user", "content": f"Conversación:\n{conversation}\n\nÚltima pregunta: {question}"},
    ]


def answer_messages(
    catalog_name: str,
    sources: Sequence[Mapping[str, object]],
    history: Sequence[Mapping[str, str]],
    question: str,
) -> list[dict[str, str]]:
    blocks = [
        f"[{source['n']}] «{source['title']}», "
        f"{format_clock(float(source['start_s']))}–{format_clock(float(source['end_s']))}\n{source['text']}"
        for source in sources
    ]
    fragments = "\n\n".join(blocks)
    return [
        {"role": "system", "content": SYSTEM_PROMPT.format(catalog=catalog_name)},
        *[dict(message) for message in history],
        {"role": "user", "content": f"Fragmentos:\n\n{fragments}\n\nPregunta: {question}"},
    ]


def clean_rewrite(text: str, fallback: str) -> str:
    cleaned = text.strip().strip('"«»').strip()
    return cleaned or fallback


def public_source(source: Mapping[str, object]) -> dict[str, object]:
    return {key: source[key] for key in PUBLIC_SOURCE_KEYS}


def timed_text(segments: Sequence[tuple[float, str]]) -> str:
    return "\n".join(f"({format_clock(start)}) {text.strip()}" for start, text in segments)


def _terms(text: str) -> set[str]:
    return {term for term in WORD.findall(normalize_text(text)) if len(term) >= 3 or term.isdigit()}


def cited_snippets(text: str, number: int) -> list[str]:
    snippets = []
    for match in re.finditer(rf"\[{number}\]", text):
        before = text[: match.start()]
        cut = max(before.rfind(mark) for mark in (".", "!", "?", "\n", "]"))
        snippets.append(before[cut + 1 :])
    return snippets


def written_clocks(text: str) -> list[str]:
    return [clock for group in CLOCKS.findall(text) for clock in re.findall(CLOCK, group)]


def cited_moment(snippets: Sequence[str], segments: Sequence[tuple[float, str]], default: float) -> float:
    clocks = {clock for snippet in snippets for clock in written_clocks(snippet)}
    for start, _text in segments:
        if format_clock(start) in clocks:
            return start
    wanted = set().union(*(_terms(snippet) for snippet in snippets)) if snippets else set()
    if not wanted:
        return default
    segment_terms = [_terms(text) for _start, text in segments]
    frequency: dict[str, int] = {}
    for terms in segment_terms:
        for term in terms:
            frequency[term] = frequency.get(term, 0) + 1
    best, best_score = default, 0.0
    for (start, _text), terms in zip(segments, segment_terms):
        score = sum(1.0 / frequency[term] for term in terms & wanted)
        if score > best_score:
            best, best_score = start, score
    return best


def cited_sources(text: str, sources: Sequence[Mapping[str, object]]) -> list[dict[str, object]]:
    numbers = cited_numbers(text)
    clocks = written_clocks(text)
    cited = []
    for source in sources:
        number = int(source["n"])
        public = public_source(source)
        segments = source.get("segments")
        if number not in numbers:
            starts = {format_clock(start): start for start, _text in segments or []}
            mentioned = [starts[clock] for clock in clocks if clock in starts]
            if mentioned:
                public["start_s"] = mentioned[0]
                cited.append(public)
            continue
        if segments:
            public["start_s"] = cited_moment(cited_snippets(text, number), segments, float(source["start_s"]))
        cited.append(public)
    return cited


class AnswerRun:
    def __init__(
        self,
        library: Library,
        client: AskClient,
        model: str,
        conversation_id: str,
        question: str,
        sources: Sequence[Mapping[str, object]],
        messages: Sequence[Mapping[str, str]],
    ) -> None:
        self._library = library
        self._client = client
        self._model = model
        self._conversation_id = conversation_id
        self._question = question
        self._sources = list(sources)
        self._messages = list(messages)
        self._lock = threading.Lock()
        self._text = ""
        self._closed = False

    def events(self) -> Iterator[dict[str, object]]:
        yield {"type": "sources", "sources": [public_source(source) for source in self._sources]}
        try:
            with closing(self._client.stream_chat(self._model, self._messages)) as pieces:
                for piece in pieces:
                    with self._lock:
                        if self._closed:
                            return
                        self._text += piece
                    yield {"type": "token", "text": piece}
        except OllamaError as exc:
            self._close()
            yield {"type": "error", "message": str(exc)}
            return
        with self._lock:
            empty = not self._text.strip()
        if empty:
            self._close()
            yield {"type": "error", "message": EMPTY_ANSWER_MESSAGE}
            return
        message = self._finish(stopped=False)
        if message is not None:
            yield {"type": "done", "message": message}

    def stop(self) -> None:
        self._finish(stopped=True)

    def _close(self) -> None:
        with self._lock:
            self._closed = True

    def _finish(self, stopped: bool) -> dict[str, object] | None:
        with self._lock:
            if self._closed:
                return None
            self._closed = True
            text = self._text.strip()
        if not text:
            return None
        return self._library.append_exchange(
            self._conversation_id, self._question, text, cited_sources(text, self._sources), stopped
        )


class AskService:
    def __init__(
        self,
        library: Library,
        client: AskClient,
        *,
        ask_model: str,
        embed_model: str,
        is_busy: Callable[[], bool],
        skipped: Callable[[], set[str]] | None = None,
        progress: Callable[[], Mapping[str, object] | None] | None = None,
    ) -> None:
        self._library = library
        self._client = client
        self._ask_model = ask_model
        self._embed_model = embed_model
        self._is_busy = is_busy
        self._skipped = skipped
        self._progress = progress

    def _current_progress(self, catalog_id: str, pending: int) -> dict[str, object] | None:
        current = self._progress() if self._progress is not None and pending else None
        if not current or current["catalog_id"] != catalog_id:
            return None
        total = int(current["total"])
        percent = round(100 * int(current["done"]) / total) if total else 0
        return {"percent": percent, "title": current["title"], "paused": bool(current["paused"])}

    def status(self, catalog_id: str) -> dict[str, object]:
        counts = self._library.index_counts(self._embed_model, catalog_id)
        skipped = self._skipped() if self._skipped is not None else set()
        if skipped and counts["pending"]:
            counts["pending"] -= self._library.count_pending_among(self._embed_model, catalog_id, skipped)
        result: dict[str, object] = {
            "enabled": True,
            "model": self._ask_model,
            "reachable": True,
            "models_missing": [],
            **counts,
            "progress": self._current_progress(catalog_id, counts["pending"]),
        }
        try:
            installed = self._client.installed_models()
        except OllamaError:
            result["reachable"] = False
            return result
        result["models_missing"] = [
            model for model in (self._ask_model, self._embed_model) if not model_installed(model, installed)
        ]
        return result

    def search(self, catalog_id: str, query: str, vector: Sequence[float]) -> list[dict[str, object]]:
        rankings: list[list[int]] = []
        match = fts_query(query)
        if match:
            rankings.append(self._library.fts_chunk_ids(catalog_id, self._embed_model, match, CANDIDATES))
        rankings.append(nearest(vector, self._library.chunk_vectors(catalog_id, self._embed_model), CANDIDATES))
        top = fuse_rankings(rankings, TOP_CHUNKS)
        rows = self._library.chunks_by_ids(top)
        return self._merge([rows[item] for item in top if item in rows])

    def _merge(self, chosen: Sequence[Mapping[str, object]]) -> list[dict[str, object]]:
        order = {row["id"]: rank for rank, row in enumerate(chosen)}
        groups: list[dict[str, object]] = []
        for row in sorted(chosen, key=lambda item: (str(item["transcript_id"]), int(item["position"]))):
            last = groups[-1] if groups else None
            if (
                last is not None
                and last["transcript_id"] == row["transcript_id"]
                and int(row["position"]) == int(last["position"]) + 1
            ):
                last["position"] = row["position"]
                last["end_s"] = max(float(last["end_s"]), float(row["end_s"]))
                last["rank"] = min(int(last["rank"]), order[row["id"]])
            else:
                groups.append({**row, "rank": order[row["id"]]})
        groups.sort(key=lambda group: int(group["rank"]))
        sources: list[dict[str, object]] = []
        for number, group in enumerate(groups, start=1):
            segments = self._library.segments_in(
                str(group["transcript_id"]), float(group["start_s"]), float(group["end_s"])
            )
            sources.append(
                {
                    "n": number,
                    "transcript_id": group["transcript_id"],
                    "title": group["title"],
                    "start_s": group["start_s"],
                    "end_s": group["end_s"],
                    "text": timed_text(segments) if segments else group["text"],
                    "segments": segments,
                }
            )
        return sources

    def prepare(self, conversation_id: str, question: str) -> AnswerRun:
        if self._is_busy():
            raise LibraryError(409, BUSY_MESSAGE)
        conversation = self._library.get_conversation(conversation_id)
        catalog = self._library.catalog(str(conversation["catalog_id"]))
        if not self._library.index_counts(self._embed_model, str(catalog["id"]))["ready"]:
            raise LibraryError(409, NOT_READY_MESSAGE)
        history = conversation["messages"]
        try:
            query = question
            if history:
                query = clean_rewrite(
                    self._client.chat(self._ask_model, rewrite_messages(history, question)), question
                )
            vector = self._client.embed(self._embed_model, [QUERY_PREFIX + query])[0]
        except OllamaError as exc:
            raise LibraryError(503, str(exc)) from exc
        sources = self.search(str(catalog["id"]), query, vector)
        if not sources:
            raise LibraryError(409, NOT_READY_MESSAGE)
        messages = answer_messages(str(catalog["name"]), sources, history_window(history), question)
        return AnswerRun(
            self._library, self._client, self._ask_model, conversation_id, question, sources, messages
        )
