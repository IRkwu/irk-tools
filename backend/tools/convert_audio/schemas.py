from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, model_validator

from ...shared.same_format import SAME_FORMAT_AUDIO_ERROR, SAME_FORMAT_STRIP_ERROR

QUALITIES: dict[str, tuple[str, ...]] = {
    "mp3": ("vbr", "320", "192"),
    "m4a": ("256", "192", "128"),
    "opus": ("128", "96", "48"),
    "flac": (),
    "wav": (),
}


class ConvertAudioOptions(BaseModel):
    model_config = ConfigDict(extra="forbid")

    format: Literal["same", "mp3", "m4a", "opus", "flac", "wav"] = "mp3"
    quality: Literal["vbr", "320", "256", "192", "128", "96", "48"] | None = None
    channels: Literal["original", "mono", "stereo"] = "original"
    strip_metadata: bool = True

    @model_validator(mode="after")
    def _quality_matches_format(self) -> "ConvertAudioOptions":
        if self.format == "same":
            if not self.strip_metadata:
                raise ValueError(SAME_FORMAT_STRIP_ERROR)
            if self.quality is not None or self.channels != "original":
                raise ValueError(SAME_FORMAT_AUDIO_ERROR)
            return self
        allowed = QUALITIES[self.format]
        if not allowed:
            if self.quality is not None:
                raise ValueError(f"{self.format.upper()} no lleva calidad.")
            return self
        if self.quality is None:
            self.quality = allowed[0]
        elif self.quality not in allowed:
            raise ValueError(f"La calidad {self.quality} no es válida para {self.format.upper()}.")
        return self
