from __future__ import annotations

from pathlib import Path
import threading
from typing import Callable, Iterable
from zipfile import ZIP_DEFLATED, ZipFile

from PIL import Image, ImageOps, UnidentifiedImageError
from PIL.PngImagePlugin import PngInfo

from ...core.config import Settings
from ...core.jobs import (
    JOB_CANCELLED_MESSAGE,
    JobCancelledError,
    ProcessingError,
    Result,
    register_job_cancel,
    safe_output_name,
)
from .schemas import ImageOptions
from .strip import strip_image


_FORMATS = {
    "png": ("PNG", "image/png"),
    "webp": ("WEBP", "image/webp"),
    "jpg": ("JPEG", "image/jpeg"),
}

_SAME_TYPES = {
    "PNG": ("image/png", {"png"}),
    "JPEG": ("image/jpeg", {"jpg", "jpeg"}),
    "MPO": ("image/jpeg", {"jpg", "jpeg"}),
    "WEBP": ("image/webp", {"webp"}),
}


def _output_extension(original_name: str, image_format: str) -> str:
    if image_format != "same":
        return image_format
    suffix = Path(str(original_name).replace("\\", "/")).suffix.lower().lstrip(".")
    return suffix if suffix in {"png", "jpg", "jpeg", "webp"} else "png"


def _contained_size(
    image_size: tuple[int, int], target_size: tuple[int, int]
) -> tuple[int, int]:
    width, height = image_size
    target_width, target_height = target_size
    image_ratio = width / height
    target_ratio = target_width / target_height
    if image_ratio > target_ratio:
        return target_width, max(1, round(target_width / image_ratio))
    return max(1, round(target_height * image_ratio)), target_height


def _planned_size(image_size: tuple[int, int], options: ImageOptions) -> tuple[int, int]:
    if options.size_mode == "original":
        return image_size
    if options.size_mode == "scale":
        width, height = image_size
        return (
            max(1, round(width * options.scale / 100)),
            max(1, round(height * options.scale / 100)),
        )
    target = (options.width, options.height)
    return _contained_size(image_size, target) if options.keep_aspect else target


def _check_size(
    size: tuple[int, int], settings: Settings, safe_name: str
) -> None:
    width, height = size
    if (
        width < 1
        or height < 1
        or width > settings.max_dimension
        or height > settings.max_dimension
        or width * height > settings.max_pixels
    ):
        raise ProcessingError(
            f"La imagen {safe_name} supera los límites de tamaño permitidos."
        )


def fit_image(image: Image.Image, options: ImageOptions) -> Image.Image:
    """Return a resized copy according to the validated image options."""
    if options.size_mode == "original":
        return image.copy()
    if options.size_mode == "scale":
        return image.resize(_planned_size(image.size, options), Image.Resampling.LANCZOS)
    size = (options.width, options.height)
    if options.keep_aspect:
        return ImageOps.contain(image, size, Image.Resampling.LANCZOS)
    return image.resize(size, Image.Resampling.LANCZOS)


def _prepare_output(image: Image.Image, output_format: str) -> Image.Image:
    if output_format == "JPEG":
        rgba = image.convert("RGBA")
        background = Image.new("RGB", rgba.size, (255, 255, 255))
        background.paste(rgba, mask=rgba.getchannel("A"))
        rgba.close()
        return background
    if output_format == "WEBP":
        if "A" in image.getbands() or "transparency" in image.info:
            return image.convert("RGBA")
        return image.convert("RGB")
    if "A" in image.getbands() or "transparency" in image.info:
        return image.convert("RGBA")
    if image.mode in {"1", "L", "P", "RGB", "I", "I;16"}:
        return image.copy()
    return image.convert("RGB")


_ORIENTATION = 0x0112
_PROFILE_MODES = {b"RGB ": {"RGB", "RGBA", "P"}, b"GRAY": {"L", "LA", "I", "I;16"}}


def _color_profile(icc: object, mode: str) -> bytes | None:
    if not isinstance(icc, bytes) or len(icc) < 20:
        return None
    return icc if mode in _PROFILE_MODES.get(icc[16:20], set()) else None


def metadata_save_options(
    source: Image.Image, prepared: Image.Image, output_format: str, strip: bool
) -> dict[str, object]:
    extra: dict[str, object] = {}
    prepared.info.pop("icc_profile", None)
    prepared.info.pop("comment", None)
    icc = _color_profile(source.info.get("icc_profile"), prepared.mode)
    if icc:
        extra["icc_profile"] = icc
    if strip:
        return extra
    comment = source.info.get("comment")
    if output_format == "JPEG" and isinstance(comment, bytes) and comment:
        extra["comment"] = comment
    exif = source.getexif()
    if len(exif):
        if _ORIENTATION in exif:
            exif[_ORIENTATION] = 1
        extra["exif"] = exif.tobytes()
    texts = getattr(source, "text", None)
    if output_format == "PNG" and isinstance(texts, dict) and texts:
        info = PngInfo()
        for key, value in texts.items():
            if isinstance(key, str) and isinstance(value, str):
                info.add_text(key, value)
        extra["pnginfo"] = info
    return extra


