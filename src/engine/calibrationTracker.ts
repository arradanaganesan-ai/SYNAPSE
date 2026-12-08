import { isTelemetryDegraded } from '@/engine/networkPredictor';
import type {
  CalibrationMetrics,
  CalibrationOutcome,
  NetworkPrediction,
  NetworkTelemetrySample,
  PredictionCheckpoint,
  ReliabilityBin,
} from '@/types/synapse';

export const PREDICTION_ALERT_THRESHOLD = 0.35;
export const DEFAULT_HORIZON_MS = 10_000;
const DEFAULT_MIN_SPACING_MS = 3_000;
const MAX_CHECKPOINTS = 120;

function resolveOutcome(
  predictedDegraded: boolean,
  actualDegraded: boolean,
): CalibrationOutcome {
  if (predictedDegraded && actualDegraded) return 'TP';
  if (predictedDegraded && !actualDegraded) return 'FP';
  if (!predictedDegraded && actualDegraded) return 'FN';
  return 'TN';
}

/**
 * Resolve pending prediction checkpoints against the latest observed telemetry sample,
 * and optionally record a new forward checkpoint if the link is currently online.
 */
export function updateCalibrationCheckpoints(
  checkpoints: PredictionCheckpoint[],
  sample: NetworkTelemetrySample,
  prediction: NetworkPrediction,
  options?: {
    horizonMs?: number;
    minSpacingMs?: number;
  },
): PredictionCheckpoint[] {
  const horizonMs = options?.horizonMs ?? DEFAULT_HORIZON_MS;
  const minSpacingMs = options?.minSpacingMs ?? DEFAULT_MIN_SPACING_MS;
  const observedDegraded = isTelemetryDegraded(sample);

  const updated = checkpoints.map((cp) => {
    if (cp.resolved || sample.timestamp <= cp.issuedAt) {
      return cp;
    }

    // If actual degradation/outage is observed inside the lookahead horizon, resolve immediately as TP/FN
    if (observedDegraded) {
      const outcome = resolveOutcome(cp.predictedDegraded, true);
      return {
        ...cp,
        resolved: true,
        actualDegraded: true,
        resolvedAt: sample.timestamp,
        outcome,
        observedLeadTimeSec: cp.predictedDegraded
          ? Number(((sample.timestamp - cp.issuedAt) / 1000).toFixed(1))
          : null,
      };
    }

    // Otherwise, if the evaluation horizon elapsed with healthy link, resolve as TN/FP
    if (sample.timestamp >= cp.horizonAt) {
      const outcome = resolveOutcome(cp.predictedDegraded, false);
      return {
        ...cp,
        resolved: true,
        actualDegraded: false,
        resolvedAt: sample.timestamp,
        outcome,
        observedLeadTimeSec: null,
      };
    }

    return cp;
  });

  // Only issue new forward-looking checkpoints while online (predicting ahead of an outage)
  // and when current sample is not already fully failed.
  if (!sample.online) {
    return updated.slice(-MAX_CHECKPOINTS);
  }

  const lastIssued = updated[updated.length - 1];
  const canIssue =
    !lastIssued || sample.timestamp - lastIssued.issuedAt >= minSpacingMs;

  if (!canIssue) {
    return updated.slice(-MAX_CHECKPOINTS);
  }

  const nextCheckpoint: PredictionCheckpoint = {
    id: `cp-${sample.timestamp}-${updated.length}`,
    issuedAt: sample.timestamp,
    horizonAt: sample.timestamp + horizonMs,
    predictedProbability: prediction.degradationProbability,
    predictedDegraded: prediction.degradationProbability >= PREDICTION_ALERT_THRESHOLD,
    warningLeadTimeSec: prediction.warningLeadTimeSec,
    source: sample.source,
    resolved: false,
  };

  return [...updated, nextCheckpoint].slice(-MAX_CHECKPOINTS);
}

/**
 * Compute transparent online calibration metrics strictly from resolved checkpoints.
 * Never fabricates precision/recall/Brier values when denominators are zero.
 */
export function computeCalibrationMetrics(
  checkpoints: PredictionCheckpoint[],
): CalibrationMetrics {
  const resolved = checkpoints.filter((c) => c.resolved);
  let tp = 0;
  let fp = 0;
  let tn = 0;
  let fn = 0;
  let brierSum = 0;
  const leadTimes: number[] = [];

  const binDefs = [
    { rangeLabel: '0–25%', min: 0, max: 0.25 },
    { rangeLabel: '25–50%', min: 0.25, max: 0.5 },
    { rangeLabel: '50–75%', min: 0.5, max: 0.75 },
    { rangeLabel: '75–100%', min: 0.75, max: 1.01 },
  ];
  const binAcc = binDefs.map(() => ({ count: 0, predSum: 0, actualSum: 0 }));

  for (const cp of resolved) {
    if (cp.outcome === 'TP') tp += 1;
    else if (cp.outcome === 'FP') fp += 1;
    else if (cp.outcome === 'TN') tn += 1;
    else if (cp.outcome === 'FN') fn += 1;

    const actualVal = cp.actualDegraded ? 1 : 0;
    const diff = cp.predictedProbability - actualVal;
    brierSum += diff * diff;

    if (typeof cp.observedLeadTimeSec === 'number') {
      leadTimes.push(cp.observedLeadTimeSec);
    }

    const binIdx = binDefs.findIndex(
      (b) => cp.predictedProbability >= b.min && cp.predictedProbability < b.max,
    );
    if (binIdx >= 0) {
      binAcc[binIdx].count += 1;
      binAcc[binIdx].predSum += cp.predictedProbability;
      binAcc[binIdx].actualSum += actualVal;
    }
  }

  const reliabilityBins: ReliabilityBin[] = binDefs.map((b, idx) => {
    const acc = binAcc[idx];
    return {
      rangeLabel: b.rangeLabel,
      count: acc.count,
      avgPredicted: acc.count > 0 ? Number((acc.predSum / acc.count).toFixed(2)) : null,
      empiricalRate: acc.count > 0 ? Number((acc.actualSum / acc.count).toFixed(2)) : null,
    };
  });

  const precision = tp + fp > 0 ? Number((tp / (tp + fp)).toFixed(3)) : null;
  const recall = tp + fn > 0 ? Number((tp / (tp + fn)).toFixed(3)) : null;
  const falseAlarmRate = fp + tn > 0 ? Number((fp / (fp + tn)).toFixed(3)) : null;
  const brierScore =
    resolved.length > 0 ? Number((brierSum / resolved.length).toFixed(3)) : null;
  const meanObservedLeadTimeSec =
    leadTimes.length > 0
      ? Number((leadTimes.reduce((a, b) => a + b, 0) / leadTimes.length).toFixed(1))
      : null;

  return {
    totalCheckpoints: checkpoints.length,
    pendingCount: checkpoints.length - resolved.length,
    resolvedCount: resolved.length,
    tp,
    fp,
    tn,
    fn,
    precision,
    recall,
    falseAlarmRate,
    brierScore,
    meanObservedLeadTimeSec,
    reliabilityBins,
  };
}
