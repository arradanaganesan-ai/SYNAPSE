import { describe, expect, it, vi } from 'vitest';
import {
  buildBenchmarkWorkload,
  generateScenarioTrace,
  runBenchmarkExperiment,
} from '@/engine/benchmarkEngine';
import {
  computeSummaryStats,
  exportBenchmarkCsv,
  exportBenchmarkJson,
} from '@/engine/benchmarkMetrics';
import * as networkPredictor from '@/engine/networkPredictor';
import * as outageCompiler from '@/engine/outageCompiler';

describe('Phase 6 benchmarkEngine & benchmarkMetrics', () => {
  it('produces bit-for-bit deterministic results for identical seed, scenario, and workload', () => {
    const runA = runBenchmarkExperiment({
      scenarioId: 'gradual-outage',
      workloadId: 'fieldkit-mixed',
      baseSeed: 424242,
      trialCount: 3,
    });
    const runB = runBenchmarkExperiment({
      scenarioId: 'gradual-outage',
      workloadId: 'fieldkit-mixed',
      baseSeed: 424242,
      trialCount: 3,
    });

    expect(runA.trials).toEqual(runB.trials);
    expect(runA.aggregates).toEqual(runB.aggregates);
  });

  it('provides identical workloads and traces to all 3 modes independently', () => {
    const baseTime = 1_700_000_000_000;
    const trace = generateScenarioTrace('gradual-outage', 12345, baseTime);
    const w1 = buildBenchmarkWorkload('fieldkit-mixed', baseTime);
    const w2 = buildBenchmarkWorkload('fieldkit-mixed', baseTime);

    expect(w1).toEqual(w2);
    expect(trace.outageStartTickSec).toBe(16);
    expect(trace.reconnectTickSec).toBe(26);

    const run = runBenchmarkExperiment({
      scenarioId: 'gradual-outage',
      workloadId: 'fieldkit-mixed',
      baseSeed: 12345,
      trialCount: 1,
    });
    const t0 = run.trials[0];
    expect(t0.modes.baseline.totalCriticalTasks).toBe(
      t0.modes.reactive.totalCriticalTasks,
    );
    expect(t0.modes.reactive.totalCriticalTasks).toBe(
      t0.modes.synapse.totalCriticalTasks,
    );
  });

  it('isolates Baseline and Reactive modes from SYNAPSE predictive logic while SYNAPSE invokes it', () => {
    const predictSpy = vi.spyOn(networkPredictor, 'evaluateNetworkRisk');
    const compilerSpy = vi.spyOn(outageCompiler, 'compileOutagePlan');

    // Run gradual outage trial: predictSpy & compilerSpy are invoked ONLY by Mode 3 (42 ticks)
    const run = runBenchmarkExperiment({
      scenarioId: 'gradual-outage',
      workloadId: 'fieldkit-mixed',
      baseSeed: 202604,
      trialCount: 1,
    });

    expect(predictSpy).toHaveBeenCalledTimes(run.durationSec);
    expect(compilerSpy).toHaveBeenCalledTimes(run.durationSec);

    predictSpy.mockRestore();
    compilerSpy.mockRestore();
  });

  it('demonstrates proactive SYNAPSE benefits on gradual-outage and honest overhead/miss cases on noisy/sudden traces', () => {
    const gradual = runBenchmarkExperiment({
      scenarioId: 'gradual-outage',
      workloadId: 'fieldkit-mixed',
      baseSeed: 202604,
      trialCount: 3,
    });
    const gradTrial = gradual.trials[0];
    expect(gradTrial.modes.synapse.avgWarningLeadTimeSec).toBeGreaterThan(0);
    expect(gradTrial.modes.synapse.criticalTasksCompletedBeforeOutage).toBeGreaterThanOrEqual(
      gradTrial.modes.baseline.criticalTasksCompletedBeforeOutage,
    );
    expect(gradTrial.modes.synapse.workPreservedPct).toBeGreaterThanOrEqual(
      gradTrial.modes.baseline.workPreservedPct,
    );

    // Sudden unwarned disconnection: zero warning lead time before cut
    const sudden = runBenchmarkExperiment({
      scenarioId: 'sudden-disconnection',
      workloadId: 'fieldkit-mixed',
      baseSeed: 202604,
      trialCount: 1,
    });
    expect(sudden.trials[0].modes.synapse.avgWarningLeadTimeSec).toBeNull();

    // Noisy link with zero outage: Baseline incurs 0ms checkpoint overhead while SYNAPSE pays overhead
    const noisy = runBenchmarkExperiment({
      scenarioId: 'noisy-false-alarm',
      workloadId: 'fieldkit-mixed',
      baseSeed: 202604,
      trialCount: 1,
    });
    expect(noisy.trials[0].outageOccurred).toBe(false);
    expect(noisy.trials[0].modes.baseline.checkpointOverheadMs).toBe(0);
    expect(noisy.trials[0].modes.synapse.checkpointOverheadMs).toBeGreaterThan(0);
    expect(noisy.trials[0].modes.synapse.recoveryTimeMs).toBeNull();
  });

  it('handles zero denominators and small samples honestly in statistical aggregation', () => {
    const emptyStats = computeSummaryStats([]);
    expect(emptyStats.sampleSize).toBe(0);
    expect(emptyStats.mean).toBeNull();
    expect(emptyStats.ci95HalfWidth).toBeNull();

    const nullStats = computeSummaryStats([null, null]);
    expect(nullStats.sampleSize).toBe(0);
    expect(nullStats.mean).toBeNull();

    const smallStats = computeSummaryStats([80, 90, 100]);
    expect(smallStats.sampleSize).toBe(3);
    expect(smallStats.mean).toBe(90);
    expect(smallStats.median).toBe(90);
    expect(smallStats.stdDev).toBe(10);
    // Confidence interval withheld for n < 5
    expect(smallStats.ci95HalfWidth).toBeNull();

    const largerStats = computeSummaryStats([80, 85, 90, 95, 100]);
    expect(largerStats.sampleSize).toBe(5);
    expect(largerStats.ci95HalfWidth).not.toBeNull();
    expect(largerStats.ci95HalfWidth!).toBeGreaterThan(0);
  });

  it('exports valid CSV and JSON preserving all trial and mode rows', () => {
    const run = runBenchmarkExperiment({
      scenarioId: 'packet-loss-burst',
      workloadId: 'critical-deadline-rush',
      baseSeed: 777,
      trialCount: 2,
    });

    const jsonStr = exportBenchmarkJson(run);
    const parsed = JSON.parse(jsonStr);
    expect(parsed.runId).toBe(run.runId);
    expect(parsed.trials).toHaveLength(2);

    const csvStr = exportBenchmarkCsv(run);
    const lines = csvStr.trim().split('\n');
    // 1 header + (2 trials * 3 modes) = 7 lines
    expect(lines).toHaveLength(7);
    expect(lines[0]).toContain('workPreservedPct');
    expect(lines[1]).toContain('baseline');
    expect(lines[2]).toContain('reactive');
    expect(lines[3]).toContain('synapse');
  });
});
