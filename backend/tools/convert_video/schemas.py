from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, model_validator

from ...shared.same_format import SAME_FORMAT_STRIP_ERROR


class ConvertVideoOptions(BaseModel):
    model_config = ConfigDict(extra="forbid")

    format: Literal["same", "mp4", "webm", "mov", "mkv"] = "mp4"
    quality: Literal["copy", "high", "medium"] = "high"
    strip_metadata: bool = True

    @model_validator(mode="after")
    def _same_format_rules(self) -> "ConvertVideoOptions":
        if self.format == "same" and not self.strip_metadata:
            raise ValueError(SAME_FORMAT_STRIP_ERROR)
        return self
