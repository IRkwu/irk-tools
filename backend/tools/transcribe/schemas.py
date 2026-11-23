from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict


class TranscribeOptions(BaseModel):
    model_config = ConfigDict(extra="forbid")

    model: Literal["small", "base", "turbo"] = "small"
    language: Literal["es", "auto", "en", "pt"] = "es"
    skip_silence: bool = True
    device: Literal["gpu", "cpu"] = "gpu"
