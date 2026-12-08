export type TelemetrySource = 'live' | 'simulated';

export type NetworkProfileId =
  | 'normal'
  | 'high-latency'
  | 'low-bandwidth'
  | 'packet-loss'
  | 'disconnected'
  | 'reconnecting';

export type RiskLevel = 'nominal' | 'elevated' | 'critical' | 'offline';

export interface NetworkTelemetrySample {
  id: string;
  timestamp: number;
  label: string;
  latencyMs: number;
  throughputKbps: number;
  failureRate: number; // 0 to 1
  jitterMs: number;
  online: boolean;
  source: TelemetrySource;
  profile: NetworkProfileId;
}

export interface ForecastDiagnostics {
  ewmaLatencyFastMs: number;
  ewmaLatencySlowMs: number;
  latencySlopeMsPerSec: number;
  ewmaThroughputKbps: number;
  throughputSlopeKbpsPerSec: number;
  ewmaFailureRate: number;
  failureSlopePerSec: number;
  latencyVolatilityMs: number;
  sampleCount: number;
  missingSampleRatio: number;
  spikeSuppressed: boolean;
  signalBreakdown: {
    levelScore: number;
    slopeScore: number;
    ewmaDivergenceScore: number;
    failureScore: number;
    throughputScore: number;
  };
}

export interface NetworkPrediction {
  degradationProbability: number; // 0 to 1
  confidence: number; // 0 to 1
  warningLeadTimeSec: number | null;
  predictedOutageWindowSec: number | null;
  riskLevel: RiskLevel;
  basis: 'telemetry-threshold-heuristic' | 'ewma-trend-slope-forecaster';
  methodLabel: string;
  explanation: string;
  diagnostics: ForecastDiagnostics;
}

export type CalibrationOutcome = 'TP' | 'FP' | 'TN' | 'FN';

export interface PredictionCheckpoint {
  id: string;
  issuedAt: number;
  horizonAt: number;
  predictedProbability: number;
  predictedDegraded: boolean;
  warningLeadTimeSec: number | null;
  source: TelemetrySource;
  resolved: boolean;
  actualDegraded?: boolean;
  resolvedAt?: number;
  outcome?: CalibrationOutcome;
  observedLeadTimeSec?: number | null;
}

export interface ReliabilityBin {
  rangeLabel: string;
  count: number;
  avgPredicted: number | null;
  empiricalRate: number | null;
}

export interface CalibrationMetrics {
  totalCheckpoints: number;
  pendingCount: number;
  resolvedCount: number;
  tp: number;
  fp: number;
  tn: number;
  fn: number;
  precision: number | null;
  recall: number | null;
  falseAlarmRate: number | null;
  brierScore: number | null;
  meanObservedLeadTimeSec: number | null;
  reliabilityBins: ReliabilityBin[];
}

export type OutageStage =
  | 'idle'
  | 'warning'
  | 'degrading'
  | 'critical'
  | 'disconnected'
  | 'recovering';

export interface ScheduledOutageState {
  active: boolean;
  totalDurationSec: number;
  remainingSec: number;
  stage: OutageStage;
  autoReconnectAfterSec: number | null;
  offlineElapsedSec: number;
}

export interface NetworkSimulatorState {
  enabled: boolean;
  profile: NetworkProfileId;
  scheduledOutage: ScheduledOutageState;
}

export type SyncLifecycleState =
  | 'saved_locally'
  | 'pending_sync'
  | 'syncing'
  | 'synced'
  | 'failed';

export type TaskPriority = 'critical' | 'high' | 'medium' | 'low';

export type TaskStatus =
  | 'queued'
  | 'executing'
  | 'protected'
  | 'deferred'
  | 'blocked'
  | 'synced'
  | 'failed';

export type CompilerBucket =
  | 'COMPLETE_NOW'
  | 'PROTECT_LOCALLY'
  | 'DEFER'
  | 'BLOCKED';

export type CompilerAction =
  | 'COMPLETE_NOW'
  | 'CHECKPOINT_PROTECT'
  | 'COMPRESS_AND_SEND'
  | 'POSTPONE'
  | 'LOCAL_ONLY';

export interface LossEstimate {
  taskId: string;
  score: number; // 0 to 100 (model-generated estimate)
  workAtRiskScore: number;
  recreationCostScore: number;
  userImpactScore: number;
  urgencyScore: number;
  resumabilityReduction: number;
  offlineMitigation: number;
  isModelEstimate: true;
  factorsExplanation: string;
}

export interface DagValidationResult {
  valid: boolean;
  hasCycle: boolean;
  cyclePath: string[];
  missingDependencies: Array<{ taskId: string; missingDepId: string }>;
  duplicateIds: string[];
  topologicalOrder: string[];
  blockedTaskIds: string[];
  blockedReasons: Record<string, string>;
}

