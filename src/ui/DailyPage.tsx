import { useEffect, useMemo, useRef, useState } from 'react'
import {
  activityByDay, addDays, addIntention, dayPictures, dayStart, findDaily, isIsoDay, isoDay, itemsOnDay, parseTasks, toggleTask, weekOf, wordCount,
} from '../core/daily'
import { previewText } from '../core/graphQuery'
import type { Item } from '../core/types'
import { editDaily } from '../data/daily'
import { useAppState } from '../data/store'
import { DailyCapture, SynapseExplorer } from './DailyParts'
import { Icon } from './Icon'
import { loadPictures } from './pictures'
import { go, href } from './router'
import { toast } from './toast'
import { TYPE_META } from './util'

/** Reading speed for "N min read". */
const WORDS_PER_MINUTE = 220
const EXCERPT = 200
const STREAM_TAGS = 3

const fmt = (iso: string, o: Intl.DateTimeFormatOptions) => new Date(dayStart(iso)).toLocaleDateString(undefined, o)
const clock = (ts: number) => new Date(ts).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })

/** An older note to think about, picked by the date so it stays the same all day and changes the next. */
function resurface(items: Item[], iso: string): Item | undefined {
  const before = dayStart(iso)
  const pool = items.filter((i) => !i.deleted && i.type === 'note' && i.createdAt < before && !i.id.startsWith('daily-') && previewText(i.content, 40).length > 30)
  if (!pool.length) return undefined
  const seed = [...iso].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7)
  return pool[seed % pool.length]
}

