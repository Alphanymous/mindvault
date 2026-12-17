import { describe, expect, it, vi } from 'vitest'
import type { BlobRecord } from '../core/types'

const { putBlob, deleteBlob } = vi.hoisted(() => ({
  putBlob: vi.fn<(rec: BlobRecord) => Promise<void>>(),
  deleteBlob: vi.fn<(id: string) => Promise<void>>(),
}))

vi.mock('./db', () => {
  const trash = new Map<string, { id: string }>()
  return {
    blobsDb: { put: putBlob, get: vi.fn(), delete: deleteBlob, ids: vi.fn() },
    itemsDb: { put: vi.fn(), putMany: vi.fn(), all: vi.fn(), get: vi.fn() },
    metaDb: { get: vi.fn(), set: vi.fn() },
    trashDb: {
      all: async () => [...trash.values()],
      get: async (id: string) => trash.get(id),
      putMany: async (es: { id: string }[]) => es.forEach((e) => trash.set(e.id, e)),
      deleteMany: async (ids: string[]) => ids.forEach((id) => trash.delete(id)),
    },
    versionsDb: { get: async () => [], put: vi.fn(), deleteMany: vi.fn() },
  }
})

const { createItem, deleteForever, deleteItem, saveImage } = await import('./store')

describe('createItem with an attached file', () => {
  it('stores an in-memory copy of the bytes, not the picked File (IndexedDB cannot write a changed File)', async () => {
    const picked = new File([new Uint8Array([37, 80, 68, 70])], 'scan.pdf', { type: 'application/pdf' })

    const item = await createItem({ type: 'pdf', title: 'Scan', content: 'PDF file', fileName: 'scan.pdf', mime: 'application/pdf', blob: picked })

    const rec = putBlob.mock.calls[0][0]
    expect(rec.id).toBe(item.blobId)
    expect(rec.mime).toBe('application/pdf')
    expect(rec.data).not.toBeInstanceOf(File)
    expect([...new Uint8Array(await rec.data.arrayBuffer())]).toEqual([37, 80, 68, 70])
  })

  it('saves nothing when the picked file can no longer be read', async () => {
    putBlob.mockClear()
    const gone = new File(['x'], 'photo.jpg', { type: 'image/jpeg' })
    Object.defineProperty(gone, 'arrayBuffer', { value: () => Promise.reject(new DOMException('gone', 'NotReadableError')) })

    await expect(createItem({ title: 'Photo', content: '', blob: gone })).rejects.toThrow('Could not read photo.jpg')
    expect(putBlob).not.toHaveBeenCalled()
  })
})

describe('saveImage', () => {
  it('stores an in-memory copy of a picture and returns its id', async () => {
    putBlob.mockClear()
    const picked = new File([new Uint8Array([137, 80, 78, 71])], 'board.png', { type: 'image/png' })

    const id = await saveImage(picked)

    const rec = putBlob.mock.calls[0][0]
    expect(rec.id).toBe(id)
    expect(id).toMatch(/^[0-9a-f]{16}$/)
    expect(rec.mime).toBe('image/png')
    expect(rec.data).not.toBeInstanceOf(File)
    expect([...new Uint8Array(await rec.data.arrayBuffer())]).toEqual([137, 80, 78, 71])
  })

  it('refuses a file that is not a picture', async () => {
    await expect(saveImage(new File(['%PDF'], 'doc.pdf', { type: 'application/pdf' }))).rejects.toThrow('doc.pdf is not a picture.')
  })

  it('refuses a picture too large to sync', async () => {
    const huge = new File(['x'], 'huge.png', { type: 'image/png' })
    Object.defineProperty(huge, 'size', { value: 40 * 1024 * 1024 })
    await expect(saveImage(huge)).rejects.toThrow('huge.png is too large (40 MB). Pictures can be up to 25 MB.')
  })
})

describe('deleting a note with pictures', () => {
  it('keeps the pictures while it is in the Trash, then frees only the ones no other note shows', async () => {
    const a = await createItem({ title: 'A', content: '![x](mv-image:imgonlya01) ![y](mv-image:imgshared2)', organized: true, type: 'note' })
    await createItem({ title: 'B', content: '![y](mv-image:imgshared2)', organized: true, type: 'note' })
    deleteBlob.mockClear()

    await deleteItem(a.id)
    expect(deleteBlob).not.toHaveBeenCalled()

    await deleteForever([a.id])
    expect(deleteBlob.mock.calls.map((c) => c[0])).toEqual(['imgonlya01'])
  })
})
