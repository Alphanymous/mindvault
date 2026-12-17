import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { SHORTCUTS, createSequencer } from '../core/keys'
import { applyCollection } from '../core/collections'
import type { Item } from '../core/types'
import { captureStreak, type Streak } from '../core/vaultPulse'
import { fileWaitingItems, useAppState } from '../data/store'
import { allCollections, useUsage } from '../data/usage'
import { captureFile, captureShared } from '../import/capture'
import { initNativeShare } from '../import/nativeShare'
import { syncNow } from '../sync/drive'
import { isSignedIn } from '../sync/google'
import { startFolderAutoSync } from '../sync/folder'
import { syncPeerNow } from '../sync/peer'
import { Capture } from './Capture'
import { ClustersPage } from './ClustersPage'
import { DailyPage } from './DailyPage'
import { GraphView } from './GraphView'
import { Home } from './Home'
import { Icon } from './Icon'
import { ItemView } from './ItemView'
import { Library } from './Library'
import { MoreSheet } from './MoreSheet'
import { PairPage } from './PairPage'
import { Palette } from './Palette'
import { PromptsPage } from './PromptsPage'
import { Settings } from './Settings'
import { ShortcutsHelp } from './ShortcutsHelp'
import { runShortcut, type AppActions } from './commands'
import { href, useRoute, type Route } from './router'
import { dismiss, toast, useToasts } from './toast'
import { runAutoBackup } from '../data/autoBackup'
import { logError } from '../data/errorLog'
import { TYPE_META } from './util'

const AUTO_SYNC_MS = 5 * 60_000
const LONG_PRESS_MS = 450

interface CaptureState {
  text: string
  dictate: boolean
}

/** The page name under "Mindvault" in the phone top bar. */
const PAGE_NAME: Partial<Record<Route['name'], string>> = {
  home: 'Home', daily: 'Daily notes', graph: 'Knowledge graph', library: 'Library',
  prompts: 'Prompts', clusters: 'Clusters', settings: 'Settings',
}

const isTyping = (t: EventTarget | null) => t instanceof HTMLElement && !!t.closest('input, textarea, select, [contenteditable="true"]')

