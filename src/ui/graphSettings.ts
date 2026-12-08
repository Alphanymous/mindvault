/**
 * What the graph's settings panel controls beyond filters: colour groups, how the graph is drawn, and the layout's
 * forces. Kept on this device (localStorage) like the chosen view; a bad or old value falls back to the default.
 */
import { DEFAULT_FORCES, type Forces } from '../core/cloudLayout'
import type { GraphOptions } from '../core/links'
import type { ItemType } from '../core/types'

/**
 * `neon`: a calm dark sky, thin grey lines and small vivid dots, with white hubs and quiet grey leaves, like Obsidian's graph.
 * `stars`: small crisp dots with bright hubs and faint lines on a galaxy backdrop, like a star map.
 * `glow`: soft glowing orbs and region haze.
 */
export type GraphStyle = 'neon' | 'stars' | 'glow'
const STYLES: readonly GraphStyle[] = ['neon', 'stars', 'glow']

export interface GraphDisplay {
  style: GraphStyle
  /** Arrowheads on [[links]], pointing at the note being linked to. */
  arrows: boolean
  /** -1..1: below 0 names show sooner as you zoom in, above 0 they wait until you are closer. */
  textFade: number
  /** Multiplies every star's size. */
  nodeSize: number
  /** Multiplies every line's width. */
  linkWidth: number
}

/** Stars matching `query` (the same search as the graph's search box) are drawn in `color`. First group wins. */
export interface GraphGroup { id: string; query: string; color: string }

/**
 * Which notes the graph shows, like Obsidian's Filters: a search that keeps matching notes and their neighbours,
 * tags as stars, attachments (PDFs and files), only notes that exist (no stars for [[links]] not written yet),
 * orphans (notes with no connections) and, Mindvault's own, a hub star per folder.
 */
export interface GraphFilters { search: string; tags: boolean; attachments: boolean; existingOnly: boolean; orphans: boolean; folders: boolean }

export interface GraphPrefs { filters: GraphFilters; display: GraphDisplay; forces: Forces; groups: GraphGroup[] }

export const DEFAULT_DISPLAY: GraphDisplay = { style: 'neon', arrows: false, textFade: 0, nodeSize: 1, linkWidth: 1 }
export const DEFAULT_FILTERS: GraphFilters = { search: '', tags: false, attachments: true, existingOnly: true, orphans: true, folders: false }
export const DEFAULT_PREFS: GraphPrefs = { filters: DEFAULT_FILTERS, display: DEFAULT_DISPLAY, forces: DEFAULT_FORCES, groups: [] }
const MAX_SEARCH = 200

/** Slider ranges; the panel and the loader share them so a stored value can never leave the range. */
export const RANGES = {
  textFade: { min: -1, max: 1, step: 0.05 },
  nodeSize: { min: 0.4, max: 2.5, step: 0.05 },
  linkWidth: { min: 0.3, max: 3, step: 0.05 },
  center: { min: 0, max: 3, step: 0.05 },
  repel: { min: 0.2, max: 3, step: 0.05 },
  link: { min: 0, max: 3, step: 0.05 },
  distance: { min: 0.3, max: 3, step: 0.05 },
} as const

/** Colours offered to each new group in turn: the design system's accents, readable on the dark sky. */
export const GROUP_COLORS = ['#3d91ff', '#45fda1', '#ff5365', '#ffb547', '#b98cff', '#55b9fc', '#fb6579', '#d3e1ee']

const KEY = 'mv.graph.prefs'
/** Version of the stored prefs. Before 2 there was no neon style, and `stars` was simply the default. */
const PREFS_VERSION = 2
const MAX_GROUPS = 12
const HEX = /^#[0-9a-f]{6}$/i

