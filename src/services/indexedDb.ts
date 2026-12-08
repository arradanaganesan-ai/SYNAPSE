import type {
  AttachmentBlobRecord,
  CheckpointRecord,
  FieldInspectionReport,
  PendingOperationRecord,
  WorkTask,
} from '@/types/synapse';

export const SYNAPSE_DB_NAME = 'synapse_fieldkit_db';
export const SYNAPSE_DB_VERSION = 2;

export const STORES = {
  REPORTS: 'reports',
  TASKS: 'tasks',
  CHECKPOINTS: 'checkpoints',
  ATTACHMENTS: 'attachments',
  PENDING_OPS: 'pending_ops',
  METADATA: 'metadata',
} as const;

export type StorageErrorType =
  | 'quota_exceeded'
  | 'transaction_aborted'
  | 'corrupted_record'
  | 'unavailable'
  | 'unknown';

export interface StorageResult<T> {
  ok: boolean;
  data?: T;
  errorType?: StorageErrorType;
  errorMessage?: string;
}

export function classifyStorageError(err: unknown): {
  errorType: StorageErrorType;
  errorMessage: string;
} {
  if (err instanceof DOMException) {
    if (
      err.name === 'QuotaExceededError' ||
      err.name === 'NS_ERROR_DOM_QUOTA_REACHED'
    ) {
      return {
        errorType: 'quota_exceeded',
        errorMessage:
          'Browser storage quota exceeded. Remove old attachments or clear space to persist new data.',
      };
    }
    if (err.name === 'AbortError') {
      return {
        errorType: 'transaction_aborted',
        errorMessage: 'IndexedDB transaction aborted and rolled back safely.',
      };
    }
    return { errorType: 'unknown', errorMessage: `${err.name}: ${err.message}` };
  }
  if (err instanceof Error) {
    if (err.message.toLowerCase().includes('quota')) {
      return { errorType: 'quota_exceeded', errorMessage: err.message };
    }
    return { errorType: 'unknown', errorMessage: err.message };
  }
  return { errorType: 'unknown', errorMessage: 'Unknown IndexedDB storage error.' };
}

/**
 * Apply incremental, non-destructive IndexedDB schema migrations.
 * - v1: core stores (reports, tasks, checkpoints, metadata)
 * - v2: adds binary attachment blob store, pending_ops replay queue, and indexes
 */
export function applySchemaMigration(
  db: IDBDatabase,
  tx: IDBTransaction,
  oldVersion: number,
  targetVersion: number,
): void {
  if (oldVersion < 1 && targetVersion >= 1) {
    if (!db.objectStoreNames.contains(STORES.REPORTS)) {
      const reportStore = db.createObjectStore(STORES.REPORTS, { keyPath: 'id' });
      reportStore.createIndex('updatedAt', 'updatedAt', { unique: false });
    }
    if (!db.objectStoreNames.contains(STORES.TASKS)) {
      const taskStore = db.createObjectStore(STORES.TASKS, { keyPath: 'id' });
      taskStore.createIndex('reportId', 'reportId', { unique: false });
    }
    if (!db.objectStoreNames.contains(STORES.CHECKPOINTS)) {
      const cpStore = db.createObjectStore(STORES.CHECKPOINTS, {
        keyPath: 'checkpointId',
      });
      cpStore.createIndex('reportId', 'reportId', { unique: false });
      cpStore.createIndex('createdAt', 'createdAt', { unique: false });
    }
    if (!db.objectStoreNames.contains(STORES.METADATA)) {
      db.createObjectStore(STORES.METADATA, { keyPath: 'key' });
    }
  }

  if (oldVersion < 2 && targetVersion >= 2) {
    if (!db.objectStoreNames.contains(STORES.ATTACHMENTS)) {
      const attStore = db.createObjectStore(STORES.ATTACHMENTS, { keyPath: 'id' });
      attStore.createIndex('reportId', 'reportId', { unique: false });
      attStore.createIndex('taskId', 'taskId', { unique: false });
    }
    if (!db.objectStoreNames.contains(STORES.PENDING_OPS)) {
      const opStore = db.createObjectStore(STORES.PENDING_OPS, {
        keyPath: 'operationId',
      });
      opStore.createIndex('idempotencyKey', 'idempotencyKey', { unique: true });
      opStore.createIndex('taskId', 'taskId', { unique: false });
      opStore.createIndex('syncState', 'syncState', { unique: false });
    }
    if (db.objectStoreNames.contains(STORES.REPORTS)) {
      const reportStore = tx.objectStore(STORES.REPORTS);
      if (!reportStore.indexNames.contains('status')) {
        reportStore.createIndex('status', 'status', { unique: false });
      }
    }
  }
}

