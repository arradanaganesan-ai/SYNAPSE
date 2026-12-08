import { memo, useMemo } from 'react';
import { HardDrive, WifiOff } from 'lucide-react';
import { FieldKitPanel } from '@/components/FieldKitPanel';
import { SourceBadge } from '@/components/ui/SourceBadge';
import { Rule } from '@/components/ui/Rule';
import type {
  BackendConnectionState,
  CheckpointRecord,
  FieldInspectionReport,
  PendingOperationRecord,
  StorageDiagnostics,
  SyncLifecycleState,
} from '@/types/synapse';

interface SectionFieldKitProps {
  reports: FieldInspectionReport[];
  activeReportId: string;
  pendingOps: PendingOperationRecord[];
  checkpoints: CheckpointRecord[];
  storageDiagnostics: StorageDiagnostics;
  backendConnection: BackendConnectionState;
  isOnline: boolean;
  isCriticalRisk: boolean;
  onSelectReport: (id: string) => void;
  onCreateReport: (input: {
    title: string;
    siteCode: string;
    inspectorName: string;
    assetType: FieldInspectionReport['assetType'];
    severity: FieldInspectionReport['severity'];
    notes: string;
  }) => void;
  onUpdateReport: (reportId: string, patch: Partial<FieldInspectionReport>) => void;
  onToggleChecklist: (reportId: string, itemId: string) => void;
  onAddAttachment: (
    reportId: string,
    att: { name: string; sizeKb: number; mimeType: string; file?: File },
  ) => void;
  onInspectAttachment: (attachmentId: string) => void;
  onSaveCheckpoint: (reportId: string) => void;
  onSubmitReport: (reportId: string) => void;
}

/**
 * The five `SyncLifecycleState` values, in the order a piece of work passes
 * through them. `synced` is gated on a real server acknowledgement — the engine
 * only moves an operation there once `serverAckId` exists, and this section
 * shows that acknowledgement rather than asserting it.
 */
const LIFECYCLE: {
  id: SyncLifecycleState;
  label: string;
  bar: string;
  text: string;
  meaning: string;
}[] = [
  {
    id: 'saved_locally',
    label: 'Saved locally',
    bar: 'bg-mint',
    text: 'text-mint',
    meaning: 'Written to IndexedDB on this device. Survives a reload, a crash and a dead link.',
  },
  {
    id: 'pending_sync',
    label: 'Pending sync',
    bar: 'bg-ochre',
    text: 'text-ochre',
    meaning: 'Queued with an idempotency key. Nothing has been sent yet, or the last attempt did not complete.',
  },
  {
    id: 'syncing',
    label: 'Syncing',
    bar: 'bg-ochre-hi',
    text: 'text-ochre-hi',
    meaning: 'A request is in flight to the backend right now.',
  },
  {
    id: 'synced',
    label: 'Synced',
    bar: 'bg-sage',
    text: 'text-sage',
    meaning: 'Acknowledged by the server. This state is unreachable without a returned acknowledgement id.',
  },
  {
    id: 'failed',
    label: 'Failed',
    bar: 'bg-clay',
    text: 'text-clay',
    meaning: 'Rejected or exhausted its retries. Held locally, with the error preserved for inspection.',
  },
];

const REPORT_STATUS_TONE: Record<FieldInspectionReport['status'], string> = {
  draft: 'text-ash',
  saved_locally: 'text-mint',
  pending_sync: 'text-ochre',
  syncing: 'text-ochre-hi',
  synced: 'text-sage',
  failed: 'text-clay',
};

const KIND_LABEL: Record<PendingOperationRecord['kind'], string> = {
  report_submit: 'Report submit',
  attachment_upload: 'Attachment upload',
  task_sync: 'Task sync',
};

/**
 * Section 05 — FieldKit.
 *
 * The workspace below is the real one: the same panel the dashboard mounts, backed
 * by IndexedDB v2 with atomic checkpoints. Nothing in this section is a mock-up —
 * editing notes, ticking a checklist, attaching a file and submitting all drive
 * the engine's own actions.
 */
