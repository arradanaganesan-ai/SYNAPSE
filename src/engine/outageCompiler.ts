import { computeDownstreamCounts, estimateTaskLoss } from '@/engine/lossEstimator';
import {
  analyzeDependencyGraph,
  getUnmetDependencies,
} from '@/engine/workDependencyGraph';
import type {
  CompiledTaskDecision,
  CompilerAction,
  CompilerBucket,
  CompilerPlan,
  LossEstimate,
  NetworkPrediction,
  NetworkTelemetrySample,
  WorkTask,
} from '@/types/synapse';

const NOMINAL_PLANNING_HORIZON_MS = 60_000;

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

export interface TaskTimingEstimate {
  transferMs: number;
  totalMs: number;
  compressedTotalMs: number;
}

/**
 * Estimate transfer and execution timing (ms) under current telemetry.
 * Also calculates compressed payload timing (45% transfer volume) for payloads >= 180 KB.
 */
export function estimateTaskTiming(
  task: WorkTask,
  telemetry: NetworkTelemetrySample | undefined,
): TaskTimingEstimate {
  if (!telemetry || !telemetry.online || telemetry.throughputKbps <= 0) {
    return {
      transferMs: Infinity,
      totalMs: Infinity,
      compressedTotalMs: Infinity,
    };
  }

  const transferMs = ((task.dataSizeKb * 8) / telemetry.throughputKbps) * 1000;
  const retryMultiplier = 1 + clamp(telemetry.failureRate, 0, 0.95) * 1.5;
  const totalMs = Math.round(
    (task.estimatedExecutionMs + transferMs + telemetry.latencyMs) * retryMultiplier,
  );

  const compressedTransferMs =
    task.dataSizeKb >= 180 ? transferMs * 0.45 : transferMs;
  const compressedTotalMs = Math.round(
    (task.estimatedExecutionMs + compressedTransferMs + telemetry.latencyMs) *
      retryMultiplier,
  );

  return {
    transferMs: Math.round(transferMs),
    totalMs,
    compressedTotalMs,
  };
}

/**
 * Outage-Window Compiler (Centerpiece Algorithm of SYNAPSE).
 *
 * Objective Function:
 * Maximize total model-estimated interruption loss avoided across tasks scheduled
 * inside the uncertainty-adjusted usable network budget:
 *   max sum(L_i)  subject to  sum(T_i) <= B_usable  and  DAG precedence constraints
 *
 * Uncertainty Accounting:
 * Predicted window W is scaled by a confidence factor and reduced by a safety margin
 * covering RTT jitter and forecasting uncertainty. Low prediction confidence yields a
 * larger safety margin and smaller usable execution budget.
 */