export function openSynapseDatabase(
  dbName = SYNAPSE_DB_NAME,
  version = SYNAPSE_DB_VERSION,
): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this environment.'));
      return;
    }

    const request = indexedDB.open(dbName, version);
    request.onupgradeneeded = (event) => {
      const db = request.result;
      const tx = request.transaction;
      if (!tx) return;
      applySchemaMigration(db, tx, event.oldVersion, version);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error('Failed to open IndexedDB database.'));
    request.onblocked = () =>
      reject(new Error('IndexedDB upgrade blocked by another open tab.'));
  });
}

export function requestToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed.'));
  });
}

export async function runInTransaction<T>(
  storeNames: string[],
  mode: IDBTransactionMode,
  executor: (tx: IDBTransaction) => Promise<T> | T,
  dbName = SYNAPSE_DB_NAME,
  version = SYNAPSE_DB_VERSION,
): Promise<StorageResult<T>> {
  let db: IDBDatabase | null = null;
  try {
    db = await openSynapseDatabase(dbName, version);
    const tx = db.transaction(storeNames, mode);

    const completion = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () =>
        reject(tx.error ?? new Error('IndexedDB transaction failed.'));
      tx.onabort = () =>
        reject(tx.error ?? new DOMException('Transaction aborted', 'AbortError'));
    });
    // Prevent unhandled rejection if executor throws before `await completion`
    completion.catch(() => undefined);

    const result = await executor(tx);
    await completion;
    return { ok: true, data: result };
  } catch (err) {
    const classified = classifyStorageError(err);
    return {
      ok: false,
      errorType: classified.errorType,
      errorMessage: classified.errorMessage,
    };
  } finally {
    db?.close();
  }
}

export function isValidReportRecord(val: unknown): val is FieldInspectionReport {
  if (!val || typeof val !== 'object') return false;
  const r = val as Partial<FieldInspectionReport>;
  return (
    typeof r.id === 'string' &&
    typeof r.title === 'string' &&
    Array.isArray(r.checklist) &&
    Array.isArray(r.attachments)
  );
}

export function isValidTaskRecord(val: unknown): val is WorkTask {
  if (!val || typeof val !== 'object') return false;
  const t = val as Partial<WorkTask>;
  return (
    typeof t.id === 'string' &&
    typeof t.name === 'string' &&
    typeof t.idempotencyKey === 'string' &&
    Array.isArray(t.dependencies)
  );
}

export function isValidCheckpointRecord(val: unknown): val is CheckpointRecord {
  if (!val || typeof val !== 'object') return false;
  const cp = val as Partial<CheckpointRecord>;
  return (
    typeof cp.checkpointId === 'string' &&
    typeof cp.reportId === 'string' &&
    cp.status === 'committed' &&
    typeof cp.integrityDigest === 'string' &&
    isValidReportRecord(cp.reportSnapshot) &&
    Array.isArray(cp.taskSnapshots)
  );
}

/**
 * Persist current workspace entities transactionally across IndexedDB stores.
 */
export async function persistWorkspaceState(
  payload: {
    reports: FieldInspectionReport[];
    tasks: WorkTask[];
    pendingOps?: PendingOperationRecord[];
    metadata?: Record<string, unknown>;
  },
  dbName = SYNAPSE_DB_NAME,
): Promise<StorageResult<void>> {
  const storeList: string[] = [STORES.REPORTS, STORES.TASKS, STORES.METADATA];
  if (payload.pendingOps) storeList.push(STORES.PENDING_OPS);

  return runInTransaction(
    storeList,
    'readwrite',
    async (tx) => {
      const reportStore = tx.objectStore(STORES.REPORTS);
      const taskStore = tx.objectStore(STORES.TASKS);
      const metaStore = tx.objectStore(STORES.METADATA);

      await requestToPromise(reportStore.clear());
      for (const r of payload.reports) {
        reportStore.put(r);
      }

      await requestToPromise(taskStore.clear());
      for (const t of payload.tasks) {
        taskStore.put(t);
      }

      if (payload.pendingOps) {
        const opStore = tx.objectStore(STORES.PENDING_OPS);
        await requestToPromise(opStore.clear());
        for (const op of payload.pendingOps) {
          opStore.put(op);
        }
      }

      metaStore.put({
        key: 'workspace_meta',
        schemaVersion: SYNAPSE_DB_VERSION,
        updatedAt: Date.now(),
        ...(payload.metadata ?? {}),
      });
    },
    dbName,
  );
}

