import type { Edit } from './format'
import { stripCode, titleFromFileName } from './markdown'

/**
 * Pictures inside notes. A picture is stored with the note's other files (the blobs store) under its own id, and the
 * note's Markdown points at it as `![description](mv-image:<id>)`. The text stays plain Markdown; the address only
 * means something inside Mindvault, where the renderer swaps it for the stored picture.
 */
export const IMAGE_SCHEME = 'mv-image:'

const ID = '[A-Za-z0-9_-]{6,64}'
const ID_ONLY = new RegExp(`^${ID}$`)
const IMAGE_RE = new RegExp(`!\\[[^\\]\\n]*\\]\\(${IMAGE_SCHEME}(${ID})\\)`, 'g')
const PICTURE_LINE = new RegExp(`^!\\[[^\\]\\n]*\\]\\(${IMAGE_SCHEME}${ID}\\)$`)
const IMAGE_LINK_RE = new RegExp(`!\\[([^\\]\\n]*)\\]\\(${IMAGE_SCHEME}[^)\\s]*\\)`, 'g')
/** Names phones and clipboards give pictures; they say nothing, so the description becomes "Picture". */
const GENERIC_NAME = /^(image|img|picture|pasted image|clipboard|photo)(\s*\d+)?$/i

export const isImageId = (id: string): boolean => ID_ONLY.test(id)

export function imageMarkdown(id: string, fileName: string): string {
  const name = titleFromFileName(fileName).replace(/[[\]]/g, '').replace(/\s+/g, ' ').trim()
  return `![${name && !GENERIC_NAME.test(name) ? name : 'Picture'}](${IMAGE_SCHEME}${id})`
}

/** Ids of the pictures a note shows, once each, in order. Pictures inside code are text, not pictures. */
export function imageIds(markdown: string): string[] {
  return [...new Set([...stripCode(markdown).matchAll(IMAGE_RE)].map((m) => m[1]))]
}

/** Every stored file an item needs: its attached original and the pictures in its text. Sync moves all of them. */
export function blobRefs(item: { blobId?: string; content: string; deleted?: boolean }): string[] {
  if (item.deleted) return []
  return [...new Set([...(item.blobId ? [item.blobId] : []), ...imageIds(item.content)])]
}

/** Text for searching: a picture counts by its description, not by its internal address. */
export function withoutImageLinks(markdown: string): string {
  return markdown.replace(IMAGE_LINK_RE, '$1')
}

/** Most pictures one carousel shows; a bigger batch is cut to this many when added. */
export const MAX_CAROUSEL = 15

/**
 * Text for a batch of pictures added together. One stays a single picture; several go on consecutive lines (one
 * paragraph), which read mode shows as a swipeable carousel and other Markdown apps as pictures one under another.
 */
export function picturesBlock(pictures: string[]): string {
  return pictures.join('\n')
}

/** The size a picture is drawn at so its longest side is at most `max`, keeping its shape. Never enlarges. */
export function fitWithin(width: number, height: number, max: number): { width: number; height: number } {
  const scale = Math.min(1, max / Math.max(width, height))
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

/**
 * The kind a picture is re-encoded as to make it smaller: photos as JPEG, pictures that may be transparent as WebP
 * (which keeps transparency). Animations, drawings (SVG) and kinds a browser may not decode are kept as they are.
 */
export function shrinkTarget(mime: string): 'image/jpeg' | 'image/webp' | null {
  if (/^image\/(jpe?g|pjpeg)$/i.test(mime)) return 'image/jpeg'
  if (/^image\/(png|webp|avif|bmp)$/i.test(mime)) return 'image/webp'
  return null
}

/** A carousel (or a single picture) in the text: where new pictures join it, and how many it holds now. */
export interface CarouselSpot {
  at: number
  count: number
}

/**
 * The carousel the cursor is on or right after (blank lines between are fine), so the Carousel button adds to it:
 * pictures can then be picked one at a time. A single picture counts, and becomes a carousel with the next one.
 * Null when text is selected, or when words come before the cursor.
 */
export function carouselAt(value: string, from: number, to: number): CarouselSpot | null {
  if (from !== to) return null
  const at = value.slice(0, from).replace(/\s+$/, '').length
  if (!at) return null
  const gap = value.lastIndexOf('\n\n', at - 1)
  const end = value.indexOf('\n\n', at)
  const lines = value
    .slice(gap < 0 ? 0 : gap + 2, end < 0 ? value.length : end)
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
  return lines.length && lines.every((l) => PICTURE_LINE.test(l)) ? { at, count: lines.length } : null
}

/** Add pictures to the end of a carousel found by carouselAt; the cursor lands after the last one added. */
export function addToCarousel(value: string, spot: CarouselSpot, pictures: string[]): Edit {
  const text = '\n' + picturesBlock(pictures)
  const pos = spot.at + text.length
  return { value: value.slice(0, spot.at) + text + value.slice(spot.at), start: pos, end: pos }
}
