import {
  STORES,
  SYNAPSE_DB_NAME,
  requestToPromise,
  runInTransaction,
  type StorageResult,
} from '@/services/indexedDb';
import type { PendingOperationRecord, WorkTask } from '@/types/synapse';

export interface RecoveryBatchPlan {
  eligibleOps: PendingOperationRecord[];
  skippedUnsafeOps: PendingOperationRecord[];
  blockedByDepsOps: PendingOperationRecord[];
}

/**
 * Queue a pending operation in IndexedDB using its idempotencyKey to prevent duplicate queueing.
 */
export async function enqueuePendingOperation(
  input: {
    task: WorkTask;
    kind: PendingOperationRecord['kind'];
    payloadSummary: string;
  },
  dbName = SYNAPSE_DB_NAME,
): Promise<StorageResult<{ operation: PendingOperationRecord; deduplicated: boolean }>> {
  const now = Date.now();
  return runInTransaction(
    [STORES.PENDING_OPS],
    'readwrite',
    async (tx) => {
      const store = tx.objectStore(STORES.PENDING_OPS);
      const idx = store.index('idempotencyKey');
      const existing = (await requestToPromise(
        idx.get(input.task.idempotencyKey),
      )) as PendingOperationRecord | undefined;

      if (existing) {
        return { operation: existing, deduplicated: true };
      }

      const operation: PendingOperationRecord = {
        operationId: `OP-${now}-${Math.random().toString(36).slice(2, 7)}`,
        idempotencyKey: input.task.idempotencyKey,
        taskId: input.task.id,
        reportId: input.task.reportId,
        kind: input.kind,
        payloadSummary: input.payloadSummary,
        payloadBytes: input.task.dataSizeKb * 1024,
        idempotent: input.task.idempotent,
        reversible: input.task.reversible,
        syncState: 'pending_sync',
        retryCount: 0,
        createdAt: now,
        updatedAt: now,
      };

      await requestToPromise(store.put(operation));
      return { operation, deduplicated: false };
    },
    dbName,
  );
}

/**
 * Partition pending operations for safe recovery after reconnection.
 * - Never auto-retries non-idempotent operations unless explicitly forced manually.
 * - Respects upstream task dependency completion before replaying child ops.
 */
export function planRecoveryDispatch(
  pendingOps: PendingOperationRecord[],
  tasks: WorkTask[],
  isOnline: boolean,
  options?: { includeManualOperationId?: string },
): RecoveryBatchPlan {
  if (!isOnline) {
    return {
      eligibleOps: [],
      skippedUnsafeOps: [],
      blockedByDepsOps: [],
    };
  }

  const syncedTaskIds = new Set(
    tasks.filter((t) => t.status === 'synced').map((t) => t.id),
  );
  const taskMap = new Map(tasks.map((t) => [t.id, t]));

  const eligibleOps: PendingOperationRecord[] = [];
  const skippedUnsafeOps: PendingOperationRecord[] = [];
  const blockedByDepsOps: PendingOperationRecord[] = [];

  for (const op of pendingOps) {
    if (op.syncState === 'synced') continue;

    const isManualOverride = options?.includeManualOperationId === op.operationId;
    if (!op.idempotent && !isManualOverride) {
      skippedUnsafeOps.push(op);
      continue;
    }

    const linkedTask = taskMap.get(op.taskId);
    const hasUnmetDeps = linkedTask
      ? linkedTask.dependencies.some((depId) => !syncedTaskIds.has(depId))
      : false;

    if (hasUnmetDeps) {
      blockedByDepsOps.push(op);
      continue;
    }

    eligibleOps.push(op);
  }

  return { eligibleOps, skippedUnsafeOps, blockedByDepsOps };
}

export interface ServerAckResult {
  acknowledged: boolean;
  serverAckId?: string;
  duplicateReplayed?: boolean;
  rejected?: boolean;
  transient?: boolean;
  error?: string;
}

/**
 * Attempt to synchronize eligible operations in dependency-aware waves.
 * - Retries transient failures once for safe idempotent operations when retryTransient is enabled.
 * - Unlocks downstream dependent operations in subsequent waves once parent tasks are acknowledged.
 * - Guarantees no operation is ever marked 'synced' unless a genuine server acknowledgement is returned.
 */
