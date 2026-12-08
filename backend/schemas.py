from __future__ import annotations

import json
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

OperationType = Literal["report_submit", "attachment_upload", "task_sync"]
OperationStatus = Literal["accepted", "processed", "rejected", "failed"]


class SyncOperationRequest(BaseModel):
    """Strict request contract; ignores/rejects forged server-ack fields."""

    model_config = ConfigDict(extra="forbid")

    operation_id: str = Field(..., min_length=3, max_length=128, pattern=r"^[A-Za-z0-9._:-]+$")
    idempotency_key: str = Field(..., min_length=3, max_length=128, pattern=r"^[A-Za-z0-9._:-]+$")
    operation_type: OperationType
    task_id: str = Field(..., min_length=1, max_length=128)
    report_id: str | None = Field(default=None, max_length=128)
    dependencies: list[str] = Field(default_factory=list, max_length=64)
    payload: dict[str, Any] = Field(default_factory=dict)
    idempotent: bool = True
    reversible: bool = True
    created_at: int = Field(..., gt=0)

    @field_validator("payload")
    @classmethod
    def validate_payload_serializable(cls, v: dict[str, Any]) -> dict[str, Any]:
        encoded = json.dumps(v)
        if len(encoded.encode("utf-8")) > 1_500_000:
            raise ValueError("Operation payload exceeds 1.5 MB limit.")
        return v


class SyncOperationResponse(BaseModel):
    operation_id: str
    idempotency_key: str
    operation_type: OperationType
    task_id: str
    report_id: str | None
    status: OperationStatus
    acknowledged: bool
    duplicate_replayed: bool = False
    server_ack_id: str | None = None
    rejection_reason: str | None = None
    retry_count: int = 0
    processed_at: int | None = None
    created_at: int


class SyncStatusResponse(BaseModel):
    status: Literal["ok"]
    total_operations: int
    accepted_count: int
    processed_count: int
    rejected_count: int
    failed_count: int
    synced_tasks: list[str]
    last_sync_at: int | None
    recent_operations: list[SyncOperationResponse]


class HealthResponse(BaseModel):
    status: Literal["ok", "degraded"]
    service: str
    db_ready: bool
    schema_version: int
    uptime_sec: float
