import type {
  BenchmarkExperimentRun,
  BenchmarkModeId,
  BenchmarkTrialResult,
  MetricSummaryStats,
  ModeAggregateSummary,
} from '@/types/synapse';

export function computeSummaryStats(values: Array<number | null>): MetricSummaryStats {
  const valid = values.filter((v): v is number => v !== null && Number.isFinite(v));
  const n = valid.length;
  if (n === 0) {
    return {
      sampleSize: 0,
      mean: null,
      median: null,
      stdDev: null,
      min: null,
      max: null,
      ci95HalfWidth: null,
    };
  }

  const sorted = [...valid].sort((a, b) => a - b);
  const sum = valid.reduce((a, b) => a + b, 0);
  const mean = sum / n;
  const median =
    n % 2 === 0 ? (sorted[n / 2 - 1] + sorted[n / 2]) / 2 : sorted[Math.floor(n / 2)];

  const variance =
    n >= 2 ? valid.reduce((acc, v) => acc + (v - mean) * (v - mean), 0) / (n - 1) : 0;
  const stdDev = Math.sqrt(variance);

  // Only report 95% confidence interval when sample size >= 5 to avoid misleading small-sample precision
  const ci95HalfWidth = n >= 5 ? (1.96 * stdDev) / Math.sqrt(n) : null;

  return {
    sampleSize: n,
    mean: Number(mean.toFixed(2)),
    median: Number(median.toFixed(2)),
    stdDev: Number(stdDev.toFixed(2)),
    min: Number(sorted[0].toFixed(2)),
    max: Number(sorted[n - 1].toFixed(2)),
    ci95HalfWidth: ci95HalfWidth !== null ? Number(ci95HalfWidth.toFixed(2)) : null,
  };
}

export function aggregateModeMetrics(
  mode: BenchmarkModeId,
  trials: BenchmarkTrialResult[],
): ModeAggregateSummary {
  const rows = trials.map((t) => t.modes[mode]);
  return {
    mode,
    workPreservedPct: computeSummaryStats(rows.map((r) => r.workPreservedPct)),
    criticalCompleted: computeSummaryStats(
      rows.map((r) => r.criticalTasksCompletedBeforeOutage),
    ),
    operationsRecovered: computeSummaryStats(rows.map((r) => r.operationsRecovered)),
    tasksLostOrInterrupted: computeSummaryStats(
      rows.map((r) => r.tasksLostOrInterrupted),
    ),
    duplicatesPrevented: computeSummaryStats(rows.map((r) => r.duplicatesPrevented)),
    duplicateOperationsOccurred: computeSummaryStats(
      rows.map((r) => r.duplicateOperationsOccurred),
    ),
    dataTransferredKb: computeSummaryStats(rows.map((r) => r.dataTransferredKb)),
    recoveryTimeMs: computeSummaryStats(rows.map((r) => r.recoveryTimeMs)),
    checkpointOverheadMs: computeSummaryStats(rows.map((r) => r.checkpointOverheadMs)),
    totalExecutionTimeMs: computeSummaryStats(rows.map((r) => r.totalExecutionTimeMs)),
    predictionPrecision: computeSummaryStats(rows.map((r) => r.predictionPrecision)),
    predictionRecall: computeSummaryStats(rows.map((r) => r.predictionRecall)),
    falseAlarmRate: computeSummaryStats(rows.map((r) => r.falseAlarmRate)),
    avgWarningLeadTimeSec: computeSummaryStats(rows.map((r) => r.avgWarningLeadTimeSec)),
  };
}

export function exportBenchmarkJson(run: BenchmarkExperimentRun): string {
  return JSON.stringify(run, null, 2);
}

