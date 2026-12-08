from __future__ import annotations

import sqlite3

from backend.schemas import SyncOperationResponse, SyncStatusResponse
from backend.sync_service import row_to_response


def get_operation_by_id(
    conn: sqlite3.Connection, operation_id: str
) -> SyncOperationResponse | None:
    row = conn.execute(
        "SELECT * FROM sync_operations WHERE operation_id = ?;",
        (operation_id,),
    ).fetchone()
    if row is None:
        return None
    return row_to_response(row, duplicate_replayed=False)


def get_sync_status(conn: sqlite3.Connection, limit: int = 30) -> SyncStatusResponse:
    counts_rows = conn.execute(
        "SELECT status, COUNT(*) AS cnt FROM sync_operations GROUP BY status;"
    ).fetchall()
    counts = {row["status"]: int(row["cnt"]) for row in counts_rows}

    total = sum(counts.values())
    synced_rows = conn.execute(
        "SELECT task_id FROM synced_task_states ORDER BY completed_at DESC;"
    ).fetchall()
    synced_tasks = [str(r["task_id"]) for r in synced_rows]

    last_row = conn.execute(
        "SELECT MAX(processed_at) AS last_ts FROM sync_operations WHERE status = 'processed';"
    ).fetchone()
    last_sync_at = int(last_row["last_ts"]) if last_row and last_row["last_ts"] is not None else None

    recent_rows = conn.execute(
        "SELECT * FROM sync_operations ORDER BY created_at DESC LIMIT ?;",
        (limit,),
    ).fetchall()
    recent_operations = [row_to_response(r) for r in recent_rows]

    return SyncStatusResponse(
        status="ok",
        total_operations=total,
        accepted_count=counts.get("accepted", 0),
        processed_count=counts.get("processed", 0),
        rejected_count=counts.get("rejected", 0),
        failed_count=counts.get("failed", 0),
        synced_tasks=synced_tasks,
        last_sync_at=last_sync_at,
        recent_operations=recent_operations,
    )
