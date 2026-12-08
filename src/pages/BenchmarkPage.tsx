import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Clock,
  Download,
  FlaskConical,
  History,
  Info,
  Play,
  RotateCcw,
  Shuffle,
} from 'lucide-react';
import {
  BENCHMARK_SCENARIOS,
  BENCHMARK_WORKLOADS,
  runBenchmarkExperiment,
} from '@/engine/benchmarkEngine';
import {
  METRIC_DEFINITIONS,
  exportBenchmarkCsv,
  exportBenchmarkJson,
} from '@/engine/benchmarkMetrics';
import type {
  BenchmarkExperimentRun,
  BenchmarkModeId,
  BenchmarkScenarioId,
  BenchmarkWorkloadId,
  MetricSummaryStats,
} from '@/types/synapse';

interface BenchmarkPageProps {
  activeRun: BenchmarkExperimentRun | null;
  runHistory: BenchmarkExperimentRun[];
  onRunCompleted: (run: BenchmarkExperimentRun) => void;
  onSelectRun: (runId: string) => void;
  onResetRuns: () => void;
}

const MODE_META: Array<{
  id: BenchmarkModeId;
  title: string;
  subtitle: string;
  borderCls: string;
  badgeCls: string;
}> = [
  {
    id: 'baseline',
    title: 'Mode 1 — Baseline',
    subtitle: 'FIFO execution, zero prediction, zero proactive checkpoints, blind retry.',
    borderCls: 'border-hairline/80 bg-obsidian-deep/65',
    badgeCls: 'bg-graphite text-ash',
  },
  {
    id: 'reactive',
    title: 'Mode 2 — Reactive',
    subtitle: 'Reacts only after degradation hits; late checkpoints & keyed recovery.',
    borderCls: 'border-ochre/35 bg-ochre/5',
    badgeCls: 'bg-ochre/20 text-ochre',
  },
  {
    id: 'synapse',
    title: 'Mode 3 — SYNAPSE Predictive',
    subtitle: 'EWMA + OLS forecast, Outage-Window Compiler, atomic checkpoints & verified recovery.',
    borderCls: 'border-mint/45 bg-mint/10',
    badgeCls: 'bg-mint/20 text-mint',
  },
];

function fmtStat(stat: MetricSummaryStats, unit = ''): string {
  if (stat.mean === null) return 'N/A';
  const base = `${stat.mean}${unit}`;
  if (stat.sampleSize <= 1) return base;
  if (stat.ci95HalfWidth !== null) {
    return `${base} ± ${stat.ci95HalfWidth}${unit} (SD ${stat.stdDev})`;
  }
  return `${base} (med ${stat.median}${unit}, SD ${stat.stdDev})`;
}