export async function executeRecoverySync(
  pendingOps: PendingOperationRecord[],
  tasks: WorkTask[],
  isOnline: boolean,
  sendToServer: (op: PendingOperationRecord) => Promise<ServerAckResult>,
  dbName = SYNAPSE_DB_NAME,
  options?: {
    retryTransient?: boolean;
    retryDelayMs?: number;
    includeManualOperationId?: string;
  },
): Promise<{
  updatedOps: PendingOperationRecord[];
  syncedCount: number;
  failedCount: number;
  skippedUnsafeCount: number;
  blockedCount: number;
}> {
  const retryTransient = options?.retryTransient ?? false;
  const retryDelayMs = options?.retryDelayMs ?? 120;
  const now = Date.now();
  const updates = new Map<string, PendingOperationRecord>();

  let workingOps = [...pendingOps];
  let workingTasks = [...tasks];
  let syncedCount = 0;
  let failedCount = 0;
  const attemptedInRun = new Set<string>();

  // Multi-wave dependency-aware dispatch loop
  for (let wave = 0; wave < Math.max(1, pendingOps.length); wave += 1) {
    const plan = planRecoveryDispatch(workingOps, workingTasks, isOnline, {
      includeManualOperationId: options?.includeManualOperationId,
    });
    const waveOps = plan.eligibleOps.filter((op) => !attemptedInRun.has(op.operationId));

    if (waveOps.length === 0) {
      break;
    }

    let waveSynced = 0;

    for (const op of waveOps) {
      attemptedInRun.add(op.operationId);
      let attempts = 0;
      let finalAck: ServerAckResult = {
        acknowledged: false,
        error: 'Not attempted',
      };

      const maxAttempts = retryTransient && op.idempotent ? 2 : 1;
      while (attempts < maxAttempts) {
        attempts += 1;
        try {
          finalAck = await sendToServer(op);
          if (finalAck.acknowledged || !finalAck.transient || attempts >= maxAttempts) {
            break;
          }
          if (retryDelayMs > 0) {
            await new Promise((r) => setTimeout(r, retryDelayMs));
          }
        } catch (err) {
          finalAck = {
            acknowledged: false,
            transient: true,
            error:
              err instanceof Error
                ? err.message
                : 'Upstream sync failed; operation preserved locally.',
          };
          if (attempts >= maxAttempts) break;
        }
      }

      if (finalAck.acknowledged && finalAck.serverAckId) {
        syncedCount += 1;
        waveSynced += 1;
        const syncedOp: PendingOperationRecord = {
          ...op,
          syncState: 'synced',
          backendStatus: 'processed',
          duplicateReplayed: finalAck.duplicateReplayed ?? false,
          serverAckId: finalAck.serverAckId,
          retryCount: op.retryCount + (attempts - 1),
          lastAttemptAt: now,
          lastError: undefined,
          updatedAt: now,
        };
        updates.set(op.operationId, syncedOp);
        workingOps = workingOps.map((item) =>
          item.operationId === op.operationId ? syncedOp : item,
        );
        workingTasks = workingTasks.map((t) =>
          t.id === op.taskId ? { ...t, status: 'synced', syncState: 'synced' } : t,
        );
      } else {
        failedCount += 1;
        const failedOp: PendingOperationRecord = {
          ...op,
          syncState: 'failed',
          backendStatus: finalAck.rejected ? 'rejected' : 'failed',
          retryCount: op.retryCount + attempts,
          lastAttemptAt: now,
          lastError:
            finalAck.error ??
            'No server acknowledgement received; operation preserved locally for retry.',
          updatedAt: now,
        };
        updates.set(op.operationId, failedOp);
        workingOps = workingOps.map((item) =>
          item.operationId === op.operationId ? failedOp : item,
        );
      }
    }

    if (waveSynced === 0) break;
  }

  const finalPlan = planRecoveryDispatch(workingOps, workingTasks, isOnline, {
    includeManualOperationId: options?.includeManualOperationId,
  });

  if (updates.size > 0) {
    await runInTransaction(
      [STORES.PENDING_OPS],
      'readwrite',
      async (tx) => {
        const store = tx.objectStore(STORES.PENDING_OPS);
        for (const op of updates.values()) {
          store.put(op);
        }
      },
      dbName,
    );
  }

  return {
    updatedOps: workingOps,
    syncedCount,
    failedCount,
    skippedUnsafeCount: finalPlan.skippedUnsafeOps.length,
    blockedCount: finalPlan.blockedByDepsOps.length,
  };
}
