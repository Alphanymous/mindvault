import { describe, expect, it } from 'vitest'
import { backupDue, backupFileName, lastBackupText, snoozeUntil } from './backupSchedule'

const DAY = 24 * 60 * 60 * 1000
const now = 1_000 * DAY

describe('backupDue', () => {
  it('is due when there has never been a backup, once the vault has something to lose', () => {
    expect(backupDue({ lastAt: null, snoozedUntil: null }, 5, now)).toBe(true)
    expect(backupDue({ lastAt: null, snoozedUntil: null }, 4, now)).toBe(false)
  })

  it('is due a week after the last backup', () => {
    expect(backupDue({ lastAt: now - 6 * DAY, snoozedUntil: null }, 50, now)).toBe(false)
    expect(backupDue({ lastAt: now - 7 * DAY, snoozedUntil: null }, 50, now)).toBe(true)
  })

  it('stays quiet while snoozed, and comes back after', () => {
    const s = { lastAt: null, snoozedUntil: snoozeUntil(now) }
    expect(backupDue(s, 50, now + 2 * DAY)).toBe(false)
    expect(backupDue(s, 50, now + 3 * DAY)).toBe(true)
  })
})

describe('backup text', () => {
  it('says when the last backup was', () => {
    expect(lastBackupText(null, now)).toBe('never')
    expect(lastBackupText(now - 1000, now)).toBe('today')
    expect(lastBackupText(now - DAY, now)).toBe('yesterday')
    expect(lastBackupText(now - 9 * DAY - 5, now)).toBe('9 days ago')
  })

  it('names files by date', () => {
    expect(backupFileName(Date.UTC(2026, 11, 17, 9))).toBe('mindvault-backup-2026-12-17.json')
  })
})
