from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class ImageOptions(BaseModel):
    model_config = ConfigDict(extra="forbid")

    format: Literal["png", "webp", "jpg"] = "png"
    quality: int = Field(default=85, ge=10, le=100)
    size_mode: Literal["original", "scale", "custom"] = "original"
    scale: int = Field(default=100, ge=10, le=200)
    width: int = Field(default=1024, ge=1, le=8192)
    height: int = Field(default=1024, ge=1, le=8192)
    keep_aspect: bool = True
    strip_metadata: bool = True