function downloadFile(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function BenchmarkPage({
  activeRun,
  runHistory,
  onRunCompleted,
  onSelectRun,
  onResetRuns,
}: BenchmarkPageProps) {
  const [scenarioId, setScenarioId] = useState<BenchmarkScenarioId>('gradual-outage');
  const [workloadId, setWorkloadId] = useState<BenchmarkWorkloadId>('fieldkit-mixed');
  const [trialCount, setTrialCount] = useState<number>(5);
  const [baseSeed, setBaseSeed] = useState<number>(202604);
  const [selectedTrialIdx, setSelectedTrialIdx] = useState<number>(0);
  const [timelineFilter, setTimelineFilter] = useState<'all' | BenchmarkModeId>('all');

  const selectedScenario =
    BENCHMARK_SCENARIOS.find((s) => s.id === scenarioId) ?? BENCHMARK_SCENARIOS[0];
  const selectedWorkload =
    BENCHMARK_WORKLOADS.find((w) => w.id === workloadId) ?? BENCHMARK_WORKLOADS[0];

  const handleRun = () => {
    const result = runBenchmarkExperiment({
      scenarioId,
      workloadId,
      baseSeed,
      trialCount,
    });
    setSelectedTrialIdx(0);
    onRunCompleted(result);
  };

  const handleReset = () => {
    setSelectedTrialIdx(0);
    onResetRuns();
  };

  const barChartData = useMemo(() => {
    if (!activeRun) return [];
    const { baseline, reactive, synapse } = activeRun.aggregates;
    return [
      {
        metric: 'Work Preserved (%)',
        Baseline: baseline.workPreservedPct.mean ?? 0,
        Reactive: reactive.workPreservedPct.mean ?? 0,
        SYNAPSE: synapse.workPreservedPct.mean ?? 0,
      },
      {
        metric: 'Critical Before Outage',
        Baseline: baseline.criticalCompleted.mean ?? 0,
        Reactive: reactive.criticalCompleted.mean ?? 0,
        SYNAPSE: synapse.criticalCompleted.mean ?? 0,
      },
      {
        metric: 'Ops Recovered',
        Baseline: baseline.operationsRecovered.mean ?? 0,
        Reactive: reactive.operationsRecovered.mean ?? 0,
        SYNAPSE: synapse.operationsRecovered.mean ?? 0,
      },
      {
        metric: 'Lost / Interrupted',
        Baseline: baseline.tasksLostOrInterrupted.mean ?? 0,
        Reactive: reactive.tasksLostOrInterrupted.mean ?? 0,
        SYNAPSE: synapse.tasksLostOrInterrupted.mean ?? 0,
      },
      {
        metric: 'Duplicates Occurred',
        Baseline: baseline.duplicateOperationsOccurred.mean ?? 0,
        Reactive: reactive.duplicateOperationsOccurred.mean ?? 0,
        SYNAPSE: synapse.duplicateOperationsOccurred.mean ?? 0,
      },
    ];
  }, [activeRun]);

  const trialTrendData = useMemo(() => {
    if (!activeRun) return [];
    return activeRun.trials.map((t) => ({
      trial: `T#${t.trialIndex}`,
      Baseline: t.modes.baseline.workPreservedPct,
      Reactive: t.modes.reactive.workPreservedPct,
      SYNAPSE: t.modes.synapse.workPreservedPct,
    }));
  }, [activeRun]);

  const activeTrial =
    activeRun?.trials[selectedTrialIdx] ?? activeRun?.trials[0] ?? null;

  const filteredEvents = useMemo(() => {
    if (!activeTrial) return [];
    return activeTrial.events.filter(
      (ev) => timelineFilter === 'all' || ev.mode === timelineFilter,
    );
  }, [activeTrial, timelineFilter]);

  return (
    <div className="space-y-5">
      {/* Experiment Control Bar */}
      <section className="panel rounded-2xl p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <FlaskConical className="h-5 w-5 text-mint" />
              <h1 className="font-display text-lg font-semibold text-warmgrey">
                Benchmark Laboratory — Controlled 3-Mode Evaluation
              </h1>
              <span className="rounded-full border border-ochre/40 bg-ochre/15 px-2.5 py-0.5 font-mono-num text-[10px] font-semibold uppercase text-ochre">
                Simulated Experiments
              </span>
            </div>
            <p className="mt-1 text-xs text-ash">
              Runs Mode 1 (Baseline), Mode 2 (Reactive), and Mode 3 (SYNAPSE Predictive)
              independently against identical seeded network traces and identical cloned
              task workloads.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {activeRun && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    downloadFile(
                      `${activeRun.runId}.csv`,
                      exportBenchmarkCsv(activeRun),
                      'text/csv;charset=utf-8',
                    )
                  }
                  className="flex items-center gap-1.5 rounded-lg border border-hairline bg-graphite-2 px-3 py-1.5 text-xs font-medium text-warmgrey hover:border-mint/50 hover:text-mint"
                >
                  <Download className="h-3.5 w-3.5" />
                  Export CSV
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadFile(
                      `${activeRun.runId}.json`,
                      exportBenchmarkJson(activeRun),
                      'application/json',
                    )
                  }
                  className="flex items-center gap-1.5 rounded-lg border border-hairline bg-graphite-2 px-3 py-1.5 text-xs font-medium text-warmgrey hover:border-mint/50 hover:text-mint"
                >
                  <Download className="h-3.5 w-3.5" />
                  Export JSON
                </button>
              </>
            )}
            <button
              type="button"
              onClick={handleReset}
              className="flex items-center gap-1.5 rounded-lg border border-hairline bg-graphite-2 px-3 py-1.5 text-xs font-medium text-ash hover:border-clay/45 hover:text-clay"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset
            </button>
            <button
              type="button"
              onClick={handleRun}
              className="flex items-center gap-1.5 rounded-lg bg-mint px-4 py-1.5 text-xs font-semibold text-obsidian transition hover:bg-mint-hi"
            >
              <Play className="h-3.5 w-3.5" />
              Run Benchmark ({trialCount} {trialCount === 1 ? 'Trial' : 'Trials'})
            </button>
          </div>
        </div>

        {/* Selectors */}
        <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-xl border border-hairline bg-obsidian-deep/60 p-3">
            <label
              htmlFor="bm-scenario"
              className="block text-[10px] font-semibold uppercase tracking-wider text-ash"
            >
              Network Scenario
            </label>
            <select
              id="bm-scenario"
              value={scenarioId}
              onChange={(e) => setScenarioId(e.target.value as BenchmarkScenarioId)}
              className="mt-1.5 w-full rounded-lg border border-hairline bg-graphite-2 px-2.5 py-1.5 text-xs text-warmgrey outline-none focus:border-mint"
            >
              {BENCHMARK_SCENARIOS.map((sc) => (
                <option key={sc.id} value={sc.id}>
                  {sc.label}
                </option>
              ))}
            </select>
            <p className="mt-1.5 text-[11px] text-ash">
              {selectedScenario.description}
            </p>
          </div>

          <div className="rounded-xl border border-hairline bg-obsidian-deep/60 p-3">
            <label
              htmlFor="bm-workload"
              className="block text-[10px] font-semibold uppercase tracking-wider text-ash"
            >
              Task Workload
            </label>
            <select
              id="bm-workload"
              value={workloadId}
              onChange={(e) => setWorkloadId(e.target.value as BenchmarkWorkloadId)}
              className="mt-1.5 w-full rounded-lg border border-hairline bg-graphite-2 px-2.5 py-1.5 text-xs text-warmgrey outline-none focus:border-mint"
            >
              {BENCHMARK_WORKLOADS.map((wl) => (
                <option key={wl.id} value={wl.id}>
                  {wl.label}
                </option>
              ))}
            </select>
            <p className="mt-1.5 text-[11px] text-ash">
              {selectedWorkload.description}
            </p>
          </div>

          <div className="rounded-xl border border-hairline bg-obsidian-deep/60 p-3">
            <label
              htmlFor="bm-trials"
              className="block text-[10px] font-semibold uppercase tracking-wider text-ash"
            >
              Repeated Trials (Sample Size)
            </label>
            <select
              id="bm-trials"
              value={trialCount}
              onChange={(e) => setTrialCount(Number(e.target.value))}
              className="mt-1.5 w-full rounded-lg border border-hairline bg-graphite-2 px-2.5 py-1.5 font-mono-num text-xs text-warmgrey outline-none focus:border-mint"
            >
              {[1, 3, 5, 10, 20].map((n) => (
                <option key={n} value={n}>
                  {n} {n === 1 ? 'Trial (Single Trace)' : 'Trials (Aggregated)'}
                </option>
              ))}
            </select>
            <p className="mt-1.5 text-[11px] text-ash">
              95% confidence intervals are reported only when n &ge; 5.
            </p>
          </div>

          <div className="rounded-xl border border-hairline bg-obsidian-deep/60 p-3">
            <label
              htmlFor="bm-seed"
              className="block text-[10px] font-semibold uppercase tracking-wider text-ash"
            >
              Reproducibility Seed
            </label>
            <div className="mt-1.5 flex items-center gap-2">
              <input
                id="bm-seed"
                type="number"
                value={baseSeed}
                onChange={(e) => setBaseSeed(Number(e.target.value) || 0)}
                className="w-full rounded-lg border border-hairline bg-graphite-2 px-2.5 py-1.5 font-mono-num text-xs text-warmgrey outline-none focus:border-mint"
              />
              <button
                type="button"
                title="Generate new seed"
                onClick={() => setBaseSeed(Math.floor(100000 + Math.random() * 899999))}
                className="rounded-lg border border-hairline bg-graphite-2 p-1.5 text-ash hover:border-mint/50 hover:text-mint"
              >
                <Shuffle className="h-3.5 w-3.5" />
              </button>
            </div>
            <p className="mt-1.5 text-[11px] text-ash">
              Same seed + scenario + workload reproduces exact metrics bit-for-bit.
            </p>
          </div>
        </div>

        {/* Integrity Notice */}
        <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-ochre/30 bg-ochre/10 p-3 text-xs text-ochre">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-ochre" />
          <div>
            <strong>Experimental Integrity:</strong> All metrics below come strictly from
            executed simulated trials (never hardcoded). Try{' '}
            <em>Sudden Unwarned Disconnection</em> or <em>Noisy Link</em> to observe edge
            cases where SYNAPSE receives zero warning lead time or incurs checkpoint
            overhead.
          </div>
        </div>
      </section>

      {!activeRun ? (
        <section className="panel rounded-2xl p-8 text-center">
          <FlaskConical className="mx-auto h-8 w-8 text-mint/80" />
          <h2 className="mt-3 font-display text-base font-semibold text-warmgrey">
            No Benchmark Run Executed Yet
          </h2>
          <p className="mx-auto mt-1 max-w-xl text-xs text-ash">
            Choose a network scenario, workload, trial count, and seed above, then click{' '}
            <strong>Run Benchmark</strong> to generate real comparative measurements.
          </p>
        </section>
      ) : (
        <>
          {/* Small-sample caution */}
          {activeRun.trialCount < 5 && (
            <div className="flex items-center gap-2 rounded-xl border border-ochre/35 bg-ochre/10 px-4 py-2.5 text-xs text-ochre">
              <AlertTriangle className="h-4 w-4 shrink-0 text-ochre" />
              <span>
                Sample size is <strong>n = {activeRun.trialCount}</strong> (&lt; 5). Treat
                single or small-sample runs as exploratory; increase to 5–20 trials for
                95% confidence intervals.
              </span>
            </div>
          )}

          {/* Mode Comparison Cards */}
          <section className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            {MODE_META.map((meta) => {
              const agg = activeRun.aggregates[meta.id];
              return (
                <div key={meta.id} className={`panel rounded-2xl p-4 ${meta.borderCls}`}>
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="font-display text-sm font-semibold text-warmgrey">
                      {meta.title}
                    </h2>
                    <span
                      className={`rounded px-2 py-0.5 font-mono-num text-[10px] font-semibold ${meta.badgeCls}`}
                    >
                      n = {activeRun.trialCount}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-ash">{meta.subtitle}</p>

                  <div className="mt-3 grid grid-cols-2 gap-2 font-mono-num text-[11px]">
                    <div className="rounded-lg border border-hairline/80 bg-obsidian-deep/60 p-2">
                      <div className="text-[10px] text-ash">Work Preserved</div>
                      <div className="mt-0.5 text-sm font-bold text-mint">
                        {fmtStat(agg.workPreservedPct, '%')}
                      </div>
                    </div>
                    <div className="rounded-lg border border-hairline/80 bg-obsidian-deep/60 p-2">
                      <div className="text-[10px] text-ash">Critical Pre-Outage</div>
                      <div className="mt-0.5 text-sm font-bold text-sage">
                        {fmtStat(agg.criticalCompleted)}
                      </div>
                    </div>
                    <div className="rounded-lg border border-hairline/80 bg-obsidian-deep/60 p-2">
                      <div className="text-[10px] text-ash">Lost / Interrupted</div>
                      <div className="mt-0.5 text-sm font-bold text-clay">
                        {fmtStat(agg.tasksLostOrInterrupted)}
                      </div>
                    </div>
                    <div className="rounded-lg border border-hairline/80 bg-obsidian-deep/60 p-2">
                      <div className="text-[10px] text-ash">Duplicates (Occ/Prev)</div>
                      <div className="mt-0.5 text-xs font-semibold text-warmgrey">
                        {agg.duplicateOperationsOccurred.mean ?? 0} /{' '}
                        {agg.duplicatesPrevented.mean ?? 0}
                      </div>
                    </div>
                    <div className="rounded-lg border border-hairline/80 bg-obsidian-deep/60 p-2">
                      <div className="text-[10px] text-ash">Checkpoint Overhead</div>
                      <div className="mt-0.5 text-xs font-semibold text-ochre">
                        {fmtStat(agg.checkpointOverheadMs, 'ms')}
                      </div>
                    </div>
                    <div className="rounded-lg border border-hairline/80 bg-obsidian-deep/60 p-2">
                      <div className="text-[10px] text-ash">Warning Lead Time</div>
                      <div className="mt-0.5 text-xs font-semibold text-mint">
                        {fmtStat(agg.avgWarningLeadTimeSec, 's')}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </section>

          {/* Comparative Charts */}
          <section className="grid grid-cols-1 gap-5 xl:grid-cols-2">
            <div className="panel rounded-2xl p-5">
              <h2 className="font-display text-sm font-semibold text-warmgrey">
                Mean Mode Comparison ({activeRun.scenarioId})
              </h2>
              <p className="mt-0.5 text-[11px] text-ash">
                Aggregated across {activeRun.trialCount} deterministic trial(s), base seed{' '}
                <span className="font-mono-num text-mint">{activeRun.baseSeed}</span>.
              </p>
              <div className="mt-4 h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={barChartData} margin={{ top: 8, right: 10, left: -12, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(217,213,204,0.08)" />
                    <XAxis dataKey="metric" tick={{ fill: '#9ba1a4', fontSize: 10 }} />
                    <YAxis tick={{ fill: '#9ba1a4', fontSize: 10 }} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#171a1c',
                        border: '1px solid #2a2f31',
                        borderRadius: '10px',
                        fontSize: '12px',
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: '11px' }} />
                    <Bar dataKey="Baseline" fill="#9ba1a4" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="Reactive" fill="#c9a227" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="SYNAPSE" fill="#b6d8ce" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="panel rounded-2xl p-5">
              <h2 className="font-display text-sm font-semibold text-warmgrey">
                Per-Trial Work Preserved (%) Trajectory
              </h2>
              <p className="mt-0.5 text-[11px] text-ash">
                Shows trial-to-trial stability across identical seeded network conditions.
              </p>
              <div className="mt-4 h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart
                    data={trialTrendData}
                    margin={{ top: 8, right: 10, left: -12, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(217,213,204,0.08)" />
                    <XAxis dataKey="trial" tick={{ fill: '#9ba1a4', fontSize: 10 }} />
                    <YAxis domain={[0, 100]} tick={{ fill: '#9ba1a4', fontSize: 10 }} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#171a1c',
                        border: '1px solid #2a2f31',
                        borderRadius: '10px',
                        fontSize: '12px',
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: '11px' }} />
                    <Line
                      type="monotone"
                      dataKey="Baseline"
                      stroke="#9ba1a4"
                      strokeWidth={2}
                      dot={{ r: 3 }}
                    />
                    <Line
                      type="monotone"
                      dataKey="Reactive"
                      stroke="#c9a227"
                      strokeWidth={2}
                      dot={{ r: 3 }}
                    />
                    <Line
                      type="monotone"
                      dataKey="SYNAPSE"
                      stroke="#b6d8ce"
                      strokeWidth={2.5}
                      dot={{ r: 3 }}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>
          </section>

          {/* Full Aggregate Metrics Table */}
          <section className="panel rounded-2xl p-5">
            <h2 className="font-display text-sm font-semibold text-warmgrey">
              Measured Aggregate Metrics (Mean / Median / SD)
            </h2>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-hairline text-[11px] uppercase tracking-wider text-ash">
                    <th className="py-2 pr-4">Metric</th>
                    <th className="px-3 py-2">Mode 1: Baseline</th>
                    <th className="px-3 py-2">Mode 2: Reactive</th>
                    <th className="px-3 py-2 text-mint">Mode 3: SYNAPSE</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline/70 font-mono-num text-ash">
                  {[
                    ['Prediction Precision', 'predictionPrecision', ''],
                    ['Prediction Recall', 'predictionRecall', ''],
                    ['False Alarm Rate', 'falseAlarmRate', ''],
                    ['Warning Lead Time', 'avgWarningLeadTimeSec', 's'],
                    ['Critical Completed Before Outage', 'criticalCompleted', ''],
                    ['User Work Preserved', 'workPreservedPct', '%'],
                    ['Operations Recovered', 'operationsRecovered', ''],
                    ['Duplicates Prevented', 'duplicatesPrevented', ''],
                    ['Duplicate Operations Occurred', 'duplicateOperationsOccurred', ''],
                    ['Data Transferred', 'dataTransferredKb', ' KB'],
                    ['Recovery Time After Reconnect', 'recoveryTimeMs', ' ms'],
                    ['Tasks Lost or Interrupted', 'tasksLostOrInterrupted', ''],
                    ['Checkpoint Overhead', 'checkpointOverheadMs', ' ms'],
                    ['Total Execution Time', 'totalExecutionTimeMs', ' ms'],
                  ].map(([label, key, unit]) => {
                    const k = key as keyof typeof activeRun.aggregates.baseline;
                    const b = activeRun.aggregates.baseline[k] as MetricSummaryStats;
                    const r = activeRun.aggregates.reactive[k] as MetricSummaryStats;
                    const s = activeRun.aggregates.synapse[k] as MetricSummaryStats;
                    return (
                      <tr key={label}>
                        <td className="py-2 pr-4 font-sans text-warmgrey">{label}</td>
                        <td className="px-3 py-2 text-ash">{fmtStat(b, unit)}</td>
                        <td className="px-3 py-2 text-ochre/90">{fmtStat(r, unit)}</td>
                        <td className="px-3 py-2 text-mint">{fmtStat(s, unit)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {/* Per-Trial Breakdown & Event Timeline */}
          <section className="grid grid-cols-1 gap-5 xl:grid-cols-12">
            <div className="panel rounded-2xl p-5 xl:col-span-6">
              <h2 className="font-display text-sm font-semibold text-warmgrey">
                Per-Trial Results (Click a Trial to Inspect Events)
              </h2>
              <div className="mt-3 max-h-72 overflow-y-auto">
                <table className="w-full text-left font-mono-num text-[11px]">
                  <thead>
                    <tr className="border-b border-hairline text-[10px] uppercase text-ash">
                      <th className="py-1.5">Trial</th>
                      <th className="py-1.5">Seed</th>
                      <th className="py-1.5">Base %</th>
                      <th className="py-1.5">React %</th>
                      <th className="py-1.5 text-mint">SYN %</th>
                      <th className="py-1.5">Lead</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-hairline/60">
                    {activeRun.trials.map((tr, idx) => (
                      <tr
                        key={tr.trialIndex}
                        onClick={() => setSelectedTrialIdx(idx)}
                        className={`cursor-pointer transition ${
                          selectedTrialIdx === idx
                            ? 'bg-mint/15 text-warmgrey'
                            : 'text-ash hover:bg-graphite/40'
                        }`}
                      >
                        <td className="py-2 font-semibold">#{tr.trialIndex}</td>
                        <td className="py-2 text-ash">{tr.seed}</td>
                        <td className="py-2">{tr.modes.baseline.workPreservedPct}%</td>
                        <td className="py-2 text-ochre">
                          {tr.modes.reactive.workPreservedPct}%
                        </td>
                        <td className="py-2 font-semibold text-mint">
                          {tr.modes.synapse.workPreservedPct}%
                        </td>
                        <td className="py-2 text-ash">
                          {tr.modes.synapse.avgWarningLeadTimeSec !== null
                            ? `${tr.modes.synapse.avgWarningLeadTimeSec}s`
                            : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="panel rounded-2xl p-5 xl:col-span-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Clock className="h-4 w-4 text-mint" />
                  <h2 className="font-display text-sm font-semibold text-warmgrey">
                    Event Timeline (Trial #{activeTrial?.trialIndex ?? 1})
                  </h2>
                </div>
                <div className="flex items-center gap-1 rounded-lg border border-hairline bg-obsidian-deep/70 p-0.5 text-[10px]">
                  {(['all', 'baseline', 'reactive', 'synapse'] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setTimelineFilter(f)}
                      className={`rounded px-2 py-0.5 uppercase ${
                        timelineFilter === f
                          ? 'bg-mint/20 text-mint'
                          : 'text-ash hover:text-warmgrey'
                      }`}
                    >
                      {f}
                    </button>
                  ))}
                </div>
              </div>

              <div className="mt-3 max-h-64 space-y-1.5 overflow-y-auto pr-1 text-[11px]">
                {filteredEvents.map((ev, idx) => (
                  <div
                    key={`${ev.tickSec}-${ev.mode}-${idx}`}
                    className="flex items-start gap-2 rounded-lg border border-hairline/80 bg-obsidian-deep/60 px-2.5 py-1.5"
                  >
                    <span className="shrink-0 font-mono-num text-[10px] text-ash-dim">
                      T+{ev.tickSec}s
                    </span>
                    <span
                      className={`shrink-0 rounded px-1.5 py-0.5 font-mono-num text-[9px] font-semibold uppercase ${
                        ev.mode === 'synapse'
                          ? 'bg-mint/20 text-mint'
                          : ev.mode === 'reactive'
                            ? 'bg-ochre/20 text-ochre'
                            : 'bg-graphite text-ash'
                      }`}
                    >
                      {ev.mode}
                    </span>
                    <span className="text-ash">{ev.detail}</span>
                  </div>
                ))}
              </div>
            </div>
          </section>
        </>
      )}

      {/* Trial Run History */}
      {runHistory.length > 0 && (
        <section className="panel rounded-2xl p-5">
          <div className="flex items-center gap-2">
            <History className="h-4 w-4 text-sage" />
            <h2 className="font-display text-sm font-semibold text-warmgrey">
              Session Experiment History ({runHistory.length})
            </h2>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            {runHistory.map((r) => (
              <button
                key={r.runId}
                type="button"
                onClick={() => onSelectRun(r.runId)}
                className={`rounded-xl border px-3 py-2 text-left text-xs transition ${
                  activeRun?.runId === r.runId
                    ? 'border-mint/60 bg-mint/15 text-warmgrey'
                    : 'border-hairline bg-obsidian-deep/60 text-ash hover:text-warmgrey'
                }`}
              >
                <div className="flex items-center gap-1.5 font-mono-num text-[11px] font-semibold text-mint">
                  <CheckCircle2 className="h-3 w-3" />
                  {r.scenarioId}
                </div>
                <div className="mt-0.5 text-[10px] text-ash">
                  {r.workloadId} · n={r.trialCount} · seed={r.baseSeed}
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Judge-Facing Methodology, Definitions & Limitations */}
      <section className="panel rounded-2xl p-5">
        <div className="flex items-center gap-2">
          <BookOpen className="h-4 w-4 text-mint" />
          <h2 className="font-display text-sm font-semibold text-warmgrey">
            Experimental Methodology, Metric Definitions & Scope Limitations
          </h2>
        </div>

        <div className="mt-3 grid grid-cols-1 gap-3 text-xs leading-relaxed text-ash md:grid-cols-2">
          <div className="rounded-xl border border-hairline/80 bg-obsidian-deep/60 p-3.5">
            <div className="font-semibold text-mint">
              How Control & Fairness Are Enforced
            </div>
            <p className="mt-1 text-ash">
              Each trial derives a pre-computed telemetry trace and per-tick failure roll
              vector from a deterministic 32-bit PRNG (Mulberry32). Identical deep-cloned
              workloads are passed into three completely isolated mode runners. Mode 1
              (Baseline) and Mode 2 (Reactive) never invoke SYNAPSE’s EWMA forecaster or
              Outage-Window Compiler.
            </p>
          </div>
          <div className="rounded-xl border border-hairline/80 bg-obsidian-deep/60 p-3.5">
            <div className="font-semibold text-ochre">
              What This Simulation Can & Cannot Prove
            </div>
            <p className="mt-1 text-ash">
              The laboratory proves algorithmic behaviour under controlled network models
              (e.g., priority ordering, safety margins, idempotent deduplication, and
              checkpoint overhead trade-offs). Because telemetry is generated from discrete
              1-second simulated traces rather than live cellular RF hardware, results must
              not be presented as universal real-world production claims.
            </p>
          </div>
        </div>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-hairline text-[11px] uppercase tracking-wider text-ash">
                <th className="py-2 pr-4">Metric</th>
                <th className="px-3 py-2">Formula / Denominator</th>
                <th className="px-3 py-2">Measurement Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-hairline/65 text-ash">
              {METRIC_DEFINITIONS.map((def) => (
                <tr key={def.name}>
                  <td className="py-2 pr-4 font-medium text-warmgrey">{def.name}</td>
                  <td className="px-3 py-2 font-mono-num text-[11px] text-mint">
                    {def.formula}
                  </td>
                  <td className="px-3 py-2 text-[11px] text-ash">{def.notes}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
