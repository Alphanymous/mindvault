import { describe, expect, it } from 'vitest'
import type { CloudNode } from '../core/cloudLayout'
import { hash01 } from '../core/hash'
import { SWAY, cloudStats, fitView, lookOf, newPlaced, pick, place, placePoint, sizeOf, ballDepths, depthAt, unplace, type Frame } from './cloudGeometry'

function cloud(count: number, spreadX = 300, spreadY = 200): CloudNode[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `n${i}`,
    node: { id: `n${i}`, label: `N${i}`, kind: 'item', itemType: 'note', degree: i % 4, folder: ['A', 'B', 'C'][i % 3] },
    region: ['A', 'B', 'C'][i % 3],
    x: (hash01(`n${i}`, 1) - 0.3) * spreadX,
    y: (hash01(`n${i}`, 2) - 0.6) * spreadY,
    vx: 0, vy: 0, charge: 1, mass: 1, degree: i % 4, pinned: false,
  }))
}

function screenBox(nodes: CloudNode[], frame: Frame, angle: number, swaying: boolean) {
  const looks = nodes.map(lookOf), s = cloudStats(nodes)
  const view = fitView(nodes, looks, s, frame, swaying)
  const out = newPlaced(nodes.length)
  place(nodes, looks, s, view, angle, swaying ? 1 : 0, 0, false, out)
  return { minX: Math.min(...out.sx), maxX: Math.max(...out.sx), minY: Math.min(...out.sy), maxY: Math.max(...out.sy), view }
}

describe('fitView', () => {
  it('centres the cloud in the frame with a 10 % margin on the tighter side', () => {
    const nodes = cloud(80, 3000, 2000) // big enough that the fit is not capped at its largest scale
    for (const frame of [{ x: 0, y: 0, w: 1150, h: 900 }, { x: 0, y: 57, w: 390, h: 717 }]) {
      const b = screenBox(nodes, frame, 0, false)
      expect((b.minX + b.maxX) / 2).toBeCloseTo(frame.x + frame.w / 2, 6)
      expect((b.minY + b.maxY) / 2).toBeCloseTo(frame.y + frame.h / 2, 6)
      const sx = (b.maxX - b.minX) / frame.w, sy = (b.maxY - b.minY) / frame.h
      expect(Math.max(sx, sy)).toBeCloseTo(0.8, 6)
      expect(Math.min(sx, sy)).toBeLessThanOrEqual(0.8 + 1e-9)
    }
  })

  it('keeps the swaying cloud inside the margins at both ends of the turn', () => {
    const nodes = cloud(120, 3000, 2000)
    const frame = { x: 0, y: 0, w: 1000, h: 800 }
    for (const angle of [-SWAY, 0, SWAY]) {
      const b = screenBox(nodes, frame, angle, true)
      expect(b.minX).toBeGreaterThanOrEqual(frame.w * 0.1 - 1e-6)
      expect(b.maxX).toBeLessThanOrEqual(frame.w * 0.9 + 1e-6)
      expect(b.minY).toBeGreaterThanOrEqual(frame.h * 0.1 - 1e-6)
      expect(b.maxY).toBeLessThanOrEqual(frame.h * 0.9 + 1e-6)
    }
  })
})

