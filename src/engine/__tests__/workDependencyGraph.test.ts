import { describe, expect, it } from 'vitest';
import {
  analyzeDependencyGraph,
  wouldCreateCycle,
} from '@/engine/workDependencyGraph';
import type { WorkTask } from '@/types/synapse';

function makeTask(id: string, deps: string[] = [], overrides: Partial<WorkTask> = {}): WorkTask {
  return {
    id,
    name: `Task ${id}`,
    priority: 'medium',
    dataSizeKb: 50,
    deadlineAt: 2_000_000,
    dependencies: deps,
    estimatedExecutionMs: 400,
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
    createdAt: 1_000_000,
    updatedAt: 1_000_000,
    ...overrides,
  };
}

describe('workDependencyGraph (DAG)', () => {
  it('validates an acyclic graph and produces valid topological order', () => {
    const tasks = [
      makeTask('C', ['B']),
      makeTask('A', []),
      makeTask('B', ['A']),
      makeTask('D', ['A'], { lossImpactScore: 90 }),
    ];
    const dag = analyzeDependencyGraph(tasks);
    expect(dag.valid).toBe(true);
    expect(dag.hasCycle).toBe(false);
    expect(dag.missingDependencies).toHaveLength(0);
    expect(dag.duplicateIds).toHaveLength(0);
    expect(dag.blockedTaskIds).toHaveLength(0);
    expect(dag.topologicalOrder.indexOf('A')).toBeLessThan(dag.topologicalOrder.indexOf('B'));
    expect(dag.topologicalOrder.indexOf('B')).toBeLessThan(dag.topologicalOrder.indexOf('C'));
    expect(dag.topologicalOrder.indexOf('A')).toBeLessThan(dag.topologicalOrder.indexOf('D'));
  });

  it('detects missing dependency references and duplicate task IDs', () => {
    const tasks = [
      makeTask('A', []),
      makeTask('A', []),
      makeTask('B', ['GHOST-99']),
    ];
    const dag = analyzeDependencyGraph(tasks);
    expect(dag.valid).toBe(false);
    expect(dag.duplicateIds).toContain('A');
    expect(dag.missingDependencies).toEqual([{ taskId: 'B', missingDepId: 'GHOST-99' }]);
    expect(dag.blockedTaskIds).toContain('B');
  });

  it('detects dependency cycles and propagates blocks to downstream tasks', () => {
    const tasks = [
      makeTask('A', ['C']),
      makeTask('B', ['A']),
      makeTask('C', ['B']),
      makeTask('D', ['C']),
    ];
    const dag = analyzeDependencyGraph(tasks);
    expect(dag.valid).toBe(false);
    expect(dag.hasCycle).toBe(true);
    expect(dag.cyclePath.length).toBeGreaterThanOrEqual(3);
    expect(dag.blockedTaskIds).toContain('A');
    expect(dag.blockedTaskIds).toContain('B');
    expect(dag.blockedTaskIds).toContain('C');
    expect(dag.blockedTaskIds).toContain('D');
  });

  it('prevents creating new cycles via wouldCreateCycle', () => {
    const tasks = [makeTask('A', []), makeTask('B', ['A']), makeTask('C', ['B'])];
    expect(wouldCreateCycle(tasks, 'A', 'C')).toBe(true);
    expect(wouldCreateCycle(tasks, 'A', 'A')).toBe(true);
    expect(wouldCreateCycle(tasks, 'C', 'A')).toBe(false);
  });
});
