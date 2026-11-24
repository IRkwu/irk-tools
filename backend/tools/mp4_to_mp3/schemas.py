from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict


class AudioOptions(BaseModel):
    model_config = ConfigDict(extra="forbid")

    quality: Literal["vbr", "320", "192"] = "vbr"
