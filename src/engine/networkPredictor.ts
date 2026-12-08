import type {
  ForecastDiagnostics,
  NetworkPrediction,
  NetworkSimulatorState,
  NetworkTelemetrySample,
  RiskLevel,
} from '@/types/synapse';

const MAX_FORECAST_WINDOW = 18;
const CRITICAL_LATENCY_MS = 900;
const CRITICAL_FAILURE_RATE = 0.55;
const CRITICAL_THROUGHPUT_KBPS = 220;

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

function stdDev(values: number[]): number {
  if (values.length < 2) return 0;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const variance =
    values.reduce((acc, v) => acc + (v - mean) * (v - mean), 0) / values.length;
  return Math.sqrt(variance);
}

/**
 * Compute ordinary least squares slope (units per second) over timestamped values.
 * Handles uneven sampling intervals and missing samples gracefully.
 */
export function computeOlsSlopePerSec(
  points: Array<{ timestamp: number; value: number }>,
): number {
  if (points.length < 2) return 0;
  const t0 = points[0].timestamp;
  const xs = points.map((p) => (p.timestamp - t0) / 1000);
  const ys = points.map((p) => p.value);

  const n = points.length;
  const meanX = xs.reduce((a, b) => a + b, 0) / n;
  const meanY = ys.reduce((a, b) => a + b, 0) / n;

  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i += 1) {
    const dx = xs[i] - meanX;
    num += dx * (ys[i] - meanY);
    den += dx * dx;
  }

  if (den < 1e-6) return 0;
  return num / den;
}

/**
 * Determine whether a telemetry sample reflects degraded or failed network conditions.
 * Used both for forecasting baselines and for resolving online calibration checkpoints.
 */
export function isTelemetryDegraded(sample: NetworkTelemetrySample): boolean {
  if (!sample.online) return true;
  if (sample.failureRate >= 0.2) return true;
  if (sample.latencyMs >= 320) return true;
  if (sample.throughputKbps <= 450) return true;
  return false;
}

/**
 * Deterministic EWMA + OLS Trend-Slope Forecaster.
 *
 * Operates strictly on observed time-series telemetry (never peeks at simulator timers):
 * 1. Filters to the active online window since any last offline drop so recovery decays cleanly.
 * 2. Detects missing samples via timestamp gaps and adjusts EWMA decay by actual dt.
 * 3. Suppresses isolated single-sample latency spikes to reduce false alarms on noisy links.
 * 4. Computes fast (tau=2.2s) and slow (tau=7.5s) EWMA plus OLS slopes over recent samples.
 * 5. Extrapolates time-to-critical-threshold for warning lead time & outage window estimates.
 */
