import type {
  NetworkProfileId,
  NetworkSimulatorState,
  NetworkTelemetrySample,
  OutageStage,
} from '@/types/synapse';

export interface NetworkProfileConfig {
  id: NetworkProfileId;
  label: string;
  shortLabel: string;
  description: string;
  online: boolean;
  baseLatencyMs: number;
  jitterMs: number;
  baseThroughputKbps: number;
  baseFailureRate: number;
}

export const NETWORK_PROFILES: Record<NetworkProfileId, NetworkProfileConfig> = {
  normal: {
    id: 'normal',
    label: 'Normal Network',
    shortLabel: 'Normal',
    description: 'Stable broadband/LTE uplink with low latency and negligible packet loss.',
    online: true,
    baseLatencyMs: 38,
    jitterMs: 8,
    baseThroughputKbps: 14500,
    baseFailureRate: 0.005,
  },
  'high-latency': {
    id: 'high-latency',
    label: 'High Latency',
    shortLabel: 'High Latency',
    description: 'Congested backhaul or satellite hop causing 480-750 ms round-trip spikes.',
    online: true,
    baseLatencyMs: 620,
    jitterMs: 140,
    baseThroughputKbps: 3800,
    baseFailureRate: 0.07,
  },
  'low-bandwidth': {
    id: 'low-bandwidth',
    label: 'Low Bandwidth',
    shortLabel: 'Low Bandwidth',
    description: 'Throttled edge cell (~160 Kbps) delaying large photo/report uploads.',
    online: true,
    baseLatencyMs: 165,
    jitterMs: 35,
    baseThroughputKbps: 160,
    baseFailureRate: 0.04,
  },
  'packet-loss': {
    id: 'packet-loss',
    label: 'Packet / Request Failures',
    shortLabel: 'Packet Loss',
    description: 'Intermittent RF drop causing 38% failed requests and retransmission jitter.',
    online: true,
    baseLatencyMs: 290,
    jitterMs: 110,
    baseThroughputKbps: 1250,
    baseFailureRate: 0.38,
  },
  disconnected: {
    id: 'disconnected',
    label: 'Sudden Disconnection',
    shortLabel: 'Disconnected',
    description: 'Complete loss of upstream connectivity; zero throughput and 100% failure.',
    online: false,
    baseLatencyMs: 0,
    jitterMs: 0,
    baseThroughputKbps: 0,
    baseFailureRate: 1.0,
  },
  reconnecting: {
    id: 'reconnecting',
    label: 'Reconnection Handshake',
    shortLabel: 'Reconnecting',
    description: 'Carrier re-acquiring signal; partial throughput recovering with elevated jitter.',
    online: true,
    baseLatencyMs: 210,
    jitterMs: 65,
    baseThroughputKbps: 2400,
    baseFailureRate: 0.12,
  },
};

export function createInitialSimulatorState(): NetworkSimulatorState {
  return {
    enabled: false,
    profile: 'normal',
    scheduledOutage: {
      active: false,
      totalDurationSec: 15,
      remainingSec: 15,
      stage: 'idle',
      autoReconnectAfterSec: 10,
      offlineElapsedSec: 0,
    },
  };
}

export function resolveOutageStage(
  remainingSec: number,
  totalDurationSec: number,
  online: boolean,
): OutageStage {
  if (!online || remainingSec <= 0) {
    return 'disconnected';
  }
  const ratio = remainingSec / Math.max(1, totalDurationSec);
  if (ratio > 0.66) return 'warning';
  if (ratio > 0.33) return 'degrading';
  return 'critical';
}

