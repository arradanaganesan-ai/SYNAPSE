import { useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Layers,
  Lock,
  Play,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type { CompilerBucket, TaskPriority, WorkTask } from '@/types/synapse';

interface TaskQueuePanelProps {
  tasks: WorkTask[];
  isOnline: boolean;
  onDispatchEligible: () => void;
  onCheckpointAll: () => void;
  onSyncTask: (taskId: string) => void;
  onAddCustomTask?: (input: {
    name: string;
    priority: TaskPriority;
    dataSizeKb: number;
    estimatedExecutionMs: number;
    deadlineMinutes: number;
    lossImpactScore: number;
    dependencies: string[];
    offlineCapable: boolean;
    idempotent: boolean;
    reversible: boolean;
  }) => void;
  onReprioritiseTask?: (taskId: string, priority: TaskPriority) => void;
  onDeleteTask?: (taskId: string) => void;
}

const BUCKET_BADGE: Record<CompilerBucket, { label: string; cls: string }> = {
  COMPLETE_NOW: {
    label: 'COMPLETE NOW',
    cls: 'border-mint/40 bg-mint/15 text-mint',
  },
  PROTECT_LOCALLY: {
    label: 'PROTECT LOCALLY',
    cls: 'border-sage/40 bg-sage/15 text-sage',
  },
  DEFER: {
    label: 'DEFER',
    cls: 'border-hairline/60 bg-graphite/80 text-ash',
  },
  BLOCKED: {
    label: 'BLOCKED',
    cls: 'border-clay/45 bg-clay/15 text-clay',
  },
};

const PRIORITY_BADGE: Record<WorkTask['priority'], string> = {
  critical: 'text-clay border-clay/40 bg-clay/15',
  high: 'text-ochre border-ochre/40 bg-ochre/15',
  medium: 'text-mint border-mint/40 bg-mint/15',
  low: 'text-ash border-hairline/50 bg-graphite/70',
};

export function TaskQueuePanel({
  tasks,
  isOnline,
  onDispatchEligible,
  onCheckpointAll,
  onSyncTask,
  onAddCustomTask,
  onReprioritiseTask,
  onDeleteTask,
}: TaskQueuePanelProps) {
  const [showAddForm, setShowAddForm] = useState(false);
  const [name, setName] = useState('');
  const [priority, setPriority] = useState<TaskPriority>('high');
  const [dataSizeKb, setDataSizeKb] = useState(120);
  const [estimatedExecutionMs, setEstimatedExecutionMs] = useState(500);
  const [lossImpactScore, setLossImpactScore] = useState(75);
  const [selectedDeps, setSelectedDeps] = useState<string[]>([]);
  const [offlineCapable, setOfflineCapable] = useState(true);
  const [idempotent, setIdempotent] = useState(true);

  const pendingCount = tasks.filter((t) => t.status !== 'synced').length;

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!onAddCustomTask) return;
    onAddCustomTask({
      name,
      priority,
      dataSizeKb,
      estimatedExecutionMs,
      deadlineMinutes: priority === 'critical' ? 2 : priority === 'high' ? 4 : 8,
      lossImpactScore,
      dependencies: selectedDeps,
      offlineCapable,
      idempotent,
      reversible: true,
    });
    setName('');
    setSelectedDeps([]);
    setShowAddForm(false);
  };

  return (
    <section className="panel rounded-2xl p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Layers className="h-4 w-4 text-mint" />
            <h2 className="font-display text-base font-semibold text-warmgrey">
              Pending Task Queue & Compiler Schedule
            </h2>
            <span className="rounded-full border border-hairline bg-graphite-2 px-2 py-0.5 font-mono-num text-[11px] text-ash">
              {pendingCount} active
            </span>
          </div>
          <p className="mt-0.5 text-xs text-ash">
            Tasks scheduled by DAG dependencies, model-estimated interruption loss, and
            remaining usable outage budget.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onAddCustomTask && (
            <button
              type="button"
              onClick={() => setShowAddForm((v) => !v)}
              className="flex items-center gap-1 rounded-lg border border-hairline bg-graphite-2 px-2.5 py-1.5 text-xs font-semibold text-warmgrey transition hover:border-mint/45 hover:text-mint"
            >
              <Plus className="h-3.5 w-3.5" />
              {showAddForm ? 'Close' : 'Add Task'}
            </button>
          )}
          <button
            type="button"
            onClick={onCheckpointAll}
            className="flex items-center gap-1.5 rounded-lg border border-sage/40 bg-sage/15 px-3 py-1.5 text-xs font-semibold text-sage transition hover:bg-sage/25"
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            Protect All
          </button>
          <button
            type="button"
            onClick={onDispatchEligible}
            disabled={!isOnline}
            className="flex items-center gap-1.5 rounded-lg border border-mint/40 bg-mint/20 px-3 py-1.5 text-xs font-semibold text-mint transition hover:bg-mint/30 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Play className="h-3.5 w-3.5" />
            {isOnline ? 'Execute COMPLETE NOW' : 'Offline — Queued'}
          </button>
        </div>
      </div>

      {showAddForm && onAddCustomTask && (
        <form
          onSubmit={handleAdd}
          className="mt-4 space-y-3 rounded-xl border border-mint/30 bg-obsidian-deep/75 p-4"
        >
          <div className="text-xs font-semibold text-mint">
            Add Task to Work Dependency Graph
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <input
              type="text"
              required
              placeholder="Operation name (e.g. Upload Relay Oscillography)"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="rounded-lg border border-hairline bg-graphite-2 px-3 py-1.5 text-xs text-warmgrey outline-none focus:border-mint"
            />
            <select
              value={priority}
              onChange={(e) => setPriority(e.target.value as TaskPriority)}
              className="rounded-lg border border-hairline bg-graphite-2 px-3 py-1.5 text-xs text-warmgrey outline-none focus:border-mint"
            >
              <option value="critical">Priority: Critical</option>
              <option value="high">Priority: High</option>
              <option value="medium">Priority: Medium</option>
              <option value="low">Priority: Low</option>
            </select>
            <label className="flex items-center justify-between rounded-lg border border-hairline bg-graphite-2/70 px-3 py-1.5 text-xs text-ash">
              <span>Size (KB)</span>
              <input
                type="number"
                min={1}
                max={5000}
                value={dataSizeKb}
                onChange={(e) => setDataSizeKb(Number(e.target.value))}
                className="w-20 rounded border border-hairline bg-obsidian-deep px-2 py-0.5 text-right font-mono-num text-warmgrey"
              />
            </label>
            <label className="flex items-center justify-between rounded-lg border border-hairline bg-graphite-2/70 px-3 py-1.5 text-xs text-ash">
              <span>Loss Impact (1-100)</span>
              <input
                type="number"
                min={1}
                max={100}
                value={lossImpactScore}
                onChange={(e) => setLossImpactScore(Number(e.target.value))}
                className="w-20 rounded border border-hairline bg-obsidian-deep px-2 py-0.5 text-right font-mono-num text-warmgrey"
              />
            </label>
            <label className="flex items-center justify-between rounded-lg border border-hairline bg-graphite-2/70 px-3 py-1.5 text-xs text-ash">
              <span>Exec Time (ms)</span>
              <input
                type="number"
                min={100}
                max={10000}
                value={estimatedExecutionMs}
                onChange={(e) => setEstimatedExecutionMs(Number(e.target.value))}
                className="w-20 rounded border border-hairline bg-obsidian-deep px-2 py-0.5 text-right font-mono-num text-warmgrey"
              />
            </label>
            <div className="flex items-center gap-4 px-1 text-xs text-ash">
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={offlineCapable}
                  onChange={(e) => setOfflineCapable(e.target.checked)}
                />
                Offline-capable
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={idempotent}
                  onChange={(e) => setIdempotent(e.target.checked)}
                />
                Idempotent
              </label>
            </div>
          </div>

          <div>
            <div className="mb-1 text-[10px] uppercase tracking-wider text-ash">
              Dependencies
            </div>
            <div className="flex flex-wrap gap-1.5">
              {tasks
                .filter((t) => t.status !== 'synced')
                .map((t) => {
                  const checked = selectedDeps.includes(t.id);
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() =>
                        setSelectedDeps((prev) =>
                          checked ? prev.filter((d) => d !== t.id) : [...prev, t.id],
                        )
                      }
                      className={`rounded border px-2 py-0.5 font-mono-num text-[10px] ${
                        checked
                          ? 'border-mint bg-mint/20 text-mint'
                          : 'border-hairline bg-graphite-2 text-ash'
                      }`}
                    >
                      {t.id}
                    </button>
                  );
                })}
            </div>
          </div>

          <button
            type="submit"
            className="rounded-lg bg-mint px-3.5 py-1.5 text-xs font-semibold text-obsidian hover:bg-mint-hi"
          >
            Compile Into Schedule
          </button>
        </form>
      )}

      <div className="mt-4 space-y-2.5">
        {tasks.map((task) => {
          const bucket = task.compilerBucket ?? 'COMPLETE_NOW';
          const bucketMeta = BUCKET_BADGE[bucket];
          const isSynced = task.status === 'synced';
          const lossScore = task.lossEstimate?.score ?? task.lossImpactScore;
          const estSec = Number.isFinite(task.estimatedTotalMs)
            ? `${((task.estimatedTotalMs ?? task.estimatedExecutionMs) / 1000).toFixed(1)}s`
            : 'Offline';

          return (
            <div
              key={task.id}
              className={`rounded-xl border p-3.5 transition ${
                isSynced
                  ? 'border-hairline/70 bg-obsidian-deep/35 opacity-65'
                  : bucket === 'BLOCKED'
                    ? 'border-clay/30 bg-graphite-2/75'
                    : bucket === 'PROTECT_LOCALLY'
                      ? 'border-sage/30 bg-graphite-2/75'
                      : 'border-hairline/90 bg-graphite-2/75 hover:border-mint/30'
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono-num text-[11px] font-semibold text-mint">
                      {task.id}
                    </span>
                    <span
                      className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase ${PRIORITY_BADGE[task.priority]}`}
                    >
                      {task.priority}
                    </span>
                    {!isSynced && (
                      <span
                        className={`rounded border px-1.5 py-0.5 font-mono-num text-[10px] font-semibold ${bucketMeta.cls}`}
                      >
                        {bucketMeta.label}
                      </span>
                    )}
                    {isSynced ? (
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-sage">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Synced
                      </span>
                    ) : bucket === 'BLOCKED' ? (
                      <span className="inline-flex items-center gap-1 text-[11px] text-clay">
                        <Lock className="h-3.5 w-3.5" />
                        Blocked
                      </span>
                    ) : task.checkpointed ? (
                      <span className="inline-flex items-center gap-1 text-[11px] text-sage">
                        <ShieldCheck className="h-3.5 w-3.5" />
                        Checkpointed
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[11px] text-ochre">
                        <ShieldAlert className="h-3.5 w-3.5" />
                        Unprotected Draft
                      </span>
                    )}
                    {!isSynced && task.syncState && (
                      <span
                        className={`rounded px-1.5 py-0.5 font-mono-num text-[10px] uppercase ${
                          task.syncState === 'pending_sync' || task.syncState === 'syncing'
                            ? 'bg-ochre/15 text-ochre'
                            : task.syncState === 'failed'
                              ? 'bg-clay/20 text-clay'
                              : 'bg-graphite text-ash'
                        }`}
                      >
                        {task.syncState.replace('_', ' ')}
                      </span>
                    )}
                  </div>
                  <h3 className="mt-1 text-sm font-medium text-warmgrey">{task.name}</h3>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="text-right font-mono-num text-[11px] text-ash">
                    <div>Est. Loss: {lossScore}/100</div>
                    <div>
                      {task.dataSizeKb} KB · {estSec}
                    </div>
                  </div>
                  {!isSynced && onReprioritiseTask && (
                    <select
                      aria-label={`Priority for ${task.id}`}
                      value={task.priority}
                      onChange={(e) =>
                        onReprioritiseTask(task.id, e.target.value as TaskPriority)
                      }
                      className="rounded-lg border border-hairline bg-graphite-2 px-1.5 py-1 text-[11px] text-warmgrey outline-none focus:border-mint"
                    >
                      <option value="critical">Critical</option>
                      <option value="high">High</option>
                      <option value="medium">Medium</option>
                      <option value="low">Low</option>
                    </select>
                  )}
                  {!isSynced && (
                    <button
                      type="button"
                      onClick={() => onSyncTask(task.id)}
                      className="rounded-lg border border-hairline bg-graphite/80 px-2.5 py-1.5 text-[11px] font-medium text-warmgrey transition hover:border-mint/50 hover:text-mint"
                    >
                      {isOnline ? 'Execute' : 'Protect'}
                    </button>
                  )}
                  {!isSynced && onDeleteTask && (
                    <button
                      type="button"
                      title={`Remove ${task.id}`}
                      onClick={() => onDeleteTask(task.id)}
                      className="rounded-lg border border-hairline bg-graphite-2/70 p-1.5 text-ash transition hover:border-clay/40 hover:text-clay"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <p className="mt-2 text-xs leading-relaxed text-ash/90">
                <span className="font-semibold text-mint/90">Compiler: </span>
                {task.priorityExplanation}
              </p>

              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono-num text-[10px] text-ash-dim">
                <span className="flex items-center gap-1">
                  <Clock className="h-3 w-3" />
                  Exec {task.estimatedExecutionMs} ms
                </span>
                <span>
                  Deps: {task.dependencies.length ? task.dependencies.join(', ') : 'None'}
                </span>
                <span>Idem Key: {task.idempotencyKey}</span>
                <span>{task.offlineCapable ? 'Offline-capable' : 'Requires online'}</span>
                <span>{task.idempotent ? 'Replay-safe' : 'Non-idempotent'}</span>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