export async function loadWorkspaceState(
  dbName = SYNAPSE_DB_NAME,
): Promise<
  StorageResult<{
    reports: FieldInspectionReport[];
    tasks: WorkTask[];
    checkpoints: CheckpointRecord[];
    pendingOps: PendingOperationRecord[];
    attachments: AttachmentBlobRecord[];
    corruptedCount: number;
    meta: Record<string, unknown> | null;
  }>
> {
  return runInTransaction(
    [
      STORES.REPORTS,
      STORES.TASKS,
      STORES.CHECKPOINTS,
      STORES.PENDING_OPS,
      STORES.ATTACHMENTS,
      STORES.METADATA,
    ],
    'readonly',
    async (tx) => {
      const [rawReports, rawTasks, rawCps, rawOps, rawAtts, metaRec] =
        await Promise.all([
          requestToPromise(tx.objectStore(STORES.REPORTS).getAll()),
          requestToPromise(tx.objectStore(STORES.TASKS).getAll()),
          requestToPromise(tx.objectStore(STORES.CHECKPOINTS).getAll()),
          requestToPromise(tx.objectStore(STORES.PENDING_OPS).getAll()),
          requestToPromise(tx.objectStore(STORES.ATTACHMENTS).getAll()),
          requestToPromise(tx.objectStore(STORES.METADATA).get('workspace_meta')),
        ]);

      let corruptedCount = 0;
      const reports = rawReports.filter((r) => {
        const ok = isValidReportRecord(r);
        if (!ok) corruptedCount += 1;
        return ok;
      });
      const tasks = rawTasks.filter((t) => {
        const ok = isValidTaskRecord(t);
        if (!ok) corruptedCount += 1;
        return ok;
      });
      const checkpoints = rawCps
        .filter((c) => {
          const ok = isValidCheckpointRecord(c);
          if (!ok) corruptedCount += 1;
          return ok;
        })
        .sort((a, b) => b.createdAt - a.createdAt);

      const pendingOps = rawOps.filter(
        (o): o is PendingOperationRecord =>
          Boolean(o && typeof o.operationId === 'string' && typeof o.idempotencyKey === 'string'),
      );
      const attachments = rawAtts
        .map((a) => hydrateAttachmentRecord(a))
        .filter((a): a is AttachmentBlobRecord => Boolean(a));

      return {
        reports,
        tasks,
        checkpoints,
        pendingOps,
        attachments,
        corruptedCount,
        meta: (metaRec as Record<string, unknown> | undefined) ?? null,
      };
    },
    dbName,
  );
}

interface StoredAttachmentRecord {
  id: string;
  reportId: string;
  taskId?: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  sizeKb: number;
  bytes: Uint8Array;
  checksum: string;
  capturedAt: number;
}

function hydrateAttachmentRecord(raw: unknown): AttachmentBlobRecord | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Partial<StoredAttachmentRecord & AttachmentBlobRecord>;
  if (typeof r.id !== 'string' || typeof r.name !== 'string') return undefined;

  const mime = typeof r.mimeType === 'string' ? r.mimeType : 'application/octet-stream';
  let blob: Blob;
  if (r.bytes instanceof Uint8Array || ArrayBuffer.isView(r.bytes)) {
    const copy = new Uint8Array(r.bytes.byteLength);
    copy.set(new Uint8Array(r.bytes.buffer, r.bytes.byteOffset, r.bytes.byteLength));
    blob = new Blob([copy], { type: mime });
  } else if (r.blob && typeof (r.blob as Blob).size === 'number') {
    blob = r.blob as Blob;
  } else {
    blob = new Blob([], { type: mime });
  }

  return {
    id: r.id,
    reportId: typeof r.reportId === 'string' ? r.reportId : '',
    taskId: r.taskId,
    name: r.name,
    mimeType: mime,
    sizeBytes: typeof r.sizeBytes === 'number' ? r.sizeBytes : blob.size,
    sizeKb: typeof r.sizeKb === 'number' ? r.sizeKb : Math.max(1, Math.round(blob.size / 1024)),
    blob,
    checksum: typeof r.checksum === 'string' ? r.checksum : '',
    capturedAt: typeof r.capturedAt === 'number' ? r.capturedAt : Date.now(),
  };
}