export interface CompiledTaskDecision {
  taskId: string;
  bucket: CompilerBucket;
  action: CompilerAction;
  estimatedTransferMs: number;
  estimatedTotalMs: number;
  lossScore: number;
  lossAvoidedPerSec: number;
  fitsWindow: boolean;
  cumulativeBudgetUsedMs: number;
  blockedBy: string[];
  unsafeReason?: string;
  explanation: string;
}

export interface CompilerPlan {
  compiledAt: number;
  predictedWindowMs: number;
  confidenceFactor: number;
  safetyMarginMs: number;
  usableBudgetMs: number;
  allocatedBudgetMs: number;
  remainingBudgetMs: number;
  objectiveSummary: string;
  dag: DagValidationResult;
  decisions: CompiledTaskDecision[];
  counts: Record<CompilerBucket, number>;
  totalModelLossAtRisk: number;
  protectedOrCompletedLoss: number;
}

export interface WorkTask {
  id: string;
  name: string;
  priority: TaskPriority;
  dataSizeKb: number;
  deadlineAt: number;
  dependencies: string[];
  estimatedExecutionMs: number;
  lossImpactScore: number; // 0 to 100
  offlineCapable: boolean;
  reversible: boolean;
  idempotent: boolean;
  idempotencyKey: string;
  status: TaskStatus;
  recommendedAction: CompilerAction;
  compilerBucket?: CompilerBucket;
  lossEstimate?: LossEstimate;
  estimatedTotalMs?: number;
  priorityScore: number;
  priorityExplanation: string;
  reportId?: string;
  fieldSection?: 'auth' | 'notes' | 'checklist' | 'attachment' | 'submission';
  recreationMinutes?: number;
  progressPct: number;
  checkpointed: boolean;
  syncState?: SyncLifecycleState;
  createdAt: number;
  updatedAt: number;
}

export type DecisionCategory =
  | 'simulator'
  | 'telemetry'
  | 'prioritisation'
  | 'protection'
  | 'recovery'
  | 'system';

export type DecisionSeverity = 'info' | 'warn' | 'critical' | 'success';

export interface DecisionLogEntry {
  id: string;
  timestamp: number;
  source: TelemetrySource | 'engine';
  category: DecisionCategory;
  title: string;
  explanation: string;
  severity: DecisionSeverity;
}

export interface ChecklistItem {
  id: string;
  label: string;
  checked: boolean;
  required: boolean;
}

export interface InspectionAttachment {
  id: string;
  name: string;
  sizeKb: number;
  sizeBytes?: number;
  mimeType: string;
  capturedAt: number;
  blobStored?: boolean;
  taskId?: string;
}

export interface AttachmentBlobRecord {
  id: string;
  reportId: string;
  taskId?: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  sizeKb: number;
  blob: Blob;
  checksum: string;
  capturedAt: number;
}

export interface PendingOperationRecord {
  operationId: string;
  idempotencyKey: string;
  taskId: string;
  reportId?: string;
  kind: 'report_submit' | 'attachment_upload' | 'task_sync';
  payloadSummary: string;
  payloadBytes: number;
  idempotent: boolean;
  reversible: boolean;
  syncState: SyncLifecycleState;
  backendStatus?: 'accepted' | 'processed' | 'rejected' | 'failed';
  duplicateReplayed?: boolean;
  retryCount: number;
  lastAttemptAt?: number;
  lastError?: string;
  serverAckId?: string;
  createdAt: number;
  updatedAt: number;
}

export interface BackendConnectionState {
  status: 'connected' | 'unreachable' | 'checking';
  lastCheckedAt: number | null;
  lastSyncAt: number | null;
  schemaVersion: number | null;
  processedCount: number;
  rejectedCount: number;
  failedCount: number;
  error: string | null;
}

export interface CheckpointRecord {
  checkpointId: string;
  reportId: string;
  createdAt: number;
  schemaVersion: number;
  status: 'committed' | 'aborted';
  integrityDigest: string;
  reason: string;
  reportSnapshot: FieldInspectionReport;
  attachmentIds: string[];
  taskSnapshots: WorkTask[];
  pendingOpIds: string[];
}

export interface StorageDiagnostics {
  backend: 'indexeddb' | 'unavailable';
  dbVersion: number;
  quotaSupported: boolean;
  usageBytes: number | null;
  quotaBytes: number | null;
  protectedReportsCount: number;
  checkpointCount: number;
  storedBlobsCount: number;
  pendingOpsCount: number;
  lastError: string | null;
  serviceWorkerState: 'unsupported' | 'registering' | 'active' | 'error';
  recoverySummary: string | null;
}

export interface FieldInspectionReport {
  id: string;
  title: string;
  siteCode: string;
  inspectorName: string;
  assetType: 'Substation' | 'Pipeline Valve' | 'Bridge Pier' | 'Telecom Tower';
  severity: 'routine' | 'elevated' | 'urgent';
  notes: string;
  checklist: ChecklistItem[];
  attachments: InspectionAttachment[];
  status: 'draft' | 'saved_locally' | 'pending_sync' | 'syncing' | 'synced' | 'failed';
  updatedAt: number;
  lastCheckpointId?: string;
  syncedAt?: number;
}

