import { describe, expect, it } from 'vitest';
import { createInitialReports, createInitialTasks } from '@/engine/seedWorkspace';
import {
  STORES,
  SYNAPSE_DB_VERSION,
  classifyStorageError,
  getAttachmentBlob,
  loadWorkspaceState,
  openSynapseDatabase,
  persistWorkspaceState,
  requestToPromise,
  runInTransaction,
  saveAttachmentBlob,
} from '@/services/indexedDb';

function uniqueDbName(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

describe('indexedDb persistence, migrations, blobs, and error handling', () => {
  it('saves and retrieves reports, tasks, and skips corrupted records gracefully', async () => {
    const dbName = uniqueDbName('synapse_save_load');
    const reports = createInitialReports(1_000_000);
    const tasks = createInitialTasks(1_000_000);

    const writeRes = await persistWorkspaceState({ reports, tasks, pendingOps: [] }, dbName);
    expect(writeRes.ok).toBe(true);

    // Inject a corrupted record directly into REPORTS store
    await runInTransaction(
      [STORES.REPORTS],
      'readwrite',
      async (tx) => {
        await requestToPromise(
          tx.objectStore(STORES.REPORTS).put({ id: 'CORRUPT-1', title: 12345 }),
        );
      },
      dbName,
    );

    const loaded = await loadWorkspaceState(dbName);
    expect(loaded.ok).toBe(true);
    expect(loaded.data?.reports).toHaveLength(reports.length);
    expect(loaded.data?.tasks).toHaveLength(tasks.length);
    expect(loaded.data?.corruptedCount).toBe(1);
  });

  it('safely migrates a v1 database to v2 while preserving existing v1 data', async () => {
    const dbName = uniqueDbName('synapse_migrate');
    const v1Report = createInitialReports(1_000_000)[0];

    // Open at version 1 and write a report
    const dbV1 = await openSynapseDatabase(dbName, 1);
    expect(dbV1.objectStoreNames.contains(STORES.REPORTS)).toBe(true);
    expect(dbV1.objectStoreNames.contains(STORES.ATTACHMENTS)).toBe(false);

    await new Promise<void>((resolve, reject) => {
      const tx = dbV1.transaction([STORES.REPORTS], 'readwrite');
      tx.objectStore(STORES.REPORTS).put(v1Report);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    dbV1.close();

    // Reopen at current version (v2)
    const dbV2 = await openSynapseDatabase(dbName, SYNAPSE_DB_VERSION);
    expect(dbV2.objectStoreNames.contains(STORES.ATTACHMENTS)).toBe(true);
    expect(dbV2.objectStoreNames.contains(STORES.PENDING_OPS)).toBe(true);
    dbV2.close();

    const loaded = await loadWorkspaceState(dbName);
    expect(loaded.ok).toBe(true);
    expect(loaded.data?.reports[0].id).toBe(v1Report.id);
    expect(loaded.data?.reports[0].title).toBe(v1Report.title);
  });

  it('persists and retrieves attachment binary blobs with metadata intact', async () => {
    const dbName = uniqueDbName('synapse_blobs');
    const bytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 42, 99]);
    const blob = new Blob([bytes], { type: 'image/png' });

    const saved = await saveAttachmentBlob(
      {
        id: 'att-png-1',
        reportId: 'RPT-401',
        taskId: 'TSK-103',
        name: 'substation_bushing.png',
        mimeType: 'image/png',
        sizeBytes: blob.size,
        sizeKb: 1,
        blob,
        checksum: 'test-png',
        capturedAt: 1_000_000,
      },
      dbName,
    );
    expect(saved.ok).toBe(true);

    const fetched = await getAttachmentBlob('att-png-1', dbName);
    expect(fetched.ok).toBe(true);
    expect(fetched.data?.name).toBe('substation_bushing.png');
    expect(fetched.data?.mimeType).toBe('image/png');
    expect(fetched.data?.taskId).toBe('TSK-103');
    expect(fetched.data?.blob.size).toBe(bytes.length);
  });

  it('classifies and handles QuotaExceededError without crashing', async () => {
    const dbName = uniqueDbName('synapse_quota');
    const quotaErr = new DOMException('Quota exceeded', 'QuotaExceededError');
    const classified = classifyStorageError(quotaErr);
    expect(classified.errorType).toBe('quota_exceeded');

    const res = await runInTransaction(
      [STORES.METADATA],
      'readwrite',
      () => {
        throw new DOMException('Simulated storage limit reached', 'QuotaExceededError');
      },
      dbName,
    );
    expect(res.ok).toBe(false);
    expect(res.errorType).toBe('quota_exceeded');
    expect(res.errorMessage).toContain('quota');
  });
});
