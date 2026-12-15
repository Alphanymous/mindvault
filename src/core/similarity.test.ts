import { describe, expect, it } from 'vitest'
import { buildIndex, similarity } from './similarity'
import type { Item } from './types'

let n = 0
const item = (title: string, content: string): Item => ({
  id: `sim${++n}`, type: 'note', title, content, folder: 'Notes', tags: [], status: 'organized', createdAt: 0, updatedAt: 0,
})

describe('similarity', () => {
  it('scores two notes on the same topic higher than two unrelated ones, between 0 and 1', () => {
    const a = item('Vector search', 'Nearest neighbour search over embedding vectors with HNSW graphs.')
    const b = item('HNSW graphs', 'HNSW builds layered graphs for fast nearest neighbour vector search.')
    const c = item('Sourdough', 'Feed the starter flour and water, then bake the loaf in a hot oven.')
    const index = buildIndex([a, b, c])
    const near = similarity(index, a.id, b.id)
    const far = similarity(index, a.id, c.id)
    expect(near).toBeGreaterThan(far)
    expect(near).toBeGreaterThan(0)
    expect(near).toBeLessThanOrEqual(1)
    expect(far).toBeGreaterThanOrEqual(0)
  })

  it('is the same both ways and 0 for an unknown id', () => {
    const a = item('Alpha', 'graphs and links')
    const b = item('Beta', 'links between graphs')
    const index = buildIndex([a, b])
    expect(similarity(index, a.id, b.id)).toBeCloseTo(similarity(index, b.id, a.id))
    expect(similarity(index, a.id, 'missing')).toBe(0)
  })
})
