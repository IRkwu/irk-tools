from __future__ import annotations

from pathlib import Path
import secrets
import subprocess
import sys
import threading

_PICKER_SCRIPT = """
import sys
import tkinter
from tkinter import filedialog

root = tkinter.Tk()
root.withdraw()
root.attributes("-topmost", True)
root.update()
path = filedialog.askopenfilename(
    parent=root,
    title="Seleccionar video MP4",
    filetypes=[("Video MP4", "*.mp4")],
) or ""
root.destroy()
sys.stdout.buffer.write(path.encode("utf-8"))
"""


class PickerBusyError(RuntimeError):
    pass


class PickerUnavailableError(RuntimeError):
    pass


class NativeFilePicker:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._process: subprocess.Popen[bytes] | None = None
        self._closed = False

    def pick_mp4(self) -> Path | None:
        with self._lock:
            if self._closed:
                raise PickerUnavailableError("El selector está cerrado.")
            if self._process is not None:
                raise PickerBusyError("Ya hay un selector abierto.")
            try:
                process = subprocess.Popen(
                    [sys.executable, "-I", "-c", _PICKER_SCRIPT],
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


class LocalSelections:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._token: str | None = None
        self._path: Path | None = None

    def remember(self, path: Path) -> str:
        token = secrets.token_urlsafe(32)
        with self._lock:
            self._token = token
            self._path = path
        return token

    def resolve(self, token: str) -> Path | None:
        with self._lock:
            if self._token is None or not secrets.compare_digest(
                self._token.encode("utf-8"), token.encode("utf-8")
            ):
                return None
            return self._path
