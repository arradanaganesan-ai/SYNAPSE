from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

OperationType = Literal["report_submit", "attachment_upload", "task_sync"]
OperationStatus = Literal["accepted", "processed", "rejected", "failed"]


@dataclass(frozen=True)
class SyncOperationRecord:
    operation_id: str
    idempotency_key: str
    operation_type: OperationType
    task_id: str
    report_id: str | None
    dependencies: list[str]
    payload_json: str
    payload_size_bytes: int
    idempotent: bool
    reversible: bool
    client_created_at: int
    status: OperationStatus
    server_ack_id: str | None
    rejection_reason: str | None
    retry_count: int
    processed_at: int | None
    created_at: int
