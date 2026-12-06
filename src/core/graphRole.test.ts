import { describe, expect, it } from 'vitest'
import { nodeRole } from './graphRole'
import type { GraphData, GraphNode } from './types'

const n = (id: string, degree: number, folder = 'A'): GraphNode => ({ id, label: id, kind: 'item', itemType: 'note', degree, folder })

describe('nodeRole', () => {
  it('calls notes without connections unlinked and single-link notes leaves', () => {
    const data: GraphData = { nodes: [n('a', 0), n('b', 1), n('c', 1)], edges: [{ source: 'b', target: 'c', kind: 'link' }] }
    expect(nodeRole(data, 'a')).toBe('unlinked')
    expect(nodeRole(data, 'b')).toBe('leaf')
  })

  it('finds a hub among the busiest notes', () => {
    const spokes = Array.from({ length: 7 }, (_, i) => n(`s${i}`, 1))
    const data: GraphData = { nodes: [n('hub', 7), ...spokes], edges: spokes.map((s) => ({ source: 'hub', target: s.id, kind: 'link' as const })) }
    expect(nodeRole(data, 'hub')).toBe('hub')
  })

  it('finds a bridge between two regions', () => {
    const data: GraphData = {
      nodes: [n('x', 2, 'Dev'), n('a', 1, 'Dev'), n('b', 1, 'Health')],
      edges: [{ source: 'x', target: 'a', kind: 'link' }, { source: 'b', target: 'x', kind: 'link' }],
    }
    expect(nodeRole(data, 'x')).toBe('bridge')
  })
})
