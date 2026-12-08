import {
  AlertCircle,
  CheckCircle2,
  Database,
  HardDrive,
  History,
  RefreshCw,
  RotateCcw,
  Server,
  ShieldCheck,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { formatSampleTime } from '@/engine/networkSimulator';
import type {
  BackendConnectionState,
  CheckpointRecord,
  PendingOperationRecord,
  StorageDiagnostics,
  WorkTask,
} from '@/types/synapse';

interface CheckpointRecoveryPanelProps {
  tasks: WorkTask[];
  checkpoints: CheckpointRecord[];
  pendingOps: PendingOperationRecord[];
  storageDiagnostics: StorageDiagnostics;
  backendConnection: BackendConnectionState;
  isOnline: boolean;
  lastCheckpointAt: number | null;
  onCheckpointAll: () => void;
  onRestoreCheckpoint: (checkpointId: string) => void;
  onDispatchEligible: () => void;
  onRetryOperation: (operationId: string) => void;
  onRefreshBackend: () => void;
}

function formatBytes(bytes: number | null): string {
  if (bytes === null) return 'N/A';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function CheckpointRecoveryPanel({
  tasks,
  checkpoints,
  pendingOps,
  storageDiagnostics,
  backendConnection,
  isOnline,
  lastCheckpointAt,
  onCheckpointAll,
  onRestoreCheckpoint,
  onDispatchEligible,
  onRetryOperation,
  onRefreshBackend,
}: CheckpointRecoveryPanelProps) {
  const savedLocallyCount = tasks.filter(
    (t) => (t.syncState ?? 'saved_locally') === 'saved_locally' && t.checkpointed,
  ).length;
  const pendingSyncCount = pendingOps.filter(
    (o) => o.syncState === 'pending_sync' || o.syncState === 'syncing',
  ).length;
  const syncedCount = pendingOps.filter((o) => o.syncState === 'synced').length;
  const failedCount = pendingOps.filter((o) => o.syncState === 'failed').length;
  const latestCp = checkpoints[0];

  return (
    <section className="grid grid-cols-1 gap-4 md:grid-cols-2">
      {/* Local Checkpoint & IndexedDB Status */}
      <div className="panel rounded-2xl p-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Database className="h-4 w-4 text-sage" />
            <h2 className="font-display text-base font-semibold text-warmgrey">
              IndexedDB Checkpoints & Offline Store
            </h2>
          </div>
          <button
            type="button"
            onClick={onCheckpointAll}
            className="rounded-lg border border-sage/35 bg-sage/15 px-2.5 py-1 text-[11px] font-semibold text-sage transition hover:bg-sage/25"
          >
            Atomic Snapshot
          </button>
        </div>

        <div className="mt-3 grid grid-cols-2 gap-2.5">
          <div className="rounded-xl border border-hairline bg-obsidian-deep/60 p-3">
            <div className="text-[11px] text-ash">Protected Reports</div>
            <div className="mt-1 font-mono-num text-xl font-bold text-sage">
              {storageDiagnostics.protectedReportsCount}
            </div>
            <div className="text-[10px] text-ash-dim">
              {storageDiagnostics.checkpointCount} committed checkpoint(s)
            </div>
          </div>
          <div className="rounded-xl border border-hairline bg-obsidian-deep/60 p-3">
            <div className="text-[11px] text-ash">Last Checkpoint</div>
            <div className="mt-1 font-mono-num text-sm font-semibold text-warmgrey">
              {lastCheckpointAt ? formatSampleTime(lastCheckpointAt) : 'Not saved'}
            </div>
            <div className="truncate font-mono-num text-[10px] text-ash-dim">
              {latestCp ? latestCp.checkpointId : 'Awaiting snapshot'}
            </div>
          </div>
        </div>

        <div className="mt-2.5 grid grid-cols-2 gap-2.5 text-[11px]">
          <div className="flex items-center justify-between rounded-lg border border-hairline/80 bg-obsidian-deep/50 px-3 py-2">
            <span className="flex items-center gap-1.5 text-ash">
              <HardDrive className="h-3.5 w-3.5 text-mint" />
              Blobs Stored
            </span>
            <span className="font-mono-num font-semibold text-mint">
              {storageDiagnostics.storedBlobsCount}
            </span>
          </div>
          <div className="flex items-center justify-between rounded-lg border border-hairline/80 bg-obsidian-deep/50 px-3 py-2">
            <span className="text-ash">Quota Used</span>
            <span className="font-mono-num font-semibold text-warmgrey">
              {storageDiagnostics.quotaSupported
                ? `${formatBytes(storageDiagnostics.usageBytes)} / ${formatBytes(storageDiagnostics.quotaBytes)}`
                : 'Browser N/A'}
            </span>
          </div>
        </div>

        <div className="mt-2.5 flex items-center justify-between text-[10px] text-ash">
          <span>
            Engine: IndexedDB v{storageDiagnostics.dbVersion} · SW:{' '}
            <strong className="uppercase text-mint">
              {storageDiagnostics.serviceWorkerState}
            </strong>
          </span>
          <span className="flex items-center gap-1">
            {isOnline ? (
              <>
                <Wifi className="h-3 w-3 text-sage" /> Online
              </>
            ) : (
              <>
                <WifiOff className="h-3 w-3 text-clay" /> Offline
              </>
            )}
          </span>
        </div>

        {storageDiagnostics.lastError && (
          <div className="mt-2 rounded-lg border border-clay/40 bg-clay/10 p-2 text-[11px] text-clay">
            {storageDiagnostics.lastError}
          </div>
        )}

        {checkpoints.length > 0 && (
          <div className="mt-3 space-y-1.5 border-t border-hairline/80 pt-2.5">
            <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-ash">
              <History className="h-3 w-3 text-sage" />
              Checkpoint Rollback History
            </div>
            {checkpoints.slice(0, 3).map((cp) => (
              <div
                key={cp.checkpointId}
                className="flex items-center justify-between gap-2 rounded-lg border border-hairline/80 bg-obsidian-deep/60 px-2.5 py-1.5 text-[10px]"
              >
                <div className="min-w-0">
                  <div className="truncate font-mono-num text-mint">
                    {cp.reportId} · {formatSampleTime(cp.createdAt)}
                  </div>
                  <div className="truncate text-ash-dim">{cp.reason}</div>
                </div>
                <button
                  type="button"
                  onClick={() => onRestoreCheckpoint(cp.checkpointId)}
                  className="flex shrink-0 items-center gap-1 rounded border border-sage/35 bg-sage/15 px-2 py-1.5 font-semibold text-sage hover:bg-sage/25"
                >
                  <RotateCcw className="h-2.5 w-2.5" />
                  Restore
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Backend Verification & Recovery Audit */}
      <div className="panel rounded-2xl p-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <RefreshCw className="h-4 w-4 text-mint" />
            <h2 className="font-display text-base font-semibold text-warmgrey">
              Verified Backend Sync & Recovery
            </h2>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onRefreshBackend}
              title="Probe FastAPI /health and /api/sync/status"
              className="rounded-lg border border-hairline bg-graphite-2 px-2 py-1 text-[11px] text-ash hover:border-mint/40 hover:text-warmgrey"
            >
              <Server className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={onDispatchEligible}
              disabled={!isOnline}
              className="flex items-center gap-1 rounded-lg border border-mint/35 bg-mint/15 px-2.5 py-1 text-[11px] font-semibold text-mint transition hover:bg-mint/25 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              {isOnline ? 'Sync & Verify' : 'Offline — Preserved'}
            </button>
          </div>
        </div>

        {/* Backend Connection Status Bar */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-hairline/80 bg-obsidian-deep/60 px-3 py-2 text-[11px]">
          <div className="flex items-center gap-2">
            <span
              className={`h-2 w-2 rounded-full ${
                backendConnection.status === 'connected'
                  ? 'bg-sage-hi'
                  : backendConnection.status === 'checking'
                    ? 'bg-ochre-hi'
                    : 'bg-clay-hi'
              }`}
            />
            <span className="font-medium text-warmgrey">
              FastAPI:{' '}
              {backendConnection.status === 'connected'
                ? `Connected (SQLite v${backendConnection.schemaVersion ?? 1})`
                : backendConnection.status === 'checking'
                  ? 'Checking...'
                  : 'Unreachable'}
            </span>
          </div>
          <span className="font-mono-num text-[10px] text-ash">
            Last Sync:{' '}
            {backendConnection.lastSyncAt
              ? formatSampleTime(backendConnection.lastSyncAt)
              : 'None yet'}
          </span>
        </div>

        <div className="mt-3 grid grid-cols-4 gap-2 text-center">
          <div className="rounded-xl border border-hairline bg-obsidian-deep/60 p-2">
            <div className="font-mono-num text-base font-bold text-sage">
              {savedLocallyCount}
            </div>
            <div className="text-[10px] uppercase text-ash">Saved Local</div>
          </div>
          <div className="rounded-xl border border-hairline bg-obsidian-deep/60 p-2">
            <div className="font-mono-num text-base font-bold text-ochre">
              {pendingSyncCount}
            </div>
            <div className="text-[10px] uppercase text-ash">Pending Sync</div>
          </div>
          <div className="rounded-xl border border-hairline bg-obsidian-deep/60 p-2">
            <div className="font-mono-num text-base font-bold text-mint">
              {syncedCount}
            </div>
            <div className="text-[10px] uppercase text-ash">Server Ack</div>
          </div>
          <div className="rounded-xl border border-hairline bg-obsidian-deep/60 p-2">
            <div className="font-mono-num text-base font-bold text-clay">
              {failedCount}
            </div>
            <div className="text-[10px] uppercase text-ash">Failed/Rej</div>
          </div>
        </div>

        {/* Recovery Operations Ledger */}
        {pendingOps.length > 0 && (
          <div className="mt-3 max-h-44 space-y-1.5 overflow-y-auto pr-1">
            {pendingOps.slice(0, 6).map((op) => (
              <div
                key={op.operationId}
                className="rounded-lg border border-hairline/85 bg-obsidian-deep/65 p-2 text-[10px]"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-1.5">
                    {op.syncState === 'synced' ? (
                      <CheckCircle2 className="h-3 w-3 shrink-0 text-sage" />
                    ) : op.syncState === 'failed' ? (
                      <AlertCircle className="h-3 w-3 shrink-0 text-clay" />
                    ) : (
                      <RefreshCw className="h-3 w-3 shrink-0 text-ochre" />
                    )}
                    <span className="truncate font-mono-num font-semibold text-warmgrey">
                      {op.taskId} · {op.syncState.toUpperCase()}
                    </span>
                    {op.duplicateReplayed && (
                      <span className="rounded bg-mint/20 px-1 py-0.5 font-mono-num text-[9px] text-mint">
                        REPLAY-DEDUP
                      </span>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5 font-mono-num text-ash">
                    <span>Retries: {op.retryCount}</span>
                    {op.syncState !== 'synced' && isOnline && (
                      <button
                        type="button"
                        onClick={() => onRetryOperation(op.operationId)}
                        className="rounded border border-mint/35 bg-mint/15 px-1.5 py-0.5 text-[9px] font-semibold text-mint hover:bg-mint/25"
                      >
                        Retry
                      </button>
                    )}
                  </div>
                </div>
                <div className="mt-1 flex flex-wrap items-center justify-between gap-1 font-mono-num text-[9.5px] text-ash-dim">
                  <span>Key: {op.idempotencyKey}</span>
                  <span>{op.serverAckId ? `Ack: ${op.serverAckId}` : 'No server ack'}</span>
                </div>
                {op.lastError && (
                  <p className="mt-1 text-[10px] text-clay/90">
                    Reason: {op.lastError}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}

        {storageDiagnostics.recoverySummary && (
          <div className="mt-3 rounded-xl border border-mint/25 bg-mint/10 p-2.5 text-[11px] leading-relaxed text-mint">
            <strong className="text-mint">Recovery: </strong>
            {storageDiagnostics.recoverySummary}
          </div>
        )}
      </div>
    </section>
  );
}
