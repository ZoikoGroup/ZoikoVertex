"""Runtime configuration (environment only; no secrets in code)."""
from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

SERVICE_ROOT = Path(__file__).resolve().parent.parent


def _int(name: str, default: int, lo: int, hi: int) -> int:
    try:
        v = int(os.environ.get(name, default))
    except ValueError:
        v = default
    return max(lo, min(hi, v))


@dataclass(frozen=True)
class Settings:
    # Shared secret with the backend. Required, >= 24 chars; the service refuses to start without it.
    internal_token: str = field(default_factory=lambda: os.environ.get("TS_INTERNAL_TOKEN", ""))
    model_dir: Path = field(default_factory=lambda: Path(os.environ.get("TS_MODEL_DIR", str(SERVICE_ROOT / "models"))))
    lock_file: Path = field(default_factory=lambda: Path(os.environ.get("TS_LOCK_FILE", str(SERVICE_ROOT / "models.lock.json"))))
    # Comma-separated model ids to enable; others are listed but disabled.
    enabled_models: tuple[str, ...] = field(
        default_factory=lambda: tuple(m.strip() for m in os.environ.get("TS_ENABLED_MODELS", "").split(",") if m.strip())
    )
    device: str = field(default_factory=lambda: os.environ.get("TS_DEVICE", "cpu"))  # cpu | mps | cuda | auto
    concurrency: int = field(default_factory=lambda: _int("TS_CONCURRENCY", 1, 1, 8))
    max_segments: int = field(default_factory=lambda: _int("TS_MAX_SEGMENTS", 64, 1, 512))
    max_segment_chars: int = field(default_factory=lambda: _int("TS_MAX_SEGMENT_CHARS", 1200, 16, 4000))
    max_total_chars: int = field(default_factory=lambda: _int("TS_MAX_TOTAL_CHARS", 12000, 64, 50000))
    request_timeout_s: int = field(default_factory=lambda: _int("TS_REQUEST_TIMEOUT_S", 55, 1, 600))
    queue_timeout_s: int = field(default_factory=lambda: _int("TS_QUEUE_TIMEOUT_S", 5, 0, 60))
    max_new_tokens: int = field(default_factory=lambda: _int("TS_MAX_NEW_TOKENS", 512, 16, 2048))
    num_beams: int = field(default_factory=lambda: _int("TS_NUM_BEAMS", 4, 1, 8))
    preload: bool = field(default_factory=lambda: os.environ.get("TS_PRELOAD", "false") == "true")
    # 0 = keep every loaded model (default). N > 0 = keep at most N in memory, evicting the least
    # recently used, for small hosts that enable more models than fit in RAM.
    max_loaded_models: int = field(default_factory=lambda: _int("TS_MAX_LOADED_MODELS", 0, 0, 32))

    def validate(self) -> None:
        if len(self.internal_token) < 24:
            raise RuntimeError("TS_INTERNAL_TOKEN must be set (>= 24 characters)")


def get_settings() -> Settings:
    return Settings()
