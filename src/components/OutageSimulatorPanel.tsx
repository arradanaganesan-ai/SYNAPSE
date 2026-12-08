import { useState } from 'react';
import {
  Activity,
  Ban,
  Flame,
  Play,
  Radio,
  RefreshCw,
  Timer,
  Wifi,
  WifiOff,
  Zap,
} from 'lucide-react';
import { NETWORK_PROFILES } from '@/engine/networkSimulator';
import type { NetworkProfileId, NetworkSimulatorState } from '@/types/synapse';

interface OutageSimulatorPanelProps {
  simulator: NetworkSimulatorState;
  onToggleMode: (enabled: boolean) => void;
  onApplyProfile: (profile: NetworkProfileId) => void;
  onTriggerOutage: (durationSec: number, autoReconnectAfterSec: number | null) => void;
  onCancelOutage: () => void;
  onSetAutoReconnect: (sec: number | null) => void;
}

const PROFILE_ORDER: {
  id: NetworkProfileId;
  icon: typeof Wifi;
  accent: string;
}[] = [
  { id: 'normal', icon: Wifi, accent: 'hover:border-sage/50' },
  { id: 'high-latency', icon: Activity, accent: 'hover:border-ochre/50' },
  { id: 'low-bandwidth', icon: Zap, accent: 'hover:border-ochre/50' },
  { id: 'packet-loss', icon: Flame, accent: 'hover:border-ochre/50' },
  { id: 'disconnected', icon: WifiOff, accent: 'hover:border-clay/50' },
  { id: 'reconnecting', icon: RefreshCw, accent: 'hover:border-mint/50' },
];

