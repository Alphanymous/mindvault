/**
 * What the graph's settings panel controls beyond filters: colour groups, how the graph is drawn, and the layout's
 * forces. Kept on this device (localStorage) like the chosen view; a bad or old value falls back to the default.
 */
import { DEFAULT_FORCES, type Forces } from '../core/cloudLayout'

/** `stars`: small crisp dots with bright hubs and faint lines, like a star map. `glow`: soft glowing orbs and region haze. */
export type GraphStyle = 'stars' | 'glow'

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

export interface GraphPrefs { display: GraphDisplay; forces: Forces; groups: GraphGroup[] }

export const DEFAULT_DISPLAY: GraphDisplay = { style: 'stars', arrows: false, textFade: 0, nodeSize: 1, linkWidth: 1 }
export const DEFAULT_PREFS: GraphPrefs = { display: DEFAULT_DISPLAY, forces: DEFAULT_FORCES, groups: [] }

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
  return {
    display: {
      style: d.style === 'glow' ? 'glow' : 'stars',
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
    localStorage.setItem(KEY, JSON.stringify(p))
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
