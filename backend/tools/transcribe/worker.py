from __future__ import annotations

import json
from pathlib import Path
import sys
import traceback


COMPUTE_TYPES = {"gpu": ("cuda", "int8_float16"), "cpu": ("cpu", "int8")}
GPU_ERROR_CODES = {"gpu_memory", "gpu_unavailable"}


def emit(event: dict[str, object]) -> None:
    print(json.dumps(event, ensure_ascii=False), flush=True)


def classify_error(error: BaseException) -> str:
    text = str(error).casefold()
    type_names = {kind.__name__ for kind in type(error).__mro__}
    if "out of memory" in text or "out_of_memory" in text:
        return "gpu_memory"
    if "LocalEntryNotFoundError" in type_names or "cannot find the requested files" in text:
        return "model_missing"
    if type(error).__module__.split(".")[0] == "av":
        return "audio_invalid"
    if any(marker in text for marker in ("cuda", "cublas", "cudnn", "gpu")):
        return "gpu_unavailable"
    return "internal"


def error_code_for_device(error: BaseException, device: object) -> str:
    code = classify_error(error)
    if device == "cpu" and code in GPU_ERROR_CODES:
        return "internal"
    return code


def word_triplets(segment: object) -> list[list[object]]:
    return [
        [word.word.strip(), round(word.start, 3), round(word.end, 3)]
        for word in getattr(segment, "words", None) or []
        if word.word.strip()
    ]


def run(request: dict[str, object]) -> int:
    try:
        from faster_whisper import WhisperModel

        device, compute_type = COMPUTE_TYPES[str(request["device"])]
        model = WhisperModel(
            str(request["model"]),
            device=device,
            compute_type=compute_type,
            local_files_only=True,
        )
        segments, info = model.transcribe(
            str(request["audio"]),
            language=request["language"],
            beam_size=5,
            vad_filter=bool(request["skip_silence"]),
            word_timestamps=True,
            **({"hotwords": request["hotwords"]} if "hotwords" in request else {}),
        )
        emit({"type": "started", "duration": info.duration, "language": info.language})
        for segment in segments:
            text = segment.text.strip()
            if text:
                event: dict[str, object] = {
                    "type": "segment",
                    "start": round(segment.start, 3),
                    "end": round(segment.end, 3),
                    "text": text,
                }
                words = word_triplets(segment)
                if words:
                    event["words"] = words
                emit(event)
    except Exception as error:
        traceback.print_exc(file=sys.stderr)
        emit({"type": "error", "code": error_code_for_device(error, request.get("device"))})
        return 1
    emit({"type": "done"})
    return 0


def main(argv: list[str]) -> int:
    request = json.loads(Path(argv[1]).read_text(encoding="utf-8"))
    return run(request)


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
