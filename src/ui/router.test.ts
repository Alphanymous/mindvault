import { describe, expect, it } from 'vitest'
import { href, parseHash } from './router'

describe('daily route', () => {
  it('round-trips with and without a date', () => {
    expect(parseHash(href({ name: 'daily', date: '2026-12-06' }))).toEqual({ name: 'daily', date: '2026-12-06' })
    expect(parseHash(href({ name: 'daily' }))).toEqual({ name: 'daily', date: undefined })
  })
})
