import { describe, expect, it } from 'vitest';
import { compileOutagePlan } from '@/engine/outageCompiler';
import type {
  ForecastDiagnostics,
  NetworkPrediction,
  NetworkTelemetrySample,
  WorkTask,
} from '@/types/synapse';

const baseDiagnostics: ForecastDiagnostics = {
  ewmaLatencyFastMs: 120,
  ewmaLatencySlowMs: 90,
  latencySlopeMsPerSec: 12,
  ewmaThroughputKbps: 800,
  throughputSlopeKbpsPerSec: -100,
  ewmaFailureRate: 0.08,
  failureSlopePerSec: 0.01,
  latencyVolatilityMs: 25,
  sampleCount: 8,
  missingSampleRatio: 0,
  spikeSuppressed: false,
  signalBreakdown: {
    levelScore: 0.2,
    slopeScore: 0.2,
    ewmaDivergenceScore: 0.1,
    failureScore: 0.2,
    throughputScore: 0.3,
  },
};

function makePrediction(overrides: Partial<NetworkPrediction> = {}): NetworkPrediction {
  return {
    degradationProbability: 0.65,
    confidence: 0.9,
    warningLeadTimeSec: 8,
    predictedOutageWindowSec: 8,
    riskLevel: 'elevated',
    basis: 'ewma-trend-slope-forecaster',
    methodLabel: 'EWMA + OLS Trend-Slope Forecaster',
    explanation: 'Predicted degradation window',
    diagnostics: baseDiagnostics,
    ...overrides,
  };
}

function makeTelemetry(
  now: number,
  overrides: Partial<NetworkTelemetrySample> = {},
): NetworkTelemetrySample {
  return {
    id: 'tel-1',
    timestamp: now,
    label: '12:00:00',
    latencyMs: 180,
    throughputKbps: 600,
    failureRate: 0.1,
    jitterMs: 30,
    online: true,
    source: 'simulated',
    profile: 'low-bandwidth',
    ...overrides,
  };
}

