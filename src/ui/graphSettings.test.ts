import { describe, expect, it } from 'vitest'
import { DEFAULT_FILTERS, DEFAULT_PREFS, GROUP_COLORS, RANGES, cleanPrefs, graphOptionsOf, newGroup, restoreDefaults } from './graphSettings'

describe('cleanPrefs', () => {
  it('falls back to the defaults for nothing or junk', () => {
    expect(cleanPrefs(undefined)).toEqual(DEFAULT_PREFS)
    expect(cleanPrefs('nope')).toEqual(DEFAULT_PREFS)
    expect(cleanPrefs({ display: 5, forces: null, groups: 'x' })).toEqual(DEFAULT_PREFS)
  })

  it('keeps good values and clamps numbers into their range', () => {
    const p = cleanPrefs({ display: { style: 'glow', arrows: true, nodeSize: 99, textFade: -5 }, forces: { repel: 2, center: Number.NaN } })
    expect(p.display).toMatchObject({ style: 'glow', arrows: true, nodeSize: RANGES.nodeSize.max, textFade: RANGES.textFade.min })
    expect(p.forces).toMatchObject({ repel: 2, center: 1 })
  })

  it('defaults to the neon style and keeps a style picked since it arrived', () => {
    expect(DEFAULT_PREFS.display.style).toBe('neon')
    expect(cleanPrefs({ v: 2, display: { style: 'stars' } }).display.style).toBe('stars')
    expect(cleanPrefs({ v: 2, display: { style: 'neon' } }).display.style).toBe('neon')
  })

  it('moves prefs saved before the neon style from the old stars default to neon', () => {
    expect(cleanPrefs({ display: { style: 'stars' } }).display.style).toBe('neon')
    expect(cleanPrefs({ display: { style: 'glow' } }).display.style).toBe('glow')
  })

  it('has Obsidian-like filters: no folder hubs or tags, attachments, orphans and existing files only by default', () => {
    expect(DEFAULT_PREFS.filters).toEqual({ search: '', tags: false, attachments: true, existingOnly: true, orphans: true, folders: false })
    expect(cleanPrefs({}).filters).toEqual(DEFAULT_FILTERS)
  })

  it('keeps stored filters, dropping bad values and capping the search', () => {
    const p = cleanPrefs({ filters: { search: 'x'.repeat(500), tags: true, attachments: 'yes', existingOnly: false, orphans: false, folders: true } })
    expect(p.filters).toEqual({ search: 'x'.repeat(200), tags: true, attachments: true, existingOnly: false, orphans: false, folders: true })
  })

  it('drops groups with a bad colour or missing fields', () => {
    const p = cleanPrefs({ groups: [{ id: 'a', query: '#ai', color: '#FF0000' }, { id: 'b', query: 'x', color: 'red' }, { query: 'y', color: '#00ff00' }] })
    expect(p.groups).toEqual([{ id: 'a', query: '#ai', color: '#ff0000' }])
  })
})

describe('newGroup', () => {
  it('picks a colour no other group uses yet', () => {
    const first = newGroup([])
    expect(first.color).toBe(GROUP_COLORS[0])
    expect(newGroup([first]).color).toBe(GROUP_COLORS[1])
    expect(newGroup([first]).id).not.toBe(first.id)
  })
})

describe('restoreDefaults', () => {
  it('resets filters, display and forces but keeps the colour groups', () => {
    const groups = [{ id: 'a', query: '#ai', color: '#ff0000' }]
    const changed = cleanPrefs({ v: 2, display: { style: 'glow', nodeSize: 2 }, forces: { repel: 3 }, filters: { tags: true }, groups })
    expect(restoreDefaults(changed)).toEqual({ ...DEFAULT_PREFS, groups })
  })
})

describe('graphOptionsOf', () => {
  const all = new Set(['note', 'web', 'pdf', 'prompt', 'file'] as const)

  it('turns the filters into graph options, every kind of note shown by default', () => {
    expect(graphOptionsOf(DEFAULT_FILTERS, all)).toEqual({ showTags: false, showFolders: false, showGhosts: false, hideOrphans: false, filter: '', types: undefined })
  })

  it('maps existing files only, orphans and the search the way Obsidian does', () => {
    const o = graphOptionsOf({ ...DEFAULT_FILTERS, existingOnly: false, orphans: false, tags: true, folders: true, search: 'ai' }, all)
    expect(o).toMatchObject({ showGhosts: true, hideOrphans: true, showTags: true, showFolders: true, filter: 'ai' })
  })

  it('hides PDFs and files when attachments are off, on top of the kind chips', () => {
    expect([...graphOptionsOf({ ...DEFAULT_FILTERS, attachments: false }, all).types!].sort()).toEqual(['note', 'prompt', 'web'])
    expect([...graphOptionsOf({ ...DEFAULT_FILTERS, attachments: false }, new Set(['note', 'pdf'] as const)).types!]).toEqual(['note'])
  })
})
