/**
 * Screen geometry of the graph cloud, ported from EleSync's place(): every node has a depth from its region plus
 * its own id, the flat layout turns a little to each side, and nearer nodes draw larger and further out. Also the
 * view that frames the cloud, node sizes, hit testing and the inverse mapping used to drag a node. No DOM.
 */
import type { CloudNode } from '../core/cloudLayout'
import { hash01 } from '../core/hash'

/** Radians the cloud turns to each side while swaying, and how fast. */
export const SWAY = 0.45
const SWAY_SPEED = 0.13
/** World units over which perspective scales a node by about 2x. */
const DEPTH_RANGE = 1400
/** Drift, travelling pulses and the sway only below this many nodes; plain dots above LITE_LIMIT until zoomed in. */
export const AMBIENT_LIMIT = 3000
export const LITE_LIMIT = 3500
/** Ambient drift, in pixels. */
const DRIFT = 1.6
/** Largest scale a fit may choose, so one or two notes don't fill the screen. */
const MAX_FIT_SCALE = 2.4

/** screen = world * scale + offset (before the sway). */
export interface View { x: number; y: number; scale: number }

/** What a node looks like, fixed per node: base radius, depth in [-1, 1], drift phase. */
export interface Look { radius: number; zr: number; phase: number }

export function lookOf(n: CloudNode): Look {
  const phase = hash01(n.id, 45) * Math.PI * 2
  const kind = n.node.kind
  if (kind === 'folder') return { radius: 7 + Math.min(9, Math.sqrt(n.degree) * 0.4), zr: 0, phase }
  if (kind === 'tag') return { radius: 4 + Math.min(5, Math.sqrt(n.degree) * 0.3), zr: 0, phase }
  // Most notes are small dots, some medium, a few large (70/25/5 %); links add weight.
  const u = hash01(n.id, 41)
  const radius = (u < 0.7 ? 1.5 : u < 0.95 ? 2.6 : 4.2) + Math.min(1.2, Math.sqrt(n.degree) * 0.25)
  return { radius, zr: regionDepth(n.region ?? '') + (hash01(n.id, 44) * 2 - 1) * 0.5, phase }
}

/** The share of a note's depth that comes from its region, so a lobe sways as one piece. */
export const regionDepth = (region: string) => (hash01('g' + region, 43) * 2 - 1) * 0.5

/** Centre of the cloud and its RMS radius, which scales the depth of the sway. */
export interface CloudStats { mx: number; my: number; radius: number }

export function cloudStats(nodes: CloudNode[]): CloudStats {
  if (!nodes.length) return { mx: 0, my: 0, radius: 1 }
  let mx = 0, my = 0
  for (const n of nodes) { mx += n.x; my += n.y }
  mx /= nodes.length; my /= nodes.length
  let v = 0
  for (const n of nodes) v += (n.x - mx) ** 2 + (n.y - my) ** 2
  return { mx, my, radius: Math.max(1, Math.sqrt(v / nodes.length)) }
}

/** The turn at a given time; `amp` (0..1) fades the sway in and out. */
export const swayAngle = (time: number, amp: number) => Math.sin(time * SWAY_SPEED) * SWAY * amp

/** Furthest the 3D view tilts up or down, in radians. */
export const MAX_PITCH = 1.1

/**
 * A turn of the cloud worked out once per frame: the trig and perspective shared by every point. `angle` turns it
 * around the vertical axis (yaw); `pitch` tilts it towards or away from you (only the 3D view uses it).
 */
interface Turn { s: CloudStats; cos: number; sin: number; pc: number; ps: number; k: number; amp: number; ball: boolean }
const turning = (s: CloudStats, angle: number, amp: number, pitch = 0, ball = true): Turn => ({
  s, cos: Math.cos(angle), sin: Math.sin(angle), pc: Math.cos(pitch), ps: Math.sin(pitch),
  k: ((300 / Math.max(120, s.radius)) * 1.4) / DEPTH_RANGE, amp, ball,
})

/** The edge of the cloud as a uniform disc, in RMS radii: notes fill a ball of this radius. */
const BALL_EDGE = Math.SQRT2

/**
 * How deep a point sits. In the ball, `zr` (-1..1) is a share of the half chord through the ball at that spot: a
 * note in the middle can sit deep in front or behind, one on the rim has no depth, so the cloud turns as a sphere.
 * Off the ball (dust around the cloud) it is the old flat slab, a share of the RMS radius.
 */
