import { describe, expect, it } from 'vitest'
import { duplicateCount, findDuplicates, planTidy } from './tidy'
import type { Item } from './types'

let n = 0
const item = (p: Partial<Item>): Item => ({
  id: `item${++n}xx`, type: 'note', title: 'Note', content: 'Some text', folder: 'Notes', tags: [], status: 'organized',
  createdAt: n, updatedAt: n, ...p,
})

describe('findDuplicates', () => {
  it('groups items with the same title and text, keeping the oldest copy', () => {
    const a = item({ title: 'Project ideas', content: 'Build a habit tracker' })
    const b = item({ title: 'Project  ideas', content: 'Build a habit tracker ' })
    const c = item({ title: 'Project ideas', content: 'Different text' })
    const groups = findDuplicates([b, a, c])
    expect(groups).toHaveLength(1)
    expect(groups[0].keep.id).toBe(a.id)
    expect(groups[0].remove.map((i) => i.id)).toEqual([b.id])
  })

  it('treats two identical clips of the same page as duplicates and prefers a pinned copy', () => {
    const a = item({ type: 'web', url: 'https://www.example.com/post/', content: 'same text' })
    const b = item({ type: 'web', url: 'https://example.com/post', content: 'same text', pinned: true })
    expect(findDuplicates([a, b])[0].keep.id).toBe(b.id)
  })

  it('never matches clips you changed, or items that hold a stored file', () => {
    const edited = [item({ type: 'web', url: 'https://example.com/a', content: 'text' }), item({ type: 'web', url: 'https://example.com/a', content: 'text with my notes' })]
    const scans = [item({ type: 'pdf', title: 'scan', content: 'PDF file: scan.pdf', blobId: 'blob00001' }), item({ type: 'pdf', title: 'scan', content: 'PDF file: scan.pdf', blobId: 'blob00002' })]
    const photos = [item({ type: 'file', title: 'image', content: 'File: image.jpg' }), item({ type: 'file', title: 'image', content: 'File: image.jpg' })]
    expect(findDuplicates([...edited, ...scans, ...photos])).toEqual([])
  })

  it('ignores deleted items and empty notes', () => {
    expect(findDuplicates([item({ content: '' }), item({ content: '' }), item({ deleted: true }), item({})])).toEqual([])
  })
})

describe('planTidy', () => {
  it('drops one-off automatic tags but keeps shared tags and tags written in the text', () => {
    const a = item({ title: 'A', content: 'About #garden things', tags: ['garden', 'stuff', 'shared'] })
    const b = item({ title: 'B', content: 'Other', tags: ['shared'] })
    const plan = planTidy([a, b])
    expect(plan.tags.get(a.id)).toEqual(['garden', 'shared'])
    expect(plan.tags.has(b.id)).toBe(false)
    expect(plan.removedTags).toEqual(['stuff'])
  })

  it('formats plain notes and leaves Markdown notes alone', () => {
    const plain = item({ title: 'Trip', content: 'Trip\n\nWe leave on Friday.\n\nPACKING\n\nBring a jacket.' })
    const md = item({ title: 'Md', content: '# Md\n\n- a' })
    const plan = planTidy([plain, md])
    expect(plan.formatted.get(plain.id)).toBe('# Trip\n\nWe leave on Friday.\n\n## Packing\n\nBring a jacket.')
    expect(plan.formatted.has(md.id)).toBe(false)
  })

  it('moves items out of catch-all folders only when the topic is clear', () => {
    const code = item({ title: 'TypeScript build', content: 'The typescript compiler fails; run npm, check git and the react code. Deploy with docker.' })
    const vague = item({ title: 'Thoughts', content: 'Nothing much today.' })
    const plan = planTidy([code, vague])
    expect(plan.refile.get(code.id)).toBe('Dev/Code')
    expect(plan.refile.has(vague.id)).toBe(false)
  })

  it('counts duplicates to remove', () => {
    const plan = planTidy([item({ title: 'X', content: 'same' }), item({ title: 'X', content: 'same' }), item({ title: 'X', content: 'same' })])
    expect(duplicateCount(plan)).toBe(2)
  })
})
