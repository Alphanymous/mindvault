import { useState } from 'react'
import { backupDue, lastBackupText } from '../core/backupSchedule'
import { autoBackupApi, backUpNow, snoozeBackup, useBackupState } from '../data/autoBackup'
import { Icon } from './Icon'
import { toast } from './toast'

/**
 * Home: a reminder to back up when the last backup is a week old. Not shown in the desktop app, which backs up
 * by itself (data/autoBackup runAutoBackup).
 */
export function BackupNudge({ items }: { items: number }) {
  const state = useBackupState()
  const [busy, setBusy] = useState(false)
  if (autoBackupApi() || !backupDue(state, items, Date.now())) return null

  const backUp = async () => {
    setBusy(true)
    try {
      const b = await backUpNow()
      if (b) toast(`Backup saved: ${b.items} items.`)
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Backup failed', 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="backup-nudge panel" aria-label="Backup reminder">
      <Icon name="download" size={18} />
      <p>
        <b>{state.lastAt ? `Last backup: ${lastBackupText(state.lastAt, Date.now())}.` : 'No backup yet on this device.'}</b>{' '}
        <span className="muted">Sync copies deletions and edits to every device, so it can’t bring back a mistake. A backup file can.</span>
      </p>
      <div className="row">
        <button className="btn primary" disabled={busy} onClick={() => void backUp()}>{busy ? 'Saving…' : 'Back up now'}</button>
        <button className="btn ghost" onClick={() => snoozeBackup()}>Later</button>
      </div>
    </section>
  )
}
