import { useEffect, useState } from 'react'
import type { Version } from '../../core/history'
import type { Item } from '../../core/types'
import { listVersions, restoreVersion } from '../../data/store'
import { toast } from '../toast'

function when(at: number): string {
  const d = new Date(at)
  const today = new Date()
  const sameDay = d.toDateString() === today.toDateString()
  return sameDay
    ? `Today ${d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`
    : d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

const wordCount = (s: string) => (s.match(/\S+/g) ?? []).length

/** Earlier versions of a note on this device: look at one, put it back. Restoring keeps the current text as a version. */
export function VersionsPanel({ item, onRestored }: { item: Item; onRestored(v: Pick<Version, 'title' | 'content'>): void }) {
  const [list, setList] = useState<readonly Version[]>([])

  useEffect(() => {
    let live = true
    const load = () => void listVersions(item.id).then((l) => live && setList(l))
    load()
    const onChange = (e: Event) => {
      if ((e as CustomEvent<string>).detail === item.id) load()
    }
    window.addEventListener('mv:versions-changed', onChange)
    return () => {
      live = false
      window.removeEventListener('mv:versions-changed', onChange)
    }
  }, [item.id])

  if (!list.length) return null

  const restore = async (v: Version) => {
    await restoreVersion(item.id, v)
    onRestored(v)
    toast(`Restored the version from ${when(v.at)}. The text it replaced is kept in Earlier versions.`)
  }

  return (
    <section className="panel versions">
      <h2>Earlier versions ({list.length})</h2>
      <ul className="mini-list">
        {list.map((v) => (
          <li key={v.savedAt}>
            <details>
              <summary>
                {when(v.at)} · {wordCount(v.content)} words{v.title !== item.title ? ` · “${v.title}”` : ''}
              </summary>
              <pre className="version-text">{v.content.length > 6000 ? `${v.content.slice(0, 6000)}\n…` : v.content}</pre>
              <button className="btn small" onClick={() => void restore(v)}>Restore this version</button>
            </details>
          </li>
        ))}
      </ul>
    </section>
  )
}
