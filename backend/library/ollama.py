from __future__ import annotations

from collections.abc import Iterator, Mapping, Sequence
from http.client import HTTPException
import json
from typing import Any
from urllib import error as urlerror
from urllib import request as urlrequest

UNREACHABLE_MESSAGE = "No se pudo conectar con Ollama. Ábrelo y vuelve a intentar."
MEMORY_MESSAGE = "Ollama se quedó sin memoria. Cierra otras apps que usen la GPU y vuelve a intentar."
INTERNAL_MESSAGE = "Ollama no pudo responder. Vuelve a intentar."
NUM_CTX = 8192
STATUS_TIMEOUT_SECONDS = 3.0
REQUEST_TIMEOUT_SECONDS = 300.0


def missing_model_message(model: str) -> str:
    return f"Falta el modelo {model}. Instálalo con: ollama pull {model}"


def model_installed(model: str, installed: set[str]) -> bool:
    return model in installed or f"{model}:latest" in installed


class OllamaError(Exception):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


def _error_from_text(text: str, model: str) -> OllamaError:
    lowered = text.casefold()
    if "not found" in lowered and "model" in lowered:
        return OllamaError("model_missing", missing_model_message(model))
    if "memory" in lowered:
        return OllamaError("memory", MEMORY_MESSAGE)
    return OllamaError("internal", INTERNAL_MESSAGE)


def _internal() -> OllamaError:
    return OllamaError("internal", INTERNAL_MESSAGE)


class OllamaClient:
    def __init__(self, base_url: str, timeout: float = REQUEST_TIMEOUT_SECONDS) -> None:
        self.base_url = base_url.rstrip("/")
        self.timeout = timeout
        self._opener = urlrequest.build_opener(urlrequest.ProxyHandler({}))

    def _open(self, path: str, payload: Mapping[str, object] | None, model: str, timeout: float) -> Any:
        data = None if payload is None else json.dumps(payload).encode("utf-8")
        request = urlrequest.Request(
            f"{self.base_url}{path}",
            data=data,
            headers={"Content-Type": "application/json"},
            method="GET" if payload is None else "POST",
        )
        try:
            return self._opener.open(request, timeout=timeout)
        except urlerror.HTTPError as exc:
            try:
                body = exc.read().decode("utf-8", "replace")
            except (OSError, HTTPException):
                body = ""
            finally:
                exc.close()
            raise _error_from_text(body, model) from exc
        except (urlerror.URLError, OSError, HTTPException) as exc:
            raise OllamaError("unreachable", UNREACHABLE_MESSAGE) from exc

    def _json(
        self, path: str, payload: Mapping[str, object] | None, model: str, timeout: float | None = None
    ) -> dict[str, Any]:
        with self._open(path, payload, model, timeout or self.timeout) as response:
            try:
                data = json.loads(response.read().decode("utf-8"))
            except (ValueError, OSError, HTTPException) as exc:
                raise _internal() from exc
        if not isinstance(data, dict):
            raise _internal()
        if "error" in data:
            raise _error_from_text(str(data["error"]), model)
        return data

    @staticmethod
    def _chat_payload(
        model: str,
        messages: Sequence[Mapping[str, str]],
        stream: bool,
        schema: Mapping[str, object] | None = None,
    ) -> dict[str, object]:
        payload: dict[str, object] = {
            "model": model,
            "messages": [dict(message) for message in messages],
            "stream": stream,
            "think": False,
            "options": {"num_ctx": NUM_CTX},
        }
        if schema is not None:
            payload["format"] = dict(schema)
            payload["options"] = {"num_ctx": NUM_CTX, "temperature": 0}
        return payload

    def installed_models(self) -> set[str]:
        data = self._json("/api/tags", None, "", STATUS_TIMEOUT_SECONDS)
        return {
            str(item["name"])
            for item in data.get("models", [])
            if isinstance(item, dict) and "name" in item
        }

    def embed(self, model: str, texts: Sequence[str]) -> list[list[float]]:
        data = self._json("/api/embed", {"model": model, "input": list(texts)}, model)
        vectors = data.get("embeddings")
        if not isinstance(vectors, list) or len(vectors) != len(texts):
            raise _internal()
        try:
            return [[float(value) for value in vector] for vector in vectors]
        except (TypeError, ValueError) as exc:
            raise _internal() from exc

    def chat(
        self,
        model: str,
        messages: Sequence[Mapping[str, str]],
        schema: Mapping[str, object] | None = None,
    ) -> str:
        data = self._json("/api/chat", self._chat_payload(model, messages, False, schema), model)
        message = data.get("message")
        return str(message.get("content", "")) if isinstance(message, dict) else ""

    def stream_chat(self, model: str, messages: Sequence[Mapping[str, str]]) -> Iterator[str]:
        response = self._open("/api/chat", self._chat_payload(model, messages, True), model, self.timeout)
        try:
            for line in response:
                if not line.strip():
                    continue
                try:
                    event = json.loads(line)
                except ValueError as exc:
                    raise _internal() from exc
                if not isinstance(event, dict):
                    raise _internal()
                if "error" in event:
                    raise _error_from_text(str(event["error"]), model)
                message = event.get("message")
                piece = message.get("content", "") if isinstance(message, dict) else ""
                if piece:
                    yield str(piece)
                if event.get("done"):
                    return
        except (OSError, HTTPException) as exc:
            raise OllamaError("unreachable", UNREACHABLE_MESSAGE) from exc
        finally:
            response.close()