export type DashboardTab = 'overview' | 'fieldkit' | 'benchmark';

export type BenchmarkModeId = 'baseline' | 'reactive' | 'synapse';

export type BenchmarkScenarioId =
  | 'gradual-outage'
  | 'sudden-disconnection'
  | 'noisy-false-alarm'
  | 'low-bandwidth-congestion'
  | 'packet-loss-burst';

export type BenchmarkWorkloadId =
  | 'fieldkit-mixed'
  | 'heavy-media-burst'
  | 'critical-deadline-rush';

export interface BenchmarkModeSlot {
  mode: BenchmarkModeId;
  label: string;
  description: string;
  readyInPhase: string;
}

export interface BenchmarkTimelineEvent {
  tickSec: number;
  mode: BenchmarkModeId;
  eventType:
    | 'prediction'
    | 'compile'
    | 'dispatch'
    | 'completed'
    | 'checkpoint'
    | 'interrupted'
    | 'duplicate'
    | 'recovery'
    | 'network';
  taskId?: string;
  detail: string;
}

export interface BenchmarkModeMetrics {
  mode: BenchmarkModeId;
  predictionPrecision: number | null;
  predictionRecall: number | null;
  falseAlarmRate: number | null;
  avgWarningLeadTimeSec: number | null;
  criticalTasksCompletedBeforeOutage: number;
  totalCriticalTasks: number;
  workPreservedPct: number;
  operationsRecovered: number;
  duplicatesPrevented: number;
  duplicateOperationsOccurred: number;
  dataTransferredKb: number;
  recoveryTimeMs: number | null;
  tasksLostOrInterrupted: number;
  checkpointOverheadMs: number;
  totalExecutionTimeMs: number;
}

export interface BenchmarkTrialResult {
  trialIndex: number;
  seed: number;
  outageOccurred: boolean;
  outageStartTickSec: number | null;
  reconnectTickSec: number | null;
  modes: Record<BenchmarkModeId, BenchmarkModeMetrics>;
  events: BenchmarkTimelineEvent[];
}

export interface MetricSummaryStats {
  sampleSize: number;
  mean: number | null;
  median: number | null;
  stdDev: number | null;
  min: number | null;
  max: number | null;
  ci95HalfWidth: number | null;
}

export interface ModeAggregateSummary {
  mode: BenchmarkModeId;
  workPreservedPct: MetricSummaryStats;
  criticalCompleted: MetricSummaryStats;
  operationsRecovered: MetricSummaryStats;
  tasksLostOrInterrupted: MetricSummaryStats;
  duplicatesPrevented: MetricSummaryStats;
  duplicateOperationsOccurred: MetricSummaryStats;
  dataTransferredKb: MetricSummaryStats;
  recoveryTimeMs: MetricSummaryStats;
  checkpointOverheadMs: MetricSummaryStats;
  totalExecutionTimeMs: MetricSummaryStats;
  predictionPrecision: MetricSummaryStats;
  predictionRecall: MetricSummaryStats;
  falseAlarmRate: MetricSummaryStats;
  avgWarningLeadTimeSec: MetricSummaryStats;
}

export interface BenchmarkExperimentRun {
  runId: string;
  executedAt: number;
  isSimulated: true;
  scenarioId: BenchmarkScenarioId;
  workloadId: BenchmarkWorkloadId;
  baseSeed: number;
  trialCount: number;
  durationSec: number;
  trials: BenchmarkTrialResult[];
  aggregates: Record<BenchmarkModeId, ModeAggregateSummary>;
}

/* ==========================================================================
   Editorial site — section identity

   Added for the site shell. Nothing above this line is modified by the
   redesign: `DashboardTab` remains the dashboard's internal tab union and the
   API contracts, engine types and benchmark types are untouched.
   ========================================================================== */

/**
 * Anchorable sections of the landing page, in reading order. Ids are used by
 * the site navigation, the scroll spy and the `SectionHeading` mastheads.
 */
export type SiteSectionId =
  | 'hero'
  | 'problem'
  | 'intelligence'
  | 'compiler'
  | 'fieldkit'
  | 'benchmark'
  | 'architecture'
  | 'cta';

/** Ordered list of every site section, used to build nav and scroll spy. */
export const SITE_SECTIONS: readonly SiteSectionId[] = [
  'hero',
  'problem',
  'intelligence',
  'compiler',
  'fieldkit',
  'benchmark',
  'architecture',
  'cta',
] as const;

/** Section id → nav label. Kept here so nav and headings cannot drift apart. */
export const SITE_SECTION_LABELS: Record<SiteSectionId, string> = {
  hero: 'Overview',
  problem: 'The Problem',
  intelligence: 'Network Intelligence',
  compiler: 'Outage-Window Compiler',
  fieldkit: 'FieldKit',
  benchmark: 'Benchmark Lab',
  architecture: 'Architecture',
  cta: 'Get Started',
};

