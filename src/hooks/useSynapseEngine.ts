import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  computeCalibrationMetrics,
  updateCalibrationCheckpoints,
} from '@/engine/calibrationTracker';
import {
  createAtomicCheckpoint,
  restoreFromCheckpoint,
} from '@/engine/checkpointEngine';
import { evaluateNetworkRisk } from '@/engine/networkPredictor';
import {
  NETWORK_PROFILES,
  advanceSimulatorTick,
  createInitialSimulatorState,
  generateSimulatedSample,
} from '@/engine/networkSimulator';
import { compileOutagePlan } from '@/engine/outageCompiler';
import {
  enqueuePendingOperation,
  executeRecoverySync,
} from '@/engine/recoveryEngine';
import {
  createInitialLogs,
  createInitialReports,
  createInitialTasks,
} from '@/engine/seedWorkspace';
import { calculateSurvivalScore } from '@/engine/taskPrioritizer';
import { wouldCreateCycle } from '@/engine/workDependencyGraph';
import {
  SYNAPSE_DB_VERSION,
  clearSynapseDatabase,
  estimateStorageUsage,
  getAttachmentBlob,
  loadWorkspaceState,
  persistWorkspaceState,
  saveAttachmentBlob,
} from '@/services/indexedDb';
import { clearPhase1Snapshot } from '@/services/localStorage';
import { measureLiveNetworkSample } from '@/services/networkService';
import { registerSynapseServiceWorker } from '@/services/serviceWorkerClient';
import {
  checkBackendHealth,
  dispatchSyncOperation,
  fetchBackendSyncStatus,
} from '@/services/syncService';
import type {
  AttachmentBlobRecord,
  BackendConnectionState,
  CheckpointRecord,
  DecisionLogEntry,
  FieldInspectionReport,
  InspectionAttachment,
  NetworkProfileId,
  NetworkSimulatorState,
  NetworkTelemetrySample,
  PendingOperationRecord,
  PredictionCheckpoint,
  RiskLevel,
  StorageDiagnostics,
  TaskPriority,
  WorkTask,
} from '@/types/synapse';

const MAX_HISTORY = 32;

function nextNumericId(items: Array<{ id: string }>, prefix: string, floor: number): string {
  const maxNum = items.reduce((max, item) => {
    const parsed = Number.parseInt(item.id.replace(/\D+/g, ''), 10);
    return Number.isFinite(parsed) ? Math.max(max, parsed) : max;
  }, floor);
  return `${prefix}-${maxNum + 1}`;
}

async function seedInitialDatabaseState(now = Date.now()) {
  const seedReports = createInitialReports(now);
  const seedTasks = createInitialTasks(now);

  for (const rep of seedReports) {
    for (const att of rep.attachments) {
      const samplePayload = new Blob(
        [
          `SYNAPSE FieldKit sample attachment (${att.name}, ${att.sizeKb} KB) captured at ${new Date(att.capturedAt).toISOString()}`,
        ],
        { type: att.mimeType },
      );
      await saveAttachmentBlob({
        id: att.id,
        reportId: rep.id,
        name: att.name,
        mimeType: att.mimeType,
        sizeBytes: samplePayload.size,
        sizeKb: att.sizeKb,
        blob: samplePayload,
        checksum: `seed-${att.id}-${samplePayload.size}`,
        capturedAt: att.capturedAt,
      });
      att.blobStored = true;
    }
  }

  await persistWorkspaceState({
    reports: seedReports,
    tasks: seedTasks,
    pendingOps: [],
  });

  const initialCp = await createAtomicCheckpoint({
    report: seedReports[0],
    allTasks: seedTasks,
    pendingOps: [],
    reason: 'Initial baseline checkpoint in IndexedDB',
  });

  const cps = initialCp.ok && initialCp.data ? [initialCp.data] : [];
  if (initialCp.ok && initialCp.data) {
    seedReports[0] = initialCp.data.reportSnapshot;
  }

  return { seedReports, seedTasks, cps, blobsCount: 3 };
}

