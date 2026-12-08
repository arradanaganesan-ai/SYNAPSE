import { FlaskConical } from 'lucide-react';
import type {
  BenchmarkExperimentRun,
  BenchmarkModeSlot,
  DashboardTab,
} from '@/types/synapse';

interface BenchmarkPreviewPanelProps {
  onOpenLab?: (tab: DashboardTab) => void;
  latestRun?: BenchmarkExperimentRun | null;
}

const MODES: BenchmarkModeSlot[] = [
  {
    mode: 'baseline',
    label: 'Mode 1 — Baseline',
    description:
      'Conventional web app with direct submission and no proactive outage protection.',
    readyInPhase: 'Benchmark Lab',
  },
  {
    mode: 'reactive',
    label: 'Mode 2 — Reactive',
    description:
      'Retries or buffers only after requests have already failed or timed out.',
    readyInPhase: 'Benchmark Lab',
  },
  {
    mode: 'synapse',
    label: 'Mode 3 — SYNAPSE',
    description:
      'Predicts degradation window, schedules critical ops, checkpoints heavy payloads, verifies recovery.',
    readyInPhase: 'Benchmark Lab',
  },
];

export function BenchmarkPreviewPanel({
  onOpenLab,
  latestRun,
}: BenchmarkPreviewPanelProps) {
  return (
    <section className="panel rounded-2xl p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <FlaskConical className="h-4 w-4 text-mint" />
          <h2 className="font-display text-base font-semibold text-warmgrey">
            Benchmark Comparison Laboratory
          </h2>
          {latestRun && (
            <span className="rounded-full border border-ochre/40 bg-ochre/15 px-2 py-0.5 font-mono-num text-[10px] text-ochre">
              Simulated · {latestRun.scenarioId} (n={latestRun.trialCount})
            </span>
          )}
        </div>
        {onOpenLab && (
          <button
            type="button"
            onClick={() => onOpenLab('benchmark')}
            className="rounded-lg border border-mint/35 bg-mint/15 px-3 py-1 text-xs font-semibold text-mint transition hover:bg-mint/25"
          >
            Open Benchmark View
          </button>
        )}
      </div>

      <p className="mt-1 text-xs text-ash">
        {latestRun
          ? `Showing executed results from run ${latestRun.runId} (seed ${latestRun.baseSeed}).`
          : 'Experiment metrics are populated exclusively from executed benchmark trials (no hardcoded synthetic scores).'}
      </p>

      <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-3">
        {MODES.map((m) => {
          const agg = latestRun?.aggregates[m.mode];
          return (
            <div
              key={m.mode}
              className={`rounded-xl border p-3.5 ${
                m.mode === 'synapse'
                  ? 'border-mint/35 bg-mint/10'
                  : 'border-hairline bg-obsidian-deep/60'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-warmgrey">{m.label}</span>
                <span className="rounded bg-graphite-2 px-1.5 py-0.5 font-mono-num text-[10px] text-ash">
                  {agg ? `n=${latestRun?.trialCount}` : 'Awaiting Run'}
                </span>
              </div>
              <p className="mt-1.5 text-[11px] leading-relaxed text-ash">
                {m.description}
              </p>
              <div className="mt-3 grid grid-cols-2 gap-1.5 font-mono-num text-[10px] text-ash">
                <div>
                  Preserved:{' '}
                  {agg?.workPreservedPct.mean !== null && agg
                    ? `${agg.workPreservedPct.mean}%`
                    : '—'}
                </div>
                <div>
                  Duplicates:{' '}
                  {agg?.duplicateOperationsOccurred.mean !== null && agg
                    ? agg.duplicateOperationsOccurred.mean
                    : '—'}
                </div>
                <div>
                  Lead Time:{' '}
                  {agg?.avgWarningLeadTimeSec.mean !== null && agg
                    ? `${agg.avgWarningLeadTimeSec.mean}s`
                    : '—'}
                </div>
                <div>
                  Recovery:{' '}
                  {agg?.recoveryTimeMs.mean !== null && agg
                    ? `${agg.recoveryTimeMs.mean}ms`
                    : '—'}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
