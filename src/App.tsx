import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { ErrorBoundary } from '@/components/ui/ErrorBoundary';
import { HeaderBar } from '@/components/HeaderBar';
import { useHashRoute } from '@/hooks/useHashRoute';
import { useSynapseEngine } from '@/hooks/useSynapseEngine';
import { FieldKitPage } from '@/pages/FieldKitPage';
import { SitePage } from '@/pages/SitePage';
import type { BenchmarkExperimentRun, DashboardTab } from '@/types/synapse';

/**
 * The dashboard and the benchmark lab are the only views that render recharts
 * (~113 kB gzip). Neither is reachable from the landing page, so both are
 * code-split: the site route never downloads them, and they arrive only when
 * their own hash route is first opened. Everything else — the landing page,
 * FieldKit and the engine itself — stays in the initial bundle.
 */
const DashboardPage = lazy(() =>
  import('@/pages/DashboardPage').then((m) => ({ default: m.DashboardPage })),
);
const BenchmarkPage = lazy(() =>
  import('@/pages/BenchmarkPage').then((m) => ({ default: m.BenchmarkPage })),
);

/**
 * Top-level shell.
 *
 * Routing is hash-based (`#/`, `#/dashboard`, `#/fieldkit`, `#/benchmark`) so
 * deep links survive a refresh, an offline service-worker reload, and require
 * no server rewrite. The dashboard's three tabs are unchanged — they are now
 * expressed as routes rather than component-local state, which keeps the URL
 * honest without altering any behaviour.
 */
export function App() {
  const { route, navigate } = useHashRoute();
  const [runHistory, setRunHistory] = useState<BenchmarkExperimentRun[]>([]);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const engine = useSynapseEngine();

  const mainRef = useRef<HTMLElement>(null);
  const previousRoute = useRef<string | null>(null);

  const activeRun =
    runHistory.find((r) => r.runId === activeRunId) ?? runHistory[0] ?? null;

  const handleRunCompleted = useCallback((run: BenchmarkExperimentRun) => {
    setRunHistory((prev) => [run, ...prev.filter((r) => r.runId !== run.runId)].slice(0, 12));
    setActiveRunId(run.runId);
  }, []);

  const handleResetRuns = useCallback(() => {
    setRunHistory([]);
    setActiveRunId(null);
  }, []);

  // The three dashboard tabs map one-to-one onto routes.
  const activeTab: DashboardTab =
    route === 'fieldkit' ? 'fieldkit' : route === 'benchmark' ? 'benchmark' : 'overview';

  const handleSelectTab = useCallback(
    (tab: DashboardTab) => {
      navigate(tab === 'overview' ? 'dashboard' : tab);
    },
    [navigate],
  );

  // On an actual route change: return to the top and move focus into the new
  // view so keyboard users are not left on a control that no longer exists.
  // Initial mount is skipped so a deep link like `#problem` keeps its anchor.
  useEffect(() => {
    if (previousRoute.current !== null && previousRoute.current !== route) {
      window.scrollTo({ top: 0, behavior: 'auto' });
      mainRef.current?.focus({ preventScroll: true });
    }
    previousRoute.current = route;
  }, [route]);

  if (route === 'site') {
    return (
      <>
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-sm focus:bg-mint focus:px-4 focus:py-2 focus:font-display focus:text-[13px] focus:text-obsidian"
        >
          Skip to content
        </a>
        <SitePage
          engine={engine}
          activeRun={activeRun}
          runHistory={runHistory}
          onRunCompleted={handleRunCompleted}
          onSelectRun={setActiveRunId}
          onResetRuns={handleResetRuns}
        />
      </>
    );
  }

  return (
    <div className="synapse-backdrop min-h-screen text-warmgrey">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-sm focus:bg-mint focus:px-4 focus:py-2 focus:font-display focus:text-[13px] focus:text-obsidian"
      >
        Skip to content
      </a>

      <HeaderBar
        activeTab={activeTab}
        onSelectTab={handleSelectTab}
        telemetry={engine.latestTelemetry}
        prediction={engine.prediction}
        simulator={engine.simulator}
        onResetWorkspace={engine.actions.resetWorkspace}
        onNavigateSite={() => navigate('site')}
      />

      <main
        id="main"
        ref={mainRef}
        tabIndex={-1}
        className="mx-auto max-w-[1440px] px-4 py-6 outline-none sm:px-6"
      >
        <ErrorBoundary resetKey={route}>
          <Suspense
            fallback={
              <div className="flex min-h-[45vh] items-center justify-center">
                <span className="label-mono text-ash-dim">Loading view…</span>
              </div>
            }
          >
            {route === 'dashboard' && (
              <DashboardPage
                engine={engine}
                onSelectTab={handleSelectTab}
                latestBenchmarkRun={activeRun}
              />
            )}
            {route === 'fieldkit' && <FieldKitPage engine={engine} />}
            {route === 'benchmark' && (
              <BenchmarkPage
                activeRun={activeRun}
                runHistory={runHistory}
                onRunCompleted={handleRunCompleted}
                onSelectRun={setActiveRunId}
                onResetRuns={handleResetRuns}
              />
            )}
          </Suspense>
        </ErrorBoundary>
      </main>
    </div>
  );
}

export default App;
