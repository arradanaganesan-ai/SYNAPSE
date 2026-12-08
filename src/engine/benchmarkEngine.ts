import {
  computeCalibrationMetrics,
  updateCalibrationCheckpoints,
} from '@/engine/calibrationTracker';
import { aggregateModeMetrics } from '@/engine/benchmarkMetrics';
import { evaluateNetworkRisk, isTelemetryDegraded } from '@/engine/networkPredictor';
import { formatSampleTime } from '@/engine/networkSimulator';
import { compileOutagePlan } from '@/engine/outageCompiler';
import type {
  BenchmarkExperimentRun,
  BenchmarkModeId,
  BenchmarkModeMetrics,
  BenchmarkScenarioId,
  BenchmarkTimelineEvent,
  BenchmarkTrialResult,
  BenchmarkWorkloadId,
  NetworkTelemetrySample,
  PredictionCheckpoint,
  WorkTask,
} from '@/types/synapse';

export interface ScenarioDescriptor {
  id: BenchmarkScenarioId;
  label: string;
  description: string;
  durationSec: number;
}

export interface WorkloadDescriptor {
  id: BenchmarkWorkloadId;
  label: string;
  description: string;
}

export const BENCHMARK_SCENARIOS: ScenarioDescriptor[] = [
  {
    id: 'gradual-outage',
    label: 'Gradual Degradation -> Outage -> Reconnect',
    description:
      '4s field-LTE link (~1.3 Mbps), 12s progressive degradation ramp, 10s outage, 16s recovery.',
    durationSec: 42,
  },
  {
    id: 'sudden-disconnection',
    label: 'Sudden Unwarned Disconnection (Edge Case)',
    description:
      '6s normal field link followed by an abrupt 10s cut with zero warning ramp, then 18s recovery.',
    durationSec: 34,
  },
  {
    id: 'noisy-false-alarm',
    label: 'Noisy Link / Isolated Spikes (Trade-off Case)',
    description:
      'Healthy link with intermittent latency spikes and zero outage — exposes checkpoint overhead.',
    durationSec: 34,
  },
  {
    id: 'low-bandwidth-congestion',
    label: 'Low-Bandwidth Congestion -> Drop',
    description:
      '4s normal, 14s severe edge throttling (~140-480 Kbps), 8s outage, 16s recovery.',
    durationSec: 42,
  },
  {
    id: 'packet-loss-burst',
    label: 'High Packet-Loss Burst -> Outage',
    description:
      '4s normal, 12s escalating 18-58% packet failures, 8s outage, 16s recovery.',
    durationSec: 40,
  },
];

export const BENCHMARK_WORKLOADS: WorkloadDescriptor[] = [
  {
    id: 'fieldkit-mixed',
    label: 'FieldKit Mixed Inspection (7 Tasks)',
    description:
      'Auth lease, safety checklist, field notes, heavy 680 KB thermal photo, valve photo, diagnostic archive, and urgent alert.',
  },
  {
    id: 'heavy-media-burst',
    label: 'Heavy Media Burst (7 Tasks)',
    description:
      'Multiple 650–1050 KB inspection photos paired with critical metadata flags and a non-idempotent config update.',
  },
  {
    id: 'critical-deadline-rush',
    label: 'Critical Deadline Rush (6 Tasks)',
    description:
      'Tight deadlines across chained tasks where small critical writes compete with large bulk uploads.',
  },
];

/**
 * Deterministic 32-bit PRNG (Mulberry32) so every trial and mode is 100% reproducible.
 */
