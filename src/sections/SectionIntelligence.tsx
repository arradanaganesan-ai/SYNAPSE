import { memo, useMemo } from 'react';
import { SourceBadge } from '@/components/ui/SourceBadge';
import { Rule } from '@/components/ui/Rule';
import { formatSampleTime } from '@/engine/networkSimulator';
import type {
  CalibrationMetrics,
  NetworkPrediction,
  NetworkTelemetrySample,
  RiskLevel,
} from '@/types/synapse';

interface SectionIntelligenceProps {
  prediction: NetworkPrediction;
  calibration: CalibrationMetrics;
  telemetryHistory: NetworkTelemetrySample[];
  latestTelemetry: NetworkTelemetrySample | undefined;
  onResetCalibration: () => void;
}

/**
 * The four steps the forecaster actually performs, in order. Tau values, the
 * OLS window and the spike guard are the real constants in `networkPredictor`.
 */
const PROCESS: { step: string; title: string; body: string }[] = [
  {
    step: '01',
    title: 'Sample',
    body: 'Once a second a sample lands: latency, throughput, failure rate and jitter, tagged either as a live browser probe or as simulator output.',
  },
  {
    step: '02',
    title: 'Smooth',
    body: 'Two exponentially-weighted averages run side by side — τ 2.2s and τ 7.5s. A single bad request moves the fast one and barely touches the slow one, so isolated spikes get damped instead of escalated.',
  },
  {
    step: '03',
    title: 'Measure the trend',
    body: 'An ordinary least-squares slope over the last ten samples turns those smoothed series into rates: milliseconds per second, Kbps per second, failures per second. Uneven sampling is handled — it is a regression on real timestamps.',
  },
  {
    step: '04',
    title: 'Score, then check yourself',
    body: 'Five normalised signals are weighted into a degradation probability. Each issued warning is held for ten seconds and then resolved against what actually happened, which is what produces the calibration figures below.',
  },
];

/**
 * The published weights, in the order `networkPredictor` combines them. These
 * are code constants, not measurements — showing them is what makes the
 * forecast auditable rather than mysterious.
 */
const SIGNALS: { key: keyof NetworkPrediction['diagnostics']['signalBreakdown']; label: string; weight: number }[] = [
  { key: 'levelScore', label: 'EWMA latency level', weight: 0.25 },
  { key: 'slopeScore', label: 'Trend slope', weight: 0.24 },
  { key: 'failureScore', label: 'Failure rate', weight: 0.22 },
  { key: 'ewmaDivergenceScore', label: 'Fast/slow divergence', weight: 0.16 },
  { key: 'throughputScore', label: 'Throughput drop', weight: 0.13 },
];

const RISK_TONE: Record<RiskLevel, { text: string; dot: string; label: string }> = {
  nominal: { text: 'text-sage', dot: 'bg-sage', label: 'Nominal' },
  elevated: { text: 'text-ochre', dot: 'bg-ochre', label: 'Elevated' },
  critical: { text: 'text-clay', dot: 'bg-clay', label: 'Critical' },
  offline: { text: 'text-clay', dot: 'bg-clay', label: 'Offline' },
};

const TRACE_LEN = 60;
const VW = 320;
const VH = 92;

interface Trace {
  path: string;
  bands: { x: number; w: number }[];
  peak: number;
  peakY: number;
  from: string;
  to: string;
  offline: number;
}

function buildTrace(samples: NetworkTelemetrySample[]): Trace | null {
  if (samples.length === 0) return null;
  const step = samples.length > 1 ? VW / (samples.length - 1) : 0;
  const peak = Math.max(1, ...samples.map((s) => s.latencyMs));
  const y = (v: number) => VH - 2 - (v / peak) * (VH - 6);

  const path = samples
    .map((s, i) => `${i === 0 ? 'M' : 'L'} ${(i * step).toFixed(2)} ${y(s.latencyMs).toFixed(2)}`)
    .join(' ');

  const bands: { x: number; w: number }[] = [];
  const bandW = Math.max(2, step);
  samples.forEach((s, i) => {
    if (s.online) return;
    const x = i * step - bandW / 2;
    const prev = bands[bands.length - 1];
    const right = Math.min(VW, x + bandW);
    if (prev && Math.abs(prev.x + prev.w - x) < bandW) {
      prev.w = right - prev.x;
    } else {
      bands.push({ x: Math.max(0, x), w: right - Math.max(0, x) });
    }
  });

  const peakIdx = samples.reduce(
    (best, s, i) => (s.latencyMs > samples[best].latencyMs ? i : best),
    0,
  );

  return {
    path,
    bands,
    peak,
    peakY: y(samples[peakIdx].latencyMs),
    from: formatSampleTime(samples[0].timestamp),
    to: formatSampleTime(samples[samples.length - 1].timestamp),
    offline: samples.filter((s) => !s.online).length,
  };
}

