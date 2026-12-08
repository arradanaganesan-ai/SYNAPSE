import { memo, useMemo, useState } from 'react';
import { Download, History, Play, RotateCcw } from 'lucide-react';
import {
  BENCHMARK_SCENARIOS,
  BENCHMARK_WORKLOADS,
  runBenchmarkExperiment,
} from '@/engine/benchmarkEngine';
import { exportBenchmarkCsv, exportBenchmarkJson } from '@/engine/benchmarkMetrics';
import { SourceBadge } from '@/components/ui/SourceBadge';
import { Rule } from '@/components/ui/Rule';
import type {
  BenchmarkExperimentRun,
  BenchmarkModeId,
  BenchmarkScenarioId,
  BenchmarkWorkloadId,
  MetricSummaryStats,
  ModeAggregateSummary,
} from '@/types/synapse';

interface SectionBenchmarkProps {
  activeRun: BenchmarkExperimentRun | null;
  runHistory: BenchmarkExperimentRun[];
  onRunCompleted: (run: BenchmarkExperimentRun) => void;
  onSelectRun: (runId: string) => void;
  onResetRuns: () => void;
}

const MODE_META: {
  id: BenchmarkModeId;
  title: string;
  short: string;
  subtitle: string;
  bar: string;
  text: string;
}[] = [  {
    id: 'baseline',
    title: 'Mode 1 — Baseline',
    short: 'Baseline',
    subtitle: 'FIFO execution, zero prediction, zero proactive checkpoints, blind retry.',
    bar: 'bg-ash-deep',
    text: 'text-ash',
  },
  {
    id: 'reactive',
    title: 'Mode 2 — Reactive',
    short: 'Reactive',
    subtitle: 'Reacts only after degradation hits; late checkpoints and keyed recovery.',
    bar: 'bg-ochre',
    text: 'text-ochre',
  },
  {
    id: 'synapse',
    title: 'Mode 3 — SYNAPSE Predictive',
    short: 'SYNAPSE',
    subtitle: 'EWMA + OLS forecast, Outage-Window Compiler, atomic checkpoints, verified recovery.',
    bar: 'bg-mint',
    text: 'text-mint',
  },
];

/** Metric keys only — `ModeAggregateSummary` also carries its own `mode` tag. */
type AggregateKey = Exclude<keyof ModeAggregateSummary, 'mode'>;

/** Headline metrics drawn as grouped bars. Units are applied when formatting. */
const BAR_METRICS: { key: AggregateKey; label: string; unit: string; pct?: boolean }[] = [
  { key: 'workPreservedPct', label: 'Work preserved', unit: '%', pct: true },
  { key: 'criticalCompleted', label: 'Critical completed before outage', unit: '' },
  { key: 'operationsRecovered', label: 'Operations recovered', unit: '' },
  { key: 'duplicateOperationsOccurred', label: 'Duplicate operations occurred', unit: '' },
  { key: 'checkpointOverheadMs', label: 'Checkpoint overhead', unit: 'ms' },
];

/** Every statistic the engine publishes, one row each. */
const STAT_ROWS: { key: AggregateKey; label: string; unit: string }[] = [
  { key: 'workPreservedPct', label: 'Work preserved', unit: '%' },
  { key: 'criticalCompleted', label: 'Critical tasks completed before outage', unit: '' },
  { key: 'operationsRecovered', label: 'Operations recovered', unit: '' },
  { key: 'tasksLostOrInterrupted', label: 'Tasks lost or interrupted', unit: '' },
  { key: 'duplicatesPrevented', label: 'Duplicates prevented', unit: '' },
  { key: 'duplicateOperationsOccurred', label: 'Duplicate operations occurred', unit: '' },
  { key: 'recoveryTimeMs', label: 'Recovery time', unit: 'ms' },
  { key: 'checkpointOverheadMs', label: 'Checkpoint overhead', unit: 'ms' },
  { key: 'dataTransferredKb', label: 'Data transferred', unit: 'KB' },
  { key: 'totalExecutionTimeMs', label: 'Total execution time', unit: 'ms' },
  { key: 'predictionPrecision', label: 'Prediction precision', unit: '%' },
  { key: 'predictionRecall', label: 'Prediction recall', unit: '%' },
  { key: 'falseAlarmRate', label: 'False alarm rate', unit: '%' },
  { key: 'avgWarningLeadTimeSec', label: 'Average warning lead time', unit: 's' },
];

