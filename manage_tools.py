"""Start and stop this checkout's local Tools server without touching other processes."""

from __future__ import annotations

import argparse
from contextlib import ExitStack
from datetime import datetime, timezone
import ipaddress
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import time
from typing import Any
import uuid

from backend.core.config import PRIVATE_NETWORKS
from backend.core.runtime import LockHeldError, exclusive_lock, lock_is_held, runtime_lock_path


ROOT = Path(__file__).resolve().parent
RUNTIME = ROOT / "_runtime" / "launcher"
STATE_PATH = RUNTIME / "state.json"
LOCK_PATH = RUNTIME / "start.lock"
SUPERVISOR_LOG = RUNTIME / "supervisor.log"
SERVER_LOG = RUNTIME / "server.log"
PORT = 8765
URL = f"http://127.0.0.1:{PORT}"
START_TIMEOUT = 20.0
STOP_TIMEOUT = 1920.0
HEARTBEAT_SECONDS = 1.0
ACTIVE_STATE_MAX_AGE = 5.0
STALE_RECOVERY_TIMEOUT = 20.0


def lan_urls() -> list[str]:
    try:
        infos = socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET)
    except OSError:
        return []
    urls = []
    for address in sorted({info[4][0] for info in infos}):
        parsed = ipaddress.ip_address(address)
        if any(parsed in network for network in PRIVATE_NETWORKS if network.version == 4):
            urls.append(f"http://{address}:{PORT}")
    return urls


def _mode_label(lan: bool) -> str:
    return "red local" if lan else "solo local"


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def valid_run_id(value: object) -> bool:
    if not isinstance(value, str):
        return False
    try:
        return str(uuid.UUID(value)) == value
    except (ValueError, AttributeError, TypeError):
        return False


def ensure_runtime() -> None:
    RUNTIME.mkdir(parents=True, exist_ok=True)
    (RUNTIME / "requests").mkdir(exist_ok=True)
    (RUNTIME / "stops").mkdir(exist_ok=True)


def read_state(path: Path = STATE_PATH) -> dict[str, object] | None:
    try:
        with path.open("r", encoding="utf-8") as source:
            value = json.load(source)
    except (OSError, json.JSONDecodeError):
        return None
    if not isinstance(value, dict) or not valid_run_id(value.get("run_id")):
        return None
    return value