const clamp = (v: unknown, r: { min: number; max: number }, fallback: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(r.max, Math.max(r.min, v)) : fallback

/** Turn whatever was stored into valid prefs, value by value. */
export function cleanPrefs(raw: unknown): GraphPrefs {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const d = (o.display && typeof o.display === 'object' ? o.display : {}) as Record<string, unknown>
  const f = (o.forces && typeof o.forces === 'object' ? o.forces : {}) as Record<string, unknown>
  const groups = Array.isArray(o.groups) ? o.groups : []
  const fl = (o.filters && typeof o.filters === 'object' ? o.filters : {}) as Record<string, unknown>
  const bool = (v: unknown, fallback: boolean) => (typeof v === 'boolean' ? v : fallback)
  return {
    filters: {
      search: typeof fl.search === 'string' ? fl.search.slice(0, MAX_SEARCH) : DEFAULT_FILTERS.search,
      tags: bool(fl.tags, DEFAULT_FILTERS.tags),
      attachments: bool(fl.attachments, DEFAULT_FILTERS.attachments),
      existingOnly: bool(fl.existingOnly, DEFAULT_FILTERS.existingOnly),
      orphans: bool(fl.orphans, DEFAULT_FILTERS.orphans),
      folders: bool(fl.folders, DEFAULT_FILTERS.folders),
    },
    display: {
      style: cleanStyle(d.style, o.v === PREFS_VERSION),
      arrows: d.arrows === true,
      textFade: clamp(d.textFade, RANGES.textFade, DEFAULT_DISPLAY.textFade),
      nodeSize: clamp(d.nodeSize, RANGES.nodeSize, DEFAULT_DISPLAY.nodeSize),
      linkWidth: clamp(d.linkWidth, RANGES.linkWidth, DEFAULT_DISPLAY.linkWidth),
    },
    forces: {
      center: clamp(f.center, RANGES.center, DEFAULT_FORCES.center),
      repel: clamp(f.repel, RANGES.repel, DEFAULT_FORCES.repel),
      link: clamp(f.link, RANGES.link, DEFAULT_FORCES.link),
      distance: clamp(f.distance, RANGES.distance, DEFAULT_FORCES.distance),
    },
    groups: groups
      .filter((g): g is Record<string, unknown> => !!g && typeof g === 'object')
      .filter((g) => typeof g.id === 'string' && typeof g.query === 'string' && typeof g.color === 'string' && HEX.test(g.color))
      .slice(0, MAX_GROUPS)
      .map((g) => ({ id: g.id as string, query: (g.query as string).slice(0, 120), color: (g.color as string).toLowerCase() })),
  }
}

function cleanStyle(raw: unknown, current: boolean): GraphStyle {
  const style = STYLES.find((s) => s === raw) ?? DEFAULT_DISPLAY.style
  // Older prefs stored `stars` because it was the default, not a choice: they get the new default.
  return !current && style === 'stars' ? DEFAULT_DISPLAY.style : style
}

export function loadPrefs(): GraphPrefs {
  try {
    const s = localStorage.getItem(KEY)
    return s ? cleanPrefs(JSON.parse(s)) : DEFAULT_PREFS
  } catch {
    return DEFAULT_PREFS
  }
}

export function savePrefs(p: GraphPrefs) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...p, v: PREFS_VERSION }))
  } catch {
    /* private mode or full storage: the settings last for this visit */
  }
}

export function newGroup(existing: GraphGroup[], query = ''): GraphGroup {
  const used = new Set(existing.map((g) => g.color))
  const color = GROUP_COLORS.find((c) => !used.has(c)) ?? GROUP_COLORS[existing.length % GROUP_COLORS.length]
  return { id: `g${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`, query, color }
}

export const canAddGroup = (groups: GraphGroup[]) => groups.length < MAX_GROUPS

/** Obsidian's "Restore default settings": filters, display and forces back to their defaults; colour groups stay. */
export const restoreDefaults = (p: GraphPrefs): GraphPrefs => ({ ...DEFAULT_PREFS, groups: p.groups })

/** Kinds of item Obsidian would call attachments: anything that is not a note you write. */
const ATTACHMENTS: readonly ItemType[] = ['pdf', 'file']
const ALL_TYPES = 5

/** The graph options for the filters and the kind chips (`types`); undefined types means every kind. */
export function graphOptionsOf(f: GraphFilters, types: ReadonlySet<ItemType>): GraphOptions {
  const shown = new Set([...types].filter((t) => f.attachments || !ATTACHMENTS.includes(t)))
  return {
    showTags: f.tags,
    showFolders: f.folders,
    showGhosts: !f.existingOnly,
    hideOrphans: !f.orphans,
    filter: f.search,
    types: shown.size === ALL_TYPES ? undefined : shown,
  }
}