function makeTask(id: string, now: number, overrides: Partial<WorkTask> = {}): WorkTask {
  return {
    id,
    name: `Task ${id}`,
    priority: 'medium',
    dataSizeKb: 30,
    deadlineAt: now + 300_000,
    dependencies: [],
    estimatedExecutionMs: 350,
    lossImpactScore: 60,
    offlineCapable: true,
    reversible: true,
    idempotent: true,
    idempotencyKey: `idem-${id}`,
    status: 'queued',
    recommendedAction: 'COMPLETE_NOW',
    priorityScore: 60,
    priorityExplanation: '',
    progressPct: 0,
    checkpointed: false,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe('outageCompiler', () => {
  const now = 1_700_000_000_000;

  it('schedules chained topological tasks when both fit the usable window, and blocks children of unfitting parents', () => {
    const tasks = [
      makeTask('P1', now, { priority: 'critical', dataSizeKb: 20, lossImpactScore: 90 }),
      makeTask('C1', now, {
        dependencies: ['P1'],
        priority: 'high',
        dataSizeKb: 25,
        lossImpactScore: 80,
      }),
      makeTask('HEAVY', now, {
        priority: 'high',
        dataSizeKb: 1500, // ~20s at 600 Kbps -> won't fit 8s window
        lossImpactScore: 78,
        offlineCapable: true,
      }),
      makeTask('AFTER_HEAVY', now, {
        dependencies: ['HEAVY'],
        priority: 'medium',
        dataSizeKb: 10,
        lossImpactScore: 55,
      }),
    ];

    const { plan, evaluatedTasks } = compileOutagePlan(
      tasks,
      makeTelemetry(now),
      makePrediction({ predictedOutageWindowSec: 8, confidence: 0.9 }),
      now,
    );

    const byId = new Map(evaluatedTasks.map((t) => [t.id, t]));
    expect(byId.get('P1')?.compilerBucket).toBe('COMPLETE_NOW');
    expect(byId.get('C1')?.compilerBucket).toBe('COMPLETE_NOW');
    expect(byId.get('HEAVY')?.compilerBucket).toBe('PROTECT_LOCALLY');
    expect(byId.get('AFTER_HEAVY')?.compilerBucket).toBe('BLOCKED');
    expect(plan.dag.valid).toBe(true);
  });

  it('prioritises high-loss and urgent deadline tasks over low-loss tasks in tight budgets', () => {
    // 5s window at ~500 Kbps, 150ms latency -> ~3.6s usable budget; each 120KB task takes ~2.7s so only 1 fits
    const tasks = [
      makeTask('LOW', now, {
        priority: 'low',
        dataSizeKb: 120,
        lossImpactScore: 20,
        deadlineAt: now + 900_000,
        offlineCapable: true,
      }),
      makeTask('URGENT_HIGH', now, {
        priority: 'critical',
        dataSizeKb: 120,
        lossImpactScore: 92,
        deadlineAt: now + 45_000,
        recreationMinutes: 25,
        offlineCapable: true,
      }),
    ];

    const { evaluatedTasks } = compileOutagePlan(
      tasks,
      makeTelemetry(now, { throughputKbps: 500, latencyMs: 150, failureRate: 0.05 }),
      makePrediction({ predictedOutageWindowSec: 5, confidence: 0.9 }),
      now,
    );

    const byId = new Map(evaluatedTasks.map((t) => [t.id, t]));
    expect(byId.get('URGENT_HIGH')?.compilerBucket).toBe('COMPLETE_NOW');
    expect(byId.get('LOW')?.compilerBucket).toBe('DEFER');
  });

  it('shrinks usable execution budget under low-confidence predictions', () => {
    const tasks = [
      makeTask('MED', now, {
        dataSizeKb: 170, // ~3.92s at 400 Kbps: fits 5.3s high-conf budget, exceeds 3.6s low-conf budget
        estimatedExecutionMs: 400,
      }),
    ];
    const telemetry = makeTelemetry(now, { throughputKbps: 400, latencyMs: 120, failureRate: 0 });

    const highConf = compileOutagePlan(
      tasks,
      telemetry,
      makePrediction({ predictedOutageWindowSec: 6, confidence: 0.92 }),
      now,
    );
    const lowConf = compileOutagePlan(
      tasks,
      telemetry,
      makePrediction({ predictedOutageWindowSec: 6, confidence: 0.3 }),
      now,
    );

    expect(lowConf.plan.safetyMarginMs).toBeGreaterThan(highConf.plan.safetyMarginMs);
    expect(lowConf.plan.usableBudgetMs).toBeLessThan(highConf.plan.usableBudgetMs);
    expect(highConf.evaluatedTasks[0].compilerBucket).toBe('COMPLETE_NOW');
    expect(lowConf.evaluatedTasks[0].compilerBucket).toBe('PROTECT_LOCALLY');
  });

  it('recomputes decisions cleanly when dependencies resolve or telemetry transitions to offline and back', () => {
    const baseTasks = [
      makeTask('A', now, { dataSizeKb: 20, priority: 'critical', lossImpactScore: 90 }),
      makeTask('B', now, {
        dependencies: ['A'],
        dataSizeKb: 30,
        priority: 'high',
        lossImpactScore: 80,
        offlineCapable: true,
      }),
      makeTask('SERVER_ONLY', now, {
        dataSizeKb: 15,
        offlineCapable: false,
        lossImpactScore: 70,
      }),
    ];

    // Offline recomputation
    const offlinePlan = compileOutagePlan(
      baseTasks,
      makeTelemetry(now, { online: false, throughputKbps: 0, failureRate: 1 }),
      makePrediction({ riskLevel: 'offline', predictedOutageWindowSec: 0 }),
      now,
    );
    const offMap = new Map(offlinePlan.evaluatedTasks.map((t) => [t.id, t]));
    expect(offMap.get('A')?.compilerBucket).toBe('PROTECT_LOCALLY');
    expect(offMap.get('SERVER_ONLY')?.compilerBucket).toBe('BLOCKED');

    // Dependency removal recomputation under online window
    const unblockedTasks = baseTasks.map((t) =>
      t.id === 'B' ? { ...t, dependencies: [] } : t,
    );
    const onlinePlan = compileOutagePlan(
      unblockedTasks,
      makeTelemetry(now, { online: true, throughputKbps: 12000, latencyMs: 40, failureRate: 0 }),
      makePrediction({ riskLevel: 'nominal', predictedOutageWindowSec: null, confidence: 0.92 }),
      now,
    );
    expect(onlinePlan.plan.counts.COMPLETE_NOW).toBe(3);
  });

  it('blocks duplicate idempotency keys and guards non-idempotent irreversible ops during degradation', () => {
    const tasks = [
      makeTask('DONE', now, { status: 'synced', idempotencyKey: 'shared-key-1' }),
      makeTask('DUP', now, { idempotencyKey: 'shared-key-1', lossImpactScore: 85 }),
      makeTask('UNSAFE_MUTATION', now, {
        idempotent: false,
        reversible: false,
        offlineCapable: false,
        dataSizeKb: 10,
        lossImpactScore: 80,
      }),
    ];

    const { evaluatedTasks } = compileOutagePlan(
      tasks,
      makeTelemetry(now, { throughputKbps: 8000, latencyMs: 220, failureRate: 0.2 }),
      makePrediction({ riskLevel: 'critical', predictedOutageWindowSec: 12, confidence: 0.85 }),
      now,
    );

    const byId = new Map(evaluatedTasks.map((t) => [t.id, t]));
    expect(byId.get('DUP')?.compilerBucket).toBe('BLOCKED');
    expect(byId.get('DUP')?.priorityExplanation).toMatch(/duplicate/i);
    expect(byId.get('UNSAFE_MUTATION')?.compilerBucket).toBe('BLOCKED');
    expect(byId.get('UNSAFE_MUTATION')?.priorityExplanation).toMatch(/non-idempotent/i);
  });
});