export function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function buildBenchmarkWorkload(
  workloadId: BenchmarkWorkloadId,
  baseTime: number,
): WorkTask[] {
  const mk = (
    id: string,
    name: string,
    priority: WorkTask['priority'],
    dataSizeKb: number,
    execMs: number,
    deadlineSec: number,
    loss: number,
    deps: string[],
    opts?: { offlineCapable?: boolean; idempotent?: boolean },
  ): WorkTask => ({
    id,
    name,
    priority,
    dataSizeKb,
    deadlineAt: baseTime + deadlineSec * 1000,
    dependencies: deps,
    estimatedExecutionMs: execMs,
    lossImpactScore: loss,
    offlineCapable: opts?.offlineCapable ?? true,
    reversible: true,
    idempotent: opts?.idempotent ?? true,
    idempotencyKey: `bm-${workloadId}-${id}`,
    status: 'queued',
    recommendedAction: 'COMPLETE_NOW',
    priorityScore: loss,
    priorityExplanation: '',
    recreationMinutes: Math.max(3, Math.round(dataSizeKb / 35)),
    progressPct: 0,
    checkpointed: false,
    createdAt: baseTime,
    updatedAt: baseTime,
  });

  if (workloadId === 'heavy-media-burst') {
    return [
      mk('BM-1', 'Auth Lease Check', 'critical', 14, 220, 20, 94, [], {
        offlineCapable: false,
      }),
      mk('BM-2', 'High-Res Substation Panorama', 'high', 920, 900, 60, 74, ['BM-1']),
      mk('BM-3', 'Irreversible Switchgear Relay Toggle', 'high', 24, 300, 35, 84, ['BM-1'], {
        idempotent: false,
      }),
      mk('BM-4', 'Infrared Bushing Video Clip', 'medium', 1050, 1100, 90, 58, ['BM-1']),
      mk('BM-5', 'Urgent Hotspot Coordinate Flag', 'critical', 18, 220, 22, 95, ['BM-1']),
      mk('BM-6', 'Thermal CSV Dump', 'low', 640, 800, 120, 22, []),
      mk('BM-7', 'Primary Safety Signoff', 'critical', 26, 260, 24, 92, ['BM-1']),
    ];
  }

  if (workloadId === 'critical-deadline-rush') {
    return [
      mk('BM-1', 'Bulk Site Archive Sync', 'low', 840, 1100, 120, 20, []),
      mk('BM-2', 'Emergency Breaker Trip Alert', 'critical', 16, 200, 18, 98, []),
      mk('BM-3', 'Substation Auth Token', 'critical', 12, 200, 18, 95, [], {
        offlineCapable: false,
      }),
      mk('BM-4', 'Mandatory Safety Checklist', 'critical', 34, 320, 22, 93, ['BM-3']),
      mk('BM-5', 'Transformer Oil Sample Log', 'high', 110, 380, 35, 76, ['BM-4']),
      mk('BM-6', 'Aerial Drone Photo Set', 'medium', 720, 900, 90, 52, ['BM-4']),
    ];
  }

  // Default: fieldkit-mixed
  return [
    mk('BM-1', 'Session Lease Renewal', 'critical', 18, 250, 22, 95, [], {
      offlineCapable: false,
    }),
    mk('BM-2', 'Safety Checklist & Hazard Flag', 'critical', 42, 340, 25, 92, ['BM-1']),
    mk('BM-3', 'Field Inspection Notes Commit', 'high', 58, 320, 40, 78, []),
    mk('BM-4', 'Thermal Bushing Image (680 KB)', 'high', 680, 900, 75, 75, ['BM-2']),
    mk('BM-5', 'Valve Collar Photo (460 KB)', 'medium', 460, 700, 90, 56, ['BM-3']),
    mk('BM-6', 'Diagnostic Telemetry Archive', 'low', 950, 1100, 150, 24, ['BM-2']),
    mk('BM-7', 'Urgent Substation Hotspot Alert', 'critical', 22, 240, 22, 94, []),
  ];
}

export interface GeneratedNetworkTrace {
  samples: NetworkTelemetrySample[];
  transferFailureRolls: number[];
  outageStartTickSec: number | null;
  reconnectTickSec: number | null;
}

