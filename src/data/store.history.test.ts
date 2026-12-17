import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TrashEntry, Version } from '../core/history'
import type { BlobRecord, Item } from '../core/types'

const mem = vi.hoisted(() => ({
  items: new Map<string, Item>(),
  blobs: new Map<string, BlobRecord>(),
  trash: new Map<string, TrashEntry>(),
  versions: new Map<string, readonly Version[]>(),
}))

vi.mock('./db', () => ({
  itemsDb: {
    all: async () => [...mem.items.values()],
    put: async (i: Item) => void mem.items.set(i.id, i),
    putMany: async (is: Item[]) => is.forEach((i) => mem.items.set(i.id, i)),
  },
  blobsDb: {
    get: async (id: string) => mem.blobs.get(id),
    put: async (r: BlobRecord) => void mem.blobs.set(r.id, r),
    delete: async (id: string) => void mem.blobs.delete(id),
    ids: async () => [...mem.blobs.keys()],
  },
  metaDb: { get: async () => undefined, set: async () => {} },
  trashDb: {
    all: async () => [...mem.trash.values()],
    get: async (id: string) => mem.trash.get(id),
    putMany: async (es: TrashEntry[]) => es.forEach((e) => mem.trash.set(e.id, e)),
    deleteMany: async (ids: string[]) => ids.forEach((id) => mem.trash.delete(id)),
  },
  versionsDb: {
    get: async (id: string) => mem.versions.get(id) ?? [],
    put: async (id: string, list: readonly Version[]) => void mem.versions.set(id, list),
    deleteMany: async (ids: string[]) => ids.forEach((id) => mem.versions.delete(id)),
  },
}))

const store = await import('./store')
const flush = () => new Promise((r) => setTimeout(r, 0))
const DAY = 24 * 60 * 60 * 1000

async function note(title: string, content: string, blob?: Blob) {
  return store.createItem({ title, content, organized: true, type: blob ? 'pdf' : 'note', blob, mime: blob?.type })
}

beforeEach(async () => {
  for (const m of Object.values(mem)) m.clear()
  await store.initStore()
})

describe('Trash', () => {
  it('a deleted note goes to the Trash with its text and file, and comes back as it was', async () => {
    const a = await note('Plan', 'the whole plan', new Blob(['%PDF'], { type: 'application/pdf' }))
    await store.deleteItem(a.id)

    const live = store.getState().items.find((i) => i.id === a.id)!
    expect(live.deleted).toBe(true)
    expect(live.content).toBe('')
    const [entry] = await store.listTrash()
    expect(entry.item.content).toBe('the whole plan')
    expect(mem.blobs.has(a.id)).toBe(true)

    const back = await store.restoreFromTrash(a.id)
    expect(back?.content).toBe('the whole plan')
    expect(back?.blobId).toBe(a.id)
    expect(back?.deleted).toBeUndefined()
    expect(back!.updatedAt).toBeGreaterThan(live.updatedAt - 1)
    expect(store.liveItems().map((i) => i.id)).toContain(a.id)
    expect(await store.listTrash()).toEqual([])
  })

  it('a deletion synced from another device puts this device’s copy in the Trash', async () => {
    const a = await note('Shared', 'written here')
    await store.replaceItemsFromSync([{ ...a, deleted: true, content: '', updatedAt: a.updatedAt + 10 }])
    const [entry] = await store.listTrash()
    expect(entry.item.content).toBe('written here')
  })

  it('deleting for good frees the file and the history', async () => {
    const a = await note('Doc', 'v1', new Blob(['%PDF'], { type: 'application/pdf' }))
    mem.versions.set(a.id, [{ title: 'Doc', content: 'v0', at: 0, savedAt: 0 }])
    await store.deleteItem(a.id)
    await store.deleteForever([a.id])
    expect(mem.blobs.has(a.id)).toBe(false)
    expect(mem.versions.has(a.id)).toBe(false)
    expect(await store.restoreFromTrash(a.id)).toBeUndefined()
  })

  it('keeps the history of a note that came back (restored on another device) when its entry is emptied', async () => {
    const a = await note('Back', 'text')
    mem.versions.set(a.id, [{ title: 'Back', content: 'older', at: 0, savedAt: 0 }])
    await store.deleteItem(a.id)
    const gone = store.getState().items.find((i) => i.id === a.id)!
    const { deleted: _d, ...alive } = { ...gone, content: 'text' }
    await store.replaceItemsFromSync([{ ...alive, updatedAt: gone.updatedAt + 10 }])
    await store.deleteForever([a.id])
    expect(mem.versions.get(a.id)?.[0]?.content).toBe('older')
  })

  it('empties entries older than 30 days', async () => {
    const a = await note('Old', 'x')
    const b = await note('New', 'y')
    await store.deleteItem(a.id)
    await store.deleteItem(b.id)
    mem.trash.set(a.id, { ...mem.trash.get(a.id)!, deletedAt: Date.now() - 31 * DAY })
    await store.purgeExpiredTrash()
    expect((await store.listTrash()).map((e) => e.id)).toEqual([b.id])
  })
})

describe('Version history', () => {
  it('keeps the text from before an edit', async () => {
    const a = await note('Recipe', 'two eggs')
    await store.updateItem(a.id, { content: 'three eggs' })
    await flush()
    const [v] = await store.listVersions(a.id)
    expect(v.content).toBe('two eggs')
  })

  it('does not record tag-only changes or deletions', async () => {
    const a = await note('Tags', 'body')
    await store.updateItem(a.id, { tags: ['x'] })
    await store.deleteItem(a.id)
    await flush()
    expect(await store.listVersions(a.id)).toEqual([])
  })

  it('keeps this device’s text when sync replaces it, even right after an edit', async () => {
    const a = await note('Shared', 'mine')
    await store.updateItem(a.id, { content: 'mine, edited' })
    await flush()
    const current = store.getState().items.find((i) => i.id === a.id)!
    await store.replaceItemsFromSync([{ ...current, content: 'theirs', updatedAt: current.updatedAt + 10 }])
    const list = await store.listVersions(a.id)
    expect(list.map((v) => v.content)).toEqual(['mine, edited', 'mine'])
  })

  it('restoring a version keeps the replaced text, so the restore can be undone', async () => {
    const a = await note('Essay', 'draft one')
    await store.updateItem(a.id, { content: 'draft two' })
    await flush()
    const [v] = await store.listVersions(a.id)
    await store.restoreVersion(a.id, v)
    expect(store.getState().items.find((i) => i.id === a.id)!.content).toBe('draft one')
    expect((await store.listVersions(a.id)).map((x) => x.content)).toEqual(['draft two', 'draft one'])
  })
})
