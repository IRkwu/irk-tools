from __future__ import annotations

from dataclasses import dataclass, field
from ipaddress import IPv4Network, IPv6Network, ip_network
import math
import os
from pathlib import Path
from typing import Any


MAX_IMAGES = 50
MAX_IMAGE_BYTES = 25 * 1024**2
MAX_BATCH_BYTES = 250 * 1024**2
MAX_VIDEO_BYTES = 75 * 1024**3
MAX_AUDIO_BYTES = 5 * 1024**3
MAX_CONVERT_AUDIO_FILES = 20
MAX_CONVERT_AUDIO_BYTES = 1024**3
MAX_CONVERT_AUDIO_BATCH_BYTES = 2 * 1024**3
MULTIPART_MARGIN_BYTES = 1024**2
MAX_PIXELS = 32_000_000
MAX_DIMENSION = 8192
JOB_TTL_SECONDS = 3600
CLEANUP_INTERVAL_SECONDS = 60
PROCESS_TIMEOUT_SECONDS = 1800
VIDEO_PROCESS_TIMEOUT_SECONDS = 21600
TRANSCRIBE_TIMEOUT_SECONDS = 21600
UPLOAD_CHUNK_BYTES = 32 * 1024**2
UPLOAD_TTL_SECONDS = 3600
DEFAULT_OLLAMA_URL = "http://127.0.0.1:11434"
DEFAULT_ASK_MODEL = "qwen3.5:4b"
DEFAULT_EMBED_MODEL = "qwen3-embedding:0.6b"
PRIVATE_NETWORKS = tuple(
    ip_network(value)
    for value in (
        "10.0.0.0/8",
        "172.16.0.0/12",
        "192.168.0.0/16",
        "169.254.0.0/16",
        "fc00::/7",
        "fe80::/10",
    )
)
ENV_PATH = Path(__file__).resolve().parents[2] / ".env"


def _default_root_dir() -> Path:
    return Path(__file__).resolve().parents[2] / "_runtime" / "jobs"


def _read_env_value(env_path: Path, key: str) -> str | None:
    try:
        lines = env_path.read_text(encoding="utf-8-sig").splitlines()
    except FileNotFoundError:
        return None
    for line in lines:
        name, separator, value = line.partition("=")
        if separator and name.strip() == key:
            return value.strip().strip("\"'") or None
    return None


def default_library_dir(repo_dir: Path) -> Path:
    configured = _read_env_value(repo_dir / ".env", "TOOLS_LIBRARY_DIR")
    if configured:
        return repo_dir / configured
    return repo_dir / "datos" / "biblioteca"


def _config_value(key: str) -> str:
    value = os.environ.get(key)
    if value is None:
        value = _read_env_value(ENV_PATH, key)
    return (value or "").strip()


def _split_list(raw: str) -> list[str]:
    return [item.strip() for item in raw.split(",") if item.strip()]


def parse_lan_hosts(raw: str) -> tuple[str, ...]:
    return tuple(item.casefold() for item in _split_list(raw))


def parse_lan_clients(raw: str) -> tuple[IPv4Network | IPv6Network, ...]:
    networks: list[IPv4Network | IPv6Network] = []
    for item in _split_list(raw):
        network = ip_network(item, strict=False)
        if not any(
            network.version == private.version and network.subnet_of(private)
            for private in PRIVATE_NETWORKS
        ):
            raise ValueError(f"TOOLS_LAN_CLIENTS solo admite IPs privadas: {item}")
        networks.append(network)
    return tuple(networks)