def _write_json_atomically(path: Path, value: dict[str, object]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(f"{path.name}.{uuid.uuid4().hex}.tmp")
    try:
        with temporary.open("x", encoding="utf-8", newline="\n") as destination:
            json.dump(value, destination, ensure_ascii=False)
            destination.write("\n")
            destination.flush()
            os.fsync(destination.fileno())
        os.replace(temporary, path)
    finally:
        try:
            temporary.unlink(missing_ok=True)
        except OSError:
            pass


def _heartbeat_age(state: dict[str, object]) -> float | None:
    value = state.get("heartbeat")
    if not isinstance(value, (int, float)):
        return None
    return max(0.0, time.time() - float(value))


def _start_lock():
    return exclusive_lock(LOCK_PATH, blocking=True)


def _owner_lock_path(role: str) -> Path:
    return RUNTIME / f"{role}.lock"


def _run_has_owner() -> bool:
    return lock_is_held(_owner_lock_path("supervisor")) or lock_is_held(_owner_lock_path("child"))


def _request_file(kind: str, run_id: str, runtime: Path = RUNTIME) -> Path:
    if not valid_run_id(run_id):
        raise ValueError("Identificador de ejecución no válido.")
    if kind not in {"stop", "server-stop"}:
        raise ValueError("Tipo de señal no válido.")
    directory = runtime / ("requests" if kind == "stop" else "stops")
    return directory / f"{run_id}.request"


def _create_run_request(kind: str, run_id: str, runtime: Path = RUNTIME) -> Path:
    request_path = _request_file(kind, run_id, runtime)
    request_path.parent.mkdir(parents=True, exist_ok=True)
    try:
        with request_path.open("x", encoding="ascii", newline="\n") as request:
            request.write(run_id + "\n")
            request.flush()
            os.fsync(request.fileno())
    except FileExistsError:
        try:
            if request_path.read_text(encoding="ascii").strip() == run_id:
                return request_path
        except OSError:
            pass
        raise RuntimeError("La señal existente no corresponde a esta ejecución.")
    return request_path


def _request_matches(kind: str, run_id: str, runtime: Path = RUNTIME) -> bool:
    try:
        return _request_file(kind, run_id, runtime).read_text(encoding="ascii").strip() == run_id
    except OSError:
        return False


def _update_state(run_id: str, status: str, message: str, **extra: object) -> None:
    current = read_state()
    if current is not None and current.get("run_id") != run_id:
        return
    state: dict[str, object] = {
        "run_id": run_id,
        "status": status,
        "message": message,
        "url": URL,
        "updated_at": now_iso(),
        "heartbeat": time.time(),
    }
    state["lan"] = bool(current.get("lan")) if current else False
    state.update(extra)
    _write_json_atomically(STATE_PATH, state)


def _log_line(path: Path, message: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a", encoding="utf-8", newline="\n") as log:
        log.write(f"[{now_iso()}] {message}\n")


def _creation_flags() -> int:
    if os.name != "nt":
        return 0
    return int(getattr(subprocess, "CREATE_NO_WINDOW", 0)) | int(getattr(subprocess, "DETACHED_PROCESS", 0))


def _spawn_supervisor(run_id: str, lan: bool = False) -> subprocess.Popen[bytes]:
    log = SUPERVISOR_LOG.open("ab")
    try:
        return subprocess.Popen(
            [sys.executable, str(Path(__file__).resolve()), "_supervise", "--run-id", run_id, *(["--lan"] if lan else [])],
            cwd=str(ROOT),
            stdin=subprocess.DEVNULL,
            stdout=log,
            stderr=subprocess.STDOUT,
            close_fds=True,
            creationflags=_creation_flags(),
        )
    finally:
        log.close()


def _start(lan: bool = False) -> int:
    ensure_runtime()
    signalled_run = None
    stale_deadline = time.monotonic() + STALE_RECOVERY_TIMEOUT
    while True:
        with _start_lock():
            current = read_state()
            has_owner = _run_has_owner()
            if current and current.get("status") in {"starting", "running", "stopping"}:
                current_run = str(current["run_id"])
                age = _heartbeat_age(current)
                if current_run != signalled_run and age is not None and age <= ACTIVE_STATE_MAX_AGE and (
                    has_owner or current.get("status") == "starting"
                ):
                    if current.get("status") == "running" and bool(current.get("lan")) != lan:
                        print(
                            f"irk-tools ya está ejecutándose en modo {_mode_label(bool(current.get('lan')))}. "
                            "Detenlo con `python manage_tools.py stop` para cambiar de modo."
                        )
                        return 1
                    print(
                        f"irk-tools ya está ejecutándose en {URL}"
                        if current.get("status") == "running"
                        else "irk-tools ya se está iniciando o deteniendo. Espera unos segundos y vuelve a revisar."
                    )
                    return 0
                if has_owner and current_run != signalled_run:
                    try:
                        _create_run_request("stop", current_run)
                        _create_run_request("server-stop", current_run)
                    except (OSError, RuntimeError, ValueError) as error:
                        print(f"No se pudo solicitar el cierre seguro de la ejecución anterior: {error}")
                        return 1
                    signalled_run = current_run

            if not has_owner:
                if lock_is_held(runtime_lock_path(ROOT / "_runtime" / "jobs")):
                    print("Otra instancia de irk-tools usa este runtime. Ciérrala desde su propia sesión.")
                    return 1
                run_id = str(uuid.uuid4())
                _write_json_atomically(STATE_PATH, {
                    "run_id": run_id,
                    "status": "starting",
                    "message": "Iniciando el supervisor local.",
                    "url": URL,
                    "lan": lan,
                    "updated_at": now_iso(),
                    "heartbeat": time.time(),
                })
                try:
                    process = _spawn_supervisor(run_id, lan)
                except OSError as error:
                    _update_state(run_id, "error", f"No se pudo iniciar el supervisor: {error}")
                    print(f"No se pudo iniciar irk-tools: {error}")
                    return 1
                break
        if time.monotonic() >= stale_deadline:
            print("La ejecución anterior no confirmó el cierre en el tiempo de recuperación. No se iniciará otra instancia.")
            return 1
        time.sleep(0.2)

    deadline = time.monotonic() + START_TIMEOUT
    last_state: dict[str, object] | None = None
    while time.monotonic() < deadline:
        current = read_state()
        if current and current.get("run_id") == run_id:
            last_state = current
            if current.get("status") == "running":
                print(f"irk-tools está disponible en {URL}")
                print(f"Registros: {SERVER_LOG}")
                if lan:
                    for url in lan_urls():
                        print(f"En la red local: {url}")
                    print("La primera vez, Windows puede pedir permiso en el firewall: permite solo redes privadas.")
                return 0
            if current.get("status") == "error":
                print(str(current.get("message") or "No se pudo iniciar irk-tools."))
                print(f"Revisa: {SERVER_LOG}")
                return 1
        if process.poll() is not None:
            break
        time.sleep(0.2)

    if process.poll() is not None:
        print("El supervisor terminó antes de confirmar el servidor. Revisa los registros en _runtime/launcher/.")
    elif last_state and last_state.get("status") == "starting":
        print("El servidor todavía no confirmó el arranque. Revisa _runtime/launcher/server.log y vuelve a comprobarlo.")
    else:
        print("Se agotó el tiempo de espera del arranque. Revisa _runtime/launcher/server.log.")
    return 1


def _stop() -> int:
    ensure_runtime()
    with _start_lock():
        current = read_state()
        if not current or current.get("status") in {"stopped", "error"}:
            print("No hay una ejecución administrada activa.")
            return 0
        run_id = str(current["run_id"])
        if not _run_has_owner():
            _update_state(run_id, "stopped", "No hay una ejecución administrada activa.")
            print("No hay una ejecución administrada activa.")
            return 0
        try:
            _create_run_request("stop", run_id)
            _create_run_request("server-stop", run_id)
        except (OSError, RuntimeError, ValueError) as error:
            print(f"No se pudo solicitar el apagado seguro: {error}")
            return 1
    print("Solicitud de apagado enviada. Si hay un trabajo activo, el cierre seguro esperará a que termine.")
    deadline = time.monotonic() + STOP_TIMEOUT
    while time.monotonic() < deadline:
        with _start_lock():
            latest = read_state()
            if latest and latest.get("run_id") != run_id:
                print("irk-tools se detuvo correctamente.")
                return 0
            if latest and latest.get("status") == "error":
                print(f"La ejecución terminó con un error: {latest.get('message', 'revisa los registros')}.")
                return 1
            if (latest and latest.get("status") == "stopped") or not _run_has_owner():
                if latest and latest.get("status") != "stopped":
                    _update_state(run_id, "stopped", "El proceso administrado ya se cerró.")
                print("irk-tools se detuvo correctamente.")
                return 0
        time.sleep(0.2)
    print("El cierre sigue pendiente. El servidor conserva su cierre coordinado en segundo plano.")
    return 1


def _ready_path(run_id: str, runtime: Path = RUNTIME) -> Path:
    if not valid_run_id(run_id):
        raise ValueError("Identificador de ejecución no válido.")
    return runtime / "ready" / f"{run_id}.ready"


def _write_ready(run_id: str, runtime: Path = RUNTIME) -> None:
    ready_path = _ready_path(run_id, runtime)
    ready_path.parent.mkdir(parents=True, exist_ok=True)
    try:
        with ready_path.open("x", encoding="ascii", newline="\n") as marker:
            marker.write(run_id + "\n")
            marker.flush()
            os.fsync(marker.fileno())
    except FileExistsError:
        if ready_path.read_text(encoding="ascii").strip() != run_id:
            raise RuntimeError("La confirmación existente no corresponde a esta ejecución.")


def _close_served_picker() -> None:
    served_module = sys.modules.get("backend.main")
    served_app = getattr(served_module, "app", None)
    picker = getattr(getattr(served_app, "state", None), "file_picker", None)
    if picker is None:
        return
    try:
        picker.close()
    except OSError as error:
        print(f"No se pudo cerrar el selector de archivos: {error}", file=sys.stderr)


def _close_served_previews(server: Any) -> None:
    served_module = sys.modules.get("backend.main")
    served_app = getattr(served_module, "app", None)
    streams = getattr(getattr(served_app, "state", None), "preview_streams", None)
    if streams is None:
        return

    def abort_client(client: Any) -> None:
        for connection in list(server.server_state.connections):
            if connection.client == client:
                connection.transport.abort()

    streams.close(abort_client)


def _run_managed_server(run_id: str, lan: bool = False) -> int:
    if not valid_run_id(run_id):
        print("Identificador de ejecución no válido.", file=sys.stderr)
        return 2
    try:
        import uvicorn
    except ImportError as error:
        print(f"No se pudo cargar Uvicorn: {error}", file=sys.stderr)
        return 2

    if lan:
        os.environ["TOOLS_LAN"] = "1"
    else:
        os.environ.pop("TOOLS_LAN", None)
    config = uvicorn.Config(
        "backend.main:app",
        host="0.0.0.0" if lan else "127.0.0.1",
        port=PORT,
        log_level="info",
        access_log=False,
        timeout_graceful_shutdown=5,
    )
    server = uvicorn.Server(config)
    runtime_dir = RUNTIME
    stop_path = _request_file("server-stop", run_id, runtime_dir)
    child_error: list[BaseException] = []

    def watch_cooperative_stop() -> None:
        ready_written = False
        while not server.should_exit:
            if server.started and not ready_written:
                try:
                    _write_ready(run_id, runtime_dir)
                    ready_written = True
                except BaseException as error:
                    child_error.append(error)
                    server.should_exit = True
                    return
            try:
                signal = stop_path.read_text(encoding="ascii").strip()
            except OSError:
                signal = ""
            if signal == run_id:
                server.should_exit = True
                return
            time.sleep(0.1)

    def watch_then_close_picker() -> None:
        try:
            watch_cooperative_stop()
        finally:
            try:
                _close_served_previews(server)
            finally:
                _close_served_picker()

    import threading

    watcher = threading.Thread(target=watch_then_close_picker, name=f"tools-stop-{run_id}", daemon=True)
    watcher.start()
    try:
        server.run()
    except KeyboardInterrupt:
        server.should_exit = True
    finally:
        server.should_exit = True
        watcher.join(timeout=2)
    if child_error:
        print(f"No se pudo registrar el arranque: {child_error[0]}", file=sys.stderr)
        return 2
    return 0


def _stop_owned_child(child: subprocess.Popen[bytes], run_id: str, message: str) -> None:
    try:
        _create_run_request("server-stop", run_id)
    except (OSError, RuntimeError, ValueError):
        pass
    while True:
        _update_state(run_id, "stopping", message)
        try:
            child.wait(timeout=HEARTBEAT_SECONDS)
            return
        except subprocess.TimeoutExpired:
            continue


def _supervise(run_id: str, lan: bool = False) -> int:
    if not valid_run_id(run_id):
        return 2
    ensure_runtime()
    _log_line(SUPERVISOR_LOG, f"run={run_id} supervisor starting")
    server_log = SERVER_LOG.open("ab")
    child: subprocess.Popen[bytes] | None = None
    try:
        child = subprocess.Popen(
            [sys.executable, str(Path(__file__).resolve()), "_serve", "--run-id", run_id, *(["--lan"] if lan else [])],
            cwd=str(ROOT),
            stdin=subprocess.DEVNULL,
            stdout=server_log,
            stderr=subprocess.STDOUT,
            close_fds=True,
            creationflags=_creation_flags(),
        )
        startup_deadline = time.monotonic() + START_TIMEOUT
        while time.monotonic() < startup_deadline:
            if _request_matches("stop", run_id):
                _update_state(run_id, "stopping", "Cerrando el servidor local.")
                break
            if child.poll() is not None:
                _update_state(run_id, "error", "Uvicorn terminó antes de completar su arranque. Comprueba que el puerto 8765 esté libre, que las dependencias existan y revisa server.log.")
                _log_line(SUPERVISOR_LOG, f"run={run_id} server exited early code={child.returncode}")
                return 1
            try:
                marker = _ready_path(run_id).read_text(encoding="ascii").strip()
            except OSError:
                marker = ""
            if marker == run_id:
                _update_state(run_id, "running", f"Servidor disponible en {URL}")
                break
            _update_state(run_id, "starting", "Esperando que Uvicorn esté listo.")
            time.sleep(HEARTBEAT_SECONDS / 5)
        else:
            _stop_owned_child(child, run_id, "Uvicorn no confirmó el arranque. Esperando su cierre.")
            _update_state(run_id, "error", "Uvicorn no confirmó el arranque a tiempo. Revisa server.log.")
            return 1

        if _request_matches("stop", run_id):
            _update_state(run_id, "stopping", "Cerrando el servidor local.")
        while child.poll() is None:
            if _request_matches("stop", run_id):
                _stop_owned_child(child, run_id, "Cerrando el servidor local.")
                break
            _update_state(run_id, "running", f"Servidor disponible en {URL}")
            time.sleep(HEARTBEAT_SECONDS)

        return_code = child.poll()
        if _request_matches("stop", run_id):
            _update_state(run_id, "stopped", "El servidor local se detuvo.")
            _log_line(SUPERVISOR_LOG, f"run={run_id} stopped code={return_code}")
            return 0
        _update_state(run_id, "error", f"El servidor finalizó inesperadamente (código {return_code}).")
        _log_line(SUPERVISOR_LOG, f"run={run_id} unexpected exit code={return_code}")
        return 1
    except BaseException as error:
        _log_line(SUPERVISOR_LOG, f"run={run_id} supervisor error={type(error).__name__}: {error}")
        if child is not None and child.poll() is None:
            _stop_owned_child(child, run_id, "Esperando cierre del proceso administrado tras un error.")
        _update_state(run_id, "error", "El supervisor no pudo completar la ejecución. Revisa supervisor.log y server.log.")
        return 1
    finally:
        server_log.close()


def _parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Administra irk-tools para este directorio local.")
    subparsers = parser.add_subparsers(dest="command", required=True)
    start = subparsers.add_parser("start", help="Inicia el servidor local en segundo plano.")
    start.add_argument("--lan", action="store_true", help="Permite el acceso desde la red local.")
    subparsers.add_parser("stop", help="Solicita el apagado del servidor administrado.")
    for command in ("_supervise", "_serve"):
        internal = subparsers.add_parser(command, help=argparse.SUPPRESS)
        internal.add_argument("--run-id", required=True)
        internal.add_argument("--lan", action="store_true")
    return parser.parse_args()


def _run_owned(command: str, run_id: str, lan: bool = False) -> int:
    if not valid_run_id(run_id):
        return 2
    role = "supervisor" if command == "_supervise" else "child"
    with ExitStack() as ownership:
        with _start_lock():
            state = read_state()
            if (
                not state or state.get("run_id") != run_id
                or state.get("status") not in {"starting", "running", "stopping"}
            ):
                return 1
            try:
                ownership.enter_context(exclusive_lock(_owner_lock_path(role)))
            except LockHeldError:
                return 1
        if command == "_supervise":
            return _supervise(run_id, lan)
        return _run_managed_server(run_id, lan)


def main() -> int:
    args = _parse_args()
    if args.command == "start":
        return _start(args.lan)
    if args.command == "stop":
        return _stop()
    return _run_owned(args.command, args.run_id, args.lan)


if __name__ == "__main__":
    raise SystemExit(main())