export function generateScenarioTrace(
  scenarioId: BenchmarkScenarioId,
  seed: number,
  baseTime: number,
): GeneratedNetworkTrace {
  const rng = createSeededRng(seed);
  const meta =
    BENCHMARK_SCENARIOS.find((s) => s.id === scenarioId) ?? BENCHMARK_SCENARIOS[0];
  const samples: NetworkTelemetrySample[] = [];
  const transferFailureRolls: number[] = [];

  let outageStartTickSec: number | null = null;
  let reconnectTickSec: number | null = null;

  for (let t = 0; t < meta.durationSec; t += 1) {
    const noise = (rng() - 0.5) * 2;
    transferFailureRolls.push(rng());
    const ts = baseTime + t * 1000;

    let online = true;
    let latencyMs = Math.round(48 + noise * 8);
    let throughputKbps = Math.round(1350 + noise * 140);
    let failureRate = Math.max(0.002, Number((0.005 + noise * 0.003).toFixed(3)));
    let profile: NetworkTelemetrySample['profile'] = 'normal';

    if (scenarioId === 'gradual-outage') {
      if (t >= 4 && t < 16) {
        const p = (t - 4) / 12;
        latencyMs = Math.round(75 + Math.pow(p, 1.45) * 950 + noise * 30);
        throughputKbps = Math.round(Math.max(110, 1250 * Math.pow(1 - p * 0.88, 1.5)));
        failureRate = Number(Math.min(0.75, 0.02 + Math.pow(p, 1.55) * 0.58).toFixed(3));
        profile = p > 0.65 ? 'packet-loss' : p > 0.35 ? 'high-latency' : 'low-bandwidth';
      } else if (t >= 16 && t < 26) {
        if (outageStartTickSec === null) outageStartTickSec = t;
        online = false;
        latencyMs = 0;
        throughputKbps = 0;
        failureRate = 1;
        profile = 'disconnected';
      } else if (t >= 26) {
        if (reconnectTickSec === null) reconnectTickSec = t;
        profile = t < 29 ? 'reconnecting' : 'normal';
        latencyMs = t < 29 ? 160 : 42;
        throughputKbps = t < 29 ? 2200 : 4500;
        failureRate = t < 29 ? 0.06 : 0.005;
      }
    } else if (scenarioId === 'sudden-disconnection') {
      if (t >= 6 && t < 16) {
        if (outageStartTickSec === null) outageStartTickSec = t;
        online = false;
        latencyMs = 0;
        throughputKbps = 0;
        failureRate = 1;
        profile = 'disconnected';
      } else if (t >= 16) {
        if (reconnectTickSec === null) reconnectTickSec = t;
        profile = t < 19 ? 'reconnecting' : 'normal';
        latencyMs = t < 19 ? 150 : 40;
        throughputKbps = t < 19 ? 2400 : 4800;
        failureRate = t < 19 ? 0.05 : 0.004;
      }
    } else if (scenarioId === 'noisy-false-alarm') {
      // Isolated spikes at t=3, 8, 14 with sustained healthy throughput and zero outage
      if (t === 3 || t === 8 || t === 14) {
        latencyMs = 560 + Math.round(noise * 40);
        throughputKbps = 2400;
        failureRate = 0.08;
        profile = 'high-latency';
      } else {
        latencyMs = Math.round(45 + Math.abs(noise) * 24);
        throughputKbps = Math.round(3800 + noise * 350);
        failureRate = 0.01;
      }
    } else if (scenarioId === 'low-bandwidth-congestion') {
      if (t >= 4 && t < 18) {
        const p = (t - 4) / 14;
        latencyMs = Math.round(150 + p * 380 + noise * 25);
        throughputKbps = Math.round(Math.max(120, 480 - p * 330 + noise * 20));
        failureRate = Number((0.03 + p * 0.18).toFixed(3));
        profile = 'low-bandwidth';
      } else if (t >= 18 && t < 26) {
        if (outageStartTickSec === null) outageStartTickSec = t;
        online = false;
        latencyMs = 0;
        throughputKbps = 0;
        failureRate = 1;
        profile = 'disconnected';
      } else if (t >= 26) {
        if (reconnectTickSec === null) reconnectTickSec = t;
        profile = t < 29 ? 'reconnecting' : 'normal';
        latencyMs = t < 29 ? 180 : 42;
        throughputKbps = t < 29 ? 2200 : 4400;
        failureRate = t < 29 ? 0.06 : 0.005;
      }
    } else if (scenarioId === 'packet-loss-burst') {
      if (t >= 4 && t < 16) {
        const p = (t - 4) / 12;
        latencyMs = Math.round(140 + p * 460 + noise * 45);
        throughputKbps = Math.round(Math.max(260, 1200 - p * 850));
        failureRate = Number(Math.min(0.65, 0.16 + p * 0.42).toFixed(3));
        profile = 'packet-loss';
      } else if (t >= 16 && t < 24) {
        if (outageStartTickSec === null) outageStartTickSec = t;
        online = false;
        latencyMs = 0;
        throughputKbps = 0;
        failureRate = 1;
        profile = 'disconnected';
      } else if (t >= 24) {
        if (reconnectTickSec === null) reconnectTickSec = t;
        profile = t < 27 ? 'reconnecting' : 'normal';
        latencyMs = t < 27 ? 170 : 40;
        throughputKbps = t < 27 ? 2400 : 4500;
        failureRate = t < 27 ? 0.07 : 0.005;
      }
    }

    samples.push({
      id: `bm-sample-${seed}-${t}`,
      timestamp: ts,
      label: formatSampleTime(ts),
      latencyMs: Math.max(0, latencyMs),
      throughputKbps: Math.max(0, throughputKbps),
      failureRate,
      jitterMs: online ? Math.max(4, Math.round(latencyMs * 0.14)) : 0,
      online,
      source: 'simulated',
      profile,
    });
  }

  return {
    samples,
    transferFailureRolls,
    outageStartTickSec,
    reconnectTickSec,
  };
}