export function evaluateNetworkRisk(
  history: NetworkTelemetrySample[],
  _simulator?: NetworkSimulatorState,
): NetworkPrediction {
  const ordered = [...history]
    .filter((s) => Number.isFinite(s.timestamp) && s.timestamp > 0)
    .sort((a, b) => a.timestamp - b.timestamp);

  const latest = ordered[ordered.length - 1];

  const emptyDiagnostics: ForecastDiagnostics = {
    ewmaLatencyFastMs: 0,
    ewmaLatencySlowMs: 0,
    latencySlopeMsPerSec: 0,
    ewmaThroughputKbps: 0,
    throughputSlopeKbpsPerSec: 0,
    ewmaFailureRate: 0,
    failureSlopePerSec: 0,
    latencyVolatilityMs: 0,
    sampleCount: ordered.length,
    missingSampleRatio: 0,
    spikeSuppressed: false,
    signalBreakdown: {
      levelScore: 0,
      slopeScore: 0,
      ewmaDivergenceScore: 0,
      failureScore: 0,
      throughputScore: 0,
    },
  };

  if (!latest) {
    return {
      degradationProbability: 0.05,
      confidence: 0.25,
      warningLeadTimeSec: null,
      predictedOutageWindowSec: null,
      riskLevel: 'nominal',
      basis: 'ewma-trend-slope-forecaster',
      methodLabel: 'EWMA + OLS Trend-Slope Forecaster',
      explanation: 'Awaiting initial telemetry samples to establish EWMA baseline.',
      diagnostics: emptyDiagnostics,
    };
  }

  if (!latest.online) {
    return {
      degradationProbability: 1.0,
      confidence: 0.99,
      warningLeadTimeSec: 0,
      predictedOutageWindowSec: 0,
      riskLevel: 'offline',
      basis: 'ewma-trend-slope-forecaster',
      methodLabel: 'EWMA + OLS Trend-Slope Forecaster',
      explanation:
        latest.source === 'simulated'
          ? 'Simulated link is offline (0 Kbps, 100% request failure). Local checkpoint protection active.'
          : 'Live browser link is offline. Upstream synchronization paused; local checkpointing active.',
      diagnostics: {
        ...emptyDiagnostics,
        ewmaFailureRate: 1,
        sampleCount: ordered.length,
      },
    };
  }

  // Isolate contiguous online samples since the most recent disconnection so recovery resets cleanly
  let startIdx = Math.max(0, ordered.length - MAX_FORECAST_WINDOW);
  for (let i = ordered.length - 1; i >= 0; i -= 1) {
    if (!ordered[i].online) {
      startIdx = i + 1;
      break;
    }
  }
  const window = ordered.slice(startIdx);

  // Measure missing sample ratio from timestamp gaps (>1.6s between expected 1s ticks)
  let expectedIntervals = 0;
  let missedIntervals = 0;
  for (let i = 1; i < window.length; i += 1) {
    const dtSec = Math.max(0.1, (window[i].timestamp - window[i - 1].timestamp) / 1000);
    const intervals = Math.max(1, Math.round(dtSec));
    expectedIntervals += intervals;
    if (dtSec > 1.6) {
      missedIntervals += intervals - 1;
    }
  }
  const missingSampleRatio =
    expectedIntervals > 0 ? clamp(missedIntervals / expectedIntervals, 0, 0.9) : 0;

  // Single-sample outlier spike dampening (anti-false-alarm guard on noisy telemetry)
  let spikeSuppressed = false;
  const effectiveLatencies = window.map((s) => Math.max(0, s.latencyMs));
  if (window.length >= 4) {
    const prevLatencies = effectiveLatencies.slice(0, -1);
    const prevMedian = median(prevLatencies);
    const prevLatest = effectiveLatencies[effectiveLatencies.length - 2];
    const currentLat = effectiveLatencies[effectiveLatencies.length - 1];
    const isIsolatedSpike =
      currentLat > prevMedian * 2.4 + 140 &&
      prevLatest <= prevMedian * 1.6 + 60 &&
      latest.failureRate < 0.25 &&
      latest.throughputKbps > 600;
    if (isIsolatedSpike) {
      effectiveLatencies[effectiveLatencies.length - 1] = Math.round(
        prevMedian + (currentLat - prevMedian) * 0.22,
      );
      spikeSuppressed = true;
    }
  }

  // Time-aware Fast & Slow EWMA
  let ewmaLatFast = effectiveLatencies[0];
  let ewmaLatSlow = effectiveLatencies[0];
  let ewmaThroughput = Math.max(0, window[0].throughputKbps);
  let ewmaFailure = clamp(window[0].failureRate, 0, 1);

  for (let i = 1; i < window.length; i += 1) {
    const dtSec = clamp((window[i].timestamp - window[i - 1].timestamp) / 1000, 0.25, 10);
    const alphaFast = 1 - Math.exp(-dtSec / 2.2);
    const alphaSlow = 1 - Math.exp(-dtSec / 7.5);

    ewmaLatFast = alphaFast * effectiveLatencies[i] + (1 - alphaFast) * ewmaLatFast;
    ewmaLatSlow = alphaSlow * effectiveLatencies[i] + (1 - alphaSlow) * ewmaLatSlow;
    ewmaThroughput = alphaFast * Math.max(0, window[i].throughputKbps) + (1 - alphaFast) * ewmaThroughput;
    ewmaFailure = alphaFast * clamp(window[i].failureRate, 0, 1) + (1 - alphaFast) * ewmaFailure;
  }

  // OLS Trend-Slopes over most recent up to 10 online samples
  const slopeSliceStart = Math.max(0, window.length - 10);
  const slopeSamples = window.slice(slopeSliceStart);
  const slopeLatencies = effectiveLatencies.slice(slopeSliceStart);

  const latencySlopeMsPerSec = computeOlsSlopePerSec(
    slopeSamples.map((s, idx) => ({ timestamp: s.timestamp, value: slopeLatencies[idx] })),
  );
  const throughputSlopeKbpsPerSec = computeOlsSlopePerSec(
    slopeSamples.map((s) => ({ timestamp: s.timestamp, value: s.throughputKbps })),
  );
  const failureSlopePerSec = computeOlsSlopePerSec(
    slopeSamples.map((s) => ({ timestamp: s.timestamp, value: s.failureRate })),
  );

  const latencyVolatilityMs = stdDev(slopeLatencies);
  const ewmaDivergence = Math.max(0, ewmaLatFast - ewmaLatSlow);

  // Transparent normalized signal contributions (0..1 each)
  const levelScore = clamp((ewmaLatFast - 95) / 580, 0, 1);
  const latSlopeNorm = clamp((latencySlopeMsPerSec - 8) / 70, 0, 1);
  const tputSlopeNorm = clamp((-throughputSlopeKbpsPerSec - 120) / 1200, 0, 1);
  const failSlopeNorm = clamp((failureSlopePerSec - 0.008) / 0.055, 0, 1);
  const slopeScore = clamp(
    latSlopeNorm * 0.45 + tputSlopeNorm * 0.25 + failSlopeNorm * 0.3,
    0,
    1,
  );
  const ewmaDivergenceScore = clamp((ewmaDivergence - 25) / 180, 0, 1);
  const failureScore = clamp((ewmaFailure - 0.02) / 0.36, 0, 1);
  const throughputScore = clamp((1600 - ewmaThroughput) / 1450, 0, 1);

  const weightedForecast =
    0.03 +
    levelScore * 0.25 +
    slopeScore * 0.24 +
    ewmaDivergenceScore * 0.16 +
    failureScore * 0.22 +
    throughputScore * 0.13;

  // Ensure sustained severe EWMA levels register high risk even once slope flattens
  const sustainedSeverity = clamp(
    Math.max(
      failureScore * 0.78,
      levelScore * 0.72,
      throughputScore * 0.68,
      levelScore * 0.45 + failureScore * 0.45 + throughputScore * 0.2,
    ),
    0,
    0.95,
  );

  const degradationProbability = Number(
    clamp(Math.max(weightedForecast, sustainedSeverity), 0.02, 0.98).toFixed(3),
  );

  let riskLevel: RiskLevel = 'nominal';
  if (degradationProbability >= 0.68) riskLevel = 'critical';
  else if (degradationProbability >= 0.32) riskLevel = 'elevated';

  // Extrapolate warning lead time / remaining outage window from trend slopes
  const horizonEstimates: number[] = [];
  if (latencySlopeMsPerSec > 8 && ewmaLatFast < CRITICAL_LATENCY_MS) {
    horizonEstimates.push((CRITICAL_LATENCY_MS - ewmaLatFast) / latencySlopeMsPerSec);
  }
  if (failureSlopePerSec > 0.008 && ewmaFailure < CRITICAL_FAILURE_RATE) {
    horizonEstimates.push((CRITICAL_FAILURE_RATE - ewmaFailure) / failureSlopePerSec);
  }
  if (throughputSlopeKbpsPerSec < -80 && ewmaThroughput > CRITICAL_THROUGHPUT_KBPS) {
    horizonEstimates.push(
      (ewmaThroughput - CRITICAL_THROUGHPUT_KBPS) / -throughputSlopeKbpsPerSec,
    );
  }

  let predictedOutageWindowSec: number | null = null;
  let warningLeadTimeSec: number | null = null;

  if (horizonEstimates.length > 0 && degradationProbability >= 0.24) {
    const minHorizon = Math.min(...horizonEstimates);
    predictedOutageWindowSec = Math.round(clamp(minHorizon, 2, 45));
    warningLeadTimeSec = predictedOutageWindowSec;
  } else if (degradationProbability >= 0.32) {
    // Steady degraded condition (e.g. fixed high latency or low bandwidth without active slope)
    predictedOutageWindowSec = Math.round(clamp((1 - degradationProbability) * 38, 4, 28));
    warningLeadTimeSec = predictedOutageWindowSec;
  }

  // Honest confidence calculation reflecting sample count, missing gaps, volatility & spike dampening
  const sampleSufficiency = clamp(window.length / 7, 0.25, 1);
  const gapPenalty = missingSampleRatio * 0.35;
  const relVolatility = latencyVolatilityMs / Math.max(120, ewmaLatFast);
  const volatilityPenalty = clamp((relVolatility - 0.28) * 0.35, 0, 0.25);
  const spikePenalty = spikeSuppressed ? 0.12 : 0;

  const confidence = Number(
    clamp(
      0.94 * sampleSufficiency - gapPenalty - volatilityPenalty - spikePenalty,
      0.2,
      0.96,
    ).toFixed(2),
  );

  const sourceTag = latest.source === 'simulated' ? 'Simulated telemetry' : 'Live telemetry';
  const slopeSummary =
    Math.abs(latencySlopeMsPerSec) >= 6
      ? `, slope ${latencySlopeMsPerSec > 0 ? '+' : ''}${latencySlopeMsPerSec.toFixed(1)} ms/s`
      : '';
  const spikeNote = spikeSuppressed ? ' (isolated spike damped to avoid false alarm)' : '';
  const gapNote =
    missingSampleRatio > 0.15
      ? ` · ${Math.round(missingSampleRatio * 100)}% missing samples`
      : '';

  const explanation =
    riskLevel === 'nominal'
      ? `${sourceTag}: EWMA latency ${Math.round(ewmaLatFast)} ms (slow ${Math.round(ewmaLatSlow)} ms)${slopeSummary}, ${(ewmaFailure * 100).toFixed(1)}% fail${spikeNote}${gapNote} — link nominal.`
      : `${sourceTag}: EWMA latency ${Math.round(ewmaLatFast)} ms${slopeSummary}, ${(ewmaFailure * 100).toFixed(1)}% fail, ${Math.round(ewmaThroughput)} Kbps — ${riskLevel.toUpperCase()} risk (${Math.round(degradationProbability * 100)}%)${gapNote}.`;

  return {
    degradationProbability,
    confidence,
    warningLeadTimeSec,
    predictedOutageWindowSec,
    riskLevel,
    basis: 'ewma-trend-slope-forecaster',
    methodLabel: 'EWMA + OLS Trend-Slope Forecaster',
    explanation,
    diagnostics: {
      ewmaLatencyFastMs: Math.round(ewmaLatFast),
      ewmaLatencySlowMs: Math.round(ewmaLatSlow),
      latencySlopeMsPerSec: Number(latencySlopeMsPerSec.toFixed(2)),
      ewmaThroughputKbps: Math.round(ewmaThroughput),
      throughputSlopeKbpsPerSec: Number(throughputSlopeKbpsPerSec.toFixed(1)),
      ewmaFailureRate: Number(ewmaFailure.toFixed(3)),
      failureSlopePerSec: Number(failureSlopePerSec.toFixed(4)),
      latencyVolatilityMs: Math.round(latencyVolatilityMs),
      sampleCount: window.length,
      missingSampleRatio: Number(missingSampleRatio.toFixed(2)),
      spikeSuppressed,
      signalBreakdown: {
        levelScore: Number(levelScore.toFixed(2)),
        slopeScore: Number(slopeScore.toFixed(2)),
        ewmaDivergenceScore: Number(ewmaDivergenceScore.toFixed(2)),
        failureScore: Number(failureScore.toFixed(2)),
        throughputScore: Number(throughputScore.toFixed(2)),
      },
    },
  };
}
