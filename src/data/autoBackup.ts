/**
 * Scheduled backups. The desktop app writes one silently each week to Documents/Mindvault backups and keeps the
 * newest few. A browser or the Android app can't save a file without a tap, so there Home shows a reminder.
 */
import { useEffect, useState } from 'react'
import { backupDue, backupFileName, snoozeUntil, type BackupState } from '../core/backupSchedule'
import { buildBackup, saveTextFile } from './backup'
import { liveItems } from './store'

const LAST_KEY = 'mv.backup.last'
const SNOOZE_KEY = 'mv.backup.snooze'

function read(key: string): number | null {
  try {
    return Number(localStorage.getItem(key)) || null
  } catch {
    return null
  }
}
function write(key: string, value: number) {
  try {
    localStorage.setItem(key, String(value))
  } catch {
    /* ignore */
  }
  window.dispatchEvent(new Event('mv:backup-changed'))
}

export function backupState(): BackupState {
  return { lastAt: read(LAST_KEY), snoozedUntil: read(SNOOZE_KEY) }
}
export const markBackedUp = (now = Date.now()) => write(LAST_KEY, now)
export const snoozeBackup = (now = Date.now()) => write(SNOOZE_KEY, snoozeUntil(now))

export const autoBackupApi = () => window.mindvault?.backup

/** Re-renders when a backup is made or the reminder snoozed. */
export function useBackupState(): BackupState {
  const [s, setS] = useState(backupState)
  useEffect(() => {
    const on = () => setS(backupState())
    window.addEventListener('mv:backup-changed', on)
    window.addEventListener('storage', on)
    return () => {
      window.removeEventListener('mv:backup-changed', on)
      window.removeEventListener('storage', on)
    }
  }, [])
  return s
}

/** Save a backup the way this platform can (file download / Save to screen). Returns the summary, or null if cancelled. */
export async function backUpNow() {
  const b = await buildBackup()
  const saved = await saveTextFile(backupFileName(Date.now()), 'application/json', b.text)
  if (!saved) return null
  markBackedUp()
  return b
}

let running: Promise<string | null> | null = null

/**
 * Desktop app only: write a backup to the backups folder when one is due. Returns where it went, or null when none
 * was needed. Ignores the reminder snooze, which only hides the Home card.
 */
export function runAutoBackup(now = Date.now()): Promise<string | null> {
  const api = autoBackupApi()
  if (!api) return Promise.resolve(null)
  running ??= (async () => {
    if (!backupDue({ ...backupState(), snoozedUntil: null }, liveItems().length, now)) return null
    const b = await buildBackup()
    const path = await api.write(backupFileName(now), b.text)
    markBackedUp(now)
    return path
  })().finally(() => {
    running = null
  })
  return running
}
