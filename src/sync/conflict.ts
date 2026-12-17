/**
 * Edits made on two devices between syncs. Sync is last-writer-wins per item; on its own that silently drops
 * the older edit. Here the older edit is kept as a "conflict copy" next to the note instead.
 *
 * To tell "both sides changed" from "the other side is just newer", each device remembers, per place it syncs
 * with, the `updatedAt` both sides last agreed on for each item (its base). This lives on the device, outside
 * the items, because it differs per device and per sync target.
 */
import type { Item } from '../core/types'

/** Item id -> the `updatedAt` this device and one sync target last both held. */
export type SyncBase = Map<string, number>

/** Both sides moved past the version they last agreed on, to different versions. No base: no conflict. */
export function isConflict(localAt: number, remoteAt: number, baseAt: number | undefined): boolean {
  return baseAt !== undefined && localAt > baseAt && remoteAt > baseAt && localAt !== remoteAt
}

const sameText = (a: Item, b: Item) =>
  a.title === b.title && a.content === b.content && a.folder === b.folder && a.tags.join('\n') === b.tags.join('\n')

/**
 * The version that loses the id (the older one) and should be kept as a copy, or null when there is nothing to
 * keep: both edits came out the same, or the older change was a deletion (undoing a deletion loses no writing).
 */
export function conflictLoser(local: Item, remote: Item): Item | null {
  const loser = local.updatedAt > remote.updatedAt ? remote : local
  const winner = loser === local ? remote : local
  if (loser.deleted || (!winner.deleted && sameText(loser, winner))) return null
  return loser
}

const pad = (n: number) => String(n).padStart(2, '0')
const stamp = (t: number) => {
  const d = new Date(t)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}
/** Sync refuses titles over 500 characters (pairing.ts). */
const MAX_TITLE = 500

/** The losing version as a new item of its own, dated so it is easy to spot and compare. */
export function conflictCopy(loser: Item, id: string, now: number): Item {
  const suffix = ` (conflict copy ${stamp(now)})`
  const title = loser.title.slice(0, MAX_TITLE - suffix.length) + suffix
  return { ...loser, id, title, createdAt: now, updatedAt: now, pinned: false, deleted: undefined }
}

/** Remember that both sides now hold these versions. */
export function recordAgreed(base: SyncBase, items: Pick<Item, 'id' | 'updatedAt'>[]) {
  for (const i of items) base.set(i.id, i.updatedAt)
}

const BASE_PREFIX = 'mv.syncBase.'

/** The base for one sync target (Drive, a paired computer, a sync folder), kept on this device. */
export function loadBase(target: string): SyncBase {
  try {
    const raw = localStorage.getItem(BASE_PREFIX + target)
    const pairs = raw ? (JSON.parse(raw) as [string, number][]) : []
    return new Map(pairs.filter(([id, at]) => typeof id === 'string' && typeof at === 'number'))
  } catch {
    return new Map()
  }
}

export function saveBase(target: string, base: SyncBase) {
  try {
    localStorage.setItem(BASE_PREFIX + target, JSON.stringify([...base]))
  } catch {
    /* storage full or private mode: the next sync falls back to last-writer-wins for these items */
  }
}

/** Tell the app that conflict copies were made, so it can say so (App shows a toast linking to them). */
export function announceConflicts(copies: Item[]) {
  if (copies.length && typeof window !== 'undefined') window.dispatchEvent(new CustomEvent<Item[]>('mv:conflicts', { detail: copies }))
}
