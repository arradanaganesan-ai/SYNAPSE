from __future__ import annotations

import sqlite3
import tempfile
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.config import Settings
from backend.database import get_connection, init_db
from backend.main import create_app
from backend.schemas import SyncOperationRequest
from backend.sync_service import process_sync_operation


@pytest.fixture()
def client_and_db(tmp_path: Path):
    db_file = str(tmp_path / "test_synapse.db")
    settings = Settings(
        db_path=db_file,
        cors_origins=("http://localhost:5173",),
        max_payload_bytes=32_768,
        request_timeout_sec=5.0,
        log_level="WARNING",
        api_secret=None,
    )
    app = create_app(settings)
    with TestClient(app) as client:
        yield client, db_file


def make_op_payload(**overrides):
    base = {
        "operation_id": "OP-1001",
        "idempotency_key": "idem-key-1001",
        "operation_type": "report_submit",
        "task_id": "TSK-101",
        "report_id": "RPT-401",
        "dependencies": [],
        "payload": {
            "title": "Transformer Thermal Inspection",
            "siteCode": "SUB-N03",
            "severity": "urgent",
            "notes": "Hotspot verified at 84C.",
        },
        "idempotent": True,
        "reversible": True,
        "created_at": 1_700_000_000_000,
    }
    base.update(overrides)
    return base


def test_health_and_initial_status(client_and_db):
    client, _ = client_and_db
    health = client.get("/health")
    assert health.status_code == 200
    h_json = health.json()
    assert h_json["status"] == "ok"
    assert h_json["db_ready"] is True
    assert h_json["schema_version"] == 1

    status_res = client.get("/api/sync/status")
    assert status_res.status_code == 200
    assert status_res.json()["total_operations"] == 0


def test_successful_sync_and_get_operation(client_and_db):
    client, db_file = client_and_db
    res = client.post("/api/sync/operations", json=make_op_payload())
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "processed"
    assert body["acknowledged"] is True
    assert body["duplicate_replayed"] is False
    assert body["server_ack_id"].startswith("ACK-")

    fetched = client.get("/api/sync/operations/OP-1001")
    assert fetched.status_code == 200
    assert fetched.json()["server_ack_id"] == body["server_ack_id"]

    # Confirm actual SQLite persistence
    conn = get_connection(db_file)
    row = conn.execute(
        "SELECT title, site_code FROM synced_reports WHERE report_id = 'RPT-401';"
    ).fetchone()
    conn.close()
    assert row is not None
    assert row["site_code"] == "SUB-N03"


def test_duplicate_idempotency_key_returns_original_ack(client_and_db):
    client, _ = client_and_db
    first = client.post("/api/sync/operations", json=make_op_payload()).json()
    replay = client.post(
        "/api/sync/operations",
        json=make_op_payload(operation_id="OP-1001-RETRY"),
    )
    assert replay.status_code == 200
    r_json = replay.json()
    assert r_json["duplicate_replayed"] is True
    assert r_json["acknowledged"] is True
    assert r_json["server_ack_id"] == first["server_ack_id"]
    assert r_json["operation_id"] == "OP-1001"

    status_res = client.get("/api/sync/status").json()
    assert status_res["processed_count"] == 1


def test_duplicate_operation_id_with_different_key_returns_409(client_and_db):
    client, _ = client_and_db
    first = client.post("/api/sync/operations", json=make_op_payload())
    assert first.status_code == 200

    conflict = client.post(
        "/api/sync/operations",
        json=make_op_payload(idempotency_key="idem-different-key"),
    )
    assert conflict.status_code == 409


