from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
import secrets
import subprocess
import sys
import threading

_PICKER_SCRIPT = """
import sys
import tkinter
from tkinter import filedialog

title, label, *patterns = sys.argv[1:]
root = tkinter.Tk()
root.withdraw()
root.attributes("-topmost", True)
root.update()
path = filedialog.askopenfilename(
    parent=root,
    title=title,
    filetypes=[(label, tuple(patterns))],
) or ""
root.destroy()
sys.stdout.buffer.write(path.encode("utf-8"))
"""

_VIDEO_DIALOG = ("Seleccionar video MP4", "Video MP4", ("*.mp4",))
_PICKER_DIALOGS = {
    "audio": _VIDEO_DIALOG,
    "trim": _VIDEO_DIALOG,
    "compress": _VIDEO_DIALOG,
    "speed": _VIDEO_DIALOG,
    "speed_audio": (
        "Seleccionar audio",
        "Audio MP3, WAV, M4A, FLAC, OGG, OPUS o AAC",
        ("*.mp3", "*.wav", "*.m4a", "*.flac", "*.ogg", "*.opus", "*.aac"),
    ),
    "trim_audio": (
        "Seleccionar audio",
        "Audio MP3, WAV o M4A",
        ("*.mp3", "*.wav", "*.m4a"),
    ),
    "transcribe": (
        "Seleccionar audio",
        "Audio MP3, WAV o M4A",
        ("*.mp3", "*.wav", "*.m4a"),
    ),
    "convert_video": (
        "Seleccionar video",
        "Video MP4, MOV, MKV, WebM o AVI",
        ("*.mp4", "*.m4v", "*.mov", "*.mkv", "*.webm", "*.avi"),
    ),
}


class PickerBusyError(RuntimeError):
    pass


class PickerUnavailableError(RuntimeError):
    pass


class NativeFilePicker:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._process: subprocess.Popen[bytes] | None = None
        self._closed = False

    def pick(self, tool: str) -> Path | None:
        title, label, patterns = _PICKER_DIALOGS[tool]
        with self._lock:
            if self._closed:
                raise PickerUnavailableError("El selector está cerrado.")
            if self._process is not None:
                raise PickerBusyError("Ya hay un selector abierto.")
            try:
                process = subprocess.Popen(
                    [sys.executable, "-I", "-c", _PICKER_SCRIPT, title, label, *patterns],
                    stdin=subprocess.DEVNULL,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.DEVNULL,
                    creationflags=int(getattr(subprocess, "CREATE_NO_WINDOW", 0)),
                )
            except OSError as exc:
                raise PickerUnavailableError("No se pudo iniciar el selector.") from exc
            self._process = process
        try:
            stdout, _ = process.communicate()
        finally:
            with self._lock:
                self._process = None
        if process.returncode != 0:
            raise PickerUnavailableError("El selector terminó con error.")
        selected = stdout.decode("utf-8").strip()
        return Path(selected) if selected else None

    def close(self) -> None:
        with self._lock:
            self._closed = True
            process = self._process
        if process is not None:
            process.terminate()


@dataclass(frozen=True)
class Selection:
    path: Path
    kind: str
    name: str


class LocalSelections:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._selections: dict[str, tuple[str, Selection]] = {}

    def remember(self, tool: str, path: Path) -> str:
        token = secrets.token_urlsafe(32)
        self.store(tool, token, path, kind="native")
        return token

    def store(self, tool: str, token: str, path: Path, *, kind: str, name: str | None = None) -> None:
        with self._lock:
            self._selections[tool] = (token, Selection(path, kind, name or path.name))

    def lookup(self, tool: str, token: str) -> Selection | None:
        with self._lock:
            entry = self._selections.get(tool)
        if entry is None:
            return None
        current, selection = entry
        if not secrets.compare_digest(current.encode("utf-8"), token.encode("utf-8")):
            return None
        return selection

    def resolve(self, tool: str, token: str) -> Path | None:
        selection = self.lookup(tool, token)
        return None if selection is None else selection.path

    def forget(self, tool: str, token: str) -> None:
        with self._lock:
            entry = self._selections.get(tool)
            if entry is not None and secrets.compare_digest(entry[0].encode("utf-8"), token.encode("utf-8")):
                del self._selections[tool]
