/** When a backup is due. Sync is not a backup: it copies deletions and bad edits to every device. */

export const BACKUP_EVERY_DAYS = 7
/** "Later" on the reminder hides it for this long. */
export const BACKUP_SNOOZE_DAYS = 3
/** A vault this small has little to lose; no reminder yet. */
export const BACKUP_MIN_ITEMS = 5
const DAY = 24 * 60 * 60 * 1000

export interface BackupState {
  /** When a backup was last saved on this device. */
  lastAt: number | null
  /** The reminder stays hidden until then. */
  snoozedUntil: number | null
}

export function backupDue(s: BackupState, items: number, now: number, everyDays = BACKUP_EVERY_DAYS): boolean {
  if (items < BACKUP_MIN_ITEMS) return false
  if (s.snoozedUntil && now < s.snoozedUntil) return false
  return s.lastAt === null || now - s.lastAt >= everyDays * DAY
}

export function snoozeUntil(now: number): number {
  return now + BACKUP_SNOOZE_DAYS * DAY
}

/** "today", "yesterday", "9 days ago", or "never". */
export function lastBackupText(lastAt: number | null, now: number): string {
  if (lastAt === null) return 'never'
  const days = Math.floor((now - lastAt) / DAY)
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`
}

/** File name for a backup made at `now`, sortable by date. */
export function backupFileName(now: number): string {
  return `mindvault-backup-${new Date(now).toISOString().slice(0, 10)}.json`
}
