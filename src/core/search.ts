import type { Item } from './types'
import { excerpt, words } from './markdown'
import { withoutImageLinks } from './images'

export interface SearchHit {
  item: Item
  score: number
  /** Short snippet around the first content match. */
  snippet: string
}

interface Prepared {
  title: string
  body: string
  tags: string
  folder: string
  url: string
}

/**
 * The lowercased text search reads, kept per item. Items are never changed in place (an edit makes a new
 * object), so an entry can't go stale, and only edited notes are prepared again. Without this, every keystroke
 * lowercased the whole vault: about 80 ms for 5,000 notes on a desktop, several times that on a phone.
 */
const cache = new WeakMap<Item, Prepared>()
function prepared(item: Item): Prepared {
  let p = cache.get(item)
  if (!p) {
    p = {
      title: item.title.toLowerCase(),
      body: withoutImageLinks(item.content).toLowerCase(),
      tags: item.tags.join(' ').toLowerCase(),
      folder: item.folder.toLowerCase(),
      url: item.url?.toLowerCase() ?? '',
    }
    cache.set(item, p)
  }
  return p
}

/** Lightweight in-memory ranking: title > tags/folder > body, prefix and subsequence friendly. */
export function search(items: Item[], query: string, limit = 30): SearchHit[] {
  const q = query.trim().toLowerCase()
  if (!q) return []
  const terms = words(q)
  if (!terms.length) return []
  const hits: SearchHit[] = []
  // Compiled once per query, not once per item.
  const prefixRe = new Map(terms.map((t) => [t, new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRe(t)}`, 'u')]))

  for (const item of items) {
    if (item.deleted) continue
    const { title, body, tags, folder, url } = prepared(item)
    let score = 0
    let allMatched = true

    for (const t of terms) {
      let s = 0
      if (title === t) s += 60
      else if (title.startsWith(t)) s += 40
      else if (prefixRe.get(t)!.test(title)) s += 30
      else if (title.includes(t)) s += 20
      if (tags.includes(t)) s += 14
      if (folder.includes(t)) s += 8
      if (url.includes(t)) s += 6
      const bodyHits = countOccurrences(body, t, 6)
      if (bodyHits) s += 3 + Math.log2(bodyHits + 1) * 3
      if (!s) allMatched = false
      score += s
    }
    if (!allMatched && !fuzzy(title, q)) continue
    if (!allMatched) score = 5
    if (item.pinned) score += 2
    hits.push({ item, score, snippet: '' })
  }
  // Snippets only for the hits that are shown: building one for every match was most of the time on a large vault.
  const top = hits.sort((a, b) => b.score - a.score || b.item.updatedAt - a.item.updatedAt).slice(0, limit)
  for (const h of top) h.snippet = snippetFor(h.item, terms[0])
  return top
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function countOccurrences(hay: string, needle: string, cap: number): number {
  let n = 0
  let i = hay.indexOf(needle)
  while (i !== -1 && n < cap) {
    n++
    i = hay.indexOf(needle, i + needle.length)
  }
  return n
}

/** Subsequence match: "mvt" matches "my vault tips". */
export function fuzzy(hay: string, needle: string): boolean {
  if (needle.length < 3) return false
  let i = 0
  for (const ch of hay) {
    if (ch === needle[i]) i++
    if (i === needle.length) return true
  }
  return false
}

function snippetFor(item: Item, term: string): string {
  const text = withoutImageLinks(item.content)
  const lower = text.toLowerCase()
  const idx = lower.indexOf(term)
  if (idx < 0) return excerpt(text, 120)
  const start = Math.max(0, idx - 40)
  const slice = text.slice(start, idx + 100)
  return (start > 0 ? '…' : '') + excerpt(slice, 140)
}
