import { describe, expect, it } from 'vitest'
import {
  activityByDay, addDays, addIntention, appendLog, dailyTemplate, dayPictures, dayStart, findDaily, isIsoDay, isoDay, itemsOnDay,
  linkFirstMention, linkedReferences, parseTasks, toggleTask, unlinkedMentions, weekOf, wordCount,
} from './daily'
import { buildLinkIndex } from './links'
import type { Item } from './types'

const DAY = '2026-12-06'
let n = 0
const item = (p: Partial<Item>): Item => ({
  id: `item${++n}xx`, type: 'note', title: `Note ${n}`, content: '', folder: '', tags: [], status: 'organized',
  createdAt: dayStart(DAY) + 10 * 3600_000, updatedAt: 0, ...p,
})

describe('days', () => {
  it('works in local calendar days', () => {
    expect(isoDay(dayStart(DAY) + 23 * 3600_000)).toBe(DAY)
    expect(addDays(DAY, 1)).toBe('2026-12-07')
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(isIsoDay('2026-02-30x')).toBe(false)
    expect(isIsoDay(DAY)).toBe(true)
  })

  it('gives the week Monday to Sunday', () => {
    // 6 Dec 2026 is a Sunday
    expect(weekOf(DAY)).toEqual(['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06'])
    expect(weekOf('2026-11-30')[0]).toBe('2026-11-30')
  })
})

describe('the daily note', () => {
  it('is found by its id, or by a note titled with the date', () => {
    const byTitle = item({ title: DAY })
    expect(findDaily([byTitle], DAY)).toBe(byTitle)
    const byId = item({ id: `daily-${DAY}`, title: DAY })
    expect(findDaily([byTitle, byId], DAY)).toBe(byId)
    expect(findDaily([{ ...byId, deleted: true }], DAY)).toBeUndefined()
  })

  it('adds intentions under their heading and ticks them', () => {
    let c = addIntention(dailyTemplate(DAY), 'Read the paper')
    c = addIntention(c, 'Call Ana')
    expect(parseTasks(c).map((t) => t.text)).toEqual(['Read the paper', 'Call Ana'])
    expect(c.indexOf('Call Ana')).toBeLessThan(c.indexOf('## Log'))
    const t = parseTasks(c)[0]
    c = toggleTask(c, t.line)
    expect(parseTasks(c)[0].done).toBe(true)
    expect(toggleTask(c, 0)).toBe(c)
  })

  it('adds the Intentions section after the title when a note lacks it', () => {
    const c = addIntention('# Mine\n\nSome text', 'Plan')
    expect(c.split('\n').slice(0, 4)).toEqual(['# Mine', '', '## Intentions', '- [ ] Plan'])
  })

  it('logs entries with their time, indenting later lines', () => {
    let c = appendLog(dailyTemplate(DAY), '09:15', 'First thought')
    c = appendLog(c, '10:02', 'Two lines\nsecond line')
    expect(c.trimEnd().split('\n').slice(-3)).toEqual(['- **09:15** First thought', '- **10:02** Two lines', '  second line'])
    expect(appendLog(c, '11:00', '   ')).toBe(c)
  })

  it('counts words without Markdown marks', () => {
    expect(wordCount('# Title\n- [ ] do **this** now')).toBe(4)
  })
})

describe('what happened on a day', () => {
  it('lists the day’s items oldest first, without daily notes', () => {
    const late = item({ createdAt: dayStart(DAY) + 20 * 3600_000 })
    const early = item({ createdAt: dayStart(DAY) + 3600_000, type: 'web' })
    const daily = item({ id: `daily-${DAY}` })
    const other = item({ createdAt: dayStart(addDays(DAY, 1)) })
    expect(itemsOnDay([late, early, daily, other], DAY)).toEqual([early, late])
    expect(activityByDay([late, early, other], [DAY]).get(DAY)).toHaveLength(2)
  })

  it('collects the day’s pictures once each', () => {
    const pic = item({ blobId: 'abcdef12', mime: 'image/png', type: 'file' })
    const note = item({ content: '![x](mv-image:abcdef12) ![y](mv-image:zzzzzz99)' })
    expect(dayPictures([pic, note]).map((p) => p.id)).toEqual(['abcdef12', 'zzzzzz99'])
  })
})

describe('references', () => {
  it('separates notes that link to a note from those that only name it', () => {
    const target = item({ title: 'Graph Retrieval' })
    const linker = item({ content: 'See [[Graph Retrieval]] for more.' })
    const namer = item({ content: 'We tried graph retrieval last week.' })
    const partial = item({ content: 'graph retrievals are different' })
    const all = [target, linker, namer, partial]
    const index = buildLinkIndex(all)
    expect(linkedReferences(all, target, index).map((m) => m.item)).toEqual([linker])
    expect(unlinkedMentions(all, target, index).map((m) => m.item)).toEqual([namer])
    expect(unlinkedMentions(all, target, index)[0].snippet).toContain('graph retrieval')
  })

  it('links the first plain mention, keeping the words as written', () => {
    expect(linkFirstMention('We tried graph retrieval.', 'Graph Retrieval')).toBe('We tried [[Graph Retrieval|graph retrieval]].')
    expect(linkFirstMention('[[Graph Retrieval]] and Graph Retrieval', 'Graph Retrieval')).toBe('[[Graph Retrieval]] and [[Graph Retrieval]]')
    expect(linkFirstMention('nothing here', 'Graph Retrieval')).toBe('nothing here')
  })
})