export function compileOutagePlan(
  tasks: WorkTask[],
  telemetry: NetworkTelemetrySample | undefined,
  prediction: NetworkPrediction,
  now = Date.now(),
): { plan: CompilerPlan; evaluatedTasks: WorkTask[] } {
  const dag = analyzeDependencyGraph(tasks);
  const downstreamCounts = computeDownstreamCounts(tasks);
  const lossMap = new Map<string, LossEstimate>();
  for (const task of tasks) {
    lossMap.set(
      task.id,
      estimateTaskLoss(task, {
        now,
        downstreamCount: downstreamCounts.get(task.id) ?? 0,
      }),
    );
  }

  const isOnline = Boolean(telemetry?.online);
  const rawWindowMs =
    !isOnline
      ? 0
      : prediction.predictedOutageWindowSec !== null
        ? Math.max(0, prediction.predictedOutageWindowSec * 1000)
        : NOMINAL_PLANNING_HORIZON_MS;

  const confidenceFactor = Number(
    clamp(0.45 + 0.5 * prediction.confidence, 0.45, 0.95).toFixed(2),
  );
  const jitterGuardMs = isOnline
    ? Math.min(2500, Math.round((telemetry?.latencyMs ?? 40) * 2 + 450))
    : 0;
  const safetyMarginMs =
    rawWindowMs === 0
      ? 0
      : Math.min(
          rawWindowMs,
          Math.max(Math.round(rawWindowMs * (1 - confidenceFactor)), jitterGuardMs),
        );
  const usableBudgetMs = Math.max(0, rawWindowMs - safetyMarginMs);

  // Track already-synced idempotency keys to guard against duplicate submissions
  const seenSyncedKeys = new Set<string>();
  const syncedIds = new Set<string>();
  for (const t of tasks) {
    if (t.status === 'synced') {
      syncedIds.add(t.id);
      if (t.idempotencyKey) seenSyncedKeys.add(t.idempotencyKey);
    }
  }

  const taskMap = new Map(tasks.map((t) => [t.id, t]));
  const decisionsMap = new Map<string, CompiledTaskDecision>();
  const duplicateKeySet = new Set<string>(seenSyncedKeys);
  const duplicateBlockedIds = new Set<string>();
  const unsafeNonIdempotentIds = new Set<string>();

  for (const t of tasks) {
    if (t.status === 'synced') continue;
    if (t.idempotencyKey && duplicateKeySet.has(t.idempotencyKey)) {
      duplicateBlockedIds.add(t.id);
    } else if (t.idempotencyKey) {
      duplicateKeySet.add(t.idempotencyKey);
    }

    if (
      !t.idempotent &&
      !t.reversible &&
      (prediction.riskLevel === 'critical' || prediction.riskLevel === 'elevated')
    ) {
      unsafeNonIdempotentIds.add(t.id);
    }
  }

  const blockedSet = new Set(dag.blockedTaskIds);
  const completedOrScheduled = new Set<string>(syncedIds);
  const pendingIds = new Set(
    tasks
      .filter(
        (t) =>
          t.status !== 'synced' &&
          !blockedSet.has(t.id) &&
          !duplicateBlockedIds.has(t.id),
      )
      .map((t) => t.id),
  );

  let remainingBudgetMs = usableBudgetMs;
  let allocatedBudgetMs = 0;

  // Iterative DAG frontier scheduling prioritizing loss avoided per unit time
  while (pendingIds.size > 0 && isOnline && remainingBudgetMs > 0) {
    const frontier: Array<{
      task: WorkTask;
      timing: TaskTimingEstimate;
      loss: LossEstimate;
      effectiveDurationMs: number;
      useCompression: boolean;
      efficiencyScore: number;
    }> = [];

    for (const id of pendingIds) {
      const task = taskMap.get(id)!;
      if (unsafeNonIdempotentIds.has(id)) continue;

      const unmet = getUnmetDependencies(task, completedOrScheduled);
      if (unmet.length > 0) continue;

      const timing = estimateTaskTiming(task, telemetry);
      const loss = lossMap.get(id)!;

      const fitsNormal = timing.totalMs <= remainingBudgetMs;
      const fitsCompressed =
        !fitsNormal &&
        task.dataSizeKb >= 180 &&
        prediction.riskLevel !== 'nominal' &&
        timing.compressedTotalMs <= remainingBudgetMs;

      if (!fitsNormal && !fitsCompressed) continue;

      const effectiveDurationMs = fitsCompressed
        ? timing.compressedTotalMs
        : timing.totalMs;
      const unlockBonus = (downstreamCounts.get(id) ?? 0) * 14;
      const urgencyBoost =
        task.deadlineAt - now <= 120_000
          ? 24
          : task.deadlineAt - now <= 300_000
            ? 10
            : 0;
      const lossPerSec = loss.score / Math.max(0.25, effectiveDurationMs / 1000);
      const efficiencyScore = lossPerSec + unlockBonus + urgencyBoost;

      frontier.push({
        task,
        timing,
        loss,
        effectiveDurationMs,
        useCompression: fitsCompressed,
        efficiencyScore,
      });
    }

    if (frontier.length === 0) break;

    frontier.sort((a, b) => b.efficiencyScore - a.efficiencyScore);
    const chosen = frontier[0];
    const { task, timing, loss, effectiveDurationMs, useCompression } = chosen;

    remainingBudgetMs = Math.max(0, remainingBudgetMs - effectiveDurationMs);
    allocatedBudgetMs += effectiveDurationMs;
    completedOrScheduled.add(task.id);
    pendingIds.delete(task.id);

    const action: CompilerAction = useCompression
      ? 'COMPRESS_AND_SEND'
      : 'COMPLETE_NOW';
    const lossPerSec = Number(
      (loss.score / Math.max(0.25, effectiveDurationMs / 1000)).toFixed(1),
    );

    decisionsMap.set(task.id, {
      taskId: task.id,
      bucket: 'COMPLETE_NOW',
      action,
      estimatedTransferMs: timing.transferMs,
      estimatedTotalMs: effectiveDurationMs,
      lossScore: loss.score,
      lossAvoidedPerSec: lossPerSec,
      fitsWindow: true,
      cumulativeBudgetUsedMs: allocatedBudgetMs,
      blockedBy: [],
      explanation: useCompression
        ? `Compressed est. ${(effectiveDurationMs / 1000).toFixed(1)}s fits inside ${(usableBudgetMs / 1000).toFixed(1)}s usable budget (${lossPerSec} loss/s); compress ${task.dataSizeKb} KB payload and complete before outage.`
        : `Est. ${(effectiveDurationMs / 1000).toFixed(1)}s fits inside ${(usableBudgetMs / 1000).toFixed(1)}s usable budget (${lossPerSec} loss/s, model loss ${loss.score}/100) — complete now.`,
    });
  }

  // Classify all remaining non-synced tasks in topological order where available
  const orderedIds = [
    ...dag.topologicalOrder,
    ...tasks.map((t) => t.id).filter((id) => !dag.topologicalOrder.includes(id)),
  ];

  const nonCompletingSet = new Set<string>();
  for (const id of orderedIds) {
    const task = taskMap.get(id);
    if (!task) continue;

    if (task.status === 'synced') {
      const loss = lossMap.get(id)!;
      decisionsMap.set(id, {
        taskId: id,
        bucket: 'COMPLETE_NOW',
        action: 'COMPLETE_NOW',
        estimatedTransferMs: 0,
        estimatedTotalMs: 0,
        lossScore: loss.score,
        lossAvoidedPerSec: 0,
        fitsWindow: true,
        cumulativeBudgetUsedMs: allocatedBudgetMs,
        blockedBy: [],
        explanation: 'Already synchronised and verified; no execution window required.',
      });
      continue;
    }

    if (decisionsMap.has(id)) continue;

    const timing = estimateTaskTiming(task, telemetry);
    const loss = lossMap.get(id)!;
    const lossPerSec = Number.isFinite(timing.totalMs)
      ? Number((loss.score / Math.max(0.25, timing.totalMs / 1000)).toFixed(1))
      : 0;

    // 1. Structural DAG or duplicate idempotency block
    if (blockedSet.has(id)) {
      nonCompletingSet.add(id);
      decisionsMap.set(id, {
        taskId: id,
        bucket: 'BLOCKED',
        action: 'POSTPONE',
        estimatedTransferMs: timing.transferMs,
        estimatedTotalMs: timing.totalMs,
        lossScore: loss.score,
        lossAvoidedPerSec: lossPerSec,
        fitsWindow: false,
        cumulativeBudgetUsedMs: allocatedBudgetMs,
        blockedBy: task.dependencies,
        unsafeReason: dag.blockedReasons[id],
        explanation: `Blocked in dependency graph: ${dag.blockedReasons[id]}.`,
      });
      continue;
    }

    if (duplicateBlockedIds.has(id)) {
      nonCompletingSet.add(id);
      decisionsMap.set(id, {
        taskId: id,
        bucket: 'BLOCKED',
        action: 'POSTPONE',
        estimatedTransferMs: timing.transferMs,
        estimatedTotalMs: timing.totalMs,
        lossScore: loss.score,
        lossAvoidedPerSec: lossPerSec,
        fitsWindow: false,
        cumulativeBudgetUsedMs: allocatedBudgetMs,
        blockedBy: [],
        unsafeReason: `Duplicate idempotency key (${task.idempotencyKey})`,
        explanation: `Blocked duplicate/unsafe replay: idempotency key "${task.idempotencyKey}" is already synced or scheduled.`,
      });
      continue;
    }

    // 2. Upstream dependency was not completed/scheduled
    const unmet = getUnmetDependencies(task, completedOrScheduled);
    if (unmet.length > 0) {
      nonCompletingSet.add(id);
      decisionsMap.set(id, {
        taskId: id,
        bucket: 'BLOCKED',
        action: task.offlineCapable ? 'CHECKPOINT_PROTECT' : 'POSTPONE',
        estimatedTransferMs: timing.transferMs,
        estimatedTotalMs: timing.totalMs,
        lossScore: loss.score,
        lossAvoidedPerSec: lossPerSec,
        fitsWindow: false,
        cumulativeBudgetUsedMs: allocatedBudgetMs,
        blockedBy: unmet,
        explanation: `Blocked by unfinished upstream prerequisite(s) [${unmet.join(', ')}] that could not finish inside the usable window.${task.offlineCapable ? ' Draft state protected locally.' : ''}`,
      });
      continue;
    }

    // 3. Unsafe non-idempotent irreversible task under unstable link
    if (unsafeNonIdempotentIds.has(id)) {
      nonCompletingSet.add(id);
      if (task.offlineCapable) {
        decisionsMap.set(id, {
          taskId: id,
          bucket: 'PROTECT_LOCALLY',
          action: 'CHECKPOINT_PROTECT',
          estimatedTransferMs: timing.transferMs,
          estimatedTotalMs: timing.totalMs,
          lossScore: loss.score,
          lossAvoidedPerSec: lossPerSec,
          fitsWindow: false,
          cumulativeBudgetUsedMs: allocatedBudgetMs,
          blockedBy: [],
          unsafeReason: 'Non-idempotent irreversible operation guarded during link instability',
          explanation: `Protected locally: non-idempotent irreversible operation held back under ${prediction.riskLevel} risk to prevent partial corruption.`,
        });
      } else {
        decisionsMap.set(id, {
          taskId: id,
          bucket: 'BLOCKED',
          action: 'POSTPONE',
          estimatedTransferMs: timing.transferMs,
          estimatedTotalMs: timing.totalMs,
          lossScore: loss.score,
          lossAvoidedPerSec: lossPerSec,
          fitsWindow: false,
          cumulativeBudgetUsedMs: allocatedBudgetMs,
          blockedBy: [],
          unsafeReason: 'Non-idempotent irreversible server action unsafe during degradation',
          explanation: `Blocked for safety: non-idempotent irreversible server operation cannot be safely retried under ${prediction.riskLevel} conditions.`,
        });
      }
      continue;
    }

    // 4. Offline or exceeds remaining usable network budget
    nonCompletingSet.add(id);
    if (!isOnline && !task.offlineCapable) {
      decisionsMap.set(id, {
        taskId: id,
        bucket: 'BLOCKED',
        action: 'POSTPONE',
        estimatedTransferMs: Infinity,
        estimatedTotalMs: Infinity,
        lossScore: loss.score,
        lossAvoidedPerSec: 0,
        fitsWindow: false,
        cumulativeBudgetUsedMs: allocatedBudgetMs,
        blockedBy: [],
        unsafeReason: 'Requires active upstream connection',
        explanation: `Blocked while offline: server-bound operation cannot execute locally (model loss ${loss.score}/100).`,
      });
      continue;
    }

    const isHighValueOrOfflineWork =
      task.offlineCapable &&
      (loss.score >= 38 ||
        task.priority === 'critical' ||
        task.priority === 'high' ||
        !isOnline);

    if (isHighValueOrOfflineWork) {
      decisionsMap.set(id, {
        taskId: id,
        bucket: 'PROTECT_LOCALLY',
        action: 'CHECKPOINT_PROTECT',
        estimatedTransferMs: timing.transferMs,
        estimatedTotalMs: timing.totalMs,
        lossScore: loss.score,
        lossAvoidedPerSec: lossPerSec,
        fitsWindow: false,
        cumulativeBudgetUsedMs: allocatedBudgetMs,
        blockedBy: [],
        explanation: !isOnline
          ? `Link offline: ${task.dataSizeKb} KB payload protected locally (model loss ${loss.score}/100) for safe replay after reconnect.`
          : `Est. ${(timing.totalMs / 1000).toFixed(1)}s exceeds ${(remainingBudgetMs / 1000).toFixed(1)}s remaining usable budget (margin ${(safetyMarginMs / 1000).toFixed(1)}s at ${Math.round(prediction.confidence * 100)}% confidence); checkpointed locally (model loss ${loss.score}/100).`,
      });
    } else {
      decisionsMap.set(id, {
        taskId: id,
        bucket: 'DEFER',
        action: 'POSTPONE',
        estimatedTransferMs: timing.transferMs,
        estimatedTotalMs: timing.totalMs,
        lossScore: loss.score,
        lossAvoidedPerSec: lossPerSec,
        fitsWindow: false,
        cumulativeBudgetUsedMs: allocatedBudgetMs,
        blockedBy: [],
        explanation: `Deferred noncritical operation (model loss ${loss.score}/100, est. ${(timing.totalMs / 1000).toFixed(1)}s) to preserve remaining ${(remainingBudgetMs / 1000).toFixed(1)}s budget for higher-impact work.`,
      });
    }
  }

  // Merge compiler decisions back onto tasks and sort cleanly
  const bucketRank: Record<CompilerBucket, number> = {
    COMPLETE_NOW: 0,
    PROTECT_LOCALLY: 1,
    BLOCKED: 2,
    DEFER: 3,
  };

  const evaluatedTasks = tasks
    .map((task) => {
      const dec = decisionsMap.get(task.id)!;
      const loss = lossMap.get(task.id)!;

      let nextStatus = task.status;
      if (task.status !== 'synced' && task.status !== 'executing' && task.status !== 'failed') {
        if (dec.bucket === 'COMPLETE_NOW') nextStatus = 'queued';
        else if (dec.bucket === 'PROTECT_LOCALLY') nextStatus = 'protected';
        else if (dec.bucket === 'BLOCKED') nextStatus = 'blocked';
        else nextStatus = 'deferred';
      }

      const priorityScore =
        task.status === 'synced'
          ? 0
          : Math.max(1, Math.round(loss.score + dec.lossAvoidedPerSec * 0.4));

      return {
        ...task,
        status: nextStatus,
        recommendedAction: dec.action,
        compilerBucket: dec.bucket,
        lossEstimate: loss,
        estimatedTotalMs: dec.estimatedTotalMs,
        priorityScore,
        priorityExplanation: `${dec.explanation} ${loss.factorsExplanation}`,
      };
    })
    .sort((a, b) => {
      if (a.status === 'synced' && b.status !== 'synced') return 1;
      if (b.status === 'synced' && a.status !== 'synced') return -1;
      const bucketDiff =
        bucketRank[a.compilerBucket ?? 'DEFER'] -
        bucketRank[b.compilerBucket ?? 'DEFER'];
      if (bucketDiff !== 0) return bucketDiff;
      return b.priorityScore - a.priorityScore;
    });

  const decisions = evaluatedTasks
    .filter((t) => t.status !== 'synced')
    .map((t) => decisionsMap.get(t.id)!);

  const counts: Record<CompilerBucket, number> = {
    COMPLETE_NOW: 0,
    PROTECT_LOCALLY: 0,
    DEFER: 0,
    BLOCKED: 0,
  };
  let totalModelLossAtRisk = 0;
  let protectedOrCompletedLoss = 0;

  for (const t of evaluatedTasks) {
    const lossScore = t.lossEstimate?.score ?? t.lossImpactScore;
    if (t.status !== 'synced') {
      totalModelLossAtRisk += lossScore;
      const bucket = t.compilerBucket ?? 'DEFER';
      counts[bucket] += 1;
      if (bucket === 'COMPLETE_NOW' || bucket === 'PROTECT_LOCALLY') {
        protectedOrCompletedLoss += lossScore;
      }
    }
  }

  const objectiveSummary = !isOnline
    ? `Link offline: 0s execution budget; ${counts.PROTECT_LOCALLY} task(s) checkpoint-protected, ${counts.BLOCKED} blocked, ${counts.DEFER} deferred.`
    : `Window ${(rawWindowMs / 1000).toFixed(1)}s − safety margin ${(safetyMarginMs / 1000).toFixed(1)}s (${Math.round(prediction.confidence * 100)}% conf.) = ${(usableBudgetMs / 1000).toFixed(1)}s usable budget (${(allocatedBudgetMs / 1000).toFixed(1)}s allocated to ${counts.COMPLETE_NOW} task(s)).`;

  return {
    plan: {
      compiledAt: now,
      predictedWindowMs: rawWindowMs,
      confidenceFactor,
      safetyMarginMs,
      usableBudgetMs,
      allocatedBudgetMs,
      remainingBudgetMs: Math.max(0, usableBudgetMs - allocatedBudgetMs),
      objectiveSummary,
      dag,
      decisions,
      counts,
      totalModelLossAtRisk,
      protectedOrCompletedLoss,
    },
    evaluatedTasks,
  };
}
