import { useEffect, useMemo, useRef, useState } from 'react'
import { buildRegions, regionOf } from '../core/clusters'
import { connectionsOf, neighbourhood, previewText, searchGraph } from '../core/graphQuery'
import { nodeRole, ROLE_LABEL } from '../core/graphRole'
import { DEFAULT_FORCES, type Forces } from '../core/cloudLayout'
import { buildIndex, similarity } from '../core/similarity'
import { buildGraph } from '../core/links'
import type { GraphNode, ItemType } from '../core/types'
import { useAppState } from '../data/store'
import { openOrCreateNote } from './commands'
import { GraphCanvas, type GraphHandle, type GraphViewKind } from './GraphCanvas'
import { RANGES, canAddGroup, graphOptionsOf, loadPrefs, newGroup, restoreDefaults, savePrefs, type GraphDisplay, type GraphFilters, type GraphGroup, type GraphPrefs } from './graphSettings'
import { playNode, setSoundOn, soundOn } from './graphSound'
import { Icon } from './Icon'
import { go } from './router'
import { TYPE_META, useDebounced } from './util'

const SHAPE_HINT: Record<ItemType, string> = { note: 'dot', web: 'ring', pdf: 'double ring', prompt: 'cross', file: 'square' }
const MAX_RESULTS = 6
/** Matches the phone layout in graph.css. */
const PHONE = '(max-width: 820px)'
/** Connections the inspector lists before "View all". */
const MAX_CONNECTIONS = 5
const NEIGHBOURHOOD_HOPS = 2
/** Similarity (0–100) from which a connection reads as close, then as related. */
const CLOSE = 40
const RELATED = 20
const simTone = (pct: number) => (pct >= CLOSE ? 'close' : pct >= RELATED ? 'related' : 'far')

const isTyping = (t: EventTarget | null) => t instanceof HTMLElement && !!t.closest('input, textarea, select, [contenteditable="true"]')

const VIEWS: { id: GraphViewKind; label: string; icon: string; mode: string }[] = [
  { id: 'space', label: '3D Space', icon: 'cube', mode: '3D space · drag to orbit' },
  { id: 'cloud', label: 'Cloud', icon: 'graph', mode: 'Cloud · drag to pan or move a star' },
  { id: 'atlas', label: 'Atlas', icon: 'cluster', mode: 'Atlas · tap a region to fly in' },
]
const VIEW_KEY = 'mv.graph.view'
/** Set once the phone has shown "drag to orbit": the mode line saying it is hidden at phone width. */
const ORBIT_HINT_KEY = 'mv.graph.orbitHintSeen'
const ORBIT_HINT_MS = 5000
const orbitHintSeen = () => {
  try { return localStorage.getItem(ORBIT_HINT_KEY) === '1' } catch { return true }
}
const storedView = (): GraphViewKind => {
  try {
    const v = localStorage.getItem(VIEW_KEY)
    return v === 'atlas' || v === 'cloud' ? v : 'space'
  } catch {
    return 'space'
  }
}

const nodeIcon = (n: GraphNode) => (n.kind === 'item' ? TYPE_META[n.itemType ?? 'note'].icon : n.kind === 'folder' ? 'folder' : 'tag')
/** "[[Some note]]" searches for "Some note". */
const searchTerm = (q: string) => q.trim().replace(/^\[\[/, '').replace(/\]\]$/, '')

