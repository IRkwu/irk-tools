from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict


class ConvertVideoOptions(BaseModel):
    model_config = ConfigDict(extra="forbid")

    format: Literal["mp4", "webm", "mov", "mkv"] = "mp4"
    quality: Literal["copy", "high", "medium"] = "high"
    strip_metadata: bool = True
