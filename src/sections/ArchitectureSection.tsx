import { memo } from 'react';
import { ArchitectureDiagram } from '@/components/site/ArchitectureDiagram';
import { SourceBadge } from '@/components/ui/SourceBadge';
import { Rule } from '@/components/ui/Rule';
import { useInView } from '@/hooks/useInView';
import { usePrefersReducedMotion } from '@/hooks/usePrefersReducedMotion';

interface SectionArchitectureProps {
  /** Nothing here is stateful — the diagram describes shipped code. */
}

/** Device and server source files, keyed by the role they actually play. */
const MODULES: { file: string; role: string }[] = [
  { file: 'networkSimulator.ts', role: 'Condition profiles and the six-stage outage ramp' },
  { file: 'networkService.ts', role: 'Live browser connectivity probe' },
  { file: 'networkPredictor.ts', role: 'EWMA + OLS forecaster, risk scoring, diagnostics' },
  { file: 'calibrationTracker.ts', role: 'Ten-second horizon resolution into TP/FP/TN/FN' },
  { file: 'outageCompiler.ts', role: 'Budget allocation, four-bucket decisions, DAG ordering' },
  { file: 'lossEstimator.ts', role: 'Deterministic loss scoring with factor explanations' },
  { file: 'taskPrioritizer.ts', role: 'Priority scoring and rationale strings' },
  { file: 'workDependencyGraph.ts', role: 'Cycle detection, unmet dependencies, topological order' },
  { file: 'indexedDb.ts', role: 'Schema v2 stores, transactions, attachment blobs, quota' },
  { file: 'checkpointEngine.ts', role: 'Atomic IndexedDB snapshots and integrity digests' },
  { file: 'recoveryEngine.ts', role: 'Idempotent replay, duplicate suppression, acknowledgement' },
  { file: 'syncService.ts', role: 'Health check, status fetch, idempotency-keyed dispatch' },
  { file: 'benchmarkEngine.ts', role: 'Seeded three-mode traces and trial aggregation' },
  { file: 'service-worker.js', role: 'Network-first navigation, cache-first assets and fonts' },
  { file: 'backend/main.py', role: 'FastAPI routes, payload limits, optional API secret' },
  { file: 'backend/sync_service.py', role: 'Transactional SQLite writes and duplicate handling' },
];

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="label-mono">{label}</dt>
      <dd className="mt-1.5 font-mono-num text-[13px] text-warmgrey">{value}</dd>
    </div>
  );
}

/**
 * Section 07 — System Architecture.
 *
 * The seven-stage flow is interactive: pick a module, its purpose and the
 * files that implement it appear below, and everything upstream of it tints
 * sage while everything downstream tints ochre. Selection is local component
 * state — it cannot reach the engine.
 *
 * Entry is gated on `useInView` and suppressed entirely under
 * `prefers-reduced-motion`, using the `.enter`/`.enter-in` pair already
 * defined in the stylesheet.
 */
