import { describe, expect, it, vi } from 'vitest'
import type { BlobRecord } from '../core/types'

const { putBlob } = vi.hoisted(() => ({ putBlob: vi.fn<(rec: BlobRecord) => Promise<void>>() }))

vi.mock('./db', () => ({
  blobsDb: { put: putBlob, get: vi.fn(), delete: vi.fn(), keys: vi.fn() },
  itemsDb: { put: vi.fn(), all: vi.fn(), get: vi.fn() },
  metaDb: { get: vi.fn(), set: vi.fn() },
}))

const { createItem } = await import('./store')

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
