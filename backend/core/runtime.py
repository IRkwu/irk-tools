from contextlib import contextmanager
import errno
import os
from pathlib import Path


class LockHeldError(RuntimeError):
    pass


def runtime_lock_path(jobs_dir: Path) -> Path:
    return jobs_dir.resolve().parent / "server.lock"


@contextmanager
def exclusive_lock(path: Path, *, blocking: bool = False):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a+b") as handle:
        handle.seek(0)
        try:
            if os.name == "nt":
                import msvcrt

                mode = msvcrt.LK_LOCK if blocking else msvcrt.LK_NBLCK
                msvcrt.locking(handle.fileno(), mode, 1)
            else:
                import fcntl

                flags = fcntl.LOCK_EX if blocking else fcntl.LOCK_EX | fcntl.LOCK_NB
                fcntl.flock(handle.fileno(), flags)
        except OSError as exc:
            if not blocking and exc.errno in {errno.EACCES, errno.EAGAIN}:
                raise LockHeldError("Otra instancia de irk-tools tiene el bloqueo.") from exc
            raise
        yield


def lock_is_held(path: Path) -> bool:
    try:
        with exclusive_lock(path):
            return False
    except LockHeldError:
        return True