async function blobToUint8Array(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') {
    const buffer = await blob.arrayBuffer();
    return new Uint8Array(buffer);
  }
  if (typeof FileReader !== 'undefined') {
    const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () =>
        reject(reader.error ?? new Error('Failed to read attachment blob.'));
      reader.readAsArrayBuffer(blob);
    });
    return new Uint8Array(buffer);
  }
  const buffer = await new Response(blob).arrayBuffer();
  return new Uint8Array(buffer);
}

export async function saveAttachmentBlob(
  record: AttachmentBlobRecord,
  dbName = SYNAPSE_DB_NAME,
): Promise<StorageResult<AttachmentBlobRecord>> {
  // Convert Blob -> Uint8Array BEFORE opening IDB transaction so async reads don't auto-commit tx
  let bytes: Uint8Array;
  try {
    bytes = await blobToUint8Array(record.blob);
  } catch (err) {
    const classified = classifyStorageError(err);
    return {
      ok: false,
      errorType: classified.errorType,
      errorMessage: classified.errorMessage,
    };
  }

  const stored: StoredAttachmentRecord = {
    id: record.id,
    reportId: record.reportId,
    taskId: record.taskId,
    name: record.name,
    mimeType: record.mimeType,
    sizeBytes: bytes.byteLength,
    sizeKb: record.sizeKb,
    bytes,
    checksum: record.checksum,
    capturedAt: record.capturedAt,
  };

  return runInTransaction(
    [STORES.ATTACHMENTS],
    'readwrite',
    async (tx) => {
      await requestToPromise(tx.objectStore(STORES.ATTACHMENTS).put(stored));
      return record;
    },
    dbName,
  );
}

export async function getAttachmentBlob(
  attachmentId: string,
  dbName = SYNAPSE_DB_NAME,
): Promise<StorageResult<AttachmentBlobRecord | undefined>> {
  return runInTransaction(
    [STORES.ATTACHMENTS],
    'readonly',
    async (tx) => {
      const rec = await requestToPromise(
        tx.objectStore(STORES.ATTACHMENTS).get(attachmentId),
      );
      return hydrateAttachmentRecord(rec);
    },
    dbName,
  );
}

export async function saveMetadataEntry(
  key: string,
  value: unknown,
  dbName = SYNAPSE_DB_NAME,
): Promise<StorageResult<void>> {
  return runInTransaction(
    [STORES.METADATA],
    'readwrite',
    async (tx) => {
      await requestToPromise(
        tx.objectStore(STORES.METADATA).put({ key, value, updatedAt: Date.now() }),
      );
    },
    dbName,
  );
}

export async function loadMetadataEntry<T>(
  key: string,
  dbName = SYNAPSE_DB_NAME,
): Promise<StorageResult<T | null>> {
  return runInTransaction(
    [STORES.METADATA],
    'readonly',
    async (tx) => {
      const rec = (await requestToPromise(
        tx.objectStore(STORES.METADATA).get(key),
      )) as { key: string; value: T } | undefined;
      return rec ? rec.value : null;
    },
    dbName,
  );
}

export async function clearSynapseDatabase(
  dbName = SYNAPSE_DB_NAME,
): Promise<StorageResult<void>> {
  return runInTransaction(
    [
      STORES.REPORTS,
      STORES.TASKS,
      STORES.CHECKPOINTS,
      STORES.ATTACHMENTS,
      STORES.PENDING_OPS,
      STORES.METADATA,
    ],
    'readwrite',
    async (tx) => {
      for (const store of Object.values(STORES)) {
        await requestToPromise(tx.objectStore(store).clear());
      }
    },
    dbName,
  );
}

export async function estimateStorageUsage(): Promise<{
  supported: boolean;
  usageBytes: number | null;
  quotaBytes: number | null;
}> {
  if (typeof navigator === 'undefined' || !navigator.storage?.estimate) {
    return { supported: false, usageBytes: null, quotaBytes: null };
  }
  try {
    const est = await navigator.storage.estimate();
    return {
      supported: true,
      usageBytes: typeof est.usage === 'number' ? est.usage : null,
      quotaBytes: typeof est.quota === 'number' ? est.quota : null,
    };
  } catch {
    return { supported: false, usageBytes: null, quotaBytes: null };
  }
}
