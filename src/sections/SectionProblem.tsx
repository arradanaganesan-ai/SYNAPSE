import { memo, useMemo } from 'react';
import { Ban, Play, Radio, Activity } from 'lucide-react';
import { NETWORK_PROFILES } from '@/engine/networkSimulator';
import { SourceBadge } from '@/components/ui/SourceBadge';
import { Stat } from '@/components/ui/Stat';
import { Rule } from '@/components/ui/Rule';
import type {
  NetworkProfileId,
  NetworkSimulatorState,
  NetworkTelemetrySample,
  OutageStage,
  TaskStatus,
  WorkTask,
} from '@/types/synapse';

interface SectionProblemProps {
  simulator: NetworkSimulatorState;
  telemetry: NetworkTelemetrySample | undefined;
  tasks: WorkTask[];
  onToggleMode: (enabled: boolean) => void;
  onApplyProfile: (profile: NetworkProfileId) => void;
  onTriggerOutage: (durationSec: number, autoReconnectAfterSec: number | null) => void;
  onCancelOutage: () => void;
}

/**
 * The six `OutageStage` states, in the order the engine walks them.
 *
 * Every line describes a mechanism that exists in the codebase — the compiler's
 * buckets, atomic checkpoints in IndexedDB, idempotency-keyed replay — not a
 * measured outcome. Nothing here is a claim about how much work survives.
 */
const STAGES: {
  id: OutageStage;
  label: string;
  connectivity: string;
  work: string;
  tick: string;
  /** Text colour used when this stage is the current one. */
  text: string;
  border: string;
}[] = [
  {
    id: 'idle',
    label: 'Idle',
    connectivity: 'Link clean. No ramp running.',
    work: 'Work executes on schedule. Nothing has been queued for protection yet.',
    tick: 'bg-sage',
    text: 'text-sage',
    border: 'border-sage/60',
  },
  {
    id: 'warning',
    label: 'Warning',
    connectivity: 'EWMA and trend-slope start moving.',
    work: 'The forecaster raises a warning and the compiler opens an outage budget.',
    tick: 'bg-mint',
    text: 'text-mint',
    border: 'border-mint/60',
  },
  {
    id: 'degrading',
    label: 'Degrading',
    connectivity: 'Latency and failure rate climbing.',
    work: 'Complete-what-fits begins. Everything else is priced against the window.',
    tick: 'bg-ochre',
    text: 'text-ochre',
    border: 'border-ochre/60',
  },
  {
    id: 'critical',
    label: 'Critical',
    connectivity: 'The usable window is closing.',
    work: 'Remaining work is checkpointed locally. Unsafe operations are blocked.',
    tick: 'bg-ochre-hi',
    text: 'text-ochre-hi',
    border: 'border-ochre-hi/60',
  },
  {
    id: 'disconnected',
    label: 'Disconnected',
    connectivity: 'No upstream path at all.',
    work: 'Nothing leaves the device. Work is held under atomic checkpoints in IndexedDB.',
    tick: 'bg-clay',
    text: 'text-clay',
    border: 'border-clay/70',
  },
  {
    id: 'recovering',
    label: 'Recovering',
    connectivity: 'Handshake re-acquiring the link.',
    work: 'Idempotency-keyed operations replay; duplicates suppressed, acknowledgements verified.',
    tick: 'bg-sage',
    text: 'text-sage',
    border: 'border-sage/60',
  },
];

const PROFILE_ORDER: NetworkProfileId[] = [
  'normal',
  'high-latency',
  'low-bandwidth',
  'packet-loss',
  'disconnected',
  'reconnecting',
];

/** Real task states, ordered from in-flight to unsafe. */
const TASK_STATUSES: { id: TaskStatus; label: string; bar: string; text: string }[] = [
  { id: 'executing', label: 'Executing', bar: 'bg-mint', text: 'text-mint' },
  { id: 'queued', label: 'Queued', bar: 'bg-ash-deep', text: 'text-ash' },
  { id: 'protected', label: 'Protected', bar: 'bg-sage', text: 'text-sage' },
  { id: 'deferred', label: 'Deferred', bar: 'bg-ash', text: 'text-ash' },
  { id: 'blocked', label: 'Blocked', bar: 'bg-clay', text: 'text-clay' },
  { id: 'synced', label: 'Synced', bar: 'bg-warmgrey', text: 'text-warmgrey' },
  { id: 'failed', label: 'Failed', bar: 'bg-clay-hi', text: 'text-clay-hi' },
];