export function GraphView({ focus }: { focus?: string }) {
  const { items, links } = useAppState()
  const [query, setQuery] = useState('')
  const [types, setTypes] = useState<Set<ItemType>>(new Set(Object.keys(TYPE_META) as ItemType[]))
  const [panelOpen, setPanelOpen] = useState(false)
  // "Open in graph" (focus) never starts in Atlas, which shows regions rather than single notes
  const [view, setView] = useState<GraphViewKind>(() => {
    const v = storedView()
    return focus && v === 'atlas' ? 'space' : v
  })
  const [selected, setSelected] = useState<string | null>(focus ?? null)
  const [localOnly, setLocalOnly] = useState(false)
  const [spin, setSpin] = useState(true)
  const [sound, setSound] = useState(soundOn)
  const [orbitHint, setOrbitHint] = useState(false)
  const [allLinks, setAllLinks] = useState(false)
  const [resultIdx, setResultIdx] = useState(0)
  const [searchFocused, setSearchFocused] = useState(false)
  const [prefs, setPrefsState] = useState<GraphPrefs>(loadPrefs)
  const setPrefs = (next: GraphPrefs) => {
    setPrefsState(next)
    savePrefs(next)
  }
  const setDisplay = (patch: Partial<GraphDisplay>) => setPrefs({ ...prefs, display: { ...prefs.display, ...patch } })
  const setFilters = (patch: Partial<GraphFilters>) => setPrefs({ ...prefs, filters: { ...prefs.filters, ...patch } })
  const setForce = (patch: Partial<Forces>) => setPrefs({ ...prefs, forces: { ...prefs.forces, ...patch } })
  const setGroups = (groups: GraphGroup[]) => setPrefs({ ...prefs, groups })
  const handle = useRef<GraphHandle>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const q = useDebounced(searchTerm(query), 120)

  const live = useMemo(() => items.filter((i) => !i.deleted), [items])
  const byId = useMemo(() => new Map(live.map((i) => [i.id, i])), [live])
  // Filters as in Obsidian (kept on this device); the filter search is debounced so typing stays smooth
  const filterSearch = useDebounced(prefs.filters.search, 200)
  const graphOpts = useMemo(() => graphOptionsOf({ ...prefs.filters, search: filterSearch }, types), [prefs.filters, filterSearch, types])
  const full = useMemo(() => buildGraph(items, graphOpts), [items, graphOpts])
  // "Isolate": the selected star and what sits within two connections of it
  const data = useMemo(() => (localOnly && selected ? neighbourhood(full, selected, NEIGHBOURHOOD_HOPS) : full), [full, localOnly, selected])
  // regions come from all live notes, so colours and the chips stay put while filtering
  const regions = useMemo(() => buildRegions(buildGraph(live).nodes), [live])
  const nodeById = useMemo(() => new Map(data.nodes.map((n) => [n.id, n])), [data])

  // search lights stars up instead of removing them, so you keep your bearings
  const extra = useMemo(() => new Map(live.map((i) => [i.id, `${i.folder} ${i.tags.map((t) => '#' + t).join(' ')}`])), [live])
  const matches = useMemo(() => searchGraph(data.nodes, q, extra), [data, q, extra])
  const highlight = useMemo(() => (q.trim() ? new Set(matches.map((n) => n.id)) : null), [q, matches])

  // colour groups: each group's search lights its stars in its colour; the first matching group wins
  const groupMatches = useMemo(
    () => prefs.groups.map((g) => (searchTerm(g.query) ? searchGraph(data.nodes, searchTerm(g.query), extra) : [])),
    [prefs.groups, data, extra],
  )
  const groupColors = useMemo(() => {
    const colors = new Map<string, string>()
    groupMatches.forEach((list, k) => {
      for (const n of list) if (!colors.has(n.id)) colors.set(n.id, prefs.groups[k].color)
    })
    return colors.size ? colors : null
  }, [groupMatches, prefs.groups])

  const node = selected ? (nodeById.get(selected) ?? null) : null
  const item = node && node.kind === 'item' ? byId.get(node.id) : undefined
  // how alike each connected note reads (shared words, weighted by rarity): closest first
  const simIndex = useMemo(() => buildIndex(live), [live])
  const similar = useMemo(() => {
    const out = new Map<string, number>()
    if (selected && byId.has(selected)) for (const c of connectionsOf(data, selected)) if (byId.has(c.id)) out.set(c.id, Math.round(similarity(simIndex, selected, c.id) * 100))
    return out
  }, [data, selected, simIndex, byId])
  const connections = useMemo(
    () => (selected ? connectionsOf(data, selected).sort((a, b) => (similar.get(b.id) ?? -1) - (similar.get(a.id) ?? -1)) : []),
    [data, selected, similar],
  )
  const role = useMemo(() => (selected ? nodeRole(full, selected) : 'unlinked'), [full, selected])

  const open = async (n: GraphNode) => {
    if (n.kind === 'item') go({ name: 'item', id: n.id })
    else if (n.kind === 'tag') go({ name: 'library', tag: n.label.slice(1) })
    else if (n.kind === 'folder') go({ name: 'library', folder: n.label })
    else await openOrCreateNote(n.label)
  }

  const pickResult = (n: GraphNode) => {
    setSelected(n.id)
    searchRef.current?.blur()
  }

  // Sound (when switched on): a soft tone when a star is pointed at, a fuller one when it is picked.
  const tone = (id: string | null, strong: boolean) => {
    const n = id ? nodeById.get(id) : undefined
    if (n) playNode(regionOf(n) ?? n.kind, n.degree, strong)
  }
  useEffect(() => tone(selected, true), [selected]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => setAllLinks(false), [selected])
  // Phones: the card opens below the graph, so bring the graph to the top and let the card peek in under it.
  const stageRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const stage = stageRef.current
    if (!selected || !stage || !window.matchMedia(PHONE).matches) return
    if (stage.getBoundingClientRect().top < 8) return
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    stage.scrollIntoView({ block: 'start', behavior: still ? 'auto' : 'smooth' })
  }, [selected])

  // Next connection (the button, and Tab): cycles around the star you started from instead of wandering off.
  const stepRef = useRef<{ anchor: string; ids: string[] } | null>(null)
  const stepConnection = (back = false) => {
    if (!selected) return false
    let step = stepRef.current
    if (!step || (selected !== step.anchor && !step.ids.includes(selected))) {
      step = { anchor: selected, ids: connections.map((c) => c.id) }
      stepRef.current = step
    }
    if (!step.ids.length) return false
    const at = step.ids.indexOf(selected)
    setSelected(step.ids[(at + (back ? -1 : 1) + step.ids.length) % step.ids.length])
    return true
  }

  // keyboard: F fits everything, Tab steps through the selected star's connections, Enter opens, Esc lets go
  const keyState = useRef({ selected, node, open, view, stepConnection })
  keyState.current = { selected, node, open, view, stepConnection }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target) || document.querySelector('.overlay')) return
      const s = keyState.current
      if (e.key === 'f' || e.key === 'F') {
        e.preventDefault()
        handle.current?.fit()
      } else if (e.key === 'Escape' && s.selected) {
        setSelected(null)
        setLocalOnly(false)
      } else if (e.key === 'Escape' && s.view === 'atlas') {
        handle.current?.focusRegion('') // back to the ring
      } else if (e.key === 'Enter' && s.node) {
        e.preventDefault()
        void s.open(s.node)
      } else if (e.key === 'Tab' && s.selected) {
        if (s.stepConnection(e.shiftKey)) e.preventDefault()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  useEffect(() => setResultIdx(0), [q])

  // First time 3D Space opens on a phone, say it can be turned; gone on the first touch or after a few seconds.
  useEffect(() => {
    if (view !== 'space' || !matchMedia('(max-width: 820px)').matches || orbitHintSeen()) return
    setOrbitHint(true)
    try { localStorage.setItem(ORBIT_HINT_KEY, '1') } catch { /* shown again next time: harmless */ }
  }, [view])
  // The timer hangs off the hint itself, so a re-run of the effect above (which finds it seen) can't strand it.
  useEffect(() => {
    if (!orbitHint) return
    const t = setTimeout(() => setOrbitHint(false), ORBIT_HINT_MS)
    return () => clearTimeout(t)
  }, [orbitHint])

  const chooseView = (v: GraphViewKind) => {
    setView(v)
    try {
      localStorage.setItem(VIEW_KEY, v)
    } catch {
      /* private mode: the choice just isn't remembered */
    }
  }
  const toggleSound = () => {
    setSoundOn(!sound)
    setSound(!sound)
  }
  const toggleType = (t: ItemType) => {
    const next = new Set(types)
    if (next.has(t)) next.delete(t)
    else next.add(t)
    setTypes(next.size ? next : new Set(Object.keys(TYPE_META) as ItemType[]))
  }
  const close = () => {
    setSelected(null)
    setLocalOnly(false)
  }
  const flag = (k: Exclude<keyof GraphFilters, 'search'>, label: string, hint: string) => (
    <label className="switch" title={hint}>
      <input type="checkbox" checked={prefs.filters[k]} onChange={(e) => setFilters({ [k]: e.target.checked })} />
      <span className="track" />
      {label}
    </label>
  )
  const results = matches.slice(0, MAX_RESULTS)
  const current = VIEWS.find((v) => v.id === view)!
  const shown = allLinks ? connections : connections.slice(0, MAX_CONNECTIONS)
  const backlinks = item ? (links.backlinks.get(item.id)?.length ?? 0) : 0
  const outgoing = item ? (links.outgoing.get(item.id)?.length ?? 0) : 0

  return (
    <div className={`graph-page view-${view} ${node ? 'has-card' : ''}`}>
      <h1 className="sr-only">Knowledge graph</h1>
      <div className="graph-hud">
        <div className="graph-search-wrap">
          <div className="graph-search glass">
            <Icon name="search" size={17} />
            <div className="graph-search-field">
              <input
                ref={searchRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onFocus={() => setSearchFocused(true)}
                onBlur={() => setSearchFocused(false)}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown') { e.preventDefault(); setResultIdx((i) => Math.min(results.length - 1, i + 1)) }
                  else if (e.key === 'ArrowUp') { e.preventDefault(); setResultIdx((i) => Math.max(0, i - 1)) }
                  else if (e.key === 'Enter' && results[resultIdx]) pickResult(results[resultIdx])
                  else if (e.key === 'Escape') { setQuery(''); e.currentTarget.blur() }
                }}
                placeholder="Search notes, #tags or [[links]]"
                aria-label="Find in the graph"
                role="combobox"
                aria-expanded={searchFocused && results.length > 0}
                aria-controls="graph-results"
                aria-activedescendant={results[resultIdx] ? `graph-result-${resultIdx}` : undefined}
              />
              <span className="graph-mode mono"><i className="live-dot" aria-hidden="true" />{current.mode}</span>
            </div>
            {query && <span className="graph-count mono">{matches.length}</span>}
            {query && <button className="icon-btn" onClick={() => setQuery('')} aria-label="Clear search"><Icon name="x" size={14} /></button>}
            <button className={`graph-options-btn icon-btn ${panelOpen ? 'on' : ''}`} onClick={() => setPanelOpen(!panelOpen)} aria-expanded={panelOpen} aria-label="Graph options" title="Options">
              <Icon name="settings" size={17} />
            </button>
          </div>
          {searchFocused && q.trim() && (
            <ul className="graph-results glass" id="graph-results" role="listbox" aria-label="Matching stars">
              {results.length === 0 && <li className="muted small" role="option" aria-selected="false" aria-disabled="true">No star matches “{q.trim()}”</li>}
              {results.map((n, i) => (
                <li key={n.id} id={`graph-result-${i}`} role="option" aria-selected={i === resultIdx} className={i === resultIdx ? 'on' : ''} onMouseDown={(e) => { e.preventDefault(); pickResult(n) }} onMouseEnter={() => setResultIdx(i)}>
                  <Icon name={nodeIcon(n)} size={14} />
                  <span>{n.label}</span>
                  <small className="mono">{n.degree}</small>
                </li>
              ))}
            </ul>
          )}
        </div>

        {regions.length > 0 && (
          <div className="graph-regions lib-filters" role="group" aria-label="Regions">
            <button className="region-chip on" onClick={() => handle.current?.fit()} title="Show everything (F)">
              <i className="all" /> All <small className="mono">{data.nodes.length}</small>
            </button>
            {regions.map((r) => (
              <button key={r.name} className="region-chip" onClick={() => handle.current?.focusRegion(r.name)} title="Fly to this region">
                <i style={{ background: r.css, boxShadow: `0 0 8px ${r.css}` }} /> {r.name} <small className="mono">{r.count}</small>
              </button>
            ))}
          </div>
        )}

        <div className="graph-modes">
          <div className="graph-view-switch glass" role="group" aria-label="Graph view">
            {VIEWS.map((v) => (
              <button key={v.id} className={view === v.id ? 'on' : ''} aria-pressed={view === v.id} onClick={() => chooseView(v.id)}>
                <Icon name={v.icon} size={15} /> <span>{v.label}</span>
              </button>
            ))}
          </div>
          <div className="graph-readout glass mono" aria-label="Graph size">
            <span><b>{data.nodes.length}</b> notes</span>
            <span><b>{data.edges.length}</b> links</span>
          </div>
        </div>
      </div>

      <div className="graph-stage" ref={stageRef} onPointerDownCapture={() => setOrbitHint(false)}>
        {orbitHint && live.length > 0 && (
          <p className="orbit-hint glass" role="status"><Icon name="cube" size={15} /> Drag to orbit · pinch to zoom</p>
        )}
        {live.length === 0 ? (
          <div className="empty center">
            <h2>Your graph starts with your first note</h2>
            <p>Link notes with [[double brackets]] and they appear here as a living map.</p>
          </div>
        ) : (
          <GraphCanvas
            ref={handle}
            data={data}
            selectedId={selected}
            onSelect={setSelected}
            onOpen={open}
            highlight={highlight}
            view={view}
            onHover={(id) => tone(id, false)}
            display={prefs.display}
            forces={prefs.forces}
            groupColors={groupColors}
          />
        )}

        <div className="graph-zoom glass" role="toolbar" aria-label="Graph controls">
          <button className="icon-btn" onClick={() => handle.current?.zoomBy(1.4)} aria-label="Zoom in" title="Zoom in"><Icon name="plus" /></button>
          <button className="icon-btn" onClick={() => handle.current?.zoomBy(1 / 1.4)} aria-label="Zoom out" title="Zoom out"><Icon name="minus" /></button>
          <span className="pod-sep" aria-hidden="true" />
          <button className={`icon-btn ${spin ? 'on' : ''}`} onClick={() => setSpin(handle.current?.toggleSpin() ?? false)} aria-pressed={spin} aria-label={view === 'space' ? 'Turn by itself' : 'Slow sway'} title={view === 'space' ? 'Turn by itself' : 'Slow sway'}><Icon name="spin" /></button>
          <button className="icon-btn" onClick={() => handle.current?.fit()} aria-label="Show everything (F)" title="Show everything (F)"><Icon name="fit" /></button>
          <button className="icon-btn" onClick={() => handle.current?.focusSelected()} disabled={!selected} aria-label="Fly to selected" title="Fly to selected"><Icon name="target" /></button>
          <span className="pod-sep" aria-hidden="true" />
          <button className={`icon-btn ${sound ? 'on' : ''}`} onClick={toggleSound} aria-pressed={sound} aria-label="Star sounds" title={sound ? 'Star sounds on' : 'Star sounds off'}><Icon name={sound ? 'sound' : 'soundOff'} /></button>
        </div>
      </div>

      {panelOpen && (
        <div className="graph-panel glass" role="region" aria-label="Graph settings">
          <div className="panel-title">
            <Icon name="settings" size={15} /> <b>Graph settings</b>
            <button className="icon-btn gs-restore" onClick={() => setPrefs(restoreDefaults(prefs))} aria-label="Restore default settings" title="Restore default settings">
              <Icon name="spin" size={15} />
            </button>
            <button className="icon-btn" onClick={() => setPanelOpen(false)} aria-label="Close settings"><Icon name="x" size={15} /></button>
          </div>
          <div className="stat-grid two">
            <div className="stat"><small>Stars</small><b className="all">{data.nodes.length}</b></div>
            <div className="stat"><small>Connections</small><b className="out">{data.edges.length}</b></div>
          </div>

          <details className="gs-section" open>
            <summary>Filters</summary>
            <input
              className="gs-query gs-search"
              type="search"
              value={prefs.filters.search}
              onChange={(e) => setFilters({ search: e.target.value })}
              placeholder="Search files..."
              aria-label="Show only notes matching this search, and their connections"
            />
            {flag('tags', 'Tags', 'Show each #tag as a star linked to its notes')}
            {flag('attachments', 'Attachments', 'Show PDFs and files')}
            {flag('existingOnly', 'Existing files only', 'Hide stars for [[links]] to notes not written yet')}
            {flag('orphans', 'Orphans', 'Show notes with no connections')}
            {flag('folders', 'Folders', 'Show a hub star for each folder, linked to its notes')}
            <div className="legend">
              {(Object.keys(TYPE_META) as ItemType[]).map((t) => (
                <button key={t} className={`legend-chip ${types.has(t) ? 'on' : ''}`} onClick={() => toggleType(t)} title={SHAPE_HINT[t]} aria-pressed={types.has(t)}>
                  <Icon name={TYPE_META[t].icon} size={13} /> {TYPE_META[t].plural}
                </button>
              ))}
            </div>
          </details>

          <details className="gs-section" open>
            <summary>Groups</summary>
            {prefs.groups.length === 0 && <p className="muted small">Colour the stars that match a search, like <span className="mono">#ai</span> or a folder name.</p>}
            <ul className="gs-groups">
              {prefs.groups.map((g, k) => (
                <li key={g.id}>
                  <input
                    className="gs-swatch"
                    type="color"
                    value={g.color}
                    onChange={(e) => setGroups(prefs.groups.map((x) => (x.id === g.id ? { ...x, color: e.target.value } : x)))}
                    aria-label={`Colour for group ${k + 1}`}
                  />
                  <input
                    className="gs-query"
                    value={g.query}
                    onChange={(e) => setGroups(prefs.groups.map((x) => (x.id === g.id ? { ...x, query: e.target.value } : x)))}
                    placeholder="#tag, folder or words"
                    aria-label={`Search for group ${k + 1}`}
                  />
                  <small className="mono muted" title="Matching stars">{groupMatches[k]?.length ?? 0}</small>
                  <button className="icon-btn" onClick={() => setGroups(prefs.groups.filter((x) => x.id !== g.id))} aria-label={`Remove group ${k + 1}`}><Icon name="x" size={14} /></button>
                </li>
              ))}
            </ul>
            {canAddGroup(prefs.groups) && (
              <button className="btn small" onClick={() => setGroups([...prefs.groups, newGroup(prefs.groups, q.trim())])}>
                <Icon name="plus" size={14} /> New group
              </button>
            )}
          </details>

          <details className="gs-section" open>
            <summary>Display</summary>
            <div className="gs-seg" role="group" aria-label="Style">
              <button className={prefs.display.style === 'neon' ? 'on' : ''} aria-pressed={prefs.display.style === 'neon'} onClick={() => setDisplay({ style: 'neon' })}>Neon</button>
              <button className={prefs.display.style === 'stars' ? 'on' : ''} aria-pressed={prefs.display.style === 'stars'} onClick={() => setDisplay({ style: 'stars' })}>Stars</button>
              <button className={prefs.display.style === 'glow' ? 'on' : ''} aria-pressed={prefs.display.style === 'glow'} onClick={() => setDisplay({ style: 'glow' })}>Glow</button>
            </div>
            <label className="switch">
              <input type="checkbox" checked={prefs.display.arrows} onChange={(e) => setDisplay({ arrows: e.target.checked })} />
              <span className="track" />
              Arrows
            </label>
            <Slider label="Text fade threshold" value={prefs.display.textFade} range={RANGES.textFade} onChange={(v) => setDisplay({ textFade: v })} />
            <Slider label="Node size" value={prefs.display.nodeSize} range={RANGES.nodeSize} onChange={(v) => setDisplay({ nodeSize: v })} />
            <Slider label="Link thickness" value={prefs.display.linkWidth} range={RANGES.linkWidth} onChange={(v) => setDisplay({ linkWidth: v })} />
            <button className="btn small" onClick={() => handle.current?.animate()} disabled={view === 'atlas'} title={view === 'atlas' ? 'Switch to Cloud or 3D Space to animate' : 'Lay the graph out again and watch it come together'}>
              <Icon name="spin" size={14} /> Animate
            </button>
          </details>

          <details className="gs-section" open>
            <summary>Forces</summary>
            <Slider label="Center force" value={prefs.forces.center} range={RANGES.center} onChange={(v) => setForce({ center: v })} />
            <Slider label="Repel force" value={prefs.forces.repel} range={RANGES.repel} onChange={(v) => setForce({ repel: v })} />
            <Slider label="Link force" value={prefs.forces.link} range={RANGES.link} onChange={(v) => setForce({ link: v })} />
            <Slider label="Link distance" value={prefs.forces.distance} range={RANGES.distance} onChange={(v) => setForce({ distance: v })} />
            <button className="link-btn small" onClick={() => setPrefs({ ...prefs, forces: DEFAULT_FORCES })}>Reset forces</button>
          </details>

          <p className="muted small">
            {prefs.display.style === 'neon'
              ? 'Color = region or group. White dots are hubs, your busiest notes; grey dots have one link or none.'
              : prefs.display.style === 'stars'
              ? 'Color = region or group. Bright white stars are hubs, your busiest notes.'
              : 'Color = region or group. Shape = kind: dot note, ring web page, double ring PDF, cross prompt, square file.'}{' '}
            In 3D Space, drag to turn the cloud and pinch or scroll to zoom.
          </p>
          <p className="muted small">Keys: F show everything · Tab next connection · Enter open · Esc let go</p>
        </div>
      )}

      {node && (
        <aside className="graph-card glass inspector" aria-label="Selected star">
          <div className="sheet-grip" aria-hidden="true" />
          <div className="insp-top">
            <span className={`role-badge role-${role}`}>{node.kind === 'item' ? ROLE_LABEL[role] : node.kind === 'ghost' ? 'Not written yet' : node.kind === 'folder' ? 'Folder' : 'Tag'}</span>
            {item && <span className="insp-stat mono"><Icon name="link" size={13} /> <b>{backlinks}</b> backlinks</span>}
            {item && <span className="insp-stat mono"><b>{outgoing}</b> out</span>}
            <span className="insp-tools">
              <button className="icon-btn" onClick={() => handle.current?.focusSelected()} aria-label="Fly to this star" title="Fly to this star"><Icon name="target" size={16} /></button>
              <button className="icon-btn" onClick={() => void open(node)} aria-label="Open" title="Open"><Icon name="external" size={16} /></button>
              <button className="icon-btn" onClick={close} aria-label="Close"><Icon name="x" size={16} /></button>
            </span>
          </div>
          <div className="graph-card-kind muted small">
            <Icon name={nodeIcon(node)} size={12} />
            {node.kind === 'item' ? TYPE_META[node.itemType ?? 'note'].label : node.kind === 'ghost' ? 'Unwritten link' : node.kind}
            {item?.folder && <span> · {item.folder}</span>}
          </div>
          <h3 className="insp-title">{node.label}</h3>
          {item && item.content.trim() && <blockquote className="insp-quote">“{previewText(item.content, 150)}”</blockquote>}
          {item && item.tags.length > 0 && (
            <div className="chips">
              {item.tags.slice(0, 6).map((t) => <span key={t} className="chip tag-chip mono">#{t}</span>)}
            </div>
          )}
          {connections.length > 0 && (
            <>
              <div className="insp-sub">
                <span className="caps" title={similar.size ? 'Closest first: how alike the notes read' : undefined}>Direct connections ({connections.length})</span>
                {connections.length > MAX_CONNECTIONS && (
                  <button className="link-btn small mono" onClick={() => setAllLinks(!allLinks)}>{allLinks ? 'Show less' : 'View all'}</button>
                )}
              </div>
              <ul className="insp-links">
                {shown.map((c) => {
                  const ci = c.kind === 'item' ? byId.get(c.id) : undefined
                  const pct = similar.get(c.id)
                  return (
                    <li key={c.id}>
                      <button onClick={() => setSelected(c.id)} title="Go to this star" data-type={c.kind === 'item' ? (c.itemType ?? 'note') : c.kind}>
                        <i className="type-bar" aria-hidden="true" />
                        <span className="insp-link-text">
                          <span className="insp-link-title">{c.label}</span>
                          <small className="muted">{ci ? previewText(ci.content, 70) || ci.folder : c.kind === 'ghost' ? 'Not written yet' : c.kind}</small>
                        </span>
                        {pct !== undefined ? (
                          <span className="insp-link-meta mono" title="How alike the two notes read">
                            <b className={`sim-${simTone(pct)}`}>{pct}%</b><small>{c.degree} {c.degree === 1 ? 'link' : 'links'}</small>
                          </span>
                        ) : (
                          <span className="insp-link-meta mono"><b>{c.degree}</b><small>links</small></span>
                        )}
                      </button>
                    </li>
                  )
                })}
              </ul>
            </>
          )}
          <div className="insp-cta">
            {connections.length > 0 ? (
              <button className="btn primary" onClick={() => stepConnection()} title="Step to the next connected note (Tab). Open this one with the open button above, or Enter.">
                <Icon name="pulse" size={16} /> Next connection
              </button>
            ) : (
              <button className="btn primary" onClick={() => void open(node)}>
                <Icon name={node.kind === 'ghost' ? 'plus' : 'arrow'} size={16} />
                {node.kind === 'ghost' ? 'Create note' : node.kind === 'item' ? 'Open note' : 'Show items'}
              </button>
            )}
            {connections.length > 0 && (
              <button className={`btn ${localOnly ? 'on' : ''}`} onClick={() => setLocalOnly(!localOnly)} aria-pressed={localOnly} title="Show only this star and what sits within two connections">
                <Icon name="target" size={15} /> {localOnly ? 'Show all' : 'Isolate'}
              </button>
            )}
          </div>
        </aside>
      )}
    </div>
  )
}

function Slider({ label, value, range, onChange }: { label: string; value: number; range: { min: number; max: number; step: number }; onChange(v: number): void }) {
  return (
    <label className="gs-slider">
      <span>{label}</span>
      <input type="range" min={range.min} max={range.max} step={range.step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  )
}