export function App() {
  const route = useRoute()
  const { settings, items } = useAppState()
  const usage = useUsage()
  const [palette, setPalette] = useState<string | null>(null)
  const [capture, setCapture] = useState<CaptureState | null>(null)
  const [help, setHelp] = useState(false)
  const [more, setMore] = useState(false)
  const toasts = useToasts()

  // theme: always write a concrete data-theme so the stylesheet needs no media query
  useEffect(() => {
    const root = document.documentElement
    const mq = matchMedia('(prefers-color-scheme: light)')
    const apply = () => {
      const light = settings.theme === 'light' || (settings.theme === 'system' && mq.matches)
      root.setAttribute('data-theme', light ? 'light' : 'dark')
      const bg = getComputedStyle(root).getPropertyValue('--bg').trim()
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', bg || '#060a12')
    }
    apply()
    mq.addEventListener('change', apply)
    return () => mq.removeEventListener('change', apply)
  }, [settings.theme])

  const actions: AppActions = useMemo(
    () => ({
      openCapture: (o) => setCapture({ text: o?.text ?? '', dictate: !!o?.dictate }),
      openSearch: (initial = '') => setPalette(initial),
      openHelp: () => setHelp(true),
    }),
    [],
  )
  const actionsRef = useRef(actions)
  actionsRef.current = actions

  // keyboard shortcuts + global paste/drop
  useEffect(() => {
    const seq = createSequencer(SHORTCUTS)
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey
      if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette((p) => (p === null ? '' : null)); return }
      if (mod && e.key.toLowerCase() === 'n') { e.preventDefault(); actionsRef.current.openCapture(); return }
      if (e.key === 'Escape') { setPalette(null); setCapture(null); setHelp(false); setMore(false); return }
      if (mod || e.altKey || isTyping(e.target)) return
      const action = seq.feed(e.key, Date.now())
      if (action) {
        e.preventDefault()
        runShortcut(action, actionsRef.current)
      }
    }
    const onPaste = async (e: ClipboardEvent) => {
      if (isTyping(e.target)) return
      const files = Array.from(e.clipboardData?.files ?? [])
      const text = e.clipboardData?.getData('text/plain') ?? ''
      if (files.length) {
        e.preventDefault()
        for (const f of files) await captureFile(f)
        toast(`Saved ${files.length} file${files.length > 1 ? 's' : ''}`, 'ok', { label: 'View', href: '#/library?c=new' })
      } else if (text.trim()) {
        e.preventDefault()
        actionsRef.current.openCapture({ text })
      }
    }
    const onDrop = async (e: DragEvent) => {
      // Already taken by the note editor (pictures) or the Capture box: saving it here too would make a copy.
      if (e.defaultPrevented || !e.dataTransfer?.files.length) return
      e.preventDefault()
      const files = Array.from(e.dataTransfer.files)
      for (const f of files) await captureFile(f)
      toast(`Saved ${files.length} file${files.length > 1 ? 's' : ''}`, 'ok', { label: 'View', href: '#/library?c=new' })
    }
    const onDragOver = (e: DragEvent) => e.preventDefault()
    // Android widget / app shortcuts send "mv:quick" with a mode
    const onQuick = (e: Event) => {
      const mode = (e as CustomEvent<string>).detail
      if (mode === 'dictate') actionsRef.current.openCapture({ dictate: true })
      else if (mode === 'search') actionsRef.current.openSearch()
      else if (mode === 'prompts') runShortcut('prompts', actionsRef.current)
      else actionsRef.current.openCapture()
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('paste', onPaste)
    window.addEventListener('drop', onDrop)
    window.addEventListener('dragover', onDragOver)
    window.addEventListener('mv:quick', onQuick)
    const onHelp = () => setHelp(true)
    window.addEventListener('mv:help', onHelp)
    // Sync kept both sides of an edit made on two devices (sync/conflict.ts): say where the other version went.
    const onConflicts = (e: Event) => {
      const copies = (e as CustomEvent<Item[]>).detail
      const one = copies.length === 1
      toast(
        one ? `“${copies[0].title.replace(/ \(conflict copy [^)]*\)$/, '')}” was edited on two devices. Both versions are kept.`
          : `${copies.length} notes were edited on two devices. Both versions of each are kept.`,
        'warn',
        { label: one ? 'Open copy' : 'View', href: one ? href({ name: 'item', id: copies[0].id }) : '#/library?c=new' },
      )
    }
    window.addEventListener('mv:conflicts', onConflicts)
    return () => {
      window.removeEventListener('mv:help', onHelp)
      window.removeEventListener('mv:conflicts', onConflicts)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('paste', onPaste)
      window.removeEventListener('drop', onDrop)
      window.removeEventListener('dragover', onDragOver)
      window.removeEventListener('mv:quick', onQuick)
    }
  }, [])

  // PWA share target (?title=&text=&url=) and the Android share sheet
  useEffect(() => {
    const q = new URLSearchParams(location.search)
    if (q.has('url') || q.has('text') || q.has('title')) {
      history.replaceState(null, '', location.pathname + location.hash)
      void captureShared({ title: q.get('title'), text: q.get('text'), url: q.get('url') }).then((r) => {
        if (r.item) toast('Saved', r.warning ? 'warn' : 'ok', { label: 'View', href: '#/library?c=new' })
        else if (r.error) toast(r.error, 'error')
      })
    }
    return initNativeShare()
  }, [])

  // weekly backup to Documents/Mindvault backups (desktop app only; elsewhere Home shows a reminder)
  useEffect(() => {
    const tick = () =>
      void runAutoBackup()
        .then((path) => path && toast('Weekly backup saved', 'ok', { label: 'Show', run: () => void window.mindvault?.backup?.open() }))
        .catch((e) => logError('backup', e))
    const first = setTimeout(tick, 20_000)
    const iv = setInterval(tick, 6 * 60 * 60 * 1000)
    return () => { clearTimeout(first); clearInterval(iv) }
  }, [])

  // background sync
  useEffect(() => {
    if (!settings.autoSync || !settings.googleClientId) return
    let stop = false
    const tick = async () => {
      if (stop || !navigator.onLine || !isSignedIn()) return
      try { await syncNow(false) } catch { /* silent: manual sync shows errors */ }
    }
    const first = setTimeout(tick, 2500)
    const iv = setInterval(tick, AUTO_SYNC_MS)
    const onOnline = () => void tick()
    window.addEventListener('online', onOnline)
    return () => { stop = true; clearTimeout(first); clearInterval(iv); window.removeEventListener('online', onOnline) }
  }, [settings.autoSync, settings.googleClientId])

  // background sync with a paired computer (same Wi-Fi)
  useEffect(() => {
    if (!settings.peerAutoSync || !settings.peerUrl || !settings.peerToken) return
    let stop = false
    const tick = async () => {
      if (stop || !navigator.onLine || document.visibilityState === 'hidden') return
      try { await syncPeerNow() } catch { /* manual sync shows errors */ }
    }
    const first = setTimeout(tick, 1500)
    const iv = setInterval(tick, 60_000)
    const onVisible = () => void tick()
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', onVisible)
    return () => { stop = true; clearTimeout(first); clearInterval(iv); document.removeEventListener('visibilitychange', onVisible); window.removeEventListener('online', onVisible) }
  }, [settings.peerAutoSync, settings.peerUrl, settings.peerToken])

  // items saved by older versions (or older synced devices) still sit in the old inbox: file them
  const waiting = items.some((i) => !i.deleted && i.status === 'inbox')
  useEffect(() => {
    if (waiting) void fileWaitingItems()
  }, [waiting])

  // folder sync (desktop): runs while a folder is chosen
  useEffect(() => startFolderAutoSync(), [])

  // long-press on the + button = hold to speak
  const pressTimer = useRef(0)
  const longPressed = useRef(false)
  const fabDown = useCallback(() => {
    longPressed.current = false
    pressTimer.current = window.setTimeout(() => {
      longPressed.current = true
      actionsRef.current.openCapture({ dictate: true })
    }, LONG_PRESS_MS)
  }, [])
  const fabUp = useCallback(() => window.clearTimeout(pressTimer.current), [])

  const collections = allCollections(usage)
  const live = useMemo(() => items.filter((i) => !i.deleted), [items])
  const byId = useMemo(() => new Map(live.map((i) => [i.id, i])), [live])
  const seen = useMemo(() => new Set(usage.seen), [usage.seen])
  const collectionCounts = useMemo(
    () => Object.fromEntries(collections.map((c) => [c.id, applyCollection(live, c.query, { seen, now: Date.now() }).length])),
    [collections, live, seen],
  )
  const freshCount = collectionCounts.new ?? 0
  const recallActive = route.name === 'graph' || route.name === 'prompts' || route.name === 'clusters' || route.name === 'settings'
  const recent = usage.recent.map((id) => byId.get(id)).filter((i): i is Item => !!i).slice(0, 5)
  const streak = useMemo(() => captureStreak(live), [live])
  const pageName = PAGE_NAME[route.name]

  return (
    <div className="shell">
      <aside className="sidebar" aria-label="Navigation">
        <div className="brand-row">
          <a className="brand" href="#/home" aria-label="Mindvault home">
            <img src="icon.svg" alt="" width={28} height={28} /> <span>Mindvault</span>
          </a>
          <StreakPill streak={streak} />
        </div>
        <button className="search-btn" onClick={() => setPalette('')}>
          <Icon name="search" size={16} /> <span>Search</span> <kbd>Ctrl K</kbd>
        </button>
        <button className="btn primary capture-btn" onClick={() => actions.openCapture()}>
          <Icon name="plus" size={17} /> Capture
        </button>
        <nav>
          <NavLink route={{ name: 'home' }} active={route.name === 'home'} icon="home" label="Home" />
          <NavLink route={{ name: 'daily' }} active={route.name === 'daily'} icon="calendar" label="Daily" />
          <NavLink route={{ name: 'library' }} active={route.name === 'library' && !route.c} icon="library" label="Library" />
          <NavLink route={{ name: 'prompts' }} active={route.name === 'prompts'} icon="prompt" label="Prompts" />
          <NavLink route={{ name: 'graph' }} active={route.name === 'graph'} icon="graph" label="Graph" />
          <NavLink route={{ name: 'clusters' }} active={route.name === 'clusters'} icon="cluster" label="Clusters" />
        </nav>
        <div className="side-group">
          <h5>Smart views</h5>
          <div className="smart-chips">
            {collections.map((c) => (
              <a key={c.id} href={href({ name: 'library', c: c.id })} className={`smart-chip ${route.name === 'library' && route.c === c.id ? 'on' : ''}`} aria-current={route.name === 'library' && route.c === c.id ? 'page' : undefined}>
                <Icon name={c.icon} size={13} /> {c.name}
                {!!collectionCounts[c.id] && <small>{collectionCounts[c.id]}</small>}
              </a>
            ))}
          </div>
        </div>
        {recent.length > 0 && (
          <div className="side-group">
            <h5>Recent</h5>
            <ul className="recent-list">
              {recent.map((i) => (
                <li key={i.id}>
                  <a href={href({ name: 'item', id: i.id })} className={route.name === 'item' && route.id === i.id ? 'on' : ''} aria-current={route.name === 'item' && route.id === i.id ? 'page' : undefined} data-type={i.type}>
                    <Icon name={TYPE_META[i.type].icon} size={14} /> <span>{i.title}</span>
                  </a>
                </li>
              ))}
            </ul>
          </div>
        )}
        <div className="spacer" />
        <button className="nav-link help-link" onClick={() => setHelp(true)}><Icon name="help" size={18} /> <span>Shortcuts</span> <kbd>?</kbd></button>
        <NavLink route={{ name: 'settings' }} active={route.name === 'settings'} icon="settings" label="Settings" />
      </aside>

      {pageName && (
        <header className="appbar">
          <a className="appbar-brand" href="#/home">
            <img src="icon.svg" alt="" width={30} height={30} />
            <span className="appbar-names">
              <b>Mindvault</b>
              <small><i className="live-dot" aria-hidden="true" />{pageName}</small>
            </span>
          </a>
          <StreakPill streak={streak} />
          <a className="appbar-me" href={href({ name: 'settings' })} aria-label="Settings" aria-current={route.name === 'settings' ? 'page' : undefined}>
            <Icon name="settings" size={17} />
          </a>
        </header>
      )}

      <main className={`main ${pageName ? 'under-appbar' : ''}`}>
        {route.name === 'home' && <Home onSearch={() => setPalette('')} onCapture={() => actions.openCapture()} />}
        {route.name === 'prompts' && <PromptsPage />}
        {route.name === 'clusters' && <ClustersPage />}
        {route.name === 'library' && <Library route={route} />}
        {route.name === 'graph' && <GraphView key={route.focus ?? 'all'} focus={route.focus} />}
        {route.name === 'daily' && <DailyPage date={route.date} />}
        {route.name === 'item' && <ItemView id={route.id} page={route.page} />}
        {route.name === 'settings' && <Settings route={route} />}
        {route.name === 'pair' && <PairPage token={route.token} />}
      </main>

      <nav className="tabbar" aria-label="Main">
        <TabLink route={{ name: 'home' }} active={route.name === 'home'} icon="home" label="Home" badge={freshCount} />
        <TabLink route={{ name: 'daily' }} active={route.name === 'daily'} icon="calendar" label="Daily" />
        <button
          className="fab"
          onPointerDown={fabDown}
          onPointerUp={fabUp}
          onPointerLeave={fabUp}
          onPointerCancel={fabUp}
          onClick={() => { if (!longPressed.current) actions.openCapture() }}
          onContextMenu={(e) => e.preventDefault()}
          aria-label="Capture (hold to speak)"
        >
          <Icon name="plus" size={24} />
        </button>
        <button
          className={`tab ${recallActive ? 'on' : ''}`}
          onClick={() => setMore(true)}
          aria-haspopup="dialog"
          aria-expanded={more}
          aria-current={recallActive ? 'page' : undefined}
        >
          <span className="tab-icon"><Icon name="search" size={21} /></span>
          <span>Recall</span>
        </button>
        <TabLink route={{ name: 'library' }} active={route.name === 'library' || route.name === 'item'} icon="library" label="Library" />
      </nav>

      {palette !== null && <Palette initial={palette} onClose={() => setPalette(null)} actions={actions} />}
      {capture && <Capture initial={capture.text} dictate={capture.dictate} onClose={() => setCapture(null)} />}
      {help && <ShortcutsHelp onClose={() => setHelp(false)} />}
      {more && <MoreSheet route={route} onClose={() => setMore(false)} onSearch={() => setPalette('')} />}

      <div className="toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`} role={t.kind === 'error' ? 'alert' : undefined}>
            <span>{t.text}</span>
            {t.action?.run ? (
              <button className="toast-action" onClick={() => { dismiss(t.id); t.action?.run?.() }}>{t.action.label}</button>
            ) : t.action && <a href={t.action.href} onClick={() => dismiss(t.id)}>{t.action.label}</a>}
            <button className="toast-close" onClick={() => dismiss(t.id)} aria-label="Dismiss"><Icon name="x" size={14} /></button>
          </div>
        ))}
      </div>
    </div>
  )
}