function fmt(value: number | null, unit = '', pct = false): string {
  if (value === null) return '—';
  if (pct) return `${Math.round(value)}%`;
  const rounded = Number.isInteger(value) ? String(value) : value.toFixed(1);
  return `${rounded}${unit}`;
}

function fmtStat(stat: MetricSummaryStats, unit = '', pct = false): string {
  if (stat.mean === null) return '—';
  const base = fmt(stat.mean, unit, pct);
  if (stat.sampleSize <= 1) return base;
  if (stat.ci95HalfWidth !== null) {
    return `${base} ± ${fmt(stat.ci95HalfWidth, unit, pct)}`;
  }
  return base;
}

function downloadFile(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

/**
 * Section 06 — Benchmark Lab.
 *
 * A compact runner over the same seeded engine the full lab uses. Results are
 * rendered only from an actual `runBenchmarkExperiment` output; nothing on this
 * page is pre-filled, and every figure carries the SIMULATED provenance badge
 * because the traces are generated, not measured.
 */
export const SectionBenchmark = memo(function SectionBenchmark({
  activeRun,
  runHistory,
  onRunCompleted,
  onSelectRun,
  onResetRuns,
}: SectionBenchmarkProps) {
  const [scenarioId, setScenarioId] = useState<BenchmarkScenarioId>('gradual-outage');
  const [workloadId, setWorkloadId] = useState<BenchmarkWorkloadId>('fieldkit-mixed');
  const [trialCount, setTrialCount] = useState(5);
  const [baseSeed, setBaseSeed] = useState(202604);

  const scenario =
    BENCHMARK_SCENARIOS.find((s) => s.id === scenarioId) ?? BENCHMARK_SCENARIOS[0];
  const workload =
    BENCHMARK_WORKLOADS.find((w) => w.id === workloadId) ?? BENCHMARK_WORKLOADS[0];

  const handleRun = () => {
    const run = runBenchmarkExperiment({ scenarioId, workloadId, baseSeed, trialCount });
    onRunCompleted(run);
  };

  const barMax = useMemo(() => {
    if (!activeRun) return 1;
    let max = 1;
    for (const metric of BAR_METRICS) {
      for (const mode of MODE_META) {
        const value = activeRun.aggregates[mode.id][metric.key].mean;
        if (typeof value === 'number' && value > max) max = value;
      }
    }
    return max;
  }, [activeRun]);

  return (
    <div className="mt-12 space-y-12">
      {/* ---- Configuration ------------------------------------------- */}
      <div className="grid gap-10 lg:grid-cols-12 lg:gap-10">
        <div className="lg:col-span-5">
          <p className="max-w-[44ch] text-[14.5px] leading-[1.75] text-ash">
            Three execution strategies, one seeded network trace, identical
            workloads. Because the trace is generated from a seed, every trial is
            reproducible — you can run the same experiment tomorrow and get the
            same numbers, then change one variable and see what it costs.
          </p>
          <p className="mt-4 max-w-[44ch] text-[14.5px] leading-[1.75] text-ash">
            The comparison is deliberately unflattering to SYNAPSE in places.
            The noisy-link scenario has no outage at all, which means the
            predictive mode pays checkpoint overhead for a warning that never
            arrives. Those runs are kept.
          </p>

          <div className="mt-6 flex flex-wrap items-center gap-2">
            <SourceBadge source="simulated" />
            <span className="label-mono">Seeded traces · generated, not measured</span>
          </div>

          <Rule label="Scenario" className="mt-7" />
          <div className="mt-3 space-y-3">
            <div>
              <h3 className="font-display text-[14px] font-semibold text-warmgrey">
                {scenario.label}
              </h3>
              <p className="mt-1 max-w-[46ch] text-[12.5px] leading-relaxed text-ash">
                {scenario.description}
              </p>
              <p className="mt-1 font-mono-num text-[11px] text-ash-dim">
                duration {scenario.durationSec}s
              </p>
            </div>
            <div className="border-t border-hairline pt-3">
              <h3 className="font-display text-[14px] font-semibold text-warmgrey">
                {workload.label}
              </h3>
              <p className="mt-1 max-w-[46ch] text-[12.5px] leading-relaxed text-ash">
                {workload.description}
              </p>
            </div>
          </div>
        </div>

        <div className="lg:col-span-7">
          <div className="well rounded-2xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="label-mono">Experiment configuration</span>
              <span className="font-mono-num text-[11px] text-ash-dim">
                3 modes × {trialCount} trial{trialCount === 1 ? '' : 's'}
              </span>
            </div>

            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <label className="block">
                <span className="label-mono">Scenario</span>
                <select
                  value={scenarioId}
                  onChange={(e) => setScenarioId(e.target.value as BenchmarkScenarioId)}
                  className="mt-1.5 w-full rounded-sm border border-hairline bg-graphite px-3 py-2 text-[13px] text-warmgrey outline-none focus:border-mint/60"
                >
                  {BENCHMARK_SCENARIOS.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block">
                <span className="label-mono">Workload</span>
                <select
                  value={workloadId}
                  onChange={(e) => setWorkloadId(e.target.value as BenchmarkWorkloadId)}
                  className="mt-1.5 w-full rounded-sm border border-hairline bg-graphite px-3 py-2 text-[13px] text-warmgrey outline-none focus:border-mint/60"
                >
                  {BENCHMARK_WORKLOADS.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.label}
                    </option>
                  ))}
                </select>
              </label>

              <fieldset className="block">
                <legend className="label-mono">Trials</legend>
                <div className="mt-1.5 flex gap-1.5">
                  {[3, 5, 10].map((n) => (
                    <button
                      key={n}
                      type="button"
                      aria-pressed={trialCount === n}
                      onClick={() => setTrialCount(n)}
                      className={`flex-1 rounded-sm border px-2 py-2 font-mono-num text-[13px] transition-colors ${
                        trialCount === n
                          ? 'border-mint/55 bg-mint/12 text-mint'
                          : 'border-hairline bg-graphite text-ash hover:border-hairline-strong'
                      }`}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              </fieldset>

              <label className="block">
                <span className="label-mono">Base seed</span>
                <input
                  type="number"
                  value={baseSeed}
                  onChange={(e) => setBaseSeed(Number(e.target.value))}
                  className="mt-1.5 w-full rounded-sm border border-hairline bg-graphite px-3 py-2 font-mono-num text-[13px] text-warmgrey outline-none focus:border-mint/60"
                />
              </label>
            </div>

            <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-hairline pt-4">
              <button
                type="button"
                onClick={handleRun}
                className="inline-flex items-center justify-center gap-2 rounded-sm bg-mint px-5 py-2.5 font-display text-[13px] font-medium text-obsidian transition-colors hover:bg-mint-hi"
              >
                <Play className="h-4 w-4" aria-hidden="true" />
                Run benchmark
              </button>

              {activeRun && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      downloadFile(
                        `synapse-benchmark-${activeRun.runId}.csv`,
                        exportBenchmarkCsv(activeRun),
                        'text/csv;charset=utf-8',
                      )
                    }
                    className="inline-flex items-center justify-center gap-2 rounded-sm border border-hairline-strong bg-transparent px-4 py-2.5 font-display text-[13px] font-medium text-warmgrey transition-colors hover:border-mint-dim"
                  >
                    <Download className="h-4 w-4" aria-hidden="true" />
                    Export CSV
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      downloadFile(
                        `synapse-benchmark-${activeRun.runId}.json`,
                        exportBenchmarkJson(activeRun),
                        'application/json;charset=utf-8',
                      )
                    }
                    className="inline-flex items-center justify-center gap-2 rounded-sm border border-hairline-strong bg-transparent px-4 py-2.5 font-display text-[13px] font-medium text-warmgrey transition-colors hover:border-mint-dim"
                  >
                    <Download className="h-4 w-4" aria-hidden="true" />
                    Export JSON
                  </button>
                  <button
                    type="button"
                    onClick={onResetRuns}
                    className="inline-flex items-center justify-center gap-2 rounded-sm px-3 py-2.5 font-display text-[13px] font-medium text-ash transition-colors hover:text-warmgrey"
                  >
                    <RotateCcw className="h-4 w-4" aria-hidden="true" />
                    Reset
                  </button>
                </>
              )}
            </div>
          </div>

          {/* History */}
          {runHistory.length > 0 && (
            <div className="mt-4 rounded-xl border border-hairline bg-graphite-2/60 p-4">
              <div className="flex items-center gap-2">
                <History className="h-3.5 w-3.5 text-ash" aria-hidden="true" />
                <span className="label-mono">Experiment history</span>
                <span className="font-mono-num text-[11px] text-ash-dim">
                  {runHistory.length} run{runHistory.length === 1 ? '' : 's'}
                </span>
              </div>
              <ul className="mt-3 flex flex-wrap gap-2">
                {runHistory.map((run) => (
                  <li key={run.runId}>
                    <button
                      type="button"
                      onClick={() => onSelectRun(run.runId)}
                      aria-pressed={activeRun?.runId === run.runId}
                      className={`rounded-sm border px-2.5 py-1.5 text-left font-mono-num text-[10.5px] transition-colors ${
                        activeRun?.runId === run.runId
                          ? 'border-mint/55 bg-mint/12 text-mint'
                          : 'border-hairline bg-graphite text-ash hover:border-hairline-strong'
                      }`}
                    >
                      {new Date(run.executedAt).toLocaleTimeString('en-GB', { hour12: false })}
                      <span className="ml-2 text-ash-dim">
                        {run.scenarioId} · n{run.trialCount}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>

      {/* ---- Results -------------------------------------------------- */}
      {!activeRun ? (
        <div className="rounded-xl border border-dashed border-hairline px-6 py-14 text-center">
          <p className="display text-h3 text-warmgrey">No benchmark run yet</p>
          <p className="mx-auto mt-3 max-w-[52ch] text-[13.5px] leading-relaxed text-ash">
            Results appear only after an actual seeded run. Nothing on this page is
            pre-filled, and no figure is shown until the engine has produced it.
          </p>
        </div>
      ) : (
        <div className="space-y-10">
          {/* Run header */}
          <div className="flex flex-wrap items-end justify-between gap-4 border-t border-hairline pt-6">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <SourceBadge source="simulated" />
                <span className="label-mono">
                  {activeRun.isSimulated ? 'Simulated benchmark result' : 'Result'}
                </span>
              </div>
              <h3 className="display mt-3 text-h3 text-warmgrey">
                {BENCHMARK_SCENARIOS.find((s) => s.id === activeRun.scenarioId)?.label ??
                  activeRun.scenarioId}
              </h3>
              <p className="mt-1.5 font-mono-num text-[11.5px] text-ash-dim">
                {BENCHMARK_WORKLOADS.find((w) => w.id === activeRun.workloadId)?.label ??
                  activeRun.workloadId}{' '}
                · seed {activeRun.baseSeed} · {activeRun.trialCount} trial
                {activeRun.trialCount === 1 ? '' : 's'} · {activeRun.durationSec}s trace ·
                executed {new Date(activeRun.executedAt).toLocaleString('en-GB', { hour12: false })}
              </p>
            </div>
            <p className="max-w-[36ch] text-[12px] leading-relaxed text-ash-dim">
              Figures are aggregates over the seeded trials, shown as mean ± 95%
              confidence half-width where more than one trial was run.
            </p>
          </div>

          {/* What each mode actually does */}
          <ul className="grid gap-x-6 gap-y-4 border-t border-hairline pt-5 sm:grid-cols-3">
            {MODE_META.map((mode) => (
              <li key={mode.id}>
                <span aria-hidden="true" className={`block h-0.5 w-8 ${mode.bar}`} />
                <div className={`mt-2.5 flex items-baseline gap-2 ${mode.text}`}>
                  <span className="font-display text-[13px] font-semibold">{mode.title}</span>
                </div>
                <p className="mt-1.5 max-w-[38ch] text-[11.5px] leading-relaxed text-ash-dim">
                  {mode.subtitle}
                </p>
              </li>
            ))}
          </ul>

          {/* Grouped bars */}
          <div>
            <span className="label-mono">Headline comparison</span>
            <div className="mt-4 space-y-5">
              {BAR_METRICS.map((metric) => (
                <div key={metric.key}>
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="text-[12.5px] text-ash">{metric.label}</span>
                    <span className="font-mono-num text-[10.5px] text-ash-deep">
                      {metric.pct ? '0–100%' : `max ${fmt(barMax, metric.unit)}`}
                    </span>
                  </div>
                  <div className="mt-2 space-y-1.5">
                    {MODE_META.map((mode) => {
                      const stat = activeRun.aggregates[mode.id][metric.key];
                      const value = stat.mean ?? 0;
                      const width = metric.pct ? value : (value / barMax) * 100;
                      return (
                        <div key={mode.id} className="flex items-center gap-3">
                          <span
                            className={`w-[74px] shrink-0 font-mono-num text-[10.5px] ${mode.text}`}
                          >
                            {mode.short}
                          </span>
                          <span className="h-3.5 flex-1 overflow-hidden rounded-sm bg-graphite">
                            <span
                              className={`block h-full ${mode.bar}`}
                              style={{ width: `${Math.max(0, Math.min(100, width))}%` }}
                            />
                          </span>
                          <span className="w-[92px] shrink-0 text-right font-mono-num text-[11.5px] text-warmgrey">
                            {fmtStat(stat, metric.unit, metric.pct)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Full statistics table */}
          <div>
            <span className="label-mono">Statistical detail</span>
            <div className="mt-3 overflow-x-auto rounded-xl border border-hairline">
              <table className="w-full min-w-[720px] border-collapse text-left">
                <caption className="sr-only">
                  Aggregate benchmark statistics by mode: mean, 95% confidence half-width,
                  standard deviation, median, minimum and maximum across trials
                </caption>
                <thead>
                  <tr className="border-b border-hairline bg-obsidian-deep/70">
                    <th scope="col" className="label-mono px-3.5 py-2.5 font-medium">Metric</th>
                    {MODE_META.map((mode) => (
                      <th
                        key={mode.id}
                        scope="col"
                        className={`label-mono px-3.5 py-2.5 font-medium ${mode.text}`}
                      >
                        {mode.short}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {STAT_ROWS.map((row) => (
                    <tr key={row.key} className="border-b border-hairline/70 last:border-0">
                      <th
                        scope="row"
                        className="px-3.5 py-2.5 text-[12.5px] font-normal text-ash"
                      >
                        {row.label}
                        {row.unit && (
                          <span className="ml-1 font-mono-num text-[10.5px] text-ash-deep">
                            ({row.unit})
                          </span>
                        )}
                      </th>
                      {MODE_META.map((mode) => {
                        const stat = activeRun.aggregates[mode.id][row.key];
                        return (
                          <td
                            key={mode.id}
                            className="px-3.5 py-2.5 font-mono-num text-[12px] text-warmgrey"
                          >
                            {fmtStat(stat, row.unit, row.unit === '%')}
                            <span className="mt-0.5 block text-[10px] text-ash-deep">
                              n={stat.sampleSize}
                              {stat.ci95HalfWidth !== null && stat.sampleSize > 1
                                ? ` · SD ${stat.stdDev === null ? '—' : stat.stdDev.toFixed(1)}`
                                : ''}
                              {stat.min !== null && stat.max !== null
                                ? ` · ${stat.min}–${stat.max}`
                                : ''}
                            </span>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Per-trial detail */}
          <div>
            <span className="label-mono">Trials</span>
            <div className="mt-3 overflow-x-auto rounded-xl border border-hairline">
              <table className="w-full min-w-[640px] border-collapse text-left">
                <caption className="sr-only">
                  Per-trial results including seed, whether an outage occurred and work
                  preserved by mode
                </caption>
                <thead>
                  <tr className="border-b border-hairline bg-obsidian-deep/70">
                    {['Trial', 'Seed', 'Outage', 'Baseline', 'Reactive', 'SYNAPSE'].map((head) => (
                      <th key={head} scope="col" className="label-mono px-3.5 py-2.5 font-medium">
                        {head}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {activeRun.trials.map((trial) => (
                    <tr key={trial.trialIndex} className="border-b border-hairline/70 last:border-0">
                      <td className="px-3.5 py-2.5 font-mono-num text-[12px] text-warmgrey">
                        #{trial.trialIndex + 1}
                      </td>
                      <td className="px-3.5 py-2.5 font-mono-num text-[12px] text-ash">
                        {trial.seed}
                      </td>
                      <td className="px-3.5 py-2.5 font-mono-num text-[11.5px]">
                        {trial.outageOccurred ? (
                          <span className="text-clay">
                            t+{trial.outageStartTickSec}s
                          </span>
                        ) : (
                          <span className="text-ash-deep">none</span>
                        )}
                      </td>
                      {MODE_META.map((mode) => (
                        <td
                          key={mode.id}
                          className="px-3.5 py-2.5 font-mono-num text-[12px] text-warmgrey"
                        >
                          {fmt(trial.modes[mode.id].workPreservedPct, '%', true)}
                          <span className="ml-1.5 text-[10px] text-ash-deep">
                            {trial.modes[mode.id].criticalTasksCompletedBeforeOutage}/
                            {trial.modes[mode.id].totalCriticalTasks} crit
                          </span>
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-3 max-w-[84ch] text-[11.5px] leading-relaxed text-ash-dim">
              Every trial is generated from the same seeded trace for all three modes, so
              the comparison is like-for-like. Work preserved, critical completion,
              recovery, duplicate prevention and overhead all come from the run — none of
              it is entered by hand.
            </p>
          </div>
        </div>
      )}
    </div>
  );
});
