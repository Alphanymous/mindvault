import { Fragment, useMemo, useRef, type ReactNode } from 'react'
import { applyCollection, BUILTIN_COLLECTIONS } from '../core/collections'
import { buildRegions } from '../core/clusters'
import { findDaily, isoDay, parseTasks, wordCount } from '../core/daily'
import { previewText } from '../core/graphQuery'
import { buildGraph, type LinkIndex } from '../core/links'
import { captureStreak, linkCount, vaultPulse } from '../core/vaultPulse'
import type { GraphNode, Item } from '../core/types'
import { useAppState } from '../data/store'
import { useUsage } from '../data/usage'
import { addSampleNotes } from '../data/sample'
import { newNote, newPrompt } from './commands'
import { GraphCanvas, type GraphHandle } from './GraphCanvas'
import { Icon } from './Icon'
import { go, href } from './router'
import { quickCopyPrompt, rankPrompts } from './promptActions'
import { toast } from './toast'
import { TYPE_META, hostOf, sortByRecent, timeAgo } from './util'

const ROWS = 5
/** Recent capture cards on the dashboard. */
const CARDS = 4
/** Links and tags shown on a capture card. */
const CARD_CHIPS = 2
/** Region chips above the graph preview. */
const REGIONS = 8
const FRESH = BUILTIN_COLLECTIONS.find((c) => c.id === 'new')!

function greeting(): string {
  const h = new Date().getHours()
  return h < 5 ? 'Still up?' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'
}

