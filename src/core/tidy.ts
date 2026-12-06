/**
 * "Tidy up vault": finds what makes a vault noisy and plans the clean-up. Pure, so it can be tested and shown to
 * the user as counts before anything changes.
 */
import { autoFormat, hasMarkdown } from './autoFormat'
import { classify, TOPICS } from './classify'
import { frontmatterTags, parseFrontmatter, parseInlineTags } from './markdown'
import type { Item } from './types'

/** Folders the classifier falls back to when it can't tell the topic. */
export const CATCH_ALL_FOLDERS = new Set(['Notes', 'Reading', 'Documents', 'Files', ''])
/** How sure the classifier must be before an item leaves a catch-all folder. */
const REFILE_CONFIDENCE = 0.5

export interface DuplicateGroup {
  keep: Item
  remove: Item[]
}

export interface TidyPlan {
  duplicates: DuplicateGroup[]
  /** Item id → tags with one-off automatic tags removed. */
  tags: Map<string, string[]>
  /** Tags that will disappear (used once, never written in the text). */
  removedTags: string[]
  /** Item id → formatted text. */
  formatted: Map<string, string>
  /** Item id → topic folder for items sitting in a catch-all folder. */
  refile: Map<string, string>
}

/** Topic words the classifier tags with on purpose (core/classify TOPICS); they are vocabulary, not noise. */
const TOPIC_TAGS = new Set(Object.values(TOPICS).flat().map((k) => k.replace(/\s+/g, '-')))

const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase()

function urlKey(url: string): string {
  try {
    const u = new URL(url)
    return `${u.hostname.replace(/^www\./, '')}${u.pathname.replace(/\/$/, '')}${u.search}`.toLowerCase()
  } catch {
    return url.toLowerCase()
  }
}

/**
 * Two items are the same when they have the same type, title and text (and, for clips, the same page). Items with
 * a stored file (PDFs, pictures, attachments) are never matched: their text is often just the file name, so two
 * different files called "scan.pdf" would look identical.
 */
function dupKey(i: Item): string {
  const page = i.type === 'web' && i.url ? urlKey(i.url) : ''
  return `${i.type}|${page}|${norm(i.title)}|${norm(i.content)}`
}

/** The copy to keep: pinned first, then the one with the most tags, then the oldest. */
function better(a: Item, b: Item): Item {
  if (!!a.pinned !== !!b.pinned) return a.pinned ? a : b
  if (a.tags.length !== b.tags.length) return a.tags.length > b.tags.length ? a : b
  return a.createdAt <= b.createdAt ? a : b
}

export function findDuplicates(items: Item[]): DuplicateGroup[] {
  const groups = new Map<string, Item[]>()
  for (const i of items) {
    if (i.deleted || i.blobId || i.type === 'file' || i.type === 'pdf' || (!i.content.trim() && i.type === 'note')) continue
    const k = dupKey(i)
    groups.set(k, [...(groups.get(k) ?? []), i])
  }
  return [...groups.values()]
    .filter((g) => g.length > 1)
    .map((g) => {
      const keep = g.reduce(better)
      return { keep, remove: g.filter((i) => i !== keep) }
    })
}

/** Tags written in the text itself (inline #tags or frontmatter) are the user's and always stay. */
function writtenTags(i: Item): Set<string> {
  const fm = parseFrontmatter(i.content)
  return new Set([...frontmatterTags(fm), ...parseInlineTags(fm.body)])
}

export function planTidy(items: Item[]): TidyPlan {
  const duplicates = findDuplicates(items)
  const removed = new Set(duplicates.flatMap((g) => g.remove.map((i) => i.id)))
  const live = items.filter((i) => !i.deleted && !removed.has(i.id))

  const uses = new Map<string, number>()
  for (const i of live) for (const t of i.tags) uses.set(t, (uses.get(t) ?? 0) + 1)
  const tags = new Map<string, string[]>()
  const removedTags = new Set<string>()
  for (const i of live) {
    const written = writtenTags(i)
    const keep = i.tags.filter((t) => written.has(t) || (uses.get(t) ?? 0) > 1 || t === 'prompt' || TOPIC_TAGS.has(t))
    if (keep.length === i.tags.length) continue
    for (const t of i.tags) if (!keep.includes(t)) removedTags.add(t)
    tags.set(i.id, keep)
  }

  const formatted = new Map<string, string>()
  for (const i of live) {
    if (i.type !== 'note' || hasMarkdown(i.content)) continue
    const next = autoFormat(i.content)
    if (next !== i.content.trim()) formatted.set(i.id, next)
  }

  const refile = new Map<string, string>()
  const others = live.filter((i) => !CATCH_ALL_FOLDERS.has(i.folder))
  for (const i of live) {
    if (!CATCH_ALL_FOLDERS.has(i.folder) || i.type === 'prompt') continue
    const s = classify({ title: i.title, content: i.content, url: i.url, fileName: i.fileName, mime: i.mime, forcedType: i.type }, { items: others })
    if (!CATCH_ALL_FOLDERS.has(s.folder) && s.confidence >= REFILE_CONFIDENCE) refile.set(i.id, s.folder)
  }

  return { duplicates, tags, removedTags: [...removedTags].sort(), formatted, refile }
}

export const duplicateCount = (p: TidyPlan) => p.duplicates.reduce((n, g) => n + g.remove.length, 0)
