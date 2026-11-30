import { describe, expect, it } from 'vitest'
import { copyToMemory } from './memoryBlob'

const unreadable = (name: string) => {
  const file = new File(['x'], name, { type: 'image/png' })
  Object.defineProperty(file, 'arrayBuffer', {
    value: () => Promise.reject(new DOMException('The file changed after it was picked.', 'NotReadableError')),
  })
  return file
}

describe('copyToMemory', () => {
  it('returns a plain in-memory Blob with the same bytes and type, not the picked File', async () => {
    const picked = new File([new Uint8Array([137, 80, 78, 71])], 'photo.png', { type: 'image/png' })

    const copy = await copyToMemory(picked)

    expect(copy).not.toBe(picked)
    expect(copy).not.toBeInstanceOf(File)
    expect(copy.type).toBe('image/png')
    expect([...new Uint8Array(await copy.arrayBuffer())]).toEqual([137, 80, 78, 71])
  })

  it('uses the given type when the file has none', async () => {
    const copy = await copyToMemory(new Blob(['abc']), 'image/jpeg')
    expect(copy.type).toBe('image/jpeg')
  })

  it('names the file and the reason when the bytes cannot be read', async () => {
    await expect(copyToMemory(unreadable('photo.png'))).rejects.toThrow(
      'Could not read photo.png (NotReadableError: The file changed after it was picked.). Pick it again.',
    )
  })
})