export function depthAt(s: CloudStats, x: number, y: number, zr: number, ball = true): number {
  if (!ball) return zr * s.radius * 0.9
  const edge = s.radius * BALL_EDGE
  return zr * Math.sqrt(Math.max(0, edge * edge - (x - s.mx) ** 2 - (y - s.my) ** 2))
}

/** A projected point; reused as scratch so a frame allocates nothing per node. */
export interface Point { x: number; y: number; f: number }
const scratch: Point = { x: 0, y: 0, f: 1 }

/** Where a world point lands at view scale 1 and offset 0, and its perspective factor, written into `out`. */
function turnInto(t: Turn, x: number, y: number, zr: number, out: Point) {
  const z = depthAt(t.s, x, y, zr, t.ball), dx = x - t.s.mx, dy = y - t.s.my
  const across = dx * t.cos + z * t.sin, turned = -dx * t.sin + z * t.cos
  // With no pitch (pc 1, ps 0) this is the plain sway: up stays up and depth is the turned z.
  const up = dy * t.pc - turned * t.ps, depth = dy * t.ps + turned * t.pc
  const f = 1 + t.amp * (Math.max(0.6, Math.min(1.7, 1 + depth * t.k)) - 1)
  out.x = t.s.mx + across * f
  out.y = t.s.my + up * f
  out.f = f
}

/** Screen positions and perspective factors, reused between frames. */
export interface Placed { sx: Float64Array; sy: Float64Array; f: Float64Array }
export const newPlaced = (count: number): Placed => ({ sx: new Float64Array(count), sy: new Float64Array(count), f: new Float64Array(count) })

export function place(nodes: CloudNode[], looks: Look[], s: CloudStats, view: View, angle: number, amp: number, time: number, drift: boolean, out: Placed, pitch = 0) {
  const t = turning(s, angle, amp, pitch)
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i], look = looks[i]
    turnInto(t, n.x, n.y, look.zr, scratch)
    let x = scratch.x * view.scale + view.x, y = scratch.y * view.scale + view.y
    if (drift && n.node.kind === 'item') {
      x += Math.sin(time * 0.35 + look.phase) * DRIFT
      y += Math.cos(time * 0.29 + look.phase * 1.3) * DRIFT
    }
    out.sx[i] = x; out.sy[i] = y; out.f[i] = scratch.f
  }
}

/** Project one world point (dust, a region centre) the same way as the nodes, into `out` (a new point if omitted). */
export function placePoint(x: number, y: number, zr: number, s: CloudStats, view: View, angle: number, amp: number, out: Point = { x: 0, y: 0, f: 1 }, pitch = 0, ball = true): Point {
  turnInto(turning(s, angle, amp, pitch, ball), x, y, zr, out)
  out.x = out.x * view.scale + view.x
  out.y = out.y * view.scale + view.y
  return out
}

/** On-screen radius: grows gently with zoom and with nearness. */
export const sizeOf = (look: Look, scale: number, f: number) => look.radius * Math.pow(scale, 0.45) * f

/** The part of the canvas the cloud is framed in (the canvas less any panel strips that cover it). */
export interface Frame { x: number; y: number; w: number; h: number }

/**
 * The view that frames every node with a 10 % margin on each side, centred in `frame`. With the sway on, the
 * frame covers the cloud at both ends of the turn, so nothing leaves the screen as it swings.
 */
export function fitView(nodes: CloudNode[], looks: Look[], s: CloudStats, frame: Frame, swaying: boolean, margin = 0.1, orbit?: { pitch: number }): View {
  const { w, h } = frame
  const cx = frame.x + w / 2, cy = frame.y + h / 2
  if (!nodes.length || w <= 0 || h <= 0) return { x: cx, y: cy, scale: 1 }
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
  // The 3D view turns all the way round, so its frame covers the cloud from every side at the current tilt.
  const angles = orbit ? [0, Math.PI / 4, Math.PI / 2, (3 * Math.PI) / 4, Math.PI, (5 * Math.PI) / 4, (3 * Math.PI) / 2, (7 * Math.PI) / 4] : swaying ? [-SWAY, 0, SWAY] : [0]
  for (const angle of angles) {
    const t = turning(s, angle, orbit || swaying ? 1 : 0, orbit?.pitch ?? 0)
    for (let i = 0; i < nodes.length; i++) {
      turnInto(t, nodes[i].x, nodes[i].y, looks[i].zr, scratch)
      if (scratch.x < minX) minX = scratch.x
      if (scratch.x > maxX) maxX = scratch.x
      if (scratch.y < minY) minY = scratch.y
      if (scratch.y > maxY) maxY = scratch.y
    }
  }
  const spanX = Math.max(40, maxX - minX), spanY = Math.max(40, maxY - minY)
  const scale = Math.min(MAX_FIT_SCALE, (w * (1 - 2 * margin)) / spanX, (h * (1 - 2 * margin)) / spanY)
  return { x: cx - ((minX + maxX) / 2) * scale, y: cy - ((minY + maxY) / 2) * scale, scale }
}

