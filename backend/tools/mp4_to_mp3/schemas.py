from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, model_validator

_QUALITIES = {"mp3": {"vbr", "320", "192"}, "m4a": {"256", "192", "128"}, "opus": {"128", "96", "48"}}


class AudioOptions(BaseModel):
    model_config = ConfigDict(extra="forbid")

    format: Literal["mp3", "m4a", "opus", "flac", "wav"] = "mp3"
    quality: Literal["vbr", "320", "256", "192", "128", "96", "48"] = "vbr"

    @model_validator(mode="after")
    def _quality_matches_format(self) -> "AudioOptions":
        allowed = _QUALITIES.get(self.format)
        if allowed is not None and self.quality not in allowed:
            raise ValueError(f"La calidad {self.quality} no es válida para {self.format.upper()}.")
        return self
