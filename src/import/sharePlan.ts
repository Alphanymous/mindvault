/** Decide what one Android share should save, so a single share never becomes two documents. */

export interface SharedFile {
  name: string
  mime: string
  b64?: string
  tooLarge?: boolean
}

export interface SharedPayload {
  /** Set by the widget / launcher shortcuts: capture | dictate | search | prompts */
  shortcut?: string
  text?: string
  subject?: string
  files?: SharedFile[]
}

export interface SharePlan {
  /** Text or link to save as its own item, when it adds something the files don't. */
  note?: { text?: string; title?: string }
  files: SharedFile[]
}

const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase()
const stem = (name: string) => name.replace(/\.[a-z0-9]{1,8}$/i, '')

function decodeText(b64: string): string | null {
  try {
    const bin = atob(b64)
    const bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes)
  } catch {
    return null
  }
}

/**
 * Apps that share a file usually also fill the text and subject fields with the file's name, a link to it,
 * or (for text files) the whole content. Saving those as well gives two copies of one document.
 * With files present, the text is kept only when it says something the files don't.
 */
export function planShare(p: SharedPayload): SharePlan {
  const files = p.files ?? []
  const text = p.text?.trim() ?? ''
  const subject = p.subject?.trim() ?? ''
  if (!files.length) return text || subject ? { note: { text: p.text, title: p.subject }, files } : { files }
  if (!text) return { files }

  const t = norm(text)
  const names = files.flatMap((f) => [norm(f.name), norm(stem(f.name))])
  const sameAsName = names.includes(t) || (subject !== '' && norm(subject) === t)
  const onlyLink = /^https?:\/\/\S+$/i.test(text)
  const sameAsContent = files.some((f) => {
    if (!f.b64 || !(f.mime.startsWith('text/') || /\.(md|markdown|txt)$/i.test(f.name))) return false
    const body = decodeText(f.b64)
    return body !== null && norm(body) === t
  })
  if (sameAsName || onlyLink || sameAsContent) return { files }
  return { note: { text: p.text, title: p.subject }, files }
}
