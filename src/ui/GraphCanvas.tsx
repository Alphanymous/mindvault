import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from 'react'
import { createCloudLayout, type CloudLayout, type Forces } from '../core/cloudLayout'
import { createForceLayout } from '../core/forceLayout'
import { regionHues, regionOf, regionOfFolder, regionRgb } from '../core/clusters'
import { hash01 } from '../core/hash'
import type { GraphData, GraphNode } from '../core/types'
import { useAppState } from '../data/store'
import {
  AMBIENT_LIMIT,
  ballDepths,
  LITE_LIMIT,
  centreOn,
  cloudStats,
  fitView,
  lookOf,
  newPlaced,
  pick,
  place,
  placePoint,
  MAX_PITCH,
  regionDepth,
  sizeOf,
  swayAngle,
  unplace,
  type CloudStats,
  type Frame,
  type Point,
  type Look,
  type Placed,
  type View,
} from './cloudGeometry'
import { LABEL_SIZE, labelRequests } from './cloudLabelRules'
import { DEFAULT_DISPLAY, type GraphDisplay } from './graphSettings'
import { createAtlasScene, type AtlasScene } from './graphAtlas'
import { placeLabels, type PlacedLabel } from './graphLabels'
import {
  drawBrightSky,
  drawItemShape,
  drawLabelPill,
  drawLabelText,
  drawRegionName,
  drawRipple,
  easeInOut,
  flareSprite,
  glowSprite,
  hazeSprite,
  kindColor,
  makeDust,
  makeSky,
  muteColor,
  neonRgb,
  paintBackdrop,
  paintNeonBackdrop,
  pillFont,
  readPalette,
  regionFont,
  type Dust,
  type Palette,
  type RGB,
} from './graphFx'

export interface GraphHandle {
  zoomBy(factor: number): void
  fit(): void
  focusSelected(): void
  /** Turn the slow sway of the cloud on or off; returns the new state. */
  toggleSpin(): boolean
  /** Lay the cloud out again from scratch, so you can watch it come together. */
  animate(): void
  /** Fly to a region's patch of the cloud (top-level folder). */
  focusRegion(name: string): void
}

interface Props {
  data: GraphData
  selectedId: string | null
  onSelect(id: string | null): void
  onOpen(node: GraphNode): void
  compact?: boolean
  /** Ids that match the search: they stay bright, everything else dims. Null when not searching. */
  highlight?: Set<string> | null
  /** Cloud (default), Atlas (orbs per region on a ring) or Space (the cloud in 3D: drag to orbit, it turns by itself). */
  view?: GraphViewKind
  /** The note under the pointer changed (null when it left every note). */
  onHover?(id: string | null): void
  /** How the graph is drawn (style, arrows, sizes, when names show). Defaults to the glowing look. */
  display?: GraphDisplay
  /** The layout's user forces; changing them moves the cloud to its new balance without a new layout. */
  forces?: Forces
  /** Colour groups: star id to '#rrggbb', overriding its region colour. */
  groupColors?: Map<string, string> | null
}

/** Without a display prop (the dashboard preview) the graph keeps its glowing look. */
const CANVAS_DISPLAY: GraphDisplay = { ...DEFAULT_DISPLAY, style: 'glow' }
/** Stars style: lines are a quiet grey (lit ones keep their colour), and the busiest notes count as hubs. */
const STAR_LINK = 'rgb(150,162,186)'
/** Neon style: lines a cool grey, quieter than the stars style's, so the coloured dots carry the picture. */
const NEON_LINK = 'rgb(118,128,150)'
/** Neon style: a line longer than this share of the cloud's radius on screen counts as long, and is drawn at NEON_FAR_ALPHA. */
const NEON_LINK_REACH = 0.5
const NEON_FAR_ALPHA = 0.22
const HUB_SHARE = 0.08
const MIN_HUB_DEGREE = 3
/** Text fade: names wait for this much more (or less) zoom at the slider's ends. */
const TEXT_FADE_RANGE = 1.5
const hexRgb = (hex: string): RGB => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)]

export type GraphViewKind = 'cloud' | 'atlas' | 'space'

/** Space view: how far it leans back to start with, how fast it turns by itself and how a drag turns it. */
const SPACE_PITCH = -0.38
const SPACE_SPIN = 0.16
const ORBIT_PER_PX = 0.0085

const RIPPLE_MS = 1100
const TAP_MS = 380
/** Layout steps per frame after the first unfold (a drag reheats it): steady motion you can follow. */
const LIVE_TICKS = 2
/** How much a drag stirs the layout: neighbours follow, and a dropped note eases back instead of leaping. */
const DRAG_HEAT = 0.1
const SIGNALS = 24
/** At most this many of the busiest stars wear a lens flare; more would wash the cloud out. */
const FLARES = 18
/** Points along a travelling pulse's tail, and how far apart they are (share of the line). */
const COMET_TAIL = 5
const COMET_GAP = 0.028
/** Above this many lines, the soft glow pass under them is skipped to keep frames cheap. */
const EDGE_GLOW_LIMIT = 2500
/** Floating panels a label must never sit under, looked up in the page around the canvas. */
const PANELS = '.graph-search-wrap, .graph-hud, .atlas, .graph-settings, .graph-panel, .graph-card, .graph-zoom, .graph-options-btn, .galaxy-cta, .graph-gizmo'
/** The phone's bottom tab bar, a panel only where it lies over the canvas. */
const TAB_BAR = '.tabbar'
/** Clearance around panels; also covers the card's 8 px pop-in offset while it animates. */
const PANEL_PAD = 8
/** Each label size has one font, so placement measures what drawLabelPill / drawRegionName draw. */
const fontForSize = (size: number) =>
  size === LABEL_SIZE.region ? regionFont(size) : pillFont(size, size === LABEL_SIZE.strong || size === LABEL_SIZE.hub)

interface EdgeGroup { css: string; link: boolean; pairs: number[] }
interface Box { x: number; y: number; w: number; h: number }

/** Everything the frame loop reads and writes, kept outside React state so frames never re-render. */
interface Scene {
  layout: CloudLayout
  looks: Look[]
  colors: RGB[]
  /** Per node, worked out once per data or theme change: its colour as CSS and its glow sprite. */
  css: string[]
  /** Neon style: each node's colour pulled towards grey, for leaves (notes with one link or none). */
  muted: string[]
  sprites: HTMLCanvasElement[]
  /** Every node, busiest first (neighbour lists are sorted the same way). */
  ranked: Int32Array
  regionOfNode: Int32Array
  regionNames: string[]
  regionColors: RGB[]
  neighbours: number[][]
  edgeGroups: EdgeGroup[]
  placed: Placed
  order: number[]
  stats: CloudStats
  angle: number
  highlight: Set<number> | null
  /** Id last seen in props (undefined before the first), and its index. */
  selectedId: string | null | undefined
  selected: number
  hover: number
  view: View
  fitScale: number
  autoFit: boolean
  fitted: boolean
  flight: { from: View; to: View; t0: number; dur: number } | null
  spin: boolean
  amp: number
  reveal: { zoom: boolean } | null
  ripple: { idx: number; t0: number } | null
  signals: { edge: number; t: number; speed: number; cycle: number }[]
  settledReported: boolean
  /** Screen positions are current for this layout (false until its first frame is drawn). */
  drawn: boolean
  /** Space view: the turn around the vertical axis, the tilt, and the tilt it is easing towards. */
  yaw: number
  pitch: number
  pitchTo: number
  /** Space view: someone is turning it by hand, so it doesn't turn by itself. */
  orbiting: boolean
  /** Stars style: a note with at least this many connections is drawn as a bright hub. */
  hubDegree: number
}

type DevWindow = Window & { __graphSettledAt?: number; __graphPerf?: { drawMs: number; slowFrames: number }; __graphLabels?: PlacedLabel[]; __graphNodes?: () => { id: string; label: string; x: number; y: number; r: number }[] }

function emptyScene(): Scene {
  return {
    layout: createCloudLayout({ nodes: [], edges: [] }),
    looks: [], colors: [], css: [], muted: [], sprites: [], ranked: new Int32Array(0), regionOfNode: new Int32Array(0), regionNames: [], regionColors: [], neighbours: [], edgeGroups: [],
    placed: newPlaced(0), order: [], stats: { mx: 0, my: 0, radius: 1 }, angle: 0,
    highlight: null, selectedId: undefined, selected: -1, hover: -1,
    view: { x: 0, y: 0, scale: 1 }, fitScale: 1, autoFit: true, fitted: false, flight: null,
    spin: true, amp: 0, reveal: null, ripple: null, signals: [], settledReported: false, drawn: false,
    yaw: 0, pitch: 0, pitchTo: 0, orbiting: false, hubDegree: Infinity,
  }
}