function pct(value: number | null): string {
  return value === null ? '—' : `${Math.round(value * 100)}%`;
}

/**
 * Section 03 — Network Intelligence.
 *
 * Every number here is read from the engine: the live prediction, its
 * diagnostics, and the calibration ledger built from resolved checkpoints.
 * The forecaster is deterministic arithmetic, so the section shows its
 * constants alongside its outputs — a reader can reconstruct the score.
 */
export const SectionIntelligence = memo(function SectionIntelligence({
  prediction,
  calibration,
  telemetryHistory,
  latestTelemetry,
  onResetCalibration,
}: SectionIntelligenceProps) {
  const { diagnostics } = prediction;
  const risk = RISK_TONE[prediction.riskLevel];
  const source = latestTelemetry?.source ?? 'live';

  const trace = useMemo(
    () => buildTrace(telemetryHistory.slice(-TRACE_LEN)),
    [telemetryHistory],
  );

  const contributions = useMemo(
    () =>
      SIGNALS.map((signal) => {
        const score = diagnostics.signalBreakdown[signal.key];
        return { ...signal, score, contribution: score * signal.weight };
      }),
    [diagnostics],
  );

  const totalContribution = contributions.reduce((sum, c) => sum + c.contribution, 0);

  return (
    <div className="mt-12 space-y-14">
      {/* ---- How it works + headline forecast ------------------------ */}
      <div className="grid gap-10 lg:grid-cols-12 lg:gap-10">
        <div className="lg:col-span-7">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="rounded-sm border border-mint/40 bg-mint/10 px-2 py-1 font-mono-num text-[11px] font-medium tracking-[0.1em] text-mint">
              {prediction.methodLabel}
            </span>
            <SourceBadge source="engine" />
          </div>

          <p className="mt-6 max-w-[54ch] text-[15px] leading-[1.75] text-ash">
            There is no model to retrain here and no weights file to ship. The
            forecast is a small, fixed piece of statistics that runs in the
            browser, on data you can watch arriving. That is the point: a
            prediction you cannot inspect is a prediction you cannot argue with.
          </p>

          <ol className="mt-8 space-y-5">
            {PROCESS.map((item) => (
              <li key={item.step} className="grid grid-cols-[auto_1fr] gap-x-4">
                <span className="font-mono-num text-[11px] leading-6 text-mint-dim">
                  {item.step}
                </span>
                <div>
                  <h3 className="font-display text-[14px] font-semibold text-warmgrey">
                    {item.title}
                  </h3>
                  <p className="mt-1 max-w-[58ch] text-[13px] leading-relaxed text-ash">
                    {item.body}
                  </p>
                </div>
              </li>
            ))}
          </ol>

          <p className="mt-7 border-t border-hairline pt-4 text-[12px] leading-relaxed text-ash-dim">
            Deterministic EWMA + OLS trend-slope forecaster. It is{' '}
            <span className="text-warmgrey">not</span> a trained machine-learning
            model: the same telemetry always produces the same output, and every
            constant above is readable in the source.
          </p>
        </div>

        {/* Forecast readout */}
        <div className="lg:col-span-5">
          <div className="well rounded-2xl p-5">
            <div className="flex items-center justify-between">
              <span className="label-mono">Current forecast</span>
              <span className="flex items-center gap-2">
                <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${risk.dot}`} />
                <span className={`font-mono-num text-[11px] uppercase tracking-[0.14em] ${risk.text}`}>
                  {risk.label} risk
                </span>
              </span>
            </div>

            <div className="mt-5 flex items-end gap-3">
              <span className={`font-mono-num text-5xl font-semibold leading-none ${risk.text}`}>
                {Math.round(prediction.degradationProbability * 100)}
              </span>
              <span className="pb-1 font-mono-num text-lg text-ash-dim">%</span>
              <span className="pb-1.5 text-[11px] leading-tight text-ash">
                degradation
                <br />
                probability
              </span>
            </div>

            <div className="mt-4 h-1.5 w-full overflow-hidden rounded-full bg-graphite">
              <div
                className={`h-full ${risk.dot}`}
                style={{ width: `${Math.round(prediction.degradationProbability * 100)}%` }}
              />
            </div>

            <dl className="mt-5 space-y-0 border-t border-hairline pt-3">
              <div className="flex items-baseline justify-between gap-3 py-1.5">
                <dt className="text-[12px] text-ash">Confidence</dt>
                <dd className="font-mono-num text-[13px] text-warmgrey">
                  {Math.round(prediction.confidence * 100)}%
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-3 py-1.5">
                <dt className="text-[12px] text-ash">Warning lead time</dt>
                <dd className="font-mono-num text-[13px] text-warmgrey">
                  {prediction.warningLeadTimeSec !== null
                    ? `${prediction.warningLeadTimeSec}s`
                    : '—'}
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-3 py-1.5">
                <dt className="text-[12px] text-ash">Forecast outage window</dt>
                <dd className="font-mono-num text-[13px] text-warmgrey">
                  {prediction.predictedOutageWindowSec !== null
                    ? `${prediction.predictedOutageWindowSec}s`
                    : '—'}
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-3 py-1.5">
                <dt className="text-[12px] text-ash">Samples in window</dt>
                <dd className="font-mono-num text-[13px] text-warmgrey">
                  {diagnostics.sampleCount}
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-3 py-1.5">
                <dt className="text-[12px] text-ash">Missing samples</dt>
                <dd className="font-mono-num text-[13px] text-warmgrey">
                  {Math.round(diagnostics.missingSampleRatio * 100)}%
                </dd>
              </div>
            </dl>

            <p className="mt-4 border-t border-hairline pt-3 text-[11.5px] leading-relaxed text-ash">
              {prediction.explanation}
            </p>
          </div>
        </div>
      </div>

      {/* ---- Telemetry trace ---------------------------------------- */}
      <div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="label-mono">Telemetry history · latency</span>
          <span className="flex items-center gap-2">
            <SourceBadge source={source} />
            <span className="font-mono-num text-[11px] text-ash-dim">
              last {trace ? Math.min(TRACE_LEN, telemetryHistory.length) : 0} samples
            </span>
          </span>
        </div>

        <div className="mt-4 rounded-2xl border border-hairline bg-obsidian-deep/70 p-4 sm:p-5">
          {trace ? (
            <>
              <svg
                viewBox={`0 0 ${VW} ${VH}`}
                preserveAspectRatio="none"
                className="h-32 w-full sm:h-40"
                role="img"
                aria-label={`Latency trace over the last ${Math.min(
                  TRACE_LEN,
                  telemetryHistory.length,
                )} samples, peaking at ${Math.round(trace.peak)} milliseconds.`}
              >
                {/* offline bands */}
                {trace.bands.map((band) => (
                  <rect
                    key={`${band.x}`}
                    x={band.x}
                    y={0}
                    width={band.w}
                    height={VH}
                    fill="var(--color-clay)"
                    opacity={0.14}
                  />
                ))}
                {/* baseline + peak guides */}
                <line
                  x1={0}
                  y1={VH - 1}
                  x2={VW}
                  y2={VH - 1}
                  stroke="var(--color-hairline-strong)"
                  strokeWidth={1}
                  vectorEffect="non-scaling-stroke"
                />
                <line
                  x1={0}
                  y1={trace.peakY}
                  x2={VW}
                  y2={trace.peakY}
                  stroke="var(--color-hairline)"
                  strokeWidth={1}
                  strokeDasharray="3 4"
                  vectorEffect="non-scaling-stroke"
                />
                <path
                  d={trace.path}
                  fill="none"
                  stroke="var(--color-mint)"
                  strokeWidth={1.5}
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                />
              </svg>

              <div className="mt-3 flex flex-wrap items-center justify-between gap-x-5 gap-y-1 font-mono-num text-[10.5px] text-ash-dim">
                <span>
                  {trace.from} → {trace.to}
                </span>
                <span className="text-ash">
                  peak {Math.round(trace.peak)} ms
                </span>
                <span className={trace.offline > 0 ? 'text-clay' : 'text-ash-dim'}>
                  {trace.offline > 0
                    ? `${trace.offline} offline sample${trace.offline === 1 ? '' : 's'} shaded`
                    : 'no offline samples'}
                </span>
              </div>
            </>
          ) : (
            <p className="py-10 text-center text-[13px] text-ash-dim">
              No telemetry collected yet.
            </p>
          )}
        </div>
      </div>

      {/* ---- Signal weights + calibration ---------------------------- */}
      <div className="grid gap-10 lg:grid-cols-12 lg:gap-10">
        {/* Weighted contribution */}
        <div className="lg:col-span-7">
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <span className="label-mono">Signal contribution</span>
            <span className="font-mono-num text-[11px] text-ash-dim">
              score × published weight
            </span>
          </div>

          <div className="mt-4 space-y-3.5">
            {contributions.map((c) => (
              <div key={c.key}>
                <div className="flex items-baseline justify-between gap-3 text-[12px]">
                  <span className="text-ash">
                    {c.label}
                    <span className="ml-2 font-mono-num text-[10.5px] text-ash-dim">
                      ×{c.weight.toFixed(2)}
                    </span>
                  </span>
                  <span className="font-mono-num text-[12px] text-warmgrey">
                    {Math.round(c.score * 100)}%
                    <span className="ml-2 text-ash-dim">
                      → {(c.contribution * 100).toFixed(1)}
                    </span>
                  </span>
                </div>
                <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-graphite">
                  <div
                    className={`h-full transition-[width] duration-300 ${
                      c.score >= 0.65 ? 'bg-clay' : c.score >= 0.3 ? 'bg-ochre' : 'bg-mint'
                    }`}
                    style={{ width: `${Math.round(c.score * 100)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>

          <div className="mt-5 rounded-xl border border-hairline bg-obsidian-deep/60 p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-3">
              <span className="text-[12px] text-ash">
                Weighted sum (plus a 0.03 base term)
              </span>
              <span className="font-mono-num text-[15px] text-warmgrey">
                {(0.03 + totalContribution).toFixed(3)}
              </span>
            </div>
            <div className="mt-2 flex flex-wrap items-baseline justify-between gap-3">
              <span className="text-[12px] text-ash">
                Sustained-severity floor, then clamp
              </span>
              <span className="font-mono-num text-[15px] text-mint">
                {prediction.degradationProbability.toFixed(3)}
              </span>
            </div>
            <p className="mt-3 border-t border-hairline pt-2.5 text-[11px] leading-relaxed text-ash-dim">
              A link held steadily bad stops trending, so the slope term flattens.
              The floor keeps a sustained failure rate or a collapsed throughput
              from being read as recovery. Risk levels: ≥0.32 elevated, ≥0.68
              critical.
            </p>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Readout label="EWMA fast / slow" value={`${Math.round(diagnostics.ewmaLatencyFastMs)} / ${Math.round(diagnostics.ewmaLatencySlowMs)}`} unit="ms" />
            <Readout
              label="Latency slope"
              value={`${diagnostics.latencySlopeMsPerSec >= 0 ? '+' : ''}${diagnostics.latencySlopeMsPerSec}`}
              unit="ms/s"
              tone={diagnostics.latencySlopeMsPerSec > 8 ? 'ochre' : 'sage'}
            />
            <Readout
              label="Throughput slope"
              value={`${diagnostics.throughputSlopeKbpsPerSec >= 0 ? '+' : ''}${diagnostics.throughputSlopeKbpsPerSec}`}
              unit="Kbps/s"
              tone={diagnostics.throughputSlopeKbpsPerSec < -120 ? 'ochre' : 'default'}
            />
            <Readout
              label="Latency volatility"
              value={String(Math.round(diagnostics.latencyVolatilityMs))}
              unit="ms"
            />
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px] text-ash-dim">
            {diagnostics.spikeSuppressed && (
              <span className="rounded-sm border border-ochre/45 bg-ochre/12 px-2 py-0.5 font-mono-num text-ochre">
                Isolated spike damped
              </span>
            )}
            <span>OLS fitted over the last 10 samples · τ fast 2.2s, τ slow 7.5s</span>
          </div>
        </div>

        {/* Calibration */}
        <div className="lg:col-span-5">
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <span className="label-mono">Calibration ledger</span>
            <button
              type="button"
              onClick={onResetCalibration}
              className="rounded-sm border border-hairline px-2.5 py-1 font-mono-num text-[10.5px] text-ash transition-colors hover:border-mint/50 hover:text-warmgrey"
            >
              Reset
            </button>
          </div>

          <div className="mt-4 rounded-xl border border-hairline bg-obsidian-deep/60 p-4">
            <div className="flex items-center justify-between font-mono-num text-[11px]">
              <span className="text-ash">
                {calibration.resolvedCount} resolved
              </span>
              <span className="text-ash-dim">{calibration.pendingCount} pending</span>
            </div>

            {calibration.resolvedCount === 0 ? (
              <p className="mt-3 rounded-lg border border-dashed border-hairline px-3 py-4 text-[11.5px] leading-relaxed text-ash-dim">
                No warnings have been resolved yet. Metrics populate strictly from
                checkpoints that have been checked against what actually happened —
                never from an issued-but-unverified alert.
              </p>
            ) : (
              <>
                <div className="mt-3 grid grid-cols-2 gap-2.5">
                  <Metric label="Precision" value={pct(calibration.precision)} tone="text-mint" />
                  <Metric label="Recall" value={pct(calibration.recall)} tone="text-sage" />
                  <Metric label="False alarm rate" value={pct(calibration.falseAlarmRate)} tone="text-ochre" />
                  <Metric
                    label="Brier score"
                    value={calibration.brierScore !== null ? calibration.brierScore.toFixed(3) : '—'}
                    tone="text-warmgrey"
                  />
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-hairline pt-3 font-mono-num text-[11px] text-ash">
                  <span>
                    TP {calibration.tp} · FP {calibration.fp} · TN {calibration.tn} · FN{' '}
                    {calibration.fn}
                  </span>
                  <span className="text-ash-dim">
                    avg lead{' '}
                    {calibration.meanObservedLeadTimeSec !== null
                      ? `${calibration.meanObservedLeadTimeSec}s`
                      : '—'}
                  </span>
                </div>

                <div className="mt-4">
                  <span className="label-mono">Predicted vs observed</span>
                  <div className="mt-2 grid grid-cols-4 gap-1.5 font-mono-num text-[10.5px]">
                    {calibration.reliabilityBins.map((bin) => (
                      <div
                        key={bin.rangeLabel}
                        className="rounded-md border border-hairline bg-graphite-2/70 px-1.5 py-2 text-center"
                      >
                        <div className="text-ash-dim">{bin.rangeLabel}</div>
                        <div className="mt-0.5 text-mint">
                          {bin.empiricalRate !== null
                            ? `${Math.round(bin.empiricalRate * 100)}%`
                            : '—'}
                        </div>
                        <div className="mt-0.5 text-[9px] text-ash-deep">n={bin.count}</div>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>

          <Rule label="Method" className="mt-5" />
          <p className="mt-3 text-[12px] leading-relaxed text-ash">
            {prediction.basis === 'ewma-trend-slope-forecaster'
              ? 'Active basis: EWMA trend-slope forecaster.'
              : 'Active basis: telemetry-threshold heuristic (insufficient samples for the trend-slope path).'}
          </p>
        </div>
      </div>
    </div>
  );
});

interface ReadoutProps {
  label: string;
  value: string;
  unit?: string;
  tone?: 'default' | 'sage' | 'ochre' | 'clay' | 'mint';
}

const READOUT_TONES: Record<NonNullable<ReadoutProps['tone']>, string> = {
  default: 'text-warmgrey',
  sage: 'text-sage',
  ochre: 'text-ochre',
  clay: 'text-clay',
  mint: 'text-mint',
};

function Readout({ label, value, unit, tone = 'default' }: ReadoutProps) {
  return (
    <div className="rounded-md border border-hairline bg-graphite-2/70 px-2.5 py-2">
      <div className="text-[10px] leading-tight text-ash-dim">{label}</div>
      <div className={`mt-1 font-mono-num text-[13px] ${READOUT_TONES[tone]}`}>
        {value}
        {unit && <span className="ml-1 text-[10px] text-ash-deep">{unit}</span>}
      </div>
    </div>
  );
}

function Metric({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone: string;
}) {
  return (
    <div className="rounded-md border border-hairline bg-graphite-2/70 px-2.5 py-2">
      <div className="text-[10px] text-ash-dim">{label}</div>
      <div className={`mt-0.5 font-mono-num text-[15px] font-semibold ${tone}`}>{value}</div>
    </div>
  );
}
