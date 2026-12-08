import { Cpu, Info, ShieldAlert } from 'lucide-react';
import type {
  CompilerBucket,
  CompilerPlan,
  NetworkPrediction,
} from '@/types/synapse';

interface CompilerDecisionsPanelProps {
  plan: CompilerPlan;
  prediction: NetworkPrediction;
}

const BUCKETS: {
  bucket: CompilerBucket;
  title: string;
  accent: string;
  borderCls: string;
}[] = [
  {
    bucket: 'COMPLETE_NOW',
    title: 'COMPLETE NOW',
    accent: 'text-mint',
    borderCls: 'border-mint/30 bg-mint/10',
  },
  {
    bucket: 'PROTECT_LOCALLY',
    title: 'PROTECT LOCALLY',
    accent: 'text-sage',
    borderCls: 'border-sage/30 bg-sage/10',
  },
  {
    bucket: 'DEFER',
    title: 'DEFER',
    accent: 'text-ash',
    borderCls: 'border-hairline/80 bg-graphite-2/70',
  },
  {
    bucket: 'BLOCKED',
    title: 'BLOCKED',
    accent: 'text-clay',
    borderCls: 'border-clay/35 bg-clay/10',
  },
];

export function CompilerDecisionsPanel({
  plan,
  prediction,
}: CompilerDecisionsPanelProps) {
  const budgetPct =
    plan.usableBudgetMs > 0
      ? Math.min(100, Math.round((plan.allocatedBudgetMs / plan.usableBudgetMs) * 100))
      : 0;

  return (
    <section className="panel rounded-2xl p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Cpu className="h-4 w-4 text-mint" />
          <h2 className="font-display text-base font-semibold text-warmgrey">
            Outage-Window Compiler Plan
          </h2>
        </div>
        <span className="rounded border border-mint/30 bg-mint/10 px-2 py-0.5 font-mono-num text-[10px] text-mint">
          {Math.round(prediction.confidence * 100)}% Confidence
        </span>
      </div>

      {/* Budget & Safety Margin Strip */}
      <div className="mt-3 rounded-xl border border-hairline/85 bg-obsidian-deep/65 p-3">
        <div className="grid grid-cols-3 gap-2 text-center font-mono-num">
          <div>
            <div className="text-[10px] uppercase text-ash">Predicted Window</div>
            <div className="text-sm font-bold text-warmgrey">
              {(plan.predictedWindowMs / 1000).toFixed(1)}s
            </div>
          </div>
          <div>
            <div className="text-[10px] uppercase text-ash">Safety Margin</div>
            <div className="text-sm font-bold text-ochre">
              -{(plan.safetyMarginMs / 1000).toFixed(1)}s
            </div>
          </div>
          <div>
            <div className="text-[10px] uppercase text-ash">Usable Budget</div>
            <div className="text-sm font-bold text-mint">
              {(plan.usableBudgetMs / 1000).toFixed(1)}s
            </div>
          </div>
        </div>

        <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-graphite-2">
          <div
            className="h-full bg-mint transition-all duration-300"
            style={{ width: `${budgetPct}%` }}
          />
        </div>
        <p className="mt-2 text-[11px] leading-relaxed text-ash">
          {plan.objectiveSummary}
        </p>
      </div>

      {/* 4 Decision Buckets */}
      <div className="mt-3 grid grid-cols-2 gap-2.5">
        {BUCKETS.map((b) => {
          const matched = plan.decisions.filter((d) => d.bucket === b.bucket);
          return (
            <div key={b.bucket} className={`rounded-xl border p-3 ${b.borderCls}`}>
              <div className="flex items-center justify-between">
                <span className={`font-mono-num text-[11px] font-semibold ${b.accent}`}>
                  {b.title}
                </span>
                <span className="font-mono-num text-sm font-bold text-warmgrey">
                  {matched.length}
                </span>
              </div>
              <div className="mt-1.5 space-y-1">
                {matched.length === 0 ? (
                  <p className="text-[11px] text-ash-dim">None</p>
                ) : (
                  matched.slice(0, 3).map((d) => (
                    <div
                      key={d.taskId}
                      className="flex items-center justify-between font-mono-num text-[10px] text-warmgrey"
                    >
                      <span>{d.taskId}</span>
                      <span className="text-ash">
                        {Number.isFinite(d.estimatedTotalMs)
                          ? `${(d.estimatedTotalMs / 1000).toFixed(1)}s`
                          : '∞'}{' '}
                        · L:{d.lossScore}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Decision Explanations Preview */}
      {plan.decisions.length > 0 && (
        <div className="mt-3 max-h-40 space-y-1.5 overflow-y-auto pr-1">
          {plan.decisions.map((dec) => (
            <div
              key={dec.taskId}
              className="rounded-lg border border-hairline/80 bg-obsidian-deep/60 px-3 py-2 text-[11px]"
            >
              <div className="flex items-center justify-between font-mono-num">
                <span className="font-semibold text-mint">
                  {dec.taskId} → {dec.bucket}
                </span>
                <span className="text-ash">
                  Est.{' '}
                  {Number.isFinite(dec.estimatedTotalMs)
                    ? `${(dec.estimatedTotalMs / 1000).toFixed(1)}s`
                    : 'Offline'}{' '}
                  · Model Loss {dec.lossScore}/100
                </span>
              </div>
              <p className="mt-0.5 text-ash">{dec.explanation}</p>
            </div>
          ))}
        </div>
      )}

      <div className="mt-3 flex items-center gap-1.5 text-[10px] text-ash-dim">
        {plan.dag.valid ? (
          <Info className="h-3 w-3 shrink-0 text-mint" />
        ) : (
          <ShieldAlert className="h-3 w-3 shrink-0 text-clay" />
        )}
        <span>
          Loss scores (L) are deterministic model-generated estimates, not measured real-world
          losses.
        </span>
      </div>
    </section>
  );
}
