import type { LossEstimate, TaskPriority, WorkTask } from '@/types/synapse';

const PRIORITY_IMPACT_BASE: Record<TaskPriority, number> = {
  critical: 36,
  high: 26,
  medium: 16,
  low: 7,
};

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

/**
 * Estimate the model-generated interruption loss for a task (0..100).
 *
 * Explicitly produces a deterministic model estimate (not measured real-world loss)
 * combining:
 * - Unprotected work & payload volume at risk
 * - Estimated human/field time required to recreate the work
 * - User & downstream dependency impact
 * - Deadline urgency
 * - Mitigation from checkpoint resumability & offline execution capability
 */
export function estimateTaskLoss(
  task: WorkTask,
  options?: { now?: number; downstreamCount?: number },
): LossEstimate {
  const now = options?.now ?? Date.now();
  const downstreamCount = options?.downstreamCount ?? 0;

  if (task.status === 'synced') {
    return {
      taskId: task.id,
      score: 0,
      workAtRiskScore: 0,
      recreationCostScore: 0,
      userImpactScore: 0,
      urgencyScore: 0,
      resumabilityReduction: 0,
      offlineMitigation: 0,
      isModelEstimate: true,
      factorsExplanation:
        'Model estimate: 0/100 interruption loss (operation already synchronised).',
    };
  }

  // 1. Work at risk: larger uncheckpointed payloads / partial progress risk higher loss
  const sizeFactor = clamp(Math.log10(Math.max(10, task.dataSizeKb)) * 7.5, 4, 22);
  const workAtRiskScore = Number(
    clamp(sizeFactor * (task.checkpointed ? 0.55 : 1.0), 2, 22).toFixed(1),
  );

  // 2. Time to recreate work (minutes)
  const inferredMinutes =
    task.recreationMinutes ??
    Math.max(3, Math.round(task.dataSizeKb / 35) + (task.priority === 'critical' ? 12 : 4));
  const recreationCostScore = Number(clamp(inferredMinutes * 0.85, 3, 24).toFixed(1));

  // 3. User impact + downstream dependency cascade
  const cascadeBonus = Math.min(12, downstreamCount * 5);
  const userImpactScore = Number(
    clamp(
      PRIORITY_IMPACT_BASE[task.priority] * 0.65 +
        task.lossImpactScore * 0.22 +
        cascadeBonus,
      6,
      44,
    ).toFixed(1),
  );

  // 4. Deadline urgency
  const minsRemaining = (task.deadlineAt - now) / 60_000;
  let urgencyScore = 3;
  if (minsRemaining <= 1) urgencyScore = 20;
  else if (minsRemaining <= 3) urgencyScore = 15;
  else if (minsRemaining <= 6) urgencyScore = 10;
  else if (minsRemaining <= 15) urgencyScore = 6;

  // 5. Resumability & offline capability mitigations
  const resumabilityReduction = Number(
    ((task.idempotent ? 4 : 0) + (task.checkpointed ? 5 : 0) + (task.reversible ? 2 : 0)).toFixed(1),
  );
  const offlineMitigation = task.offlineCapable ? 5 : 0;

  const rawScore =
    workAtRiskScore +
    recreationCostScore +
    userImpactScore +
    urgencyScore -
    resumabilityReduction -
    offlineMitigation;

  const score = Math.round(clamp(rawScore, 5, 100));

  const factors: string[] = [
    `user impact ${userImpactScore}`,
    `recreation ~${inferredMinutes}m (+${recreationCostScore})`,
    `work at risk +${workAtRiskScore}`,
    `urgency +${urgencyScore}`,
  ];
  if (downstreamCount > 0) {
    factors.push(`${downstreamCount} dependent task(s)`);
  }
  if (resumabilityReduction > 0) {
    factors.push(`resumable -${resumabilityReduction}`);
  }
  if (offlineMitigation > 0) {
    factors.push(`offline-capable -${offlineMitigation}`);
  }

  return {
    taskId: task.id,
    score,
    workAtRiskScore,
    recreationCostScore,
    userImpactScore,
    urgencyScore,
    resumabilityReduction,
    offlineMitigation,
    isModelEstimate: true,
    factorsExplanation: `Model-estimated loss ${score}/100 (${factors.join(', ')}).`,
  };
}

/**
 * Compute downstream dependent counts for every task in the list.
 */
export function computeDownstreamCounts(tasks: WorkTask[]): Map<string, number> {
  const children = new Map<string, string[]>();
  for (const t of tasks) children.set(t.id, []);
  for (const t of tasks) {
    for (const dep of t.dependencies) {
      children.get(dep)?.push(t.id);
    }
  }

  const counts = new Map<string, number>();
  for (const t of tasks) {
    const visited = new Set<string>();
    const queue = [...(children.get(t.id) ?? [])];
    while (queue.length > 0) {
      const next = queue.shift()!;
      if (visited.has(next)) continue;
      visited.add(next);
      queue.push(...(children.get(next) ?? []));
    }
    counts.set(t.id, visited.size);
  }
  return counts;
}
