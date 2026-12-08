import { memo, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, GitBranch, Layers } from 'lucide-react';
import { SourceBadge } from '@/components/ui/SourceBadge';
import type {
  CompilerAction,
  CompilerBucket,
  CompilerPlan,
  NetworkPrediction,
  WorkTask,
} from '@/types/synapse';

interface SectionCompilerProps {
  plan: CompilerPlan;
  tasks: WorkTask[];
  prediction: NetworkPrediction;
}

/**
 * Bucket identity is fixed across the whole product — the dashboard, the task
 * queue and this section all read from the same palette so a colour always
 * means the same decision.
 */
const BUCKETS: {
  id: CompilerBucket;
  label: string;
  ring: string;
  chip: string;
  bar: string;
  text: string;
  why: string;
}[] = [
  {
    id: 'COMPLETE_NOW',
    label: 'Complete now',
    ring: 'border-mint/55 bg-mint/10',
    chip: 'border-mint/40 bg-mint/12 text-mint',
    bar: 'bg-mint',
    text: 'text-mint',
    why: 'Fits inside the usable window with transfer time to spare. Finish it while the link still carries bytes.',
  },
  {
    id: 'PROTECT_LOCALLY',
    label: 'Protect locally',
    ring: 'border-sage/55 bg-sage/10',
    chip: 'border-sage/40 bg-sage/12 text-sage',
    bar: 'bg-sage',
    text: 'text-sage',
    why: 'Cannot be finished in time, but is reversible or checkpointable. Written to IndexedDB as an atomic checkpoint so nothing is lost if the link dies mid-write.',
  },
  {
    id: 'DEFER',
    label: 'Defer',
    ring: 'border-hairline-strong bg-graphite',
    chip: 'border-hairline-strong bg-graphite text-ash',
    bar: 'bg-ash',
    text: 'text-ash',
    why: 'Low enough impact, or cheap enough to redo, that spending window budget on it is the wrong trade.',
  },
  {
    id: 'BLOCKED',
    label: 'Blocked',
    ring: 'border-clay/55 bg-clay/10',
    chip: 'border-clay/45 bg-clay/12 text-clay',
    bar: 'bg-clay',
    text: 'text-clay',
    why: 'Unsafe to run now — a missing dependency, an invalid DAG position, or an operation that would be destructive if it half-completed.',
  },
];

const ACTION_LABEL: Record<CompilerAction, string> = {
  COMPLETE_NOW: 'Run to completion',
  CHECKPOINT_PROTECT: 'Checkpoint & protect',
  COMPRESS_AND_SEND: 'Compress & send',
  POSTPONE: 'Postpone',
  LOCAL_ONLY: 'Local only',
};

function bucketMeta(id: CompilerBucket) {
  return BUCKETS.find((b) => b.id === id) ?? BUCKETS[0];
}

/**
 * Opens on the most populated bucket, preferring the optimistic end of the
 * pipeline so a healthy workspace does not land the reader on "blocked".
 */
function pickDefaultBucket(plan: CompilerPlan): CompilerBucket {
  for (const bucket of BUCKETS) {
    if ((plan.counts[bucket.id] ?? 0) > 0) return bucket.id;
  }
  return 'COMPLETE_NOW';
}

/**
 * Section 04 — Outage-Window Compiler.
 *
 * The budget bar and every decision are read straight from `compilerPlan`.
 * Switching category only changes which slice of `plan.decisions` is rendered —
 * no task, no score and no bucket is ever written from this component.
 */
