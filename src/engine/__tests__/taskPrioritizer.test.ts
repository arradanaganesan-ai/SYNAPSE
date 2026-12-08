import { describe, expect, it } from 'vitest';
import { createInitialTasks } from '@/engine/seedWorkspace';
import { calculateSurvivalScore, evaluateTaskQueue } from '@/engine/taskPrioritizer';
import type { NetworkPrediction, NetworkTelemetrySample } from '@/types/synapse';

describe('taskPrioritizer', () => {
  const now = 1_700_000_000_000;
  const dummyDiagnostics = {
    ewmaLatencyFastMs: 650,
    ewmaLatencySlowMs: 300,
    latencySlopeMsPerSec: 30,
    ewmaThroughputKbps: 180,
    throughputSlopeKbpsPerSec: -200,
    ewmaFailureRate: 0.4,
    failureSlopePerSec: 0.03,
    latencyVolatilityMs: 45,
    sampleCount: 6,
    missingSampleRatio: 0,
    spikeSuppressed: false,
    signalBreakdown: {
      levelScore: 0.8,
      slopeScore: 0.7,
      ewmaDivergenceScore: 0.8,
      failureScore: 0.8,
      throughputScore: 0.8,
    },
  };

  it('protects large tasks and prioritises critical small tasks during critical risk window', () => {
    const tasks = createInitialTasks(now);
    const telemetry: NetworkTelemetrySample = {
      id: 'sim-1',
      timestamp: now,
      label: '12:00:00',
      latencyMs: 650,
      throughputKbps: 180,
      failureRate: 0.4,
      jitterMs: 90,
      online: true,
      source: 'simulated',
      profile: 'packet-loss',
    };
    const prediction: NetworkPrediction = {
      degradationProbability: 0.85,
      confidence: 0.88,
      warningLeadTimeSec: 6,
      predictedOutageWindowSec: 6,
      riskLevel: 'critical',
      basis: 'ewma-trend-slope-forecaster',
      methodLabel: 'EWMA + OLS Trend-Slope Forecaster',
      explanation: 'Simulated critical risk',
      diagnostics: dummyDiagnostics,
    };

    const evaluated = evaluateTaskQueue(tasks, telemetry, prediction, now);
    const smallCritical = evaluated.find((t) => t.id === 'TSK-101')!;
    const checklistDependent = evaluated.find((t) => t.id === 'TSK-102')!;
    const largeMedia = evaluated.find((t) => t.id === 'TSK-103')!;

    expect(smallCritical.recommendedAction).toBe('COMPLETE_NOW');
    expect(smallCritical.priorityExplanation.length).toBeGreaterThan(15);
    expect(checklistDependent.compilerBucket).toBe('PROTECT_LOCALLY');
    expect(checklistDependent.status).toBe('protected');
    expect(largeMedia.compilerBucket).toBe('BLOCKED');
    expect(evaluated[0].id).toBe('TSK-101');
  });

  it('marks offline-capable tasks protected when disconnected and computes survival score', () => {
    const tasks = createInitialTasks(now);
    const offlineTelemetry: NetworkTelemetrySample = {
      id: 'sim-off',
      timestamp: now,
      label: '12:00:01',
      latencyMs: 0,
      throughputKbps: 0,
      failureRate: 1,
      jitterMs: 0,
      online: false,
      source: 'simulated',
      profile: 'disconnected',
    };
    const offlinePred: NetworkPrediction = {
      degradationProbability: 1,
      confidence: 0.99,
      warningLeadTimeSec: 0,
      predictedOutageWindowSec: 0,
      riskLevel: 'offline',
      basis: 'ewma-trend-slope-forecaster',
      methodLabel: 'EWMA + OLS Trend-Slope Forecaster',
      explanation: 'Offline',
      diagnostics: dummyDiagnostics,
    };

    const evaluated = evaluateTaskQueue(tasks, offlineTelemetry, offlinePred, now);
    const independentOfflineTask = evaluated.find((t) => t.id === 'TSK-104')!;
    const dependentChecklist = evaluated.find((t) => t.id === 'TSK-102')!;
    const authTask = evaluated.find((t) => t.id === 'TSK-101')!;

    expect(independentOfflineTask.recommendedAction).toBe('CHECKPOINT_PROTECT');
    expect(independentOfflineTask.status).toBe('protected');
    expect(dependentChecklist.recommendedAction).toBe('CHECKPOINT_PROTECT');
    expect(dependentChecklist.compilerBucket).toBe('BLOCKED');
    expect(authTask.compilerBucket).toBe('BLOCKED');

    const score = calculateSurvivalScore(evaluated);
    expect(score).toBeGreaterThan(55);
    expect(score).toBeLessThanOrEqual(100);
  });
});
