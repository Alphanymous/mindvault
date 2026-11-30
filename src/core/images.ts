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
