import { describe, expect, it, vi } from 'vitest'
import { protectStorage } from './persist'

describe('protectStorage', () => {
  it('reports kept without asking again when the browser already keeps the data', async () => {
    const persist = vi.fn(async () => true)
    expect(await protectStorage({ persisted: async () => true, persist }, false)).toBe('kept')
    expect(persist).not.toHaveBeenCalled()
  })

  it('asks, and reports the answer', async () => {
    expect(await protectStorage({ persisted: async () => false, persist: async () => true }, false)).toBe('kept')
    expect(await protectStorage({ persisted: async () => false, persist: async () => false }, false)).toBe('at-risk')
  })

  it('can check without asking', async () => {
    const persist = vi.fn(async () => true)
    expect(await protectStorage({ persisted: async () => false, persist }, false, false)).toBe('at-risk')
    expect(persist).not.toHaveBeenCalled()
  })

  it('is unknown where the browser has no storage API or it fails', async () => {
    expect(await protectStorage(undefined, false)).toBe('unknown')
    expect(await protectStorage({ persisted: async () => { throw new Error('no') }, persist: async () => true }, false)).toBe('unknown')
  })

  it('treats the desktop and Android apps as their own storage', async () => {
    expect(await protectStorage(undefined, true)).toBe('app')
  })
})