interface SimTaskState {
  task: WorkTask;
  transferredKb: number;
  execRemainingMs: number;
  completedAtTick: number | null;
  lost: boolean;
  ambiguousTimeoutPending: boolean;
}

function simulateSingleMode(
  mode: BenchmarkModeId,
  initialTasks: WorkTask[],
  trace: GeneratedNetworkTrace,
  baseTime: number,
): { metrics: BenchmarkModeMetrics; events: BenchmarkTimelineEvent[] } {
  const states: SimTaskState[] = initialTasks.map((t) => ({
    task: { ...t, dependencies: [...t.dependencies] },
    transferredKb: 0,
    execRemainingMs: t.estimatedExecutionMs,
    completedAtTick: null,
    lost: false,
    ambiguousTimeoutPending: false,
  }));
  const stateMap = new Map(states.map((s) => [s.task.id, s]));
  const events: BenchmarkTimelineEvent[] = [];

  let activeTaskId: string | null = null;
  let checkpointOverheadMs = 0;
  let dataTransferredKb = 0;
  let operationsRecovered = 0;
  let duplicatesPrevented = 0;
  let duplicateOperationsOccurred = 0;
  let tasksLostOrInterrupted = 0;
  let lastActivityTick = 0;
  let lastRecoveryFinishTick: number | null = null;
  let inRecoveryPhase = false;

  // SYNAPSE-only predictor & calibration state
  let calibrationCheckpoints: PredictionCheckpoint[] = [];
  const leadTimes: number[] = [];
  let firstTrueWarningTick: number | null = null;

  const isCompleted = (id: string) => stateMap.get(id)?.task.status === 'synced';

  for (let t = 0; t < trace.samples.length; t += 1) {
    const sample = trace.samples[t];
    const roll = trace.transferFailureRolls[t];
    const simNow = baseTime + t * 1000;

    if (
      trace.reconnectTickSec !== null &&
      t === trace.reconnectTickSec
    ) {
      inRecoveryPhase = true;
      events.push({
        tickSec: t,
        mode,
        eventType: 'network',
        detail: 'Connectivity restored; evaluating recovery queue.',
      });
    }

    // --- Mode 3 (SYNAPSE): Phase 2 Forecasting & Phase 3 Outage-Window Compiler ---
    let compilerCompleteSet: Set<string> | null = null;
    const compressedSet = new Set<string>();

    if (mode === 'synapse') {
      const historySlice = trace.samples.slice(0, t + 1);
      const prediction = evaluateNetworkRisk(historySlice);
      calibrationCheckpoints = updateCalibrationCheckpoints(
        calibrationCheckpoints,
        sample,
        prediction,
        { horizonMs: 10_000, minSpacingMs: 3_000 },
      );

      if (
        firstTrueWarningTick === null &&
        trace.outageStartTickSec !== null &&
        t < trace.outageStartTickSec &&
        (prediction.riskLevel === 'elevated' || prediction.riskLevel === 'critical')
      ) {
        firstTrueWarningTick = t;
        leadTimes.push(trace.outageStartTickSec - t);
        events.push({
          tickSec: t,
          mode,
          eventType: 'prediction',
          detail: `EWMA forecast ${prediction.riskLevel.toUpperCase()} (${Math.round(prediction.degradationProbability * 100)}% prob, ${trace.outageStartTickSec - t}s before outage).`,
        });
      }

      const currentTasks = states.map((s) => s.task);
      const { plan, evaluatedTasks } = compileOutagePlan(
        currentTasks,
        sample,
        prediction,
        simNow,
      );

      // Update task annotations & atomically checkpoint protected/scheduled work
      let newlyCheckpointed = 0;
      for (const evalTask of evaluatedTasks) {
        const st = stateMap.get(evalTask.id)!;
        if (st.task.status === 'synced') continue;
        st.task.compilerBucket = evalTask.compilerBucket;
        st.task.recommendedAction = evalTask.recommendedAction;
        st.task.lossEstimate = evalTask.lossEstimate;

        if (
          !st.task.checkpointed &&
          (evalTask.compilerBucket === 'PROTECT_LOCALLY' ||
            evalTask.compilerBucket === 'COMPLETE_NOW')
        ) {
          st.task.checkpointed = true;
          newlyCheckpointed += 1;
          checkpointOverheadMs += 45;
        }
        if (evalTask.recommendedAction === 'COMPRESS_AND_SEND') {
          compressedSet.add(evalTask.id);
        }
      }

      if (newlyCheckpointed > 0) {
        events.push({
          tickSec: t,
          mode,
          eventType: 'checkpoint',
          detail: `Committed atomic checkpoints for ${newlyCheckpointed} task(s) (${newlyCheckpointed * 45} ms overhead).`,
        });
      }

      compilerCompleteSet = new Set(
        plan.decisions
          .filter((d) => d.bucket === 'COMPLETE_NOW')
          .map((d) => d.taskId),
      );
    }

    // --- Mode 2 (Reactive): Respond only after observing degradation or disconnection ---
    if (mode === 'reactive' && isTelemetryDegraded(sample)) {
      let reactiveCheckpointed = 0;
      for (const st of states) {
        if (st.task.status === 'synced' || st.lost) continue;
        if (!st.task.checkpointed && st.task.offlineCapable) {
          st.task.checkpointed = true;
          reactiveCheckpointed += 1;
          checkpointOverheadMs += 35;
        }
      }
      if (reactiveCheckpointed > 0) {
        events.push({
          tickSec: t,
          mode,
          eventType: 'checkpoint',
          detail: `Reactive fallback checkpointed ${reactiveCheckpointed} task(s) after degradation observed.`,
        });
      }
    }

    // --- Handle Offline Tick ---
    if (!sample.online) {
      if (activeTaskId) {
        const active = stateMap.get(activeTaskId)!;
        if (active.task.status !== 'synced') {
          const pctTransferred =
            active.transferredKb / Math.max(1, active.task.dataSizeKb);
          if (pctTransferred >= 0.6) {
            active.ambiguousTimeoutPending = true;
          }
          if (!active.task.checkpointed) {
            // Uncheckpointed mid-flight work is lost on sudden drop
            active.lost = true;
            active.task.status = 'failed';
            tasksLostOrInterrupted += 1;
            events.push({
              tickSec: t,
              mode,
              eventType: 'interrupted',
              taskId: active.task.id,
              detail: `Uncheckpointed transfer ${active.task.id} aborted mid-flight at disconnection (work lost).`,
            });
          } else {
            active.transferredKb = 0;
            active.execRemainingMs = active.task.estimatedExecutionMs;
            tasksLostOrInterrupted += 1;
            events.push({
              tickSec: t,
              mode,
              eventType: 'interrupted',
              taskId: active.task.id,
              detail: `Checkpointed task ${active.task.id} interrupted safely; preserved for recovery.`,
            });
          }
        }
        activeTaskId = null;
      }
      continue;
    }

    // --- Select Candidate Task for this 1-second tick ---
    if (activeTaskId) {
      const curr = stateMap.get(activeTaskId)!;
      if (
        curr.task.status === 'synced' ||
        curr.lost ||
        (mode === 'synapse' && compilerCompleteSet && !compilerCompleteSet.has(curr.task.id)) ||
        (mode === 'reactive' && isTelemetryDegraded(sample) && curr.task.dataSizeKb >= 250)
      ) {
        activeTaskId = null;
      }
    }

    if (!activeTaskId) {
      const ready = states.filter((st) => {
        if (st.task.status === 'synced' || st.lost) return false;
        const depsOk = st.task.dependencies.every((d) => isCompleted(d));
        if (!depsOk) return false;
        if (mode === 'synapse' && compilerCompleteSet) {
          return compilerCompleteSet.has(st.task.id);
        }
        if (mode === 'reactive' && isTelemetryDegraded(sample)) {
          return st.task.dataSizeKb < 250;
        }
        return true;
      });

      if (mode === 'synapse' && ready.length > 0) {
        // Respect compiler efficiency order (smallest/highest-loss first)
        ready.sort((a, b) => {
          const lossA = a.task.lossEstimate?.score ?? a.task.lossImpactScore;
          const lossB = b.task.lossEstimate?.score ?? b.task.lossImpactScore;
          return lossB - lossA;
        });
      }

      if (ready.length > 0) {
        const next = ready[0];
        // On retry/reconnect after an ambiguous partial-transfer failure, check duplicate prevention
        if (next.ambiguousTimeoutPending) {
          if (mode === 'baseline') {
            duplicateOperationsOccurred += 1;
            next.ambiguousTimeoutPending = false;
            events.push({
              tickSec: t,
              mode,
              eventType: 'duplicate',
              taskId: next.task.id,
              detail: `Blind retry on ${next.task.id} without idempotency key caused duplicate operation.`,
            });
          } else {
            duplicatesPrevented += 1;
            next.ambiguousTimeoutPending = false;
            events.push({
              tickSec: t,
              mode,
              eventType: 'recovery',
              taskId: next.task.id,
              detail: `Idempotency key (${next.task.idempotencyKey}) prevented duplicate replay on ${next.task.id}.`,
            });
          }
        }

        // Skip automatic retry of non-idempotent tasks in SYNAPSE/Reactive during recovery
        if (inRecoveryPhase && mode !== 'baseline' && !next.task.idempotent) {
          next.task.status = 'protected';
        } else {
          activeTaskId = next.task.id;
        }
      }
    }

    if (!activeTaskId) continue;

    // --- Execute Transfer & Computation inside this 1-second tick ---
    const active = stateMap.get(activeTaskId)!;
    // Account for packet/request failure roll
    if (roll < sample.failureRate) {
      tasksLostOrInterrupted += 1;
      const pct = active.transferredKb / Math.max(1, active.task.dataSizeKb);
      if (pct >= 0.55) active.ambiguousTimeoutPending = true;
      active.transferredKb = 0;
      active.execRemainingMs = active.task.estimatedExecutionMs;
      events.push({
        tickSec: t,
        mode,
        eventType: 'interrupted',
        taskId: active.task.id,
        detail: `Request failed under ${Math.round(sample.failureRate * 100)}% packet loss.`,
      });
      activeTaskId = null;
      continue;
    }

    // Usable tick ms reduced by latency & any checkpoint overhead incurred on this tick
    const availableMs = Math.max(180, 1000 - Math.min(550, sample.latencyMs));
    const effectiveSizeKb = compressedSet.has(active.task.id)
      ? Math.round(active.task.dataSizeKb * 0.45)
      : active.task.dataSizeKb;

    const kbPerSec = sample.throughputKbps / 8;
    const kbThisTick = Math.max(0, kbPerSec * (availableMs / 1000));
    const remainingKb = Math.max(0, effectiveSizeKb - active.transferredKb);
    const deltaKb = Math.min(remainingKb, kbThisTick);

    active.transferredKb += deltaKb;
    dataTransferredKb += deltaKb;

    if (active.transferredKb >= effectiveSizeKb - 0.5) {
      active.execRemainingMs = Math.max(0, active.execRemainingMs - availableMs * 0.5);
      if (active.execRemainingMs <= 0) {
        active.task.status = 'synced';
        active.completedAtTick = t;
        lastActivityTick = t;
        if (inRecoveryPhase) {
          operationsRecovered += 1;
          lastRecoveryFinishTick = t;
        }
        events.push({
          tickSec: t,
          mode,
          eventType: 'completed',
          taskId: active.task.id,
          detail: `Completed ${active.task.id} (${active.task.priority}, ${Math.round(effectiveSizeKb)} KB).`,
        });
        activeTaskId = null;
      }
    } else {
      lastActivityTick = t;
    }
  }

  // --- Compute Exact Trial Metrics ---
  const totalCriticalTasks = states.filter((s) => s.task.priority === 'critical').length;
  const criticalTasksCompletedBeforeOutage =
    trace.outageStartTickSec === null
      ? states.filter(
          (s) => s.task.priority === 'critical' && s.task.status === 'synced',
        ).length
      : states.filter(
          (s) =>
            s.task.priority === 'critical' &&
            s.completedAtTick !== null &&
            s.completedAtTick < trace.outageStartTickSec!,
        ).length;

  let totalWeight = 0;
  let preservedWeight = 0;
  for (const st of states) {
    const w = Math.max(10, st.task.lossImpactScore);
    totalWeight += w;
    if (st.task.status === 'synced') {
      preservedWeight += w;
    } else if (st.task.checkpointed && !st.lost) {
      preservedWeight += w * 0.92;
    }
  }
  const workPreservedPct = Number(((preservedWeight / Math.max(1, totalWeight)) * 100).toFixed(1));

  const recoveryTimeMs =
    trace.reconnectTickSec === null
      ? null
      : lastRecoveryFinishTick !== null
        ? Math.max(250, (lastRecoveryFinishTick - trace.reconnectTickSec + 1) * 1000)
        : null;

  const totalExecutionTimeMs = Math.round(
    (lastActivityTick + 1) * 1000 + checkpointOverheadMs,
  );

  let predictionPrecision: number | null = null;
  let predictionRecall: number | null = null;
  let falseAlarmRate: number | null = null;
  let avgWarningLeadTimeSec: number | null = null;

  if (mode === 'synapse') {
    const cal = computeCalibrationMetrics(calibrationCheckpoints);
    predictionPrecision = cal.precision;
    predictionRecall = cal.recall;
    falseAlarmRate = cal.falseAlarmRate;
    avgWarningLeadTimeSec =
      leadTimes.length > 0
        ? Number((leadTimes.reduce((a, b) => a + b, 0) / leadTimes.length).toFixed(1))
        : cal.meanObservedLeadTimeSec;
  }

  return {
    metrics: {
      mode,
      predictionPrecision,
      predictionRecall,
      falseAlarmRate,
      avgWarningLeadTimeSec,
      criticalTasksCompletedBeforeOutage,
      totalCriticalTasks,
      workPreservedPct,
      operationsRecovered,
      duplicatesPrevented,
      duplicateOperationsOccurred,
      dataTransferredKb: Math.round(dataTransferredKb),
      recoveryTimeMs,
      tasksLostOrInterrupted,
      checkpointOverheadMs,
      totalExecutionTimeMs,
    },
    events,
  };
}

