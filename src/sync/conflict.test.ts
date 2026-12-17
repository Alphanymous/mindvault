import { describe, expect, it } from 'vitest'
import type { Item } from '../core/types'
import { conflictCopy, conflictLoser, isConflict, recordAgreed } from './conflict'

const item = (over: Partial<Item> = {}): Item => ({
  id: 'note1', type: 'note', title: 'Plan', content: 'body', folder: 'Ideas', tags: ['a'], status: 'organized',
  createdAt: 1, updatedAt: 10, ...over,
})

describe('isConflict', () => {
  it('is a conflict only when both sides changed since they last agreed', () => {
    expect(isConflict(30, 40, 10)).toBe(true)
    expect(isConflict(30, 10, 10)).toBe(false) // only this side changed
    expect(isConflict(10, 40, 10)).toBe(false) // only the other side changed
    expect(isConflict(30, 30, 10)).toBe(false) // same version on both
  })
  it('never calls it a conflict without a recorded base (items synced before this existed)', () => {
    expect(isConflict(30, 40, undefined)).toBe(false)
  })
})

describe('conflictLoser', () => {
  it('returns the older side, which loses the id', () => {
    const local = item({ content: 'mine', updatedAt: 30 })
    const remote = item({ content: 'theirs', updatedAt: 40 })
    expect(conflictLoser(local, remote)).toBe(local)
    expect(conflictLoser({ ...local, updatedAt: 50 }, remote)).toBe(remote)
  })
  it('keeps no copy when both edits came out the same', () => {
    expect(conflictLoser(item({ updatedAt: 30 }), item({ updatedAt: 40 }))).toBeNull()
  })
  it('keeps no copy of a deletion, but keeps the edit a deletion would have thrown away', () => {
    expect(conflictLoser(item({ deleted: true, updatedAt: 30 }), item({ content: 'x', updatedAt: 40 }))).toBeNull()
    const edit = item({ content: 'edited', updatedAt: 30 })
    expect(conflictLoser(edit, item({ deleted: true, updatedAt: 40 }))).toBe(edit)
  })
})

describe('conflictCopy', () => {
  it('is a new, unpinned item with the losing text and a dated title', () => {
    const now = new Date(2026, 11, 17, 9, 5).getTime()
    const copy = conflictCopy(item({ pinned: true, updatedAt: 30 }), 'copy1', now)
    expect(copy).toMatchObject({ id: 'copy1', title: 'Plan (conflict copy 2026-12-17 09:05)', content: 'body', folder: 'Ideas', tags: ['a'], createdAt: now, updatedAt: now, pinned: false })
  })
  it('keeps the title within what sync accepts', () => {
    expect(conflictCopy(item({ title: 'x'.repeat(500) }), 'c', 0).title.length).toBeLessThanOrEqual(500)
  })
})

describe('recordAgreed', () => {
  it('stores the version both sides now hold', () => {
    const base = new Map<string, number>()
    recordAgreed(base, [item({ id: 'a', updatedAt: 5 }), item({ id: 'b', updatedAt: 9 })])
    expect([...base]).toEqual([['a', 5], ['b', 9]])
  })
})
