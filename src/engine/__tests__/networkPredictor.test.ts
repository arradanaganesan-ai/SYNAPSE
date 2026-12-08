import { describe, expect, it } from 'vitest';
import {
  computeCalibrationMetrics,
  updateCalibrationCheckpoints,
} from '@/engine/calibrationTracker';
import { computeOlsSlopePerSec, evaluateNetworkRisk } from '@/engine/networkPredictor';
import { advanceSimulatorTick, generateSimulatedSample } from '@/engine/networkSimulator';
import type {
  NetworkSimulatorState,
  NetworkTelemetrySample,
  PredictionCheckpoint,
} from '@/types/synapse';

function makeSample(
  ts: number,
  overrides: Partial<NetworkTelemetrySample> = {},
): NetworkTelemetrySample {
  return {
    id: `sample-${ts}`,
    timestamp: ts,
    label: '12:00:00',
    latencyMs: 42,
    throughputKbps: 14000,
    failureRate: 0.005,
    jitterMs: 8,
    online: true,
    source: 'simulated',
    profile: 'normal',
    ...overrides,
  };
}

describe('Phase 2 EWMA + Trend-Slope Forecaster & Calibration', () => {
  it('handles empty or single-sample history gracefully without NaN', () => {
    const emptyPred = evaluateNetworkRisk([]);
    expect(emptyPred.riskLevel).toBe('nominal');
    expect(Number.isNaN(emptyPred.degradationProbability)).toBe(false);

    const onePred = evaluateNetworkRisk([makeSample(1000)]);
    expect(onePred.riskLevel).toBe('nominal');
    expect(onePred.confidence).toBeLessThan(0.5);
  });

  it('maintains nominal risk with high TN calibration under normal conditions', () => {
    const samples: NetworkTelemetrySample[] = [];
    let checkpoints: PredictionCheckpoint[] = [];

    for (let i = 0; i < 16; i += 1) {
      const s = makeSample(1_000_000 + i * 1000, {
        latencyMs: 38 + (i % 3) * 4,
        throughputKbps: 14200 - (i % 2) * 300,
        failureRate: 0.005,
      });
      samples.push(s);
      const pred = evaluateNetworkRisk(samples);
      expect(pred.riskLevel).toBe('nominal');
      expect(pred.degradationProbability).toBeLessThan(0.2);
      checkpoints = updateCalibrationCheckpoints(checkpoints, s, pred, {
        horizonMs: 8000,
        minSpacingMs: 3000,
      });
    }

    const metrics = computeCalibrationMetrics(checkpoints);
    expect(metrics.resolvedCount).toBeGreaterThan(0);
    expect(metrics.fp).toBe(0);
    expect(metrics.tn).toBeGreaterThan(0);
    expect(metrics.falseAlarmRate).toBe(0);
  });

  it('predicts gradual degradation before disconnection during a 15s simulator ramp and tracks TP lead time', () => {
    let sim: NetworkSimulatorState = {
      enabled: true,
      profile: 'low-bandwidth',
      scheduledOutage: {
        active: true,
        totalDurationSec: 15,
        remainingSec: 15,
        stage: 'warning',
        autoReconnectAfterSec: 10,
        offlineElapsedSec: 0,
      },
    };

    const samples: NetworkTelemetrySample[] = [];
    let checkpoints: PredictionCheckpoint[] = [];
    let firstWarningSec: number | null = null;

    // 3 normal baseline samples first
    for (let i = 0; i < 3; i += 1) {
      const s = makeSample(1_000_000 + i * 1000);
      samples.push(s);
      const pred = evaluateNetworkRisk(samples);
      checkpoints = updateCalibrationCheckpoints(checkpoints, s, pred);
    }

    // Run 15s outage ramp
    for (let sec = 1; sec <= 15; sec += 1) {
      sim = advanceSimulatorTick(sim, 1).nextState;
      const s = generateSimulatedSample(sim, 1_003_000 + sec * 1000, 0.5);
      samples.push(s);
      const pred = evaluateNetworkRisk(samples);

      if (
        firstWarningSec === null &&
        (pred.riskLevel === 'elevated' || pred.riskLevel === 'critical')
      ) {
        firstWarningSec = 15 - sec;
        expect(pred.diagnostics.latencySlopeMsPerSec).toBeGreaterThan(10);
        expect(pred.diagnostics.ewmaLatencyFastMs).toBeGreaterThan(
          pred.diagnostics.ewmaLatencySlowMs,
        );
        expect(pred.warningLeadTimeSec).toBeGreaterThan(0);
      }

      checkpoints = updateCalibrationCheckpoints(checkpoints, s, pred, {
        horizonMs: 12000,
        minSpacingMs: 2500,
      });
    }

    // Warning must fire strictly before disconnection (positive lead time)
    expect(firstWarningSec).not.toBeNull();
    expect(firstWarningSec!).toBeGreaterThanOrEqual(4);

    const metrics = computeCalibrationMetrics(checkpoints);
    expect(metrics.tp).toBeGreaterThan(0);
    expect(metrics.meanObservedLeadTimeSec).toBeGreaterThan(0);
  });

  it('detects sudden disconnection immediately and records unwarned outage as FN in calibration', () => {
    const samples: NetworkTelemetrySample[] = [];
    let checkpoints: PredictionCheckpoint[] = [];

    for (let i = 0; i < 5; i += 1) {
      const s = makeSample(1_000_000 + i * 1000);
      samples.push(s);
      const pred = evaluateNetworkRisk(samples);
      checkpoints = updateCalibrationCheckpoints(checkpoints, s, pred);
    }

    // Sudden unwarned drop at t=6s
    const dropSample = makeSample(1_006_000, {
      online: false,
      latencyMs: 0,
      throughputKbps: 0,
      failureRate: 1.0,
      profile: 'disconnected',
    });
    samples.push(dropSample);
    const dropPred = evaluateNetworkRisk(samples);
    expect(dropPred.riskLevel).toBe('offline');
    expect(dropPred.degradationProbability).toBe(1);
    expect(dropPred.predictedOutageWindowSec).toBe(0);

    checkpoints = updateCalibrationCheckpoints(checkpoints, dropSample, dropPred);
    const metrics = computeCalibrationMetrics(checkpoints);
    expect(metrics.fn).toBeGreaterThan(0);
  });

  it('recovers smoothly back to nominal after an outage and reconnection phase', () => {
    const samples: NetworkTelemetrySample[] = [
      makeSample(1000, { latencyMs: 580, throughputKbps: 350, failureRate: 0.42 }),
      makeSample(2000, {
        online: false,
        latencyMs: 0,
        throughputKbps: 0,
        failureRate: 1,
        profile: 'disconnected',
      }),
      makeSample(3000, { latencyMs: 190, throughputKbps: 2600, failureRate: 0.1, profile: 'reconnecting' }),
      makeSample(4000, { latencyMs: 60, throughputKbps: 11000, failureRate: 0.01, profile: 'normal' }),
      makeSample(5000, { latencyMs: 42, throughputKbps: 14200, failureRate: 0.005, profile: 'normal' }),
      makeSample(6000, { latencyMs: 39, throughputKbps: 14500, failureRate: 0.004, profile: 'normal' }),
      makeSample(7000, { latencyMs: 40, throughputKbps: 14600, failureRate: 0.004, profile: 'normal' }),
    ];

    const pred = evaluateNetworkRisk(samples);
    expect(pred.riskLevel).toBe('nominal');
    expect(pred.degradationProbability).toBeLessThan(0.25);
  });

  it('suppresses isolated single-sample latency spikes to prevent false alarms, but escalates if sustained', () => {
    const base = [
      makeSample(1000, { latencyMs: 40 }),
      makeSample(2000, { latencyMs: 42 }),
      makeSample(3000, { latencyMs: 39 }),
      makeSample(4000, { latencyMs: 44 }),
    ];

    // Single isolated spike (misleading telemetry)
    const spiked = [
      ...base,
      makeSample(5000, { latencyMs: 760, throughputKbps: 9000, failureRate: 0.02 }),
    ];
    const spikePred = evaluateNetworkRisk(spiked);
    expect(spikePred.diagnostics.spikeSuppressed).toBe(true);
    expect(spikePred.riskLevel).toBe('nominal');

    // Second consecutive elevated sample confirms real degradation
    const confirmed = [
      ...spiked,
      makeSample(6000, { latencyMs: 790, throughputKbps: 850, failureRate: 0.25 }),
    ];
    const confirmedPred = evaluateNetworkRisk(confirmed);
    expect(confirmedPred.diagnostics.spikeSuppressed).toBe(false);
    expect(confirmedPred.riskLevel).not.toBe('nominal');
  });

  it('handles missing samples with timestamp gaps and penalizes confidence transparently', () => {
    // 6s gap between samples (missing 5 expected intervals)
    const gapped = [
      makeSample(1000, { latencyMs: 45 }),
      makeSample(7000, { latencyMs: 50 }),
      makeSample(13000, { latencyMs: 48 }),
      makeSample(19000, { latencyMs: 52 }),
    ];
    const dense = [
      makeSample(1000, { latencyMs: 45 }),
      makeSample(2000, { latencyMs: 50 }),
      makeSample(3000, { latencyMs: 48 }),
      makeSample(4000, { latencyMs: 52 }),
    ];

    const gappedPred = evaluateNetworkRisk(gapped);
    const densePred = evaluateNetworkRisk(dense);
    expect(gappedPred.diagnostics.missingSampleRatio).toBeGreaterThan(0.5);
    expect(gappedPred.confidence).toBeLessThan(densePred.confidence);
    expect(computeOlsSlopePerSec([{ timestamp: 1000, value: 40 }, { timestamp: 1000, value: 50 }])).toBe(0);
  });

  it('records False Positives (FP) and Brier score honestly when predicted risk does not materialize', () => {
    let checkpoints: PredictionCheckpoint[] = [
      {
        id: 'cp-false-alarm',
        issuedAt: 1_000_000,
        horizonAt: 1_010_000,
        predictedProbability: 0.65,
        predictedDegraded: true,
        warningLeadTimeSec: 5,
        source: 'simulated',
        resolved: false,
      },
    ];

    const healthyAtHorizon = makeSample(1_011_000, {
      latencyMs: 38,
      throughputKbps: 14500,
      failureRate: 0.005,
    });
    const pred = evaluateNetworkRisk([healthyAtHorizon]);
    checkpoints = updateCalibrationCheckpoints(checkpoints, healthyAtHorizon, pred);

    const metrics = computeCalibrationMetrics(checkpoints);
    expect(metrics.fp).toBe(1);
    expect(metrics.precision).toBe(0);
    expect(metrics.brierScore).toBeCloseTo(0.423, 2); // (0.65 - 0)^2 = 0.4225
  });
});
