import type {
  FieldInspectionReport,
  PendingOperationRecord,
  WorkTask,
} from '@/types/synapse';
import type { ServerAckResult } from '@/engine/recoveryEngine';

function getApiBaseUrl(): string {
  const envBase = (import.meta as { env?: Record<string, string | undefined> }).env
    ?.VITE_API_BASE_URL;
  return envBase ? envBase.replace(/\/$/, '') : '';
}

export interface BackendHealthResult {
  connected: boolean;
  schemaVersion: number | null;
  uptimeSec: number | null;
  error: string | null;
}

export interface BackendStatusSummary {
  totalOperations: number;
  processedCount: number;
  rejectedCount: number;
  failedCount: number;
  syncedTasks: string[];
  lastSyncAt: number | null;
}

export async function checkBackendHealth(timeoutMs = 2500): Promise<BackendHealthResult> {
  if (typeof fetch === 'undefined') {
    return { connected: false, schemaVersion: null, uptimeSec: null, error: 'Fetch unavailable' };
  }
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${getApiBaseUrl()}/health`, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!res.ok) {
      return {
        connected: false,
        schemaVersion: null,
        uptimeSec: null,
        error: `HTTP ${res.status}`,
      };
    }
    const contentType = res.headers.get('content-type') ?? '';
    if (!contentType.includes('application/json')) {
      return {
        connected: false,
        schemaVersion: null,
        uptimeSec: null,
        error: 'Non-JSON health response (backend proxy inactive)',
      };
    }
    const data = (await res.json()) as {
      db_ready?: boolean;
      schema_version?: number;
      uptime_sec?: number;
    };
    return {
      connected: Boolean(data.db_ready),
      schemaVersion: typeof data.schema_version === 'number' ? data.schema_version : null,
      uptimeSec: typeof data.uptime_sec === 'number' ? data.uptime_sec : null,
      error: data.db_ready ? null : 'Database not ready',
    };
  } catch (err) {
    return {
      connected: false,
      schemaVersion: null,
      uptimeSec: null,
      error: err instanceof Error ? err.message : 'Backend unreachable',
    };
  } finally {
    window.clearTimeout(timer);
  }
}

export async function fetchBackendSyncStatus(
  timeoutMs = 3000,
): Promise<BackendStatusSummary | null> {
  if (typeof fetch === 'undefined') return null;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${getApiBaseUrl()}/api/sync/status`, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const contentType = res.headers.get('content-type') ?? '';
    if (!contentType.includes('application/json')) return null;

    const data = (await res.json()) as {
      total_operations: number;
      processed_count: number;
      rejected_count: number;
      failed_count: number;
      synced_tasks: string[];
      last_sync_at: number | null;
    };
    return {
      totalOperations: data.total_operations,
      processedCount: data.processed_count,
      rejectedCount: data.rejected_count,
      failedCount: data.failed_count,
      syncedTasks: data.synced_tasks ?? [],
      lastSyncAt: data.last_sync_at ?? null,
    };
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

export async function dispatchSyncOperation(
  op: PendingOperationRecord,
  task?: WorkTask,
  report?: FieldInspectionReport,
  timeoutMs = 4500,
): Promise<ServerAckResult> {
  if (typeof fetch === 'undefined') {
    return {
      acknowledged: false,
      transient: true,
      error: 'Fetch unavailable; operation preserved locally.',
    };
  }

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  const requestBody = {
    operation_id: op.operationId,
    idempotency_key: op.idempotencyKey,
    operation_type: op.kind,
    task_id: op.taskId,
    report_id: op.reportId ?? null,
    dependencies: task?.dependencies ?? [],
    payload: {
      summary: op.payloadSummary,
      dataSizeKb: task?.dataSizeKb ?? Math.round(op.payloadBytes / 1024),
      ...(report
        ? {
            title: report.title,
            siteCode: report.siteCode,
            severity: report.severity,
            notes: report.notes,
            checklistCompleted: report.checklist.filter((c) => c.checked).length,
            checklistTotal: report.checklist.length,
            attachmentCount: report.attachments.length,
          }
        : {}),
    },
    idempotent: op.idempotent,
    reversible: op.reversible,
    created_at: op.createdAt,
  };

  try {
    const res = await fetch(`${getApiBaseUrl()}/api/sync/operations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(requestBody),
      signal: controller.signal,
    });

    const contentType = res.headers.get('content-type') ?? '';
    if (!contentType.includes('application/json')) {
      return {
        acknowledged: false,
        transient: true,
        error: `Unexpected non-JSON response (HTTP ${res.status}); backend unavailable.`,
      };
    }

    const body = (await res.json()) as {
      status?: 'accepted' | 'processed' | 'rejected' | 'failed';
      acknowledged?: boolean;
      duplicate_replayed?: boolean;
      server_ack_id?: string | null;
      rejection_reason?: string | null;
      detail?: string;
    };

    if (!res.ok) {
      return {
        acknowledged: false,
        rejected: res.status === 409 || res.status === 422 || res.status === 413,
        transient: res.status >= 500,
        error: body.detail ?? `Server returned HTTP ${res.status}`,
      };
    }

    if (body.acknowledged === true && body.server_ack_id) {
      return {
        acknowledged: true,
        serverAckId: body.server_ack_id,
        duplicateReplayed: Boolean(body.duplicate_replayed),
      };
    }

    return {
      acknowledged: false,
      rejected: body.status === 'rejected',
      transient: body.status === 'failed',
      error:
        body.rejection_reason ??
        'Operation was not acknowledged by server; preserved locally.',
    };
  } catch (err) {
    return {
      acknowledged: false,
      transient: true,
      error:
        err instanceof Error
          ? `Backend unreachable (${err.message}); operation preserved in IndexedDB.`
          : 'Backend unreachable; operation preserved in IndexedDB.',
    };
  } finally {
    window.clearTimeout(timer);
  }
}
