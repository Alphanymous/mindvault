/**
 * The numbers on the Home dashboard: how big the vault is, how well it is linked, what came in today, which notes
 * are still on their own. Pure, so it is easy to test; pass live items.
 */
import { buildLinkIndex, type LinkIndex } from './links'
import type { Item } from './types'

const DAY = 24 * 60 * 60 * 1000

export interface VaultPulse {
  notes: number
  addedThisWeek: number
  /** Distinct links between two notes, counted once whichever way they point. */
  links: number
  /** Links per note, one decimal place. */
  avgLinks: number
  capturedToday: number
  /** Notes with no links in or out, newest first. */
  unlinked: Item[]
  /** Share of notes with at least one link, 0–100. */
  linkedPct: number
  index: LinkIndex
}

function startOfDay(now: number): number {
  const d = new Date(now)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

export function vaultPulse(live: Item[], now = Date.now()): VaultPulse {
  const index = buildLinkIndex(live)
  const pairs = new Set<string>()
  for (const [from, outs] of index.outgoing) for (const to of outs) pairs.add(from < to ? `${from}|${to}` : `${to}|${from}`)

  const linked = (i: Item) => (index.outgoing.get(i.id)?.length ?? 0) + (index.backlinks.get(i.id)?.length ?? 0) > 0
  const unlinked = live.filter((i) => !linked(i)).sort((a, b) => b.createdAt - a.createdAt)

  const notes = live.length
  return {
    notes,
    addedThisWeek: live.filter((i) => i.createdAt >= now - 7 * DAY).length,
    links: pairs.size,
    avgLinks: notes ? Math.round((pairs.size * 2 / notes) * 10) / 10 : 0,
    capturedToday: live.filter((i) => i.createdAt >= startOfDay(now)).length,
    unlinked,
    linkedPct: notes ? Math.round(((notes - unlinked.length) / notes) * 100) : 0,
    index,
  }
}

/** How many notes an item is linked with, both directions, each counted once. */
export function linkCount(index: LinkIndex, id: string): number {
  return new Set([...(index.outgoing.get(id) ?? []), ...(index.backlinks.get(id) ?? [])]).size
}
