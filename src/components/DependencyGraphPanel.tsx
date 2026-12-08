import { useState } from 'react';
import { AlertTriangle, CheckCircle2, GitBranch } from 'lucide-react';
import type { DagValidationResult, TaskPriority, WorkTask } from '@/types/synapse';

interface DependencyGraphPanelProps {
  tasks: WorkTask[];
  dag: DagValidationResult;
  onReprioritiseTask?: (taskId: string, priority: TaskPriority) => void;
  onUpdateDependencies?: (taskId: string, dependencies: string[]) => void;
  onSyncTask?: (taskId: string) => void;
}

export function DependencyGraphPanel({
  tasks,
  dag,
  onReprioritiseTask,
  onUpdateDependencies,
  onSyncTask,
}: DependencyGraphPanelProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const visibleTasks = tasks.slice(0, 10);
  const idToTask = new Map(visibleTasks.map((t) => [t.id, t]));

  const depthMap = new Map<string, number>();
  const computeDepth = (id: string, visited = new Set<string>()): number => {
    if (depthMap.has(id)) return depthMap.get(id)!;
    if (visited.has(id)) return 0;
    visited.add(id);
    const t = idToTask.get(id);
    if (!t || t.dependencies.length === 0) {
      depthMap.set(id, 0);
      return 0;
    }
    const maxParent = Math.max(
      ...t.dependencies.map((d) => (idToTask.has(d) ? computeDepth(d, visited) : 0)),
    );
    const depth = maxParent + 1;
    depthMap.set(id, depth);
    return depth;
  };
  visibleTasks.forEach((t) => computeDepth(t.id));

  const layers: WorkTask[][] = [];
  for (const t of visibleTasks) {
    const d = depthMap.get(t.id) ?? 0;
    if (!layers[d]) layers[d] = [];
    layers[d].push(t);
  }

  const nodeWidth = 172;
  const nodeHeight = 62;
  const colGap = 50;
  const rowGap = 16;
  const maxRows = Math.max(1, ...layers.map((l) => l.length));
  const svgWidth = Math.max(480, layers.length * (nodeWidth + colGap) + 24);
  const svgHeight = Math.max(210, maxRows * (nodeHeight + rowGap) + 24);

  const positions = new Map<string, { x: number; y: number }>();
  layers.forEach((layer, colIdx) => {
    const x = 16 + colIdx * (nodeWidth + colGap);
    const layerHeight = layer.length * nodeHeight + (layer.length - 1) * rowGap;
    const startY = Math.max(12, (svgHeight - layerHeight) / 2);
    layer.forEach((t, rowIdx) => {
      positions.set(t.id, { x, y: startY + rowIdx * (nodeHeight + rowGap) });
    });
  });

  const selectedTask = selectedId ? idToTask.get(selectedId) : undefined;

  const toggleDep = (task: WorkTask, candidateId: string) => {
    if (!onUpdateDependencies) return;
    const has = task.dependencies.includes(candidateId);
    const nextDeps = has
      ? task.dependencies.filter((d) => d !== candidateId)
      : [...task.dependencies, candidateId];
    onUpdateDependencies(task.id, nextDeps);
  };

  return (
    <section className="panel rounded-2xl p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <GitBranch className="h-4 w-4 text-sage" />
          <h2 className="font-display text-base font-semibold text-warmgrey">
            Work Dependency Graph (DAG)
          </h2>
        </div>

        <span
          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono-num text-[10px] font-semibold ${
            dag.valid
              ? 'border-sage/35 bg-sage/15 text-sage'
              : 'border-clay/40 bg-clay/15 text-clay'
          }`}
        >
          {dag.valid ? (
            <>
              <CheckCircle2 className="h-3 w-3" />
              DAG Valid · {dag.topologicalOrder.length} Nodes
            </>
          ) : (
            <>
              <AlertTriangle className="h-3 w-3" />
              {dag.hasCycle ? `Cycle: ${dag.cyclePath.join('→')}` : 'Graph Validation Error'}
            </>
          )}
        </span>
      </div>

      <div className="mt-3 overflow-x-auto rounded-xl border border-hairline/80 bg-obsidian-deep/65 p-2">
        <svg
          viewBox={`0 0 ${svgWidth} ${svgHeight}`}
          className="h-60 w-full min-w-[480px]"
          role="img"
          aria-label="Work dependency graph"
        >
          <defs>
            <marker
              id="dep-arrow"
              markerWidth="8"
              markerHeight="8"
              refX="7"
              refY="4"
              orient="auto"
            >
              <path d="M0,1 L7,4 L0,7 Z" fill="rgba(182, 216, 206, 0.6)" />
            </marker>
          </defs>

          {/* Edges */}
          {visibleTasks.map((task) =>
            task.dependencies.map((depId) => {
              const from = positions.get(depId);
              const to = positions.get(task.id);
              if (!from || !to) return null;
              const x1 = from.x + nodeWidth;
              const y1 = from.y + nodeHeight / 2;
              const x2 = to.x;
              const y2 = to.y + nodeHeight / 2;
              const cx = (x1 + x2) / 2;
              const highlighted = selectedId === task.id || selectedId === depId;
              return (
                <path
                  key={`${depId}->${task.id}`}
                  d={`M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2 - 4} ${y2}`}
                  fill="none"
                  stroke={
                    highlighted ? 'rgba(182, 216, 206, 0.9)' : 'rgba(182, 216, 206, 0.34)'
                  }
                  strokeWidth={highlighted ? 2.2 : 1.5}
                  markerEnd="url(#dep-arrow)"
                />
              );
            }),
          )}

          {/* Nodes */}
          {visibleTasks.map((task) => {
            const pos = positions.get(task.id);
            if (!pos) return null;
            const isSelected = selectedId === task.id;
            const strokeColor =
              task.status === 'synced'
                ? '#d9d5cc'
                : task.compilerBucket === 'COMPLETE_NOW'
                  ? '#b6d8ce'
                  : task.compilerBucket === 'PROTECT_LOCALLY'
                    ? '#7fb89b'
                    : task.compilerBucket === 'BLOCKED'
                      ? '#b5615e'
                      : '#9ba1a4';

            const lossScore = task.lossEstimate?.score ?? task.lossImpactScore;
            const estLabel =
              task.status === 'synced'
                ? 'Synced'
                : Number.isFinite(task.estimatedTotalMs)
                  ? `${((task.estimatedTotalMs ?? 0) / 1000).toFixed(1)}s`
                  : 'Offline';

            return (
              <g
                key={task.id}
                transform={`translate(${pos.x}, ${pos.y})`}
                onClick={() => setSelectedId(isSelected ? null : task.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSelectedId(isSelected ? null : task.id);
                  }
                }}
                role="button"
                tabIndex={0}
                aria-label={`${task.id} ${task.name}, status ${task.status}, bucket ${task.compilerBucket ?? 'queued'}`}
                className="cursor-pointer outline-none"
              >
                <rect
                  width={nodeWidth}
                  height={nodeHeight}
                  rx={10}
                  fill={isSelected ? 'rgba(182, 216, 206, 0.14)' : 'rgba(10, 12, 13, 0.94)'}
                  stroke={strokeColor}
                  strokeWidth={isSelected ? 2.2 : 1.3}
                />
                <text
                  x={10}
                  y={17}
                  fill="#b6d8ce"
                  fontSize="9.5"
                  fontFamily="JetBrains Mono, monospace"
                  fontWeight="600"
                >
                  {task.id} · {task.status === 'synced' ? 'SYNCED' : task.compilerBucket}
                </text>
                <text
                  x={10}
                  y={34}
                  fill="#d9d5cc"
                  fontSize="11"
                  fontFamily="Inter, sans-serif"
                >
                  {task.name.length > 22 ? `${task.name.slice(0, 21)}…` : task.name}
                </text>
                <text
                  x={10}
                  y={50}
                  fill="#9ba1a4"
                  fontSize="9.5"
                  fontFamily="JetBrains Mono, monospace"
                >
                  Loss {lossScore} · {estLabel} · {task.dataSizeKb}KB
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {selectedTask && (
        <div className="mt-3 space-y-2.5 rounded-xl border border-mint/30 bg-mint/10 p-3.5 text-xs text-warmgrey">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-semibold text-mint">
              {selectedTask.id}: {selectedTask.name}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {onReprioritiseTask && selectedTask.status !== 'synced' && (
                <select
                  aria-label="Reprioritise selected task"
                  value={selectedTask.priority}
                  onChange={(e) =>
                    onReprioritiseTask(selectedTask.id, e.target.value as TaskPriority)
                  }
                  className="rounded-lg border border-mint/40 bg-graphite-2 px-2 py-1 text-[11px] text-mint outline-none"
                >
                  <option value="critical">Priority: Critical</option>
                  <option value="high">Priority: High</option>
                  <option value="medium">Priority: Medium</option>
                  <option value="low">Priority: Low</option>
                </select>
              )}
              {onSyncTask && selectedTask.status !== 'synced' && (
                <button
                  type="button"
                  onClick={() => onSyncTask(selectedTask.id)}
                  className="rounded-lg border border-sage/40 bg-sage/20 px-2.5 py-1 text-[11px] font-semibold text-sage hover:bg-sage/30"
                >
                  Complete Task
                </button>
              )}
            </div>
          </div>

          <p className="text-[11px] leading-relaxed text-ash">
            {selectedTask.priorityExplanation}
          </p>

          {onUpdateDependencies && selectedTask.status !== 'synced' && (
            <div>
              <div className="mb-1 text-[10px] font-medium uppercase tracking-wider text-ash">
                Toggle Prerequisite Edges (Cycle-Checked)
              </div>
              <div className="flex flex-wrap gap-1.5">
                {visibleTasks
                  .filter((candidate) => candidate.id !== selectedTask.id)
                  .map((candidate) => {
                    const active = selectedTask.dependencies.includes(candidate.id);
                    return (
                      <button
                        key={candidate.id}
                        type="button"
                        onClick={() => toggleDep(selectedTask, candidate.id)}
                        className={`rounded-md border px-2 py-0.5 font-mono-num text-[10px] transition ${
                          active
                            ? 'border-mint bg-mint/25 text-mint'
                            : 'border-hairline bg-graphite-2/70 text-ash hover:text-warmgrey'
                        }`}
                      >
                        {active ? '✓ ' : '+ '}
                        {candidate.id}
                      </button>
                    );
                  })}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
