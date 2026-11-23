from __future__ import annotations

import math

from pydantic import BaseModel, ConfigDict, Field, model_validator

from ..core.jobs import ProcessingError


class TrimOptions(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    start: float = Field(ge=0)
    end: float = Field(gt=0)

    @model_validator(mode="after")
    def end_follows_start(self) -> TrimOptions:
        if self.end <= self.start:
            raise ValueError("end debe ser mayor que start")
        return self


def _validated_trim_range(
    options: TrimOptions,
    duration: float,
    display_name: str,
) -> tuple[float, float]:
    try:
        start = float(options.start)
        end = float(options.end)
    except (AttributeError, TypeError, ValueError, OverflowError) as exc:
        raise ProcessingError("El rango de recorte no es válido.") from exc
    if not math.isfinite(start) or not math.isfinite(end) or start < 0 or end <= start:
        raise ProcessingError("El rango de recorte no es válido.")
    if end > duration:
        raise ProcessingError(f"El fin solicitado supera la duración de {display_name}.")
    return start, end
