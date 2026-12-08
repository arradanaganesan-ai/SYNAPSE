/**
 * SYNAPSE design tokens as plain values.
 *
 * `src/styles/index.css` owns the CSS side of the palette (Tailwind v4 `@theme`).
 * This module mirrors the same hex values for contexts that cannot read CSS
 * custom properties — Three.js materials, canvas 2D drawing, and SVG stroke
 * attributes. Keep the two files in step; any change here must be mirrored in
 * the `@theme` block.
 */
export const SYNAPSE_PALETTE = {
  /** Page ground. */
  obsidian: '#101214',
  /** Recessed wells, canvas clear colour. */
  obsidianDeep: '#0a0c0d',
  /** Raised surface. */
  graphite: '#202528',
  /** Default panel fill. */
  graphite2: '#171a1c',
  /** Secondary fill, hover ground. */
  graphite3: '#262c2f',

  /** The one border colour. */
  hairline: '#2a2f31',
  /** Hover / selected border. */
  hairlineStrong: '#3c4346',

  /** Primary accent: actions, live data, SYNAPSE mode. */
  mint: '#b6d8ce',
  mintHi: '#cbe6de',
  mintDim: '#7fa398',
  mintDeep: '#43605a',

  /** Primary text. */
  warmgrey: '#d9d5cc',
  /** Secondary text. */
  ash: '#9ba1a4',
  /** Tertiary text, captions. */
  ashDim: '#6e7477',
  /** Disabled text. */
  ashDeep: '#565c5f',

  /** Warning, simulated telemetry, deferred work. */
  ochre: '#c9a227',
  ochreDim: '#8a6f1c',
  /** Danger, blocked work, offline. */
  clay: '#b5615e',
  clayDim: '#7d423f',
  /** Success, verified sync, live probe. */
  sage: '#7fb89b',
  sageDim: '#4f7a66',
} as const;

export type SynapseColorKey = keyof typeof SYNAPSE_PALETTE;

/** Semantic role → palette key. Used to colour compiler buckets consistently. */
export const SYNAPSE_ROLES = {
  /** COMPLETE_NOW / live telemetry / primary action. */
  complete: SYNAPSE_PALETTE.mint,
  /** PROTECT_LOCALLY / checkpointed work. */
  protect: SYNAPSE_PALETTE.sage,
  /** DEFER / low priority. */
  defer: SYNAPSE_PALETTE.ash,
  /** BLOCKED / offline / failed. */
  blocked: SYNAPSE_PALETTE.clay,
  /** Warning, simulated feed, degraded risk. */
  warn: SYNAPSE_PALETTE.ochre,
  /** Neutral structure: edges, grid, inactive nodes. */
  structure: SYNAPSE_PALETTE.hairline,
  text: SYNAPSE_PALETTE.warmgrey,
  textDim: SYNAPSE_PALETTE.ash,
} as const;

/** Compiler bucket → colour. Mirrors the mapping used by the DAG panel. */
export const BUCKET_COLOR: Record<string, string> = {
  COMPLETE_NOW: SYNAPSE_ROLES.complete,
  PROTECT_LOCALLY: SYNAPSE_ROLES.protect,
  DEFER: SYNAPSE_ROLES.defer,
  BLOCKED: SYNAPSE_ROLES.blocked,
};

/** Risk level → colour. */
export const RISK_COLOR: Record<string, string> = {
  nominal: SYNAPSE_ROLES.complete,
  elevated: SYNAPSE_ROLES.warn,
  critical: SYNAPSE_ROLES.blocked,
  offline: SYNAPSE_ROLES.blocked,
};
