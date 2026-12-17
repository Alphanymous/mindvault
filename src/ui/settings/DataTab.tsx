import { useEffect, useRef, useState } from 'react'
import { lastBackupText } from '../../core/backupSchedule'
import { autoBackupApi, backUpNow, useBackupState } from '../../data/autoBackup'
import { restoreBackup } from '../../data/backup'
import { itemsDb } from '../../data/db'
import { PROTECTION_TEXT, storageProtection, type StorageProtection } from '../../data/persist'
import { addSampleNotes } from '../../data/sample'
import { useAppState } from '../../data/store'
import { Icon } from '../Icon'
import { toast } from '../toast'
import { formatBytes } from '../util'
import { Section } from './parts'
import { TidyCard } from './TidyCard'
import { TrashCard } from './TrashCard'

export function DataTab() {
  const { items } = useAppState()
  const live = items.filter((i) => !i.deleted)
  const importRef = useRef<HTMLInputElement>(null)
  const [usage, setUsage] = useState<{ used?: number; quota?: number }>({})
  useEffect(() => {
    void navigator.storage?.estimate?.().then((e) => setUsage({ used: e.usage, quota: e.quota }))
  }, [items.length])
  const [protection, setProtection] = useState<StorageProtection | null>(null)
  useEffect(() => {
    void storageProtection().then(setProtection)
  }, [])

  const counts = (['note', 'pdf', 'web', 'prompt', 'file'] as const).map((t) => [t, live.filter((i) => i.type === t).length] as const)

  const [busy, setBusy] = useState<'export' | 'import' | null>(null)
  const backup = useBackupState()
  const desktop = autoBackupApi()
  const [backupDir, setBackupDir] = useState<string | null>(null)
  useEffect(() => {
    void desktop?.folder().then(setBackupDir)
  }, [desktop])

  const exportJson = async () => {
    setBusy('export')
    try {
      const b = await backUpNow()
      if (!b) return
      const files = b.blobs ? ` and ${b.blobs} picture${b.blobs === 1 ? '' : 's'} or file${b.blobs === 1 ? '' : 's'}` : ''
      const left = b.skippedBlobs ? ` ${b.skippedBlobs} large file${b.skippedBlobs === 1 ? ' was' : 's were'} left out (sync keeps them).` : ''
      toast(`Backup saved: ${b.items} items${files}.${left}`, b.skippedBlobs ? 'warn' : 'ok')
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Export failed', 'error')
    } finally {
      setBusy(null)
    }
  }

  const importJson = async (file?: File) => {
    if (!file) return
    setBusy('import')
    try {
      toast(await restoreBackup(await file.text()))
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Import failed', 'error')
    } finally {
      setBusy(null)
    }
  }

  const wipe = async () => {
    const typed = prompt('This deletes every note, PDF and setting stored on THIS device (cloud and paired copies are not touched).\n\nType DELETE to confirm.')
    if (typed?.trim() !== 'DELETE') return
    await itemsDb.clear()
    localStorage.clear()
    location.reload()
  }

  return (
    <>
      <Section icon="library" title="Your vault">
        <p className="muted">
          {live.length} items on this device: {counts.filter(([, n]) => n).map(([t, n]) => `${n} ${t}${n === 1 ? '' : 's'}`).join(', ') || 'nothing yet'}.
          {usage.used ? ` Using ${formatBytes(usage.used)}${usage.quota ? ` of ${formatBytes(usage.quota)} available` : ''}.` : ''}
        </p>
        {protection && (
          <p className={protection === 'at-risk' ? 'storage-risk' : 'muted'} role={protection === 'at-risk' ? 'alert' : undefined}>
            {PROTECTION_TEXT[protection]}
          </p>
        )}
        {protection === 'at-risk' && (
          <div className="row">
            <button className="btn" onClick={() => void storageProtection(true).then(setProtection)}>Ask the browser to keep it</button>
          </div>
        )}
      </Section>

      <TidyCard />

      <TrashCard />

      <Section icon="download" title="Backup and restore">
        <p className="muted">A backup holds your notes, prompts, links, pictures and files (up to 40 MB of files; larger ones stay with sync). Importing brings back missing and deleted items and never overwrites an edit made after the backup.</p>
        <p className="muted">
          Last backup on this device: <b>{lastBackupText(backup.lastAt, Date.now())}</b>.{' '}
          {desktop
            ? <>A backup is saved by itself every week{backupDir ? <> to <span className="mono">{backupDir}</span></> : ''}, keeping the newest 8.</>
            : 'Home reminds you when the last one is a week old.'}
        </p>
        <div className="row">
          <button className="btn" disabled={!!busy} onClick={() => void exportJson()}><Icon name="download" size={16} /> {busy === 'export' ? 'Saving…' : 'Export backup'}</button>
          <button className="btn" disabled={!!busy} onClick={() => importRef.current?.click()}><Icon name="upload" size={16} /> {busy === 'import' ? 'Restoring…' : 'Import backup'}</button>
          {desktop && <button className="btn ghost" onClick={() => void desktop.open()}><Icon name="folder" size={16} /> Open backups folder</button>}
          <input ref={importRef} type="file" accept="application/json,.json,text/plain,application/octet-stream" hidden onChange={(e) => { void importJson(e.target.files?.[0]); e.target.value = '' }} />
        </div>
      </Section>

      <Section icon="sparkle" title="Try it out">
        <p className="muted">Adds a small connected set of notes, prompts and a web clip so you can see the graph, search and prompt shelf working.</p>
        <div className="row">
          <button className="btn" onClick={async () => { const n = await addSampleNotes(); toast(n ? 'Sample notes added' : 'The sample notes are already here') }}>Add sample notes</button>
        </div>
      </Section>

      <Section icon="trash" title="Danger zone">
        <p className="muted">Wipes this device only. Use it before handing the device to someone else.</p>
        <div className="row"><button className="btn danger-btn" onClick={() => void wipe()}>Delete everything on this device…</button></div>
      </Section>
    </>
  )
}
