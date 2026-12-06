/** Backup file format and restore planning. Pure: no storage, so it can be unit tested. */
import { isValidId, isValidItem } from '../sync/pairing'
import type { Item } from './types'

export const BACKUP_VERSION = 2

/** Pictures and files stored with the vault, as base64 so the backup is one JSON file. */
export interface BackupBlob {
  mime: string
  b64: string
}

export interface BackupFile {
  version: number
  exportedAt?: number
  items: Item[]
  blobs?: Record<string, BackupBlob>
}

/** Read a backup file's text. Throws a message meant for the user when it is not a Mindvault backup. */
export function parseBackup(text: string): { items: Item[]; blobs: Record<string, BackupBlob>; invalid: number } {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error('That file is not a Mindvault backup (it is not JSON).')
  }
  const file = data as Partial<BackupFile> | null
  if (!file || typeof file !== 'object' || !Array.isArray(file.items)) throw new Error('That file is not a Mindvault backup.')
  const items = file.items.filter(isValidItem)
  const blobs: Record<string, BackupBlob> = {}
  if (file.blobs && typeof file.blobs === 'object') {
    for (const [id, b] of Object.entries(file.blobs)) {
      if (isValidId(id) && b && typeof b.mime === 'string' && typeof b.b64 === 'string') blobs[id] = { mime: b.mime.slice(0, 200), b64: b.b64 }
    }
  }
  return { items, blobs, invalid: file.items.length - items.length }
}

export interface RestorePlan {
  /** Items to write, already stamped so they win over older copies on this and other devices. */
  write: Item[]
  /** Same as the backup already. */
  upToDate: number
  /** Edited here after the backup was made, so the newer text is kept. */
  keptNewer: number
}

const sameText = (a: Item, b: Item) => a.title === b.title && a.content === b.content && a.folder === b.folder && a.tags.join() === b.tags.join()

/**
 * What restoring a backup changes. Notes missing or deleted here come back; notes changed since the backup go
 * back to the backup's text unless they were edited after it. Restored notes get a fresh timestamp: sync is
 * last-writer-wins, so without it a deletion on another device would remove them again.
 */
export function planRestore(local: ReadonlyMap<string, Item>, backup: Item[], now: number): RestorePlan {
  const write: Item[] = []
  let upToDate = 0
  let keptNewer = 0
  for (const b of backup) {
    if (b.deleted) continue
    const l = local.get(b.id)
    if (l && !l.deleted) {
      if (sameText(l, b)) {
        upToDate++
        continue
      }
      if (l.updatedAt > b.updatedAt) {
        keptNewer++
        continue
      }
    }
    write.push({ ...b, deleted: undefined, updatedAt: Math.max(now, (l?.updatedAt ?? 0) + 1) })
  }
  return { write, upToDate, keptNewer }
}

/** Short summary of a restore for a toast. */
export function restoreMessage(plan: RestorePlan, pictures: number): string {
  const parts = [`Restored ${plan.write.length} item${plan.write.length === 1 ? '' : 's'}`]
  if (pictures) parts.push(`${pictures} picture${pictures === 1 ? '' : 's'} or file${pictures === 1 ? '' : 's'}`)
  if (plan.upToDate) parts.push(`${plan.upToDate} already up to date`)
  if (plan.keptNewer) parts.push(`${plan.keptNewer} kept because you edited them after the backup`)
  return parts.join(', ') + '.'
}
