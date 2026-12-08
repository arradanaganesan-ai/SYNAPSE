import {
  STORES,
  SYNAPSE_DB_NAME,
  SYNAPSE_DB_VERSION,
  isValidCheckpointRecord,
  requestToPromise,
  runInTransaction,
  type StorageResult,
} from '@/services/indexedDb';
import type {
  CheckpointRecord,
  FieldInspectionReport,
  PendingOperationRecord,
  WorkTask,
} from '@/types/synapse';

/**
 * Compute a deterministic integrity digest for checkpoint verification.
 */
export function computeIntegrityDigest(
  report: FieldInspectionReport,
  tasks: WorkTask[],
  pendingOpIds: string[],
): string {
  const canonical = JSON.stringify({
    id: report.id,
    title: report.title,
    notes: report.notes,
    severity: report.severity,
    checklist: report.checklist.map((c) => [c.id, c.checked]),
    attachments: report.attachments.map((a) => [a.id, a.name, a.sizeKb]),
    tasks: tasks.map((t) => [t.id, t.status, t.dataSizeKb, t.idempotencyKey]),
    pendingOpIds,
  });

  let hash = 2166136261;
  for (let i = 0; i < canonical.length; i += 1) {
    hash ^= canonical.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `fnv1a-${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

export function verifyCheckpointIntegrity(cp: CheckpointRecord): boolean {
  if (cp.status !== 'committed') return false;
  const expected = computeIntegrityDigest(
    cp.reportSnapshot,
    cp.taskSnapshots,
    cp.pendingOpIds,
  );
  return cp.integrityDigest === expected;
}

/**
 * Create an atomic checkpoint inside a single IndexedDB readwrite transaction.
 * Either the report, linked tasks, checkpoint record, and metadata all commit together,
 * or the entire transaction aborts with zero partial writes.
 */
export async function createAtomicCheckpoint(
  input: {
    report: FieldInspectionReport;
    allTasks: WorkTask[];
    pendingOps?: PendingOperationRecord[];
    reason: string;
    simulateAbort?: boolean;
  },
  dbName = SYNAPSE_DB_NAME,
): Promise<StorageResult<CheckpointRecord>> {
  const now = Date.now();
  const checkpointId = `CHK-${input.report.id}-${now}-${Math.random().toString(36).slice(2, 6)}`;

  const linkedTasks = input.allTasks
    .filter((t) => t.reportId === input.report.id)
    .map((t) => ({
      ...t,
      checkpointed: true,
      syncState: t.syncState ?? (t.status === 'synced' ? 'synced' : 'saved_locally'),
      updatedAt: now,
    }));

  const nextReportStatus: FieldInspectionReport['status'] =
    input.report.status === 'synced' || input.report.status === 'pending_sync'
      ? input.report.status
      : 'saved_locally';

  const updatedReport: FieldInspectionReport = {
    ...input.report,
    status: nextReportStatus,
    lastCheckpointId: checkpointId,
    updatedAt: now,
  };

  const linkedOpIds = (input.pendingOps ?? [])
    .filter((op) => op.reportId === input.report.id)
    .map((op) => op.operationId);

  const record: CheckpointRecord = {
    checkpointId,
    reportId: input.report.id,
    createdAt: now,
    schemaVersion: SYNAPSE_DB_VERSION,
    status: 'committed',
    integrityDigest: computeIntegrityDigest(updatedReport, linkedTasks, linkedOpIds),
    reason: input.reason,
    reportSnapshot: updatedReport,
    attachmentIds: updatedReport.attachments.map((a) => a.id),
    taskSnapshots: linkedTasks,
    pendingOpIds: linkedOpIds,
  };

  return runInTransaction(
    [STORES.REPORTS, STORES.TASKS, STORES.CHECKPOINTS, STORES.METADATA],
    'readwrite',
    async (tx) => {
      tx.objectStore(STORES.REPORTS).put(updatedReport);
      const taskStore = tx.objectStore(STORES.TASKS);
      for (const task of linkedTasks) {
        taskStore.put(task);
      }

      if (input.simulateAbort) {
        tx.abort();
        throw new DOMException('Simulated transactional checkpoint failure', 'AbortError');
      }

      tx.objectStore(STORES.CHECKPOINTS).put(record);
      tx.objectStore(STORES.METADATA).put({
        key: `latest_checkpoint_${input.report.id}`,
        value: checkpointId,
        updatedAt: now,
      });

      return record;
    },
    dbName,
  );
}

/**
 * Retrieve all valid, integrity-verified checkpoints for a report (newest first).
 */
export async function getReportCheckpoints(
  reportId: string,
  dbName = SYNAPSE_DB_NAME,
): Promise<StorageResult<CheckpointRecord[]>> {
  return runInTransaction(
    [STORES.CHECKPOINTS],
    'readonly',
    async (tx) => {
      const store = tx.objectStore(STORES.CHECKPOINTS);
      const index = store.index('reportId');
      const all = await requestToPromise(index.getAll(reportId));
      return all
        .filter(
          (cp): cp is CheckpointRecord =>
            isValidCheckpointRecord(cp) && verifyCheckpointIntegrity(cp),
        )
        .sort((a, b) => b.createdAt - a.createdAt);
    },
    dbName,
  );
}

/**
 * Restore (roll back) a report and its tasks atomically from a committed checkpoint.
 */
export async function restoreFromCheckpoint(
  checkpointId: string,
  dbName = SYNAPSE_DB_NAME,
): Promise<
  StorageResult<{
    checkpoint: CheckpointRecord;
    restoredReport: FieldInspectionReport;
    restoredTasks: WorkTask[];
  }>
> {
  return runInTransaction(
    [STORES.CHECKPOINTS, STORES.REPORTS, STORES.TASKS, STORES.METADATA],
    'readwrite',
    async (tx) => {
      const rawCp = await requestToPromise(
        tx.objectStore(STORES.CHECKPOINTS).get(checkpointId),
      );
      if (!isValidCheckpointRecord(rawCp) || !verifyCheckpointIntegrity(rawCp)) {
        throw new Error(`Checkpoint ${checkpointId} is missing, uncommitted, or corrupted.`);
      }

      const now = Date.now();
      const restoredReport: FieldInspectionReport = {
        ...rawCp.reportSnapshot,
        status:
          rawCp.reportSnapshot.status === 'synced' ? 'synced' : 'saved_locally',
        lastCheckpointId: rawCp.checkpointId,
        updatedAt: now,
      };

      const restoredTasks: WorkTask[] = rawCp.taskSnapshots.map((t) => ({
        ...t,
        checkpointed: true,
        updatedAt: now,
      }));

      tx.objectStore(STORES.REPORTS).put(restoredReport);
      const taskStore = tx.objectStore(STORES.TASKS);
      for (const task of restoredTasks) {
        taskStore.put(task);
      }

      tx.objectStore(STORES.METADATA).put({
        key: 'last_restored_checkpoint',
        value: { checkpointId, reportId: restoredReport.id, restoredAt: now },
        updatedAt: now,
      });

      return {
        checkpoint: rawCp,
        restoredReport,
        restoredTasks,
      };
    },
    dbName,
  );
}