@dataclass
class Settings:
    root_dir: Path = field(default_factory=_default_root_dir)
    max_images: int = MAX_IMAGES
    max_image_bytes: int = MAX_IMAGE_BYTES
    max_batch_bytes: int = MAX_BATCH_BYTES
    max_video_bytes: int = MAX_VIDEO_BYTES
    max_audio_bytes: int = MAX_AUDIO_BYTES
    max_convert_audio_files: int = MAX_CONVERT_AUDIO_FILES
    max_convert_audio_bytes: int = MAX_CONVERT_AUDIO_BYTES
    max_convert_audio_batch_bytes: int = MAX_CONVERT_AUDIO_BATCH_BYTES
    multipart_margin_bytes: int = MULTIPART_MARGIN_BYTES
    max_pixels: int = MAX_PIXELS
    max_dimension: int = MAX_DIMENSION
    ttl_seconds: float = JOB_TTL_SECONDS
    cleanup_interval_seconds: float = CLEANUP_INTERVAL_SECONDS
    process_timeout_seconds: float = PROCESS_TIMEOUT_SECONDS
    video_process_timeout_seconds: float = VIDEO_PROCESS_TIMEOUT_SECONDS
    transcribe_timeout_seconds: float = TRANSCRIBE_TIMEOUT_SECONDS
    library_dir: Path | None = None
    lan_enabled: bool | None = None
    lan_hosts: tuple[str, ...] | None = None
    lan_clients: tuple[IPv4Network | IPv6Network, ...] | None = None
    upload_chunk_bytes: int = UPLOAD_CHUNK_BYTES
    upload_ttl_seconds: float = UPLOAD_TTL_SECONDS
    ollama_enabled: bool | None = None
    ollama_url: str | None = None
    ask_model: str | None = None
    embed_model: str | None = None

    def __post_init__(self) -> None:
        if self.lan_enabled is None:
            self.lan_enabled = os.environ.get("TOOLS_LAN") == "1"
        if self.lan_hosts is None:
            self.lan_hosts = parse_lan_hosts(_config_value("TOOLS_LAN_HOSTS"))
        if self.lan_clients is None:
            self.lan_clients = parse_lan_clients(_config_value("TOOLS_LAN_CLIENTS"))
        if self.ollama_enabled is None:
            self.ollama_enabled = _config_value("TOOLS_OLLAMA") == "1"
        if self.ollama_url is None:
            self.ollama_url = _config_value("TOOLS_OLLAMA_URL") or DEFAULT_OLLAMA_URL
        self.ollama_url = self.ollama_url.rstrip("/")
        if self.ollama_enabled and not self.ollama_url.startswith(("http://", "https://")):
            raise ValueError("TOOLS_OLLAMA_URL debe empezar con http:// o https://")
        if self.ask_model is None:
            self.ask_model = _config_value("TOOLS_ASK_MODEL") or DEFAULT_ASK_MODEL
        if self.embed_model is None:
            self.embed_model = _config_value("TOOLS_EMBED_MODEL") or DEFAULT_EMBED_MODEL
        if not isinstance(self.root_dir, (str, os.PathLike)):
            raise TypeError("root_dir debe ser una ruta")
        self.root_dir = Path(self.root_dir).resolve()
        if self.library_dir is None:
            configured = os.environ.get("TOOLS_LIBRARY_DIR")
            if configured:
                self.library_dir = Path(configured)
            elif self.root_dir != _default_root_dir().resolve():
                self.library_dir = self.root_dir.parent / "biblioteca"
            else:
                self.library_dir = default_library_dir(Path(__file__).resolve().parents[2])
        if not isinstance(self.library_dir, (str, os.PathLike)):
            raise TypeError("library_dir debe ser una ruta")
        self.library_dir = Path(self.library_dir).resolve()

        integer_limits = {
            "max_images": (1, MAX_IMAGES),
            "max_image_bytes": (1, MAX_IMAGE_BYTES),
            "max_batch_bytes": (1, MAX_BATCH_BYTES),
            "max_video_bytes": (1, MAX_VIDEO_BYTES),
            "max_audio_bytes": (1, MAX_AUDIO_BYTES),
            "max_convert_audio_files": (1, MAX_CONVERT_AUDIO_FILES),
            "max_convert_audio_bytes": (1, MAX_CONVERT_AUDIO_BYTES),
            "max_convert_audio_batch_bytes": (1, MAX_CONVERT_AUDIO_BATCH_BYTES),
            "multipart_margin_bytes": (0, MULTIPART_MARGIN_BYTES),
            "max_pixels": (1, MAX_PIXELS),
            "max_dimension": (1, MAX_DIMENSION),
            "upload_chunk_bytes": (1, UPLOAD_CHUNK_BYTES),
        }
        for name, (minimum, maximum) in integer_limits.items():
            value = getattr(self, name)
            if isinstance(value, bool) or not isinstance(value, int):
                raise TypeError(f"{name} debe ser un entero")
            if not minimum <= value <= maximum:
                raise ValueError(f"{name} debe estar entre {minimum} y {maximum}")

        for name in (
            "ttl_seconds",
            "cleanup_interval_seconds",
            "process_timeout_seconds",
            "video_process_timeout_seconds",
            "transcribe_timeout_seconds",
            "upload_ttl_seconds",
        ):
            value: Any = getattr(self, name)
            if isinstance(value, bool) or not isinstance(value, (int, float)):
                raise TypeError(f"{name} debe ser un número finito")
            if not math.isfinite(value):
                raise ValueError(f"{name} debe ser finito")
            if value <= 0:
                raise ValueError(f"{name} debe ser mayor que cero")
