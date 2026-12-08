/**
 * The Neon style's layout, built like Obsidian's graph: a plain d3-force simulation. Links pull their notes to a
 * short distance, every note pushes the others away, and a gentle pull towards the middle keeps the cloud round
 * and holds unlinked notes in an orbit around it. Nothing groups notes by folder, so each hub and the small notes
 * linked to it gather into a tight cluster of their own, with short lines, as in Obsidian.
 *
 * It offers the same CloudLayout interface as the region-lobe layout (cloudLayout.ts), so the canvas can use
 * either. The four user forces scale the Obsidian-like defaults below.
 */
import { forceLink, forceSimulation, forceX, forceY, type SimulationLinkDatum } from 'd3-force'
import { createBarnesHut } from './barnesHut'
import { DEFAULT_FORCES, regionCentresOf, type CloudLayout, type CloudNode, type Forces } from './cloudLayout'
import { regionOf } from './clusters'
import { hash01 } from './hash'
import type { GraphData, GraphNode } from './types'

/**
 * Defaults at force 1: how long a link likes to be, how hard notes push apart, how hard everything is pulled to the
 * middle, and how hard a link pulls (a share of d3's own, which is 1 / the smaller of the two notes' link counts).
 */
const BASE = { distance: 40, repel: 70, center: 0.07, link: 1 }
/** Folder and tag hubs link to many notes; their lines pull this much less, so they never crush a cluster. */
const HUB_LINK = 0.3
/** Extra push per connection: a hub with 30 notes pushes about sixteen times as hard as a lone note. */
const HUB_PUSH = 0.5
/** A note with one link or none pushes this much: it rings its hub without shoving other clusters about. */
const LEAF_CHARGE = 1
/** Passes of the link force per tick: stiffer links hold small notes in a ring round their hub. */
const LINK_PASSES = 2
/** A warm start only nudges the old cloud, so existing notes stay where the reader last saw them. */
const WARM_ALPHA = 0.1
/** How far a settled cloud is stirred when a force changes. */
const FORCE_HEAT = 0.35
/** Spacing of the seed spiral new notes start on. */
const SEED_SPACING = 10

type Link = SimulationLinkDatum<CloudNode> & { kind: CloudLayout['edges'][number]['kind']; weight: number }

function weight(node: GraphNode): { charge: number; mass: number } {
  if (node.kind === 'folder') return { charge: 4, mass: 3 }
  if (node.kind === 'tag') return { charge: 2.5, mass: 2 }
  return { charge: 1, mass: 1 }
}

export function createForceLayout(data: GraphData, prev?: CloudLayout, forces: Partial<Forces> = {}): CloudLayout {
  const index = new Map<string, number>()
  data.nodes.forEach((node, i) => index.set(node.id, i))
  const count = data.nodes.length

  const edges: CloudLayout['edges'] = []
  const degree = new Float64Array(count)
  for (const e of data.edges) {
    const a = index.get(e.source), b = index.get(e.target)
    if (a === undefined || b === undefined || a === b) continue
    edges.push({ a, b, kind: e.kind })
    degree[a]++; degree[b]++
  }

  // Seed: a note keeps its old spot; a new one starts beside a kept neighbour, else on a spiral by its id.
  const seedRadius = SEED_SPACING * Math.sqrt(count + 1)
  const nodes: CloudNode[] = data.nodes.map((node, i) => {
    const old = prev?.index.has(node.id) ? prev.nodes[prev.index.get(node.id)!] : undefined
    const angle = hash01(node.id, 1) * Math.PI * 2, r = seedRadius * Math.sqrt(hash01(node.id, 2))
    return {
      id: node.id, node, region: regionOf(node), x: old ? old.x : Math.cos(angle) * r, y: old ? old.y : Math.sin(angle) * r,
      vx: 0, vy: 0, ...weight(node), degree: degree[i], pinned: false,
    }
  })
  // A busy note pushes harder, so hubs spread apart and each has room for a full ring of its small notes.
  for (const n of nodes) n.charge = n.degree <= 1 && n.node.kind === 'item' ? LEAF_CHARGE : n.charge + n.degree * HUB_PUSH
  const kept = data.nodes.map((node) => !!prev?.index.has(node.id))
  if (prev) for (const e of edges) {
    const [fresh, near] = kept[e.a] ? [e.b, e.a] : [e.a, e.b]
    if (kept[fresh] || !kept[near]) continue
    const angle = hash01(nodes[fresh].id, 1) * Math.PI * 2
    nodes[fresh].x = nodes[near].x + Math.cos(angle) * BASE.distance
    nodes[fresh].y = nodes[near].y + Math.sin(angle) * BASE.distance
    kept[fresh] = true
  }

  const links: Link[] = edges.map((e) => ({
    source: e.a, target: e.b, kind: e.kind,
    weight: (e.kind === 'link' ? 1 : HUB_LINK) / Math.max(1, Math.min(degree[e.a], degree[e.b])),
  }))
  const linkForce = forceLink<CloudNode, Link>(links).iterations(LINK_PASSES)
  // Repulsion: the shared Barnes-Hut tree (d3's many-body force is about four times slower). Like d3's, it is not
  // divided by mass, so every note gives way equally; charge alone sets how hard a note pushes.
  const tree = createBarnesHut(nodes)
  let repelStrength = BASE.repel
  const repel = (alpha: number) => {
    tree.build()
    for (let i = 0; i < count; i++) tree.repel(i, repelStrength * alpha, false)
  }
  const pullX = forceX<CloudNode>(0), pullY = forceY<CloudNode>(0)
  const sim = forceSimulation<CloudNode>(nodes)
    .force('link', linkForce)
    .force('repel', repel)
    .force('x', pullX)
    .force('y', pullY)
    .stop()

  const applyForces = (f: Partial<Forces>) => {
    const all = { ...DEFAULT_FORCES, ...f }
    linkForce.distance((l) => BASE.distance * all.distance * (l.kind === 'link' ? 1 : 1.5)).strength((l) => l.weight * BASE.link * all.link)
    repelStrength = BASE.repel * all.repel
    pullX.strength(BASE.center * all.center)
    pullY.strength(BASE.center * all.center)
  }
  applyForces(forces)

  const fresh = count - kept.filter(Boolean).length
  sim.alpha(count === 0 ? 0 : prev ? Math.max(WARM_ALPHA, fresh / count) : 1)
  const settledNow = () => sim.alpha() < sim.alphaMin()

  return {
    nodes,
    index,
    edges,
    tick() {
      if (settledNow()) return false
      for (const n of nodes) {
        n.fx = n.pinned ? n.x : null
        n.fy = n.pinned ? n.y : null
      }
      sim.tick()
      return true
    },
    reheat(level: number) { if (count) sim.alpha(Math.max(sim.alpha(), level)) },
    setForces(f: Partial<Forces>) {
      applyForces(f)
      if (count) sim.alpha(Math.max(sim.alpha(), FORCE_HEAT))
    },
    get settled() { return settledNow() },
    regionCentres: () => regionCentresOf(nodes),
  }
}
