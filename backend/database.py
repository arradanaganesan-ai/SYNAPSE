from __future__ import annotations

import sqlite3
import time
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator

CURRENT_SCHEMA_VERSION = 1


def get_connection(db_path: str) -> sqlite3.Connection:
    if db_path != ":memory:":
        Path(db_path).parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(db_path, timeout=10.0, isolation_level=None, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    if db_path != ":memory:":
        conn.execute("PRAGMA journal_mode = WAL;")
    return conn


@contextmanager
def transaction(conn: sqlite3.Connection) -> Iterator[sqlite3.Connection]:
    """Execute SQLite statements inside an explicit atomic transaction."""
    conn.execute("BEGIN IMMEDIATE;")
    try:
        yield conn
        conn.execute("COMMIT;")
    except Exception:
        conn.execute("ROLLBACK;")
        raise


def init_db(conn: sqlite3.Connection) -> int:
    """Initialize SQLite schema and apply versioned migrations idempotently."""
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS schema_migrations (
            version INTEGER PRIMARY KEY,
            applied_at INTEGER NOT NULL
        );
        """
    )

    row = conn.execute("SELECT COALESCE(MAX(version), 0) AS ver FROM schema_migrations;").fetchone()
    current_ver = int(row["ver"]) if row else 0

    if current_ver < 1:
        with transaction(conn):
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS sync_operations (
                    operation_id TEXT PRIMARY KEY,
                    idempotency_key TEXT NOT NULL UNIQUE,
                    operation_type TEXT NOT NULL,
                    task_id TEXT NOT NULL,
                    report_id TEXT,
                    dependencies_json TEXT NOT NULL,
                    payload_json TEXT NOT NULL,
                    payload_size_bytes INTEGER NOT NULL,
                    idempotent INTEGER NOT NULL,
                    reversible INTEGER NOT NULL,
                    client_created_at INTEGER NOT NULL,
                    status TEXT NOT NULL,
                    server_ack_id TEXT,
                    rejection_reason TEXT,
                    retry_count INTEGER NOT NULL DEFAULT 0,
                    processed_at INTEGER,
                    created_at INTEGER NOT NULL
                );
                """
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_sync_ops_status ON sync_operations(status);"
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_sync_ops_task ON sync_operations(task_id);"
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS synced_task_states (
                    task_id TEXT PRIMARY KEY,
                    report_id TEXT,
                    operation_id TEXT NOT NULL,
                    server_ack_id TEXT NOT NULL,
                    completed_at INTEGER NOT NULL
                );
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS synced_reports (
                    report_id TEXT PRIMARY KEY,
                    title TEXT,
                    site_code TEXT,
                    severity TEXT,
                    notes TEXT,
                    last_operation_id TEXT NOT NULL,
                    updated_at INTEGER NOT NULL
                );
                """
            )
            conn.execute(
                "INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES (?, ?);",
                (1, int(time.time() * 1000)),
            )
        current_ver = 1

    return current_ver


def get_schema_version(conn: sqlite3.Connection) -> int:
    try:
        row = conn.execute("SELECT COALESCE(MAX(version), 0) AS ver FROM schema_migrations;").fetchone()
        return int(row["ver"]) if row else 0
    except sqlite3.Error:
        return 0
