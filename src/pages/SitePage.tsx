import { SiteFooter } from '@/components/site/SiteFooter';
import { SiteHeader } from '@/components/site/SiteHeader';
import { ErrorBoundary } from '@/components/ui/ErrorBoundary';
import { Hero } from '@/sections/Hero';
import { SiteSection, type SectionCopy } from '@/sections/SiteSection';
import { SectionProblem } from '@/sections/SectionProblem';
import { SectionIntelligence } from '@/sections/SectionIntelligence';
import { SectionCompiler } from '@/sections/SectionCompiler';
import { SectionFieldKit } from '@/sections/SectionFieldKit';
import { SectionBenchmark } from '@/sections/SectionBenchmark';
import { SectionArchitecture } from '@/sections/ArchitectureSection';
import { SectionCta } from '@/sections/SectionCta';
import { useScrollSpy } from '@/hooks/useScrollSpy';
import type { useSynapseEngine } from '@/hooks/useSynapseEngine';
import { SITE_SECTIONS, type BenchmarkExperimentRun } from '@/types/synapse';

/**
 * Section mastheads. Copy lives here so the nav, the scroll spy and the
 * headings are all driven from one list; each section renders its own body
 * beneath the masthead it is given.
 */
const SECTION_COPY: SectionCopy[] = [
  {
    id: 'problem',
    index: '02',
    title: 'What an unstable link does to unfinished work.',
    deck: 'Six stages from a clean link to a dead one — and the moment your work stops being safe.',
  },
  {
    id: 'intelligence',
    index: '03',
    title: 'A forecast you can audit.',
    deck: 'Deterministic EWMA plus an ordinary least-squares slope. Arithmetic you can read, not a trained model.',
  },
  {
    id: 'compiler',
    index: '04',
    title: 'Four decisions, made before the window closes.',
    deck: 'Complete what fits. Protect what cannot be redone. Defer the rest. Block what is unsafe.',
  },
  {
    id: 'fieldkit',
    index: '05',
    title: 'The field does not wait for a signal.',
    deck: 'Editing, checklists, attachments and checkpoints written locally, then submitted when the link returns.',
  },
  {
    id: 'benchmark',
    index: '06',
    title: 'Measured, seeded, and reported honestly.',
    deck: 'Three modes against identical seeded traces — including the runs where SYNAPSE gets no warning at all.',
  },
  {
    id: 'architecture',
    index: '07',
    title: 'The whole system, drawn.',
    deck: 'Predictor, compiler, persistence and recovery, wired to a transactional backend.',
  },
];

const COPY = Object.fromEntries(
  SECTION_COPY.map((copy) => [copy.id, copy]),
) as Record<string, SectionCopy>;

const SPY_IDS: string[] = [...SITE_SECTIONS];

/** Alternating surface so six dense sections do not read as one long slab. */
const RAISED = new Set<string>(['intelligence', 'fieldkit']);

interface SitePageProps {
  /** The live engine. Sections read the slices they need from it. */
  engine: ReturnType<typeof useSynapseEngine>;
  /** Shared benchmark history, so a run started here is waiting on the lab route. */
  activeRun: BenchmarkExperimentRun | null;
  runHistory: BenchmarkExperimentRun[];
  onRunCompleted: (run: BenchmarkExperimentRun) => void;
  onSelectRun: (runId: string) => void;
  onResetRuns: () => void;
}

export function SitePage({
  engine,
  activeRun,
  runHistory,
  onRunCompleted,
  onSelectRun,
  onResetRuns,
}: SitePageProps) {
  const activeSection = useScrollSpy(SPY_IDS, { offset: 160 });

  const {
    simulator,
    telemetryHistory,
    latestTelemetry,
    prediction,
    calibrationMetrics,
    compilerPlan,
    tasks,
    reports,
    activeReportId,
    setActiveReportId,
    checkpoints,
    pendingOps,
    storageDiagnostics,
    backendConnection,
    actions,
  } = engine;

  const isOnline = latestTelemetry?.online ?? true;

  return (
    <div className="site-ground min-h-screen text-warmgrey">
      <SiteHeader activeSection={activeSection} />

      <main id="main" tabIndex={-1} className="outline-none">
        <ErrorBoundary resetKey="site">
          <Hero riskLevel={prediction.riskLevel} online={isOnline} />

          <SiteSection copy={COPY.problem}>
            <SectionProblem
              simulator={simulator}
              telemetry={latestTelemetry}
              tasks={tasks}
              onToggleMode={actions.toggleSimulatorMode}
              onApplyProfile={actions.applySimulatorProfile}
              onTriggerOutage={actions.triggerOutageCountdown}
              onCancelOutage={actions.cancelOutageCountdown}
            />
          </SiteSection>

          <SiteSection copy={COPY.intelligence} ground={RAISED.has('intelligence') ? 'raised' : 'default'}>
            <SectionIntelligence
              prediction={prediction}
              calibration={calibrationMetrics}
              telemetryHistory={telemetryHistory}
              latestTelemetry={latestTelemetry}
              onResetCalibration={actions.resetCalibration}
            />
          </SiteSection>

          <SiteSection copy={COPY.compiler}>
            <SectionCompiler plan={compilerPlan} tasks={tasks} prediction={prediction} />
          </SiteSection>

          <SiteSection copy={COPY.fieldkit} ground={RAISED.has('fieldkit') ? 'raised' : 'default'}>
            <SectionFieldKit
              reports={reports}
              activeReportId={activeReportId}
              pendingOps={pendingOps}
              checkpoints={checkpoints}
              storageDiagnostics={storageDiagnostics}
              backendConnection={backendConnection}
              isOnline={isOnline}
              isCriticalRisk={prediction.riskLevel === 'critical'}
              onSelectReport={setActiveReportId}
              onCreateReport={actions.createReport}
              onUpdateReport={actions.updateReport}
              onToggleChecklist={actions.toggleChecklistItem}
              onAddAttachment={actions.addAttachment}
              onInspectAttachment={actions.inspectStoredAttachment}
              onSaveCheckpoint={actions.saveReportCheckpoint}
              onSubmitReport={actions.submitReport}
            />
          </SiteSection>

          <SiteSection copy={COPY.benchmark}>
            <SectionBenchmark
              activeRun={activeRun}
              runHistory={runHistory}
              onRunCompleted={onRunCompleted}
              onSelectRun={onSelectRun}
              onResetRuns={onResetRuns}
            />
          </SiteSection>

          <SiteSection copy={COPY.architecture} ground={RAISED.has('architecture') ? 'raised' : 'default'}>
            <SectionArchitecture />
          </SiteSection>

          <SectionCta id="cta" />
        </ErrorBoundary>
      </main>

      <SiteFooter />
    </div>
  );
}
