import { Activity, BarChart3, RotateCcw, ShieldAlert, TrendingUp } from 'lucide-react';
import type { CalibrationMetrics, NetworkPrediction } from '@/types/synapse';

interface ForecastDiagnosticsPanelProps {
  prediction: NetworkPrediction;
  calibration: CalibrationMetrics;
  onResetCalibration: () => void;
}

function fmtPct(val: number | null): string {
  return val === null ? '—' : `${Math.round(val * 100)}%`;
}

export function ForecastDiagnosticsPanel({
  prediction,
  calibration,
  onResetCalibration,
}: ForecastDiagnosticsPanelProps) {
  const { diagnostics } = prediction;
  const signals = [
    { label: 'EWMA Latency Level', value: diagnostics.signalBreakdown.levelScore },
    { label: 'OLS Trend Slope', value: diagnostics.signalBreakdown.slopeScore },
    { label: 'Fast/Slow EWMA Div.', value: diagnostics.signalBreakdown.ewmaDivergenceScore },
    { label: 'EWMA Failure Rate', value: diagnostics.signalBreakdown.failureScore },
    { label: 'Throughput Drop', value: diagnostics.signalBreakdown.throughputScore },
  ];

  return (
    <section className="panel rounded-2xl p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <TrendingUp className="h-4 w-4 text-mint" />
            <h2 className="font-display text-base font-semibold text-warmgrey">
              Degradation Forecast & Calibration Metrics
            </h2>
            <span className="rounded border border-mint/30 bg-mint/10 px-2 py-0.5 font-mono-num text-[10px] text-mint">
              EWMA + OLS Slope
            </span>
          </div>
          <p className="mt-0.5 text-xs text-ash">
            Deterministic statistical time-series forecasting (not an ML model). Forward
            checkpoints verify alerts against observed outcomes over a 10s horizon.
          </p>
        </div>

        <button
          type="button"
          onClick={onResetCalibration}
          className="flex items-center gap-1 rounded-lg border border-hairline/80 bg-graphite-2/70 px-2.5 py-1 text-[11px] text-ash transition hover:border-mint/50 hover:text-warmgrey"
        >
          <RotateCcw className="h-3 w-3" />
          Reset Calibration
        </button>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Left: EWMA & Trend-Slope Telemetry */}
        <div className="rounded-xl border border-hairline/85 bg-obsidian-deep/60 p-4">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-warmgrey">
              <Activity className="h-3.5 w-3.5 text-mint" />
              Time-Series Signal Breakdown
            </span>
            <div className="flex items-center gap-2 font-mono-num text-[10px]">
              {diagnostics.spikeSuppressed && (
                <span className="rounded border border-ochre/40 bg-ochre/15 px-1.5 py-0.5 text-ochre">
                  Spike Damped
                </span>
              )}
              <span className="text-ash">
                n={diagnostics.sampleCount} · Gap {Math.round(diagnostics.missingSampleRatio * 100)}%
              </span>
            </div>
          </div>

          <div className="mt-3 grid grid-cols-3 gap-2 font-mono-num text-[11px]">
            <div className="rounded-lg border border-hairline bg-graphite-2/70 p-2">
              <div className="text-[10px] text-ash">EWMA Fast/Slow</div>
              <div className="mt-0.5 text-mint">
                {diagnostics.ewmaLatencyFastMs}/{diagnostics.ewmaLatencySlowMs} ms
              </div>
            </div>
            <div className="rounded-lg border border-hairline bg-graphite-2/70 p-2">
              <div className="text-[10px] text-ash">Latency Slope</div>
              <div
                className={`mt-0.5 ${
                  diagnostics.latencySlopeMsPerSec > 10 ? 'text-ochre' : 'text-sage'
                }`}
              >
                {diagnostics.latencySlopeMsPerSec >= 0 ? '+' : ''}
                {diagnostics.latencySlopeMsPerSec} ms/s
              </div>
            </div>
            <div className="rounded-lg border border-hairline bg-graphite-2/70 p-2">
              <div className="text-[10px] text-ash">Tput Slope</div>
              <div
                className={`mt-0.5 ${
                  diagnostics.throughputSlopeKbpsPerSec < -100
                    ? 'text-ochre'
                    : 'text-warmgrey'
                }`}
              >
                {diagnostics.throughputSlopeKbpsPerSec >= 0 ? '+' : ''}
                {diagnostics.throughputSlopeKbpsPerSec} Kbps/s
              </div>
            </div>
          </div>

          <div className="mt-3 space-y-2">
            {signals.map((sig) => (
              <div key={sig.label}>
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-ash">{sig.label}</span>
                  <span className="font-mono-num text-ash">
                    {Math.round(sig.value * 100)}%
                  </span>
                </div>
                <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-graphite-2">
                  <div
                    className={`h-full transition-all duration-300 ${
                      sig.value >= 0.65
                        ? 'bg-clay'
                        : sig.value >= 0.3
                          ? 'bg-ochre-hi'
                          : 'bg-mint-hi'
                    }`}
                    style={{ width: `${Math.round(sig.value * 100)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Right: Online Calibration Metrics */}
        <div className="rounded-xl border border-hairline/85 bg-obsidian-deep/60 p-4">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-warmgrey">
              <BarChart3 className="h-3.5 w-3.5 text-sage" />
              Online Prediction Calibration
            </span>
            <span className="font-mono-num text-[10px] text-ash">
              {calibration.resolvedCount} resolved / {calibration.pendingCount} pending
            </span>
          </div>

          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4 font-mono-num">
            <div className="rounded-lg border border-hairline bg-graphite-2/70 p-2">
              <div className="text-[10px] text-ash">Precision</div>
              <div className="mt-0.5 text-sm font-bold text-mint">
                {fmtPct(calibration.precision)}
              </div>
            </div>
            <div className="rounded-lg border border-hairline bg-graphite-2/70 p-2">
              <div className="text-[10px] text-ash">Recall</div>
              <div className="mt-0.5 text-sm font-bold text-sage">
                {fmtPct(calibration.recall)}
              </div>
            </div>
            <div className="rounded-lg border border-hairline bg-graphite-2/70 p-2">
              <div className="text-[10px] text-ash">False Alarm</div>
              <div className="mt-0.5 text-sm font-bold text-ochre">
                {fmtPct(calibration.falseAlarmRate)}
              </div>
            </div>
            <div className="rounded-lg border border-hairline bg-graphite-2/70 p-2">
              <div className="text-[10px] text-ash">Brier Score</div>
              <div className="mt-0.5 text-sm font-bold text-warmgrey">
                {calibration.brierScore !== null ? calibration.brierScore.toFixed(3) : '—'}
              </div>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-hairline/80 bg-graphite-2/50 px-3 py-2 font-mono-num text-[11px] text-ash">
            <span>
              TP:{calibration.tp} · FP:{calibration.fp} · TN:{calibration.tn} · FN:
              {calibration.fn}
            </span>
            <span>
              Avg Lead:{' '}
              {calibration.meanObservedLeadTimeSec !== null
                ? `${calibration.meanObservedLeadTimeSec}s`
                : '—'}
            </span>
          </div>

          <div className="mt-3">
            <div className="mb-1.5 text-[10px] font-medium uppercase tracking-wider text-ash">
              Reliability Bins (Predicted vs Observed Frequency)
            </div>
            {calibration.resolvedCount === 0 ? (
              <div className="flex items-center gap-2 rounded-lg border border-dashed border-hairline p-2.5 text-[11px] text-ash">
                <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-mint" />
                <span>
                  Collecting live horizon outcomes (10s window). Metrics populate strictly
                  from verified predictions.
                </span>
              </div>
            ) : (
              <div className="grid grid-cols-4 gap-1.5 font-mono-num text-[10px]">
                {calibration.reliabilityBins.map((bin) => (
                  <div
                    key={bin.rangeLabel}
                    className="rounded-lg border border-hairline bg-graphite-2/65 p-2 text-center"
                  >
                    <div className="text-ash">{bin.rangeLabel}</div>
                    <div className="mt-0.5 text-mint">
                      {bin.empiricalRate !== null
                        ? `${Math.round(bin.empiricalRate * 100)}%`
                        : '—'}
                    </div>
                    <div className="text-[9px] text-ash-dim">n={bin.count}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
