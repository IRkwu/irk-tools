from __future__ import annotations

import os
import platform
import subprocess
import sys

NVIDIA_SMI_TIMEOUT_SECONDS = 5
NVIDIA_SMI_COMMAND = [
    "nvidia-smi",
    "--query-gpu=name,memory.total",
    "--format=csv,noheader,nounits",
]
_CPU_REGISTRY_KEY = r"HARDWARE\DESCRIPTION\System\CentralProcessor\0"


def parse_nvidia_smi(text: str) -> dict[str, object] | None:
    lines = text.strip().splitlines()
    if not lines:
        return None
    parts = [part.strip() for part in lines[0].split(",")]
    if len(parts) != 2 or not parts[0]:
        return None
    try:
        memory = int(float(parts[1]))
    except ValueError:
        memory = None
    return {"name": parts[0], "memory_mb": memory if memory and memory > 0 else None}


def gpu_info() -> dict[str, object] | None:
    try:
        completed = subprocess.run(
            NVIDIA_SMI_COMMAND,
            capture_output=True,
            text=True,
            timeout=NVIDIA_SMI_TIMEOUT_SECONDS,
            check=True,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
    except (OSError, subprocess.SubprocessError):
        return None
    return parse_nvidia_smi(completed.stdout)


def cpu_name() -> str | None:
    if sys.platform == "win32":
        try:
            import winreg

            with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, _CPU_REGISTRY_KEY) as key:
                value, _kind = winreg.QueryValueEx(key, "ProcessorNameString")
            name = str(value).strip()
            if name:
                return name
        except OSError:
            pass
    return platform.processor().strip() or None


def detect_hardware() -> dict[str, object]:
    return {"gpu": gpu_info(), "cpu": {"name": cpu_name(), "cores": os.cpu_count()}}
