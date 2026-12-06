/** What part a note plays in the graph, for the inspector's badge: a hub, a bridge between regions, a leaf... */
import { regionOf } from './clusters'
import type { GraphData } from './types'

export type NodeRole = 'hub' | 'bridge' | 'leaf' | 'linked' | 'unlinked'

export const ROLE_LABEL: Record<NodeRole, string> = {
  hub: 'Central hub',
  bridge: 'Bridge',
  leaf: 'Leaf',
  linked: 'Connected',
  unlinked: 'Unlinked',
}

/** Fewest connections a hub needs, however small the vault. */
const MIN_HUB_DEGREE = 6
/** A hub is also among the busiest tenth of the notes. */
const HUB_SHARE = 0.1

export function nodeRole(data: GraphData, id: string): NodeRole {
  const node = data.nodes.find((n) => n.id === id)
  if (!node || node.degree === 0) return 'unlinked'
  const degrees = data.nodes.map((n) => n.degree).sort((a, b) => b - a)
  const cut = degrees[Math.max(0, Math.floor(degrees.length * HUB_SHARE) - 1)] ?? Infinity
  if (node.degree >= Math.max(MIN_HUB_DEGREE, cut)) return 'hub'
  const byId = new Map(data.nodes.map((n) => [n.id, n]))
  const regions = new Set<string>()
  for (const e of data.edges) {
    const other = e.source === id ? e.target : e.target === id ? e.source : null
    const n = other ? byId.get(other) : undefined
    const r = n && n.kind === 'item' ? regionOf(n) : null
    if (r) regions.add(r)
  }
  if (regions.size >= 2) return 'bridge'
  return node.degree === 1 ? 'leaf' : 'linked'
}
