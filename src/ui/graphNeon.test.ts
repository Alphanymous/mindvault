import { describe, expect, it } from 'vitest'
import { regionRgb } from '../core/clusters'
import { neonRgb } from './graphFx'

const saturation = ([r, g, b]: number[]) => (Math.max(r, g, b) - Math.min(r, g, b)) / Math.max(r, g, b)

describe('neonRgb', () => {
  it('is more vivid than the region colour it comes from', () => {
    for (const hue of [0, 48, 120, 180, 210, 280, 320]) {
      const neon = neonRgb(hue, 'note-a')
      expect(saturation(neon)).toBeGreaterThan(saturation(regionRgb(hue)))
      expect(Math.max(...neon)).toBeGreaterThan(230)
    }
  })

  it('varies a little from note to note, the same way every time', () => {
    const colours = new Set(Array.from({ length: 40 }, (_, i) => neonRgb(200, `n${i}`).join(',')))
    expect(colours.size).toBeGreaterThan(10)
    expect(neonRgb(200, 'n1')).toEqual(neonRgb(200, 'n1'))
  })

  it('without a note id gives the region its plain neon colour', () => {
    expect(neonRgb(120)).toEqual(neonRgb(120))
    expect(saturation(neonRgb(120))).toBeGreaterThan(0.85)
  })
})
