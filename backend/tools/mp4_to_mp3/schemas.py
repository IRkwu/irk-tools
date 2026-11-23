from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class AudioOptions(BaseModel):
    model_config = ConfigDict(extra="forbid")

    quality: Literal["vbr", "320", "192"] = "vbr"


class LocalPickRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    tool: Literal["audio"]


class LocalAudioJobRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    tool: Literal["audio"]
    token: str = Field(min_length=1, max_length=128)
    options: AudioOptions