export function useSynapseEngine() {
  const [simulator, setSimulator] = useState<NetworkSimulatorState>(() =>
    createInitialSimulatorState(),
  );
  const [telemetryHistory, setTelemetryHistory] = useState<NetworkTelemetrySample[]>([]);
  const [reports, setReports] = useState<FieldInspectionReport[]>(() =>
    createInitialReports(),
  );
  const [activeReportId, setActiveReportId] = useState<string>('RPT-401');
  const [rawTasks, setRawTasks] = useState<WorkTask[]>(() => createInitialTasks());
  const [checkpoints, setCheckpoints] = useState<CheckpointRecord[]>([]);
  const [pendingOps, setPendingOps] = useState<PendingOperationRecord[]>([]);
  const [storedBlobsCount, setStoredBlobsCount] = useState<number>(0);
  const [logs, setLogs] = useState<DecisionLogEntry[]>(() => createInitialLogs());
  const [calibrationCheckpoints, setCalibrationCheckpoints] = useState<
    PredictionCheckpoint[]
  >([]);
  const [lastCheckpointAt, setLastCheckpointAt] = useState<number | null>(null);
  const [hydrated, setHydrated] = useState<boolean>(false);
  const [storageDiagnostics, setStorageDiagnostics] = useState<StorageDiagnostics>({
    backend: typeof indexedDB !== 'undefined' ? 'indexeddb' : 'unavailable',
    dbVersion: SYNAPSE_DB_VERSION,
    quotaSupported: false,
    usageBytes: null,
    quotaBytes: null,
    protectedReportsCount: 0,
    checkpointCount: 0,
    storedBlobsCount: 0,
    pendingOpsCount: 0,
    lastError: null,
    serviceWorkerState: 'registering',
    recoverySummary: null,
  });
  const [backendConnection, setBackendConnection] = useState<BackendConnectionState>({
    status: 'checking',
    lastCheckedAt: null,
    lastSyncAt: null,
    schemaVersion: null,
    processedCount: 0,
    rejectedCount: 0,
    failedCount: 0,
    error: null,
  });

  const simulatorRef = useRef(simulator);
  simulatorRef.current = simulator;
  const prevRiskLevelRef = useRef<RiskLevel>('nominal');
  const reportsRef = useRef(reports);
  reportsRef.current = reports;
  const rawTasksRef = useRef(rawTasks);
  rawTasksRef.current = rawTasks;
  const pendingOpsRef = useRef(pendingOps);
  pendingOpsRef.current = pendingOps;

  const appendLog = useCallback(
    (entry: Omit<DecisionLogEntry, 'id' | 'timestamp'>) => {
      const next: DecisionLogEntry = {
        ...entry,
        id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        timestamp: Date.now(),
      };
      setLogs((prev) => [next, ...prev].slice(0, 80));
    },
    [],
  );

  const refreshStorageDiagnostics = useCallback(
    async (overrides?: Partial<StorageDiagnostics>) => {
      const est = await estimateStorageUsage();
      setStorageDiagnostics((prev) => ({
        ...prev,
        backend: typeof indexedDB !== 'undefined' ? 'indexeddb' : 'unavailable',
        dbVersion: SYNAPSE_DB_VERSION,
        quotaSupported: est.supported,
        usageBytes: est.usageBytes,
        quotaBytes: est.quotaBytes,
        protectedReportsCount: reportsRef.current.filter(
          (r) => r.status === 'saved_locally' || r.status === 'pending_sync',
        ).length,
        pendingOpsCount: pendingOpsRef.current.filter((o) => o.syncState !== 'synced')
          .length,
        ...overrides,
      }));
    },
    [],
  );

  // Hydrate from IndexedDB & register Service Worker on mount
  useEffect(() => {
    let active = true;

    void registerSynapseServiceWorker((swState) => {
      if (active) {
        setStorageDiagnostics((prev) => ({ ...prev, serviceWorkerState: swState }));
      }
    });

    const initStorage = async () => {
      const loaded = await loadWorkspaceState();
      if (!active) return;

      if (!loaded.ok || !loaded.data) {
        setStorageDiagnostics((prev) => ({
          ...prev,
          lastError: loaded.errorMessage ?? 'IndexedDB initialization warning.',
        }));
        setHydrated(true);
        void refreshStorageDiagnostics();
        return;
      }

      const {
        reports: idbReports,
        tasks: idbTasks,
        checkpoints: idbCps,
        pendingOps: idbOps,
        attachments: idbBlobs,
        corruptedCount,
      } = loaded.data;

      if (idbReports.length > 0 && idbTasks.length > 0) {
        setReports(idbReports);
        setActiveReportId(idbReports[0].id);
        setRawTasks(idbTasks);
        setCheckpoints(idbCps);
        setPendingOps(idbOps);
        setStoredBlobsCount(idbBlobs.length);
        setLastCheckpointAt(idbCps[0]?.createdAt ?? Date.now());

        const summary = `Recovered ${idbReports.length} report(s), ${idbTasks.length} task(s), ${idbCps.length} checkpoint(s), ${idbBlobs.length} blob(s), and ${idbOps.filter((o) => o.syncState !== 'synced').length} pending op(s) from IndexedDB${corruptedCount > 0 ? ` (${corruptedCount} corrupt record(s) skipped)` : ''}.`;

        appendLog({
          source: 'engine',
          category: 'recovery',
          title: 'IndexedDB State Restored',
          explanation: summary,
          severity: corruptedCount > 0 ? 'warn' : 'success',
        });

        setHydrated(true);
        void refreshStorageDiagnostics({
          checkpointCount: idbCps.length,
          storedBlobsCount: idbBlobs.length,
          recoverySummary: summary,
          lastError:
            corruptedCount > 0
              ? `Ignored ${corruptedCount} corrupted record(s) safely.`
              : null,
        });
      } else {
        const { seedReports, seedTasks, cps, blobsCount } =
          await seedInitialDatabaseState(Date.now());

        if (!active) return;
        setReports(seedReports);
        setRawTasks(seedTasks);
        setCheckpoints(cps);
        setStoredBlobsCount(blobsCount);
        setLastCheckpointAt(Date.now());
        setHydrated(true);
        void refreshStorageDiagnostics({
          checkpointCount: cps.length,
          storedBlobsCount: blobsCount,
          recoverySummary: 'Initialized IndexedDB workspace and initial checkpoint.',
        });
      }
    };

    void initStorage();
    return () => {
      active = false;
    };
  }, [appendLog, refreshStorageDiagnostics]);

  // Persist reports, tasks, and pending ops to IndexedDB after initial hydration
  useEffect(() => {
    if (!hydrated) return;
    let active = true;
    void persistWorkspaceState({
      reports,
      tasks: rawTasks,
      pendingOps,
    }).then((res) => {
      if (!active) return;
      if (!res.ok) {
        setStorageDiagnostics((prev) => ({
          ...prev,
          lastError: res.errorMessage ?? 'Failed to persist workspace to IndexedDB.',
        }));
        appendLog({
          source: 'engine',
          category: 'protection',
          title: 'IndexedDB Storage Error',
          explanation: res.errorMessage ?? 'Unable to commit changes to IndexedDB.',
          severity: 'critical',
        });
      } else {
        void refreshStorageDiagnostics({
          checkpointCount: checkpoints.length,
          storedBlobsCount,
          lastError: null,
        });
      }
    });
    return () => {
      active = false;
    };
  }, [
    hydrated,
    reports,
    rawTasks,
    pendingOps,
    checkpoints.length,
    storedBlobsCount,
    appendLog,
    refreshStorageDiagnostics,
  ]);

  const sendOperationToBackend = useCallback(async (op: PendingOperationRecord) => {
    const task = rawTasksRef.current.find((t) => t.id === op.taskId);
    const report = op.reportId
      ? reportsRef.current.find((r) => r.id === op.reportId)
      : undefined;
    return dispatchSyncOperation(op, task, report);
  }, []);

  const refreshBackendStatus = useCallback(async () => {
    const health = await checkBackendHealth();
    const now = Date.now();
    if (!health.connected) {
      setBackendConnection((prev) => ({
        ...prev,
        status: 'unreachable',
        lastCheckedAt: now,
        schemaVersion: health.schemaVersion,
        error: health.error,
      }));
      return false;
    }
    const status = await fetchBackendSyncStatus();
    setBackendConnection({
      status: 'connected',
      lastCheckedAt: now,
      lastSyncAt: status?.lastSyncAt ?? null,
      schemaVersion: health.schemaVersion,
      processedCount: status?.processedCount ?? 0,
      rejectedCount: status?.rejectedCount ?? 0,
      failedCount: status?.failedCount ?? 0,
      error: null,
    });
    return true;
  }, []);

  useEffect(() => {
    void refreshBackendStatus();
    const timer = window.setInterval(() => {
      if (typeof navigator === 'undefined' || navigator.onLine) {
        void refreshBackendStatus();
      }
    }, 8000);
    return () => window.clearInterval(timer);
  }, [refreshBackendStatus]);

  const markTasksAndReconcileReports = useCallback((syncedTaskIds: Set<string>) => {
    if (syncedTaskIds.size === 0) return;
    const now = Date.now();
    const updatedTasks = rawTasksRef.current.map((t) =>
      syncedTaskIds.has(t.id)
        ? {
            ...t,
            status: 'synced' as const,
            syncState: 'synced' as const,
            progressPct: 100,
            checkpointed: true,
            updatedAt: now,
          }
        : t,
    );
    setRawTasks(updatedTasks);
    setReports((prevReports) =>
      prevReports.map((rep) => {
        if (rep.status !== 'pending_sync' && rep.status !== 'syncing') return rep;
        const linked = updatedTasks.filter((t) => t.reportId === rep.id);
        if (linked.length > 0 && linked.every((t) => t.status === 'synced')) {
          return { ...rep, status: 'synced', updatedAt: now, syncedAt: now };
        }
        return rep;
      }),
    );
  }, []);

  const runSafeAutoRecovery = useCallback(
    async (onlineNow: boolean, sourceTag: 'live' | 'simulated') => {
      const unresolved = pendingOpsRef.current.filter((o) => o.syncState !== 'synced');
      if (!onlineNow || unresolved.length === 0) return;

      const result = await executeRecoverySync(
        pendingOpsRef.current,
        rawTasksRef.current,
        onlineNow,
        sendOperationToBackend,
        undefined,
        { retryTransient: true },
      );
      setPendingOps(result.updatedOps);
      void refreshBackendStatus();

      if (result.syncedCount > 0) {
        const syncedTaskIds = new Set(
          result.updatedOps
            .filter((o) => o.syncState === 'synced')
            .map((o) => o.taskId),
        );
        markTasksAndReconcileReports(syncedTaskIds);
      }

      appendLog({
        source: sourceTag,
        category: 'recovery',
        title:
          result.syncedCount > 0
            ? `Verified Recovery: ${result.syncedCount} Operation(s) Synced`
            : 'Reconnect Detected — Pending Operations Preserved',
        explanation:
          result.syncedCount > 0
            ? `Server acknowledged ${result.syncedCount} operation(s). Skipped ${result.skippedUnsafeCount} non-idempotent op(s); ${result.blockedCount} blocked by deps.`
            : `Attempted recovery for eligible idempotent ops: ${result.failedCount} failed/unreachable (no fake synced state applied); ${result.skippedUnsafeCount} non-idempotent op(s) held for manual review.`,
        severity: result.syncedCount > 0 ? 'success' : 'warn',
      });
    },
    [appendLog, sendOperationToBackend, refreshBackendStatus, markTasksAndReconcileReports],
  );

  // Live browser online/offline listeners
  useEffect(() => {
    const handleOnline = () => {
      if (!simulatorRef.current.enabled) {
        appendLog({
          source: 'live',
          category: 'telemetry',
          title: 'Browser Online Event Detected',
          explanation:
            'Navigator reported network restoration in live mode. Checking pending IndexedDB recovery queue.',
          severity: 'success',
        });
        void measureLiveNetworkSample().then((sample) => {
          setTelemetryHistory((prev) => [...prev, sample].slice(-MAX_HISTORY));
          if (sample.online) {
            void runSafeAutoRecovery(true, 'live');
          }
        });
      }
    };

    const handleOffline = () => {
      if (!simulatorRef.current.enabled) {
        appendLog({
          source: 'live',
          category: 'telemetry',
          title: 'Browser Offline Event Detected',
          explanation:
            'Navigator lost connectivity; active FieldKit edits and blobs remain persisted in IndexedDB.',
          severity: 'critical',
        });
        void measureLiveNetworkSample().then((sample) => {
          setTelemetryHistory((prev) => [...prev, sample].slice(-MAX_HISTORY));
        });
      }
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [appendLog, runSafeAutoRecovery]);

  // Initial telemetry sample + 1-second telemetry/simulator heartbeat
  useEffect(() => {
    let active = true;

    const sampleOnce = async () => {
      const sim = simulatorRef.current;
      if (!sim.enabled) {
        const sample = await measureLiveNetworkSample();
        if (active) {
          setTelemetryHistory((prev) => [...prev, sample].slice(-MAX_HISTORY));
        }
        return;
      }

      const { nextState, transitionEvent } = advanceSimulatorTick(sim, 1);
      if (nextState !== sim) {
        setSimulator(nextState);
      }

      if (transitionEvent === 'entered-warning') {
        appendLog({
          source: 'simulated',
          category: 'simulator',
          title: 'Degradation Warning Window Opened',
          explanation: `Simulated telemetry shows rising latency and reduced bandwidth (${nextState.scheduledOutage.remainingSec}s until outage).`,
          severity: 'warn',
        });
      } else if (transitionEvent === 'entered-degrading') {
        appendLog({
          source: 'simulated',
          category: 'protection',
          title: 'Outage Ramp Escalating — Protecting Heavy Payloads',
          explanation:
            'Simulated packet loss increasing; prioritising small critical operations and checkpointing large media tasks.',
          severity: 'warn',
        });
      } else if (transitionEvent === 'entered-critical') {
        appendLog({
          source: 'simulated',
          category: 'protection',
          title: 'Critical Outage Imminent (<5s)',
          explanation:
            'Remaining usable network window is critical. Committing atomic IndexedDB checkpoints for active FieldKit reports.',
          severity: 'critical',
        });
        const now = Date.now();
        setRawTasks((prev) =>
          prev.map((t) =>
            t.status === 'synced'
              ? t
              : {
                  ...t,
                  checkpointed: true,
                  syncState: t.syncState ?? 'saved_locally',
                  updatedAt: now,
                },
          ),
        );
        setLastCheckpointAt(now);
      } else if (transitionEvent === 'entered-disconnected') {
        appendLog({
          source: 'simulated',
          category: 'simulator',
          title: 'Simulated Disconnection Reached (t = 0s)',
          explanation:
            'Upstream link dropped. SYNAPSE switched FieldKit to offline survival mode; all checkpoints and blobs preserved in IndexedDB.',
          severity: 'critical',
        });
      } else if (transitionEvent === 'entered-recovering') {
        appendLog({
          source: 'simulated',
          category: 'recovery',
          title: 'Simulated Reconnection Handshake Started',
          explanation:
            'Connectivity returning; verifying IndexedDB checkpoints before evaluating pending recovery queue.',
          severity: 'info',
        });
      } else if (transitionEvent === 'recovered-normal') {
        appendLog({
          source: 'simulated',
          category: 'recovery',
          title: 'Simulated Network Restored to Normal',
          explanation:
            'Upstream bandwidth stabilised. Evaluating safe idempotent operations in pending queue.',
          severity: 'success',
        });
        void runSafeAutoRecovery(true, 'simulated');
      }

      const sample = generateSimulatedSample(nextState, Date.now());
      if (active) {
        setTelemetryHistory((prev) => [...prev, sample].slice(-MAX_HISTORY));
      }
    };

    void sampleOnce();
    const timer = window.setInterval(() => {
      void sampleOnce();
    }, 1000);

    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [appendLog, runSafeAutoRecovery]);

  const latestTelemetry = telemetryHistory[telemetryHistory.length - 1];

  const prediction = useMemo(
    () => evaluateNetworkRisk(telemetryHistory, simulator),
    [telemetryHistory, simulator],
  );

  const latestSampleId = latestTelemetry?.id;
  useEffect(() => {
    if (!latestTelemetry) return;
    setCalibrationCheckpoints((prev) =>
      updateCalibrationCheckpoints(prev, latestTelemetry, prediction),
    );
  }, [latestSampleId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const prevRisk = prevRiskLevelRef.current;
    if (prevRisk !== prediction.riskLevel && latestTelemetry) {
      prevRiskLevelRef.current = prediction.riskLevel;
      if (prediction.riskLevel === 'elevated' || prediction.riskLevel === 'critical') {
        appendLog({
          source: latestTelemetry.source,
          category: 'telemetry',
          title: `EWMA Forecaster Alert: ${prediction.riskLevel.toUpperCase()} Risk`,
          explanation: `${prediction.explanation}${prediction.warningLeadTimeSec !== null ? ` Est. lead time: ${prediction.warningLeadTimeSec}s.` : ''}`,
          severity: prediction.riskLevel === 'critical' ? 'critical' : 'warn',
        });
      } else if (
        prediction.riskLevel === 'nominal' &&
        (prevRisk === 'elevated' || prevRisk === 'critical' || prevRisk === 'offline')
      ) {
        appendLog({
          source: latestTelemetry.source,
          category: 'telemetry',
          title: 'EWMA Forecaster Returned to Nominal',
          explanation: prediction.explanation,
          severity: 'success',
        });
      }
    }
  }, [prediction, latestTelemetry, appendLog]);

  const calibrationMetrics = useMemo(
    () => computeCalibrationMetrics(calibrationCheckpoints),
    [calibrationCheckpoints],
  );

  const { plan: compilerPlan, evaluatedTasks: tasks } = useMemo(
    () => compileOutagePlan(rawTasks, latestTelemetry, prediction),
    [rawTasks, latestTelemetry, prediction],
  );

  const survivalScore = useMemo(() => calculateSurvivalScore(tasks), [tasks]);

  // --- Simulator controls ---
  const toggleSimulatorMode = useCallback(
    (enabled: boolean) => {
      setSimulator((prev) => ({
        ...prev,
        enabled,
        scheduledOutage: enabled
          ? prev.scheduledOutage
          : { ...prev.scheduledOutage, active: false, stage: 'idle' },
      }));
      appendLog({
        source: enabled ? 'simulated' : 'live',
        category: 'simulator',
        title: enabled
          ? 'Interactive Outage Simulator Enabled'
          : 'Returned to Live Browser Telemetry',
        explanation: enabled
          ? 'Telemetry feed switched to SIMULATED mode. Live measurements paused.'
          : 'Telemetry feed switched to LIVE browser probe mode (navigator.onLine + RTT).',
        severity: 'info',
      });
    },
    [appendLog],
  );

  const applySimulatorProfile = useCallback(
    (profile: NetworkProfileId) => {
      const cfg = NETWORK_PROFILES[profile];
      const nextState: NetworkSimulatorState = {
        enabled: true,
        profile,
        scheduledOutage: {
          ...simulatorRef.current.scheduledOutage,
          active: false,
          stage: 'idle',
          remainingSec: simulatorRef.current.scheduledOutage.totalDurationSec,
          offlineElapsedSec: 0,
        },
      };
      setSimulator(nextState);
      const sample = generateSimulatedSample(nextState, Date.now());
      setTelemetryHistory((prev) => [...prev, sample].slice(-MAX_HISTORY));

      if (!cfg.online || profile === 'packet-loss') {
        const now = Date.now();
        setRawTasks((prev) =>
          prev.map((t) =>
            t.status === 'synced'
              ? t
              : {
                  ...t,
                  checkpointed: true,
                  syncState: t.syncState ?? 'saved_locally',
                  updatedAt: now,
                },
          ),
        );
        setLastCheckpointAt(now);
      }

      appendLog({
        source: 'simulated',
        category: 'simulator',
        title: `Simulated Condition: ${cfg.label}`,
        explanation: `${cfg.description} Task queue and survival decisions updated immediately.`,
        severity: !cfg.online ? 'critical' : profile === 'normal' ? 'success' : 'warn',
      });

      if (profile === 'normal' || profile === 'reconnecting') {
        void runSafeAutoRecovery(true, 'simulated');
      }
    },
    [appendLog, runSafeAutoRecovery],
  );

  const triggerOutageCountdown = useCallback(
    (durationSec = 15, autoReconnectAfterSec: number | null = 10) => {
      const nextState: NetworkSimulatorState = {
        enabled: true,
        profile: 'low-bandwidth',
        scheduledOutage: {
          active: true,
          totalDurationSec: durationSec,
          remainingSec: durationSec,
          stage: 'warning',
          autoReconnectAfterSec,
          offlineElapsedSec: 0,
        },
      };
      setSimulator(nextState);
      const sample = generateSimulatedSample(nextState, Date.now());
      setTelemetryHistory((prev) => [...prev, sample].slice(-MAX_HISTORY));

      appendLog({
        source: 'simulated',
        category: 'simulator',
        title: `Scheduled Outage Simulation Started (${durationSec}s)`,
        explanation: `Controlled degradation ramp active. Outage predicted in ${durationSec}s${autoReconnectAfterSec ? ` with auto-reconnect after ${autoReconnectAfterSec}s offline` : ''}.`,
        severity: 'warn',
      });
    },
    [appendLog],
  );

  const cancelOutageCountdown = useCallback(() => {
    const nextState: NetworkSimulatorState = {
      enabled: true,
      profile: 'normal',
      scheduledOutage: {
        ...simulatorRef.current.scheduledOutage,
        active: false,
        stage: 'idle',
        remainingSec: simulatorRef.current.scheduledOutage.totalDurationSec,
        offlineElapsedSec: 0,
      },
    };
    setSimulator(nextState);
    appendLog({
      source: 'simulated',
      category: 'simulator',
      title: 'Scheduled Outage Cancelled — Link Normalised',
      explanation: 'Simulated outage sequence aborted; network restored to normal profile.',
      severity: 'info',
    });
  }, [appendLog]);

  const setAutoReconnectDelay = useCallback((sec: number | null) => {
    setSimulator((prev) => ({
      ...prev,
      scheduledOutage: {
        ...prev.scheduledOutage,
        autoReconnectAfterSec: sec,
      },
    }));
  }, []);

  // --- Atomic Checkpoint, Rollback & Recovery actions ---
  const checkpointAllWork = useCallback(async () => {
    const newRecords: CheckpointRecord[] = [];
    for (const report of reportsRef.current) {
      if (report.status === 'synced') continue;
      const res = await createAtomicCheckpoint({
        report,
        allTasks: rawTasksRef.current,
        pendingOps: pendingOpsRef.current,
        reason: 'Manual atomic workspace checkpoint',
      });
      if (res.ok && res.data) {
        newRecords.push(res.data);
      } else if (!res.ok) {
        setStorageDiagnostics((prev) => ({
          ...prev,
          lastError: res.errorMessage ?? 'Atomic checkpoint failed.',
        }));
      }
    }

    if (newRecords.length > 0) {
      const byReport = new Map(newRecords.map((c) => [c.reportId, c]));
      setCheckpoints((prev) => [...newRecords, ...prev].slice(0, 40));
      setReports((prev) =>
        prev.map((r) => byReport.get(r.id)?.reportSnapshot ?? r),
      );
      const now = Date.now();
      setRawTasks((prev) =>
        prev.map((t) =>
          t.status === 'synced'
            ? t
            : {
                ...t,
                checkpointed: true,
                syncState: t.syncState ?? 'saved_locally',
                updatedAt: now,
              },
        ),
      );
      setLastCheckpointAt(now);
      appendLog({
        source: 'engine',
        category: 'protection',
        title: `Committed ${newRecords.length} Atomic IndexedDB Checkpoint(s)`,
        explanation:
          'All unfinished FieldKit reports, notes, checklists, attachment manifests, and task states committed transactionally.',
        severity: 'success',
      });
    }
  }, [appendLog]);

  const restoreCheckpoint = useCallback(
    async (checkpointId: string) => {
      const res = await restoreFromCheckpoint(checkpointId);
      if (!res.ok || !res.data) {
        appendLog({
          source: 'engine',
          category: 'recovery',
          title: 'Checkpoint Restoration Failed',
          explanation: res.errorMessage ?? `Could not restore checkpoint ${checkpointId}.`,
          severity: 'critical',
        });
        return;
      }

      const { restoredReport, restoredTasks } = res.data;
      const restoredTaskMap = new Map(restoredTasks.map((t) => [t.id, t]));
      setReports((prev) =>
        prev.map((r) => (r.id === restoredReport.id ? restoredReport : r)),
      );
      setRawTasks((prev) => prev.map((t) => restoredTaskMap.get(t.id) ?? t));
      appendLog({
        source: 'engine',
        category: 'recovery',
        title: `Rolled Back ${restoredReport.id} to Checkpoint`,
        explanation: `Restored "${restoredReport.title}" and ${restoredTasks.length} linked task(s) from verified checkpoint ${checkpointId}.`,
        severity: 'success',
      });
    },
    [appendLog],
  );

  const syncSingleTask = useCallback(
    async (taskId: string) => {
      const target = tasks.find((t) => t.id === taskId);
      if (!target) return;

      const queued = await enqueuePendingOperation({
        task: target,
        kind: target.fieldSection === 'attachment' ? 'attachment_upload' : 'task_sync',
        payloadSummary: target.name,
      });

      if (queued.ok && queued.data) {
        const op = queued.data.operation;
        setPendingOps((prev) => {
          const exists = prev.some((p) => p.operationId === op.operationId);
          return exists ? prev : [op, ...prev];
        });
      }

      if (!latestTelemetry?.online) {
        setRawTasks((prev) =>
          prev.map((t) =>
            t.id === taskId
              ? {
                  ...t,
                  checkpointed: true,
                  syncState: 'pending_sync',
                  updatedAt: Date.now(),
                }
              : t,
          ),
        );
        setLastCheckpointAt(Date.now());
        appendLog({
          source: 'engine',
          category: 'protection',
          title: `Queued Offline in IndexedDB: ${target.id}`,
          explanation: `Cannot transmit "${target.name}" while disconnected. Preserved with idempotency key ${target.idempotencyKey} as Pending Sync.`,
          severity: 'warn',
        });
        return;
      }

      const syncedIds = new Set(tasks.filter((t) => t.status === 'synced').map((t) => t.id));
      const unmet = target.dependencies.filter((d) => !syncedIds.has(d));
      if (unmet.length > 0) {
        appendLog({
          source: 'engine',
          category: 'prioritisation',
          title: `Dependency Gate Held ${target.id}`,
          explanation: `Cannot dispatch "${target.name}" until upstream task(s) ${unmet.join(', ')} receive server acknowledgement.`,
          severity: 'warn',
        });
        return;
      }

      // Transition to syncing, then attempt genuine server acknowledgement
      setRawTasks((prev) =>
        prev.map((t) =>
          t.id === taskId ? { ...t, syncState: 'syncing', updatedAt: Date.now() } : t,
        ),
      );

      const latestOps =
        queued.ok && queued.data
          ? [
              queued.data.operation,
              ...pendingOpsRef.current.filter(
                (p) => p.operationId !== queued.data!.operation.operationId,
              ),
            ]
          : pendingOpsRef.current;

      const result = await executeRecoverySync(
        latestOps,
        rawTasksRef.current,
        true,
        sendOperationToBackend,
        undefined,
        { retryTransient: true },
      );
      setPendingOps(result.updatedOps);
      void refreshBackendStatus();

      const opRecord = result.updatedOps.find((o) => o.taskId === taskId);
      if (opRecord?.syncState === 'synced') {
        markTasksAndReconcileReports(new Set([taskId]));
        appendLog({
          source: latestTelemetry.source,
          category: 'recovery',
          title: `Verified Sync ${target.id}`,
          explanation: `"${target.name}" acknowledged by server (${opRecord.serverAckId}).`,
          severity: 'success',
        });
      } else {
        setRawTasks((prev) =>
          prev.map((t) =>
            t.id === taskId
              ? {
                  ...t,
                  syncState: opRecord?.syncState ?? 'pending_sync',
                  checkpointed: true,
                  updatedAt: Date.now(),
                }
              : t,
          ),
        );
        appendLog({
          source: 'engine',
          category: 'protection',
          title: `Pending Server Ack: ${target.id}`,
          explanation:
            opRecord?.lastError ??
            `No server acknowledgement received (Phase 5 backend pending). "${target.name}" remains preserved locally as Pending Sync.`,
          severity: 'warn',
        });
      }
    },
    [tasks, latestTelemetry, appendLog],
  );

  const dispatchEligibleTasks = useCallback(async () => {
    if (!latestTelemetry?.online) {
      await checkpointAllWork();
      return;
    }

    const eligible = tasks.filter(
      (t) => t.status !== 'synced' && t.compilerBucket === 'COMPLETE_NOW',
    );

    if (eligible.length === 0) {
      await runSafeAutoRecovery(true, latestTelemetry.source);
      return;
    }

    let nextOps = [...pendingOpsRef.current];
    for (const task of eligible) {
      const q = await enqueuePendingOperation({
        task,
        kind: task.fieldSection === 'attachment' ? 'attachment_upload' : 'task_sync',
        payloadSummary: task.name,
      });
      if (q.ok && q.data && !nextOps.some((o) => o.operationId === q.data!.operation.operationId)) {
        nextOps = [q.data.operation, ...nextOps];
      }
    }

    const result = await executeRecoverySync(
      nextOps,
      rawTasksRef.current,
      true,
      sendOperationToBackend,
      undefined,
      { retryTransient: true },
    );
    setPendingOps(result.updatedOps);
    void refreshBackendStatus();

    if (result.syncedCount > 0) {
      const syncedTaskIds = new Set(
        result.updatedOps.filter((o) => o.syncState === 'synced').map((o) => o.taskId),
      );
      markTasksAndReconcileReports(syncedTaskIds);
      appendLog({
        source: latestTelemetry.source,
        category: 'recovery',
        title: `Verified Server Sync for ${result.syncedCount} Task(s)`,
        explanation: `Server acknowledged ${result.syncedCount} operation(s).`,
        severity: 'success',
      });
    } else {
      const queuedIds = new Set(eligible.map((e) => e.id));
      setRawTasks((prev) =>
        prev.map((t) =>
          queuedIds.has(t.id)
            ? { ...t, syncState: 'pending_sync', checkpointed: true, updatedAt: Date.now() }
            : t,
        ),
      );
      appendLog({
        source: 'engine',
        category: 'protection',
        title: `Queued ${eligible.length} Operation(s) Locally (No Server Ack)`,
        explanation:
          'No server acknowledgement endpoint is active yet (Phase 5). Operations are persisted in IndexedDB pending_ops without marking false synced states.',
        severity: 'warn',
      });
    }
  }, [tasks, latestTelemetry, checkpointAllWork, runSafeAutoRecovery, appendLog]);

  // --- FieldKit report actions ---
  const createReport = useCallback(
    (input: {
      title: string;
      siteCode: string;
      inspectorName: string;
      assetType: FieldInspectionReport['assetType'];
      severity: FieldInspectionReport['severity'];
      notes: string;
    }) => {
      const now = Date.now();
      const reportId = nextNumericId(reportsRef.current, 'RPT', 402);
      const newReport: FieldInspectionReport = {
        id: reportId,
        title: input.title.trim() || `Field Inspection ${reportId}`,
        siteCode: input.siteCode.trim() || 'SITE-01',
        inspectorName: input.inspectorName.trim() || 'Field Engineer',
        assetType: input.assetType,
        severity: input.severity,
        notes: input.notes.trim(),
        checklist: [
          {
            id: `chk-${now}-1`,
            label: 'Visual structural integrity check',
            checked: false,
            required: true,
          },
          {
            id: `chk-${now}-2`,
            label: 'Safety lockout & telemetry reading logged',
            checked: false,
            required: true,
          },
          {
            id: `chk-${now}-3`,
            label: 'Site photo evidence attached',
            checked: false,
            required: false,
          },
        ],
        attachments: [],
        status: 'saved_locally',
        updatedAt: now,
      };

      const taskId = nextNumericId(rawTasksRef.current, 'TSK', 105);
      const priority =
        input.severity === 'urgent'
          ? 'critical'
          : input.severity === 'elevated'
            ? 'high'
            : 'medium';
      const lossImpactScore =
        input.severity === 'urgent' ? 88 : input.severity === 'elevated' ? 68 : 42;

      const newTask: WorkTask = {
        id: taskId,
        name: `Submit Report ${reportId}: ${newReport.title}`,
        priority,
        dataSizeKb: Math.max(24, Math.round(newReport.notes.length / 8) + 28),
        deadlineAt: now + (input.severity === 'urgent' ? 120_000 : 360_000),
        dependencies: [],
        estimatedExecutionMs: 480,
        lossImpactScore,
        offlineCapable: true,
        reversible: true,
        idempotent: true,
        idempotencyKey: `idem-${reportId.toLowerCase()}-${now}`,
        status: 'queued',
        recommendedAction: 'COMPLETE_NOW',
        priorityScore: lossImpactScore,
        priorityExplanation: 'Newly created FieldKit inspection report.',
        reportId,
        fieldSection: 'submission',
        recreationMinutes: 10,
        progressPct: 0,
        checkpointed: true,
        syncState: 'saved_locally',
        createdAt: now,
        updatedAt: now,
      };

      setReports((prev) => [newReport, ...prev]);
      setActiveReportId(reportId);
      setRawTasks((prev) => [newTask, ...prev]);
      appendLog({
        source: 'engine',
        category: 'prioritisation',
        title: `Created FieldKit Report ${reportId} (Saved Locally)`,
        explanation: `Added ${taskId} (${priority}, loss impact ${lossImpactScore}/100) and persisted to IndexedDB.`,
        severity: 'info',
      });
    },
    [reports.length, rawTasks.length, appendLog],
  );

  const updateReport = useCallback(
    (reportId: string, patch: Partial<FieldInspectionReport>) => {
      const now = Date.now();
      setReports((prev) =>
        prev.map((r) =>
          r.id === reportId
            ? { ...r, ...patch, status: 'saved_locally', updatedAt: now }
            : r,
        ),
      );
      setRawTasks((prev) =>
        prev.map((t) => {
          if (t.reportId !== reportId || t.status === 'synced') return t;
          const nextNotes = patch.notes;
          const nextSize =
            typeof nextNotes === 'string' &&
            (t.fieldSection === 'notes' ||
              t.fieldSection === 'submission' ||
              !t.fieldSection)
              ? Math.max(24, Math.round(nextNotes.length / 6) + 28)
              : t.dataSizeKb;
          const nextPriority =
            patch.severity === 'urgent'
              ? 'critical'
              : patch.severity === 'elevated'
                ? 'high'
                : patch.severity === 'routine'
                  ? 'medium'
                  : t.priority;
          return {
            ...t,
            dataSizeKb: nextSize,
            priority: nextPriority,
            recreationMinutes: Math.max(4, Math.round(nextSize / 12)),
            checkpointed: false,
            syncState: 'saved_locally',
            updatedAt: now,
          };
        }),
      );
    },
    [],
  );

  const toggleChecklistItem = useCallback((reportId: string, itemId: string) => {
    const now = Date.now();
    let nextProgressPct = 0;
    setReports((prev) =>
      prev.map((r) => {
        if (r.id !== reportId) return r;
        const nextChecklist = r.checklist.map((item) =>
          item.id === itemId ? { ...item, checked: !item.checked } : item,
        );
        const done = nextChecklist.filter((i) => i.checked).length;
        nextProgressPct = Math.round((done / Math.max(1, nextChecklist.length)) * 100);
        return {
          ...r,
          status: 'saved_locally',
          updatedAt: now,
          checklist: nextChecklist,
        };
      }),
    );
    setRawTasks((prev) =>
      prev.map((t) =>
        t.reportId === reportId &&
        t.status !== 'synced' &&
        (t.fieldSection === 'checklist' ||
          t.fieldSection === 'submission' ||
          !t.fieldSection)
          ? {
              ...t,
              progressPct: nextProgressPct,
              checkpointed: false,
              syncState: 'saved_locally',
              recreationMinutes: Math.max(6, Math.round((t.recreationMinutes ?? 10) + 1)),
              updatedAt: now,
            }
          : t,
      ),
    );
  }, []);

  const addAttachment = useCallback(
    async (
      reportId: string,
      attachment: Omit<InspectionAttachment, 'id' | 'capturedAt'> & { file?: File },
    ) => {
      const now = Date.now();
      const attId = `att-${now}-${Math.random().toString(36).slice(2, 6)}`;
      const mediaTaskId = nextNumericId(rawTasksRef.current, 'TSK', 105);

      const blob: Blob =
        attachment.file ??
        new Blob(
          [
            `SYNAPSE sample attachment ${attachment.name} (${attachment.sizeKb} KB) for ${reportId} at ${new Date(now).toISOString()}`,
          ],
          { type: attachment.mimeType },
        );

      const blobRec: AttachmentBlobRecord = {
        id: attId,
        reportId,
        taskId: mediaTaskId,
        name: attachment.name,
        mimeType: attachment.mimeType,
        sizeBytes: blob.size,
        sizeKb: attachment.sizeKb,
        blob,
        checksum: `blob-${attId}-${blob.size}`,
        capturedAt: now,
      };

      const savedBlob = await saveAttachmentBlob(blobRec);
      if (!savedBlob.ok) {
        setStorageDiagnostics((prev) => ({
          ...prev,
          lastError: savedBlob.errorMessage ?? 'Attachment blob storage failed.',
        }));
        appendLog({
          source: 'engine',
          category: 'protection',
          title: `Failed to Store Attachment ${attachment.name}`,
          explanation:
            savedBlob.errorMessage ??
            'Storage quota exceeded or IndexedDB write rejected.',
          severity: 'critical',
        });
        return;
      }

      setStoredBlobsCount((c) => c + 1);

      const fullAtt: InspectionAttachment = {
        id: attId,
        name: attachment.name,
        sizeKb: attachment.sizeKb,
        sizeBytes: blob.size,
        mimeType: attachment.mimeType,
        capturedAt: now,
        blobStored: true,
        taskId: mediaTaskId,
      };

      setReports((prev) =>
        prev.map((r) =>
          r.id === reportId
            ? {
                ...r,
                status: 'saved_locally',
                attachments: [...r.attachments, fullAtt],
                updatedAt: now,
              }
            : r,
        ),
      );

      const parentTask = rawTasksRef.current.find(
        (t) =>
          t.reportId === reportId &&
          t.status !== 'synced' &&
          (t.fieldSection === 'checklist' ||
            t.fieldSection === 'notes' ||
            !t.fieldSection),
      );

      const newMediaTask: WorkTask = {
        id: mediaTaskId,
        name: `Upload Attachment (${attachment.name}) for ${reportId}`,
        priority: attachment.sizeKb > 500 ? 'high' : 'medium',
        dataSizeKb: attachment.sizeKb,
        deadlineAt: now + 300_000,
        dependencies: parentTask ? [parentTask.id] : [],
        estimatedExecutionMs: Math.max(450, Math.round(attachment.sizeKb * 2.1)),
        lossImpactScore: 72,
        offlineCapable: true,
        reversible: true,
        idempotent: true,
        idempotencyKey: `idem-${attId}`,
        status: 'queued',
        recommendedAction: 'CHECKPOINT_PROTECT',
        priorityScore: 70,
        priorityExplanation: 'Newly attached field evidence.',
        reportId,
        fieldSection: 'attachment',
        recreationMinutes: Math.max(8, Math.round(attachment.sizeKb / 40)),
        progressPct: 0,
        checkpointed: true,
        syncState: 'saved_locally',
        createdAt: now,
        updatedAt: now,
      };
      setRawTasks((prev) => [newMediaTask, ...prev]);
      appendLog({
        source: 'engine',
        category: 'protection',
        title: `Blob Stored in IndexedDB: ${attachment.name} (${attachment.sizeKb} KB)`,
        explanation: `Persisted binary blob (${blob.size} bytes) and queued ${mediaTaskId}${parentTask ? ` (depends on ${parentTask.id})` : ''}.`,
        severity: 'success',
      });
    },
    [appendLog],
  );

  const inspectStoredAttachment = useCallback(
    async (attachmentId: string) => {
      const res = await getAttachmentBlob(attachmentId);
      if (!res.ok || !res.data) {
        appendLog({
          source: 'engine',
          category: 'recovery',
          title: `Attachment Blob Missing (${attachmentId})`,
          explanation:
            res.errorMessage ?? 'Could not locate binary blob in IndexedDB store.',
          severity: 'warn',
        });
        return null;
      }
      appendLog({
        source: 'engine',
        category: 'recovery',
        title: `Verified IndexedDB Blob: ${res.data.name}`,
        explanation: `Read ${res.data.blob.size} bytes (${res.data.mimeType}) intact from IndexedDB.`,
        severity: 'success',
      });
      return res.data;
    },
    [appendLog],
  );

  const saveReportCheckpoint = useCallback(
    async (reportId: string) => {
      const targetReport = reportsRef.current.find((r) => r.id === reportId);
      if (!targetReport) return;

      const res = await createAtomicCheckpoint({
        report: targetReport,
        allTasks: rawTasksRef.current,
        pendingOps: pendingOpsRef.current,
        reason: `Manual checkpoint for ${reportId}`,
      });

      if (!res.ok || !res.data) {
        setStorageDiagnostics((prev) => ({
          ...prev,
          lastError: res.errorMessage ?? `Atomic checkpoint failed for ${reportId}.`,
        }));
        appendLog({
          source: 'engine',
          category: 'protection',
          title: `Checkpoint Failed for ${reportId}`,
          explanation: res.errorMessage ?? 'Transaction aborted safely without partial writes.',
          severity: 'critical',
        });
        return;
      }

      const cp = res.data;
      setCheckpoints((prev) => [cp, ...prev].slice(0, 40));
      setReports((prev) =>
        prev.map((r) => (r.id === reportId ? cp.reportSnapshot : r)),
      );
      const now = Date.now();
      setRawTasks((prev) =>
        prev.map((t) =>
          t.reportId === reportId && t.status !== 'synced'
            ? {
                ...t,
                checkpointed: true,
                syncState: t.syncState ?? 'saved_locally',
                updatedAt: now,
              }
            : t,
        ),
      );
      setLastCheckpointAt(now);
      appendLog({
        source: 'engine',
        category: 'protection',
        title: `Atomic Checkpoint Committed: ${cp.checkpointId}`,
        explanation: `Report ${reportId}, checklist progress, ${cp.attachmentIds.length} attachment ref(s), and ${cp.taskSnapshots.length} task(s) verified (${cp.integrityDigest}).`,
        severity: 'success',
      });
    },
    [appendLog],
  );

  const submitReport = useCallback(
    async (reportId: string) => {
      const now = Date.now();
      const targetReport = reportsRef.current.find((r) => r.id === reportId);
      if (!targetReport) return;

      const online = latestTelemetry?.online ?? true;
      const linkedTasks = rawTasksRef.current.filter(
        (t) => t.reportId === reportId && t.status !== 'synced',
      );

      // Enqueue idempotent pending ops for every linked unfinished task
      const createdOps: PendingOperationRecord[] = [];
      for (const task of linkedTasks) {
        const res = await enqueuePendingOperation({
          task,
          kind: task.fieldSection === 'attachment' ? 'attachment_upload' : 'report_submit',
          payloadSummary: `${reportId}: ${task.name}`,
        });
        if (res.ok && res.data) {
          createdOps.push(res.data.operation);
        }
      }

      setPendingOps((prev) => {
        const existingIds = new Set(prev.map((o) => o.operationId));
        return [...createdOps.filter((o) => !existingIds.has(o.operationId)), ...prev];
      });

      // Commit atomic checkpoint before attempting upload
      const cpRes = await createAtomicCheckpoint({
        report: { ...targetReport, status: 'pending_sync' },
        allTasks: rawTasksRef.current,
        pendingOps: [...createdOps, ...pendingOpsRef.current],
        reason: `Pre-submit checkpoint for ${reportId}`,
      });
      if (cpRes.ok && cpRes.data) {
        setCheckpoints((prev) => [cpRes.data!, ...prev].slice(0, 40));
      }

      if (!online || prediction.riskLevel === 'critical') {
        setReports((prev) =>
          prev.map((r) =>
            r.id === reportId
              ? {
                  ...r,
                  status: 'pending_sync',
                  lastCheckpointId: cpRes.data?.checkpointId ?? r.lastCheckpointId,
                  updatedAt: now,
                }
              : r,
          ),
        );
        setRawTasks((prev) =>
          prev.map((t) =>
            t.reportId === reportId && t.status !== 'synced'
              ? { ...t, checkpointed: true, syncState: 'pending_sync', updatedAt: now }
              : t,
          ),
        );
        setLastCheckpointAt(now);
        appendLog({
          source: latestTelemetry?.source ?? 'engine',
          category: 'protection',
          title: `Protected & Queued as Pending Sync (${reportId})`,
          explanation: !online
            ? 'Link is offline. Atomic checkpoint committed and operations queued in IndexedDB pending_ops for reconnect.'
            : 'Critical degradation predicted. Report protected in IndexedDB pending_ops instead of risking mid-flight failure.',
          severity: 'warn',
        });
        return;
      }

      // Online & non-critical: attempt genuine server acknowledgement (never fake synced!)
      setReports((prev) =>
        prev.map((r) =>
          r.id === reportId ? { ...r, status: 'syncing', updatedAt: now } : r,
        ),
      );

      const syncResult = await executeRecoverySync(
        [...createdOps, ...pendingOpsRef.current],
        rawTasksRef.current,
        true,
        sendOperationToBackend,
        undefined,
        { retryTransient: true },
      );
      setPendingOps(syncResult.updatedOps);
      void refreshBackendStatus();

      const reportOps = syncResult.updatedOps.filter((o) => o.reportId === reportId);
      const allSynced =
        reportOps.length > 0 && reportOps.every((o) => o.syncState === 'synced');

      if (allSynced) {
        setReports((prev) =>
          prev.map((r) =>
            r.id === reportId
              ? { ...r, status: 'synced', updatedAt: now, syncedAt: now }
              : r,
          ),
        );
        setRawTasks((prev) =>
          prev.map((t) =>
            t.reportId === reportId
              ? {
                  ...t,
                  status: 'synced',
                  syncState: 'synced',
                  progressPct: 100,
                  checkpointed: true,
                  updatedAt: now,
                }
              : t,
          ),
        );
        appendLog({
          source: latestTelemetry?.source ?? 'engine',
          category: 'recovery',
          title: `Report ${reportId} Synced & Server-Acknowledged`,
          explanation: 'All report operations received verified server acknowledgement.',
          severity: 'success',
        });
      } else {
        setReports((prev) =>
          prev.map((r) =>
            r.id === reportId ? { ...r, status: 'pending_sync', updatedAt: now } : r,
          ),
        );
        setRawTasks((prev) =>
          prev.map((t) =>
            t.reportId === reportId && t.status !== 'synced'
              ? {
                  ...t,
                  syncState: 'pending_sync',
                  checkpointed: true,
                  updatedAt: now,
                }
              : t,
          ),
        );
        setLastCheckpointAt(now);
        appendLog({
          source: 'engine',
          category: 'protection',
          title: `Report ${reportId} Queued as Pending Sync`,
          explanation:
            'No server acknowledgement available (Phase 5 FastAPI backend connects next). Report, checklist, and blobs remain safely persisted in IndexedDB.',
          severity: 'warn',
        });
      }
    },
    [latestTelemetry, prediction.riskLevel, appendLog],
  );

  // --- Interactive Task DAG editing & reprioritisation ---
  const addCustomTask = useCallback(
    (input: {
      name: string;
      priority: TaskPriority;
      dataSizeKb: number;
      estimatedExecutionMs: number;
      deadlineMinutes: number;
      lossImpactScore: number;
      dependencies: string[];
      offlineCapable: boolean;
      idempotent: boolean;
      reversible: boolean;
    }) => {
      const now = Date.now();
      const maxNum = rawTasksRef.current.reduce((max, t) => {
        const parsed = Number.parseInt(t.id.replace(/\D+/g, ''), 10);
        return Number.isFinite(parsed) ? Math.max(max, parsed) : max;
      }, 105);
      const id = `TSK-${maxNum + 1}`;
      const newTask: WorkTask = {
        id,
        name: input.name.trim() || `Custom Operation ${id}`,
        priority: input.priority,
        dataSizeKb: Math.max(1, input.dataSizeKb),
        deadlineAt: now + Math.max(1, input.deadlineMinutes) * 60_000,
        dependencies: Array.from(new Set(input.dependencies)),
        estimatedExecutionMs: Math.max(100, input.estimatedExecutionMs),
        lossImpactScore: Math.min(100, Math.max(1, input.lossImpactScore)),
        offlineCapable: input.offlineCapable,
        reversible: input.reversible,
        idempotent: input.idempotent,
        idempotencyKey: `idem-custom-${id.toLowerCase()}-${now}`,
        status: 'queued',
        recommendedAction: 'COMPLETE_NOW',
        priorityScore: input.lossImpactScore,
        priorityExplanation: 'Added manually via task queue.',
        recreationMinutes: Math.max(2, Math.round(input.dataSizeKb / 30)),
        progressPct: 0,
        checkpointed: false,
        syncState: 'saved_locally',
        createdAt: now,
        updatedAt: now,
      };
      setRawTasks((prev) => [newTask, ...prev]);
      appendLog({
        source: 'engine',
        category: 'prioritisation',
        title: `Added Task ${id} (${input.priority})`,
        explanation: `"${newTask.name}" (${newTask.dataSizeKb} KB, deps: ${newTask.dependencies.join(', ') || 'None'}) scheduled by Outage-Window Compiler.`,
        severity: 'info',
      });
    },
    [appendLog],
  );

  const updateTask = useCallback(
    (
      taskId: string,
      patch: Partial<
        Pick<
          WorkTask,
          | 'name'
          | 'priority'
          | 'dataSizeKb'
          | 'dependencies'
          | 'lossImpactScore'
          | 'offlineCapable'
          | 'idempotent'
          | 'reversible'
        >
      >,
    ) => {
      if (patch.dependencies) {
        for (const dep of patch.dependencies) {
          if (wouldCreateCycle(rawTasksRef.current, taskId, dep)) {
            appendLog({
              source: 'engine',
              category: 'prioritisation',
              title: `Rejected Cyclic Dependency on ${taskId}`,
              explanation: `Adding dependency ${dep} to ${taskId} would create a directed cycle in the work graph.`,
              severity: 'warn',
            });
            return false;
          }
        }
      }

      const now = Date.now();
      setRawTasks((prev) =>
        prev.map((t) => (t.id === taskId ? { ...t, ...patch, updatedAt: now } : t)),
      );
      appendLog({
        source: 'engine',
        category: 'prioritisation',
        title: `Updated Task ${taskId}`,
        explanation: `Task parameters updated (${Object.keys(patch).join(', ')}); Outage-Window Compiler recomputed plan.`,
        severity: 'info',
      });
      return true;
    },
    [appendLog],
  );

  const reprioritiseTask = useCallback(
    (taskId: string, priority: TaskPriority) => {
      const lossHint =
        priority === 'critical'
          ? 92
          : priority === 'high'
            ? 74
            : priority === 'medium'
              ? 52
              : 24;
      return updateTask(taskId, { priority, lossImpactScore: lossHint });
    },
    [updateTask],
  );

  const deleteTask = useCallback(
    (taskId: string) => {
      setRawTasks((prev) =>
        prev
          .filter((t) => t.id !== taskId)
          .map((t) => ({
            ...t,
            dependencies: t.dependencies.filter((d) => d !== taskId),
          })),
      );
      appendLog({
        source: 'engine',
        category: 'prioritisation',
        title: `Removed Task ${taskId}`,
        explanation: `Removed ${taskId} and pruned downstream dependency edges; compiler recomputed.`,
        severity: 'info',
      });
    },
    [appendLog],
  );

  const retryOperation = useCallback(
    async (operationId: string) => {
      const online = latestTelemetry?.online ?? true;
      if (!online) {
        appendLog({
          source: 'engine',
          category: 'recovery',
          title: `Retry Deferred Offline (${operationId})`,
          explanation: 'Cannot retry operation while link is offline; preserved in IndexedDB.',
          severity: 'warn',
        });
        return;
      }

      const result = await executeRecoverySync(
        pendingOpsRef.current,
        rawTasksRef.current,
        true,
        sendOperationToBackend,
        undefined,
        { retryTransient: true, includeManualOperationId: operationId },
      );
      setPendingOps(result.updatedOps);
      void refreshBackendStatus();

      const updated = result.updatedOps.find((o) => o.operationId === operationId);
      if (updated?.syncState === 'synced') {
        markTasksAndReconcileReports(new Set([updated.taskId]));
        appendLog({
          source: latestTelemetry?.source ?? 'engine',
          category: 'recovery',
          title: `Manual Retry Verified: ${updated.taskId}`,
          explanation: `Acknowledged by server (${updated.serverAckId}).`,
          severity: 'success',
        });
      } else {
        appendLog({
          source: 'engine',
          category: 'recovery',
          title: `Retry Failed for ${operationId}`,
          explanation: updated?.lastError ?? 'Server acknowledgement not received.',
          severity: 'warn',
        });
      }
    },
    [latestTelemetry, sendOperationToBackend, refreshBackendStatus, appendLog],
  );

  const clearLogs = useCallback(() => {
    setLogs([]);
  }, []);

  const resetCalibration = useCallback(() => {
    setCalibrationCheckpoints([]);
  }, []);

  const resetWorkspace = useCallback(async () => {
    clearPhase1Snapshot();
    await clearSynapseDatabase();
    const now = Date.now();
    const { seedReports, seedTasks, cps, blobsCount } =
      await seedInitialDatabaseState(now);
    setSimulator(createInitialSimulatorState());
    setReports(seedReports);
    setActiveReportId('RPT-401');
    setRawTasks(seedTasks);
    setCheckpoints(cps);
    setPendingOps([]);
    setStoredBlobsCount(blobsCount);
    setLogs(createInitialLogs(now));
    setCalibrationCheckpoints([]);
    prevRiskLevelRef.current = 'nominal';
    setLastCheckpointAt(now);
    void refreshStorageDiagnostics({
      checkpointCount: cps.length,
      storedBlobsCount: blobsCount,
      lastError: null,
      recoverySummary: 'Workspace reset to clean baseline.',
    });
  }, [refreshStorageDiagnostics]);

  return {
    simulator,
    telemetryHistory,
    latestTelemetry,
    prediction,
    calibrationMetrics,
    calibrationCheckpoints,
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
    actions: {
      toggleSimulatorMode,
      applySimulatorProfile,
      triggerOutageCountdown,
      cancelOutageCountdown,
      setAutoReconnectDelay,
      checkpointAllWork,
      restoreCheckpoint,
      dispatchEligibleTasks,
      syncSingleTask,
      retryOperation,
      refreshBackendStatus,
      addCustomTask,
      updateTask,
      reprioritiseTask,
      deleteTask,
      createReport,
      updateReport,
      toggleChecklistItem,
      addAttachment,
      inspectStoredAttachment,
      saveReportCheckpoint,
      submitReport,
      clearLogs,
      resetCalibration,
      resetWorkspace,
    },
  };
}