function formatKbps(kbps: number): string {
  if (kbps >= 1000) return `${(kbps / 1000).toFixed(1)}k`;
  return `${Math.round(kbps)}`;
}

/**
 * Section 02 — The Problem.
 *
 * A degradation timeline built from the live `OutageStage`, plus the real
 * distribution of work across task states. Every control is click-driven: the
 * ramp, the profile and the mode switch all require an explicit gesture, and
 * this component registers no effect that could fire on scroll.
 */
export const SectionProblem = memo(function SectionProblem({
  simulator,
  telemetry,
  tasks,
  onToggleMode,
  onApplyProfile,
  onTriggerOutage,
  onCancelOutage,
}: SectionProblemProps) {
  const sched = simulator.scheduledOutage;

  const distribution = useMemo(() => {
    const counts = new Map<TaskStatus, number>();
    for (const task of tasks) counts.set(task.status, (counts.get(task.status) ?? 0) + 1);
    return TASK_STATUSES.map((entry) => ({
      ...entry,
      count: counts.get(entry.id) ?? 0,
    })).filter((entry) => entry.count > 0);
  }, [tasks]);

  const total = tasks.length;
  const unsafe =
    (distribution.find((d) => d.id === 'blocked')?.count ?? 0) +
    (distribution.find((d) => d.id === 'failed')?.count ?? 0);
  const safe =
    (distribution.find((d) => d.id === 'protected')?.count ?? 0) +
    (distribution.find((d) => d.id === 'synced')?.count ?? 0);

  const source = telemetry?.source ?? 'live';
  const profileCfg = NETWORK_PROFILES[simulator.profile];

  return (
    <div className="mt-12 space-y-14">
      {/* ---- Narrative + live instrument readout -------------------- */}
      <div className="grid gap-10 lg:grid-cols-12 lg:gap-10">
        <div className="lg:col-span-5">
          <p className="max-w-[46ch] text-[15px] leading-[1.75] text-ash">
            Network failure is rarely a single event. It is a ramp: a link that
            was fine four seconds ago starts adding latency, then drops requests,
            then stops answering entirely. By the moment you notice, the work you
            had open has already been exposed for the whole descent.
          </p>
          <p className="mt-5 max-w-[46ch] text-[15px] leading-[1.75] text-ash">
            SYNAPSE watches that ramp while it is still arithmetic — before the
            disconnect — and moves unfinished work somewhere safer. The six states
            below are the engine&apos;s own{' '}
            <span className="font-mono-num text-[13px] text-warmgrey">
              OutageStage
            </span>{' '}
            values, in the order they occur.
          </p>

          <div className="mt-7 flex flex-wrap items-center gap-2">
            <SourceBadge source={source} />
            <span className="label-mono">
              {simulator.enabled
                ? `Simulated · ${profileCfg.shortLabel}`
                : 'Live browser probe'}
            </span>
          </div>
        </div>

        <div className="lg:col-span-7">
          <div className="well rounded-2xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="label-mono">Link condition</span>
              <span
                className={`font-mono-num text-[11px] uppercase tracking-[0.14em] ${
                  sched.active ? 'text-clay' : simulator.enabled ? 'text-ochre' : 'text-sage'
                }`}
              >
                {sched.active
                  ? `Ramp · ${sched.stage}`
                  : simulator.enabled
                    ? `Profile · ${profileCfg.shortLabel}`
                    : 'Uninterrupted'}
              </span>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
              <Stat
                label="Latency"
                value={telemetry ? Math.round(telemetry.latencyMs) : '—'}
                unit="ms"
                tone={
                  !telemetry || !telemetry.online
                    ? 'clay'
                    : telemetry.latencyMs > 300
                      ? 'ochre'
                      : 'mint'
                }
              />
              <Stat
                label="Failure rate"
                value={telemetry ? Math.round(telemetry.failureRate * 100) : '—'}
                unit="%"
                tone={
                  !telemetry || telemetry.failureRate >= 0.3
                    ? 'clay'
                    : telemetry.failureRate > 0.05
                      ? 'ochre'
                      : 'mint'
                }
              />
              <Stat
                label="Throughput"
                value={telemetry ? formatKbps(telemetry.throughputKbps) : '—'}
                unit="Kbps"
                tone={telemetry && telemetry.throughputKbps < 500 ? 'ochre' : 'default'}
              />
              <Stat
                label="Jitter"
                value={telemetry ? Math.round(telemetry.jitterMs) : '—'}
                unit="ms"
                tone="ash"
              />
            </div>

            <p className="mt-4 border-t border-hairline pt-3 text-[11px] leading-relaxed text-ash-dim">
              {telemetry
                ? `Sample "${telemetry.label}" · ${
                    source === 'simulated'
                      ? 'generated by the outage simulator, not a real-world RF measurement'
                      : 'measured from this browser\'s connectivity probe'
                  }`
                : 'Awaiting the first sample.'}
            </p>
          </div>
        </div>
      </div>

      {/* ---- Degradation timeline ------------------------------------ */}
      <div>
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <span className="label-mono">Degradation timeline</span>
          <span className="font-mono-num text-[11px] text-ash-dim">
            {!sched.active
              ? 'No ramp running — showing the full sequence'
              : sched.stage === 'disconnected'
                ? 'Link lost — work is held locally'
                : sched.stage === 'recovering'
                  ? 'Handshake in progress'
                  : `Ramp active · ${sched.remainingSec}s to disconnect`}
          </span>
        </div>

        <ol className="mt-5 grid gap-x-5 gap-y-7 sm:grid-cols-2 lg:grid-cols-6 lg:gap-x-4">
          {STAGES.map((stage, i) => {
            const current = sched.active && sched.stage === stage.id;
            return (
              <li key={stage.id} className="relative">
                <div className="flex items-center gap-2">
                  <span
                    aria-hidden="true"
                    className={`h-2 w-2 shrink-0 rounded-full ${stage.tick} ${
                      current ? 'ring-2 ring-current ring-offset-2 ring-offset-graphite-2' : ''
                    }`}
                  />
                  <span
                    aria-hidden="true"
                    className={`h-px flex-1 bg-hairline ${
                      i === STAGES.length - 1 ? 'lg:opacity-0' : ''
                    }`}
                  />
                </div>

                <div
                  className={`mt-3 rounded-lg border px-2.5 py-2 ${
                    current ? `${stage.border} bg-graphite-2` : 'border-transparent'
                  }`}
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <span
                      className={`font-display text-[13px] font-semibold ${
                        current ? stage.text : 'text-warmgrey'
                      }`}
                    >
                      {stage.label}
                    </span>
                    <span className="font-mono-num text-[10px] text-ash-dim">
                      {String(i + 1).padStart(2, '0')}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] leading-snug text-ash">
                    {stage.connectivity}
                  </p>
                </div>

                <p className="mt-2 pl-0.5 text-[11.5px] leading-relaxed text-ash-dim">
                  {stage.work}
                </p>

                {current && (
                  <span className="mt-2 inline-block font-mono-num text-[10px] uppercase tracking-[0.14em] text-mint">
                    ◀ Current stage
                  </span>
                )}
              </li>
            );
          })}
        </ol>
      </div>

      {/* ---- Explicit controls --------------------------------------- */}
      <div className="panel rounded-2xl p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-display text-[15px] font-semibold text-warmgrey">
                Drive the simulator
              </h3>
              <span
                className={`rounded-full border px-2 py-0.5 font-mono-num text-[10px] uppercase ${
                  simulator.enabled
                    ? 'border-ochre/40 bg-ochre/15 text-ochre'
                    : 'border-sage/35 bg-sage/15 text-sage'
                }`}
              >
                {simulator.enabled ? 'Simulated active' : 'Live browser mode'}
              </span>
            </div>
            <p className="mt-1.5 max-w-[62ch] text-[12.5px] leading-relaxed text-ash">
              Nothing below runs on its own. Every state change on this page
              starts with a click, and every value it produces is tagged{' '}
              <span className="font-mono-num text-[11px] text-ochre">SIMULATED</span>{' '}
              until you switch back to live probes.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onToggleMode(!simulator.enabled)}
              className="flex items-center gap-1.5 rounded-sm border border-hairline-strong bg-transparent px-3 py-2 font-display text-[12px] font-medium text-warmgrey transition-colors hover:border-mint-dim"
            >
              {simulator.enabled ? (
                <>
                  <Radio className="h-3.5 w-3.5" aria-hidden="true" />
                  Use live probes
                </>
              ) : (
                <>
                  <Activity className="h-3.5 w-3.5" aria-hidden="true" />
                  Enable simulator
                </>
              )}
            </button>

            {sched.active ? (
              <button
                type="button"
                onClick={onCancelOutage}
                className="flex items-center gap-1.5 rounded-sm border border-clay/50 bg-clay/12 px-3 py-2 font-display text-[12px] font-medium text-clay transition-colors hover:bg-clay/20"
              >
                <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                Cancel sequence
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onTriggerOutage(15, sched.autoReconnectAfterSec)}
                className="flex items-center gap-1.5 rounded-sm bg-mint px-3.5 py-2 font-display text-[12px] font-medium text-obsidian transition-colors hover:bg-mint-hi"
              >
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                Run 15-second outage ramp
              </button>
            )}
          </div>
        </div>

        {sched.active && (
          <div className="mt-4 rounded-lg border border-clay/30 bg-clay/8 px-3.5 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2 font-mono-num text-[11px]">
              <span className="uppercase tracking-[0.14em] text-clay">
                Simulated scenario in progress — stage {sched.stage}
              </span>
              <span className="text-ash">
                {sched.stage === 'disconnected'
                  ? `Offline ${sched.offlineElapsedSec}s`
                  : sched.stage === 'recovering'
                    ? 'Handshake restoring…'
                    : `${sched.remainingSec}s remaining of ${sched.totalDurationSec}s`}
              </span>
            </div>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-graphite">
              <div
                className={`h-full transition-all duration-500 ${
                  sched.stage === 'disconnected'
                    ? 'bg-clay'
                    : sched.stage === 'recovering'
                      ? 'bg-sage'
                      : sched.stage === 'critical'
                        ? 'bg-ochre-hi'
                        : 'bg-mint'
                }`}
                style={{
                  width: `${
                    sched.stage === 'disconnected'
                      ? 100
                      : Math.max(6, 100 - Math.round((sched.remainingSec / Math.max(1, sched.totalDurationSec)) * 100))
                  }%`,
                }}
              />
            </div>
          </div>
        )}

        <Rule label="Inject a condition profile" className="mt-5" />

        <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
          {PROFILE_ORDER.map((id) => {
            const cfg = NETWORK_PROFILES[id];
            const selected =
              simulator.enabled && simulator.profile === id && !sched.active;
            return (
              <button
                key={id}
                type="button"
                onClick={() => onApplyProfile(id)}
                title={cfg.description}
                aria-pressed={selected}
                className={`rounded-lg border p-3 text-left transition-colors ${
                  selected
                    ? 'border-mint/60 bg-mint/15'
                    : 'border-hairline bg-graphite-2/60 hover:border-hairline-strong hover:bg-graphite/70'
                }`}
              >
                <span className="block text-[12px] font-semibold text-warmgrey">
                  {cfg.shortLabel}
                </span>
                <span className="mt-1 block font-mono-num text-[10px] text-ash-dim">
                  {cfg.online
                    ? `${cfg.baseLatencyMs}ms · ${Math.round(cfg.baseFailureRate * 100)}% err`
                    : '0 Kbps · offline'}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* ---- Real work distribution ---------------------------------- */}
      <div>
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <span className="label-mono">Unfinished work, by state</span>
          <span className="font-mono-num text-[11px] text-ash-dim">
            {total} tasks · {safe} safe · {unsafe} unsafe
          </span>
        </div>

        {total === 0 ? (
          <p className="mt-4 text-[13px] text-ash-dim">No tasks in the workspace.</p>
        ) : (
          <>
            <div
              className="mt-4 flex h-3 w-full overflow-hidden rounded-full bg-graphite"
              role="img"
              aria-label={`Task distribution: ${distribution
                .map((d) => `${d.count} ${d.label.toLowerCase()}`)
                .join(', ')}`}
            >
              {distribution.map((d) => (
                <span
                  key={d.id}
                  className={`h-full ${d.bar}`}
                  style={{ width: `${(d.count / total) * 100}%` }}
                  title={`${d.label}: ${d.count}`}
                />
              ))}
            </div>

            <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-2.5 sm:grid-cols-3 lg:grid-cols-4">
              {distribution.map((d) => (
                <div
                  key={d.id}
                  className="flex items-center justify-between gap-3 border-b border-hairline pb-2"
                >
                  <dt className="flex items-center gap-2 text-[12px] text-ash">
                    <span
                      aria-hidden="true"
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${d.bar}`}
                    />
                    {d.label}
                  </dt>
                  <dd className={`font-mono-num text-[13px] ${d.text}`}>{d.count}</dd>
                </div>
              ))}
            </dl>

            <p className="mt-4 max-w-[74ch] text-[11.5px] leading-relaxed text-ash-dim">
              Counts are read directly from the engine&apos;s evaluated task queue —
              the same list the Outage-Window Compiler prices. They change only when
              you act on the workspace; scrolling this page does nothing to them.
            </p>
          </>
        )}
      </div>
    </div>
  );
});
