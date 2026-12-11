from __future__ import annotations

import struct
import zlib

ORIENTATION_TAG = 0x0112
_PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"
_PNG_KEEP = frozenset({
    b"IHDR", b"PLTE", b"IDAT", b"IEND", b"tRNS", b"cHRM", b"gAMA", b"iCCP",
    b"sBIT", b"sRGB", b"cICP", b"mDCV", b"cLLI", b"pHYs", b"bKGD",
})
_JPEG_KEEP_APP = {0xE0: b"JFIF\x00", 0xE2: b"ICC_PROFILE\x00", 0xEE: b"Adobe"}
_JPEG_STANDALONE = frozenset({0x01, *range(0xD0, 0xD8)})
_WEBP_KEEP = frozenset({b"ICCP", b"ANIM", b"ANMF", b"ALPH", b"VP8 ", b"VP8L"})
_WEBP_EXIF_FLAG = 0x08
_WEBP_XMP_FLAG = 0x04


class StripError(ValueError):
    pass


def orientation_exif(orientation: int) -> bytes:
    return b"MM\x00*" + struct.pack(">IHHHIHHI", 8, 1, ORIENTATION_TAG, 3, 1, orientation, 0, 0)


def _jpeg_marker(data: bytes, pos: int) -> tuple[int, int]:
    if pos >= len(data) or data[pos] != 0xFF:
        raise StripError("Marcador JPEG inválido.")
    while pos < len(data) and data[pos] == 0xFF:
        pos += 1
    if pos >= len(data):
        raise StripError("JPEG incompleto.")
    return data[pos], pos + 1


def _jpeg_scan_end(data: bytes, pos: int) -> int:
    while True:
        pos = data.find(b"\xff", pos)
        if pos < 0 or pos + 1 >= len(data):
            raise StripError("JPEG incompleto.")
        following = data[pos + 1]
        if following == 0x00 or 0xD0 <= following <= 0xD7:
            pos += 2
            continue
        return pos


def _jpeg_keeps(marker: int, payload: bytes) -> bool:
    if marker == 0xFE:
        return False
    if 0xE0 <= marker <= 0xEF:
        prefix = _JPEG_KEEP_APP.get(marker)
        return prefix is not None and payload.startswith(prefix)
    return True


def _jpeg_exif(orientation: int) -> bytes:
    body = b"Exif\x00\x00" + orientation_exif(orientation)
    return b"\xff\xe1" + (len(body) + 2).to_bytes(2, "big") + body


def strip_jpeg(data: bytes, orientation: int | None) -> bytes:
    if not data.startswith(b"\xff\xd8"):
        raise StripError("No es un JPEG.")
    out = bytearray(b"\xff\xd8")
    exif = _jpeg_exif(orientation) if orientation is not None else b""
    pos = 2
    while True:
        marker, pos = _jpeg_marker(data, pos)
        if marker == 0xD9:
            out += b"\xff\xd9"
            return bytes(out)
        if marker in _JPEG_STANDALONE:
            out += bytes((0xFF, marker))
            continue
        if pos + 2 > len(data):
            raise StripError("JPEG incompleto.")
        length = int.from_bytes(data[pos:pos + 2], "big")
        end = pos + length
        if length < 2 or end > len(data):
            raise StripError("JPEG incompleto.")
        keep = _jpeg_keeps(marker, data[pos + 2:end])
        if exif and not (marker == 0xE0 and keep):
            out += exif
            exif = b""
        if keep and marker == 0xE0:
            if length < 16:
                raise StripError("JPEG inválido.")
            out += b"\xff\xe0\x00\x10" + data[pos + 2:pos + 14] + b"\x00\x00"
        elif keep:
            out += bytes((0xFF, marker)) + data[pos:end]
        pos = end
        if marker == 0xDA:
            scan_end = _jpeg_scan_end(data, pos)
            out += data[pos:scan_end]
            pos = scan_end


def _png_chunk(kind: bytes, body: bytes) -> bytes:
    return len(body).to_bytes(4, "big") + kind + body + zlib.crc32(kind + body).to_bytes(4, "big")


def strip_png(data: bytes, orientation: int | None) -> bytes:
    if not data.startswith(_PNG_SIGNATURE):
        raise StripError("No es un PNG.")
    out = bytearray(_PNG_SIGNATURE)
    exif = _png_chunk(b"eXIf", orientation_exif(orientation)) if orientation is not None else b""
    pos = len(_PNG_SIGNATURE)
    while pos + 8 <= len(data):
        length = int.from_bytes(data[pos:pos + 4], "big")
        kind = data[pos + 4:pos + 8]
        if kind == b"acTL":
            raise StripError("PNG animado no compatible.")
        end = pos + 12 + length
        if end > len(data):
            raise StripError("PNG incompleto.")
        if kind == b"IDAT" and exif:
            out += exif
            exif = b""
        if kind in _PNG_KEEP:
            out += data[pos:end]
        pos = end
        if kind == b"IEND":
            return bytes(out)
    raise StripError("PNG incompleto.")


def _webp_chunk(kind: bytes, body: bytes) -> bytes:
    return kind + len(body).to_bytes(4, "little") + body + (b"\x00" if len(body) % 2 else b"")


def strip_webp(data: bytes, orientation: int | None) -> bytes:
    if data[:4] != b"RIFF" or data[8:12] != b"WEBP":
        raise StripError("No es un WebP.")
    end = 8 + int.from_bytes(data[4:8], "little")
    if end > len(data):
        raise StripError("WebP incompleto.")
    chunks: list[tuple[bytes, bytes]] = []
    pos = 12
    while pos + 8 <= end:
        kind = data[pos:pos + 4]
        length = int.from_bytes(data[pos + 4:pos + 8], "little")
        if pos + 8 + length > end:
            raise StripError("WebP incompleto.")
        chunks.append((kind, data[pos + 8:pos + 8 + length]))
        pos += 8 + length + length % 2
    if not chunks:
        raise StripError("WebP vacío.")
    if chunks[0][0] in (b"VP8 ", b"VP8L"):
        body = b"WEBP" + _webp_chunk(*chunks[0])
        return b"RIFF" + len(body).to_bytes(4, "little") + body
    if chunks[0][0] != b"VP8X":
        raise StripError("WebP inválido.")
    if len(chunks[0][1]) < 10:
        raise StripError("WebP inválido.")
    flags = chunks[0][1][0] & ~(_WEBP_EXIF_FLAG | _WEBP_XMP_FLAG)
    kept = [chunk for chunk in chunks[1:] if chunk[0] in _WEBP_KEEP]
    if orientation is not None:
        kept.append((b"EXIF", orientation_exif(orientation)))
        flags |= _WEBP_EXIF_FLAG
    header = _webp_chunk(b"VP8X", bytes((flags,)) + chunks[0][1][1:])
    body = b"WEBP" + header + b"".join(_webp_chunk(kind, payload) for kind, payload in kept)
    return b"RIFF" + len(body).to_bytes(4, "little") + body


_STRIPPERS = {"JPEG": strip_jpeg, "PNG": strip_png, "WEBP": strip_webp}


def strip_image(data: bytes, image_format: str, orientation: object) -> bytes:
    stripper = _STRIPPERS.get(image_format)
    if stripper is None:
        raise StripError("Formato no compatible.")
    rotation = orientation if isinstance(orientation, int) and 2 <= orientation <= 8 else None
    return stripper(data, rotation)
