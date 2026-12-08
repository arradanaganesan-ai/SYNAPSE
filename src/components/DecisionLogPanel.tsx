import { Terminal, Trash2 } from 'lucide-react';
import { formatSampleTime } from '@/engine/networkSimulator';
import type { DecisionLogEntry } from '@/types/synapse';

interface DecisionLogPanelProps {
  logs: DecisionLogEntry[];
  onClearLogs: () => void;
}

const SEVERITY_STYLE: Record<DecisionLogEntry['severity'], string> = {
  info: 'border-mint/30 text-mint bg-mint/10',
  warn: 'border-ochre/35 text-ochre bg-ochre/10',
  critical: 'border-clay/40 text-clay bg-clay/15',
  success: 'border-sage/35 text-sage bg-sage/10',
};

export function DecisionLogPanel({ logs, onClearLogs }: DecisionLogPanelProps) {
  return (
    <section className="panel rounded-2xl p-5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Terminal className="h-4 w-4 text-mint" />
          <h2 className="font-display text-base font-semibold text-warmgrey">
            Decision Explanation Log
          </h2>
          <span className="rounded-full border border-hairline bg-graphite-2 px-2 py-0.5 font-mono-num text-[10px] text-ash">
            {logs.length}
          </span>
        </div>

        <button
          type="button"
          onClick={onClearLogs}
          className="flex items-center gap-1 rounded-lg border border-hairline/80 bg-graphite-2/70 px-2.5 py-1 text-[11px] text-ash transition hover:border-clay/40 hover:text-clay"
        >
          <Trash2 className="h-3 w-3" />
          Clear
        </button>
      </div>

      <div className="mt-3 max-h-72 space-y-2 overflow-y-auto pr-1">
        {logs.length === 0 ? (
          <div className="rounded-xl border border-hairline/80 bg-obsidian-deep/50 p-4 text-center text-xs text-ash-dim">
            Log cleared. Trigger a simulation or FieldKit action to record decisions.
          </div>
        ) : (
          logs.map((entry) => (
            <div
              key={entry.id}
              className="rounded-xl border border-hairline/85 bg-obsidian-deep/60 p-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span
                    className={`rounded border px-1.5 py-0.5 font-mono-num text-[10px] font-semibold uppercase ${SEVERITY_STYLE[entry.severity]}`}
                  >
                    {entry.category}
                  </span>
                  <span className="text-xs font-semibold text-warmgrey">{entry.title}</span>
                </div>
                <div className="flex items-center gap-2 font-mono-num text-[10px] text-ash-dim">
                  <span className="uppercase">{entry.source}</span>
                  <span>{formatSampleTime(entry.timestamp)}</span>
                </div>
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-ash">
                {entry.explanation}
              </p>
            </div>
          ))
        )}
      </div>
    </section>
  );
}
