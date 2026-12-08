import { BenchmarkPreviewPanel } from '@/components/BenchmarkPreviewPanel';
import { CheckpointRecoveryPanel } from '@/components/CheckpointRecoveryPanel';
import { CompilerDecisionsPanel } from '@/components/CompilerDecisionsPanel';
import { DecisionLogPanel } from '@/components/DecisionLogPanel';
import { DependencyGraphPanel } from '@/components/DependencyGraphPanel';
import { FieldKitPanel } from '@/components/FieldKitPanel';
import { ForecastDiagnosticsPanel } from '@/components/ForecastDiagnosticsPanel';
import { KpiStatusStrip } from '@/components/KpiStatusStrip';
import { NetworkHealthPanel } from '@/components/NetworkHealthPanel';
import { OutageSimulatorPanel } from '@/components/OutageSimulatorPanel';
import { TaskQueuePanel } from '@/components/TaskQueuePanel';
import type { useSynapseEngine } from '@/hooks/useSynapseEngine';
import type { BenchmarkExperimentRun, DashboardTab } from '@/types/synapse';

interface DashboardPageProps {
  engine: ReturnType<typeof useSynapseEngine>;
  onSelectTab: (tab: DashboardTab) => void;
  latestBenchmarkRun?: BenchmarkExperimentRun | null;
}

export function DashboardPage({
  engine,
  onSelectTab,
  latestBenchmarkRun,
}: DashboardPageProps) {
  const {
    simulator,
    telemetryHistory,
    latestTelemetry,
    prediction,
    calibrationMetrics,
    compilerPlan,
    tasks,
    survivalScore,
    reports,
    activeReportId,
    setActiveReportId,
    checkpoints,
    pendingOps,
    storageDiagnostics,
    backendConnection,
    logs,
    lastCheckpointAt,
    actions,
  } = engine;

  const isOnline = latestTelemetry?.online ?? true;

  return (
    <div className="space-y-5">
      <KpiStatusStrip
        telemetry={latestTelemetry}
        prediction={prediction}
        simulator={simulator}
        survivalScore={survivalScore}
        tasks={tasks}
      />

      <OutageSimulatorPanel
        simulator={simulator}
        onToggleMode={actions.toggleSimulatorMode}
        onApplyProfile={actions.applySimulatorProfile}
        onTriggerOutage={actions.triggerOutageCountdown}
        onCancelOutage={actions.cancelOutageCountdown}
        onSetAutoReconnect={actions.setAutoReconnectDelay}
      />

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        <div className="space-y-5 xl:col-span-7">
          <NetworkHealthPanel history={telemetryHistory} latest={latestTelemetry} />
          <ForecastDiagnosticsPanel
            prediction={prediction}
            calibration={calibrationMetrics}
            onResetCalibration={actions.resetCalibration}
          />
          <TaskQueuePanel
            tasks={tasks}
            isOnline={isOnline}
            onDispatchEligible={actions.dispatchEligibleTasks}
            onCheckpointAll={actions.checkpointAllWork}
            onSyncTask={actions.syncSingleTask}
            onAddCustomTask={actions.addCustomTask}
            onReprioritiseTask={actions.reprioritiseTask}
            onDeleteTask={actions.deleteTask}
          />
          <CheckpointRecoveryPanel
            tasks={tasks}
            checkpoints={checkpoints}
            pendingOps={pendingOps}
            storageDiagnostics={storageDiagnostics}
            backendConnection={backendConnection}
            isOnline={isOnline}
            lastCheckpointAt={lastCheckpointAt}
            onCheckpointAll={actions.checkpointAllWork}
            onRestoreCheckpoint={actions.restoreCheckpoint}
            onDispatchEligible={actions.dispatchEligibleTasks}
            onRetryOperation={actions.retryOperation}
            onRefreshBackend={actions.refreshBackendStatus}
          />
        </div>

        <div className="space-y-5 xl:col-span-5">
          <DependencyGraphPanel
            tasks={tasks}
            dag={compilerPlan.dag}
            onReprioritiseTask={actions.reprioritiseTask}
            onUpdateDependencies={(taskId, deps) =>
              actions.updateTask(taskId, { dependencies: deps })
            }
            onSyncTask={actions.syncSingleTask}
          />
          <CompilerDecisionsPanel plan={compilerPlan} prediction={prediction} />
          <DecisionLogPanel logs={logs} onClearLogs={actions.clearLogs} />
        </div>
      </div>

      <FieldKitPanel
        reports={reports}
        activeReportId={activeReportId}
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

      <BenchmarkPreviewPanel onOpenLab={onSelectTab} latestRun={latestBenchmarkRun} />
    </div>
  );
}
