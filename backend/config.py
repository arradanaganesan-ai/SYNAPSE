from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path


DEFAULT_DB_PATH = str(Path(__file__).resolve().parent / "synapse_recovery.db")


@dataclass(frozen=True)
class Settings:
    db_path: str
    cors_origins: tuple[str, ...]
    max_payload_bytes: int
    request_timeout_sec: float
    log_level: str
    api_secret: str | None


def load_settings() -> Settings:
    raw_origins = os.getenv(
        "SYNAPSE_CORS_ORIGINS",
        "http://localhost:5173,http://127.0.0.1:5173,http://localhost:4173,http://127.0.0.1:4173",
    )
    origins = tuple(o.strip() for o in raw_origins.split(",") if o.strip())

    return Settings(
        db_path=os.getenv("SYNAPSE_DB_PATH", DEFAULT_DB_PATH),
        cors_origins=origins,
        max_payload_bytes=int(os.getenv("SYNAPSE_MAX_PAYLOAD_BYTES", str(2 * 1024 * 1024))),
        request_timeout_sec=float(os.getenv("SYNAPSE_REQUEST_TIMEOUT_SEC", "5.0")),
        log_level=os.getenv("SYNAPSE_LOG_LEVEL", "INFO").upper(),
        api_secret=os.getenv("SYNAPSE_API_SECRET") or None,
    )