export function Home({ onSearch, onCapture }: { onSearch(): void; onCapture(): void }) {
  const { items } = useAppState()
  const usage = useUsage()
  const live = useMemo(() => items.filter((i) => !i.deleted), [items])
  const byId = useMemo(() => new Map(live.map((i) => [i.id, i])), [live])
  const seen = useMemo(() => new Set(usage.seen), [usage.seen])

  const fresh = useMemo(() => applyCollection(live, FRESH.query, { seen, now: Date.now() }), [live, seen])
  const latest = fresh.length ? fresh : sortByRecent(live)
  const recent = usage.recent.map((id) => byId.get(id)).filter((i): i is Item => !!i).slice(0, ROWS)
  const prompts = rankPrompts(live, usage.prompts).slice(0, ROWS)
  const pinned = sortByRecent(live.filter((i) => i.pinned)).slice(0, 8)
  const galaxy = useMemo(() => buildGraph(live, { showTags: false, showFolders: true, showGhosts: false, hideOrphans: false }), [live])
  const pulse = useMemo(() => vaultPulse(live), [live])
  const regions = useMemo(() => buildRegions(galaxy.nodes).sort((a, b) => b.count - a.count).slice(0, REGIONS), [galaxy])
  const starCount = galaxy.nodes.filter((n) => n.kind !== 'folder').length
  const streak = useMemo(() => captureStreak(live), [live])
  const preview = useRef<GraphHandle>(null)
  // "Focus": the note you had open last, else the newest capture
  const focusItem = recent[0] ?? latest[0]
  const today = isoDay(Date.now())
  const daily = findDaily(live, today)

  const copy = async (p: Item) => {
    const r = await quickCopyPrompt(p)
    if (r === 'copied') toast(`Copied “${p.title}”`)
    else if (r === 'needs-input') go({ name: 'item', id: p.id })
    else toast('Copy failed', 'error')
  }
  const openNode = (n: GraphNode) => {
    if (n.kind === 'item') go({ name: 'item', id: n.id })
    else go({ name: 'graph' })
  }

  if (live.length === 0) {
    return (
      <div className="page">
        <div className="empty">
          <div className="empty-art" aria-hidden><Icon name="graph" size={34} /></div>
          <h2>Welcome to Mindvault</h2>
          <p>Capture a link, a PDF or a prompt and it files itself. Or look around with a few sample notes.</p>
          <div className="row">
            <button className="btn primary" onClick={onCapture}><Icon name="plus" size={16} /> Capture something</button>
            <button className="btn" onClick={async () => { const n = await addSampleNotes(); toast(n ? 'Sample notes added' : 'The sample notes are already here') }}>Add sample notes</button>
          </div>
          <p className="muted small welcome-sync">
            <Icon name="cloud" size={14} />{' '}
            {window.mindvault?.pair ? 'Sync free through the Google Drive, Dropbox or OneDrive folder you already have, and pair your phone. ' : 'Mindvault on your computer too? Pair this device with it, free and with no account. '}
            <a href={href({ name: 'settings', tab: 'sync' })}>Set up sync</a>
          </p>
        </div>
      </div>
    )
  }

  const counts = (Object.keys(TYPE_META) as Item['type'][])
    .map((t) => ({ t, n: live.filter((i) => i.type === t).length }))
    .filter((c) => c.n > 0)

  const lonely = pulse.unlinked[0]

  return (
    <div className="page home">
      <header className="home-hero">
        <div className="home-title-row">
          <div>
            <p className="eyebrow">{greeting()}</p>
            <h1>Your vault</h1>
          </div>
          <span className="linked-pill mono" title="Notes with at least one link">
            <i className="live-dot" aria-hidden="true" /> {pulse.linkedPct}% linked
          </span>
        </div>
        <p className="sub">
          {counts.map((c, i) => (
            <Fragment key={c.t}>
              {i > 0 && <span className="dot-sep" aria-hidden="true">·</span>}
              <a href={href({ name: 'library', type: c.t })} data-type={c.t}>
                <b>{c.n}</b> {c.n === 1 ? TYPE_META[c.t].label.toLowerCase() : TYPE_META[c.t].plural.toLowerCase()}
              </a>
            </Fragment>
          ))}
        </p>
        <button className="hero-search" onClick={onSearch}>
          <Icon name="search" size={18} /> <span>Search everything, or type &gt; for commands</span> <kbd>Ctrl K</kbd>
        </button>
        <div className="quick-row">
          <button className="quick" onClick={onCapture}><Icon name="plus" size={15} /> Capture</button>
          <button className="quick" onClick={() => void newNote()}><Icon name="edit" size={15} /> Note</button>
          <button className="quick" onClick={() => void newPrompt()}><Icon name="prompt" size={15} /> Prompt</button>
          <button className="quick" onClick={() => window.dispatchEvent(new CustomEvent('mv:quick', { detail: 'dictate' }))}><Icon name="sparkle" size={15} /> Dictate</button>
        </div>
      </header>

      <div className="stat-grid">
        <Stat label="Items" icon="cluster" value={pulse.notes} href={href({ name: 'library' })}
          note={pulse.addedThisWeek ? <em className="up">+{pulse.addedThisWeek} this week</em> : 'none new this week'} />
        <Stat label="Connections" icon="link" value={pulse.links} href={href({ name: 'graph' })}
          note={`${pulse.avgLinks} per note`} />
        <Stat label="Captured today" icon="bolt" value={pulse.capturedToday} href={href({ name: 'library', c: 'this-week' })}
          note={pulse.capturedToday === 1 ? 'item' : 'items'} />
        <Stat label="Unlinked" icon="pulse" value={pulse.unlinked.length} href={lonely ? href({ name: 'item', id: lonely.id }) : href({ name: 'graph' })}
          note={pulse.unlinked.length ? 'notes on their own' : <em className="up">all linked</em>} />
      </div>

      {pinned.length > 0 && (
        <div className="pin-row" aria-label="Pinned">
          {pinned.map((i) => (
            <a key={i.id} className="pin-chip" href={href({ name: 'item', id: i.id })} data-type={i.type}>
              <Icon name={TYPE_META[i.type].icon} size={13} /> {i.title}
            </a>
          ))}
        </div>
      )}

      {regions.length > 1 && (
        <nav className="home-regions" aria-label="Regions">
          <a className="region-chip on" href={href({ name: 'library' })}><i className="all" /> All <small className="mono">{starCount}</small></a>
          {regions.map((r) => (
            <a key={r.name} className="region-chip" href={href({ name: 'library', folder: r.name })}>
              <i style={{ background: r.css, boxShadow: `0 0 8px ${r.css}` }} /> {r.name} <small className="mono">{r.count}</small>
            </a>
          ))}
        </nav>
      )}

      <section className="panel galaxy-panel">
        <GraphCanvas ref={preview} data={galaxy} selectedId={null} onSelect={() => {}} onOpen={openNode} compact />
        <span className="galaxy-hud glass mono"><Icon name="graph" size={13} /> {starCount} notes · {pulse.links} links</span>
        <span className="galaxy-zoom glass" role="toolbar" aria-label="Preview zoom">
          <button className="icon-btn" onClick={() => preview.current?.zoomBy(1.3)} aria-label="Zoom in"><Icon name="plus" size={16} /></button>
          <button className="icon-btn" onClick={() => preview.current?.zoomBy(1 / 1.3)} aria-label="Zoom out"><Icon name="minus" size={16} /></button>
        </span>
        <a className="galaxy-cta" href={href({ name: 'graph' })}><Icon name="graph" size={15} /> Open graph</a>
        {focusItem && (
          <a className="galaxy-focus" href={href({ name: 'graph', focus: focusItem.id })} title={`Open the graph at “${focusItem.title}”`}>
            <Icon name="target" size={15} /> Focus last note
          </a>
        )}
      </section>

      <section className="pulse-card">
        <div className="pulse-head">
          <span className="pulse-icon" aria-hidden="true"><Icon name="pulse" size={17} /></span>
          <div>
            <p className="eyebrow">Vault pulse</p>
            <b>Notes without links</b>
          </div>
          {streak.days > 0 && (
            <a className={`streak-pill mono ${streak.today ? '' : 'pending'}`} href={href({ name: 'daily' })} title={streak.today ? 'Days in a row with a capture' : 'Capture something today to keep your streak'}>
              <Icon name="flame" size={14} /> Streak {streak.days}d
            </a>
          )}
        </div>
        {lonely ? (
          <div className="pulse-row">
            <i className="dot red" aria-hidden="true" />
            <span className="pulse-text">
              <b>{pulse.unlinked.length} unlinked {pulse.unlinked.length === 1 ? 'note' : 'notes'}</b>
              <small>Start with <q>{lonely.title}</q>: add a [[link]] to a related note</small>
            </span>
            <a className="btn primary small" href={href({ name: 'item', id: lonely.id })} title="Open the note and add a [[link]] to a related one">Link it <Icon name="link" size={14} /></a>
          </div>
        ) : (
          <div className="pulse-row">
            <i className="dot green" aria-hidden="true" />
            <span className="pulse-text">
              <b>No unlinked notes</b>
              <small>Link new captures as they come in</small>
            </span>
          </div>
        )}
      </section>

      <section className="captures">
        <div className="section-head">
          <h2>Recent captures {fresh.length ? <em className="badge">{fresh.length} new</em> : null}</h2>
          <a className="link-btn small" href={fresh.length ? href({ name: 'library', c: 'new' }) : href({ name: 'library' })}>See all <Icon name="chevron" size={13} /></a>
        </div>
        <div className="capture-grid">
          {latest.slice(0, CARDS).map((i) => <CaptureCard key={i.id} item={i} index={pulse.index} byId={byId} />)}
        </div>
      </section>

      <div className="home-grid">
        <Panel title="Jump back in" icon="clock" more={href({ name: 'library' })}>
          {recent.length ? <Rows items={recent} /> : <p className="muted small panel-empty">Items you open show up here.</p>}
        </Panel>

        <Panel title="Prompts" icon="prompt" more={href({ name: 'prompts' })}>
          {prompts.length ? (
            <ul className="rows">
              {prompts.map((p) => (
                <li key={p.id} className="row-item" data-type="prompt">
                  <a href={href({ name: 'item', id: p.id })}>
                    <Icon name="prompt" size={15} /> <span className="row-title">{p.title}</span>
                  </a>
                  <button className="icon-btn" onClick={() => void copy(p)} aria-label={`Copy ${p.title}`} title="Copy"><Icon name="copy" size={15} /></button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted small panel-empty">Save a prompt and copy it from here in one click.</p>
          )}
        </Panel>
      </div>

      <DailyCard daily={daily} />
    </div>
  )
}

/** Today's daily note: how far along it is, one tap to open it. */
function DailyCard({ daily }: { daily?: Item }) {
  const tasks = daily ? parseTasks(daily.content) : []
  const words = daily ? wordCount(daily.content.replace(/^#\s.*$/m, '')) : 0
  const done = tasks.filter((t) => t.done).length
  const note = !daily
    ? 'Set an intention or log a thought before the day ends.'
    : [tasks.length ? `${done} of ${tasks.length} intentions done` : '', `${words} ${words === 1 ? 'word' : 'words'}`].filter(Boolean).join(' · ')
  return (
    <a className="daily-cta" href={href({ name: 'daily' })}>
      <span className="icon-tile" aria-hidden="true"><Icon name="calendar" size={18} /></span>
      <span className="daily-cta-text">
        <b>Today's daily note</b>
        <small>{note}</small>
      </span>
      <span className="btn small">Open <Icon name="external" size={14} /></span>
    </a>
  )
}

function Stat({ label, icon, value, note, href: to }: { label: string; icon: string; value: number; note: ReactNode; href: string }) {
  return (
    <a className="stat-tile" href={to}>
      <span className="stat-label">{label} <Icon name={icon} size={15} /></span>
      <span className="stat-value mono">{value.toLocaleString()}</span>
      <span className="stat-note">{note}</span>
    </a>
  )
}

function CaptureCard({ item, index, byId }: { item: Item; index: LinkIndex; byId: Map<string, Item> }) {
  const source = item.url ? hostOf(item.url) : item.folder.split('/')[0] || TYPE_META[item.type].label
  const links = (index.outgoing.get(item.id) ?? []).map((id) => byId.get(id)?.title).filter((t): t is string => !!t).slice(0, CARD_CHIPS)
  const n = linkCount(index, item.id)
  const text = item.content.trim() ? previewText(item.content, 140) : ''
  return (
    <a className="capture-card" href={href({ name: 'item', id: item.id })} data-type={item.type}>
      <span className="cc-top">
        <span className="cc-src"><Icon name={TYPE_META[item.type].icon} size={14} /> {TYPE_META[item.type].label} · {source}</span>
        <time className="mono">{timeAgo(item.createdAt)}</time>
      </span>
      <span className="cc-title">{item.title}</span>
      {text && <span className="cc-excerpt">“{text}”</span>}
      {(links.length > 0 || item.tags.length > 0 || n > 0) && (
        <span className="cc-foot">
          {links.map((t) => <span key={t} className="cc-chip mono">[[{t}]]</span>)}
          {item.tags.slice(0, CARD_CHIPS).map((t) => <span key={t} className="cc-chip tag mono">#{t}</span>)}
          {n > 0 && <span className="cc-links mono"><Icon name="link" size={13} /> {n}</span>}
        </span>
      )}
    </a>
  )
}

function Panel({ title, icon, more, count, children }: { title: string; icon: string; more: string; count?: number; children: ReactNode }) {
  return (
    <section className="panel">
      <div className="panel-head">
        <h2><Icon name={icon} size={15} /> {title}{count ? <em className="badge">{count}</em> : null}</h2>
        <a className="link-btn small" href={more}>All</a>
      </div>
      {children}
    </section>
  )
}

function Rows({ items }: { items: Item[] }) {
  return (
    <ul className="rows">
      {items.map((i) => (
        <li key={i.id} className="row-item" data-type={i.type}>
          <a href={href({ name: 'item', id: i.id })}>
            <Icon name={TYPE_META[i.type].icon} size={15} />
            <span className="row-title">{i.title}</span>
            <span className="row-meta">{i.folder.split('/')[0] || TYPE_META[i.type].label} · {timeAgo(i.updatedAt)}</span>
          </a>
        </li>
      ))}
    </ul>
  )
}
