import { describe, expect, it } from 'vitest'
import type { Item } from './types'
import { captureStreak, linkCount, vaultPulse } from './vaultPulse'

const NOW = new Date(2026, 11, 6, 15, 0).getTime()
const DAY = 24 * 60 * 60 * 1000
let n = 0
const item = (p: Partial<Item>): Item => ({
  id: `item${++n}xx`, type: 'note', title: `Note ${n}`, content: '', folder: 'Notes', tags: [], status: 'organized',
  createdAt: NOW - 30 * DAY, updatedAt: NOW - 30 * DAY, ...p,
})

describe('vaultPulse', () => {
  it('counts each link between two notes once, whichever way it points', () => {
    const a = item({ title: 'Alpha', content: 'See [[Beta]]' })
    const b = item({ title: 'Beta', content: 'Back to [[Alpha]]' })
    const c = item({ title: 'Gamma', content: 'Also [[Alpha]]' })
    const p = vaultPulse([a, b, c], NOW)
    expect(p.links).toBe(2)
    expect(p.avgLinks).toBe(1.3)
    expect(linkCount(p.index, a.id)).toBe(2)
  })

  it('lists notes with no links, newest first, and the share that are linked', () => {
    const a = item({ title: 'Alpha', content: 'See [[Beta]]' })
    const b = item({ title: 'Beta' })
    const old = item({ title: 'Lonely old', createdAt: NOW - 9 * DAY })
    const fresh = item({ title: 'Lonely new', createdAt: NOW - DAY })
    const p = vaultPulse([a, b, old, fresh], NOW)
    expect(p.unlinked.map((i) => i.title)).toEqual(['Lonely new', 'Lonely old'])
    expect(p.linkedPct).toBe(50)
  })

  it('counts what came in this week and today', () => {
    const today = item({ createdAt: NOW - 2 * 60 * 60 * 1000 })
    const yesterday = item({ createdAt: NOW - DAY })
    const p = vaultPulse([today, yesterday, item({})], NOW)
    expect(p.addedThisWeek).toBe(2)
    expect(p.capturedToday).toBe(1)
  })

  it('handles an empty vault', () => {
    expect(vaultPulse([], NOW)).toMatchObject({ notes: 0, links: 0, avgLinks: 0, linkedPct: 0 })
  })
})

describe('captureStreak', () => {
  const at = (daysAgo: number, hour = 10) => {
    const d = new Date(NOW)
    d.setDate(d.getDate() - daysAgo)
    d.setHours(hour, 0, 0, 0)
    return d.getTime()
  }

  it('counts the days in a row, up to today, that something was captured', () => {
    const items = [0, 1, 1, 2, 4].map((d) => item({ createdAt: at(d) }))
    expect(captureStreak(items, NOW)).toEqual({ days: 3, today: true })
  })

  it('keeps a streak alive through today until something is captured', () => {
    const items = [1, 2].map((d) => item({ createdAt: at(d) }))
    expect(captureStreak(items, NOW)).toEqual({ days: 2, today: false })
  })

  it('is 0 once a whole day was missed, and ignores deleted items', () => {
    expect(captureStreak([item({ createdAt: at(2) })], NOW).days).toBe(0)
    expect(captureStreak([item({ createdAt: at(0), deleted: true })], NOW).days).toBe(0)
    expect(captureStreak([], NOW)).toEqual({ days: 0, today: false })
  })
})
