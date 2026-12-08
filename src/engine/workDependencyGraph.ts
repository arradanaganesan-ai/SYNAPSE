import type { DagValidationResult, WorkTask } from '@/types/synapse';

/**
 * Validate and analyze the Work Dependency Graph (DAG).
 *
 * Performs:
 * 1. Duplicate task ID detection.
 * 2. Missing dependency detection.
 * 3. Directed cycle detection via 3-color DFS (returns exact cycle path).
 * 4. Topological sort (Kahn's algorithm) ordered by lossImpactScore desc on ties.
 * 5. Structural blocked-task detection (cycles, missing deps, failed/blocked ancestors).
 */
export function analyzeDependencyGraph(tasks: WorkTask[]): DagValidationResult {
  const seenIds = new Set<string>();
  const duplicateIds: string[] = [];
  const taskMap = new Map<string, WorkTask>();

  for (const task of tasks) {
    if (seenIds.has(task.id)) {
      duplicateIds.push(task.id);
    } else {
      seenIds.add(task.id);
      taskMap.set(task.id, task);
    }
  }

  const missingDependencies: Array<{ taskId: string; missingDepId: string }> = [];
  for (const task of taskMap.values()) {
    for (const depId of task.dependencies) {
      if (!taskMap.has(depId)) {
        missingDependencies.push({ taskId: task.id, missingDepId: depId });
      }
    }
  }

  // 3-color DFS for cycle detection (0 = unvisited, 1 = visiting, 2 = visited)
  // Edge direction: depId -> task.id (prerequisite to dependent)
  const dependents = new Map<string, string[]>();
  for (const id of taskMap.keys()) {
    dependents.set(id, []);
  }
  for (const task of taskMap.values()) {
    for (const depId of task.dependencies) {
      if (taskMap.has(depId)) {
        dependents.get(depId)!.push(task.id);
      }
    }
  }

  const color = new Map<string, 0 | 1 | 2>();
  const stack: string[] = [];
  let cyclePath: string[] = [];

  const dfs = (nodeId: string): boolean => {
    color.set(nodeId, 1);
    stack.push(nodeId);

    for (const nextId of dependents.get(nodeId) ?? []) {
      const nextColor = color.get(nextId) ?? 0;
      if (nextColor === 1) {
        const startIdx = stack.indexOf(nextId);
        cyclePath = [...stack.slice(startIdx), nextId];
        return true;
      }
      if (nextColor === 0 && dfs(nextId)) {
        return true;
      }
    }

    stack.pop();
    color.set(nodeId, 2);
    return false;
  };

  for (const id of taskMap.keys()) {
    if ((color.get(id) ?? 0) === 0 && dfs(id)) {
      break;
    }
  }

  const hasCycle = cyclePath.length > 0;

  // Kahn's topological sort for valid edges
  const inDegree = new Map<string, number>();
  for (const task of taskMap.values()) {
    const validDeps = task.dependencies.filter((d) => taskMap.has(d));
    inDegree.set(task.id, new Set(validDeps).size);
  }

  const ready: WorkTask[] = [];
  for (const task of taskMap.values()) {
    if ((inDegree.get(task.id) ?? 0) === 0) {
      ready.push(task);
    }
  }
  ready.sort((a, b) => b.lossImpactScore - a.lossImpactScore);

  const topologicalOrder: string[] = [];
  while (ready.length > 0) {
    const current = ready.shift()!;
    topologicalOrder.push(current.id);
    for (const nextId of dependents.get(current.id) ?? []) {
      const nextDeg = (inDegree.get(nextId) ?? 0) - 1;
      inDegree.set(nextId, nextDeg);
      if (nextDeg === 0) {
        const nextTask = taskMap.get(nextId);
        if (nextTask) {
          ready.push(nextTask);
          ready.sort((a, b) => b.lossImpactScore - a.lossImpactScore);
        }
      }
    }
  }

  // Structural & runtime blocked-task detection
  const cycleSet = new Set(cyclePath);
  const blockedReasons: Record<string, string> = {};

  for (const miss of missingDependencies) {
    blockedReasons[miss.taskId] = `Missing dependency reference: ${miss.missingDepId}`;
  }
  for (const id of cycleSet) {
    blockedReasons[id] = `Dependency cycle detected: ${cyclePath.join(' -> ')}`;
  }

  // Propagate structural blocks downstream (cycles, missing deps, failed ancestors)
  let changed = true;
  while (changed) {
    changed = false;
    for (const task of taskMap.values()) {
      if (blockedReasons[task.id]) continue;
      if (task.status === 'synced') continue;

      for (const depId of task.dependencies) {
        const parent = taskMap.get(depId);
        if (!parent) {
          blockedReasons[task.id] = `Missing upstream task ${depId}`;
          changed = true;
          break;
        }
        if (blockedReasons[depId]) {
          blockedReasons[task.id] = `Blocked by invalid upstream task ${depId}`;
          changed = true;
          break;
        }
        if (parent.status === 'failed') {
          blockedReasons[task.id] = `Upstream dependency ${depId} is in failed state`;
          changed = true;
          break;
        }
      }
    }
  }

  const blockedTaskIds = Object.keys(blockedReasons);
  const valid =
    !hasCycle && missingDependencies.length === 0 && duplicateIds.length === 0;

  return {
    valid,
    hasCycle,
    cyclePath,
    missingDependencies,
    duplicateIds,
    topologicalOrder,
    blockedTaskIds,
    blockedReasons,
  };
}

/**
 * Return unmet prerequisite IDs for a task given a set of completed/scheduled IDs.
 */
export function getUnmetDependencies(
  task: WorkTask,
  completedIds: Set<string>,
): string[] {
  return task.dependencies.filter((depId) => !completedIds.has(depId));
}

/**
 * Check whether adding `candidateDepId` to `taskId` would introduce a cycle.
 */
export function wouldCreateCycle(
  tasks: WorkTask[],
  taskId: string,
  candidateDepId: string,
): boolean {
  if (taskId === candidateDepId) return true;
  const simulated = tasks.map((t) =>
    t.id === taskId
      ? { ...t, dependencies: Array.from(new Set([...t.dependencies, candidateDepId])) }
      : t,
  );
  return analyzeDependencyGraph(simulated).hasCycle;
}