export function formatSampleTime(timestamp: number): string {
  const d = new Date(timestamp);
  return d.toLocaleTimeString('en-GB', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

/**
 * Generate a simulated telemetry sample reflecting either a selected profile
 * or the live degradation ramp of a scheduled outage countdown.
 */
export function generateSimulatedSample(
  state: NetworkSimulatorState,
  timestamp = Date.now(),
  noiseFactor = Math.random(),
): NetworkTelemetrySample {
  const signedNoise = (noiseFactor - 0.5) * 2; // -1 to +1
  const sched = state.scheduledOutage;

  if (sched.active && sched.stage !== 'idle') {
    if (sched.stage === 'disconnected') {
      return {
        id: `sim-${timestamp}-${Math.round(noiseFactor * 1000)}`,
        timestamp,
        label: formatSampleTime(timestamp),
        latencyMs: 0,
        throughputKbps: 0,
        failureRate: 1,
        jitterMs: 0,
        online: false,
        source: 'simulated',
        profile: 'disconnected',
      };
    }

    if (sched.stage === 'recovering') {
      const cfg = NETWORK_PROFILES.reconnecting;
      return {
        id: `sim-${timestamp}-${Math.round(noiseFactor * 1000)}`,
        timestamp,
        label: formatSampleTime(timestamp),
        latencyMs: Math.round(clamp(cfg.baseLatencyMs + signedNoise * cfg.jitterMs, 80, 450)),
        throughputKbps: Math.round(clamp(cfg.baseThroughputKbps * (1 + signedNoise * 0.18), 600, 5000)),
        failureRate: Number(clamp(cfg.baseFailureRate + signedNoise * 0.04, 0.02, 0.25).toFixed(3)),
        jitterMs: Math.round(clamp(cfg.jitterMs + Math.abs(signedNoise) * 20, 10, 140)),
        online: true,
        source: 'simulated',
        profile: 'reconnecting',
      };
    }

    // Progressive degradation ramp as remainingSec approaches 0
    const progress = clamp(1 - sched.remainingSec / Math.max(1, sched.totalDurationSec), 0, 1);
    const latencyMs = Math.round(65 + Math.pow(progress, 1.55) * 1100 + signedNoise * (25 + progress * 95));
    const throughputKbps = Math.round(
      clamp(12000 * Math.pow(1 - progress * 0.92, 1.8) + signedNoise * 120, 65, 13000),
    );
    const failureRate = Number(
      clamp(0.02 + Math.pow(progress, 1.65) * 0.65 + signedNoise * 0.04, 0, 0.88).toFixed(3),
    );
    const jitterMs = Math.round(clamp(12 + progress * 165 + Math.abs(signedNoise) * 30, 4, 240));
    const profile: NetworkProfileId =
      progress > 0.66 ? 'packet-loss' : progress > 0.33 ? 'high-latency' : 'low-bandwidth';

    return {
      id: `sim-${timestamp}-${Math.round(noiseFactor * 1000)}`,
      timestamp,
      label: formatSampleTime(timestamp),
      latencyMs: Math.max(20, latencyMs),
      throughputKbps,
      failureRate,
      jitterMs,
      online: true,
      source: 'simulated',
      profile,
    };
  }

  const cfg = NETWORK_PROFILES[state.profile];
  if (!cfg.online) {
    return {
      id: `sim-${timestamp}-${Math.round(noiseFactor * 1000)}`,
      timestamp,
      label: formatSampleTime(timestamp),
      latencyMs: 0,
      throughputKbps: 0,
      failureRate: 1,
      jitterMs: 0,
      online: false,
      source: 'simulated',
      profile: cfg.id,
    };
  }

  const latencyMs = Math.round(clamp(cfg.baseLatencyMs + signedNoise * cfg.jitterMs, 10, 2500));
  const throughputKbps = Math.round(
    clamp(cfg.baseThroughputKbps * (1 + signedNoise * 0.14), 20, 35000),
  );
  const failureRate = Number(
    clamp(cfg.baseFailureRate + signedNoise * Math.min(0.08, cfg.baseFailureRate * 0.4 + 0.01), 0, 1).toFixed(3),
  );
  const jitterMs = Math.round(clamp(cfg.jitterMs * (0.7 + Math.abs(signedNoise) * 0.6), 2, 400));

  return {
    id: `sim-${timestamp}-${Math.round(noiseFactor * 1000)}`,
    timestamp,
    label: formatSampleTime(timestamp),
    latencyMs,
    throughputKbps,
    failureRate,
    jitterMs,
    online: true,
    source: 'simulated',
    profile: cfg.id,
  };
}

/**
 * Advance the scheduled outage simulator by `dtSec` seconds.
 * Pure state transition function for deterministic UI updates and unit testing.
 */
export function advanceSimulatorTick(
  prev: NetworkSimulatorState,
  dtSec = 1,
): {
  nextState: NetworkSimulatorState;
  transitionEvent:
    | 'entered-warning'
    | 'entered-degrading'
    | 'entered-critical'
    | 'entered-disconnected'
    | 'entered-recovering'
    | 'recovered-normal'
    | null;
} {
  const sched = prev.scheduledOutage;
  if (!prev.enabled || !sched.active) {
    return { nextState: prev, transitionEvent: null };
  }

  if (sched.stage === 'disconnected') {
    const nextOffline = sched.offlineElapsedSec + dtSec;
    if (
      sched.autoReconnectAfterSec !== null &&
      nextOffline >= sched.autoReconnectAfterSec
    ) {
      return {
        nextState: {
          ...prev,
          profile: 'reconnecting',
          scheduledOutage: {
            ...sched,
            stage: 'recovering',
            offlineElapsedSec: nextOffline,
          },
        },
        transitionEvent: 'entered-recovering',
      };
    }

    return {
      nextState: {
        ...prev,
        profile: 'disconnected',
        scheduledOutage: {
          ...sched,
          offlineElapsedSec: nextOffline,
        },
      },
      transitionEvent: null,
    };
  }

  if (sched.stage === 'recovering') {
    const nextOffline = sched.offlineElapsedSec + dtSec;
    const recoverThreshold = (sched.autoReconnectAfterSec ?? 10) + 3;
    if (nextOffline >= recoverThreshold) {
      return {
        nextState: {
          ...prev,
          profile: 'normal',
          scheduledOutage: {
            ...sched,
            active: false,
            stage: 'idle',
            remainingSec: sched.totalDurationSec,
            offlineElapsedSec: 0,
          },
        },
        transitionEvent: 'recovered-normal',
      };
    }
    return {
      nextState: {
        ...prev,
        profile: 'reconnecting',
        scheduledOutage: {
          ...sched,
          offlineElapsedSec: nextOffline,
        },
      },
      transitionEvent: null,
    };
  }

  const nextRemaining = Math.max(0, sched.remainingSec - dtSec);
  const nextStage = resolveOutageStage(
    nextRemaining,
    sched.totalDurationSec,
    nextRemaining > 0,
  );
  const nextProfile: NetworkProfileId =
    nextStage === 'disconnected'
      ? 'disconnected'
      : nextStage === 'critical'
        ? 'packet-loss'
        : nextStage === 'degrading'
          ? 'high-latency'
          : 'low-bandwidth';

  let transitionEvent:
    | 'entered-warning'
    | 'entered-degrading'
    | 'entered-critical'
    | 'entered-disconnected'
    | null = null;

  if (nextStage !== sched.stage) {
    if (nextStage === 'warning') transitionEvent = 'entered-warning';
    else if (nextStage === 'degrading') transitionEvent = 'entered-degrading';
    else if (nextStage === 'critical') transitionEvent = 'entered-critical';
    else if (nextStage === 'disconnected') transitionEvent = 'entered-disconnected';
  }

  return {
    nextState: {
      ...prev,
      profile: nextProfile,
      scheduledOutage: {
        ...sched,
        remainingSec: nextRemaining,
        stage: nextStage,
        offlineElapsedSec: nextStage === 'disconnected' ? 0 : sched.offlineElapsedSec,
      },
    },
    transitionEvent,
  };
}