/**
 * Execute a reproducible multi-trial benchmark experiment comparing Baseline, Reactive, and SYNAPSE.
 */
export function runBenchmarkExperiment(input: {
  scenarioId: BenchmarkScenarioId;
  workloadId: BenchmarkWorkloadId;
  baseSeed: number;
  trialCount: number;
}): BenchmarkExperimentRun {
  const safeTrials = Math.min(25, Math.max(1, Math.round(input.trialCount)));
  const scenario =
    BENCHMARK_SCENARIOS.find((s) => s.id === input.scenarioId) ?? BENCHMARK_SCENARIOS[0];
  const baseTime = 1_700_000_000_000;
  const trials: BenchmarkTrialResult[] = [];

  for (let i = 0; i < safeTrials; i += 1) {
    const trialSeed = (input.baseSeed + i * 7919) >>> 0;
    const trace = generateScenarioTrace(input.scenarioId, trialSeed, baseTime);
    const baseTasks = buildBenchmarkWorkload(input.workloadId, baseTime);

    const baselineRes = simulateSingleMode('baseline', baseTasks, trace, baseTime);
    const reactiveRes = simulateSingleMode('reactive', baseTasks, trace, baseTime);
    const synapseRes = simulateSingleMode('synapse', baseTasks, trace, baseTime);

    trials.push({
      trialIndex: i + 1,
      seed: trialSeed,
      outageOccurred: trace.outageStartTickSec !== null,
      outageStartTickSec: trace.outageStartTickSec,
      reconnectTickSec: trace.reconnectTickSec,
      modes: {
        baseline: baselineRes.metrics,
        reactive: reactiveRes.metrics,
        synapse: synapseRes.metrics,
      },
      events: [
        ...baselineRes.events,
        ...reactiveRes.events,
        ...synapseRes.events,
      ].sort((a, b) => a.tickSec - b.tickSec),
    });
  }

  return {
    runId: `BM-${input.scenarioId}-${input.baseSeed}-${safeTrials}`,
    executedAt: Date.now(),
    isSimulated: true,
    scenarioId: input.scenarioId,
    workloadId: input.workloadId,
    baseSeed: input.baseSeed,
    trialCount: safeTrials,
    durationSec: scenario.durationSec,
    trials,
    aggregates: {
      baseline: aggregateModeMetrics('baseline', trials),
      reactive: aggregateModeMetrics('reactive', trials),
      synapse: aggregateModeMetrics('synapse', trials),
    },
  };
}