/** The view that brings what is now at screen point (sx, sy) to the middle of the canvas, at a given scale. */
export const centreOn = (sx: number, sy: number, view: View, w: number, h: number, scale: number): View => ({
  x: w / 2 - ((sx - view.x) / view.scale) * scale,
  y: h / 2 - ((sy - view.y) / view.scale) * scale,
  scale,
})

/** Nearest node within `slop` pixels of its edge, or -1. */
export function pick(looks: Look[], placed: Placed, scale: number, px: number, py: number, slop: number, skip?: (i: number) => boolean, sizeMul = 1): number {
  let best = -1, bestGap = slop
  for (let i = 0; i < looks.length; i++) {
    if (skip?.(i)) continue
    const gap = Math.hypot(placed.sx[i] - px, placed.sy[i] - py) - sizeOf(looks[i], scale, placed.f[i]) * sizeMul
    if (gap < bestGap) { bestGap = gap; best = i }
  }
  return best
}

/**
 * The world position that would put a node under the pointer (the inverse of place(), drift aside). Depth depends
 * on where a note sits in the ball, so it is taken at `at`, the node's current spot: exact for that spot, and
 * close enough for the small steps of a drag.
 */
export function unplace(sx: number, sy: number, look: Look, f: number, s: CloudStats, view: View, angle: number, at: { x: number; y: number }) {
  const across = ((sx - view.x) / view.scale - s.mx) / f
  const z = depthAt(s, at.x, at.y, look.zr)
  return { x: s.mx + (across - z * Math.sin(angle)) / Math.cos(angle), y: s.my + ((sy - view.y) / view.scale - s.my) / f }
}

/** Rounds of the depth relaxation: enough for linked notes to settle beside each other in the ball. */
const DEPTH_ROUNDS = 30
/** Past this many notes the relaxation runs fewer rounds, so a big vault still opens quickly. */
const DEPTH_BIG = 4000
const DEPTH_ROUNDS_BIG = 12
/** How hard a link pulls two notes to the same depth, against the push between notes that overlap on screen. */
const DEPTH_LINK = 0.2
/** Grid cells across the ball's diameter; notes in the same or a next cell push apart in depth. */
const DEPTH_GRID = 24
const DEPTH_GRID_MAX = 160
/** How near in depth, as a share of the ball's radius, two notes must be to push apart, and how hard they push. */
const DEPTH_REACH = 0.25
const DEPTH_PUSH = 0.08

/**
 * Depth for every note, as a share (-1..1) of the half chord through the ball at its spot (see depthAt), so the
 * cloud fills a sphere and linked notes sit near each other in it. A small relaxation over depth alone, with x and
 * y fixed: notes close together on screen push apart in depth, so each column through the ball fills from front to
 * back, while each [[link]] pulls its two notes to the same depth, so lines stay short as the ball turns. Hubs
 * (folders and tags, `isItem` false) take the mean depth of their notes and push or pull nothing. Deterministic.
 */
