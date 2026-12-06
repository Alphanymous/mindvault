/**
 * Daily notes: one note per day, titled with its date (2026-12-06) so `[[2026-12-06]]` links to it, filed in Daily,
 * with a fixed id per day so two devices that both start today's note write to the same one instead of making two.
 * Everything here is pure text and list work; the page in src/ui/DailyPage.tsx does the saving.
 */
import { imageIds } from './images'
import type { LinkIndex } from './links'
import type { Item, ItemType } from './types'

export const DAILY_FOLDER = 'Daily'
const ISO = /^\d{4}-\d{2}-\d{2}$/
const TASK = /^(\s*[-*+]\s+\[)( |x|X)(\]\s+)(.*)$/
const HEADING = /^#{1,6}\s/
const INTENTIONS = '## Intentions'
const LOG = '## Log'
const SNIPPET_RADIUS = 70
/** Dots under a day in the week strip: at most this many, one per kind captured that day. */
const MAX_DOTS = 3

const pad = (n: number) => String(n).padStart(2, '0')

/** The local calendar day of a moment, as YYYY-MM-DD. */
export function isoDay(ts: number): string {
  const d = new Date(ts)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export const isIsoDay = (s: string | undefined): s is string => !!s && ISO.test(s) && !Number.isNaN(dayStart(s))

/** Local midnight at the start of a YYYY-MM-DD day. */
export function dayStart(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, m - 1, d).getTime()
}

export function addDays(iso: string, n: number): string {
  const [y, m, d] = iso.split('-').map(Number)
  return isoDay(new Date(y, m - 1, d + n).getTime())
}

/** The seven days, Monday first, of the week holding `iso`. */
export function weekOf(iso: string): string[] {
  const monday = addDays(iso, -((new Date(dayStart(iso)).getDay() + 6) % 7))
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i))
}

export const dailyId = (iso: string) => `daily-${iso}`
export const isDailyNote = (i: Pick<Item, 'id'>) => i.id.startsWith('daily-')

/** Today's note if it exists: the one with the day's id, or a note someone titled with the date by hand. */
export function findDaily(items: Item[], iso: string): Item | undefined {
  const live = items.filter((i) => !i.deleted)
  return live.find((i) => i.id === dailyId(iso)) ?? live.find((i) => i.type === 'note' && i.title.trim() === iso)
}

export const dailyTemplate = (iso: string) => `# ${iso}\n\n${INTENTIONS}\n\n${LOG}\n`

export interface Task { line: number; text: string; done: boolean }

/** Checklist lines (`- [ ] …` / `- [x] …`) anywhere in the note, in order. */
export function parseTasks(content: string): Task[] {
  return content.split('\n').flatMap((l, line) => {
    const m = TASK.exec(l)
    return m && m[4].trim() ? [{ line, text: m[4].trim(), done: m[2] !== ' ' }] : []
  })
}

/** Tick or untick the checklist item on `line`; anything else is left alone. */
export function toggleTask(content: string, line: number): string {
  const lines = content.split('\n')
  const m = TASK.exec(lines[line] ?? '')
  if (!m) return content
  lines[line] = `${m[1]}${m[2] === ' ' ? 'x' : ' '}${m[3]}${m[4]}`
  return lines.join('\n')
}