function csvEscape(val: string | number | boolean): string {
  const s = String(val);
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function exportBenchmarkCsv(run: BenchmarkExperimentRun): string {
  const headers = [
    'runId',
    'scenarioId',
    'workloadId',
    'trialIndex',
    'seed',
    'mode',
    'outageOccurred',
    'workPreservedPct',
    'criticalCompletedBeforeOutage',
    'totalCriticalTasks',
    'operationsRecovered',
    'duplicatesPrevented',
    'duplicateOperationsOccurred',
    'dataTransferredKb',
    'recoveryTimeMs',
    'tasksLostOrInterrupted',
    'checkpointOverheadMs',
    'totalExecutionTimeMs',
    'predictionPrecision',
    'predictionRecall',
    'falseAlarmRate',
    'avgWarningLeadTimeSec',
  ];

  const lines = [headers.join(',')];
  const modes: BenchmarkModeId[] = ['baseline', 'reactive', 'synapse'];

  for (const trial of run.trials) {
    for (const mode of modes) {
      const m = trial.modes[mode];
      const row = [
        run.runId,
        run.scenarioId,
        run.workloadId,
        trial.trialIndex,
        trial.seed,
        mode,
        trial.outageOccurred,
        m.workPreservedPct,
        m.criticalTasksCompletedBeforeOutage,
        m.totalCriticalTasks,
        m.operationsRecovered,
        m.duplicatesPrevented,
        m.duplicateOperationsOccurred,
        m.dataTransferredKb,
        m.recoveryTimeMs ?? '',
        m.tasksLostOrInterrupted,
        m.checkpointOverheadMs,
        m.totalExecutionTimeMs,
        m.predictionPrecision ?? '',
        m.predictionRecall ?? '',
        m.falseAlarmRate ?? '',
        m.avgWarningLeadTimeSec ?? '',
      ].map(csvEscape);
      lines.push(row.join(','));
    }
  }

  return lines.join('\n');
}

export interface MetricDefinitionDoc {
  name: string;
  formula: string;
  notes: string;
}

export const METRIC_DEFINITIONS: MetricDefinitionDoc[] = [
  {
    name: 'Prediction Precision & Recall',
    formula: 'Precision = TP / (TP + FP); Recall = TP / (TP + FN)',
    notes:
      'Evaluated over 10s forward prediction checkpoints in Mode 3 (SYNAPSE). Returns N/A (null) for Mode 1/2 (non-predictive) or when denominator is 0.',
  },
  {
    name: 'False Alarm Rate',
    formula: 'FAR = FP / (FP + TN)',
    notes:
      'Fraction of non-degraded 10s horizon windows in which the forecaster raised a degradation alert.',
  },
  {
    name: 'Average Warning Lead Time (s)',
    formula: 'mean(outage_or_degradation_onset_t - issued_alert_t)',
    notes:
      'Measured strictly from true-positive alerts raised before actual degradation/outage onset. Zero/N/A on unwarned sudden cuts.',
  },
  {
    name: 'Critical Tasks Completed Before Outage',
    formula: 'count(priority == critical && completed_at < outage_start)',
    notes:
      'Measured against the identical outage onset tick across all 3 modes; 0 when no outage occurs.',
  },
  {
    name: 'User Work Preserved (%)',
    formula: 'sum(lossWeight_i for synced or checkpoint-protected tasks) / sum(lossWeight_i) * 100',
    notes:
      'Uncheckpointed tasks interrupted mid-flight without recovery contribute 0% preserved weight.',
  },
  {
    name: 'Operations Recovered & Recovery Time',
    formula: 'count(synced after reconnectTick); max(synced_t - reconnect_t) in ms',
    notes:
      'Measures post-reconnect catch-up of queued/protected operations. Null when no disconnection occurred.',
  },
  {
    name: 'Duplicates Prevented vs Occurred',
    formula: 'count(idempotent replay hits) vs count(unkeyed late-timeout retries)',
    notes:
      'When an upload fails after transferring >=60% (ambiguous server state), blind retry without an idempotency key produces a duplicate; keyed replay prevents it.',
  },
  {
    name: 'Checkpoint Overhead & Total Execution Time',
    formula: 'sum(checkpoint_ms) and time until all recoverable tasks finish (ms)',
    notes:
      'Each atomic IndexedDB checkpoint adds realistic serialization overhead (35ms Reactive, 45ms SYNAPSE), reflecting real CPU/storage trade-offs.',
  },
];
