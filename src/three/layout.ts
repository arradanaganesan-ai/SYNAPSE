/**
 * Authored network topology — the single source of truth shared by the 3D
 * scene (`three/scenes/NetworkTopology`) and the static SVG fallback
 * (`sections/NetworkTopologyFallback`), so the two render the identical graph
 * and swapping between them is visually continuous.
 *
 * This module is deliberately free of any `three` import: the fallback must be
 * able to consume it without pulling the 3D vendor chunk into the page.
 *
 * The layout is hand-composed rather than randomly generated. It reads as an
 * engineered system — one core, four regional hubs, twelve work nodes — with
 * an asymmetric silhouette so the composition has a direction instead of
 * looking like a particle cloud.
 */

export type NodeTier = 'core' | 'hub' | 'leaf';
export type EdgeKind = 'primary' | 'secondary' | 'cross';

export interface TopologyNode {
  id: string;
  /** World position. x/y spread the graph, z gives restrained depth. */
  pos: [number, number, number];
  /** Radius in world units. Core > hub > leaf, with slight leaf variation. */
  size: number;
  tier: NodeTier;
}

export interface TopologyEdge {
  from: string;
  to: string;
  kind: EdgeKind;
}

export interface TopologyLayout {
  nodes: TopologyNode[];
  edges: TopologyEdge[];
}

const CORE: TopologyNode = { id: 'core', pos: [0, 0, 0], size: 0.52, tier: 'core' };

const HUBS: TopologyNode[] = [
  { id: 'hN', pos: [-2.4, 1.2, -0.4], size: 0.26, tier: 'hub' },
  { id: 'hW', pos: [-3.1, -0.9, 0.5], size: 0.22, tier: 'hub' },
  { id: 'hE', pos: [2.3, 1.0, 0.35], size: 0.25, tier: 'hub' },
  { id: 'hS', pos: [1.5, -1.9, -0.5], size: 0.23, tier: 'hub' },
];

const LEAVES: TopologyNode[] = [
  // hN cluster — upper left
  { id: 'n1', pos: [-3.6, 2.1, -0.9], size: 0.13, tier: 'leaf' },
  { id: 'n2', pos: [-2.5, 2.5, -0.15], size: 0.1, tier: 'leaf' },
  { id: 'n3', pos: [-1.25, 2.15, -0.75], size: 0.12, tier: 'leaf' },
  // hW cluster — far left
  { id: 'w1', pos: [-4.5, -1.6, 0.95], size: 0.11, tier: 'leaf' },
  { id: 'w2', pos: [-4.4, -0.4, 0.15], size: 0.14, tier: 'leaf' },
  { id: 'w3', pos: [-3.7, -2.0, 1.15], size: 0.1, tier: 'leaf' },
  // hE cluster — upper right
  { id: 'e1', pos: [3.5, 1.95, -0.2], size: 0.12, tier: 'leaf' },
  { id: 'e2', pos: [4.4, 1.1, 0.65], size: 0.1, tier: 'leaf' },
  { id: 'e3', pos: [3.75, 0.3, -0.65], size: 0.13, tier: 'leaf' },
  // hS cluster — lower right
  { id: 's1', pos: [2.6, -2.75, -1.1], size: 0.11, tier: 'leaf' },
  { id: 's2', pos: [1.7, -3.05, -0.15], size: 0.14, tier: 'leaf' },
  { id: 's3', pos: [0.5, -2.6, -0.95], size: 0.1, tier: 'leaf' },
];

export const TOPOLOGY_LAYOUT: TopologyLayout = {
  nodes: [CORE, ...HUBS, ...LEAVES],
  edges: [
    // Core → hub trunks
    { from: 'core', to: 'hN', kind: 'primary' },
    { from: 'core', to: 'hW', kind: 'primary' },
    { from: 'core', to: 'hE', kind: 'primary' },
    { from: 'core', to: 'hS', kind: 'primary' },
    // Hub → work nodes
    { from: 'hN', to: 'n1', kind: 'secondary' },
    { from: 'hN', to: 'n2', kind: 'secondary' },
    { from: 'hN', to: 'n3', kind: 'secondary' },
    { from: 'hW', to: 'w1', kind: 'secondary' },
    { from: 'hW', to: 'w2', kind: 'secondary' },
    { from: 'hW', to: 'w3', kind: 'secondary' },
    { from: 'hE', to: 'e1', kind: 'secondary' },
    { from: 'hE', to: 'e2', kind: 'secondary' },
    { from: 'hE', to: 'e3', kind: 'secondary' },
    { from: 'hS', to: 's1', kind: 'secondary' },
    { from: 'hS', to: 's2', kind: 'secondary' },
    { from: 'hS', to: 's3', kind: 'secondary' },
    // Cross-links: give the graph structural redundancy rather than a plain star
    { from: 'hN', to: 'hW', kind: 'cross' },
    { from: 'hE', to: 'hS', kind: 'cross' },
    { from: 'hW', to: 'hS', kind: 'cross' },
  ],
};

/**
 * Edges that carry a data packet, and the phase offset that staggers them so
 * traffic reads as a steady flow rather than a synchronised pulse.
 * Authored, not random — four trunk packets and four last-mile packets.
 */
export const PACKET_ROUTES: { from: string; to: string; phase: number }[] = [
  { from: 'core', to: 'hN', phase: 0.0 },
  { from: 'core', to: 'hW', phase: 0.35 },
  { from: 'core', to: 'hE', phase: 0.7 },
  { from: 'core', to: 'hS', phase: 0.15 },
  { from: 'hN', to: 'n1', phase: 0.5 },
  { from: 'hW', to: 'w2', phase: 0.85 },
  { from: 'hE', to: 'e1', phase: 0.25 },
  { from: 'hS', to: 's2', phase: 0.6 },
];

/* -------------------------------------------------------------------------- */
/* Projection used by the static SVG fallback                                  */
/* -------------------------------------------------------------------------- */

export interface Point2 {
  x: number;
  y: number;
}

/** Coordinate space of the fallback SVG. Wide enough for the authored graph. */
export const FALLBACK_VIEWBOX = { width: 100, height: 64 } as const;

export interface ProjectedTopology {
  points: Record<string, Point2>;
  /** World units → viewBox units. Use it to size nodes so the SVG matches 3D. */
  scale: number;
}

/**
 * Orthographic projection of the layout into the fallback viewBox, preserving
 * aspect ratio and flipping y (world up = SVG down).
 */
export function projectTopology(layout: TopologyLayout): ProjectedTopology {
  const xs = layout.nodes.map((n) => n.pos[0]);
  const ys = layout.nodes.map((n) => n.pos[1]);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);

  const pad = 7;
  const availW = FALLBACK_VIEWBOX.width - pad * 2;
  const availH = FALLBACK_VIEWBOX.height - pad * 2;
  const spanX = Math.max(maxX - minX, 0.0001);
  const spanY = Math.max(maxY - minY, 0.0001);
  const scale = Math.min(availW / spanX, availH / spanY);

  const usedW = spanX * scale;
  const usedH = spanY * scale;
  const offsetX = pad + (availW - usedW) / 2;
  const offsetY = pad + (availH - usedH) / 2;

  const out: Record<string, Point2> = {};
  for (const node of layout.nodes) {
    const [x, y] = node.pos;
    out[node.id] = {
      x: offsetX + (x - minX) * scale,
      y: offsetY + (maxY - y) * scale,
    };
  }
  return { points: out, scale };
}