export const SectionArchitecture = memo(function SectionArchitecture(
  _props: SectionArchitectureProps,
) {
  const reducedMotion = usePrefersReducedMotion();
  const [entryRef, inView] = useInView<HTMLDivElement>({
    rootMargin: '0px 0px -6% 0px',
  });

  const entry = reducedMotion ? '' : `enter ${inView ? 'enter-in' : ''}`;

  return (
    <div className="mt-12 space-y-12">
      <div className="grid gap-10 lg:grid-cols-12 lg:gap-10">
        <div className="lg:col-span-5">
          <p className="max-w-[44ch] text-[14.5px] leading-[1.75] text-ash">
            The split is the design. Everything that decides what happens to your
            work runs on the device, because the moment you need it the network is
            the thing that is broken. The server is a witness and a destination,
            never a dependency.
          </p>
          <p className="mt-4 max-w-[44ch] text-[14.5px] leading-[1.75] text-ash">
            Routing is a hash — <span className="font-mono-num text-[13px] text-warmgrey">#/</span>,{' '}
            <span className="font-mono-num text-[13px] text-warmgrey">#/dashboard</span>,{' '}
            <span className="font-mono-num text-[13px] text-warmgrey">#/fieldkit</span>,{' '}
            <span className="font-mono-num text-[13px] text-warmgrey">#/benchmark</span> — so a
            deep link survives a refresh, an offline reload and a bookmark with no
            server rewrite and no router dependency.
          </p>
        </div>

        <div className="lg:col-span-7">
          <div className="well rounded-2xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="label-mono">Boundary rule</span>
              <SourceBadge source="engine" />
            </div>
            <p className="mt-3 max-w-[64ch] text-[13.5px] leading-relaxed text-ash">
              With the link down, the device column still forecasts, still compiles,
              still checkpoints and still accepts edits. The only thing it cannot do
              is hand work to the server — and it does not pretend otherwise: those
              operations sit visibly in the sync ledger until an acknowledgement
              comes back.
            </p>
            <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 border-t border-hairline pt-4 sm:grid-cols-4">
              <Fact label="Router" value="Hash · zero deps" />
              <Fact label="Storage" value="IndexedDB v2" />
              <Fact label="Backend" value="FastAPI + SQLite" />
              <Fact label="Types" value="TypeScript strict" />
            </dl>
          </div>
        </div>
      </div>

      {/* ---- The flow -------------------------------------------------- */}
      <div ref={entryRef} className={entry.trim()}>
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <span className="label-mono">Architecture flow</span>
          <span className="font-mono-num text-[11px] text-ash-dim">
            7 stages · 8 real edges · select to inspect
          </span>
        </div>
        <p className="mt-3 max-w-[70ch] text-[13.5px] leading-relaxed text-ash">
          Every arrow is a value that actually crosses between two shipped files —
          no services, models or infrastructure are shown that do not exist in
          this repository.
        </p>

        <div className="mt-6">
          <ArchitectureDiagram />
        </div>
      </div>

      {/* ---- Boundary + server ----------------------------------------- */}
      <div className="grid gap-10 lg:grid-cols-12 lg:gap-10">
        <div className="lg:col-span-7">
          <Rule label="Network boundary" />
          <p className="mt-4 max-w-[62ch] text-[13.5px] leading-relaxed text-ash">
            Stages 01 to 05 run entirely on the device. Stage 06 is the only place
            a byte leaves it, and it leaves under an idempotency key:{' '}
            <span className="font-mono-num text-[12.5px] text-warmgrey">
              POST /api/sync/operations
            </span>{' '}
            returns the original acknowledgement if the server has already seen
            that key, so a replay can never duplicate work. Stage 07 reads the
            result back from local storage — it never waits on the network.
          </p>
        </div>
        <div className="lg:col-span-5">
          <div className="well rounded-2xl p-5">
            <span className="label-mono">Server side</span>
            <dl className="mt-3 space-y-2.5">
              <Fact label="POST" value="/api/sync/operations" />
              <Fact label="GET" value="/api/sync/operations/{operation_id}" />
              <Fact label="GET" value="/api/sync/status" />
              <Fact label="GET" value="/health" />
            </dl>
            <p className="mt-4 border-t border-hairline pt-3 text-[12px] leading-relaxed text-ash-dim">
              SQLite records processed operations, the schema version and every
              acknowledgement id, so a client can prove what the server already
              has before it sends anything again.
            </p>
          </div>
        </div>
      </div>

      {/* ---- Module index ---------------------------------------------- */}
      <div>
        <Rule label="Source modules" />
        <dl className="mt-4 grid gap-x-10 gap-y-0 sm:grid-cols-2">
          {MODULES.map((mod) => (
            <div
              key={mod.file}
              className="flex items-baseline justify-between gap-4 border-b border-hairline py-2.5"
            >
              <dt className="font-mono-num text-[12px] text-warmgrey">{mod.file}</dt>
              <dd className="max-w-[30ch] text-right text-[11.5px] leading-snug text-ash-dim">
                {mod.role}
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
});
