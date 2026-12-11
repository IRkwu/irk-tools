from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from ...shared.same_format import SAME_FORMAT_RESIZE_ERROR, SAME_FORMAT_STRIP_ERROR


class ImageOptions(BaseModel):
    model_config = ConfigDict(extra="forbid")

    format: Literal["same", "png", "webp", "jpg"] = "png"
    quality: int = Field(default=85, ge=10, le=100)
    size_mode: Literal["original", "scale", "custom"] = "original"
    scale: int = Field(default=100, ge=10, le=200)
    width: int = Field(default=1024, ge=1, le=8192)
    height: int = Field(default=1024, ge=1, le=8192)
    keep_aspect: bool = True
    strip_metadata: bool = True

    @model_validator(mode="after")
    def _same_format_rules(self) -> "ImageOptions":
        if self.format == "same" and not self.strip_metadata:
            raise ValueError(SAME_FORMAT_STRIP_ERROR)
        if self.format == "same" and self.size_mode != "original":
            raise ValueError(SAME_FORMAT_RESIZE_ERROR)
        return self
