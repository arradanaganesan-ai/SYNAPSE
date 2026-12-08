import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Activity, ArrowDownUp, Wifi, WifiOff } from 'lucide-react';
import type { NetworkTelemetrySample } from '@/types/synapse';

interface NetworkHealthPanelProps {
  history: NetworkTelemetrySample[];
  latest?: NetworkTelemetrySample;
}

export function NetworkHealthPanel({ history, latest }: NetworkHealthPanelProps) {
  const chartData = history.map((s) => ({
    label: s.label,
    latencyMs: s.latencyMs,
    throughputMbps: Number((s.throughputKbps / 1000).toFixed(2)),
    failurePct: Math.round(s.failureRate * 100),
  }));

  const isSimulated = latest?.source === 'simulated';

  return (
    <section className="panel rounded-2xl p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-mint" />
            <h2 className="font-display text-base font-semibold text-warmgrey">
              Live Network Health Monitor
            </h2>
            <span
              className={`rounded border px-1.5 py-0.5 font-mono-num text-[10px] font-semibold uppercase ${
                isSimulated
                  ? 'border-ochre/40 bg-ochre/15 text-ochre'
                  : 'border-sage/35 bg-sage/15 text-sage'
              }`}
            >
              {isSimulated ? 'Simulated Telemetry' : 'Live Probe Telemetry'}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-ash">
            1-second rolling telemetry window (latency ms vs throughput Mbps).
          </p>
        </div>

        <div className="grid grid-cols-3 gap-3 text-right">
          <div className="rounded-xl border border-hairline/80 bg-obsidian-deep/60 px-3 py-1.5">
            <div className="text-[10px] uppercase tracking-wider text-ash">Latency</div>
            <div className="font-mono-num text-sm font-semibold text-mint">
              {latest?.online ? `${latest.latencyMs} ms` : '—'}
            </div>
          </div>
          <div className="rounded-xl border border-hairline/80 bg-obsidian-deep/60 px-3 py-1.5">
            <div className="text-[10px] uppercase tracking-wider text-ash">Throughput</div>
            <div className="font-mono-num text-sm font-semibold text-sage">
              {latest
                ? latest.throughputKbps >= 1000
                  ? `${(latest.throughputKbps / 1000).toFixed(1)} Mbps`
                  : `${latest.throughputKbps} Kbps`
                : '—'}
            </div>
          </div>
          <div className="rounded-xl border border-hairline/80 bg-obsidian-deep/60 px-3 py-1.5">
            <div className="text-[10px] uppercase tracking-wider text-ash">Failure Rate</div>
            <div
              className={`font-mono-num text-sm font-semibold ${
                (latest?.failureRate ?? 0) > 0.2 ? 'text-clay' : 'text-warmgrey'
              }`}
            >
              {latest ? `${Math.round(latest.failureRate * 100)}%` : '0%'}
            </div>
          </div>
        </div>
      </div>

      <div className="mt-4 h-56 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={chartData} margin={{ top: 6, right: 8, left: -18, bottom: 0 }}>
            <defs>
              <linearGradient id="latencyGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#b6d8ce" stopOpacity={0.35} />
                <stop offset="95%" stopColor="#b6d8ce" stopOpacity={0} />
              </linearGradient>
              <linearGradient id="throughputGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#7fb89b" stopOpacity={0.3} />
                <stop offset="95%" stopColor="#7fb89b" stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="3 3" stroke="rgba(217,213,204,0.08)" />
            <XAxis
              dataKey="label"
              tick={{ fill: '#9ba1a4', fontSize: 10 }}
              axisLine={false}
              tickLine={false}
              minTickGap={24}
            />
            <YAxis
              yAxisId="left"
              tick={{ fill: '#9ba1a4', fontSize: 10 }}
              axisLine={false}
              tickLine={false}
            />
            <YAxis
              yAxisId="right"
              orientation="right"
              tick={{ fill: '#9ba1a4', fontSize: 10 }}
              axisLine={false}
              tickLine={false}
            />
            <Tooltip
              contentStyle={{
                backgroundColor: '#171a1c',
                border: '1px solid #2a2f31',
                borderRadius: '10px',
                fontSize: '12px',
                color: '#d9d5cc',
              }}
            />
            <Area
              yAxisId="left"
              type="monotone"
              dataKey="latencyMs"
              name="Latency (ms)"
              stroke="#b6d8ce"
              strokeWidth={2}
              fill="url(#latencyGrad)"
              isAnimationActive={false}
            />
            <Area
              yAxisId="right"
              type="monotone"
              dataKey="throughputMbps"
              name="Throughput (Mbps)"
              stroke="#7fb89b"
              strokeWidth={2}
              fill="url(#throughputGrad)"
              isAnimationActive={false}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-hairline/80 pt-3 text-[11px] text-ash">
        <div className="flex items-center gap-2">
          {latest?.online ? (
            <Wifi className="h-3.5 w-3.5 text-sage" />
          ) : (
            <WifiOff className="h-3.5 w-3.5 text-clay" />
          )}
          <span>
            Profile: <strong className="text-warmgrey">{latest?.profile ?? 'initializing'}</strong>
          </span>
        </div>
        <div className="flex items-center gap-3 font-mono-num">
          <span className="flex items-center gap-1">
            <ArrowDownUp className="h-3 w-3 text-mint" />
            Jitter: {latest?.jitterMs ?? 0} ms
          </span>
          <span>Samples: {history.length}/32</span>
        </div>
      </div>
    </section>
  );
}
