import { describe, expect, it } from 'vitest'
import type { CloudLayout } from './cloudLayout'
import { createForceLayout } from './forceLayout'
import type { GraphData, GraphEdge, GraphNode } from './types'

const FOLDERS = ['Research', 'Projects', 'Journal', 'Reading', 'Ideas']

/**
 * A vault shaped like the reference graphs: hub notes (maps of content) with many small notes linked only to
 * them, hubs linked to a few other hubs, a few notes that link across, and some notes with no links at all.
 */
function hubVault(hubsPerFolder = 4, loose = 20, seed = 11): GraphData {
  let s = seed
  const rand = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296
  const nodes: GraphNode[] = []
  const edges: GraphEdge[] = []
  const note = (folder: string) => {
    const n: GraphNode = { id: `n${nodes.length}`, label: `Note ${nodes.length}`, kind: 'item', itemType: 'note', degree: 0, folder }
    nodes.push(n)
    return n
  }
  const hubs = FOLDERS.flatMap((f) => Array.from({ length: hubsPerFolder }, () => note(f)))
  for (const h of hubs) {
    const same = hubs.filter((o) => o.folder === h.folder && o !== h)
    if (same.length) edges.push({ source: h.id, target: same[Math.floor(rand() * same.length)].id, kind: 'link' })
    const leaves = 8 + Math.floor(rand() * 24)
    for (let k = 0; k < leaves; k++) edges.push({ source: note(h.folder!).id, target: h.id, kind: 'link' })
  }
  for (let k = 0; k < loose; k++) note(FOLDERS[k % FOLDERS.length])
  return { nodes, edges }
}

function settle(l: CloudLayout, max = 1500): CloudLayout {
  for (let i = 0; i < max && l.tick(); i++);
  return l
}

const linked = (l: CloudLayout) => {
  const seen = new Set<number>()
  for (const e of l.edges) { seen.add(e.a); seen.add(e.b) }
  return l.nodes.filter((_, i) => seen.has(i))
}

/** RMS distance of the linked notes from their centre: the size of the cloud. */
function cloudRadius(l: CloudLayout): number {
  const ns = linked(l)
  const mx = ns.reduce((s, n) => s + n.x, 0) / ns.length, my = ns.reduce((s, n) => s + n.y, 0) / ns.length
  return Math.sqrt(ns.reduce((s, n) => s + (n.x - mx) ** 2 + (n.y - my) ** 2, 0) / ns.length)
}

const median = (v: number[]) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)]
const linkLengths = (l: CloudLayout) => l.edges.map((e) => Math.hypot(l.nodes[e.a].x - l.nodes[e.b].x, l.nodes[e.a].y - l.nodes[e.b].y))

describe('force layout (Obsidian style)', () => {
  it('settles with finite positions, also for 0, 1 and 2 notes', () => {
    for (const g of [hubVault(), { nodes: [], edges: [] }, hubVault(1, 0)]) {
      const l = settle(createForceLayout(g))
      expect(l.settled).toBe(true)
      expect(l.nodes.every((n) => Number.isFinite(n.x) && Number.isFinite(n.y))).toBe(true)
    }
    const two = settle(createForceLayout({ nodes: hubVault().nodes.slice(0, 2), edges: [] }))
    expect(Math.hypot(two.nodes[0].x - two.nodes[1].x, two.nodes[0].y - two.nodes[1].y)).toBeGreaterThan(1)
  })

  it('is deterministic for the same data', () => {
    const a = settle(createForceLayout(hubVault())), b = settle(createForceLayout(hubVault()))
    a.nodes.forEach((n, i) => {
      expect(n.x).toBeCloseTo(b.nodes[i].x, 6)
      expect(n.y).toBeCloseTo(b.nodes[i].y, 6)
    })
  })

  it('keeps connections short: small notes huddle round their hub', () => {
    const l = settle(createForceLayout(hubVault()))
    // the region-lobe cloud layout gave about 0.3 of the cloud radius for this; the reference look is far tighter
    expect(median(linkLengths(l)) / cloudRadius(l)).toBeLessThan(0.15)
  })

  it('keeps hubs apart, so each hub and its notes is its own cluster', () => {
    const g = hubVault()
    const l = settle(createForceLayout(g))
    const degree = new Map<number, number>()
    for (const e of l.edges) { degree.set(e.a, (degree.get(e.a) ?? 0) + 1); degree.set(e.b, (degree.get(e.b) ?? 0) + 1) }
    const hubs = [...degree].filter(([, d]) => d >= 8).map(([i]) => l.nodes[i])
    const spoke = median(linkLengths(l))
    const nearestHub = hubs.map((h) => Math.min(...hubs.filter((o) => o !== h).map((o) => Math.hypot(o.x - h.x, o.y - h.y))))
    expect(median(nearestHub)).toBeGreaterThan(spoke * 2.5)
  })

  it('keeps the cloud round', () => {
    const l = settle(createForceLayout(hubVault(6, 40)))
    const xs = l.nodes.map((n) => n.x).sort((a, b) => a - b), ys = l.nodes.map((n) => n.y).sort((a, b) => a - b)
    const span = (v: number[]) => v[Math.floor(v.length * 0.95)] - v[Math.floor(v.length * 0.05)]
    expect(span(xs) / span(ys)).toBeGreaterThan(0.75)
    expect(span(xs) / span(ys)).toBeLessThan(1.33)
  })

  it('makes connections longer when the link distance goes up', () => {
    const short = settle(createForceLayout(hubVault(2, 0), undefined, { distance: 0.5 }))
    const long = settle(createForceLayout(hubVault(2, 0), undefined, { distance: 2.5 }))
    expect(median(linkLengths(long))).toBeGreaterThan(median(linkLengths(short)) * 1.5)
  })

  it('stirs the cloud when a force changes', () => {
    const l = settle(createForceLayout(hubVault()))
    l.setForces({ distance: 2 })
    expect(l.settled).toBe(false)
  })

  it('keeps existing positions when a note is added (warm start)', () => {
    const g = hubVault()
    const prev = settle(createForceLayout(g))
    const next = createForceLayout({ nodes: [...g.nodes, { id: 'new', label: 'New', kind: 'item', itemType: 'note', degree: 0, folder: 'Ideas' }], edges: [...g.edges, { source: 'new', target: 'n0', kind: 'link' }] }, prev)
    for (let k = 0; k < prev.nodes.length; k++) {
      expect(next.nodes[k].x).toBe(prev.nodes[k].x)
      expect(next.nodes[k].y).toBe(prev.nodes[k].y)
    }
    const fresh = next.nodes[next.index.get('new')!], hub = next.nodes[next.index.get('n0')!]
    expect(Math.hypot(fresh.x - hub.x, fresh.y - hub.y)).toBeLessThan(cloudRadius(prev) * 0.5)
  })

  it('leaves a pinned note where it is', () => {
    const l = createForceLayout(hubVault())
    const n = l.nodes[0]
    n.pinned = true
    n.x = 123; n.y = -45
    settle(l, 50)
    expect([n.x, n.y]).toEqual([123, -45])
  })

  it('reports region centres, counts degree and drops edges to missing notes', () => {
    const g = hubVault(1, 0)
    g.edges.push({ source: 'n0', target: 'missing', kind: 'link' })
    const l = settle(createForceLayout(g))
    expect(l.edges.some((e) => e.b === undefined || e.a === undefined)).toBe(false)
    expect(l.nodes[0].degree).toBeGreaterThan(1)
    expect([...l.regionCentres().keys()].sort()).toEqual([...FOLDERS].sort())
  })
})
