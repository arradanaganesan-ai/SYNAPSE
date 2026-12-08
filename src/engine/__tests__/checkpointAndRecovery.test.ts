import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  createAtomicCheckpoint,
  getReportCheckpoints,
  restoreFromCheckpoint,
} from '@/engine/checkpointEngine';
import {
  enqueuePendingOperation,
  executeRecoverySync,
  planRecoveryDispatch,
} from '@/engine/recoveryEngine';
import { createInitialReports, createInitialTasks } from '@/engine/seedWorkspace';
import { useSynapseEngine } from '@/hooks/useSynapseEngine';
import {
  loadWorkspaceState,
  persistWorkspaceState,
} from '@/services/indexedDb';
import type { PendingOperationRecord } from '@/types/synapse';

function uniqueDb(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

describe('checkpointEngine & recoveryEngine', () => {
  it('commits atomic checkpoints and rolls back completely if transaction aborts', async () => {
    const dbName = uniqueDb('synapse_cp_atomic');
    const reports = createInitialReports(1_000_000);
    const tasks = createInitialTasks(1_000_000);
    await persistWorkspaceState({ reports, tasks, pendingOps: [] }, dbName);

    // Aborted checkpoint must NOT persist partial state
    const aborted = await createAtomicCheckpoint(
      {
        report: { ...reports[0], title: 'SHOULD_ROLL_BACK' },
        allTasks: tasks,
        reason: 'Aborted test checkpoint',
        simulateAbort: true,
      },
      dbName,
    );
    expect(aborted.ok).toBe(false);

    const afterAbort = await loadWorkspaceState(dbName);
    expect(afterAbort.data?.checkpoints).toHaveLength(0);
    expect(afterAbort.data?.reports[0].title).toBe(reports[0].title);

    // Valid atomic checkpoint commits cleanly
    const committed = await createAtomicCheckpoint(
      {
        report: reports[0],
        allTasks: tasks,
        reason: 'Verified atomic snapshot',
      },
      dbName,
    );
    expect(committed.ok).toBe(true);
    expect(committed.data?.status).toBe('committed');

    const list = await getReportCheckpoints(reports[0].id, dbName);
    expect(list.data).toHaveLength(1);
    expect(list.data?.[0].checkpointId).toBe(committed.data?.checkpointId);
  });

  it('restores report notes, checklist, and task states from an earlier checkpoint', async () => {
    const dbName = uniqueDb('synapse_cp_restore');
    const reports = createInitialReports(1_000_000);
    const tasks = createInitialTasks(1_000_000);
    await persistWorkspaceState({ reports, tasks, pendingOps: [] }, dbName);

    const cp1 = await createAtomicCheckpoint(
      {
        report: reports[0],
        allTasks: tasks,
        reason: 'Baseline before destructive edit',
      },
      dbName,
    );
    expect(cp1.ok).toBe(true);

    // Overwrite report with later edits
    const editedReports = reports.map((r, idx) =>
      idx === 0 ? { ...r, notes: 'ACCIDENTAL OVERWRITE', severity: 'routine' as const } : r,
    );
    await persistWorkspaceState({ reports: editedReports, tasks }, dbName);

    const restored = await restoreFromCheckpoint(cp1.data!.checkpointId, dbName);
    expect(restored.ok).toBe(true);
    expect(restored.data?.restoredReport.notes).toBe(reports[0].notes);
    expect(restored.data?.restoredReport.severity).toBe('urgent');

    const reloaded = await loadWorkspaceState(dbName);
    expect(reloaded.data?.reports[0].notes).toBe(reports[0].notes);
  });

  it('deduplicates pending ops, skips non-idempotent auto-retries, and prevents false synced states', async () => {
    const dbName = uniqueDb('synapse_recovery');
    const tasks = createInitialTasks(1_000_000);
    const safeTask = { ...tasks[0], idempotent: true };
    const unsafeTask = {
      ...tasks[3],
      id: 'TSK-UNSAFE',
      idempotent: false,
      idempotencyKey: 'idem-unsafe-1',
    };

    const q1 = await enqueuePendingOperation(
      { task: safeTask, kind: 'task_sync', payloadSummary: 'Auth lease' },
      dbName,
    );
    const qDup = await enqueuePendingOperation(
      { task: safeTask, kind: 'task_sync', payloadSummary: 'Auth lease' },
      dbName,
    );
    const qUnsafe = await enqueuePendingOperation(
      { task: unsafeTask, kind: 'task_sync', payloadSummary: 'Unsafe non-idempotent op' },
      dbName,
    );

    expect(q1.data?.deduplicated).toBe(false);
    expect(qDup.data?.deduplicated).toBe(true);

    const ops: PendingOperationRecord[] = [q1.data!.operation, qUnsafe.data!.operation];

    // Offline dispatch must queue nothing
    const offlinePlan = planRecoveryDispatch(ops, [safeTask, unsafeTask], false);
    expect(offlinePlan.eligibleOps).toHaveLength(0);

    // Online dispatch must skip non-idempotent operation
    const onlinePlan = planRecoveryDispatch(ops, [safeTask, unsafeTask], true);
    expect(onlinePlan.eligibleOps.map((o) => o.taskId)).toEqual([safeTask.id]);
    expect(onlinePlan.skippedUnsafeOps.map((o) => o.taskId)).toEqual([unsafeTask.id]);

    // When server returns no acknowledgement, operation MUST NOT be marked synced
    const noAckSync = await executeRecoverySync(
      ops,
      [safeTask, unsafeTask],
      true,
      async () => ({ acknowledged: false, error: 'Backend offline' }),
      dbName,
    );
    expect(noAckSync.syncedCount).toBe(0);
    expect(noAckSync.failedCount).toBe(1);
    expect(noAckSync.updatedOps[0].syncState).toBe('failed');

    // Only genuine server acknowledgement transitions syncState -> 'synced'
    const ackSync = await executeRecoverySync(
      noAckSync.updatedOps,
      [safeTask, unsafeTask],
      true,
      async () => ({ acknowledged: true, serverAckId: 'srv-ack-99' }),
      dbName,
    );
    expect(ackSync.syncedCount).toBe(1);
    expect(ackSync.updatedOps[0].syncState).toBe('synced');
    expect(ackSync.updatedOps[0].serverAckId).toBe('srv-ack-99');
  });
});

describe('useSynapseEngine offline editing, refresh recovery & honest sync state', () => {
  it('persists offline edits & attachments across simulated reload while offline without false synced state', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('', { status: 404 })),
    );

    const { result, unmount } = renderHook(() => useSynapseEngine());

    await waitFor(() => {
      expect(result.current.storageDiagnostics.checkpointCount).toBeGreaterThanOrEqual(1);
    });

    // Switch to offline via simulator
    act(() => {
      result.current.actions.applySimulatorProfile('disconnected');
    });

    // Edit notes & attach a blob while offline
    act(() => {
      result.current.actions.updateReport('RPT-401', {
        notes: 'Offline critical edit preserved across reload',
      });
    });

    await act(async () => {
      await result.current.actions.addAttachment('RPT-401', {
        name: 'offline_evidence.jpg',
        sizeKb: 320,
        mimeType: 'image/jpeg',
      });
    });

    await act(async () => {
      await result.current.actions.submitReport('RPT-401');
    });

    // Verify submitReport while offline did NOT falsely mark synced
    const editedReport = result.current.reports.find((r) => r.id === 'RPT-401')!;
    expect(editedReport.status).toBe('pending_sync');
    expect(editedReport.attachments.some((a) => a.name === 'offline_evidence.jpg')).toBe(
      true,
    );

    // Wait for IndexedDB persistence effect to flush, then unmount (simulate page reload while offline)
    await waitFor(async () => {
      const idb = await loadWorkspaceState();
      const rpt = idb.data?.reports.find((r) => r.id === 'RPT-401');
      expect(rpt?.notes).toBe('Offline critical edit preserved across reload');
    });
    unmount();

    // Remount while navigator.onLine is false
    const onlineGetter = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const reloadedHook = renderHook(() => useSynapseEngine());

    await waitFor(() => {
      const restored = reloadedHook.result.current.reports.find(
        (r) => r.id === 'RPT-401',
      );
      expect(restored?.notes).toBe('Offline critical edit preserved across reload');
      expect(
        restored?.attachments.some((a) => a.name === 'offline_evidence.jpg'),
      ).toBe(true);
      expect(restored?.status).toBe('pending_sync');
    });

    onlineGetter.mockRestore();
    reloadedHook.unmount();
    vi.unstubAllGlobals();
  });
});
