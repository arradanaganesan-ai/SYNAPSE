import { useState } from 'react';
import {
  Camera,
  CheckSquare,
  FileText,
  Paperclip,
  Plus,
  Save,
  Send,
  Square,
  WifiOff,
} from 'lucide-react';
import type { FieldInspectionReport } from '@/types/synapse';

interface FieldKitPanelProps {
  reports: FieldInspectionReport[];
  activeReportId: string;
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
  onInspectAttachment?: (attachmentId: string) => void;
  onSaveCheckpoint: (reportId: string) => void;
  onSubmitReport: (reportId: string) => void;
}

export function FieldKitPanel({
  reports,
  activeReportId,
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
}: FieldKitPanelProps) {
  const [creating, setCreating] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newSiteCode, setNewSiteCode] = useState('SUB-W12');
  const [newInspector, setNewInspector] = useState('A. Sharma');
  const [newAssetType, setNewAssetType] =
    useState<FieldInspectionReport['assetType']>('Substation');
  const [newSeverity, setNewSeverity] =
    useState<FieldInspectionReport['severity']>('elevated');
  const [newNotes, setNewNotes] = useState('');

  const activeReport = reports.find((r) => r.id === activeReportId) ?? reports[0];

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    onCreateReport({
      title: newTitle,
      siteCode: newSiteCode,
      inspectorName: newInspector,
      assetType: newAssetType,
      severity: newSeverity,
      notes: newNotes,
    });
    setNewTitle('');
    setNewNotes('');
    setCreating(false);
  };

  const handleFileInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!activeReport || !e.target.files?.length) return;
    Array.from(e.target.files).forEach((file) => {
      onAddAttachment(activeReport.id, {
        name: file.name,
        sizeKb: Math.max(1, Math.round(file.size / 1024)),
        mimeType: file.type || 'application/octet-stream',
        file,
      });
    });
    e.target.value = '';
  };

  return (
    <section className="panel rounded-2xl p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <FileText className="h-4 w-4 text-mint" />
            <h2 className="font-display text-base font-semibold text-warmgrey">
              FieldKit Inspection Workspace
            </h2>
            {!isOnline && (
              <span className="inline-flex items-center gap-1 rounded-full border border-clay/40 bg-clay/15 px-2 py-0.5 text-[10px] font-semibold text-clay">
                <WifiOff className="h-3 w-3" />
                OFFLINE SAFE MODE
              </span>
            )}
          </div>
          <p className="mt-0.5 text-xs text-ash">
            Create and edit field inspections. Changes feed directly into SYNAPSE’s survival
            queue and checkpoint protection.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setCreating((v) => !v)}
          className="flex items-center gap-1.5 rounded-lg border border-mint/40 bg-mint/20 px-3 py-1.5 text-xs font-semibold text-mint transition hover:bg-mint/30"
        >
          <Plus className="h-3.5 w-3.5" />
          {creating ? 'Cancel' : 'New Report'}
        </button>
      </div>

      {/* Report Tabs */}
      <div className="mt-4 flex flex-wrap gap-2">
        {reports.map((rep) => (
          <button
            key={rep.id}
            type="button"
            onClick={() => onSelectReport(rep.id)}
            className={`rounded-xl border px-3 py-1.5 text-left text-xs transition ${
              activeReport?.id === rep.id
                ? 'border-mint/60 bg-mint/15 text-warmgrey'
                : 'border-hairline bg-graphite-2/60 text-ash hover:text-warmgrey'
            }`}
          >
            <div className="font-mono-num text-[11px] font-semibold text-mint">
              {rep.id} · {rep.siteCode}
            </div>
            <div className="max-w-[200px] truncate text-[11px]">{rep.title}</div>
          </button>
        ))}
      </div>

      {creating && (
        <form
          onSubmit={handleCreate}
          className="mt-4 space-y-3 rounded-xl border border-mint/30 bg-obsidian-deep/75 p-4"
        >
          <div className="text-xs font-semibold text-mint">
            Create New Field Inspection Report
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <input
              type="text"
              required
              placeholder="Inspection Title (e.g. Feeder 4 Relay Check)"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              className="rounded-lg border border-hairline bg-graphite-2 px-3 py-2 text-xs text-warmgrey outline-none focus:border-mint"
            />
            <input
              type="text"
              required
              placeholder="Site Code"
              value={newSiteCode}
              onChange={(e) => setNewSiteCode(e.target.value)}
              className="rounded-lg border border-hairline bg-graphite-2 px-3 py-2 text-xs text-warmgrey outline-none focus:border-mint"
            />
            <select
              value={newAssetType}
              onChange={(e) =>
                setNewAssetType(e.target.value as FieldInspectionReport['assetType'])
              }
              className="rounded-lg border border-hairline bg-graphite-2 px-3 py-2 text-xs text-warmgrey outline-none focus:border-mint"
            >
              <option value="Substation">Substation</option>
              <option value="Pipeline Valve">Pipeline Valve</option>
              <option value="Bridge Pier">Bridge Pier</option>
              <option value="Telecom Tower">Telecom Tower</option>
            </select>
            <select
              value={newSeverity}
              onChange={(e) =>
                setNewSeverity(e.target.value as FieldInspectionReport['severity'])
              }
              className="rounded-lg border border-hairline bg-graphite-2 px-3 py-2 text-xs text-warmgrey outline-none focus:border-mint"
            >
              <option value="routine">Routine</option>
              <option value="elevated">Elevated</option>
              <option value="urgent">Urgent (Critical Priority)</option>
            </select>
          </div>
          <input
            type="text"
            placeholder="Inspector Name"
            value={newInspector}
            onChange={(e) => setNewInspector(e.target.value)}
            className="w-full rounded-lg border border-hairline bg-graphite-2 px-3 py-2 text-xs text-warmgrey outline-none focus:border-mint"
          />
          <textarea
            rows={2}
            placeholder="Initial field observations..."
            value={newNotes}
            onChange={(e) => setNewNotes(e.target.value)}
            className="w-full rounded-lg border border-hairline bg-graphite-2 px-3 py-2 text-xs text-warmgrey outline-none focus:border-mint"
          />
          <button
            type="submit"
            className="rounded-lg bg-mint px-4 py-1.5 text-xs font-semibold text-obsidian transition hover:bg-mint-hi"
          >
            Add Inspection & Enqueue Task
          </button>
        </form>
      )}

      {activeReport && (
        <div className="mt-4 space-y-4 rounded-xl border border-hairline/90 bg-obsidian-deep/55 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <span className="font-mono-num text-xs font-semibold text-mint">
                  {activeReport.id}
                </span>
                <span className="rounded bg-graphite px-2 py-0.5 text-[10px] uppercase text-ash">
                  {activeReport.assetType}
                </span>
                <span
                  className={`rounded px-2 py-0.5 font-mono-num text-[10px] uppercase ${
                    activeReport.status === 'synced'
                      ? 'bg-sage/20 text-sage'
                      : activeReport.status === 'saved_locally'
                        ? 'bg-mint/20 text-mint'
                        : activeReport.status === 'pending_sync' ||
                            activeReport.status === 'syncing'
                          ? 'bg-ochre/20 text-ochre'
                          : activeReport.status === 'failed'
                            ? 'bg-clay/20 text-clay'
                            : 'bg-graphite text-ash'
                  }`}
                >
                  {activeReport.status.replace('_', ' ')}
                </span>
              </div>
              <h3 className="mt-1 text-sm font-semibold text-warmgrey">
                {activeReport.title}
              </h3>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Report severity"
                value={activeReport.severity}
                onChange={(e) =>
                  onUpdateReport(activeReport.id, {
                    severity: e.target.value as FieldInspectionReport['severity'],
                  })
                }
                className="rounded-lg border border-hairline bg-graphite-2 px-2.5 py-1.5 text-xs text-warmgrey outline-none focus:border-mint"
              >
                <option value="routine">Severity: Routine</option>
                <option value="elevated">Severity: Elevated</option>
                <option value="urgent">Severity: Urgent</option>
              </select>
              <button
                type="button"
                onClick={() => onSaveCheckpoint(activeReport.id)}
                className="flex items-center gap-1.5 rounded-lg border border-sage/40 bg-sage/15 px-3 py-1.5 text-xs font-semibold text-sage transition hover:bg-sage/25"
              >
                <Save className="h-3.5 w-3.5" />
                Save Checkpoint
              </button>
              <button
                type="button"
                onClick={() => onSubmitReport(activeReport.id)}
                className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                  !isOnline || isCriticalRisk
                    ? 'border-ochre/45 bg-ochre/20 text-ochre hover:bg-ochre/30'
                    : 'border-mint/50 bg-mint/25 text-mint hover:bg-mint/35'
                }`}
              >
                <Send className="h-3.5 w-3.5" />
                {!isOnline
                  ? 'Queue Safely (Offline)'
                  : isCriticalRisk
                    ? 'Protect & Queue (Critical Risk)'
                    : 'Submit Report'}
              </button>
            </div>
          </div>

          {/* Notes */}
          <div>
            <label
              htmlFor="report-field-notes"
              className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-ash"
            >
              Inspection Details & Field Notes
            </label>
            <textarea
              id="report-field-notes"
              rows={3}
              value={activeReport.notes}
              onChange={(e) =>
                onUpdateReport(activeReport.id, { notes: e.target.value })
              }
              className="w-full rounded-xl border border-hairline bg-graphite-2/80 px-3 py-2 text-xs leading-relaxed text-warmgrey outline-none focus:border-mint/60"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {/* Checklist */}
            <div>
              <div className="mb-2 text-[11px] font-medium uppercase tracking-wider text-ash">
                Safety & Verification Checklist
              </div>
              <div className="space-y-1.5">
                {activeReport.checklist.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onToggleChecklist(activeReport.id, item.id)}
                    className="flex w-full items-center gap-2 rounded-lg border border-hairline/80 bg-graphite-2/60 px-3 py-2 text-left text-xs transition hover:border-mint/30"
                  >
                    {item.checked ? (
                      <CheckSquare className="h-4 w-4 shrink-0 text-sage" />
                    ) : (
                      <Square className="h-4 w-4 shrink-0 text-ash-dim" />
                    )}
                    <span
                      className={
                        item.checked ? 'text-ash line-through' : 'text-warmgrey'
                      }
                    >
                      {item.label}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            {/* Attachments */}
            <div>
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[11px] font-medium uppercase tracking-wider text-ash">
                  Photo & File Attachments
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      onAddAttachment(activeReport.id, {
                        name: `site_photo_${activeReport.attachments.length + 1}.jpg`,
                        sizeKb: 780,
                        mimeType: 'image/jpeg',
                      })
                    }
                    className="flex items-center gap-1 rounded-md border border-hairline bg-graphite-2 px-2 py-1 text-[11px] text-ash hover:border-mint/50 hover:text-mint"
                  >
                    <Camera className="h-3 w-3" />
                    Sample Photo
                  </button>
                  <label className="flex cursor-pointer items-center gap-1 rounded-md border border-mint/35 bg-mint/15 px-2 py-1 text-[11px] text-mint hover:bg-mint/25">
                    <Paperclip className="h-3 w-3" />
                    Attach File
                    <input
                      type="file"
                      multiple
                      onChange={handleFileInput}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>

              <div className="space-y-1.5">
                {activeReport.attachments.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-hairline p-3 text-center text-[11px] text-ash-dim">
                    No attachments yet. Add a real file or sample field photo.
                  </div>
                ) : (
                  activeReport.attachments.map((att) => (
                    <div
                      key={att.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-hairline/80 bg-graphite-2/60 px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-warmgrey">{att.name}</div>
                        <div className="font-mono-num text-[10px] text-ash-dim">
                          {att.mimeType} · {att.blobStored ? 'Blob in IndexedDB' : 'Manifest only'}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <span className="font-mono-num text-[11px] text-ash">
                          {att.sizeKb} KB
                        </span>
                        {onInspectAttachment && att.blobStored && (
                          <button
                            type="button"
                            onClick={() => onInspectAttachment(att.id)}
                            className="rounded border border-mint/30 bg-mint/10 px-2 py-1.5 text-[10px] text-mint hover:bg-mint/20"
                          >
                            Verify Blob
                          </button>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