def test_invalid_payloads_and_oversized_request_rejected(client_and_db):
    client, _ = client_and_db

    # Forged client-supplied acknowledgement must be rejected (extra="forbid")
    forged = client.post(
        "/api/sync/operations",
        json=make_op_payload(acknowledged=True, server_ack_id="FAKE"),
    )
    assert forged.status_code == 422

    # Invalid operation_type
    bad_type = client.post(
        "/api/sync/operations",
        json=make_op_payload(operation_type="drop_database"),
    )
    assert bad_type.status_code == 422

    # Oversized payload (>32KB configured in fixture)
    huge = client.post(
        "/api/sync/operations",
        json=make_op_payload(payload={"blob": "x" * 40_000}),
    )
    assert huge.status_code == 413


def test_missing_dependencies_rejected_until_upstream_completes(client_and_db):
    client, _ = client_and_db

    # Dependent task arrives before prerequisite TSK-101
    rejected = client.post(
        "/api/sync/operations",
        json=make_op_payload(
            operation_id="OP-CHILD",
            idempotency_key="idem-child-1",
            task_id="TSK-102",
            dependencies=["TSK-101"],
        ),
    )
    assert rejected.status_code == 200
    rej_json = rejected.json()
    assert rej_json["status"] == "rejected"
    assert rej_json["acknowledged"] is False
    assert "TSK-101" in rej_json["rejection_reason"]

    # Complete prerequisite TSK-101 first
    parent = client.post(
        "/api/sync/operations",
        json=make_op_payload(
            operation_id="OP-PARENT",
            idempotency_key="idem-parent-1",
            task_id="TSK-101",
            dependencies=[],
        ),
    )
    assert parent.json()["acknowledged"] is True

    # New child submission with fresh idempotency key now succeeds
    child_ok = client.post(
        "/api/sync/operations",
        json=make_op_payload(
            operation_id="OP-CHILD-2",
            idempotency_key="idem-child-2",
            task_id="TSK-102",
            dependencies=["TSK-101"],
        ),
    )
    assert child_ok.json()["status"] == "processed"
    assert child_ok.json()["acknowledged"] is True


def test_sqlite_transaction_rollback_leaves_no_partial_state():
    with tempfile.TemporaryDirectory() as tmpdir:
        db_path = str(Path(tmpdir) / "rollback.db")
        conn = get_connection(db_path)
        init_db(conn)

        req = SyncOperationRequest(**make_op_payload(operation_id="OP-ROLLBACK", idempotency_key="idem-rb"))

        def fail_before_commit(_conn: sqlite3.Connection) -> None:
            raise sqlite3.OperationalError("Simulated disk I/O error before commit")

        with pytest.raises(sqlite3.OperationalError):
            process_sync_operation(conn, req, before_commit_hook=fail_before_commit)

        ops_count = conn.execute("SELECT COUNT(*) FROM sync_operations;").fetchone()[0]
        tasks_count = conn.execute("SELECT COUNT(*) FROM synced_task_states;").fetchone()[0]
        reports_count = conn.execute("SELECT COUNT(*) FROM synced_reports;").fetchone()[0]
        conn.close()

        assert ops_count == 0
        assert tasks_count == 0
        assert reports_count == 0


def test_optional_api_secret_enforcement(tmp_path: Path):
    db_file = str(tmp_path / "secret_test.db")
    settings = Settings(
        db_path=db_file,
        cors_origins=("http://localhost:5173",),
        max_payload_bytes=32_768,
        request_timeout_sec=5.0,
        log_level="WARNING",
        api_secret="hackathon-secret-token",
    )
    app = create_app(settings)
    with TestClient(app) as client:
        # /health remains accessible
        assert client.get("/health").status_code == 200
        # Missing or invalid secret rejected with 401
        assert client.get("/api/sync/status").status_code == 401
        assert (
            client.post(
                "/api/sync/operations",
                json=make_op_payload(),
                headers={"X-Synapse-Secret": "wrong"},
            ).status_code
            == 401
        )
        # Valid secret succeeds
        ok_res = client.post(
            "/api/sync/operations",
            json=make_op_payload(),
            headers={"X-Synapse-Secret": "hackathon-secret-token"},
        )
        assert ok_res.status_code == 200
        assert ok_res.json()["acknowledged"] is True
