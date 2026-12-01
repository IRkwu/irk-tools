from __future__ import annotations

from ipaddress import IPv4Address, IPv6Address, ip_address
from typing import Any
from urllib.parse import urlsplit

from starlette.datastructures import Headers
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

from .config import PRIVATE_NETWORKS, Settings

FORBIDDEN_MESSAGE = "Origen no permitido."
LOOPBACK_NAMES = {"127.0.0.1", "localhost", "::1"}
SAFE_METHODS = {"GET", "HEAD"}


def _parse_ip(value: Any) -> IPv4Address | IPv6Address | None:
    try:
        address = ip_address(value)
    except ValueError:
        return None
    if isinstance(address, IPv6Address) and address.ipv4_mapped is not None:
        return address.ipv4_mapped
    return address


def host_name(authority: str) -> str | None:
    try:
        parsed = urlsplit(f"//{authority}")
        parsed.port
    except ValueError:
        return None
    return parsed.hostname or None


def is_private_ip(address: IPv4Address | IPv6Address) -> bool:
    return any(address.version == network.version and address in network for network in PRIVATE_NETWORKS)


def host_allowed(authority: str, settings: Settings) -> bool:
    name = host_name(authority)
    if name is None:
        return False
    if name in LOOPBACK_NAMES:
        return True
    if not settings.lan_enabled:
        return False
    if name in settings.lan_hosts:
        return True
    address = _parse_ip(name)
    return address is not None and is_private_ip(address)


def _client_ip(scope: Scope) -> IPv4Address | IPv6Address | None:
    client = scope.get("client")
    return _parse_ip(client[0]) if client else None


def is_loopback_client(scope: Scope) -> bool:
    address = _client_ip(scope)
    return address is not None and address.is_loopback


def client_allowed(scope: Scope, settings: Settings) -> bool:
    address = _client_ip(scope)
    if address is None:
        return False
    if address.is_loopback:
        return True
    if not settings.lan_enabled or not is_private_ip(address):
        return False
    networks = settings.lan_clients
    return not networks or any(address.version == network.version and address in network for network in networks)


def origin_allowed(headers: Headers, host: str, method: str, path: str) -> bool:
    origin = headers.get("origin")
    if origin is not None:
        try:
            if urlsplit(origin).netloc != host:
                return False
        except ValueError:
            return False
    if path.startswith("/api/"):
        site = headers.get("sec-fetch-site")
        if site is not None and site != "same-origin" and not (site == "none" and method in SAFE_METHODS):
            return False
    return True


class AccessGuardMiddleware:
    def __init__(self, app: ASGIApp, settings: Settings) -> None:
        self.app = app
        self.settings = settings

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        headers = Headers(scope=scope)
        hosts = headers.getlist("host")
        allowed = (
            len(hosts) == 1
            and host_allowed(hosts[0], self.settings)
            and client_allowed(scope, self.settings)
            and origin_allowed(headers, hosts[0], scope["method"], scope["path"])
        )
        if not allowed:
            response = JSONResponse(status_code=403, content={"detail": FORBIDDEN_MESSAGE})
            await response(scope, receive, send)
            return
        await self.app(scope, receive, send)