export function ballDepths(nodes: { id: string; x: number; y: number }[], neighbours: number[][], isItem: boolean[], s: CloudStats, rounds = nodes.length > DEPTH_BIG ? DEPTH_ROUNDS_BIG : DEPTH_ROUNDS): number[] {
  const count = nodes.length
  const edge = s.radius * BALL_EDGE
  const chord = nodes.map((n) => Math.sqrt(Math.max(0, edge * edge - (n.x - s.mx) ** 2 - (n.y - s.my) ** 2)))
  const z = nodes.map((n, i) => (isItem[i] ? (hash01(n.id, 44) * 2 - 1) * chord[i] * 0.8 : 0))
  // A grid over x and y with about two notes per cell (at least DEPTH_GRID across), in flat arrays: cell c holds
  // members[first[c] .. first[c + 1]). Notes in the same or a next cell push apart when near in depth.
  const items = Array.from(z.keys()).filter((i) => isItem[i])
  const across = Math.max(DEPTH_GRID, Math.min(DEPTH_GRID_MAX, Math.ceil(Math.sqrt(items.length / 2))))
  const cell = (2 * edge) / across || 1
  const reach = cell * 1.5, zReach = edge * DEPTH_REACH
  const cellOf = new Int32Array(count).fill(-1)
  const first = new Int32Array(across * across + 1)
  for (const i of items) {
    const cx = Math.max(0, Math.min(across - 1, Math.floor((nodes[i].x - s.mx + edge) / cell)))
    const cy = Math.max(0, Math.min(across - 1, Math.floor((nodes[i].y - s.my + edge) / cell)))
    cellOf[i] = cx * across + cy
    first[cellOf[i] + 1]++
  }
  for (let c = 0; c < across * across; c++) first[c + 1] += first[c]
  const fill = first.slice(0, across * across)
  const members = new Int32Array(items.length)
  for (const i of items) members[fill[cellOf[i]]++] = i
  const push = new Float64Array(count)
  for (let r = 0; r < rounds; r++) {
    const step = 1 - r / rounds
    push.fill(0)
    for (const i of items) {
      const xi = nodes[i].x, yi = nodes[i].y, zi = z[i]
      const cx = Math.floor(cellOf[i] / across), cy = cellOf[i] % across
      for (let dx = -1; dx <= 1; dx++) {
        const nx = cx + dx
        if (nx < 0 || nx >= across) continue
        for (let dy = -1; dy <= 1; dy++) {
          const ny = cy + dy
          if (ny < 0 || ny >= across) continue
          const c = nx * across + ny
          for (let m = first[c]; m < first[c + 1]; m++) {
            const j = members[m]
            if (j <= i) continue
            const dz = zi - z[j], gap = dz < 0 ? -dz : dz
            if (gap >= zReach) continue
            const ex = xi - nodes[j].x, ey = yi - nodes[j].y, flat2 = ex * ex + ey * ey
            if (flat2 >= reach * reach) continue
            const f = (1 - Math.sqrt(flat2) / reach) * (1 - gap / zReach) * zReach * DEPTH_PUSH
            const dir = dz === 0 ? (i % 2 ? 1 : -1) : dz > 0 ? 1 : -1
            push[i] += f * dir
            push[j] -= f * dir
          }
        }
      }
      for (const j of neighbours[i] ?? []) if (isItem[j]) push[i] += (z[j] - zi) * DEPTH_LINK
    }
    for (const i of items) z[i] = Math.max(-chord[i], Math.min(chord[i], z[i] + push[i] * step))
  }
  // Keep only the order of depths: rank them evenly over -1..1, then bend that by a sine. A flat round cloud lifted
  // that way is a sphere seen from any side (each column's depths bunch towards the front and back, as a sphere's do).
  const order = Array.from(z.keys()).filter((i) => isItem[i] && chord[i] > 1e-9).sort((a, b) => z[a] / chord[a] - z[b] / chord[b] || a - b)
  const zr = new Array<number>(count).fill(0)
  order.forEach((i, rank) => {
    const even = order.length > 1 ? (rank / (order.length - 1)) * 2 - 1 : 0
    zr[i] = Math.sin((even * Math.PI) / 2)
  })
  // A note with a single link sits at the depth of the note it links to: its line stays short as the ball turns,
  // and a hub with its ring of small notes stays one tight cluster in 3D, as it is flat.
  for (const i of items) {
    const near = (neighbours[i] ?? []).filter((j) => isItem[j])
    if (near.length !== 1 || chord[i] <= 1e-9) continue
    const j = near[0]
    if ((neighbours[j] ?? []).filter((k) => isItem[k]).length === 1 && j < i) continue // a lone pair: keep the first's own depth
    zr[i] = Math.max(-1, Math.min(1, (zr[j] * chord[j]) / chord[i]))
  }
  return zr.map((v, i) => {
    if (isItem[i]) return v
    const near = (neighbours[i] ?? []).filter((j) => isItem[j])
    return near.length ? near.reduce((sum, j) => sum + zr[j], 0) / near.length : 0
  })
}
