import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { NewItemInput } from '../data/store'

const { createItem, recognizeImage } = vi.hoisted(() => ({
  createItem: vi.fn(),
  recognizeImage: vi.fn(),
}))

// In Chromium a picked File only points at the file on disk (or a phone's content:// URI). IndexedDB copies it
// when the record is written and fails with "Failed to write blobs (InvalidBlob)" if the file no longer matches
// what was picked, so storage must only ever see an in-memory copy.
vi.mock('../data/store', () => ({
  createItem: (input: NewItemInput) => {
    createItem(input)
    if (input.blob instanceof File) return Promise.reject(new Error('Failed to write blobs (InvalidBlob)'))
    return Promise.resolve({ id: 'saved', title: input.title, content: input.content })
  },
}))
vi.mock('./ocr', () => ({ recognizeImage }))
vi.mock('../data/errorLog', () => ({ logError: vi.fn() }))

const { captureImageWithOCR } = await import('./capture')

const PNG = [137, 80, 78, 71, 13, 10, 26, 10]
const picked = () => new File([new Uint8Array(PNG)], 'IMG_0042.png', { type: 'image/png' })
const bytesOf = async (blob: Blob) => [...new Uint8Array(await blob.arrayBuffer())]
const storedBlob = () => (createItem.mock.calls.at(-1)?.[0] as NewItemInput).blob as Blob

describe('captureImageWithOCR', () => {
  beforeEach(() => {
    createItem.mockClear()
    recognizeImage.mockReset()
  })

  it('saves the text and an in-memory copy of the picked image', async () => {
    recognizeImage.mockResolvedValue('Hello from the photo')

    const result = await captureImageWithOCR(picked(), 'Screenshot')

    expect(result.error).toBeUndefined()
    expect(result.item?.content).toContain('Hello from the photo')
    expect(storedBlob()).not.toBeInstanceOf(File)
    expect(await bytesOf(storedBlob())).toEqual(PNG)
    expect(storedBlob().type).toBe('image/png')
  })

  it('reads the text from the same in-memory copy it stores', async () => {
    recognizeImage.mockResolvedValue('text')

    await captureImageWithOCR(picked())

    expect(recognizeImage.mock.calls[0][0]).toBe(storedBlob())
  })

  it('still saves the image (as a copy) when no text is found', async () => {
    recognizeImage.mockResolvedValue('')

    const result = await captureImageWithOCR(picked())

    expect(result.item).toBeDefined()
    expect(result.warning).toMatch(/No text found/)
    expect(storedBlob()).not.toBeInstanceOf(File)
  })

  it('still saves the image (as a copy) when reading text fails', async () => {
    recognizeImage.mockRejectedValue(new Error('engine crashed'))

    const result = await captureImageWithOCR(picked())

    expect(result.item).toBeDefined()
    expect(result.warning).toMatch(/engine crashed/)
    expect(storedBlob()).not.toBeInstanceOf(File)
  })

  it('says the image could not be read, and saves nothing, when the file is gone', async () => {
    const gone = picked()
    Object.defineProperty(gone, 'arrayBuffer', {
      value: () => Promise.reject(new DOMException('A requested file could not be read.', 'NotReadableError')),
    })

    const result = await captureImageWithOCR(gone)

    expect(result.item).toBeUndefined()
    expect(result.error).toBe('Could not read IMG_0042.png (NotReadableError: A requested file could not be read.). Pick it again.')
    expect(recognizeImage).not.toHaveBeenCalled()
    expect(createItem).not.toHaveBeenCalled()
  })
})
