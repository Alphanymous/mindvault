import { describe, expect, it } from 'vitest'
import { fuzzy, search } from './search'
import { fillPrompt, promptBody, promptVariables } from './prompts'
import type { Item } from './types'

let n = 0
const mk = (title: string, content = '', over: Partial<Item> = {}): Item => ({
  id: `s${++n}`, type: 'note', title, content, folder: '', tags: [], status: 'organized', createdAt: n, updatedAt: n, ...over,
})

describe('search', () => {
  const items = [
    mk('Graph theory basics', 'nodes and edges'),
    mk('Cooking', 'a graph of flavours', { tags: ['food'] }),
    mk('Old', 'graph', { deleted: true }),
    mk('Vault tips', 'something else'),
  ]
  it('ranks title matches above body matches and skips deleted', () => {
    const r = search(items, 'graph')
    expect(r.map((h) => h.item.title)).toEqual(['Graph theory basics', 'Cooking'])
  })
  it('sees an edit at once: the cached text belongs to the old item object', () => {
    const before = mk('Plain', 'nothing here')
    expect(search([before], 'zebra')).toEqual([])
    const after = { ...before, content: 'a zebra appears' }
    const [hit] = search([after], 'zebra')
    expect(hit.item).toBe(after)
    expect(hit.snippet).toContain('zebra')
  })
  it('builds snippets for the shown hits only, and still returns the best ones first', () => {
    const many = Array.from({ length: 50 }, (_, i) => mk(`Note ${i}`, `alpha ${'x '.repeat(i)}`))
    const top = search([...many, mk('alpha', 'alpha')], 'alpha', 5)
    expect(top).toHaveLength(5)
    expect(top[0].item.title).toBe('alpha')
    expect(top.every((h) => h.snippet.includes('alpha'))).toBe(true)
  })
  it('matches tags whatever their case', () => {
    expect(search([mk('Plan', '', { tags: ['AI'] })], 'ai').map((h) => h.item.title)).toEqual(['Plan'])
  })
  it('requires all terms but matches tags', () => {
    expect(search(items, 'graph food').map((h) => h.item.title)).toEqual(['Cooking'])
  })
  it('falls back to fuzzy title match', () => {
    expect(search(items, 'vts').map((h) => h.item.title)).toEqual(['Vault tips'])
    expect(fuzzy('vault tips', 'vts')).toBe(true)
  })
  it('finds a picture by its description, not by its internal address', () => {
    const notes = [mk('Trip', 'Day one ![Whiteboard sketch](mv-image:abcdef0123)')]
    expect(search(notes, 'whiteboard').map((h) => h.item.title)).toEqual(['Trip'])
    expect(search(notes, 'image')).toEqual([])
  })

  it('returns nothing for empty query', () => {
    expect(search(items, '  ')).toEqual([])
  })
})

describe('prompts', () => {
  it('lists unique variables and fills them', () => {
    const t = 'Translate {{text}} to {{ language }}. Again {{text}}.'
    expect(promptVariables(t)).toEqual(['text', 'language'])
    expect(fillPrompt(t, { text: 'hi', language: 'PT' })).toBe('Translate hi to PT. Again hi.')
    expect(fillPrompt(t, { text: 'hi' })).toContain('{{ language }}')
  })
  it('strips frontmatter', () => {
    expect(promptBody('---\ntype: prompt\n---\nDo it')).toBe('Do it')
  })
})
