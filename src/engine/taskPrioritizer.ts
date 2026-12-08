import { compileOutagePlan, estimateTaskTiming } from '@/engine/outageCompiler';
import type {
  NetworkPrediction,
  NetworkTelemetrySample,
  WorkTask,
} from '@/types/synapse';

/**
 * Estimate transfer + execution time (ms) under current network conditions.
 */
export function estimateTransferDurationMs(
  task: WorkTask,
  telemetry: NetworkTelemetrySample | undefined,
): number {
  return estimateTaskTiming(task, telemetry).totalMs;
}

/**
 * Evaluate and schedule the task DAG using the Phase 3 Outage-Window Compiler.
 */
export function evaluateTaskQueue(
  tasks: WorkTask[],
  telemetry: NetworkTelemetrySample | undefined,
  prediction: NetworkPrediction,
  now = Date.now(),
): WorkTask[] {
  return compileOutagePlan(tasks, telemetry, prediction, now).evaluatedTasks;
}

/**
 * Compute User-Work Survival Score (0..100) from actual task states and model loss weights.
 */
export function calculateSurvivalScore(tasks: WorkTask[]): number {
  if (tasks.length === 0) return 100;

  let totalWeight = 0;
  let protectedWeight = 0;

  for (const task of tasks) {
    const weight = Math.max(10, task.lossEstimate?.score ?? task.lossImpactScore);
    totalWeight += weight;
    if (task.status === 'synced') {
      protectedWeight += weight;
    } else if (task.status === 'protected' || task.checkpointed) {
      protectedWeight += weight * 0.92;
    } else if (task.status === 'deferred') {
      protectedWeight += weight * 0.72;
    } else if (task.status === 'queued' || task.status === 'executing') {
      protectedWeight += weight * 0.55;
    } else if (task.status === 'blocked') {
      protectedWeight += weight * 0.35;
    }
  }

  return Math.round((protectedWeight / totalWeight) * 100);
}