export const SectionCompiler = memo(function SectionCompiler({
  plan,
  tasks,
  prediction,
}: SectionCompilerProps) {
  /**
   * `null` until the reader picks a category. While it is null the selection
   * tracks the plan, so the section never opens on a bucket that emptied out
   * between the first render (no telemetry yet, so nothing fits the window)
   * and the first real sample. Once a choice is made it is the reader's.
   */
  const [chosen, setChosen] = useState<CompilerBucket | null>(null);
  const selected = chosen ?? pickDefaultBucket(plan);

  const taskById = useMemo(() => {
    const map = new Map<string, WorkTask>();
    for (const task of tasks) map.set(task.id, task);
    return map;
  }, [tasks]);

  const visible = useMemo(
    () => plan.decisions.filter((d) => d.bucket === selected),
    [plan.decisions, selected],
  );

  const totalWindow = Math.max(1, plan.predictedWindowMs);
  const safetyPct = Math.min(100, (plan.safetyMarginMs / totalWindow) * 100);
  const usablePct = Math.min(100 - safetyPct, (plan.usableBudgetMs / totalWindow) * 100);
  const allocatedOfUsable =
    plan.usableBudgetMs > 0
      ? Math.min(100, (plan.allocatedBudgetMs / plan.usableBudgetMs) * 100)
      : 0;

  const sec = (ms: number) =>
    Number.isFinite(ms) ? `${(ms / 1000).toFixed(1)}s` : '—';

  return (
    <div className="mt-12 space-y-12">
      {/* ---- Budget ------------------------------------------------- */}
      <div className="grid gap-10 lg:grid-cols-12 lg:gap-10">
        <div className="lg:col-span-4">
          <span className="label-mono">The window</span>
          <p className="mt-4 max-w-[42ch] text-[14.5px] leading-[1.75] text-ash">
            The forecast does not just say <em className="editorial">something is
            coming</em>. It puts a number of seconds on it. The compiler takes that
            number, subtracts a safety margin, and treats what remains as a hard
            budget that every piece of work has to fit inside.
          </p>
          <p className="mt-4 max-w-[42ch] text-[14.5px] leading-[1.75] text-ash">
            Work that fits gets done. Work that does not gets protected, deferred
            or blocked — decided before the window opens, not while it is closing.
          </p>

          <div className="mt-6 flex flex-wrap items-center gap-2">
            <SourceBadge source="engine" />
            <span className="font-mono-num text-[11px] text-ash-dim">
              {Math.round(prediction.confidence * 100)}% forecast confidence
            </span>
          </div>
        </div>

        <div className="lg:col-span-8">
          <div className="well rounded-2xl p-5">
            <div className="flex flex-wrap items-baseline justify-between gap-3">
              <span className="label-mono">Outage budget</span>
              <span className="font-mono-num text-[11px] text-ash-dim">
                compiled {new Date(plan.compiledAt).toLocaleTimeString('en-GB', { hour12: false })}
              </span>
            </div>

            {/* Stacked budget bar: margin | allocated | free */}
            <div
              className="mt-4 flex h-8 w-full overflow-hidden rounded-md border border-hairline"
              role="img"
              aria-label={`Of a ${sec(plan.predictedWindowMs)} predicted window, ${sec(
                plan.safetyMarginMs,
              )} is held back as safety margin and ${sec(plan.allocatedBudgetMs)} of the remaining ${sec(
                plan.usableBudgetMs,
              )} has been allocated.`}
            >
              <div
                className="flex items-center justify-center bg-ochre/25"
                style={{ width: `${safetyPct}%` }}
                title={`Safety margin ${sec(plan.safetyMarginMs)}`}
              >
                {safetyPct > 12 && (
                  <span className="font-mono-num text-[10px] text-ochre">margin</span>
                )}
              </div>
              <div
                className="flex items-center justify-center bg-mint"
                style={{ width: `${(usablePct * allocatedOfUsable) / 100}%` }}
                title={`Allocated ${sec(plan.allocatedBudgetMs)}`}
              >
                {(usablePct * allocatedOfUsable) / 100 > 14 && (
                  <span className="font-mono-num text-[10px] font-semibold text-obsidian">
                    allocated
                  </span>
                )}
              </div>
              <div
                className="flex-1 bg-graphite-3"
                title={`Remaining ${sec(plan.remainingBudgetMs)}`}
              />
            </div>

            <div className="mt-1.5 flex justify-between font-mono-num text-[10px] text-ash-deep">
              <span>0s</span>
              <span>{sec(plan.predictedWindowMs)} predicted</span>
            </div>

            <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-4 border-t border-hairline pt-4 sm:grid-cols-4">
              <Budget label="Predicted window" value={sec(plan.predictedWindowMs)} />
              <Budget label="Safety margin" value={`−${sec(plan.safetyMarginMs)}`} tone="text-ochre" />
              <Budget label="Usable budget" value={sec(plan.usableBudgetMs)} tone="text-mint" />
              <Budget
                label="Allocated / left"
                value={`${sec(plan.allocatedBudgetMs)} · ${sec(plan.remainingBudgetMs)}`}
              />
            </dl>

            <p className="mt-4 border-t border-hairline pt-3 text-[12px] leading-relaxed text-ash">
              {plan.objectiveSummary}
            </p>
          </div>
        </div>
      </div>

      {/* ---- Bucket filter + decisions ------------------------------ */}
      <div>
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <span className="label-mono">Decisions</span>
          <span className="font-mono-num text-[11px] text-ash-dim">
            {plan.decisions.length} total · filtering by {BUCKETS.find((b) => b.id === selected)?.label.toLowerCase()}
          </span>
        </div>

        {/* The four categories — selecting one only filters the list below. */}
        <div
          role="group"
          aria-label="Filter decisions by compiler category"
          className="mt-4 grid grid-cols-2 gap-2.5 lg:grid-cols-4"
        >
          {BUCKETS.map((bucket) => {
            const active = selected === bucket.id;
            const count = plan.counts[bucket.id] ?? 0;
            return (
              <button
                key={bucket.id}
                type="button"
                aria-pressed={active}
                onClick={() => setChosen(bucket.id)}
                className={`rounded-lg border p-3.5 text-left transition-colors ${
                  active ? bucket.ring : 'border-hairline bg-graphite-2/60 hover:border-hairline-strong'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className={`font-mono-num text-[11px] font-semibold tracking-[0.08em] ${bucket.text}`}>
                    {bucket.id.replace('_', ' ')}
                  </span>
                  <span className="font-mono-num text-lg font-semibold text-warmgrey">
                    {count}
                  </span>
                </div>
                <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-graphite">
                  <div
                    className={`h-full ${bucket.bar}`}
                    style={{
                      width: `${plan.decisions.length > 0 ? (count / plan.decisions.length) * 100 : 0}%`,
                    }}
                  />
                </div>
                <p className="mt-2 text-[11px] leading-snug text-ash-dim">{bucket.why}</p>
              </button>
            );
          })}
        </div>

        {/* Filtered list */}
        <div className="mt-6">
          <div className="flex items-center justify-between gap-3">
            <span className="label-mono">
              {BUCKETS.find((b) => b.id === selected)?.label}
            </span>
            <span className="font-mono-num text-[11px] text-ash-dim">
              {visible.length} decision{visible.length === 1 ? '' : 's'}
            </span>
          </div>

          {visible.length === 0 ? (
            <div className="mt-3 rounded-lg border border-dashed border-hairline px-4 py-8 text-center">
              <p className="text-[13px] text-ash">
                No work landed in this category for the current plan.
              </p>
              <p className="mt-1.5 text-[11.5px] text-ash-dim">
                The compiler re-prices every task whenever the forecast or the task
                list changes. Shrink the window — apply a degraded profile in The
                Problem above — and work migrates into this bucket.
              </p>
            </div>
          ) : (
            <ul className="mt-3 space-y-3">
              {visible.map((decision) => {
                const task = taskById.get(decision.taskId);
                const meta = bucketMeta(decision.bucket);
                return (
                  <li
                    key={decision.taskId}
                    className="rounded-xl border border-hairline bg-graphite-2/70 p-4"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono-num text-[12px] font-semibold text-warmgrey">
                            {decision.taskId}
                          </span>
                          <span className={`rounded-sm border px-1.5 py-0.5 font-mono-num text-[9.5px] tracking-[0.1em] ${meta.chip}`}>
                            {decision.bucket.replace('_', ' ')}
                          </span>
                          <span className="font-mono-num text-[10.5px] text-ash-dim">
                            {ACTION_LABEL[decision.action]}
                          </span>
                        </div>
                        <h3 className="mt-1.5 font-display text-[14px] font-semibold text-warmgrey">
                          {task?.name ?? decision.taskId}
                        </h3>
                      </div>

                      <div className="flex shrink-0 gap-4 font-mono-num text-[11px]">
                        <Figure label="Est. total" value={sec(decision.estimatedTotalMs)} />
                        <Figure label="Transfer" value={sec(decision.estimatedTransferMs)} />
                        <Figure label="Loss" value={`${decision.lossScore}`} tone="text-ochre" />
                      </div>
                    </div>

                    <p className="mt-2.5 max-w-[86ch] text-[12.5px] leading-relaxed text-ash">
                      {decision.explanation}
                    </p>

                    {decision.unsafeReason && (
                      <p className="mt-2 flex items-start gap-1.5 text-[12px] leading-relaxed text-clay">
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        {decision.unsafeReason}
                      </p>
                    )}

                    {/* Real dependency edges from the evaluated task graph */}
                    {(task && task.dependencies.length > 0) || decision.blockedBy.length > 0 ? (
                      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-hairline pt-3">
                        <span className="flex items-center gap-1.5 font-mono-num text-[10px] uppercase tracking-[0.12em] text-ash-dim">
                          <GitBranch className="h-3 w-3" aria-hidden="true" />
                          Depends on
                        </span>
                        <span className="flex flex-wrap gap-1.5">
                          {task?.dependencies.map((dep) => (
                            <span
                              key={dep}
                              className="rounded-sm border border-hairline bg-graphite px-1.5 py-0.5 font-mono-num text-[10.5px] text-ash"
                            >
                              {dep}
                            </span>
                          ))}
                          {decision.blockedBy.map((dep) => (
                            <span
                              key={`blocked-${dep}`}
                              className="rounded-sm border border-clay/40 bg-clay/10 px-1.5 py-0.5 font-mono-num text-[10.5px] text-clay"
                              title="Currently blocking this decision"
                            >
                              {dep}
                            </span>
                          ))}
                          {task && task.dependencies.length === 0 && decision.blockedBy.length === 0 && (
                            <span className="font-mono-num text-[10.5px] text-ash-deep">none</span>
                          )}
                        </span>
                        <span className="ml-auto font-mono-num text-[10.5px] text-ash-dim">
                          {decision.fitsWindow ? 'fits window' : 'exceeds window'} · budget used{' '}
                          {sec(decision.cumulativeBudgetUsedMs)}
                        </span>
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>

      {/* ---- Plan integrity ---------------------------------------- */}
      <div className="grid gap-6 border-t border-hairline pt-8 lg:grid-cols-3">
        <div>
          <span className="label-mono">Dependency graph</span>
          <div className="mt-3 flex items-start gap-2.5">
            {plan.dag.valid ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-sage" aria-hidden="true" />
            ) : (
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-clay" aria-hidden="true" />
            )}
            <div>
              <p className="text-[13px] text-warmgrey">
                {plan.dag.valid
                  ? 'Acyclic and fully resolvable'
                  : plan.dag.hasCycle
                    ? 'Cycle detected — order is undefined'
                    : 'Unresolved dependencies present'}
              </p>
              <p className="mt-1 font-mono-num text-[11px] text-ash-dim">
                {plan.dag.topologicalOrder.length} tasks ordered
                {plan.dag.blockedTaskIds.length > 0 &&
                  ` · ${plan.dag.blockedTaskIds.length} blocked`}
              </p>
            </div>
          </div>
        </div>

        <div>
          <span className="label-mono">Model loss at risk</span>
          <div className="mt-3 flex items-start gap-2.5">
            <Layers className="mt-0.5 h-4 w-4 shrink-0 text-mint" aria-hidden="true" />
            <div>
              <p className="font-mono-num text-[15px] text-warmgrey">
                {plan.totalModelLossAtRisk}
                <span className="ml-1 text-[11px] text-ash-dim">
                  total · {plan.protectedOrCompletedLoss} covered
                </span>
              </p>
              <p className="mt-1 max-w-[38ch] text-[11.5px] leading-relaxed text-ash-dim">
                Deterministic model-generated scores, not measured real-world losses.
              </p>
            </div>
          </div>
        </div>

        <div>
          <span className="label-mono">Objective</span>
          <p className="mt-3 text-[12.5px] leading-relaxed text-ash">
            Maximise protected-or-completed loss score subject to the usable budget,
            respecting topological order and never running an unsafe operation.
          </p>
        </div>
      </div>
    </div>
  );
});

function Budget({ label, value, tone = 'text-warmgrey' }: { label: string; value: string; tone?: string }) {
  return (
    <div>
      <dt className="label-mono">{label}</dt>
      <dd className={`mt-1.5 font-mono-num text-[15px] ${tone}`}>{value}</dd>
    </div>
  );
}

function Figure({ label, value, tone = 'text-warmgrey' }: { label: string; value: string; tone?: string }) {
  return (
    <span className="text-right">
      <span className="block text-[9.5px] uppercase tracking-[0.1em] text-ash-deep">{label}</span>
      <span className={`block ${tone}`}>{value}</span>
    </span>
  );
}
