import { describe, expect, it } from 'vitest'
import { parseBackup, planRestore } from './backup'
import type { Item } from './types'

const item = (id: string, p: Partial<Item> = {}): Item => ({
  id, type: 'note', title: 'T', content: 'text', folder: 'Notes', tags: [], status: 'organized', createdAt: 1, updatedAt: 100, ...p,
})

describe('planRestore', () => {
  it('brings back items missing or deleted here, stamped newer so sync keeps them', () => {
    const local = new Map([['deleted01', item('deleted01', { deleted: true, content: '', updatedAt: 500 })]])
    const plan = planRestore(local, [item('missing01'), item('deleted01')], 1000)
    expect(plan.write.map((i) => i.id)).toEqual(['missing01', 'deleted01'])
    expect(plan.write.every((i) => i.updatedAt >= 1000 && !i.deleted)).toBe(true)
    expect(plan.write[1].content).toBe('text')
  })

  it('skips items already the same and keeps edits made after the backup', () => {
    const local = new Map([
      ['same0001', item('same0001')],
      ['newer001', item('newer001', { content: 'edited later', updatedAt: 200 })],
      ['older001', item('older001', { content: 'changed before backup', updatedAt: 50 })],
    ])
    const plan = planRestore(local, [item('same0001'), item('newer001'), item('older001')], 1000)
    expect(plan.upToDate).toBe(1)
    expect(plan.keptNewer).toBe(1)
    expect(plan.write.map((i) => [i.id, i.content])).toEqual([['older001', 'text']])
  })
})

describe('parseBackup', () => {
  it('reads old (version 1) and new backups and skips unreadable items', () => {
    const r = parseBackup(JSON.stringify({ version: 1, items: [item('good0001'), { id: 'x' }] }))
    expect(r.items.map((i) => i.id)).toEqual(['good0001'])
    expect(r.invalid).toBe(1)
    expect(parseBackup(JSON.stringify({ version: 2, items: [], blobs: { pic00001: { mime: 'image/png', b64: 'AA==' } } })).blobs.pic00001.mime).toBe('image/png')
  })

  it('explains when a file is not a backup', () => {
    expect(() => parseBackup('hello')).toThrow(/not a Mindvault backup/)
    expect(() => parseBackup('{"notes": []}')).toThrow(/not a Mindvault backup/)
  })
})
