/**
 * Trash and version history. Both are kept per device and never synced: sync still sends deletions and edits as
 * before, and every device keeps its own way back.
 */
import { blobRefs } from './images'
import type { Item } from './types'

/** A deleted item as it was just before deletion, with its text and files. */
export interface TrashEntry {
  id: string
  item: Item
  deletedAt: number
}

export const TRASH_DAYS = 30
const DAY = 24 * 60 * 60 * 1000

/** Ids of entries older than the keep period. */
export function expiredTrash(entries: readonly TrashEntry[], now: number, days = TRASH_DAYS): string[] {
  return entries.filter((e) => now - e.deletedAt > days * DAY).map((e) => e.id)
}

/**
 * Stored files that can be freed when `leaving` trash entries go for good: files they used that no live item and
 * no remaining trash entry still uses.
 */
export function freeableFiles(leaving: readonly Item[], items: readonly Item[], remainingTrash: readonly Item[]): string[] {
  const used = new Set([...items.filter((i) => !i.deleted), ...remainingTrash].flatMap(blobRefs))
  return [...new Set(leaving.flatMap(blobRefs))].filter((ref) => !used.has(ref))
}

/** An earlier title and text of a note. `at` is when that text was written. */
export interface Version {
  title: string
  content: string
  at: number
  /** When the copy was taken; used to keep one version per stretch of editing. */
  savedAt: number
}

export const MAX_VERSIONS = 20
/** One version per stretch of editing: autosave on every keystroke must not fill the history. */
export const VERSION_GAP_MS = 10 * 60 * 1000

/**
 * The history after an edit, newest first. `before` is the item as it was before the edit.
 * `force` keeps a copy even right after another one (text about to be replaced by sync, or by restoring a version).
 */
export function addVersion(list: readonly Version[], before: Pick<Item, 'title' | 'content' | 'updatedAt'>, now: number, force = false): readonly Version[] {
  if (!before.content.trim() && !before.title.trim()) return list
  const newest = list[0]
  if (newest && newest.title === before.title && newest.content === before.content) return list
  if (!force && newest && now - newest.savedAt < VERSION_GAP_MS) return list
  return [{ title: before.title, content: before.content, at: before.updatedAt, savedAt: now }, ...list].slice(0, MAX_VERSIONS)
}

/** Whether a change replaces what the note says (and so is worth a version). */
export function changesText(before: Pick<Item, 'title' | 'content'>, after: Pick<Item, 'title' | 'content'>): boolean {
  return before.title !== after.title || before.content !== after.content
}
