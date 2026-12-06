import { useMemo, useState } from 'react'
import { duplicateCount, planTidy } from '../../core/tidy'
import { useAppState } from '../../data/store'
import { applyTidy, type TidyChoice } from '../../data/tidy'
import { toast } from '../toast'
import { Section } from './parts'

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** Settings → Data: clean up duplicates, noisy tags, unformatted notes and catch-all folders in one go. */
export function TidyCard() {
  const { items } = useAppState()
  const plan = useMemo(() => planTidy(items), [items])
  const [choice, setChoice] = useState<TidyChoice>({ duplicates: true, tags: false, format: false, refile: true })
  const [busy, setBusy] = useState(false)

  const dups = duplicateCount(plan)
  const rows: { key: keyof TidyChoice; count: number; label: string; detail: string }[] = [
    { key: 'duplicates', count: dups, label: `Remove ${plural(dups, 'duplicate')}`, detail: 'Notes, prompts and clips with the same title and text. The best copy stays. Files and PDFs are never touched.' },
    {
      key: 'tags',
      count: plan.removedTags.length,
      label: `Drop ${plural(plan.removedTags.length, 'one-off tag')}`,
      detail: `Tags used by a single item and not written in its text, including ones you added by hand${plan.removedTags.length ? `: ${plan.removedTags.slice(0, 8).map((t) => `#${t}`).join(' ')}${plan.removedTags.length > 8 ? ' …' : ''}` : ''}.`,
    },
    { key: 'format', count: plan.formatted.size, label: `Format ${plural(plan.formatted.size, 'plain note')}`, detail: 'Adds a title, headings and lists to notes saved as plain text. Lines you broke on purpose (poems, addresses) may be joined.' },
    { key: 'refile', count: plan.refile.size, label: `File ${plural(plan.refile.size, 'item')} into topics`, detail: 'Moves items out of Notes, Reading, Documents and Files when their topic is clear.' },
  ]
  const todo = rows.filter((r) => r.count > 0)
  const chosen = todo.filter((r) => choice[r.key])

  const run = async () => {
    setBusy(true)
    try {
      const n = await applyTidy(plan, choice)
      toast(`Tidied ${plural(n, 'item')}. Your other devices get the changes at their next sync.`)
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Tidy up failed', 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Section icon="sparkle" title="Tidy up">
      {todo.length === 0 ? (
        <p className="muted">Your vault is tidy: no duplicates, stray tags or unformatted notes.</p>
      ) : (
        <>
          <p className="muted">Cleans up what makes the vault noisy. Removed duplicates can’t be brought back, so export a backup first if you are unsure.</p>
          <div className="tidy-list">
            {todo.map((r) => (
              <label key={r.key} className="switch tidy-row">
                <input type="checkbox" checked={choice[r.key]} onChange={(e) => setChoice({ ...choice, [r.key]: e.target.checked })} />
                <span className="track" />
                <span>
                  {r.label}
                  <small className="muted"> {r.detail}</small>
                </span>
              </label>
            ))}
          </div>
          <div className="row">
            <button className="btn primary" disabled={busy || chosen.length === 0} onClick={() => void run()}>
              {busy ? 'Tidying…' : 'Tidy up'}
            </button>
          </div>
        </>
      )}
    </Section>
  )
}
