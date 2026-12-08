from __future__ import annotations

import hmac
import logging
import sqlite3
import time
from contextlib import asynccontextmanager
from typing import AsyncIterator

from fastapi import Depends, FastAPI, Header, HTTPException, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from backend.config import Settings, load_settings
from backend.database import get_connection, get_schema_version, init_db
from backend.recovery_service import get_operation_by_id, get_sync_status
from backend.schemas import (
    HealthResponse,
    SyncOperationRequest,
    SyncOperationResponse,
    SyncStatusResponse,
)
from backend.sync_service import DuplicateOperationIdError, process_sync_operation


def create_app(custom_settings: Settings | None = None) -> FastAPI:
    settings = custom_settings or load_settings()

    logging.basicConfig(
        level=getattr(logging, settings.log_level, logging.INFO),
        format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
    )
    logger = logging.getLogger("synapse.api")
    started_at = time.monotonic()

    state: dict[str, sqlite3.Connection] = {}

    def get_db() -> sqlite3.Connection:
        conn = state.get("conn")
        if conn is None:
            conn = get_connection(settings.db_path)
            init_db(conn)
            state["conn"] = conn
        return conn

    @asynccontextmanager
    async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
        conn = get_connection(settings.db_path)
        ver = init_db(conn)
        state["conn"] = conn
        logger.info("SQLite initialized at %s (schema v%d)", settings.db_path, ver)
        try:
            yield
        finally:
            conn.close()
            state.pop("conn", None)
            logger.info("SQLite connection closed.")

    app = FastAPI(
        title="SYNAPSE Verified Recovery API",
        version="0.5.0",
        description="Transactional SQLite synchronization and idempotent recovery backend for FieldKit.",
        lifespan=lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=list(settings.cors_origins),
        allow_credentials=False,
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["Content-Type", "X-Synapse-Secret"],
    )

    @app.middleware("http")
    async def enforce_payload_limit_and_log(request: Request, call_next):
        content_length = request.headers.get("content-length")
        if content_length is not None:
            try:
                if int(content_length) > settings.max_payload_bytes:
                    return JSONResponse(
                        status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                        content={"detail": "Request payload exceeds configured size limit."},
                    )
            except ValueError:
                return JSONResponse(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    content={"detail": "Invalid Content-Length header."},
                )
        body = await request.body()
        if len(body) > settings.max_payload_bytes:
            return JSONResponse(
                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                content={"detail": "Request payload exceeds configured size limit."},
            )
        return await call_next(request)

    @app.exception_handler(Exception)
    async def unhandled_exception_handler(request: Request, exc: Exception):
        logger.exception("Unhandled error on %s %s: %s", request.method, request.url.path, exc)
        return JSONResponse(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            content={"detail": "Internal server error while processing recovery request."},
        )

    def require_api_secret(
        x_synapse_secret: str | None = Header(default=None, alias="X-Synapse-Secret"),
    ) -> None:
        if not settings.api_secret:
            return
        if not x_synapse_secret or not hmac.compare_digest(x_synapse_secret, settings.api_secret):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Missing or invalid API secret.",
            )

    @app.get("/health", response_model=HealthResponse)
    def health(conn: sqlite3.Connection = Depends(get_db)) -> HealthResponse:
        schema_ver = get_schema_version(conn)
        db_ready = schema_ver >= 1
        return HealthResponse(
            status="ok" if db_ready else "degraded",
            service="synapse-recovery-api",
            db_ready=db_ready,
            schema_version=schema_ver,
            uptime_sec=round(time.monotonic() - started_at, 2),
        )

    @app.post(
        "/api/sync/operations",
        response_model=SyncOperationResponse,
        dependencies=[Depends(require_api_secret)],
    )
    def post_sync_operation(
        req: SyncOperationRequest,
        conn: sqlite3.Connection = Depends(get_db),
    ) -> SyncOperationResponse:
        try:
            return process_sync_operation(conn, req)
        except DuplicateOperationIdError as exc:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=str(exc),
            ) from exc
        except sqlite3.Error as exc:
            logger.exception("SQLite error processing op=%s: %s", req.operation_id, exc)
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Database transaction failed; operation not acknowledged.",
            ) from exc

    @app.get(
        "/api/sync/operations/{operation_id}",
        response_model=SyncOperationResponse,
        dependencies=[Depends(require_api_secret)],
    )
    def get_sync_operation(
        operation_id: str,
        conn: sqlite3.Connection = Depends(get_db),
    ) -> SyncOperationResponse:
        record = get_operation_by_id(conn, operation_id)
        if record is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Operation '{operation_id}' not found.",
            )
        return record

    @app.get(
        "/api/sync/status",
        response_model=SyncStatusResponse,
        dependencies=[Depends(require_api_secret)],
    )
    def get_status(conn: sqlite3.Connection = Depends(get_db)) -> SyncStatusResponse:
        return get_sync_status(conn)

    return app


app = create_app()