def _safe_error(safe_name: str, detail: str = "No se pudo procesar") -> ProcessingError:
    return ProcessingError(f"{detail} la imagen {safe_name}.")


def _strip_image_file(
    source_path: str | Path, output_path: Path, output_name: str, limits: Settings
) -> str:
    with Image.open(source_path) as decoded:
        decoded_format = decoded.format
        if decoded_format not in _SAME_TYPES:
            raise _safe_error(output_name, "Formato no compatible para")
        media_type, extensions = _SAME_TYPES[decoded_format]
        if output_path.suffix.lower().lstrip(".") not in extensions:
            raise _safe_error(output_name, "Formato no compatible para")
        if decoded_format == "MPO":
            decoded_format = "JPEG"
        elif getattr(decoded, "is_animated", False) or getattr(decoded, "n_frames", 1) != 1:
            raise _safe_error(output_name, "No se admiten imágenes animadas como")
        _check_size(decoded.size, limits, output_name)
        orientation = decoded.getexif().get(_ORIENTATION)
    output_path.write_bytes(strip_image(Path(source_path).read_bytes(), decoded_format, orientation))
    with Image.open(output_path) as check:
        check.load()
    return media_type


def process_images(
    inputs: Iterable[tuple[str | Path, str]],
    options: ImageOptions,
    destination: Path,
    settings: Settings | None = None,
    *,
    on_progress: Callable[[float, str | None], None] = lambda _value, _detail=None: None,
) -> Result:
    """Convert one or more PNG, JPEG, or WebP images with Pillow."""
    limits = settings or Settings()
    output_format, media_type = _FORMATS.get(options.format, ("", ""))
    destination = Path(destination)
    destination.mkdir(parents=True, exist_ok=True)

    entries = list(inputs)
    if not entries:
        raise ProcessingError("Selecciona al menos una imagen.")

    used_names = {path.name for path in destination.iterdir()}
    output_names = [
        safe_output_name(original_name, _output_extension(original_name, options.format), used_names)
        for _source, original_name in entries
    ]
    cancelled = threading.Event()
    register_job_cancel(cancelled.set)
    created_paths: list[Path] = []
    try:
        output_paths: list[Path] = []
        for (source_path, _original_name), output_name in zip(entries, output_names):
            if cancelled.is_set():
                raise JobCancelledError(JOB_CANCELLED_MESSAGE)
            output_path = destination / output_name
            created_paths.append(output_path)
            try:
                if options.format == "same":
                    media_type = _strip_image_file(source_path, output_path, output_name, limits)
                else:
                    with Image.open(source_path) as decoded:
                        decoded_format = decoded.format
                        if decoded_format not in {"PNG", "JPEG", "WEBP"}:
                            raise _safe_error(output_name, "Formato no compatible para")
                        if getattr(decoded, "is_animated", False) or getattr(
                            decoded, "n_frames", 1
                        ) != 1:
                            raise _safe_error(output_name, "No se admiten imágenes animadas como")

                        _check_size(decoded.size, limits, output_name)
                        decoded.load()
                        oriented = ImageOps.exif_transpose(decoded)
                        _check_size(oriented.size, limits, output_name)
                        _check_size(_planned_size(oriented.size, options), limits, output_name)

                        resized = fit_image(oriented, options)
                        try:
                            _check_size(resized.size, limits, output_name)
                            prepared = _prepare_output(resized, output_format)
                            try:
                                save_options = metadata_save_options(
                                    decoded, prepared, output_format, options.strip_metadata
                                )
                                if output_format in {"JPEG", "WEBP"}:
                                    save_options["quality"] = options.quality
                                prepared.save(output_path, format=output_format, **save_options)
                            finally:
                                if prepared is not resized:
                                    prepared.close()
                        finally:
                            resized.close()
            except ProcessingError:
                raise
            except (OSError, ValueError, SyntaxError, UnidentifiedImageError) as exc:
                raise _safe_error(output_name) from exc
            except Exception as exc:
                raise _safe_error(output_name) from exc
            output_paths.append(output_path)
            finished = len(output_paths)
            total = len(entries)
            on_progress(
                min(finished / total * 100, 99.0),
                f"{finished} de {total} {'imagen' if total == 1 else 'imágenes'}",
            )

        if len(output_paths) == 1:
            return Result(output_paths[0], output_paths[0].name, media_type)

        archive_path = destination / "imagenes.zip"
        if archive_path.exists():
            raise ProcessingError("Ya existe un archivo llamado imagenes.zip.")
        created_paths.append(archive_path)
        with ZipFile(archive_path, "w", compression=ZIP_DEFLATED) as archive:
            for output_path in output_paths:
                archive.write(output_path, arcname=output_path.name)
        for output_path in output_paths:
            output_path.unlink()
            created_paths.remove(output_path)
        return Result(archive_path, archive_path.name, "application/zip")
    except ProcessingError:
        for output_path in created_paths:
            try:
                output_path.unlink(missing_ok=True)
            except OSError:
                pass
        raise
    except Exception as exc:
        for output_path in created_paths:
            try:
                output_path.unlink(missing_ok=True)
            except OSError:
                pass
        safe_name = output_names[min(len(created_paths), len(output_names) - 1)]
        raise _safe_error(safe_name) from exc
