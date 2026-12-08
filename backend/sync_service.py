from __future__ import annotations

import json
import logging
import sqlite3
import time
import uuid
from typing import Any, Callable

from backend.database import transaction
from backend.schemas import SyncOperationRequest, SyncOperationResponse

logger = logging.getLogger("synapse.sync")


class DuplicateOperationIdError(Exception):
    """Raised when an operation_id already exists with a different idempotency_key."""


def row_to_response(
    row: sqlite3.Row,
    *,
    duplicate_replayed: bool = False,
) -> SyncOperationResponse:
    status = row["status"]
    ack_id = row["server_ack_id"]
    acknowledged = status == "processed" and bool(ack_id)
    return SyncOperationResponse(
        operation_id=row["operation_id"],
        idempotency_key=row["idempotency_key"],
        operation_type=row["operation_type"],
        task_id=row["task_id"],
        report_id=row["report_id"],
        status=status,
        acknowledged=acknowledged,
        duplicate_replayed=duplicate_replayed,
        server_ack_id=ack_id,
        rejection_reason=row["rejection_reason"],
        retry_count=int(row["retry_count"]),
        processed_at=row["processed_at"],
        created_at=int(row["created_at"]),
    )


def process_sync_operation(
    conn: sqlite3.Connection,
    req: SyncOperationRequest,
    *,
    before_commit_hook: Callable[[sqlite3.Connection], None] | None = None,
) -> SyncOperationResponse:
    """
    Process a client recovery operation inside an atomic SQLite transaction.

    Guarantees:
    - Replays with an existing idempotency_key return the original verified result.
    - Conflicting operation_id reuse raises DuplicateOperationIdError (HTTP 409).
    - Missing upstream dependencies in synced_task_states reject safely (acknowledged=False).
    - Server acknowledgement is issued ONLY after all writes succeed inside the transaction.
    """
    now_ms = int(time.time() * 1000)
    payload_json = json.dumps(req.payload, sort_keys=True)
    payload_bytes = len(payload_json.encode("utf-8"))
    deps_json = json.dumps(req.dependencies)

    with transaction(conn):
        existing_by_key = conn.execute(
            "SELECT * FROM sync_operations WHERE idempotency_key = ?;",
            (req.idempotency_key,),
        ).fetchone()
        if existing_by_key is not None:
            logger.info(
                "Idempotent replay detected for key=%s op=%s",
                req.idempotency_key,
                existing_by_key["operation_id"],
            )
            return row_to_response(existing_by_key, duplicate_replayed=True)

        existing_by_id = conn.execute(
            "SELECT * FROM sync_operations WHERE operation_id = ?;",
            (req.operation_id,),
        ).fetchone()
        if existing_by_id is not None:
            raise DuplicateOperationIdError(
                f"Operation ID '{req.operation_id}' already exists with a different idempotency key."
            )

        # Validate upstream dependencies against committed synced_task_states
        unmet_deps: list[str] = []
        for dep_id in req.dependencies:
            dep_row = conn.execute(
                "SELECT task_id FROM synced_task_states WHERE task_id = ?;",
                (dep_id,),
            ).fetchone()
            if dep_row is None:
                unmet_deps.append(dep_id)

        if unmet_deps:
            reason = f"Unresolved upstream dependencies: {', '.join(unmet_deps)}"
            conn.execute(
                """
                INSERT INTO sync_operations (
                    operation_id, idempotency_key, operation_type, task_id, report_id,
                    dependencies_json, payload_json, payload_size_bytes,
                    idempotent, reversible, client_created_at,
                    status, server_ack_id, rejection_reason, retry_count, processed_at, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
                """,
                (
                    req.operation_id,
                    req.idempotency_key,
                    req.operation_type,
                    req.task_id,
                    req.report_id,
                    deps_json,
                    payload_json,
                    payload_bytes,
                    1 if req.idempotent else 0,
                    1 if req.reversible else 0,
                    req.created_at,
                    "rejected",
                    None,
                    reason,
                    0,
                    now_ms,
                    now_ms,
                ),
            )
            logger.warning("Rejected op=%s: %s", req.operation_id, reason)
            return SyncOperationResponse(
                operation_id=req.operation_id,
                idempotency_key=req.idempotency_key,
                operation_type=req.operation_type,
                task_id=req.task_id,
                report_id=req.report_id,
                status="rejected",
                acknowledged=False,
                duplicate_replayed=False,
                server_ack_id=None,
                rejection_reason=reason,
                retry_count=0,
                processed_at=now_ms,
                created_at=now_ms,
            )

        server_ack_id = f"ACK-{uuid.uuid4().hex[:12].upper()}"

        conn.execute(
            """
            INSERT INTO sync_operations (
                operation_id, idempotency_key, operation_type, task_id, report_id,
                dependencies_json, payload_json, payload_size_bytes,
                idempotent, reversible, client_created_at,
                status, server_ack_id, rejection_reason, retry_count, processed_at, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
            """,
            (
                req.operation_id,
                req.idempotency_key,
                req.operation_type,
                req.task_id,
                req.report_id,
                deps_json,
                payload_json,
                payload_bytes,
                1 if req.idempotent else 0,
                1 if req.reversible else 0,
                req.created_at,
                "processed",
                server_ack_id,
                None,
                0,
                now_ms,
                now_ms,
            ),
        )

        conn.execute(
            """
            INSERT INTO synced_task_states (task_id, report_id, operation_id, server_ack_id, completed_at)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(task_id) DO UPDATE SET
                report_id = excluded.report_id,
                operation_id = excluded.operation_id,
                server_ack_id = excluded.server_ack_id,
                completed_at = excluded.completed_at;
            """,
            (req.task_id, req.report_id, req.operation_id, server_ack_id, now_ms),
        )

        if req.report_id:
            payload: dict[str, Any] = req.payload
            conn.execute(
                """
                INSERT INTO synced_reports (report_id, title, site_code, severity, notes, last_operation_id, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(report_id) DO UPDATE SET
                    title = COALESCE(excluded.title, synced_reports.title),
                    site_code = COALESCE(excluded.site_code, synced_reports.site_code),
                    severity = COALESCE(excluded.severity, synced_reports.severity),
                    notes = COALESCE(excluded.notes, synced_reports.notes),
                    last_operation_id = excluded.last_operation_id,
                    updated_at = excluded.updated_at;
                """,
                (
                    req.report_id,
                    payload.get("title"),
                    payload.get("siteCode"),
                    payload.get("severity"),
                    payload.get("notes"),
                    req.operation_id,
                    now_ms,
                ),
            )

        if before_commit_hook is not None:
            before_commit_hook(conn)

    logger.info(
        "Committed op=%s task=%s ack=%s",
        req.operation_id,
        req.task_id,
        server_ack_id,
    )
    return SyncOperationResponse(
        operation_id=req.operation_id,
        idempotency_key=req.idempotency_key,
        operation_type=req.operation_type,
        task_id=req.task_id,
        report_id=req.report_id,
        status="processed",
        acknowledged=True,
        duplicate_replayed=False,
        server_ack_id=server_ack_id,
        rejection_reason=None,
        retry_count=0,
        processed_at=now_ms,
        created_at=now_ms,
    )
