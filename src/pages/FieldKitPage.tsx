import { Play, Shield } from 'lucide-react';
import { FieldKitPanel } from '@/components/FieldKitPanel';
import { TaskQueuePanel } from '@/components/TaskQueuePanel';
import type { useSynapseEngine } from '@/hooks/useSynapseEngine';

interface FieldKitPageProps {
  engine: ReturnType<typeof useSynapseEngine>;
}

export function FieldKitPage({ engine }: FieldKitPageProps) {
  const {
    simulator,
    latestTelemetry,
    prediction,
    tasks,
    survivalScore,
    reports,
    activeReportId,
    setActiveReportId,
    actions,
  } = engine;

  const isOnline = latestTelemetry?.online ?? true;

  return (
    <div className="space-y-5">
      <div className="panel flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4">
        <div className="flex items-center gap-3">
          <Shield className="h-5 w-5 text-mint" />
          <div>
            <div className="text-sm font-semibold text-warmgrey">
              FieldKit Survival Protection:{' '}
              <span className="font-mono-num text-mint">{survivalScore}%</span>
            </div>
            <div className="text-xs text-ash">{prediction.explanation}</div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {simulator.scheduledOutage.active ? (
            <button
              type="button"
              onClick={actions.cancelOutageCountdown}
              className="rounded-lg border border-clay/40 bg-clay/20 px-3 py-1.5 text-xs font-semibold text-clay"
            >
              Cancel Outage ({simulator.scheduledOutage.remainingSec}s)
            </button>
          ) : (
            <button
              type="button"
              onClick={() => actions.triggerOutageCountdown(15, 10)}
              className="flex items-center gap-1.5 rounded-lg border border-mint/40 bg-mint/20 px-3 py-1.5 text-xs font-semibold text-mint hover:bg-mint/30"
            >
              <Play className="h-3.5 w-3.5" />
              Simulate Outage in 15s
            </button>
          )}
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
    </div>
  );
}
