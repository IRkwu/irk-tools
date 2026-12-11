from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


def _rounded_speed(value: float) -> float:
    rounded = round(value, 2)
    if rounded == 1:
        raise ValueError("speed debe ser distinta de 1")
    return rounded


class SpeedOptions(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    speed: float = Field(ge=0.25, le=4)
    audio: Literal["keep", "follow", "none"] = "keep"

    @field_validator("speed")
    @classmethod
    def _round_and_reject_one(cls, value: float) -> float:
        return _rounded_speed(value)


class SpeedAudioOptions(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    speed: float = Field(ge=0.25, le=4)
    audio: Literal["keep", "follow"] = "keep"

    @field_validator("speed")
    @classmethod
    def _round_and_reject_one(cls, value: float) -> float:
        return _rounded_speed(value)