export const SectionFieldKit = memo(function SectionFieldKit({
  reports,
  activeReportId,
  pendingOps,
  checkpoints,
  storageDiagnostics,
  backendConnection,
  isOnline,
  isCriticalRisk,
  onSelectReport,
  onCreateReport,
  onUpdateReport,
  onToggleChecklist,
  onAddAttachment,
  onInspectAttachment,
  onSaveCheckpoint,
  onSubmitReport,
}: SectionFieldKitProps) {
  const opCounts = useMemo(() => {
    const counts = new Map<SyncLifecycleState, number>();
    for (const op of pendingOps) counts.set(op.syncState, (counts.get(op.syncState) ?? 0) + 1);
    return counts;
  }, [pendingOps]);

  const reportCounts = useMemo(() => {
    const counts = new Map<FieldInspectionReport['status'], number>();
    for (const report of reports) counts.set(report.status, (counts.get(report.status) ?? 0) + 1);
    return counts;
  }, [reports]);

  const acknowledged = pendingOps.filter(
    (op) => op.syncState === 'synced' && op.serverAckId,
  ).length;

  const usagePct =
    storageDiagnostics.usageBytes !== null && storageDiagnostics.quotaBytes
      ? Math.min(100, (storageDiagnostics.usageBytes / storageDiagnostics.quotaBytes) * 100)
      : null;

  return (
    <div className="mt-12 space-y-12">
      {/* ---- Lifecycle rail ------------------------------------------ */}
      <div>
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <span className="label-mono">Offline-first lifecycle</span>
          <span className="font-mono-num text-[11px] text-ash-dim">
            {pendingOps.length} operation{pendingOps.length === 1 ? '' : 's'} in the queue ·{' '}
            {acknowledged} acknowledged
          </span>
        </div>

        <ol className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {LIFECYCLE.map((state, i) => {
            const opCount = opCounts.get(state.id) ?? 0;
            const reportCount = reportCounts.get(state.id as FieldInspectionReport['status']) ?? 0;
            const isSynced = state.id === 'synced';
            return (
              <li
                key={state.id}
                className={`relative rounded-lg border p-3.5 ${
                  opCount > 0 ? 'border-hairline-strong bg-graphite-2' : 'border-hairline bg-graphite-2/40'
                }`}
              >
                <div className="flex items-center gap-2">
                  <span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-full ${state.bar}`} />
                  <span className={`font-display text-[13px] font-semibold ${state.text}`}>
                    {state.label}
                  </span>
                  <span className="ml-auto font-mono-num text-[15px] font-semibold text-warmgrey">
                    {opCount}
                  </span>
                </div>

                <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-graphite">
                  <div
                    className={`h-full ${state.bar}`}
                    style={{
                      width: `${
                        pendingOps.length > 0 ? (opCount / pendingOps.length) * 100 : 0
                      }%`,
                    }}
                  />
                </div>

                <p className="mt-2.5 text-[11.5px] leading-relaxed text-ash-dim">{state.meaning}</p>

                {isSynced && (
                  <p className="mt-2 border-t border-hairline pt-2 font-mono-num text-[10px] text-sage">
                    {acknowledged} with server ack id
                  </p>
                )}
                {reportCount > 0 && !isSynced && (
                  <p className="mt-2 border-t border-hairline pt-2 font-mono-num text-[10px] text-ash-deep">
                    {reportCount} report{reportCount === 1 ? '' : 's'} at this state
                  </p>
                )}

                {i < LIFECYCLE.length - 1 && (
                  <span
                    aria-hidden="true"
                    className="absolute -right-2.5 top-1/2 hidden h-px w-2 bg-hairline-strong lg:block"
                  />
                )}
              </li>
            );
          })}
        </ol>

        {/* Every report's own state, straight from the engine. */}
        {reports.length > 0 && (
          <div className="mt-5 border-t border-hairline pt-4">
            <div className="flex flex-wrap items-baseline justify-between gap-3">
              <span className="label-mono">Reports</span>
              <span className="font-mono-num text-[11px] text-ash-dim">
                {reports.length} inspection report{reports.length === 1 ? '' : 's'}
              </span>
            </div>
            <ul className="mt-3 flex flex-wrap gap-2">
              {reports.map((report) => (
                <li
                  key={report.id}
                  className={`rounded-md border px-2.5 py-1.5 text-[11.5px] ${
                    report.id === activeReportId
                      ? 'border-mint/50 bg-mint/10'
                      : 'border-hairline bg-graphite-2/60'
                  }`}
                >
                  <span className="text-warmgrey">{report.title}</span>
                  <span
                    className={`ml-2 font-mono-num text-[10px] uppercase tracking-[0.1em] ${
                      REPORT_STATUS_TONE[report.status]
                    }`}
                  >
                    {report.status.replace('_', ' ')}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {/* ---- Editorial + real workspace ------------------------------ */}
      <div className="grid gap-10 lg:grid-cols-12 lg:gap-8">
        <div className="lg:col-span-4">
          <p className="max-w-[42ch] text-[14.5px] leading-[1.75] text-ash">
            A field inspection does not stop because the tower uplink dropped.
            FieldKit writes every edit straight to IndexedDB on the device, so
            the report you are halfway through is already durable before you have
            decided whether to send it.
          </p>
          <p className="mt-4 max-w-[42ch] text-[14.5px] leading-[1.75] text-ash">
            Checkpoints are atomic: a snapshot is either fully committed or fully
            aborted, never half-written. When the link returns, queued operations
            replay under their idempotency keys, so a retry that actually landed
            the first time cannot do the work twice.
          </p>

          <div className="mt-6 flex flex-wrap items-center gap-2">
            <SourceBadge source="cached" />
            {!isOnline && <SourceBadge source="simulated" />}
            <span className="label-mono">
              {isOnline ? 'Link available' : 'Offline safe mode'}
            </span>
          </div>

          <Rule label="Storage" className="mt-7" />

          <dl className="mt-4 space-y-2.5 font-mono-num text-[12px]">
            <Row label="Backend" value={storageDiagnostics.backend} tone={storageDiagnostics.backend === 'indexeddb' ? 'text-sage' : 'text-clay'} />
            <Row label="Schema" value={`v${storageDiagnostics.dbVersion}`} />
            <Row label="Checkpoints" value={String(storageDiagnostics.checkpointCount)} />
            <Row label="Stored blobs" value={String(storageDiagnostics.storedBlobsCount)} />
            <Row label="Queued ops" value={String(storageDiagnostics.pendingOpsCount)} />
            <Row
              label="Service worker"
              value={storageDiagnostics.serviceWorkerState}
              tone={storageDiagnostics.serviceWorkerState === 'active' ? 'text-sage' : 'text-ochre'}
            />
            {usagePct !== null && (
              <Row label="Quota used" value={`${usagePct.toFixed(1)}%`} />
            )}
          </dl>

          <Rule label="Backend" className="mt-6" />
          <dl className="mt-4 space-y-2.5 font-mono-num text-[12px]">
            <Row
              label="Status"
              value={backendConnection.status}
              tone={
                backendConnection.status === 'connected'
                  ? 'text-sage'
                  : backendConnection.status === 'checking'
                    ? 'text-ochre'
                    : 'text-clay'
              }
            />
            <Row label="Processed" value={String(backendConnection.processedCount)} />
            <Row label="Rejected" value={String(backendConnection.rejectedCount)} />
            <Row label="Failed" value={String(backendConnection.failedCount)} />
            <Row
              label="Last sync"
              value={
                backendConnection.lastSyncAt
                  ? new Date(backendConnection.lastSyncAt).toLocaleTimeString('en-GB', {
                      hour12: false,
                    })
                  : 'never'
              }
            />
          </dl>

          {backendConnection.error && (
            <p className="mt-3 flex items-start gap-1.5 text-[11.5px] leading-relaxed text-clay">
              <WifiOff className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {backendConnection.error}
            </p>
          )}

          {storageDiagnostics.recoverySummary && (
            <p className="mt-4 flex items-start gap-2 border-t border-hairline pt-3 text-[11.5px] leading-relaxed text-ash">
              <HardDrive className="mt-0.5 h-3.5 w-3.5 shrink-0 text-mint-dim" aria-hidden="true" />
              {storageDiagnostics.recoverySummary}
            </p>
          )}
        </div>

        <div className="lg:col-span-8">
          <FieldKitPanel
            reports={reports}
            activeReportId={activeReportId}
            isOnline={isOnline}
            isCriticalRisk={isCriticalRisk}
            onSelectReport={onSelectReport}
            onCreateReport={onCreateReport}
            onUpdateReport={onUpdateReport}
            onToggleChecklist={onToggleChecklist}
            onAddAttachment={onAddAttachment}
            onInspectAttachment={onInspectAttachment}
            onSaveCheckpoint={onSaveCheckpoint}
            onSubmitReport={onSubmitReport}
          />
        </div>
      </div>

      {/* ---- Sync ledger --------------------------------------------- */}
      <div>
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <span className="label-mono">Sync ledger</span>
          <span className="font-mono-num text-[11px] text-ash-dim">
            {checkpoints.length} checkpoint{checkpoints.length === 1 ? '' : 's'} committed
          </span>
        </div>

        {pendingOps.length === 0 ? (
          <div className="mt-3 rounded-lg border border-dashed border-hairline px-4 py-8 text-center">
            <p className="text-[13px] text-ash">Nothing queued for sync.</p>
            <p className="mt-1.5 text-[11.5px] text-ash-dim">
              Submit a report from the workspace above and it will appear here with its
              idempotency key and acknowledgement state.
            </p>
          </div>
        ) : (
          <div className="mt-3 overflow-x-auto rounded-xl border border-hairline">
            <table className="w-full min-w-[720px] border-collapse text-left">
              <caption className="sr-only">
                Queued backend operations with their sync state and server acknowledgement
              </caption>
              <thead>
                <tr className="border-b border-hairline bg-obsidian-deep/70">
                  {['Operation', 'Kind', 'Payload', 'State', 'Retries', 'Acknowledgement'].map(
                    (head) => (
                      <th
                        key={head}
                        scope="col"
                        className="label-mono px-3.5 py-2.5 font-medium"
                      >
                        {head}
                      </th>
                    ),
                  )}
                </tr>
              </thead>
              <tbody>
                {pendingOps.slice(0, 12).map((op) => {
                  const meta = LIFECYCLE.find((l) => l.id === op.syncState);
                  return (
                    <tr key={op.operationId} className="border-b border-hairline/70 last:border-0">
                      <td className="px-3.5 py-2.5 font-mono-num text-[11.5px] text-warmgrey">
                        {op.operationId.slice(0, 12)}…
                      </td>
                      <td className="px-3.5 py-2.5 text-[12px] text-ash">
                        {KIND_LABEL[op.kind]}
                      </td>
                      <td className="max-w-[240px] truncate px-3.5 py-2.5 text-[12px] text-ash">
                        {op.payloadSummary}
                        <span className="ml-2 font-mono-num text-[10.5px] text-ash-deep">
                          {op.payloadBytes} B
                        </span>
                      </td>
                      <td className="px-3.5 py-2.5">
                        <span
                          className={`font-mono-num text-[11px] uppercase tracking-[0.1em] ${meta?.text ?? 'text-ash'}`}
                        >
                          {op.syncState.replace('_', ' ')}
                        </span>
                      </td>
                      <td className="px-3.5 py-2.5 font-mono-num text-[11.5px] text-ash">
                        {op.retryCount}
                        {op.backendStatus && (
                          <span className="ml-1.5 text-ash-deep">· {op.backendStatus}</span>
                        )}
                      </td>
                      <td className="px-3.5 py-2.5 font-mono-num text-[11.5px]">
                        {op.serverAckId ? (
                          <span className="text-sage">{op.serverAckId}</span>
                        ) : (
                          <span className="text-ash-deep">no acknowledgement yet</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {pendingOps.length > 12 && (
          <p className="mt-2 font-mono-num text-[11px] text-ash-dim">
            Showing 12 of {pendingOps.length} queued operations.
          </p>
        )}

        <p className="mt-4 max-w-[80ch] text-[11.5px] leading-relaxed text-ash-dim">
          Idempotency keys are generated when the operation is created, not when it is
          sent. A replay of an operation the server has already processed returns the
          original acknowledgement instead of performing the work a second time.
        </p>
      </div>
    </div>
  );
});

function Row({ label, value, tone = 'text-warmgrey' }: { label: string; value: string; tone?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-hairline pb-1.5">
      <dt className="text-[11.5px] text-ash">{label}</dt>
      <dd className={tone}>{value}</dd>
    </div>
  );
}