describe('projection', () => {
  it('unplace inverts place, sway and depth included', () => {
    const nodes = cloud(40), looks = nodes.map(lookOf), s = cloudStats(nodes)
    const view = { x: 120, y: -40, scale: 1.7 }, angle = 0.3, out = newPlaced(nodes.length)
    place(nodes, looks, s, view, angle, 1, 0, false, out)
    nodes.forEach((n, i) => {
      const back = unplace(out.sx[i], out.sy[i], looks[i], out.f[i], s, view, angle, n)
      expect(back.x).toBeCloseTo(n.x, 6)
      expect(back.y).toBeCloseTo(n.y, 6)
    })
  })

  it('turns the cloud as a ball: seen from the side it is as round as from the front', () => {
    // a uniform disc of notes, like a settled cloud
    const nodes = cloud(1500).map((n, i) => {
      const a = hash01(`d${i}`, 1) * Math.PI * 2, r = 200 * Math.sqrt(hash01(`d${i}`, 2))
      return { ...n, x: Math.cos(a) * r, y: Math.sin(a) * r }
    })
    const looks = nodes.map(lookOf), s = cloudStats(nodes), out = newPlaced(nodes.length)
    const span = (v: Float64Array) => {
      const sorted = [...v].sort((a, b) => a - b)
      return sorted[Math.floor(sorted.length * 0.98)] - sorted[Math.floor(sorted.length * 0.02)]
    }
    place(nodes, looks, s, { x: 0, y: 0, scale: 1 }, Math.PI / 2, 1, 0, false, out)
    expect(span(out.sx) / span(out.sy)).toBeGreaterThan(0.8)
    // a note on the rim has almost no depth, one in the middle can be deep
    const rim = placePoint(200, 0, 1, s, { x: 0, y: 0, scale: 1 }, Math.PI / 2, 1)
    const mid = placePoint(0, 0, 1, s, { x: 0, y: 0, scale: 1 }, Math.PI / 2, 1)
    expect(Math.abs(rim.x)).toBeLessThan(Math.abs(mid.x) * 0.35)
  })

  it('fills a ball with depth, linked notes near each other, so it is round from every side', () => {
    // a uniform disc of notes; each links to a few of its nearest neighbours on screen, as a settled layout does
    const nodes = cloud(800).map((n, i) => {
      const a = hash01(`d${i}`, 1) * Math.PI * 2, r = 200 * Math.sqrt(hash01(`d${i}`, 2))
      return { ...n, x: Math.cos(a) * r, y: Math.sin(a) * r }
    })
    const neighbours: number[][] = nodes.map(() => [])
    nodes.forEach((n, i) => {
      const near = nodes.map((m, j) => [Math.hypot(m.x - n.x, m.y - n.y), j]).sort((a, b) => a[0] - b[0]).slice(1, 3)
      for (const [, j] of near) { neighbours[i].push(j); neighbours[j].push(i) }
    })
    const s = cloudStats(nodes), items = nodes.map(() => true)
    const zr = ballDepths(nodes, neighbours, items, s)
    expect(zr.every((v) => v >= -1 && v <= 1)).toBe(true)
    expect(ballDepths(nodes, neighbours, items, s)).toEqual(zr)
    // the ball is filled: depth spreads front to back, about as much as random depth would
    expect(Math.sqrt(zr.reduce((sum, v) => sum + v * v, 0) / zr.length)).toBeGreaterThan(0.4)
    // linked notes sit closer in depth than random pairs
    const depth = (i: number) => depthAt(s, nodes[i].x, nodes[i].y, zr[i])
    let linked = 0, k = 0, random = 0
    nodes.forEach((_, i) => { for (const j of neighbours[i]) { linked += Math.abs(depth(i) - depth(j)); k++ } random += Math.abs(depth(i) - depth((i * 7919) % nodes.length)) })
    expect(linked / k).toBeLessThan((random / nodes.length) * 0.5)
    // from the side it is about as wide as it is tall
    const looks = nodes.map((n, i) => ({ ...lookOf(n), zr: zr[i] })), out = newPlaced(nodes.length)
    place(nodes, looks, s, { x: 0, y: 0, scale: 1 }, Math.PI / 2, 1, 0, false, out)
    const span = (v: Float64Array) => {
      const sorted = [...v].sort((a, b) => a - b)
      return sorted[Math.floor(sorted.length * 0.98)] - sorted[Math.floor(sorted.length * 0.02)]
    }
    expect(span(out.sx) / span(out.sy)).toBeGreaterThan(0.8)
  })

  it('puts a note with a single link at the depth of the note it links to, so its line stays short in 3D', () => {
    const nodes = [{ id: 'hub', x: 0, y: 0 }, { id: 'a', x: 6, y: 0 }, { id: 'b', x: -6, y: 0 }, { id: 'c', x: 0, y: 6 }, { id: 'd', x: 40, y: 10 }, { id: 'e', x: -30, y: -20 }]
    const neighbours = [[1, 2, 3, 4], [0], [0], [0], [0, 5], [4]]
    const s = { mx: 0, my: 0, radius: 60 }
    const zr = ballDepths(nodes, neighbours, nodes.map(() => true), s)
    for (const leaf of [1, 2, 3]) expect(depthAt(s, nodes[leaf].x, nodes[leaf].y, zr[leaf])).toBeCloseTo(depthAt(s, 0, 0, zr[0]), 6)
    expect(depthAt(s, nodes[5].x, nodes[5].y, zr[5])).toBeCloseTo(depthAt(s, nodes[4].x, nodes[4].y, zr[4]), 6)
  })

  it('gives a hub the mean depth of its notes', () => {
    const nodes = [{ id: 'a', x: -10, y: 0 }, { id: 'b', x: 10, y: 0 }, { id: 'hub', x: 0, y: 0 }]
    const zr = ballDepths(nodes, [[2], [2], [0, 1]], [true, true, false], { mx: 0, my: 0, radius: 100 })
    expect(zr[2]).toBeCloseTo((zr[0] + zr[1]) / 2, 9)
  })

  it('sizes notes 70 / 25 / 5 % small, medium, large', () => {
    const nodes = cloud(3000).map((n) => ({ ...n, degree: 0 }))
    const radii = nodes.map((n) => lookOf(n).radius)
    const share = (r: number) => radii.filter((x) => x === r).length / radii.length
    expect(share(1.5)).toBeGreaterThan(0.66)
    expect(share(1.5)).toBeLessThan(0.74)
    expect(share(2.6)).toBeGreaterThan(0.21)
    expect(share(2.6)).toBeLessThan(0.29)
    expect(share(4.2)).toBeGreaterThan(0.03)
    expect(share(4.2)).toBeLessThan(0.07)
  })

  it('picks the nearest node within the slop, and nothing farther away', () => {
    const nodes = cloud(30), looks = nodes.map(lookOf), s = cloudStats(nodes), out = newPlaced(nodes.length)
    place(nodes, looks, s, { x: 0, y: 0, scale: 1 }, 0, 0, 0, false, out)
    const r = sizeOf(looks[7], 1, out.f[7])
    expect(pick(looks, out, 1, out.sx[7] + r + 2, out.sy[7], 4)).toBe(7)
    expect(pick(looks, out, 1, -10_000, -10_000, 8)).toBe(-1)
  })
})

describe('placePoint tilt (3D Space)', () => {
  const s = { mx: 0, my: 0, radius: 100 }
  const view = { x: 0, y: 0, scale: 1 }

  it('with no tilt gives exactly what it gave before tilt existed', () => {
    const a = placePoint(40, -30, 0.5, s, view, 0.7, 1)
    const b = placePoint(40, -30, 0.5, s, view, 0.7, 1, undefined, 0)
    expect(b).toEqual(a)
  })

  it('tilting moves a point up or down the screen and keeps the centre fixed', () => {
    const flat = placePoint(0, -60, 0.5, s, view, 0, 1, undefined, 0)
    const tilted = placePoint(0, -60, 0.5, s, view, 0, 1, undefined, -0.4)
    expect(tilted.y).not.toBeCloseTo(flat.y, 3)
    const centre = placePoint(0, 0, 0, s, view, 0, 1, undefined, -0.4)
    expect(centre.x).toBeCloseTo(0, 6)
    expect(centre.y).toBeCloseTo(0, 6)
  })
})