export function OutageSimulatorPanel({
  simulator,
  onToggleMode,
  onApplyProfile,
  onTriggerOutage,
  onCancelOutage,
  onSetAutoReconnect,
}: OutageSimulatorPanelProps) {
  const [selectedDuration, setSelectedDuration] = useState<number>(15);
  const sched = simulator.scheduledOutage;
  const pctRemaining =
    sched.totalDurationSec > 0
      ? Math.round((sched.remainingSec / sched.totalDurationSec) * 100)
      : 0;

  return (
    <section
      className={`panel rounded-2xl p-5 ${
        simulator.enabled ? 'border-ochre/35' : ''
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="font-display text-base font-semibold text-warmgrey">
              Interactive Outage Simulator
            </h2>
            <span
              className={`rounded-full border px-2 py-0.5 font-mono-num text-[10px] font-semibold uppercase ${
                simulator.enabled
                  ? 'border-ochre/40 bg-ochre/15 text-ochre'
                  : 'border-sage/35 bg-sage/15 text-sage'
              }`}
            >
              {simulator.enabled ? 'Simulated Active' : 'Live Browser Mode'}
            </span>
          </div>
          <p className="mt-1 text-xs text-ash">
            Inject controlled network faults or trigger a timed outage ramp. Simulated
            conditions are always tagged separately from live browser probes.
          </p>
        </div>

        <div className="flex items-center gap-2 rounded-xl border border-hairline bg-obsidian-deep/80 p-1">
          <button
            type="button"
            onClick={() => onToggleMode(false)}
            className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition ${
              !simulator.enabled
                ? 'bg-sage/20 text-sage'
                : 'text-ash hover:text-warmgrey'
            }`}
          >
            <Radio className="h-3.5 w-3.5" />
            Live Probes
          </button>
          <button
            type="button"
            onClick={() => onToggleMode(true)}
            className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition ${
              simulator.enabled
                ? 'bg-ochre/25 text-ochre'
                : 'text-ash hover:text-warmgrey'
            }`}
          >
            <Activity className="h-3.5 w-3.5" />
            Simulator
          </button>
        </div>
      </div>

      {/* Scheduled Outage Launcher */}
      <div className="mt-4 rounded-xl border border-mint/20 bg-obsidian-deep/60 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Timer className="h-4 w-4 text-mint" />
            <div>
              <div className="text-xs font-semibold text-warmgrey">
                Timed Degradation & Outage Sequence
              </div>
              <div className="text-[11px] text-ash">
                Ramps latency, packet loss, and bandwidth before disconnecting at T-0s.
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center rounded-lg border border-hairline bg-graphite-2/90 p-0.5 text-[11px]">
              {[10, 15, 30].map((sec) => (
                <button
                  key={sec}
                  type="button"
                  onClick={() => setSelectedDuration(sec)}
                  className={`rounded-md px-2 py-1 font-mono-num transition ${
                    selectedDuration === sec
                      ? 'bg-mint/25 text-mint'
                      : 'text-ash hover:text-warmgrey'
                  }`}
                >
                  {sec}s
                </button>
              ))}
            </div>

            <select
              aria-label="Auto reconnect delay"
              value={sched.autoReconnectAfterSec ?? 'off'}
              onChange={(e) =>
                onSetAutoReconnect(
                  e.target.value === 'off' ? null : Number(e.target.value),
                )
              }
              className="rounded-lg border border-hairline bg-graphite-2/90 px-2.5 py-1.5 text-[11px] text-ash outline-none focus:border-mint/50"
            >
              <option value="5">Auto-reconnect: 5s</option>
              <option value="10">Auto-reconnect: 10s</option>
              <option value="off">Manual reconnect</option>
            </select>

            {sched.active ? (
              <button
                type="button"
                onClick={onCancelOutage}
                className="flex items-center gap-1.5 rounded-lg border border-clay/40 bg-clay/20 px-3 py-1.5 text-xs font-semibold text-clay transition hover:bg-clay/30"
              >
                <Ban className="h-3.5 w-3.5" />
                Cancel Sequence
              </button>
            ) : (
              <button
                type="button"
                onClick={() =>
                  onTriggerOutage(selectedDuration, sched.autoReconnectAfterSec)
                }
                className="flex items-center gap-1.5 rounded-lg bg-mint px-3.5 py-1.5 text-xs font-semibold text-obsidian transition hover:bg-mint-hi"
              >
                <Play className="h-3.5 w-3.5" />
                Simulate outage in {selectedDuration} seconds
              </button>
            )}
          </div>
        </div>

        {sched.active && (
          <div className="mt-3 space-y-1.5">
            <div className="flex items-center justify-between font-mono-num text-[11px]">
              <span className="text-mint">
                Stage: <strong className="uppercase">{sched.stage}</strong>
              </span>
              <span className="text-ash">
                {sched.stage === 'disconnected'
                  ? `Offline ${sched.offlineElapsedSec}s`
                  : sched.stage === 'recovering'
                    ? 'Handshake restoring...'
                    : `${sched.remainingSec}s remaining`}
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-graphite-2">
              <div
                className={`h-full transition-all duration-500 ${
                  sched.stage === 'disconnected'
                    ? 'bg-clay'
                    : sched.stage === 'critical'
                      ? 'bg-ochre'
                      : sched.stage === 'recovering'
                        ? 'bg-sage-hi'
                        : 'bg-mint-hi'
                }`}
                style={{
                  width: `${sched.stage === 'disconnected' ? 100 : Math.max(6, 100 - pctRemaining)}%`,
                }}
              />
            </div>
          </div>
        )}
      </div>

      {/* 6 Condition Profile Controls */}
      <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
        {PROFILE_ORDER.map(({ id, icon: Icon, accent }) => {
          const cfg = NETWORK_PROFILES[id];
          const isSelected = simulator.enabled && simulator.profile === id && !sched.active;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onApplyProfile(id)}
              title={cfg.description}
              className={`flex flex-col items-start gap-1.5 rounded-xl border p-3 text-left transition ${
                isSelected
                  ? 'border-mint/60 bg-mint/15'
                  : `border-hairline/90 bg-graphite-2/60 ${accent} hover:bg-graphite/70`
              }`}
            >
              <div className="flex w-full items-center justify-between">
                <Icon
                  className={`h-4 w-4 ${
                    id === 'disconnected'
                      ? 'text-clay'
                      : id === 'normal' || id === 'reconnecting'
                        ? 'text-mint'
                        : 'text-ochre'
                  }`}
                />
                {isSelected && (
                  <span className="h-1.5 w-1.5 rounded-full bg-mint-hi signal-dot" />
                )}
              </div>
              <span className="text-xs font-semibold text-warmgrey">
                {cfg.shortLabel}
              </span>
              <span className="font-mono-num text-[10px] text-ash">
                {cfg.online ? `${cfg.baseLatencyMs}ms · ${Math.round(cfg.baseFailureRate * 100)}% err` : '0 Kbps · Offline'}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
