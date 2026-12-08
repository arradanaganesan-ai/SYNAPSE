import { describe, expect, it } from 'vitest';
import { computeDownstreamCounts, estimateTaskLoss } from '@/engine/lossEstimator';
import type { WorkTask } from '@/types/synapse';

function makeTask(id: string, overrides: Partial<WorkTask> = {}): WorkTask {
  return {
    id,
    name: `Task ${id}`,
    priority: 'medium',
    dataSizeKb: 80,
    deadlineAt: 1_000_000 + 600_000,
    dependencies: [],
    estimatedExecutionMs: 400,
    lossImpactScore: 50,
    offlineCapable: true,
    reversible: true,
    idempotent: true,
    idempotencyKey: `idem-${id}`,
    status: 'queued',
    recommendedAction: 'COMPLETE_NOW',
    priorityScore: 50,
    priorityExplanation: '',
    progressPct: 0,
    checkpointed: false,
    createdAt: 1_000_000,
    updatedAt: 1_000_000,
    ...overrides,
  };
}

describe('lossEstimator', () => {
  const now = 1_000_000;

  it('explicitly marks outputs as model-generated estimates and ranks high-loss urgent work above low-loss work', () => {
    const highLossUrgent = makeTask('HI', {
      priority: 'critical',
      lossImpactScore: 95,
      deadlineAt: now + 45_000,
      recreationMinutes: 25,
      checkpointed: false,
      offlineCapable: false,
    });
    const lowLossRelaxed = makeTask('LO', {
      priority: 'low',
      lossImpactScore: 20,
      deadlineAt: now + 900_000,
      recreationMinutes: 3,
      checkpointed: true,
      offlineCapable: true,
    });

    const hiEst = estimateTaskLoss(highLossUrgent, { now, downstreamCount: 2 });
    const loEst = estimateTaskLoss(lowLossRelaxed, { now, downstreamCount: 0 });

    expect(hiEst.isModelEstimate).toBe(true);
    expect(loEst.isModelEstimate).toBe(true);
    expect(hiEst.factorsExplanation).toContain('Model-estimated loss');
    expect(hiEst.score).toBeGreaterThan(loEst.score + 30);
  });

  it('computes transitive downstream counts accurately', () => {
    const tasks = [
      makeTask('A'),
      makeTask('B', { dependencies: ['A'] }),
      makeTask('C', { dependencies: ['B'] }),
    ];
    const counts = computeDownstreamCounts(tasks);
    expect(counts.get('A')).toBe(2);
    expect(counts.get('B')).toBe(1);
    expect(counts.get('C')).toBe(0);
  });
});
