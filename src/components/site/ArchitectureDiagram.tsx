import { useCallback, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { SourceBadge } from '@/components/ui/SourceBadge';

export type ArchitectureModuleId =
  | 'telemetry'
  | 'prediction'
  | 'compiler'
  | 'decisions'
  | 'persistence'
  | 'recovery'
  | 'fieldkit';

/** Topological order — every consecutive pair is a real edge in `EDGES`. */
const ORDER: ArchitectureModuleId[] = [
  'telemetry',
  'prediction',
  'compiler',
  'decisions',
  'persistence',
  'recovery',
  'fieldkit',
];

interface ArchitectureModule {
  id: ArchitectureModuleId;
  index: string;
  title: string;
  /** Node-box label; `title` is used in the detail panel. */
  short: string;
  /** Node-box sub-label: the file a reader would open first. */
  file: string;
  purpose: string;
  implementation: { file: string; role: string }[];
  outputs: string[];
  /** Flows that come back into this module (acks, writes). */
  returns?: string;
}

interface ArchitectureEdge {
  from: ArchitectureModuleId;
  to: ArchitectureModuleId;
  /** The actual payload that crosses this edge. */
  label: string;
}

/**
 * Every module and edge below is read off the source tree. Nothing here is
 * invented: function signatures, store names, route paths and lifecycle states
 * all exist verbatim in the files they name.
 */
const MODULES: ArchitectureModule[] = [
  {
    id: 'telemetry',
    index: '01',
    title: 'Network Telemetry',
    short: 'Telemetry',
    file: 'networkSimulator.ts',
    purpose:
      'One sample a second — latency, throughput, failure rate and jitter — each tagged live or simulated at the point of capture, so nothing downstream ever has to guess where a number came from.',
    implementation: [
      {
        file: 'networkService.ts',
        role: 'measureLiveNetworkSample() — the real browser connectivity probe',
      },
      {
        file: 'networkSimulator.ts',
        role: 'generateSimulatedSample(), advanceSimulatorTick(), resolveOutageStage()',
      },
      {
        file: 'networkSimulator.ts',
        role: 'NETWORK_PROFILES — six condition profiles and the six-stage outage ramp',
      },
    ],
    outputs: ['NetworkTelemetrySample[]', "TelemetrySource = 'live' | 'simulated'"],
  },
  {
    id: 'prediction',
    index: '02',
    title: 'Prediction Engine',
    short: 'Prediction',
    file: 'networkPredictor.ts',
    purpose:
      'Exponentially weighted moving averages at τ 2.2s and 7.5s, an ordinary least-squares slope over the last ten samples, and five weighted signals. Deterministic arithmetic you can read — not a trained model.',
    implementation: [
      { file: 'networkPredictor.ts', role: 'evaluateNetworkRisk(history) → NetworkPrediction' },
      { file: 'networkPredictor.ts', role: 'computeOlsSlopePerSec() — the trend term' },
      {
        file: 'calibrationTracker.ts',
        role: 'updateCalibrationCheckpoints(), computeCalibrationMetrics() — 10s horizon into TP/FP/TN/FN',
      },
    ],
    outputs: ['NetworkPrediction', 'ForecastDiagnostics', 'CalibrationMetrics'],
    returns: 'Calibration checkpoints resolve against the telemetry that arrives ten seconds later.',
  },
  {
    id: 'compiler',
    index: '03',
    title: 'Outage-Window Compiler',
    short: 'Compiler',
    file: 'outageCompiler.ts',
    purpose:
      'Turns the forecast into a usable time budget — predicted window, confidence factor, safety margin — then prices every task against it in topological order, dependencies and loss estimates included.',
    implementation: [
      {
        file: 'outageCompiler.ts',
        role: 'compileOutagePlan(tasks, telemetry, prediction) → { plan, evaluatedTasks }',
      },
      { file: 'lossEstimator.ts', role: 'estimateTaskLoss(), computeDownstreamCounts()' },
      { file: 'taskPrioritizer.ts', role: 'evaluateTaskQueue(), calculateSurvivalScore()' },
      {
        file: 'workDependencyGraph.ts',
        role: 'analyzeDependencyGraph(), getUnmetDependencies() — cycle and blocker detection',
      },
    ],
    outputs: ['CompilerPlan', 'CompiledTaskDecision[]', 'DagValidationResult'],
  },
  {
    id: 'decisions',
    index: '04',
    title: 'Execution Decisions',
    short: 'Decisions',
    file: 'outageCompiler.ts',
    purpose:
      'Four mutually exclusive buckets per task. Complete what fits the window. Protect what cannot be redone. Defer what is cheap to lose. Block what is unsafe to run now.',
    implementation: [
      {
        file: 'outageCompiler.ts',
        role: 'bucket assignment plus CompilerAction — COMPLETE_NOW · CHECKPOINT_PROTECT · COMPRESS_AND_SEND · POSTPONE · LOCAL_ONLY',
      },
      { file: 'lossEstimator.ts', role: 'the model loss score each decision is ranked against' },
    ],
    outputs: [
      'CompilerBucket = COMPLETE_NOW | PROTECT_LOCALLY | DEFER | BLOCKED',
      'TaskStatus = queued | executing | protected | deferred | blocked | synced | failed',
    ],
  },
  {
    id: 'persistence',
    index: '05',
    title: 'Local Persistence',
    short: 'Persistence',
    file: 'indexedDb.ts',
    purpose:
      'IndexedDB at schema version 2. Checkpoints are committed or aborted — never half-written — and every attachment blob is checksummed before anything is allowed to trust it.',
    implementation: [
      {
        file: 'indexedDb.ts',
        role: 'runInTransaction(), persistWorkspaceState(), loadWorkspaceState(), saveAttachmentBlob() — store synapse_fieldkit_db v2',
      },
      {
        file: 'checkpointEngine.ts',
        role: 'computeIntegrityDigest(), verifyCheckpointIntegrity()',
      },
      { file: 'localStorage.ts', role: 'savePhase1Snapshot() — the small pre-IndexedDB fallback' },
    ],
    outputs: ['CheckpointRecord', 'AttachmentBlobRecord', 'PendingOperationRecord[]'],
    returns:
      'FieldKit writes reports, checklist state and attachments into this store; recovery writes acknowledgement ids back into it.',
  },
  {
    id: 'recovery',
    index: '06',
    title: 'Recovery and Synchronisation',
    short: 'Recovery',
    file: 'recoveryEngine.ts',
    purpose:
      'Queued operations are replayed under their idempotency keys. A key the server has already seen returns the original acknowledgement instead of performing the work a second time.',
    implementation: [
      {
        file: 'recoveryEngine.ts',
        role: 'planRecoveryDispatch(pendingOps, tasks, isOnline) → RecoveryBatchPlan',
      },
      {
        file: 'syncService.ts',
        role: 'dispatchSyncOperation() sends idempotency_key; checkBackendHealth(), fetchBackendSyncStatus()',
      },
      {
        file: 'backend/main.py',
        role: 'POST /api/sync/operations · GET /api/sync/operations/{operation_id} · GET /api/sync/status · GET /health',
      },
      {
        file: 'backend/sync_service.py',
        role: 'transactional SQLite writes with recovery_service.py and database.py',
      },
    ],
    outputs: ['ServerAckResult', 'serverAckId', 'SyncLifecycleState'],
    returns:
      'The acknowledgement id is written back onto the pending operation; a task is only ever shown as synced once one exists.',
  },
  {
    id: 'fieldkit',
    index: '07',
    title: 'FieldKit',
    short: 'FieldKit',
    file: 'FieldKitPanel.tsx',
    purpose:
      'The offline-capable workspace — reports, checklists, attachments and checkpoints — edited with no network at all, then submitted when the link comes back.',
    implementation: [
      { file: 'FieldKitPanel.tsx', role: 'the workspace embedded in site section 05' },
      { file: 'FieldKitPage.tsx', role: 'the #/fieldkit route' },
      {
        file: 'useSynapseEngine.ts',
        role: 'createReport, updateReport, toggleChecklistItem, addAttachment, inspectStoredAttachment, saveReportCheckpoint, submitReport',
      },
    ],
    outputs: [
      'FieldInspectionReport',
      'SyncLifecycleState = saved_locally | pending_sync | syncing | synced | failed',
    ],
    returns: 'Writes reports, checklist state and attachments back into Local Persistence.',
  },
];

/**
 * Eight edges, all of them real calls in the source tree. The graph is a DAG:
 * the spine follows the brief's stage order and the two cross-links are the
 * places a value skips a stage.
 */
const EDGES: ArchitectureEdge[] = [
  { from: 'telemetry', to: 'prediction', label: 'NetworkTelemetrySample[]' },
  { from: 'telemetry', to: 'compiler', label: 'telemetry.online gates the usable window' },
  { from: 'prediction', to: 'compiler', label: 'NetworkPrediction — window, confidence, risk' },
  { from: 'compiler', to: 'decisions', label: 'CompilerPlan.decisions[]' },
  { from: 'decisions', to: 'persistence', label: 'TaskStatus + compilerBucket' },
  { from: 'persistence', to: 'recovery', label: 'PendingOperationRecord[]' },
  { from: 'persistence', to: 'fieldkit', label: 'reports · tasks · checkpoints' },
  { from: 'recovery', to: 'fieldkit', label: 'serverAckId' },
];

/* --------------------------------------------------------------------------
   Wide-layout geometry. One viewBox, one set of node boxes; the HTML buttons
   are positioned as percentages of the same box so the two stay in register.
   -------------------------------------------------------------------------- */

const VIEW_W = 1100;
const VIEW_H = 340;
const NODE_W = 220;
const NODE_H = 100;

const POS: Record<ArchitectureModuleId, { cx: number; cy: number }> = {
  telemetry: { cx: 145, cy: 95 },
  prediction: { cx: 415, cy: 95 },
  compiler: { cx: 685, cy: 95 },
  decisions: { cx: 955, cy: 95 },
  persistence: { cx: 955, cy: 245 },
  recovery: { cx: 685, cy: 245 },
  fieldkit: { cx: 415, cy: 245 },
};

/** `M` commands for the eight edges, in `EDGES` order. */
const EDGE_PATHS: Record<string, string> = {
  'telemetry>prediction': 'M255 95 H305',
  'telemetry>compiler': 'M145 45 V20 H685 V45',
  'prediction>compiler': 'M525 95 H575',
  'compiler>decisions': 'M795 95 H845',
  'decisions>persistence': 'M955 145 V195',
  'persistence>recovery': 'M845 245 H795',
  'recovery>fieldkit': 'M575 245 H525',
  'persistence>fieldkit': 'M955 295 V320 H415 V295',
};

const EDGE_TONE: Record<'idle' | 'up' | 'down', string> = {
  idle: 'stroke-hairline-strong/70',
  up: 'stroke-sage',
  down: 'stroke-ochre',
};

const MARKER_TONE: Record<'idle' | 'up' | 'down', string> = {
  idle: 'fill-hairline-strong',
  up: 'fill-sage',
  down: 'fill-ochre',
};

/* -------------------------------------------------------------------------- */

function collect(
  id: ArchitectureModuleId,
  direction: 'from' | 'to',
): Set<ArchitectureModuleId> {
  const seen = new Set<ArchitectureModuleId>([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const edge of EDGES) {
      const head = direction === 'from' ? edge.to : edge.from;
      const tail = direction === 'from' ? edge.from : edge.to;
      if (seen.has(head) && !seen.has(tail)) {
        seen.add(tail);
        grew = true;
      }
    }
  }
  return seen;
}

interface DiagramProps {
  /** Controlled by this component only — selecting never touches engine state. */
}

/**
 * The seven-stage SYNAPSE pipeline, drawn.
 *
 * Wide viewports get a composed technical drawing: an SVG carries the edges
 * and arrowheads, and ordinary HTML buttons sit on top of the node boxes, so
 * the whole thing is selectable with a keyboard and readable by a screen
 * reader. Narrow viewports drop the drawing for a stacked list of the same
 * buttons — identical semantics, no absolute positioning to go wrong.
 *
 * Upstream of the selection is tinted sage, downstream ochre, everything else
 * recedes. Selection is local `useState`; nothing here can mutate the engine.
 */
export function ArchitectureDiagram(_props: DiagramProps) {
  const [selected, setSelected] = useState<ArchitectureModuleId>('telemetry');
  const wide = useMediaQuery('(min-width: 1024px)');
  const nodeRefs = useRef<Partial<Record<ArchitectureModuleId, HTMLButtonElement | null>>>({});

  const ancestors = collect(selected, 'from');
  const descendants = collect(selected, 'to');

  const select = useCallback((id: ArchitectureModuleId) => setSelected(id), []);

  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLButtonElement>, id: ArchitectureModuleId) => {
      const at = ORDER.indexOf(id);
      let next: number | null = null;
      if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (at + 1) % ORDER.length;
      else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp')
        next = (at - 1 + ORDER.length) % ORDER.length;
      else if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = ORDER.length - 1;
      if (next === null) return;
      event.preventDefault();
      const target = ORDER[next];
      setSelected(target);
      nodeRefs.current[target]?.focus();
    },
    [],
  );

  const toneFor = (id: ArchitectureModuleId): 'idle' | 'up' | 'down' => {
    if (id === selected) return 'idle';
    if (ancestors.has(id)) return 'up';
    if (descendants.has(id)) return 'down';
    return 'idle';
  };

  const edgeTone = (edge: ArchitectureEdge): 'idle' | 'up' | 'down' => {
    const inAncestors = ancestors.has(edge.from) && ancestors.has(edge.to);
    const inDescendants = descendants.has(edge.from) && descendants.has(edge.to);
    if (inAncestors) return 'up';
    if (inDescendants) return 'down';
    return 'idle';
  };

  const nodeStyle = (id: ArchitectureModuleId): CSSProperties => {
    const { cx, cy } = POS[id];
    return {
      left: `${((cx - NODE_W / 2) / VIEW_W) * 100}%`,
      top: `${((cy - NODE_H / 2) / VIEW_H) * 100}%`,
      width: `${(NODE_W / VIEW_W) * 100}%`,
      height: `${(NODE_H / VIEW_H) * 100}%`,
    };
  };

  const directUpstream = EDGES.filter((e) => e.to === selected);
  const directDownstream = EDGES.filter((e) => e.from === selected);
  const reachableDown = [...descendants].filter((id) => id !== selected);
  const transitiveDown = reachableDown.filter(
    (id) => !directDownstream.some((e) => e.to === id),
  );
  const reachableUp = [...ancestors].filter((id) => id !== selected);
  const transitiveUp = reachableUp.filter((id) => !directUpstream.some((e) => e.from === id));

  const active = MODULES.find((m) => m.id === selected) ?? MODULES[0];

  const buttonCls = (id: ArchitectureModuleId): string => {
    const isSelected = id === selected;
    const tone = toneFor(id);
    const base =
      'flex h-full w-full flex-col justify-center rounded-lg border px-3 py-2 text-left transition-colors duration-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mint';
    if (isSelected) return `${base} border-mint/60 bg-mint/10 shadow-overlay`;
    if (tone === 'up') return `${base} border-sage/45 bg-sage/8`;
    if (tone === 'down') return `${base} border-ochre/45 bg-ochre/8`;
    return `${base} border-hairline bg-graphite-2/45 opacity-60 hover:opacity-100`;
  };

  return (
    <div>
      <p id="arch-diagram-help" className="sr-only">
        Seven modules in flow order. Use the arrow keys to move between them; the selected module is
        described below.
      </p>

      {wide ? (
        /* ---- Composed drawing: SVG edges, HTML buttons on the node boxes ---- */
        <div
          role="group"
          aria-label="Architecture stages"
          className="relative w-full"
          style={{ aspectRatio: `${VIEW_W} / ${VIEW_H}` }}
        >
          <svg
            aria-hidden="true"
            viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
            className="absolute inset-0 h-full w-full"
            fill="none"
          >
            <defs>
              {(['idle', 'up', 'down'] as const).map((tone) => (
                <marker
                  key={tone}
                  id={`arch-arrow-${tone}`}
                  viewBox="0 0 10 10"
                  refX="8.5"
                  refY="5"
                  markerWidth="5.5"
                  markerHeight="5.5"
                  orient="auto-start-reverse"
                >
                  <path d="M0 0 L10 5 L0 10 z" className={MARKER_TONE[tone]} />
                </marker>
              ))}
            </defs>

            {EDGES.map((edge) => {
              const tone = edgeTone(edge);
              const key = `${edge.from}>${edge.to}`;
              return (
                <path
                  key={key}
                  d={EDGE_PATHS[key]}
                  className={`${EDGE_TONE[tone]} ${tone === 'idle' ? 'opacity-60' : ''}`}
                  strokeWidth={tone === 'idle' ? 1.25 : 2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  markerEnd={`url(#arch-arrow-${tone})`}
                />
              );
            })}
          </svg>

          {ORDER.map((id) => (
            <button
              key={id}
              ref={(el) => {
                nodeRefs.current[id] = el;
              }}
              type="button"
              aria-pressed={selected === id}
              aria-describedby="arch-diagram-help"
              className={`absolute ${buttonCls(id)}`}
              style={nodeStyle(id)}
              onClick={() => select(id)}
              onKeyDown={(event) => onKeyDown(event, id)}
            >
              <NodeBody id={id} />
            </button>
          ))}
        </div>
      ) : (
        /* ---- Narrow: the same buttons, stacked, no absolute positioning ---- */
        <ol aria-label="Architecture stages" className="grid gap-5">
          {ORDER.map((id, i) => (
            <li key={id} className="relative">
              <button
                ref={(el) => {
                  nodeRefs.current[id] = el;
                }}
                type="button"
                aria-pressed={selected === id}
                aria-describedby="arch-diagram-help"
                className={buttonCls(id)}
                onClick={() => select(id)}
                onKeyDown={(event) => onKeyDown(event, id)}
              >
                <NodeBody id={id} />
              </button>
              {i < ORDER.length - 1 && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute left-6 top-full z-10 -translate-y-1/2 text-[13px] leading-none text-hairline-strong"
                >
                  ↓
                </span>
              )}
            </li>
          ))}
        </ol>
      )}

      {/* ---- Selected module: purpose, real implementation, connections ---- */}
      <div className="mt-8 grid gap-8 rounded-2xl border border-hairline bg-graphite-2/60 p-5 sm:p-6 lg:grid-cols-12 lg:gap-10">
        <div className="lg:col-span-7">
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-mono-num text-[11px] text-mint">{active.index}</span>
            <h3 className="font-display text-[17px] font-semibold text-warmgrey">{active.title}</h3>
            <SourceBadge source="engine" />
          </div>
          <p className="mt-3 max-w-[58ch] text-[14px] leading-[1.75] text-ash">{active.purpose}</p>

          <div className="mt-5 border-t border-hairline pt-4">
            <span className="label-mono">Actually implements</span>
            <ul className="mt-3 space-y-2.5">
              {active.implementation.map((entry) => (
                <li key={entry.file + entry.role} className="flex flex-col gap-0.5">
                  <span className="font-mono-num text-[12px] text-mint-dim">{entry.file}</span>
                  <span className="text-[12px] leading-snug text-ash-dim">{entry.role}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="mt-5 border-t border-hairline pt-4">
            <span className="label-mono">Produces</span>
            <ul className="mt-2.5 flex flex-wrap gap-2">
              {active.outputs.map((out) => (
                <li
                  key={out}
                  className="rounded-sm border border-hairline-strong bg-graphite px-2 py-1 font-mono-num text-[11px] text-warmgrey"
                >
                  {out}
                </li>
              ))}
            </ul>
          </div>
        </div>

        <div className="lg:col-span-5">
          <ConnectionList
            heading="Upstream"
            tone="sage"
            edges={directUpstream}
            direction="from"
            transitive={transitiveUp}
            moduleById={MODULE_BY_ID}
          />
          <div className="mt-5">
            <ConnectionList
              heading="Downstream"
              tone="ochre"
              edges={directDownstream}
              direction="to"
              transitive={transitiveDown}
              moduleById={MODULE_BY_ID}
            />
          </div>

          {active.returns && (
            <div className="mt-5 border-t border-hairline pt-4">
              <span className="label-mono">Returns to this module</span>
              <p className="mt-2 text-[12.5px] leading-relaxed text-ash-dim">{active.returns}</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

const MODULE_BY_ID: Record<ArchitectureModuleId, ArchitectureModule> = Object.fromEntries(
  MODULES.map((m) => [m.id, m]),
) as Record<ArchitectureModuleId, ArchitectureModule>;

function NodeBody({ id }: { id: ArchitectureModuleId }) {
  const mod = MODULE_BY_ID[id];
  return (
    <>
      <span className="font-mono-num text-[9.5px] leading-none text-ash-deep">{mod.index}</span>
      <span className="mt-1.5 font-display text-[11.5px] font-semibold leading-tight text-warmgrey xl:text-[13px]">
        {mod.short}
      </span>
      <span className="mt-1 truncate font-mono-num text-[9.5px] leading-tight text-ash-dim">
        {mod.file}
      </span>
    </>
  );
}

interface ConnectionListProps {
  heading: string;
  tone: 'sage' | 'ochre';
  edges: ArchitectureEdge[];
  /** Which end of the edge names the selected module. */
  direction: 'from' | 'to';
  transitive: ArchitectureModuleId[];
  moduleById: Record<ArchitectureModuleId, ArchitectureModule>;
}

const TONE_TEXT = {
  sage: 'text-sage',
  ochre: 'text-ochre',
} as const;

const TONE_BORDER = {
  sage: 'border-sage/45',
  ochre: 'border-ochre/45',
} as const;

/**
 * Direct connections first, each labelled with the payload that actually
 * crosses, then whatever else is reachable further out.
 */
function ConnectionList({
  heading,
  tone,
  edges,
  direction,
  transitive,
  moduleById,
}: ConnectionListProps) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <span className="label-mono">{heading}</span>
        <span className="font-mono-num text-[10px] text-ash-deep">
          {edges.length} direct · {transitive.length} further
        </span>
      </div>

      {edges.length === 0 ? (
        <p className="mt-2.5 text-[12.5px] text-ash-dim">
          Nothing feeds this stage — it is the head of the pipeline.
        </p>
      ) : (
        <ul className="mt-3 space-y-2.5">
          {edges.map((edge) => {
            const other = moduleById[direction === 'from' ? edge.from : edge.to];
            return (
              <li
                key={`${edge.from}>${edge.to}`}
                className={`rounded-md border ${TONE_BORDER[tone]} bg-graphite-2/70 px-3 py-2`}
              >
                <div className="flex items-baseline gap-2">
                  <span aria-hidden="true" className={`text-[12px] ${TONE_TEXT[tone]}`}>
                    {direction === 'from' ? '←' : '→'}
                  </span>
                  <span className="font-display text-[12.5px] font-semibold text-warmgrey">
                    {other.title}
                  </span>
                  <span className="ml-auto font-mono-num text-[10px] text-ash-deep">
                    {other.index}
                  </span>
                </div>
                <p className="mt-1 pl-4 font-mono-num text-[10.5px] leading-snug text-ash-dim">
                  {edge.label}
                </p>
              </li>
            );
          })}
        </ul>
      )}

      {transitive.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-1.5">
          {transitive.map((id) => (
            <li
              key={id}
              className="rounded-sm border border-hairline px-1.5 py-0.5 font-mono-num text-[10px] text-ash-dim"
            >
              {moduleById[id].short}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
