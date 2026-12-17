import { describe, expect, it } from 'vitest'
import { addVersion, changesText, expiredTrash, freeableFiles, MAX_VERSIONS, VERSION_GAP_MS, type Version } from './history'
import type { Item } from './types'

const DAY = 24 * 60 * 60 * 1000
const mk = (id: string, over: Partial<Item> = {}): Item => ({
  id, type: 'note', title: id, content: '', folder: '', tags: [], status: 'organized', createdAt: 0, updatedAt: 0, ...over,
})

describe('trash', () => {
  it('expires entries after the keep period', () => {
    const now = 100 * DAY
    const entries = [
      { id: 'old', item: mk('old'), deletedAt: now - 31 * DAY },
      { id: 'new', item: mk('new'), deletedAt: now - 2 * DAY },
    ]
    expect(expiredTrash(entries, now)).toEqual(['old'])
    expect(expiredTrash(entries, now, 1)).toEqual(['old', 'new'])
  })

  it('frees only files nothing else uses', () => {
    const leaving = [mk('a', { blobId: 'fileA', content: '![x](mv-image:shared01) ![y](mv-image:onlya001)' })]
    const live = [mk('b', { content: '![x](mv-image:shared01)' }), mk('gone', { deleted: true, content: '![z](mv-image:onlya001)' })]
    const trash = [mk('c', { blobId: 'fileC' })]
    expect(freeableFiles(leaving, live, trash).sort()).toEqual(['fileA', 'onlya001'])
    expect(freeableFiles([mk('c', { blobId: 'fileC' })], live, trash)).toEqual([])
  })
})

describe('versions', () => {
  const t0 = 1_000_000
  const note = (content: string, updatedAt = t0) => ({ title: 'Plan', content, updatedAt })

  it('keeps the text from before an edit, newest first', () => {
    let list: readonly Version[] = []
    list = addVersion(list, note('one', 1), t0)
    list = addVersion(list, note('two', 2), t0 + VERSION_GAP_MS + 1)
    expect(list.map((v) => v.content)).toEqual(['two', 'one'])
    expect(list[0].at).toBe(2)
  })

  it('takes one copy per stretch of editing, not one per keystroke', () => {
    let list: readonly Version[] = []
    list = addVersion(list, note('a'), t0)
    list = addVersion(list, note('ab'), t0 + 1000)
    list = addVersion(list, note('abc'), t0 + 2000)
    expect(list.map((v) => v.content)).toEqual(['a'])
  })

  it('always copies when forced (sync or a restore is about to replace the text)', () => {
    const list = addVersion(addVersion([], note('mine'), t0), note('mine, edited'), t0 + 1000, true)
    expect(list.map((v) => v.content)).toEqual(['mine, edited', 'mine'])
  })

  it('skips empty text and an unchanged copy', () => {
    expect(addVersion([], { title: ' ', content: '', updatedAt: 0 }, t0)).toEqual([])
    const once = addVersion([], note('same'), t0)
    expect(addVersion(once, note('same'), t0 + VERSION_GAP_MS * 2, true)).toBe(once)
  })

  it('keeps at most the newest versions', () => {
    let list: readonly Version[] = []
    for (let i = 0; i < MAX_VERSIONS + 5; i++) list = addVersion(list, note(`v${i}`), t0 + i, true)
    expect(list).toHaveLength(MAX_VERSIONS)
    expect(list[0].content).toBe(`v${MAX_VERSIONS + 4}`)
  })

  it('treats a title or text change as a change, tags alone not', () => {
    expect(changesText({ title: 'a', content: 'x' }, { title: 'b', content: 'x' })).toBe(true)
    expect(changesText({ title: 'a', content: 'x' }, { title: 'a', content: 'y' })).toBe(true)
    expect(changesText({ title: 'a', content: 'x' }, { title: 'a', content: 'x' })).toBe(false)
  })
})