export const GraphCanvas = forwardRef<GraphHandle, Props>(function GraphCanvas({ data, selectedId, onSelect, onOpen, compact, highlight, view = 'cloud', onHover, display, forces, groupColors }, ref) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  /** Space view's axis marker: three lines and a yaw / pitch read-out, updated by the frame loop without React. */
  const gizmoRef = useRef<HTMLDivElement>(null)
  const sceneRef = useRef<Scene>(emptyScene())
  const sizeRef = useRef({ w: 300, h: 300, dpr: 1 })
  const paletteRef = useRef<Palette | null>(null)
  const propsRef = useRef({ onSelect, onOpen, onHover, compact: !!compact, selectedId, highlight, view, display: display ?? CANVAS_DISPLAY, forces, groupColors, data })
  propsRef.current = { onSelect, onOpen, onHover, compact: !!compact, selectedId, highlight, view, display: display ?? CANVAS_DISPLAY, forces, groupColors, data }
  const isSpace = () => propsRef.current.view === 'space' && !propsRef.current.compact
  /** The Atlas scene while view is 'atlas'; the frame loop and pointer input hand over to it. */
  const atlasRef = useRef<AtlasScene | null>(null)
  const calm = useRef(typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches).current
  /** Ask for a redraw; restarts the frame loop if it had stopped. Set by the render-loop effect. */
  const kickRef = useRef<(stale?: boolean) => void>(() => {})
  /** Floating panels over the canvas, in canvas coordinates; read by the frame loop when the page changes. */
  const obstaclesRef = useRef<Box[]>([])
  /** Hands the current panels and free frame to the Atlas scene (set by the render-loop effect). */
  /** Notes by id of the current data, read by pointer input. */
  const nodeByIdRef = useRef(new Map<string, GraphNode>())
  nodeByIdRef.current = useMemo(() => new Map(data.nodes.map((n) => [n.id, n])), [data])
  const syncAtlasRef = useRef<() => void>(() => {})
  // Region colours come from every live note, never the filtered graph, so they match the Atlas list and Clusters.
  const { items } = useAppState()
  const liveRegions = useMemo(() => [...new Set(items.filter((i) => !i.deleted).map((i) => regionOfFolder(i.folder)))].sort().join('\n'), [items])
  const liveRegionsRef = useRef(liveRegions)
  liveRegionsRef.current = liveRegions

  /** Neon: an Obsidian-like force simulation (short links, separate clusters); other styles: region lobes. */
  const makeLayout = (graph: GraphData, prev: CloudLayout | undefined) =>
    propsRef.current.display.style === 'neon' ? createForceLayout(graph, prev, propsRef.current.forces) : createCloudLayout(graph, prev, propsRef.current.forces)

  /** Colours and edge groups depend on the data and on the theme (tags and unwritten links use theme colours). */
  const restyle = () => {
    const sc = sceneRef.current
    const pal = (paletteRef.current ??= readPalette())
    const names = new Map<string, number>()
    sc.regionOfNode = Int32Array.from(sc.layout.nodes, (n) => {
      if (!n.region) return -1
      if (!names.has(n.region)) names.set(n.region, names.size)
      return names.get(n.region)!
    })
    sc.regionNames = [...names.keys()]
    const hues = regionHues([...sc.regionNames, ...liveRegionsRef.current.split('\n').filter(Boolean)])
    // Neon style: every region at full saturation, each note a shade of it; other styles keep the shared region colours.
    const neon = propsRef.current.display.style === 'neon'
    sc.regionColors = sc.regionNames.map((r) => (neon ? neonRgb(hues.get(r)!) : regionRgb(hues.get(r)!)))
    const groupOf = propsRef.current.groupColors
    sc.colors = sc.layout.nodes.map((n, i) => {
      const grouped = groupOf?.get(n.id)
      if (grouped) return hexRgb(grouped)
      const r = sc.regionOfNode[i]
      if (r < 0) return kindColor(pal, n.node)
      return neon && n.node.kind === 'item' ? neonRgb(hues.get(sc.regionNames[r])!, n.id) : sc.regionColors[r]
    })
    sc.css = sc.colors.map((c) => `rgb(${c[0]},${c[1]},${c[2]})`)
    sc.muted = sc.colors.map((c) => {
      const m = muteColor(c)
      return `rgb(${m[0]},${m[1]},${m[2]})`
    })
    sc.sprites = sc.colors.map((c) => glowSprite(c))
    // Lines take the colour of the node they leave from; direct [[links]] a little brighter.
    const groups = new Map<string, EdgeGroup>()
    for (const e of sc.layout.edges) {
      const c = sc.colors[e.a], link = e.kind === 'link', k = link ? 0.3 : 0
      const css = `rgb(${Math.round(c[0] + (255 - c[0]) * k)},${Math.round(c[1] + (255 - c[1]) * k)},${Math.round(c[2] + (255 - c[2]) * k)})`
      const key = css + link
      let group = groups.get(key)
      if (!group) groups.set(key, (group = { css, link, pairs: [] }))
      group.pairs.push(e.a, e.b)
    }
    sc.edgeGroups = [...groups.values()]
  }

  const syncHighlight = () => {
    const sc = sceneRef.current
    const ids = propsRef.current.highlight
    sc.highlight = ids ? new Set([...ids].map((id) => sc.layout.index.get(id) ?? -1).filter((i) => i >= 0)) : null
  }

  const ambientOn = () => !calm && sceneRef.current.layout.nodes.length <= AMBIENT_LIMIT

  /** Frame the cloud; on a wide canvas, beside tall side panels (the open Atlas list, the selected note's card). */
  const fitFrame = (): Frame => {
    const { w, h } = sizeRef.current
    let left = 0, right = 0, top = 0, bottom = 0
    for (const o of obstaclesRef.current) {
      if (o.w >= w * 0.6) {
        // a strip across the canvas (the search bar on a phone, a tab bar over the canvas)
        if (o.y + o.h / 2 < h / 2) top = Math.max(top, o.y + o.h)
        else bottom = Math.max(bottom, h - o.y)
      } else if (o.h >= h * 0.25) {
        if (o.x + o.w / 2 < w / 2) left = Math.max(left, o.x + o.w)
        else right = Math.max(right, w - o.x)
      }
    }
    if (w - left - right < Math.max(420, w * 0.55)) left = right = 0
    if (h - top - bottom < h * 0.6) top = bottom = 0
    return { x: left, y: top, w: w - left - right, h: h - top - bottom }
  }

  const fitTarget = (): View => {
    const sc = sceneRef.current
    const frame = fitFrame()
    const v = isSpace()
      ? fitView(sc.layout.nodes, sc.looks, cloudStats(sc.layout.nodes), frame, false, 0.1, { pitch: sc.pitchTo })
      : fitView(sc.layout.nodes, sc.looks, cloudStats(sc.layout.nodes), frame, sc.spin && ambientOn() && propsRef.current.display.style !== 'neon')
    if (sc.layout.nodes.length) sc.fitScale = v.scale
    return v
  }

  const flyTo = (to: View) => {
    const sc = sceneRef.current
    sc.autoFit = false
    if (calm) sc.view = to
    else sc.flight = { from: { ...sc.view }, to, t0: -1, dur: 650 }
    kickRef.current()
  }

  const scaleLimits = () => {
    const f = sceneRef.current.fitScale || 1
    return { min: f * 0.3, max: f * 14 }
  }

  const zoomAt = (factor: number, px: number, py: number) => {
    const sc = sceneRef.current
    const { min, max } = scaleLimits()
    const scale = Math.max(min, Math.min(max, sc.view.scale * factor)), ratio = scale / sc.view.scale
    sc.view = { x: px - (px - sc.view.x) * ratio, y: py - (py - sc.view.y) * ratio, scale }
    sc.autoFit = false
    sc.flight = null
    kickRef.current()
  }

  /** Atlas focus() and back() clear the scene's selection; tell the app so its note card closes with the ring. */
  const deselectAfterAtlasMove = () => {
    if (propsRef.current.selectedId) propsRef.current.onSelect(null)
  }

  useImperativeHandle(ref, () => ({
    zoomBy: (factor) => {
      const atlas = atlasRef.current
      if (atlas) {
        const f = fitFrame()
        atlas.zoomAt(factor, f.x + f.w / 2, f.y + f.h / 2)
        kickRef.current()
      } else zoomAt(factor, sizeRef.current.w / 2, sizeRef.current.h / 2)
    },
    fit: () => {
      if (atlasRef.current) {
        atlasRef.current.fit()
        deselectAfterAtlasMove()
        kickRef.current()
        return
      }
      const sc = sceneRef.current
      sc.flight = null
      sc.autoFit = true
      sc.fitted = false
      kickRef.current()
    },
    focusSelected: () => {
      const sc = sceneRef.current
      if (atlasRef.current) {
        atlasRef.current.setSelected(propsRef.current.selectedId, true)
        kickRef.current()
        return
      }
      if (sc.selected < 0) return
      const { w, h } = sizeRef.current
      const scale = Math.min(scaleLimits().max, Math.max(sc.view.scale, sc.fitScale * 2))
      flyTo(centreOn(sc.placed.sx[sc.selected], sc.placed.sy[sc.selected], sc.view, w, h, scale))
    },
    animate: () => {
      if (atlasRef.current) return
      // No warm start and no head start: every note flies out from the middle while you watch.
      adoptLayout(makeLayout(propsRef.current.data, undefined), undefined, 0)
    },
    toggleSpin: () => {
      const sc = sceneRef.current
      sc.spin = !sc.spin
      atlasRef.current?.setSpin(sc.spin)
      kickRef.current()
      return sc.spin
    },
    focusRegion: (name) => {
      if (atlasRef.current) {
        atlasRef.current.focus(name || null)
        deselectAfterAtlasMove()
        kickRef.current()
        return
      }
      const sc = sceneRef.current
      const c = sc.layout.regionCentres().get(name)
      if (!c) return
      const { w, h } = sizeRef.current
      const space = isSpace()
      const at = placePoint(c.x, c.y, regionDepth(name), sc.stats, sc.view, sc.angle, space ? 1 : sc.amp, undefined, space ? sc.pitch : 0)
      const { max } = scaleLimits()
      const scale = Math.max(sc.fitScale, Math.min(max, (Math.min(w, h) * 0.8) / (2.4 * Math.max(20, c.radius))))
      flyTo(centreOn(at.x, at.y, sc.view, w, h, scale))
    },
  }))

  // Canvas size, backdrop, palette, the frame loop and pointer input. Declared first, so the size is known
  // before the first layout is framed.
  useEffect(() => {
    const wrap = wrapRef.current!
    const canvas = canvasRef.current!
    const ctx = canvas.getContext('2d')!
    const isCompact = () => propsRef.current.compact
    const sky = makeSky(isCompact() ? 60 : 260)
    const dust: Dust[] = makeDust(isCompact() ? 70 : 240)
    let backdrop: HTMLCanvasElement | null = null
    /** Style the backdrop was painted for; the neon style has its own calm sky. */
    let backdropNeon = false
    let raf = 0
    let alive = true
    let visible = true
    let dirty = true
    let lastDraw = -Infinity
    let lastFrame = 0
    let slowFrames = 0
    let drawMs = 0
    let obstaclesStale = true
    let atlasMoving = false
    const widths = new Map<string, number>()
    const nodeById = { get: (id: string) => nodeByIdRef.current.get(id) }
    const dustPoint: Point = { x: 0, y: 0, f: 1 }

    const kick = (stale = false) => {
      dirty = true
      if (stale) obstaclesStale = true
      if (!raf && alive) raf = requestAnimationFrame(frame)
    }
    kickRef.current = kick

    const repaint = () => {
      const { w, h, dpr } = sizeRef.current
      backdropNeon = propsRef.current.display.style === 'neon'
      backdrop = backdropNeon ? paintNeonBackdrop(w, h, dpr, sky) : paintBackdrop(w, h, dpr, (paletteRef.current ??= readPalette()), sky, isCompact())
    }
    const resize = () => {
      const r = wrap.getBoundingClientRect()
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      sizeRef.current = { w: Math.max(40, r.width), h: Math.max(40, r.height), dpr }
      canvas.width = Math.round(sizeRef.current.w * dpr)
      canvas.height = Math.round(sizeRef.current.h * dpr)
      repaint()
      const sc = sceneRef.current
      if (sc.autoFit) sc.fitted = false
      atlasRef.current?.resize(sizeRef.current.w, sizeRef.current.h, dpr)
      kick(true)
    }
    resize()
    const ro = new ResizeObserver(resize)
    ro.observe(wrap)
    const theme = new MutationObserver(() => {
      paletteRef.current = readPalette()
      repaint()
      restyle()
      kick()
    })
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-palette'] })
    // Panels opening, closing or moving: labels must keep clear of them.
    // The graph page holds the floating panels; the canvas may sit one level down, inside its stage.
    const page = wrap.closest('.graph-page') ?? wrap.parentElement ?? wrap
    const panels = new MutationObserver(() => kick(true))
    panels.observe(page, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] })
    const io = new IntersectionObserver((e) => {
      visible = e.some((x) => x.isIntersecting)
      if (visible) kick()
    })
    io.observe(wrap)
    const onVisibility = () => document.visibilityState === 'visible' && kick()
    document.addEventListener('visibilitychange', onVisibility)
    // Label widths are cached; a web font arriving late changes them.
    const onFonts = () => {
      widths.clear()
      kick()
    }
    document.fonts?.addEventListener('loadingdone', onFonts)

    /**
     * Panels around the canvas, padded by PANEL_PAD: getBoundingClientRect includes transforms, so a panel still
     * playing its entrance (the card pops in from 8 px lower) reads a little off until it ends, when we read again.
     * The tab bar counts only where it covers the canvas.
     */
    const readObstacles = () => {
      const cr = canvas.getBoundingClientRect()
      const els = [...page.querySelectorAll(PANELS), ...document.querySelectorAll(TAB_BAR)]
      obstaclesRef.current = els.flatMap((el) => {
        const r = el.getBoundingClientRect()
        const x = r.left - cr.left - PANEL_PAD, y = r.top - cr.top - PANEL_PAD, w = r.width + 2 * PANEL_PAD, h = r.height + 2 * PANEL_PAD
        const covers = r.width && r.height && x < cr.width && y < cr.height && x + w > 0 && y + h > 0
        return covers ? [{ x, y, w, h }] : []
      })
      obstaclesStale = false
      syncAtlas()
    }
    const syncAtlas = () => {
      const atlas = atlasRef.current
      if (!atlas) return
      atlas.setObstacles(obstaclesRef.current)
      atlas.setFrame(fitFrame())
    }
    syncAtlasRef.current = () => {
      readObstacles()
      kick()
    }
    const onSettle = () => kick(true)
    page.addEventListener('animationend', onSettle, true)
    page.addEventListener('transitionend', onSettle, true)
    const measure = (text: string, size: number) => {
      const key = size + '|' + text
      let width = widths.get(key)
      if (width === undefined) {
        if (widths.size > 4000) widths.clear()
        ctx.font = fontForSize(size)
        width = ctx.measureText(text).width
        widths.set(key, width)
      }
      return width
    }

    function frame(now: number) {
      raf = 0
      if (!alive || !visible || document.visibilityState === 'hidden') return
      const sc = sceneRef.current
      const ambient = ambientOn()
      const dt = Math.min(0.1, Math.max(0, (now - lastFrame) / 1000))
      lastFrame = now
      let busy = false
      if (obstaclesStale) readObstacles()

      const atlas = atlasRef.current
      if (atlas) {
        // Atlas: its own scene. Frames run only while it moves (flight, intro, satellites) or something changed.
        if (dirty || (atlasMoving && now - lastDraw >= (isCompact() ? 40 : 33) - 2)) {
          const { dpr } = sizeRef.current
          ctx.setTransform(1, 0, 0, 1, 0, 0)
          ctx.globalCompositeOperation = 'source-over'
          ctx.globalAlpha = 1
          if (backdrop) ctx.drawImage(backdrop, 0, 0)
          else ctx.clearRect(0, 0, canvas.width, canvas.height)
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
          atlasMoving = atlas.draw(ctx, now)
          if (import.meta.env.DEV) (window as DevWindow).__graphLabels = atlas.labels()
          dirty = false
          lastDraw = now
        }
        if (atlasMoving || dirty) raf = requestAnimationFrame(frame)
        return
      }

      if (!sc.layout.settled) {
        if (sc.settledReported) {
          // Once unfolded (a drag reheats it), the layout runs at a steady pace, so the cloud moves as you watch:
          // a time budget here would re-settle it every frame, yanking the rest about and snapping a dropped note.
          for (let i = 0; i < LIVE_TICKS && sc.layout.tick(); i++);
        } else {
          // While the cloud unfolds the layout gets most of each frame; more when drawing is slow (big vaults, phones).
          const stop = performance.now() + (isCompact() ? 6 : drawMs > 16 ? 14 : 9)
          do sc.layout.tick()
          while (!sc.layout.settled && performance.now() < stop)
        }
        busy = dirty = true
      }
      if (sc.layout.settled && !sc.settledReported) {
        sc.settledReported = true
        fitTarget()
        if (import.meta.env.DEV) (window as DevWindow).__graphSettledAt = performance.now()
      }

      const space = isSpace()
      if (space) {
        // Space: the tilt eases to where it is going; the cloud turns by itself unless held, or a star is selected
        // (so flying to it, or reading its card, isn't chased by the turn).
        if (sc.pitch !== sc.pitchTo) {
          const d = sc.pitchTo - sc.pitch
          sc.pitch = calm || Math.abs(d) < 0.002 ? sc.pitchTo : sc.pitch + d * Math.min(1, dt * 5)
          busy = dirty = true
        }
        if (sc.spin && !sc.orbiting && sc.selected < 0 && !calm) {
          sc.yaw = (sc.yaw + dt * SPACE_SPIN) % (Math.PI * 2)
          busy = dirty = true
        }
      }
      // The sway fades in and out instead of jumping when it is switched.
      const swayTo = sc.spin && ambient && !space ? 1 : 0
      if (sc.amp !== swayTo) {
        sc.amp = swayTo > sc.amp ? Math.min(1, sc.amp + dt * 0.8) : Math.max(0, sc.amp - dt * 0.8)
        busy = dirty = true
      }

      if (sc.autoFit && !sc.fitted) {
        const to = fitTarget()
        const v = sc.view
        if (calm) sc.view = to
        else sc.view = { x: v.x + (to.x - v.x) * 0.2, y: v.y + (to.y - v.y) * 0.2, scale: v.scale + (to.scale - v.scale) * 0.2 }
        const close = Math.abs(to.x - sc.view.x) < 0.5 && Math.abs(to.y - sc.view.y) < 0.5 && Math.abs(to.scale - sc.view.scale) < to.scale * 0.002
        if (sc.layout.settled && close) {
          sc.view = to
          sc.fitted = true
        }
        busy = dirty = true
      }
      if (sc.flight) {
        const fl = sc.flight
        if (fl.t0 < 0) fl.t0 = now
        const t = Math.min(1, (now - fl.t0) / fl.dur), e = easeInOut(t)
        sc.view = { x: fl.from.x + (fl.to.x - fl.from.x) * e, y: fl.from.y + (fl.to.y - fl.from.y) * e, scale: fl.from.scale + (fl.to.scale - fl.from.scale) * e }
        if (t >= 1) sc.flight = null
        busy = dirty = true
      }
      if (sc.reveal && sc.layout.settled && (sc.fitted || !sc.autoFit) && !sc.flight && sc.drawn) reveal()

      // After settling only the sway, drift and pulses move, at about 30 frames a second (25 in the preview).
      const animating = ambient || (!!sc.ripple && !calm)
      const interval = isCompact() ? 40 : 33
      // Unfolding: when a frame is costly to draw, draw less often so the layout settles sooner.
      const due = sc.layout.settled || now - lastDraw >= Math.min(150, drawMs * 2)
      if (due && (dirty || (animating && now - lastDraw >= interval - 2))) {
        const started = performance.now()
        draw(now)
        const spent = performance.now() - started
        drawMs = drawMs * 0.7 + spent * 0.3
        slowFrames = spent > 22 ? Math.min(30, slowFrames + 1) : Math.max(0, slowFrames - 1)
        if (import.meta.env.DEV) (window as DevWindow).__graphPerf = { drawMs, slowFrames }
        dirty = false
        lastDraw = now
      }
      if (busy || animating || dirty) raf = requestAnimationFrame(frame)
    }

    /** A selected note that sits off screen or under a panel is brought to the middle; "Open in graph" also zooms in. */
    function reveal() {
      const sc = sceneRef.current
      const r = sc.reveal!
      sc.reveal = null
      const i = sc.selected
      if (i < 0) return
      const { w, h } = sizeRef.current
      const x = sc.placed.sx[i], y = sc.placed.sy[i]
      const inset = 48
      const hidden = x < inset || y < inset || x > w - inset || y > h - inset || obstaclesRef.current.some((o) => x > o.x - 12 && x < o.x + o.w + 12 && y > o.y - 12 && y < o.y + o.h + 12)
      if (!r.zoom && !hidden) return
      const scale = r.zoom ? Math.min(scaleLimits().max, Math.max(sc.view.scale, sc.fitScale * 1.6)) : sc.view.scale
      flyTo(centreOn(x, y, sc.view, w, h, scale))
    }

    /** The axis marker in the Space view: where x, y and z point after the turn and tilt, and the angles in degrees. */
    let gizmoKey = ''
    function updateGizmo(space: boolean, yaw: number, pitch: number) {
      const el = gizmoRef.current
      if (!el) return
      const key = space ? `${Math.round((yaw * 180) / Math.PI)}|${Math.round((pitch * 180) / Math.PI)}` : 'off'
      if (key === gizmoKey) return
      gizmoKey = key
      el.hidden = !space
      if (!space) return
      const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch)
      // Same maths as cloudGeometry's turn: x' = x cos + z sin; y' = y cos(p) - (z cos - x sin) sin(p)
      const axis = (x: number, y: number, z: number) => {
        const across = x * cy + z * sy, turned = -x * sy + z * cy
        return [across * 15, (y * cp - turned * sp) * 15]
      }
      const ends = { x: axis(1, 0, 0), y: axis(0, -1, 0), z: axis(0, 0, 1) }
      for (const [k, [ex, ey]] of Object.entries(ends)) {
        const line = el.querySelector<SVGLineElement>(`line.${k}`)
        line?.setAttribute('x2', String(20 + ex))
        line?.setAttribute('y2', String(20 + ey))
      }
      const read = el.querySelector('.gizmo-read')
      const deg = (r: number) => `${Math.round((r * 180) / Math.PI)}°`
      if (read) read.textContent = `YAW ${deg(((yaw % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI))} · PITCH ${deg(-pitch)}`
    }

    function draw(now: number) {
      const sc = sceneRef.current
      const { w, h, dpr } = sizeRef.current
      const g = ctx
      const t = now / 1000
      const nodes = sc.layout.nodes
      const count = nodes.length
      const compactMode = isCompact()
      const ambient = ambientOn()
      const low = slowFrames > 8
      sc.drawn = true
      sc.stats = cloudStats(nodes)
      const space = isSpace()
      // Space: perspective is always on (amp 1) and the turn is the orbit; otherwise the gentle sway. Neon's Cloud
      // view is flat like Obsidian's: a sway turns notes by their depth, which smears each tight cluster into streaks.
      const flatCloud = !space && propsRef.current.display.style === 'neon'
      const amp = space ? 1 : flatCloud ? 0 : sc.amp
      const pitch = space ? sc.pitch : 0
      sc.angle = space ? sc.yaw : flatCloud ? 0 : swayAngle(t, sc.amp)
      if (sc.placed.sx.length !== count) sc.placed = newPlaced(count)
      place(nodes, sc.looks, sc.stats, sc.view, sc.angle, amp, t, ambient, sc.placed, pitch)
      updateGizmo(space, sc.angle, pitch)
      const { sx, sy, f } = sc.placed
      const scale = sc.view.scale
      const zoom = scale / (sc.fitScale || 1)
      const disp = propsRef.current.display
      const stars = disp.style === 'stars'
      const neon = disp.style === 'neon'
      /** Stars and neon share the quiet grey lines and leave out the region haze. */
      const flat = stars || neon
      /** Neon style: a note with one link or none is a quiet grey leaf. */
      const leaf = (i: number) => neon && nodes[i].node.kind === 'item' && nodes[i].degree <= 1 && !hub(i)
      if (neon !== backdropNeon) repaint()
      const radius = (i: number) => sizeOf(sc.looks[i], scale, f[i]) * disp.nodeSize
      const hub = (i: number) => nodes[i].node.kind === 'item' && nodes[i].degree >= sc.hubDegree

      g.setTransform(1, 0, 0, 1, 0, 0)
      g.globalCompositeOperation = 'source-over'
      g.globalAlpha = 1
      if (backdrop) g.drawImage(backdrop, 0, 0)
      else g.clearRect(0, 0, canvas.width, canvas.height)
      g.setTransform(dpr, 0, 0, dpr, 0, 0)
      // foreground sky stars: flared, and twinkling unless motion is reduced
      if (!low && !neon) drawBrightSky(g, sky, w, h, ambient ? t : null)
      // Twinkle: every star breathes a little, each at its own pace (steady with reduced motion).
      const twinkle = (i: number) => (ambient ? 0.8 + 0.2 * Math.sin(t * (1.1 + (i % 7) * 0.17) + ((i * 7.31) % 6.283)) : 1)

      const focus = sc.hover >= 0 ? sc.hover : sc.selected
      const near = focus >= 0 ? new Set([focus, ...sc.neighbours[focus]]) : null
      const hl = sc.highlight
      const dimmed = (i: number) => (!!near && !near.has(i)) || (!!hl && !hl.has(i) && i !== focus)

      // dust: faint specks around the cloud that sway with it
      g.globalCompositeOperation = 'lighter'
      if (count && !low && !neon) {
        g.fillStyle = 'rgb(190,205,225)'
        const R = sc.stats.radius
        for (const d of dust) {
          const p = placePoint(sc.stats.mx + Math.cos(d.angle) * d.r * R, sc.stats.my + Math.sin(d.angle) * d.r * R, d.zr, sc.stats, sc.view, sc.angle, amp, dustPoint, pitch, false)
          if (p.x < -4 || p.x > w + 4 || p.y < -4 || p.y > h + 4) continue
          g.globalAlpha = d.alpha
          const s = d.size * p.f
          g.fillRect(p.x, p.y, s, s)
        }
      }

      // regions: where each lobe sits on screen and how far it reaches; a soft glow in its colour behind it
      const rn = sc.regionNames.length
      const ax = new Float64Array(rn), ay = new Float64Array(rn), an = new Float64Array(rn), a2 = new Float64Array(rn)
      for (let i = 0; i < count; i++) {
        const r = sc.regionOfNode[i]
        if (r < 0 || nodes[i].node.kind !== 'item') continue
        ax[r] += sx[i]; ay[r] += sy[i]; an[r]++
      }
      for (let i = 0; i < count; i++) {
        const r = sc.regionOfNode[i]
        if (r < 0 || nodes[i].node.kind !== 'item') continue
        a2[r] += (sx[i] - ax[r] / an[r]) ** 2 + (sy[i] - ay[r] / an[r]) ** 2
      }
      const regionsOnScreen: { name: string; x: number; y: number }[] = []
      for (let r = 0; r < rn; r++) {
        if (!an[r]) continue
        const cx = ax[r] / an[r], cy = ay[r] / an[r]
        const reach = Math.max(28, Math.sqrt(a2[r] / an[r]) * 2.4)
        if (cx < -reach || cx > w + reach || cy < -reach || cy > h + reach) continue
        if (!flat) {
          g.globalAlpha = near || hl ? 0.35 : compactMode ? 0.7 : 0.85
          g.drawImage(hazeSprite(sc.regionColors[r]), cx - reach, cy - reach, reach * 2, reach * 2)
        }
        if (cx > 0 && cx < w && cy > 0 && cy < h) regionsOnScreen.push({ name: sc.regionNames[r], x: cx, y: cy })
      }

      // edges, one path per colour; those touching the focused node lit
      const edgeCount = sc.layout.edges.length
      const quiet = Math.max(0.07, Math.min(0.34, 6 / Math.sqrt(edgeCount + 1)))
      const width = (compactMode ? 0.6 : 0.7) * disp.linkWidth
      const off = (a: number, b: number) =>
        (sx[a] < -20 && sx[b] < -20) || (sx[a] > w + 20 && sx[b] > w + 20) || (sy[a] < -20 && sy[b] < -20) || (sy[a] > h + 20 && sy[b] > h + 20)
      g.lineCap = 'round'
      // 0: ordinary, 1: dimmed (outside the search), 2: lit (touches the focused node)
      const classOf = (a: number, b: number) => (focus >= 0 && (a === focus || b === focus) ? 2 : hl && !hl.has(a) && !hl.has(b) ? 1 : 0)
      // Neon style: long lines (reaching across the cloud) are drawn much fainter, so the eye sees the short local web.
      const reach = sc.stats.radius * scale * NEON_LINK_REACH, reach2 = reach * reach
      const far = (a: number, b: number) => (sx[a] - sx[b]) ** 2 + (sy[a] - sy[b]) ** 2 > reach2
      for (const pass of [0, 1, 2]) {
        for (const grp of sc.edgeGroups) for (const span of neon && pass !== 2 ? [0, 1] : [-1]) {
          let any = false
          g.beginPath()
          for (let k = 0; k < grp.pairs.length; k += 2) {
            const a = grp.pairs[k], b = grp.pairs[k + 1]
            if (classOf(a, b) !== pass || off(a, b)) continue
            if (span >= 0 && far(a, b) !== (span === 1)) continue
            g.moveTo(sx[a], sy[a])
            g.lineTo(sx[b], sy[b])
            any = true
          }
          if (!any) continue
          const grey = neon ? NEON_LINK : STAR_LINK
          g.strokeStyle = flat && pass !== 2 ? grey : grp.css
          if (pass === 2) {
            // lit lines: a wide soft glow, the line itself, then light flowing along it towards the focus
            g.globalAlpha = 0.22
            g.lineWidth = width * 7
            g.stroke()
            g.globalAlpha = 0.95
            g.lineWidth = width * 2.2
            g.stroke()
            if (!calm) {
              g.setLineDash([1.5, 9])
              g.lineDashOffset = -t * 34
              g.strokeStyle = 'rgba(255,255,255,0.95)'
              g.lineWidth = width * 2.6
              g.stroke()
              g.setLineDash([])
            }
          } else {
            const base = (grp.link ? (focus >= 0 ? 0.12 : 0.42) : focus >= 0 ? 0.05 : quiet) * (stars ? 0.7 : neon ? 0.5 : 1)
            const alpha = pass === 1 ? base * 0.25 : base
            if (pass === 0 && !low && !neon && edgeCount < EDGE_GLOW_LIMIT) {
              // a soft glow under each line, in the line's own colour, so the web reads as light
              g.strokeStyle = grp.css
              g.globalAlpha = alpha * (grp.link ? 0.4 : 0.28)
              g.lineWidth = width * (grp.link ? 5 : 3.5)
              g.stroke()
              g.strokeStyle = flat ? grey : grp.css
            }
            g.globalAlpha = alpha * (span === 1 ? NEON_FAR_ALPHA : 1)
            g.lineWidth = width * (grp.link ? (neon ? 1.15 : 1.4) : neon ? 0.85 : 1)
            g.stroke()
          }
        }
      }

      // arrows: a small head on each [[link]], at the edge of the note it points to
      if (disp.arrows && zoom > 0.5) {
        const head = 2.5 + 2 * disp.linkWidth
        for (const e of sc.layout.edges) {
          if (e.kind !== 'link' || off(e.a, e.b)) continue
          const dx = sx[e.b] - sx[e.a], dy = sy[e.b] - sy[e.a], d = Math.hypot(dx, dy)
          const gap = radius(e.b) + 1.5
          if (d < gap + head * 2) continue
          const ux = dx / d, uy = dy / d, tx = sx[e.b] - ux * gap, ty = sy[e.b] - uy * gap
          const pass = classOf(e.a, e.b)
          g.globalAlpha = pass === 2 ? 0.95 : pass === 1 ? 0.12 : focus >= 0 ? 0.2 : 0.6
          g.fillStyle = flat && pass !== 2 ? (neon ? NEON_LINK : STAR_LINK) : sc.css[e.a]
          g.beginPath()
          g.moveTo(tx, ty)
          g.lineTo(tx - ux * head * 1.6 - uy * head * 0.7, ty - uy * head * 1.6 + ux * head * 0.7)
          g.lineTo(tx - ux * head * 1.6 + uy * head * 0.7, ty - uy * head * 1.6 - ux * head * 0.7)
          g.closePath()
          g.fill()
        }
      }

      // travelling pulses along connections, like signals passing between notes
      if (ambient && edgeCount && !compactMode && !low && !neon) {
        const step = Math.min(0.1, Math.max(0, (now - lastDraw) / 1000))
        if (sc.signals.length !== Math.min(SIGNALS, edgeCount)) {
          sc.signals = Array.from({ length: Math.min(SIGNALS, edgeCount) }, (_, k) => ({
            edge: Math.floor(hash01('signal' + k, 1) * edgeCount), t: hash01('signal' + k, 2), speed: 0.12 + hash01('signal' + k, 3) * 0.2, cycle: 0,
          }))
        }
        sc.signals.forEach((s, k) => {
          s.t += s.speed * step
          if (s.t > 1) {
            s.t = 0
            s.cycle++
            s.edge = Math.floor(hash01(`signal${k}:${s.cycle}`, 1) * edgeCount)
          }
          const e = sc.layout.edges[s.edge]
          if (!e || (near && !(near.has(e.a) && near.has(e.b))) || (hl && !hl.has(e.a) && !hl.has(e.b))) return
          // a comet: a bright head with a white-hot core and a fading tail behind it
          const fade = Math.sin(Math.PI * s.t)
          const col = sc.colors[e.a]
          for (let k = COMET_TAIL; k >= 0; k--) {
            const at = s.t - k * COMET_GAP
            if (at < 0) continue
            const x = sx[e.a] + (sx[e.b] - sx[e.a]) * at, y = sy[e.a] + (sy[e.b] - sy[e.a]) * at
            const size = k === 0 ? 14 : 9 * (1 - k / (COMET_TAIL + 1))
            g.globalAlpha = fade * (k === 0 ? 0.95 : 0.5 * (1 - k / (COMET_TAIL + 1)))
            g.drawImage(glowSprite(col, 64), x - size / 2, y - size / 2, size, size)
          }
          const hx = sx[e.a] + (sx[e.b] - sx[e.a]) * s.t, hy = sy[e.a] + (sy[e.b] - sy[e.a]) * s.t
          g.globalAlpha = fade
          g.fillStyle = 'rgb(255,255,255)'
          g.fillRect(hx - 0.9, hy - 0.9, 1.8, 1.8)
        })
      }

      // nodes, far to near: glows first (added light), then the shapes on top
      const order = sc.order
      if (order.length !== count) {
        order.length = 0
        for (let i = 0; i < count; i++) order.push(i)
      }
      // Far to near. Depth changes little between frames, so insertion sort on last frame's order is nearly O(n).
      if (amp > 0) {
        for (let k = 1; k < count; k++) {
          const v = order[k], fv = f[v]
          let j = k - 1
          while (j >= 0 && f[order[j]] > fv) { order[j + 1] = order[j]; j-- }
          order[j + 1] = v
        }
      }
      const lite = count > LITE_LIMIT && zoom < 2
      const visibleNode = (i: number, r: number) => sx[i] > -r * 4 && sx[i] < w + r * 4 && sy[i] > -r * 4 && sy[i] < h + r * 4
      for (const i of order) {
        const kind = nodes[i].node.kind
        if (lite && kind === 'item') continue
        const r = radius(i)
        if (!visibleNode(i, r) || (low && kind === 'item' && r < 3 && i !== focus)) continue
        // Stars style: every star gets a small bloom; hubs and the focus a full glow. The crisp dot is drawn on top.
        // Neon style: a tight halo on coloured dots, a wider one on hubs and the focus, none on grey leaves.
        const full = !flat || i === focus || hub(i)
        if (!full && (low || kind !== 'item' || leaf(i))) continue
        const halo = full ? r * (kind === 'folder' ? 2.6 : neon ? 3 : 3.4) * (i === focus ? 1.5 : 1) : r * (neon ? 2.1 : 2.4)
        const bloom = stars ? (full ? 0.6 : 0.4) : neon ? (full ? 0.7 : 0.65) : 1
        g.globalAlpha = (dimmed(i) ? 0.15 : 1) * (kind === 'tag' ? 0.5 : 0.8) * bloom * twinkle(i)
        g.drawImage(sc.sprites[i], sx[i] - halo, sy[i] - halo, halo * 2, halo * 2)
      }
      // lens flares on the busiest stars and the focus, turning slowly
      if (!lite && !low && !neon) {
        let shown = 0
        const flare = (i: number) => {
          const r = radius(i)
          if (!visibleNode(i, r)) return
          const big = i === focus || i === sc.selected
          const size = r * (big ? 15 : 10) * (stars ? 1 : 0.85)
          g.globalAlpha = (dimmed(i) ? 0.08 : big ? 0.95 : 0.6) * twinkle(i)
          g.save()
          g.translate(sx[i], sy[i])
          if (!calm) g.rotate(t * 0.06 + ((i * 2.17) % 6.283))
          g.drawImage(flareSprite(sc.colors[i]), -size / 2, -size / 2, size, size)
          g.restore()
        }
        for (let k = 0; k < sc.ranked.length && shown < FLARES; k++) {
          const i = sc.ranked[k]
          if (i === focus || i === sc.selected || !hub(i)) continue
          flare(i)
          shown++
        }
        if (focus >= 0 && focus < count) flare(focus)
        if (sc.selected >= 0 && sc.selected < count && sc.selected !== focus) flare(sc.selected)
      }
      g.globalCompositeOperation = 'source-over'
      for (const i of order) {
        const n = nodes[i].node
        const r = radius(i)
        if (!visibleNode(i, r)) continue
        const css = sc.css[i]
        const alpha = dimmed(i) ? 0.15 : 1
        g.globalAlpha = alpha
        if (lite && n.kind === 'item') {
          const side = Math.max(1.6, r)
          g.fillStyle = css
          g.fillRect(sx[i] - side / 2, sy[i] - side / 2, side, side)
        } else if (neon && n.kind === 'item') {
          // a small vivid dot; a hub is a larger white dot with a thin ring in its colour; a leaf a quiet grey dot
          const big = hub(i)
          const quiet = leaf(i)
          g.fillStyle = big ? 'rgb(248,250,253)' : quiet ? sc.muted[i] : css
          g.globalAlpha = alpha * (quiet ? 0.8 : 1)
          g.beginPath()
          g.arc(sx[i], sy[i], Math.max(1.2, r * (big ? 1 : quiet ? 0.5 : 0.68)), 0, Math.PI * 2)
          g.fill()
          if (big) {
            g.strokeStyle = css
            g.globalAlpha = alpha * 0.85
            g.lineWidth = Math.max(1, r * 0.2)
            g.stroke()
          }
        } else if (stars && n.kind === 'item') {
          // a dot in its colour; a hub is a bright white dot ringed in its colour
          const big = hub(i)
          g.fillStyle = big ? 'rgb(246,248,252)' : css
          g.beginPath()
          g.arc(sx[i], sy[i], Math.max(1.4, r * (big ? 0.95 : 0.72)), 0, Math.PI * 2)
          g.fill()
          if (big) {
            g.strokeStyle = css
            g.globalAlpha = alpha * 0.9
            g.lineWidth = Math.max(1, r * 0.22)
            g.stroke()
          }
        } else if (n.kind === 'item') drawItemShape(g, n.itemType ?? 'note', sx[i], sy[i], r, css)
        else if (n.kind === 'folder' || n.kind === 'tag') {
          g.fillStyle = css
          g.globalAlpha = alpha * (n.kind === 'folder' ? 0.9 : 0.55)
          g.beginPath()
          g.arc(sx[i], sy[i], r * (n.kind === 'folder' ? 0.75 : 0.6), 0, Math.PI * 2)
          g.fill()
          g.strokeStyle = css
          g.globalAlpha = alpha * 0.6
          g.lineWidth = Math.max(1, r * 0.16)
          g.beginPath()
          g.arc(sx[i], sy[i], r, 0, Math.PI * 2)
          g.stroke()
          g.globalAlpha = alpha
          g.fillStyle = 'rgba(255,252,248,0.92)'
          g.beginPath()
          g.arc(sx[i], sy[i], Math.max(1, r * 0.25), 0, Math.PI * 2)
          g.fill()
        } else {
          // an unwritten link: a dashed ring
          g.setLineDash([2.5, 3])
          g.strokeStyle = css
          g.globalAlpha = alpha * 0.8
          g.lineWidth = 1
          g.beginPath()
          g.arc(sx[i], sy[i], Math.max(3, r * 1.5), 0, Math.PI * 2)
          g.stroke()
          g.setLineDash([])
        }
        if (hl && hl.has(i) && i !== sc.selected) {
          g.globalAlpha = 0.72
          g.strokeStyle = css
          g.lineWidth = 1.2
          g.beginPath()
          g.arc(sx[i], sy[i], r * 1.8 + 4, 0, Math.PI * 2)
          g.stroke()
        }
      }

      // the selected note: a white ring, and a ripple when it was just picked
      if (sc.selected >= 0 && sc.selected < count) {
        const i = sc.selected
        g.globalAlpha = 1
        g.strokeStyle = 'rgba(255,255,255,0.92)'
        g.lineWidth = 1.5
        g.beginPath()
        g.arc(sx[i], sy[i], Math.max(7, radius(i) * 1.7) + (calm ? 0 : Math.sin(t * 3) * 0.8), 0, Math.PI * 2)
        g.stroke()
        // a targeting reticle: two arcs turning in opposite directions and four ticks (not in the calm neon style)
        if (!neon) {
          const ring = Math.max(13, radius(i) * 2.9)
          const spin = calm ? 0 : t * 0.9
          g.strokeStyle = sc.css[i]
          g.globalAlpha = 0.85
          g.lineWidth = 1.2
          for (const [from, dir] of [[0, 1], [Math.PI, 1], [Math.PI / 2, -1], [-Math.PI / 2, -1]] as const) {
            const r = dir > 0 ? ring : ring + 5
            const a = from + spin * dir
            g.beginPath()
            g.arc(sx[i], sy[i], r, a - 0.55, a + 0.55)
            g.stroke()
          }
          g.globalAlpha = 0.7
          for (let k = 0; k < 4; k++) {
            const a = (k * Math.PI) / 2 + Math.PI / 4 - spin * 0.5
            g.beginPath()
            g.moveTo(sx[i] + Math.cos(a) * (ring + 9), sy[i] + Math.sin(a) * (ring + 9))
            g.lineTo(sx[i] + Math.cos(a) * (ring + 14), sy[i] + Math.sin(a) * (ring + 14))
            g.stroke()
          }
        }
        g.globalAlpha = 1
      }
      const rip = sc.ripple
      if (rip && rip.idx < count) {
        if (rip.t0 < 0) rip.t0 = now
        const age = (now - rip.t0) / RIPPLE_MS
        if (age >= 1) sc.ripple = null
        else {
          const neighbours = sc.neighbours[rip.idx].map((n) => ({ x: sx[n], y: sy[n], halo: radius(n) * 5, col: sc.colors[n] }))
          drawRipple(g, { x: sx[rip.idx], y: sy[rip.idx] }, sc.colors[rip.idx], age, neighbours)
        }
      }

      // labels: one collision check for all of them, clear of each other, the edges and the panels
      g.globalCompositeOperation = 'source-over'
      const requests = labelRequests(
        { nodes, sx, sy, radius, w, h, focus, selected: sc.selected, neighbours: sc.neighbours, ranked: sc.ranked, highlight: hl, zoom: zoom * Math.pow(2, -disp.textFade * TEXT_FADE_RANGE), compact: compactMode, regions: regionsOnScreen, obstacles: obstaclesRef.current },
        measure,
      )
      const labels = placeLabels(requests, measure, { w, h }, obstaclesRef.current)
      for (const l of labels) {
        if (l.kind === 'region') {
          const r = sc.regionNames.indexOf(l.id.slice(7))
          g.globalAlpha = near || hl ? 0.45 : 0.95
          drawRegionName(g, l.text, l.box.x + l.box.w / 2, l.box.y + l.box.h / 2, l.size, sc.regionColors[r])
          continue
        }
        const i = sc.layout.index.get(l.id)!
        const strong = l.size === LABEL_SIZE.strong || l.size === LABEL_SIZE.hub
        g.globalAlpha = l.priority >= 990 ? 1 : dimmed(i) ? 0.4 : l.priority >= 800 ? 0.95 : 0.85
        if (neon) drawLabelText(g, l.text, l.box.x + l.box.w / 2, l.box.y, l.size, strong)
        else drawLabelPill(g, l.text, l.box.x + l.box.w / 2, l.box.y, l.size, sc.colors[i], strong)
      }
      g.globalAlpha = 1
      if (import.meta.env.DEV) (window as DevWindow).__graphLabels = labels
    }

    if (import.meta.env.DEV) {
      // test hook: where every node is on screen, so automated checks can click real nodes
      ;(window as DevWindow).__graphNodes = () => {
        const atlas = atlasRef.current
        if (atlas) return atlas.positions().map((p) => ({ ...p, label: nodeById.get(p.id)?.label ?? p.id }))
        const sc = sceneRef.current
        return sc.layout.nodes.map((n, i) => ({ id: n.id, label: n.node.label, x: sc.placed.sx[i], y: sc.placed.sy[i], r: sizeOf(sc.looks[i], sc.view.scale, sc.placed.f[i] || 1) }))
      }
    }

    // ---- pointer input: click selects, double-click opens, drag moves a node or pans, wheel and pinch zoom ----
    const pointers = new Map<number, { x: number; y: number }>()
    // `grab`: from the pointer to the dragged node's centre, so the node keeps the spot it was grabbed by.
    let drag: { node: number; start: { x: number; y: number }; last: { x: number; y: number }; grab: { x: number; y: number }; view: View; moved: boolean } | null = null
    let pinch: { distance: number; scale: number } | null = null
    let lastTap = 0
    let lastTapNode = -2

    const local = (e: PointerEvent | WheelEvent) => {
      const r = canvas.getBoundingClientRect()
      return { x: e.clientX - r.left, y: e.clientY - r.top }
    }
    const hit = (p: { x: number; y: number }, touch: boolean) => {
      const sc = sceneRef.current
      return pick(sc.looks, sc.placed, sc.view.scale, p.x, p.y, touch ? 16 : 8, undefined, propsRef.current.display.nodeSize)
    }

    // Atlas input: click an orb to fly in, a fanned note to select it (twice to open), empty space to go back.
    // One finger (or the mouse) pans; two fingers pinch-zoom around their midpoint and pan with it.
    let adrag: { id: number; start: { x: number; y: number }; last: { x: number; y: number }; moved: boolean } | null = null
    let apinch: { distance: number; mid: { x: number; y: number } } | null = null
    let aTap = { t: 0, id: '' }
    const fingers = () => {
      const [a, b] = [...pointers.values()]
      return { distance: Math.hypot(a.x - b.x, a.y - b.y), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } }
    }
    // Capture keeps a drag going outside the canvas. It throws if the pointer has already gone (a very quick tap),
    // and losing it is harmless, so it must never stop the press from being handled.
    const capture = (id: number) => {
      try {
        canvas.setPointerCapture?.(id)
      } catch {
        /* pointer already released */
      }
    }
    const atlasDown = (e: PointerEvent, atlas: AtlasScene) => {
      void atlas
      const p = local(e)
      pointers.set(e.pointerId, p)
      capture(e.pointerId)
      if (pointers.size === 2 && !isCompact()) {
        apinch = fingers()
        adrag = null
        return
      }
      if (pointers.size === 1) adrag = { id: e.pointerId, start: p, last: p, moved: false }
    }
    const atlasPinch = (atlas: AtlasScene) => {
      const now = fingers()
      if (apinch!.distance > 0 && now.distance > 0) atlas.zoomAt(now.distance / apinch!.distance, now.mid.x, now.mid.y)
      atlas.panBy(now.mid.x - apinch!.mid.x, now.mid.y - apinch!.mid.y)
      apinch = now
      kick()
    }
    const atlasMove = (e: PointerEvent, atlas: AtlasScene) => {
      const p = local(e)
      if (pointers.has(e.pointerId)) pointers.set(e.pointerId, p)
      if (apinch && pointers.size === 2) return atlasPinch(atlas)
      if (adrag && adrag.id !== e.pointerId) return
      if (!adrag) {
        const over = atlas.pick(p.x, p.y)
        if (atlas.setHover(over)) {
          canvas.style.cursor = over ? 'pointer' : isCompact() ? 'default' : 'grab'
          propsRef.current.onHover?.(over && over.kind !== 'orb' ? over.id : null)
          kick()
        }
        return
      }
      if (Math.hypot(p.x - adrag.start.x, p.y - adrag.start.y) > (e.pointerType === 'touch' ? 8 : 4)) adrag.moved = true
      if (!adrag.moved || isCompact()) return
      atlas.panBy(p.x - adrag.last.x, p.y - adrag.last.y)
      adrag.last = p
      kick()
    }
    const atlasUp = (e: PointerEvent, atlas: AtlasScene) => {
      pointers.delete(e.pointerId)
      if (apinch) {
        // The finger left on the glass carries on panning from where it is; lifting it is not a tap.
        apinch = null
        const [id, p] = [...pointers.entries()][0] ?? []
        adrag = id === undefined ? null : { id, start: p!, last: p!, moved: true }
        return
      }
      if (adrag && adrag.id !== e.pointerId) return
      const d = adrag
      adrag = null
      if (!d || d.moved || e.type === 'pointercancel') return
      const p = local(e)
      const hit = atlas.pick(p.x, p.y)
      if (!hit) {
        if (atlas.focused()) {
          atlas.focus(null)
          deselectAfterAtlasMove()
        } else if (propsRef.current.selectedId) propsRef.current.onSelect(null)
      } else if (hit.kind === 'orb') {
        atlas.focus(hit.region)
        deselectAfterAtlasMove()
      }
      else {
        const now = Date.now()
        const double = now - aTap.t < TAP_MS && aTap.id === hit.id
        aTap = { t: now, id: hit.id }
        const node = nodeById.get(hit.id)
        if (node) {
          if (double) propsRef.current.onOpen(node)
          else propsRef.current.onSelect(node.id)
        }
      }
      kick()
    }

    const down = (e: PointerEvent) => {
      const atlas = atlasRef.current
      if (atlas) return atlasDown(e, atlas)
      const p = local(e)
      pointers.set(e.pointerId, p)
      capture(e.pointerId)
      const sc = sceneRef.current
      if (pointers.size === 2 && !isCompact()) {
        const [a, b] = [...pointers.values()]
        pinch = { distance: Math.hypot(a.x - b.x, a.y - b.y), scale: sc.view.scale }
        if (drag && drag.node >= 0) sc.layout.nodes[drag.node].pinned = false
        drag = null
        return
      }
      const node = e.button === 0 || e.pointerType === 'touch' ? hit(p, e.pointerType === 'touch') : -1
      const grab = node >= 0 ? { x: sc.placed.sx[node] - p.x, y: sc.placed.sy[node] - p.y } : { x: 0, y: 0 }
      drag = { node, start: p, last: p, grab, view: { ...sc.view }, moved: false }
      // Space: a drag turns the whole cloud, so no note is pinned to the pointer.
      if (node >= 0 && !isCompact() && !isSpace()) sc.layout.nodes[node].pinned = true
    }

    const move = (e: PointerEvent) => {
      const atlas = atlasRef.current
      if (atlas) return atlasMove(e, atlas)
      const p = local(e)
      const sc = sceneRef.current
      if (pointers.has(e.pointerId)) pointers.set(e.pointerId, p)
      if (pinch && pointers.size === 2) {
        const [a, b] = [...pointers.values()]
        const distance = Math.hypot(a.x - b.x, a.y - b.y)
        if (pinch.distance > 0) zoomAt((pinch.scale * distance) / pinch.distance / sc.view.scale, (a.x + b.x) / 2, (a.y + b.y) / 2)
        return
      }
      if (!drag) {
        const over = hit(p, false)
        if (over !== sc.hover) {
          sc.hover = over
          canvas.style.cursor = over >= 0 ? 'pointer' : isCompact() ? 'default' : 'grab'
          propsRef.current.onHover?.(over >= 0 ? sc.layout.nodes[over].id : null)
          kick()
        }
        return
      }
      if (Math.hypot(p.x - drag.start.x, p.y - drag.start.y) > (e.pointerType === 'touch' ? 8 : 4)) drag.moved = true
      if (!drag.moved || isCompact()) return
      if (isSpace()) {
        // Turn around the vertical axis with sideways moves, tilt with up and down ones.
        sc.orbiting = true
        sc.flight = null
        sc.yaw += (p.x - drag.last.x) * ORBIT_PER_PX
        sc.pitchTo = sc.pitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, sc.pitch - (p.y - drag.last.y) * ORBIT_PER_PX))
        drag.last = p
        canvas.style.cursor = 'grabbing'
        kick()
        return
      }
      sc.autoFit = false
      sc.flight = null
      if (drag.node >= 0) {
        const n = sc.layout.nodes[drag.node]
        const at = unplace(p.x + drag.grab.x, p.y + drag.grab.y, sc.looks[drag.node], sc.placed.f[drag.node] || 1, sc.stats, sc.view, sc.angle, n)
        n.x = at.x
        n.y = at.y
        sc.layout.reheat(DRAG_HEAT)
      } else {
        sc.view = { ...drag.view, x: drag.view.x + p.x - drag.start.x, y: drag.view.y + p.y - drag.start.y }
        canvas.style.cursor = 'grabbing'
      }
      kick()
    }

    const up = (e: PointerEvent) => {
      const atlas = atlasRef.current
      if (atlas) return atlasUp(e, atlas)
      pointers.delete(e.pointerId)
      if (pointers.size < 2) pinch = null
      if (!drag) return
      const sc = sceneRef.current
      const d = drag
      drag = null
      sc.orbiting = false
      if (d.node >= 0) sc.layout.nodes[d.node].pinned = false
      canvas.style.cursor = sc.hover >= 0 ? 'pointer' : isCompact() ? 'default' : 'grab'
      if (d.moved || e.type === 'pointercancel') return
      const now = Date.now()
      const double = now - lastTap < TAP_MS && lastTapNode === d.node
      lastTap = now
      lastTapNode = d.node
      if (d.node >= 0) {
        const node = sc.layout.nodes[d.node].node
        if (double) propsRef.current.onOpen(node)
        else propsRef.current.onSelect(node.id)
      } else if (double && !isCompact()) {
        sc.flight = null
        sc.autoFit = true
        sc.fitted = false
        kick()
      } else if (sc.selected >= 0) propsRef.current.onSelect(null)
    }

    const leave = () => {
      const atlas = atlasRef.current
      if (atlas) {
        if (!adrag && atlas.setHover(null)) kick()
        return
      }
      const sc = sceneRef.current
      if (sc.hover >= 0 && !drag) {
        sc.hover = -1
        propsRef.current.onHover?.(null)
        kick()
      }
    }

    const wheel = (e: WheelEvent) => {
      if (isCompact() && !e.ctrlKey) return // let the page scroll past the preview
      e.preventDefault()
      const p = local(e)
      const factor = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015))
      const atlas = atlasRef.current
      if (atlas) {
        atlas.zoomAt(factor, p.x, p.y)
        kick()
      } else zoomAt(factor, p.x, p.y)
    }
    const noMenu = (e: Event) => e.preventDefault()

    canvas.addEventListener('pointerdown', down)
    canvas.addEventListener('pointermove', move)
    canvas.addEventListener('pointerup', up)
    canvas.addEventListener('pointercancel', up)
    canvas.addEventListener('pointerleave', leave)
    canvas.addEventListener('wheel', wheel, { passive: false })
    canvas.addEventListener('contextmenu', noMenu)
    kick()
    return () => {
      alive = false
      cancelAnimationFrame(raf)
      raf = 0
      kickRef.current = () => {}
      ro.disconnect()
      theme.disconnect()
      panels.disconnect()
      io.disconnect()
      document.removeEventListener('visibilitychange', onVisibility)
      document.fonts?.removeEventListener('loadingdone', onFonts)
      page.removeEventListener('animationend', onSettle, true)
      page.removeEventListener('transitionend', onSettle, true)
      canvas.removeEventListener('pointerdown', down)
      canvas.removeEventListener('pointermove', move)
      canvas.removeEventListener('pointerup', up)
      canvas.removeEventListener('pointercancel', up)
      canvas.removeEventListener('pointerleave', leave)
      canvas.removeEventListener('wheel', wheel)
      canvas.removeEventListener('contextmenu', noMenu)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /**
   * Make `layout` the one drawn. `headStartMs` of layout runs first (reduced motion: enough to appear settled);
   * a fresh layout (no `prev`, or Animate) frames itself again.
   */
  const adoptLayout = (layout: CloudLayout, prev: CloudLayout | undefined, headStartMs: number) => {
    const sc = sceneRef.current
    const stop = performance.now() + (calm ? 250 : headStartMs)
    while (!layout.settled && performance.now() < stop) layout.tick()
    sc.layout = layout
    const degrees = layout.nodes.filter((n) => n.node.kind === 'item').map((n) => n.degree).sort((a, b) => b - a)
    sc.hubDegree = Math.max(MIN_HUB_DEGREE, degrees[Math.floor(degrees.length * HUB_SHARE)] ?? Infinity)
    sc.neighbours = layout.nodes.map(() => [])
    for (const e of layout.edges) {
      sc.neighbours[e.a].push(e.b)
      sc.neighbours[e.b].push(e.a)
    }
    // Linked notes share a depth, so their lines stay short as the ball turns.
    // Depth fills a ball, linked notes beside each other, so the 3D view is a sphere with short lines.
    const depth = ballDepths(layout.nodes, sc.neighbours, layout.nodes.map((n) => n.node.kind === 'item'), cloudStats(layout.nodes))
    sc.looks = layout.nodes.map((n, i) => ({ ...lookOf(n), zr: depth[i] }))
    // Busiest first, once per layout, so labels never sort in the frame loop.
    const busier = (a: number, b: number) => layout.nodes[b].degree - layout.nodes[a].degree || a - b
    for (const list of sc.neighbours) list.sort(busier)
    sc.ranked = Int32Array.from(layout.nodes.keys()).sort(busier)
    sc.placed = newPlaced(layout.nodes.length)
    sc.order = []
    sc.signals = []
    sc.hover = -1
    sc.ripple = null
    sc.settledReported = false
    sc.drawn = false
    const sel = propsRef.current.selectedId
    sc.selected = sel ? (layout.index.get(sel) ?? -1) : -1
    if (!prev) sc.autoFit = true
    if (sc.autoFit) sc.fitted = false
    restyle()
    syncHighlight()
    kickRef.current()
  }

  // A new layout per data change, warm-started from the previous one so surviving notes stay where they were.
  useEffect(() => {
    const sc = sceneRef.current
    const prev = sc.layout.nodes.length ? sc.layout : undefined
    adoptLayout(makeLayout(data, prev), prev, prev ? 0 : 40)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data])

  // Forces move the current cloud to its new balance; colour groups recolour it. Neither builds a new layout.
  useEffect(() => {
    if (!forces) return
    sceneRef.current.layout.setForces(forces)
    kickRef.current()
  }, [forces])
  useEffect(() => {
    if (!sceneRef.current.layout.nodes.length) return
    restyle()
    kickRef.current()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupColors])
  useEffect(() => kickRef.current(), [display])
  // The neon style has its own, more vivid colours.
  const style = (display ?? CANVAS_DISPLAY).style
  const styleSeen = useRef(style)
  useEffect(() => {
    const sc = sceneRef.current
    if (!sc.layout.nodes.length) return
    // Neon lays the graph out like Obsidian; the other styles use the region lobes. Switching rebuilds the layout.
    if ((styleSeen.current === 'neon') !== (style === 'neon')) adoptLayout(makeLayout(propsRef.current.data, undefined), undefined, 40)
    styleSeen.current = style
    restyle()
    kickRef.current()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [style])

  // Atlas: one scene per data, theme-independent colours and view switch; the previous scene's focus carries over.
  useEffect(() => {
    if (view !== 'atlas') {
      atlasRef.current = null
      const sc = sceneRef.current
      // Into Space: start from the sway's current turn and lean back smoothly; out of it, level off again.
      if (view === 'space' && !compact) {
        sc.yaw = sc.angle
        sc.pitchTo = SPACE_PITCH
      } else {
        sc.pitch = sc.pitchTo = 0
      }
      sc.flight = null
      sc.autoFit = true
      sc.fitted = false
      kickRef.current(true)
      return
    }
    const prev = atlasRef.current
    const regions = new Set(data.nodes.flatMap((n) => regionOf(n) ?? []))
    for (const r of liveRegionsRef.current.split('\n')) if (r) regions.add(r)
    const atlas = createAtlasScene(data, { reducedMotion: calm, compact: !!compact, hues: regionHues(regions), intro: !prev })
    atlas.setSpin(sceneRef.current.spin)
    const { w, h, dpr } = sizeRef.current
    atlas.resize(w, h, dpr)
    atlas.setHighlight(propsRef.current.highlight ? new Set(propsRef.current.highlight) : null)
    const focused = prev?.focused()
    if (focused) atlas.focus(focused)
    atlas.setSelected(propsRef.current.selectedId)
    atlasRef.current = atlas
    syncAtlasRef.current()
  }, [data, view, calm, compact, liveRegions])

  // Selecting (here or from outside): a ripple, and the note is brought into view if it is hidden.
  useEffect(() => {
    const sc = sceneRef.current
    const first = sc.selectedId === undefined
    if (sc.selectedId === selectedId) return // StrictMode runs effects twice; nothing changed
    sc.selectedId = selectedId
    const idx = selectedId ? (sc.layout.index.get(selectedId) ?? -1) : -1
    sc.selected = idx
    sc.ripple = idx >= 0 && !calm ? { idx, t0: -1 } : null
    sc.reveal = idx >= 0 ? { zoom: first } : null
    atlasRef.current?.setSelected(selectedId)
    kickRef.current(true)
  }, [selectedId, calm])

  // A folder added or emptied elsewhere can change which hue each region gets.
  useEffect(() => {
    restyle()
    kickRef.current()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveRegions])

  useEffect(() => {
    syncHighlight()
    atlasRef.current?.setHighlight(highlight ? new Set(highlight) : null)
    kickRef.current(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [highlight])

  return (
    <div ref={wrapRef} className="graph-wrap">
      <canvas ref={canvasRef} className="graph-canvas" style={{ touchAction: compact ? 'pan-y' : 'none', cursor: compact ? 'default' : 'grab' }} />
      {!compact && (
        <div ref={gizmoRef} className="graph-gizmo glass" hidden aria-hidden="true">
          <svg width="40" height="40" viewBox="0 0 40 40">
            <line className="x" x1="20" y1="20" x2="35" y2="20" />
            <line className="y" x1="20" y1="20" x2="20" y2="5" />
            <line className="z" x1="20" y1="20" x2="12" y2="28" />
          </svg>
          <span className="gizmo-read mono" />
        </div>
      )}
    </div>
  )
})