/** Insert `entry` as the last line of the `heading` section, adding the section (after the title) when missing. */
function addToSection(content: string, heading: string, entry: string, atTop: boolean): string {
  const lines = content.replace(/\s+$/, '').split('\n')
  const at = lines.findIndex((l) => l.trim().toLowerCase() === heading.toLowerCase())
  if (at < 0) {
    // a new section: the entry goes straight under its heading, with a blank line before whatever follows
    const titleAt = lines.findIndex((l) => /^#\s/.test(l))
    const insertAt = atTop ? (titleAt >= 0 ? titleAt + 1 : 0) : lines.length
    const rest = lines.slice(insertAt).join('').trim() ? [''] : []
    lines.splice(insertAt, 0, '', heading, entry, ...rest)
    return lines.join('\n').replace(/^\n+/, '') + '\n'
  }
  let end = at + 1
  while (end < lines.length && !HEADING.test(lines[end])) end++
  let last = end - 1
  while (last > at && !lines[last].trim()) last--
  lines.splice(last + 1, 0, entry)
  // keep one blank line before the next section
  if (last + 2 < lines.length && lines[last + 2].trim()) lines.splice(last + 2, 0, '')
  return lines.join('\n') + '\n'
}

export function addIntention(content: string, text: string): string {
  const t = text.replace(/\s+/g, ' ').trim()
  return t ? addToSection(content, INTENTIONS, `- [ ] ${t}`, true) : content
}

/** A timestamped entry in the day's log; later lines of a multi-line entry are indented under it. */
export function appendLog(content: string, time: string, text: string): string {
  const lines = text.replace(/\s+$/, '').split('\n')
  if (!lines.join('').trim()) return content
  const entry = [`- **${time}** ${lines[0].trim()}`, ...lines.slice(1).map((l) => (l.trim() ? `  ${l}` : ''))].join('\n')
  return addToSection(content, LOG, entry, false)
}

/** Everything made on a day, oldest first, the daily notes themselves aside. */
export function itemsOnDay(items: Item[], iso: string): Item[] {
  const from = dayStart(iso), to = dayStart(addDays(iso, 1))
  return items.filter((i) => !i.deleted && !isDailyNote(i) && i.createdAt >= from && i.createdAt < to).sort((a, b) => a.createdAt - b.createdAt)
}

/** For the week strip: the kinds of thing captured on each day, up to MAX_DOTS, most common first. */
export function activityByDay(items: Item[], days: string[]): Map<string, ItemType[]> {
  const out = new Map<string, ItemType[]>()
  for (const day of days) {
    const counts = new Map<ItemType, number>()
    for (const i of itemsOnDay(items, day)) counts.set(i.type, (counts.get(i.type) ?? 0) + 1)
    out.set(day, [...counts].sort((a, b) => b[1] - a[1]).slice(0, MAX_DOTS).map(([t]) => t))
  }
  return out
}

/** Pictures from the day: attached images and pictures pasted into notes made that day, and the daily note's own. */
export function dayPictures(dayItems: Item[], daily?: Item): { id: string; item: Item }[] {
  const seen = new Set<string>()
  const out: { id: string; item: Item }[] = []
  const add = (id: string, item: Item) => { if (!seen.has(id)) { seen.add(id); out.push({ id, item }) } }
  for (const i of [...(daily ? [daily] : []), ...dayItems]) {
    if (i.blobId && i.mime?.startsWith('image/')) add(i.blobId, i)
    for (const id of imageIds(i.content)) add(id, i)
  }
  return out
}

export const wordCount = (s: string) => (s.replace(/[#>*_`[\]()-]/g, ' ').match(/\S+/g) ?? []).length

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** Where `needle` appears as whole words, outside [[links]] and code. */
function plainMentions(content: string, needle: string): RegExpExecArray[] {
  if (!needle.trim()) return []
  const re = new RegExp(`(?<![\\w[])${escapeRe(needle.trim())}(?![\\w\\]])`, 'gi')
  const masked = content.replace(/\[\[[^\]\n]*\]\]|`[^`\n]*`/g, (m) => ' '.repeat(m.length))
  return [...masked.matchAll(re)]
}

/** Text around the first match of `needle`, trimmed to whole words, for a reference list. */
export function snippetAround(content: string, needle: string): string {
  const flat = content.replace(/\s+/g, ' ')
  const at = flat.toLowerCase().indexOf(needle.toLowerCase())
  if (at < 0) return flat.slice(0, SNIPPET_RADIUS * 2).trim()
  const from = Math.max(0, at - SNIPPET_RADIUS), to = Math.min(flat.length, at + needle.length + SNIPPET_RADIUS)
  return `${from > 0 ? '…' : ''}${flat.slice(from, to).trim()}${to < flat.length ? '…' : ''}`
}

export interface Mention { item: Item; snippet: string }

/** Notes that link to `target` with a [[link]], with the text around the link. */
export function linkedReferences(items: Item[], target: Item, index: LinkIndex): Mention[] {
  const byId = new Map(items.map((i) => [i.id, i]))
  return (index.backlinks.get(target.id) ?? [])
    .map((id) => byId.get(id))
    .filter((i): i is Item => !!i && !i.deleted)
    .map((item) => ({ item, snippet: snippetAround(item.content, `[[${target.title}`) }))
}

/** Notes that name `target` in plain text but don't link to it yet. */
export function unlinkedMentions(items: Item[], target: Item, index: LinkIndex): Mention[] {
  const linking = new Set(index.backlinks.get(target.id) ?? [])
  return items
    .filter((i) => !i.deleted && i.id !== target.id && !linking.has(i.id) && plainMentions(i.content, target.title).length > 0)
    .map((item) => ({ item, snippet: snippetAround(item.content, target.title) }))
}

/** Turn the first plain mention of `title` into a [[link]], keeping the words as written. */
export function linkFirstMention(content: string, title: string): string {
  const m = plainMentions(content, title)[0]
  if (!m || m.index === undefined) return content
  const said = content.slice(m.index, m.index + m[0].length)
  const link = said === title.trim() ? `[[${said}]]` : `[[${title.trim()}|${said}]]`
  return content.slice(0, m.index) + link + content.slice(m.index + m[0].length)
}