export function DailyPage({ date }: { date?: string }) {
  const { items, links } = useAppState()
  const today = isoDay(Date.now())
  const iso = isIsoDay(date) ? date : today
  const live = useMemo(() => items.filter((i) => !i.deleted), [items])
  const daily = findDaily(items, iso)
  const week = weekOf(iso)
  const activity = useMemo(() => activityByDay(live, week), [live, week.join()]) // eslint-disable-line react-hooks/exhaustive-deps
  const dayItems = useMemo(() => itemsOnDay(live, iso), [live, iso])
  const pictures = useMemo(() => dayPictures(dayItems, daily), [dayItems, daily])
  const quote = useMemo(() => resurface(live, iso), [live, iso])
  const tasks = daily ? parseTasks(daily.content) : []
  const words = daily ? wordCount(daily.content.replace(/^#\s.*$/m, '')) : 0
  const pickDate = useRef<HTMLInputElement>(null)

  const goDay = (d: string) => go({ name: 'daily', date: d === today ? undefined : d })
  const save = async (change: (c: string) => string, done?: string) => {
    try {
      await editDaily(iso, change)
      if (done) toast(done)
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not save the daily note', 'error')
    }
  }

  return (
    <div className="page daily">
      <section className="daily-cal">
        <div className="daily-cal-head">
          <h2><Icon name="calendar" size={16} /> {fmt(iso, { month: 'long', year: 'numeric' })}</h2>
          <div className="daily-cal-tools">
            {iso !== today && (
              <button className="today-pill" onClick={() => goDay(today)}><i aria-hidden="true" /> Today</button>
            )}
            <button className="icon-btn" onClick={() => goDay(addDays(iso, -7))} aria-label="Previous week"><Icon name="back" size={16} /></button>
            <button className="icon-btn" onClick={() => goDay(addDays(iso, 7))} aria-label="Next week"><Icon name="chevron" size={16} /></button>
            <span className="date-jump">
              <button className="icon-btn" onClick={() => pickDate.current?.showPicker?.()} aria-label="Jump to a date"><Icon name="calendar" size={16} /></button>
              <input ref={pickDate} type="date" value={iso} onChange={(e) => isIsoDay(e.target.value) && goDay(e.target.value)} tabIndex={-1} aria-hidden="true" />
            </span>
          </div>
        </div>
        <div className="week-strip" role="group" aria-label="This week">
          {week.map((d) => (
            <button key={d} className={`week-day ${d === iso ? 'on' : ''} ${d === today ? 'today' : ''}`} onClick={() => goDay(d)} aria-pressed={d === iso} aria-label={fmt(d, { weekday: 'long', day: 'numeric', month: 'long' })}>
              {d === today && <span className="today-ping" aria-hidden="true" />}
              <small>{fmt(d, { weekday: 'short' })}</small>
              <b className="mono">{Number(d.slice(8))}</b>
              <span className="day-dots" aria-hidden="true">{(activity.get(d) ?? []).map((t) => <i key={t} data-type={t} />)}</span>
            </button>
          ))}
        </div>
      </section>

      <section className="daily-card">
        <div className="daily-meta">
          {iso === today && <span className="meta-chip mono"><Icon name="clock" size={13} /> {clock(Date.now())}</span>}
          <span className="meta-chip">{fmt(iso, { weekday: 'long' })}</span>
          <span className="meta-chip green mono"><Icon name="bolt" size={13} /> {dayItems.length} captured</span>
          <span className="meta-words mono">{words} words</span>
        </div>
        <h1 className="daily-title">Daily Chronicle — {fmt(iso, { month: 'short', day: 'numeric' })}</h1>
        {quote && (
          <a className="daily-quote" href={href({ name: 'item', id: quote.id })} title={`From “${quote.title}”`}>
            “{previewText(quote.content, 120)}” <small>— {quote.title}</small>
          </a>
        )}

        <Intentions tasks={tasks} onToggle={(line) => void save((c) => toggleTask(c, line))} onAdd={(t) => void save((c) => addIntention(c, t))} />

        <div className="daily-stream">
          <div className="daily-sub">
            <h2><Icon name="pulse" size={15} /> Chronological Stream</h2>
            <span className="caps">{dayItems.length} {dayItems.length === 1 ? 'node' : 'nodes'} added</span>
          </div>
          {dayItems.length === 0 ? (
            <p className="muted small">No nodes ingested on this day{iso === today ? ' yet. Log a flash of insight below, or capture something with +.' : '.'}</p>
          ) : (
            dayItems.map((i) => <StreamEntry key={i.id} item={i} backlinks={links.backlinks.get(i.id)?.length ?? 0} />)
          )}
        </div>

        <Pictures pictures={pictures} />

        <DailyCapture onCommit={(entry) => save(entry, iso === today ? 'Added to today' : `Added to ${fmt(iso, { day: 'numeric', month: 'short' })}`)} />
        {daily && (
          <a className="link-btn small daily-open" href={href({ name: 'item', id: daily.id })}><Icon name="edit" size={14} /> Open the full note</a>
        )}
      </section>

      {daily && <SynapseExplorer daily={daily} items={live} index={links} />}
    </div>
  )
}

function Intentions({ tasks, onToggle, onAdd }: { tasks: ReturnType<typeof parseTasks>; onToggle(line: number): void; onAdd(text: string): void }) {
  const [text, setText] = useState('')
  const done = tasks.filter((t) => t.done).length
  const add = () => {
    if (!text.trim()) return
    onAdd(text)
    setText('')
  }
  return (
    <div className="intentions">
      <div className="daily-sub">
        <h2><Icon name="task" size={15} /> Intentions &amp; Synapse Targets</h2>
        {tasks.length > 0 && <span className="mono green small">{done} / {tasks.length} resolved</span>}
      </div>
      {tasks.length > 0 && (
        <ul className="intent-list">
          {tasks.map((t) => (
            <li key={t.line} className={t.done ? 'done' : ''}>
              <button className="intent-check" onClick={() => onToggle(t.line)} aria-pressed={t.done} aria-label={`${t.done ? 'Untick' : 'Tick'} “${t.text}”`}>
                {t.done && <Icon name="check" size={13} />}
              </button>
              <span>{t.text}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="intent-add">
        <Icon name="plus" size={15} />
        <input value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} placeholder="Set a synapse target for the day" aria-label="New intention" />
        {text.trim() && <button className="btn small" onClick={add}>Add</button>}
      </div>
    </div>
  )
}

function StreamEntry({ item, backlinks }: { item: Item; backlinks: number }) {
  const text = previewText(item.content, EXCERPT)
  const minutes = Math.max(1, Math.round(wordCount(item.content) / WORDS_PER_MINUTE))
  return (
    <a className="stream-entry" href={href({ name: 'item', id: item.id })} data-type={item.type}>
      <span className="stream-top">
        <span className="time-chip mono">{clock(item.createdAt)}</span>
        <span className="caps">{TYPE_META[item.type].label}{item.folder ? ` · ${item.folder.split('/')[0]}` : ''}</span>
        {backlinks > 0 && <span className="backlink-chip mono"><Icon name="link" size={12} /> {backlinks} backlink{backlinks === 1 ? '' : 's'}</span>}
      </span>
      <span className="stream-title">{item.title}</span>
      {text && <span className="stream-text">{text}</span>}
      <span className="stream-foot">
        {item.tags.slice(0, STREAM_TAGS).map((t) => <span key={t} className="cc-chip tag mono">#{t}</span>)}
        <span className="cc-chip mono muted-chip">{minutes} min read</span>
      </span>
    </a>
  )
}

function Pictures({ pictures }: { pictures: { id: string; item: Item }[] }) {
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => loadPictures(root.current), [pictures])
  if (!pictures.length) return null
  return (
    <div className="daily-pictures">
      <div className="daily-sub">
        <h2><Icon name="image" size={15} /> Captured Visual Artifacts</h2>
        <span className="small blue">{pictures.length} {pictures.length === 1 ? 'item' : 'items'}</span>
      </div>
      <div className="picture-grid" ref={root}>
        {pictures.map((p) => (
          <a key={p.id} className="picture-tile" href={href({ name: 'item', id: p.item.id })}>
            <img data-mv-image={p.id} alt={p.item.title} />
            <span>{p.item.title}</span>
          </a>
        ))}
      </div>
    </div>
  )
}
