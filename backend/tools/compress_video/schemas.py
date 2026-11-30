from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator


class CompressOptions(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    mode: Literal["quality", "size"] = "quality"
    quality: Literal["high", "medium", "low"] = "medium"
    target_mib: float | None = Field(default=None, gt=0)
    resolution: Literal["original", "1080", "720", "480", "360"] = "original"
    fps: Literal["original", "30", "24"] = "original"
    remove_audio: bool = False

    @model_validator(mode="after")
    def _target_matches_mode(self) -> "CompressOptions":
        if self.mode == "size" and self.target_mib is None:
            raise ValueError("target_mib es obligatorio en modo size")
        if self.mode == "quality" and self.target_mib is not None:
            raise ValueError("target_mib solo se usa en modo size")
        return self
