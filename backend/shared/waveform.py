from __future__ import annotations

from array import array
import math
from pathlib import Path
import subprocess
import sys
import threading
from typing import BinaryIO

from ..core.jobs import ProcessingError
from .ffmpeg import _creation_options

WAVEFORM_SAMPLE_RATE = 8000
WAVEFORM_BUCKETS = 1200
_FAILURE = "No se pudo generar la onda."


def samples_per_bucket(duration: float) -> int:
    return max(1, math.ceil(duration * WAVEFORM_SAMPLE_RATE / WAVEFORM_BUCKETS))


def read_peaks(stream: BinaryIO, bucket_samples: int) -> list[float]:
    bucket_bytes = bucket_samples * 2
    values: list[int] = []
    while True:
        data = stream.read(bucket_bytes)
        usable = len(data) - len(data) % 2
        if usable == 0:
            break
        samples = array("h")
        samples.frombytes(data[:usable])
        if sys.byteorder == "big":
            samples.byteswap()
        if len(values) < WAVEFORM_BUCKETS:
            values.append(max(abs(min(samples)), abs(max(samples))))
    peak = max(values, default=0)
    if peak == 0:
        return [0.0 for _value in values]
    return [round(value / peak, 3) for value in values]


class WaveformRunner:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._process: subprocess.Popen[bytes] | None = None
        self._closed = False

    def peaks(
        self,
        ffmpeg: str,
        source: Path,
        demuxer: str,
        duration: float,
        timeout: float,
    ) -> list[float]:
        command = [
            ffmpeg,
            "-nostdin",
            "-v",
            "error",
            "-protocol_whitelist",
            "file,pipe",
            "-f",
            demuxer,
            "-i",
            str(source),
            "-map",
            "0:a:0",
            "-vn",
            "-ac",
            "1",
            "-ar",
            str(WAVEFORM_SAMPLE_RATE),
            "-f",
            "s16le",
            "pipe:1",
        ]
        with self._lock:
            if self._closed:
                raise ProcessingError(_FAILURE)
            if self._process is not None:
                self._process.kill()
            try:
                process = subprocess.Popen(
                    command,
                    stdin=subprocess.DEVNULL,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.DEVNULL,
                    **_creation_options(),
                )
            except OSError as exc:
                raise ProcessingError(_FAILURE) from exc
            self._process = process
        timer = threading.Timer(timeout, process.kill)
        timer.daemon = True
        try:
            timer.start()
            values = read_peaks(process.stdout, samples_per_bucket(duration))
            return_code = process.wait()
        finally:
            timer.cancel()
            with self._lock:
                if self._process is process:
                    self._process = None
            if process.poll() is None:
                process.kill()
                process.wait()
            process.stdout.close()
        if return_code != 0 or not values:
            raise ProcessingError(_FAILURE)
        return values

    def close(self) -> None:
        with self._lock:
            self._closed = True
            if self._process is not None:
                self._process.kill()
