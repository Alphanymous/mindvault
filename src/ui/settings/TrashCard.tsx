import { useEffect, useState } from 'react'
import { TRASH_DAYS, type TrashEntry } from '../../core/history'
import { deleteForever, listTrash, restoreFromTrash } from '../../data/store'
import { Icon } from '../Icon'
import { href } from '../router'
import { toast } from '../toast'
import { TYPE_META } from '../util'
import { Section } from './parts'

const DAY = 24 * 60 * 60 * 1000

function daysLeft(e: TrashEntry, now: number): string {
  const left = Math.max(0, Math.ceil((e.deletedAt + TRASH_DAYS * DAY - now) / DAY))
  return left <= 1 ? 'goes tomorrow' : `${left} days left`
}

/** Settings → Data: items deleted on this device (or deleted elsewhere and synced here), for TRASH_DAYS days. */
export function TrashCard() {
  const [entries, setEntries] = useState<TrashEntry[] | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let live = true
    const load = () => void listTrash().then((l) => live && setEntries(l))
    load()
    window.addEventListener('mv:trash-changed', load)
    return () => {
      live = false
      window.removeEventListener('mv:trash-changed', load)
    }
  }, [])

  if (!entries) return null
  const now = Date.now()

  const restore = async (e: TrashEntry) => {
    const back = await restoreFromTrash(e.id)
    if (back) toast(`Restored “${back.title}”`, 'ok', { label: 'Open', href: href({ name: 'item', id: back.id }) })
  }

  const empty = async () => {
    if (!confirm(`Delete ${entries.length} item${entries.length === 1 ? '' : 's'} in the Trash for good? This can’t be undone.`)) return
    setBusy(true)
    try {
      await deleteForever(entries.map((e) => e.id))
      toast('Trash emptied')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Section icon="trash" title={`Trash${entries.length ? ` (${entries.length})` : ''}`}>
      <p className="muted">
        Deleted items stay here for {TRASH_DAYS} days on this device, with their files, then go for good. Items deleted on another device
        land here too once they sync.
      </p>
      {entries.length === 0 ? (
        <p className="muted small">The Trash is empty.</p>
      ) : (
        <>
          <ul className="trash-list">
            {entries.map((e) => (
              <li key={e.id}>
                <Icon name={TYPE_META[e.item.type]?.icon ?? 'note'} size={16} />
                <span className="trash-title">
                  {e.item.title || 'Untitled'}
                  <small className="muted"> {new Date(e.deletedAt).toLocaleDateString()} · {daysLeft(e, now)}</small>
                </span>
                <button className="btn small" onClick={() => void restore(e)}>Restore</button>
              </li>
            ))}
          </ul>
          <div className="row">
            <button className="btn danger-btn" disabled={busy} onClick={() => void empty()}>Empty Trash…</button>
          </div>
        </>
      )}
    </Section>
  )
}
