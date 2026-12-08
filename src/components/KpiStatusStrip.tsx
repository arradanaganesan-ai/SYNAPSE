import { AlertTriangle, Clock, Gauge, Shield } from 'lucide-react';
import type {
  NetworkPrediction,
  NetworkSimulatorState,
  NetworkTelemetrySample,
  WorkTask,
} from '@/types/synapse';

interface KpiStatusStripProps {
  telemetry?: NetworkTelemetrySample;
  prediction: NetworkPrediction;
  simulator: NetworkSimulatorState;
  survivalScore: number;
  tasks: WorkTask[];
}

export function KpiStatusStrip({
  telemetry,
  prediction,
  simulator,
  survivalScore,
  tasks,
}: KpiStatusStripProps) {
  const probPct = Math.round(prediction.degradationProbability * 100);
  const confPct = Math.round(prediction.confidence * 100);
  const sched = simulator.scheduledOutage;
  const countdownActive =
    simulator.enabled && sched.active && sched.stage !== 'idle' && sched.stage !== 'recovering';

  const protectedOrSynced = tasks.filter(
    (t) => t.status === 'synced' || t.status === 'protected' || t.checkpointed,
  ).length;

  return (
    <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {/* 1. Degradation Probability */}
      <div className="panel rounded-2xl p-4">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium uppercase tracking-wider text-ash">
            Degradation Probability
          </span>
          <AlertTriangle
            className={`h-4 w-4 ${
              probPct >= 70
                ? 'text-clay'
                : probPct >= 32
                  ? 'text-ochre'
                  : 'text-mint'
            }`}
          />
        </div>
        <div className="mt-2 flex items-baseline justify-between">
          <span className="font-mono-num text-3xl font-bold text-warmgrey">{probPct}%</span>
          <span className="font-mono-num text-xs text-ash">
            Confidence: {confPct}%
          </span>
        </div>
        <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-graphite/90">
          <div
            className={`h-full transition-all duration-300 ${
              probPct >= 70
                ? 'bg-clay'
                : probPct >= 32
                  ? 'bg-ochre-hi'
                  : 'bg-mint-hi'
            }`}
            style={{ width: `${probPct}%` }}
          />
        </div>
        <p className="mt-2 text-[11px] text-ash">
          {prediction.methodLabel} ({telemetry?.source === 'simulated' ? 'SIMULATED' : 'LIVE'})
        </p>
      </div>

      {/* 2. Predicted Outage Window */}
      <div className="panel rounded-2xl p-4">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium uppercase tracking-wider text-ash">
            Predicted Outage Window
          </span>
          <Gauge className="h-4 w-4 text-sage" />
        </div>
        <div className="mt-2 flex items-baseline justify-between">
          <span className="font-mono-num text-3xl font-bold text-warmgrey">
            {prediction.predictedOutageWindowSec !== null
              ? `${prediction.predictedOutageWindowSec}s`
              : 'Stable'}
          </span>
          <span className="font-mono-num text-xs text-ash">
            {telemetry?.online ? `${telemetry.latencyMs} ms RTT` : '0 Kbps'}
          </span>
        </div>
        <p className="mt-3 line-clamp-2 text-[11px] leading-relaxed text-ash">
          {prediction.explanation}
        </p>
      </div>

      {/* 3. Survival Countdown */}
      <div
        className={`panel rounded-2xl p-4 ${
          countdownActive ? 'panel panel-active border-ochre/40' : ''
        }`}
      >
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium uppercase tracking-wider text-ash">
            Survival Countdown
          </span>
          <Clock
            className={`h-4 w-4 ${
              countdownActive
                ? sched.remainingSec <= 5
                  ? 'text-clay'
                  : 'text-ochre'
                : 'text-ash-dim'
            }`}
          />
        </div>
        <div className="mt-2 flex items-baseline justify-between">
          <span
            className={`font-mono-num text-3xl font-bold ${
              countdownActive
                ? sched.remainingSec === 0
                  ? 'text-clay'
                  : sched.remainingSec <= 5
                    ? 'text-ochre'
                    : 'text-mint'
                : 'text-ash'
            }`}
          >
            {countdownActive
              ? sched.stage === 'disconnected'
                ? 'OFFLINE'
                : `T-${sched.remainingSec}s`
              : 'Standby'}
          </span>
          <span className="rounded bg-graphite/90 px-2 py-0.5 font-mono-num text-[11px] uppercase text-ash">
            {countdownActive ? sched.stage : 'idle'}
          </span>
        </div>
        <p className="mt-3 text-[11px] text-ash">
          {countdownActive
            ? sched.stage === 'disconnected'
              ? `Offline for ${sched.offlineElapsedSec}s${sched.autoReconnectAfterSec ? ` (reconnect @ ${sched.autoReconnectAfterSec}s)` : ''}`
              : 'Degradation ramp active — compiler protecting critical work.'
            : 'Trigger a 15s outage simulation to watch proactive protection.'}
        </p>
      </div>

      {/* 4. User-Work Survival Score */}
      <div className="panel rounded-2xl p-4">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium uppercase tracking-wider text-ash">
            User-Work Survival Score
          </span>
          <Shield className="h-4 w-4 text-mint" />
        </div>
        <div className="mt-2 flex items-baseline justify-between">
          <span className="font-mono-num text-3xl font-bold text-mint">
            {survivalScore}%
          </span>
          <span className="font-mono-num text-xs text-ash">
            {protectedOrSynced}/{tasks.length} tasks safe
          </span>
        </div>
        <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-graphite/90">
          <div
            className="h-full bg-mint transition-all duration-300"
            style={{ width: `${survivalScore}%` }}
          />
        </div>
        <p className="mt-2 text-[11px] text-ash">
          Weighted by task loss-impact score, checkpoints, and sync status.
        </p>
      </div>
    </section>
  );
}
