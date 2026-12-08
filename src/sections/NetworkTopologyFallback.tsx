import { RISK_COLOR, SYNAPSE_PALETTE } from '@/design/tokens';
import {
  FALLBACK_VIEWBOX,
  TOPOLOGY_LAYOUT,
  projectTopology,
} from '@/three/layout';
import type { RiskLevel } from '@/types/synapse';

interface NetworkTopologyFallbackProps {
  riskLevel: RiskLevel;
  online: boolean;
}

/** The same state resolution the 3D scene applies, so both views agree. */
function accentFor(riskLevel: RiskLevel, online: boolean): string {
  if (!online || riskLevel === 'offline') return RISK_COLOR.offline;
  return RISK_COLOR[riskLevel] ?? SYNAPSE_PALETTE.mint;
}

const { points, scale } = projectTopology(TOPOLOGY_LAYOUT);

/** Registration ticks — a technical-drawing cue, not decoration. */
const TICK = 4;
const CORNERS = [
  { x: 1.5, y: 1.5, dx: 1, dy: 1 },
  { x: FALLBACK_VIEWBOX.width - 1.5, y: 1.5, dx: -1, dy: 1 },
  { x: 1.5, y: FALLBACK_VIEWBOX.height - 1.5, dx: 1, dy: -1 },
  { x: FALLBACK_VIEWBOX.width - 1.5, y: FALLBACK_VIEWBOX.height - 1.5, dx: -1, dy: -1 },
];

/**
 * Static topology diagram.
 *
 * Rendered whenever the 3D scene is not: reduced-motion preference, no WebGL,
 * viewport below the desktop gate, a failed import, or a runtime error. It is
 * projected from the very same `layout.ts` the scene builds from, so the
 * composition, node hierarchy and accent state are identical — the swap reads
 * as a change of medium, not a missing visual.
 */
export function NetworkTopologyFallback({
  riskLevel,
  online,
}: NetworkTopologyFallbackProps) {
  const accent = accentFor(riskLevel, online);

  const structure = TOPOLOGY_LAYOUT.edges.filter((e) => e.kind !== 'primary');
  const trunks = TOPOLOGY_LAYOUT.edges.filter((e) => e.kind === 'primary');

  const edgePath = (edge: { from: string; to: string }) => {
    const a = points[edge.from];
    const b = points[edge.to];
    if (!a || !b) return '';
    return `M ${a.x.toFixed(2)} ${a.y.toFixed(2)} L ${b.x.toFixed(2)} ${b.y.toFixed(2)}`;
  };

  return (
    <svg
      viewBox={`0 0 ${FALLBACK_VIEWBOX.width} ${FALLBACK_VIEWBOX.height}`}
      preserveAspectRatio="xMidYMid meet"
      className="block h-full w-full"
      aria-hidden="true"
      focusable="false"
    >
      {/* Structure: hub→work links and cross-links, one step above hairline so
          the connections stay legible against the panel ground.

          `vector-effect` is not inherited, so it is set on every shape rather
          than the group — otherwise stroke-width is scaled by the 100-unit
          viewBox and the hairlines come out ~10x too heavy. */}
      <g fill="none" stroke={SYNAPSE_PALETTE.hairlineStrong} strokeWidth={1}>
        {structure.map((edge) => (
          <path
            key={`${edge.from}-${edge.to}`}
            d={edgePath(edge)}
            vectorEffect="non-scaling-stroke"
          />
        ))}
      </g>

      {/* Trunks: core→hub, carrying the state accent. */}
      <g
        fill="none"
        stroke={accent}
        strokeWidth={1}
        strokeOpacity={0.68}
      >
        {trunks.map((edge) => (
          <path
            key={`${edge.from}-${edge.to}`}
            d={edgePath(edge)}
            vectorEffect="non-scaling-stroke"
          />
        ))}
      </g>

      {/* Nodes, largest to smallest so overlaps resolve the same way as 3D. */}
      {TOPOLOGY_LAYOUT.nodes
        .slice()
        .sort((a, b) => b.size - a.size)
        .map((node) => {
          const p = points[node.id];
          if (!p) return null;
          const r = node.size * scale;

          if (node.tier === 'core') {
            return (
              <g key={node.id}>
                <circle
                  cx={p.x}
                  cy={p.y}
                  r={r * 1.45}
                  fill="none"
                  stroke={accent}
                  strokeOpacity={0.35}
                  strokeWidth={1}
                  vectorEffect="non-scaling-stroke"
                />
                <circle
                  cx={p.x}
                  cy={p.y}
                  r={r}
                  fill={SYNAPSE_PALETTE.graphite}
                  stroke={accent}
                  strokeOpacity={0.7}
                  strokeWidth={1}
                  vectorEffect="non-scaling-stroke"
                />
              </g>
            );
          }

          if (node.tier === 'hub') {
            return (
              <circle
                key={node.id}
                cx={p.x}
                cy={p.y}
                r={r}
                fill={SYNAPSE_PALETTE.graphite3}
                stroke={SYNAPSE_PALETTE.hairlineStrong}
                strokeWidth={1}
                vectorEffect="non-scaling-stroke"
              />
            );
          }

          return (
            <circle
              key={node.id}
              cx={p.x}
              cy={p.y}
              r={r}
              fill="#23282b"
              stroke={SYNAPSE_PALETTE.hairlineStrong}
              strokeWidth={1}
              vectorEffect="non-scaling-stroke"
            />
          );
        })}

      {/* Registration ticks. */}
      <g stroke={SYNAPSE_PALETTE.hairlineStrong} strokeWidth={1} strokeOpacity={0.7}>
        {CORNERS.map((c) => (
          <path
            key={`${c.x}-${c.y}`}
            d={`M ${c.x} ${c.y} L ${c.x + c.dx * TICK} ${c.y} M ${c.x} ${c.y} L ${c.x} ${c.y + c.dy * TICK}`}
            fill="none"
            vectorEffect="non-scaling-stroke"
          />
        ))}
      </g>
    </svg>
  );
}
