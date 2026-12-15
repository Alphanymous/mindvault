import { useRef, useState } from 'react'
import { appendLog, linkFirstMention, linkedReferences, unlinkedMentions, wordCount, type Mention } from '../core/daily'
import type { LinkIndex } from '../core/links'
import type { Item } from '../core/types'
import { updateItem } from '../data/store'
import { Icon } from './Icon'
import { href } from './router'
import { toast } from './toast'
import { useDictation } from './useDictation'
import { TYPE_META } from './util'

const LIST_MAX = 12

/** Wrap the selection in `before`/`after` (or insert them at the cursor) and keep the cursor sensible. */
function wrap(el: HTMLTextAreaElement, before: string, after = '', placeholder = ''): string {
  const { selectionStart: a, selectionEnd: b, value } = el
  const inner = value.slice(a, b) || placeholder
  const next = value.slice(0, a) + before + inner + after + value.slice(b)
  requestAnimationFrame(() => {
    el.focus()
    el.setSelectionRange(a + before.length, a + before.length + inner.length)
  })
  return next
}

/** The quick log: write a thought, it is added to the day's note under Log with the time. */
export function DailyCapture({ onCommit }: { onCommit(change: (content: string) => string): Promise<void> }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const box = useRef<HTMLTextAreaElement>(null)
  const voice = useDictation((chunk) => setText((t) => (t && !/\s$/.test(t) ? t + ' ' : t) + chunk))
  const commit = async () => {
    if (!text.trim() || busy) return
    setBusy(true)
    const time = new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
    const entry = text
    await onCommit((c) => appendLog(c, time, entry))
    setText('')
    setBusy(false)
  }
  const tool = (before: string, after = '', placeholder = '') => {
    if (box.current) setText(wrap(box.current, before, after, placeholder))
  }
  return (
    <div className="quick-log">
      <div className="quick-log-head">
        <span className="caps green"><i aria-hidden="true" /> Spontaneous Capture</span>
        <span className="mono muted small">{text.trim() ? `${wordCount(text)} words` : 'Markdown'}</span>
      </div>
      <textarea
        ref={box}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void commit() } }}
        rows={3}
        placeholder="Log an atomic flash of insight, drop a [[wikilink]], or synthesize a realization…"
        aria-label="Spontaneous capture for this day"
      />
      {voice.listening && <p className="mono small muted" aria-live="polite">{voice.interim || 'Listening…'}</p>}
      {voice.error && <p className="small" role="alert">{voice.error}</p>}
      <div className="quick-log-bar">
        <div className="quick-log-tools lib-filters" role="toolbar" aria-label="Formatting">
          <button className="icon-btn" onClick={() => tool('**', '**', 'bold')} aria-label="Bold" title="Bold"><Icon name="bold" size={16} /></button>
          <button className="icon-btn" onClick={() => tool('> ')} aria-label="Quote" title="Quote"><Icon name="words" size={16} /></button>
          <button className="tool-word mono" onClick={() => tool('[[', ']]', 'Note')} aria-label="Link to a note" title="Link to a note"><Icon name="link" size={14} /> [[ ]]</button>
          <button className="icon-btn" onClick={() => tool('#', '', 'tag')} aria-label="Tag" title="Tag"><Icon name="hash" size={16} /></button>
          {voice.supported && (
            <button className={`icon-btn ${voice.listening ? 'on' : ''}`} onClick={voice.listening ? voice.stop : voice.start} aria-pressed={voice.listening} aria-label={voice.listening ? 'Stop dictating' : 'Dictate'} title={voice.listening ? 'Stop dictating' : 'Dictate'}>
              <Icon name="mic" size={16} />
            </button>
          )}
        </div>
        <button className="btn primary small" onClick={() => void commit()} disabled={!text.trim() || busy} title="Add to the day (Ctrl+Enter)">
          <Icon name="arrow" size={14} /> Commit
        </button>
      </div>
    </div>
  )
}

/** Notes linking to the day, and notes that name it without a link yet (one tap links them). */
export function SynapseExplorer({ daily, items, index }: { daily: Item; items: Item[]; index: LinkIndex }) {
  const [tab, setTab] = useState<'linked' | 'unlinked'>('linked')
  const linked = linkedReferences(items, daily, index)
  const unlinked = unlinkedMentions(items, daily, index)
  const list = tab === 'linked' ? linked : unlinked
  const link = async (m: Mention) => {
    const content = linkFirstMention(m.item.content, daily.title)
    if (content === m.item.content) return
    try {
      await updateItem(m.item.id, { content })
      toast(`Linked “${m.item.title}” to this day`)
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not link the note', 'error')
    }
  }
  return (
    <section className="synapse">
      <div className="daily-sub">
        <h2><Icon name="graph" size={15} /> Synapse Explorer</h2>
        <span className="count-chip mono">{linked.length} connected</span>
      </div>
      <div className="gs-seg" role="tablist" aria-label="References">
        <button role="tab" aria-selected={tab === 'linked'} className={tab === 'linked' ? 'on' : ''} onClick={() => setTab('linked')}>Linked References ({linked.length})</button>
        <button role="tab" aria-selected={tab === 'unlinked'} className={tab === 'unlinked' ? 'on' : ''} onClick={() => setTab('unlinked')}>Unlinked Mentions ({unlinked.length})</button>
      </div>
      {list.length === 0 ? (
        <p className="muted small">
          {tab === 'linked' ? `No note links to [[${daily.title}]] yet.` : `No note mentions “${daily.title}” without linking it.`}
        </p>
      ) : (
        <ul className="ref-list">
          {list.slice(0, LIST_MAX).map((m) => (
            <li key={m.item.id} data-type={m.item.type}>
              <a href={href({ name: 'item', id: m.item.id })}>
                <span className="ref-head">
                  <Icon name={TYPE_META[m.item.type].icon} size={14} />
                  <b>[[{m.item.title}]]</b>
                  <small className="mono">{new Date(m.item.updatedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</small>
                </span>
                <span className="ref-snippet">{m.snippet}</span>
              </a>
              {tab === 'unlinked' && <button className="link-note" onClick={() => void link(m)}><Icon name="plus" size={13} /> Link Note</button>}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
