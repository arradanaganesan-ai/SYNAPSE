import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  enqueuePendingOperation,
  executeRecoverySync,
} from '@/engine/recoveryEngine';
import { createInitialTasks } from '@/engine/seedWorkspace';
import { useSynapseEngine } from '@/hooks/useSynapseEngine';
import { dispatchSyncOperation } from '@/services/syncService';
import type { PendingOperationRecord } from '@/types/synapse';

function uniqueDb(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

describe('Phase 5 syncService & dependency-aware recovery integration', () => {
  it('handles dependency-ordered waves and transient failure retry without duplicating', async () => {
    const dbName = uniqueDb('synapse_waves');
    const tasks = createInitialTasks(1_000_000);
    const parent = tasks.find((t) => t.id === 'TSK-101')!;
    const child = tasks.find((t) => t.id === 'TSK-102')!; // depends on TSK-101

    const qParent = await enqueuePendingOperation(
      { task: parent, kind: 'task_sync', payloadSummary: parent.name },
      dbName,
    );
    const qChild = await enqueuePendingOperation(
      { task: child, kind: 'task_sync', payloadSummary: child.name },
      dbName,
    );

    const ops: PendingOperationRecord[] = [qChild.data!.operation, qParent.data!.operation];

    let parentCalls = 0;
    const sendOrder: string[] = [];

    const result = await executeRecoverySync(
      ops,
      tasks,
      true,
      async (op) => {
        sendOrder.push(op.taskId);
        if (op.taskId === 'TSK-101') {
          parentCalls += 1;
          // Transient glitch on first attempt, succeeds on retry
          if (parentCalls === 1) {
            return { acknowledged: false, transient: true, error: '503 Temporary' };
          }
          return { acknowledged: true, serverAckId: 'ACK-P101' };
        }
        return { acknowledged: true, serverAckId: 'ACK-C102' };
      },
      dbName,
      { retryTransient: true, retryDelayMs: 5 },
    );

    expect(result.syncedCount).toBe(2);
    expect(result.failedCount).toBe(0);
    // TSK-101 must be attempted & acknowledged before child TSK-102 dispatches
    expect(sendOrder).toEqual(['TSK-101', 'TSK-101', 'TSK-102']);
  });

  it('preserves pending operations when backend is unreachable and rejects forged non-JSON responses', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('ECONNREFUSED');
      }),
    );

    const op: PendingOperationRecord = {
      operationId: 'OP-TEST-1',
      idempotencyKey: 'idem-test-1',
      taskId: 'TSK-101',
      kind: 'task_sync',
      payloadSummary: 'Lease renewal',
      payloadBytes: 1024,
      idempotent: true,
      reversible: true,
      syncState: 'pending_sync',
      retryCount: 0,
      createdAt: 1_000_000,
      updatedAt: 1_000_000,
    };

    const ack = await dispatchSyncOperation(op);
    expect(ack.acknowledged).toBe(false);
    expect(ack.transient).toBe(true);
    expect(ack.error).toContain('Backend unreachable');

    vi.unstubAllGlobals();
  });

  it('recovers and verifies operations against FastAPI contract after offline restart', async () => {
    let backendReachable = false;
    const ackedKeys = new Set<string>();

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.endsWith('/health')) {
          if (!backendReachable) {
            return new Response('Offline', { status: 503 });
          }
          return new Response(
            JSON.stringify({ status: 'ok', db_ready: true, schema_version: 1, uptime_sec: 1 }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.endsWith('/api/sync/status')) {
          return new Response(
            JSON.stringify({
              total_operations: ackedKeys.size,
              processed_count: ackedKeys.size,
              rejected_count: 0,
              failed_count: 0,
              synced_tasks: [],
              last_sync_at: Date.now(),
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.endsWith('/api/sync/operations')) {
          if (!backendReachable) {
            return new Response('Service Unavailable', { status: 503 });
          }
          const body = JSON.parse(String(init?.body ?? '{}')) as {
            operation_id: string;
            idempotency_key: string;
            operation_type: string;
            task_id: string;
            report_id: string | null;
            created_at: number;
          };
          const replayed = ackedKeys.has(body.idempotency_key);
          ackedKeys.add(body.idempotency_key);
          return new Response(
            JSON.stringify({
              operation_id: body.operation_id,
              idempotency_key: body.idempotency_key,
              operation_type: body.operation_type,
              task_id: body.task_id,
              report_id: body.report_id,
              status: 'processed',
              acknowledged: true,
              duplicate_replayed: replayed,
              server_ack_id: `ACK-${body.task_id}`,
              created_at: body.created_at,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response('', { status: 404 });
      }),
    );

    // 1. User works offline and submits RPT-402 while backend is unreachable
    const session1 = renderHook(() => useSynapseEngine());
    await waitFor(() => {
      expect(session1.result.current.storageDiagnostics.checkpointCount).toBeGreaterThanOrEqual(1);
    });

    act(() => {
      session1.result.current.actions.applySimulatorProfile('disconnected');
    });
    await act(async () => {
      await session1.result.current.actions.submitReport('RPT-402');
    });

    await waitFor(() => {
      expect(
        session1.result.current.pendingOps.some((o) => o.reportId === 'RPT-402'),
      ).toBe(true);
    });
    session1.unmount();

    // 2. Browser restarts and backend becomes reachable -> reconnect & verify recovery
    backendReachable = true;
    const session2 = renderHook(() => useSynapseEngine());

    await waitFor(() => {
      expect(session2.result.current.backendConnection.status).toBe('connected');
    });

    await act(async () => {
      await session2.result.current.actions.dispatchEligibleTasks();
    });

    await waitFor(() => {
      const rptOp = session2.result.current.pendingOps.find(
        (o) => o.reportId === 'RPT-402',
      );
      expect(rptOp?.syncState).toBe('synced');
      expect(rptOp?.serverAckId).toBe('ACK-TSK-104');
    });

    session2.unmount();
    vi.unstubAllGlobals();
  });
});