/** Days in a row with a capture; dimmed while today has none yet. Opens the daily note. */
function StreakPill({ streak }: { streak: Streak }) {
  if (!streak.days) return null
  const label = `${streak.days}d: ${streak.days}-day capture streak${streak.today ? '' : ', capture something today to keep it'}`
  return (
    <a className={`streak-pill mono ${streak.today ? '' : 'pending'}`} href={href({ name: 'daily' })} title={label} aria-label={label}>
      <Icon name="flame" size={14} /> {streak.days}d
    </a>
  )
}

function NavLink({ route, active, icon, label, badge }: { route: Route; active: boolean; icon: string; label: string; badge?: number }) {
  return (
    <a href={href(route)} className={`nav-link ${active ? 'on' : ''}`} aria-current={active ? 'page' : undefined}>
      <Icon name={icon} size={18} /> <span>{label}</span>
      {!!badge && <em className="badge">{badge}</em>}
    </a>
  )
}

function TabLink({ route, active, icon, label, badge }: { route: Route; active: boolean; icon: string; label: string; badge?: number }) {
  return (
    <a href={href(route)} className={`tab ${active ? 'on' : ''}`} aria-current={active ? 'page' : undefined}>
      <span className="tab-icon"><Icon name={icon} size={21} />{!!badge && <em className="badge">{badge}</em>}</span>
      <span>{label}</span>
    </a>
  )
}
