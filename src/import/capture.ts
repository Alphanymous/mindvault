import { autoFormat } from '../core/autoFormat'
import { KNOWN_EXT, SNIFF_EXT, sniffBytes } from '../core/sniff'
import { firstHeading, parseFrontmatter, titleFromFileName } from '../core/markdown'
import type { Item } from '../core/types'
import { createItem } from '../data/store'
import { recognizeImage } from './ocr'
import { extractPdf } from './pdf'
import { copyToMemory } from '../core/memoryBlob'
import type { ClipPayload } from '../sync/pairing'
import { parseShared, type SharedInput } from './shared'
import { logError } from '../data/errorLog'
import { clipFromHtml, fetchHtml, normalizeUrl } from './web'

/** What a capture is doing right now, shown on the Save button so a slow step is visible. */
export type CaptureStep = 'download' | 'read' | 'save'

export interface CaptureResult {
  item?: Item
  warning?: string
  error?: string
}

/** One entry point for pasted text: link -> web clip, anything else -> note/prompt. */
export async function captureText(raw: string, onStep?: (step: CaptureStep) => void): Promise<CaptureResult> {
  const text = raw.trim()
  if (!text) return { error: 'Nothing to save.' }
  const url = normalizeUrl(text)
  if (url) return captureUrl(url, undefined, onStep)
  onStep?.('save')
  const content = autoFormat(text)
  const fm = parseFrontmatter(content)
  const title = typeof fm.data.title === 'string' ? fm.data.title : firstHeading(content)
  return { item: await createItem({ title, content }) }
}

export async function captureUrl(url: string, titleHint?: string, onStep?: (step: CaptureStep) => void): Promise<CaptureResult> {
  try {
    const target = normalizeUrl(url)
    if (!target) throw new Error('That does not look like a web address.')
    onStep?.('download')
    const html = await fetchHtml(target)
    onStep?.('read')
    const clip = clipFromHtml(html, target)
    onStep?.('save')
    return { item: await createItem({ type: 'web', title: clip.title, content: clip.markdown, url: clip.url }) }
  } catch (e) {
    logError('capture', e, url)
    onStep?.('save')
    // Never lose the link: save it anyway and say why the text is missing.
    const normalized = normalizeUrl(url) ?? url
    const item = await createItem({
      type: 'web',
      title: titleHint || hostTitle(normalized),
      content: `Saved link only.\n\n<${normalized}>`,
      url: normalized,
    })
    return { item, warning: `${e instanceof Error ? e.message : 'Could not read the page'} Saved the link only.` }
  }
}

function hostTitle(url: string): string {
  try {
    const u = new URL(url)
    return u.hostname.replace(/^www\./, '') + (u.pathname.length > 1 ? u.pathname.replace(/\/$/, '') : '')
  } catch {
    return url
  }
}

/** A file with no usable name or type (shared from some apps, or saved without an extension) gets one from its bytes. */
async function withKnownType(file: File): Promise<File> {
  if (KNOWN_EXT.test(file.name) || (file.type && file.type !== 'application/octet-stream')) return file
  const kind = sniffBytes(new Uint8Array(await file.slice(0, 4096).arrayBuffer()))
  if (kind === 'binary') return file
  const { ext, mime } = SNIFF_EXT[kind]
  return new File([file], `${file.name || 'Untitled'}${ext}`, { type: mime, lastModified: file.lastModified })
}

export async function captureFile(picked: File): Promise<CaptureResult> {
  const file = await withKnownType(picked)
  const name = file.name
  const lower = name.toLowerCase()
  try {
    if (file.type === 'application/pdf' || lower.endsWith('.pdf')) {
      const buf = await file.arrayBuffer()
      let text = ''
      let title: string | undefined
      let warning: string | undefined
      try {
        const r = await extractPdf(buf)
        text = r.text
        title = r.title
        if (!text) warning = 'This PDF has no selectable text (scanned?). Saved the original only.'
      } catch {
        warning = 'Could not read the PDF text. Saved the original only.'
      }
      const item = await createItem({
        type: 'pdf',
        title: title ?? titleFromFileName(name),
        content: text || `PDF file: ${name}`,
        fileName: name,
        mime: 'application/pdf',
        size: file.size,
        blob: file,
      })
      return { item, warning }
    }
    if (/\.(md|markdown|txt)$/.test(lower) || file.type.startsWith('text/')) {
      const raw = await file.text()
      // Only plain text gets a Markdown shape. Markdown, CSV, HTML and code files are kept exactly as written.
      const plain = lower.endsWith('.txt') || (!/\.(md|markdown)$/.test(lower) && file.type === 'text/plain')
      const content = plain ? autoFormat(raw) : raw
      const fm = parseFrontmatter(content)
      const title = (typeof fm.data.title === 'string' && fm.data.title) || firstHeading(content) || titleFromFileName(name)
      return { item: await createItem({ title, content, fileName: name, mime: file.type || 'text/markdown', size: file.size }) }
    }
    return {
      item: await createItem({
        type: 'file',
        title: titleFromFileName(name),
        content: `File: ${name}`,
        fileName: name,
        mime: file.type || 'application/octet-stream',
        size: file.size,
        blob: file,
      }),
    }
  } catch (e) {
    return { error: `${name}: ${e instanceof Error ? e.message : 'import failed'}` }
  }
}

/** Something another app shared with us (Android share sheet, PWA share target). */
export async function captureShared(input: SharedInput): Promise<CaptureResult> {
  const parsed = parseShared(input)
  if (!parsed) return { error: 'Nothing to save.' }
  if (parsed.kind === 'url') return captureUrl(parsed.url, parsed.title)
  return { item: await createItem({ title: parsed.title, content: autoFormat(parsed.text) }) }
}

/** A page sent from the desktop browser bookmarklet: already rendered, so no download is needed. */
export async function captureClip(clip: ClipPayload): Promise<CaptureResult> {
  if (clip.selection.trim()) {
    const quote = clip.selection
      .trim()
      .split('\n')
      .map((l) => `> ${l}`)
      .join('\n')
    const title = clip.title || hostTitle(clip.url)
    const content = `# ${title}\n\n${quote}\n\n---\nSource: <${clip.url}>`
    return { item: await createItem({ type: 'web', title, content, url: clip.url }) }
  }
  try {
    const page = clipFromHtml(clip.html, clip.url)
    return { item: await createItem({ type: 'web', title: clip.title || page.title, content: page.markdown, url: clip.url }) }
  } catch {
    return captureUrlLinkOnly(clip)
  }
}

async function captureUrlLinkOnly(clip: ClipPayload): Promise<CaptureResult> {
  const item = await createItem({
    type: 'web',
    title: clip.title || hostTitle(clip.url),
    content: `Saved link only.\n\n<${clip.url}>`,
    url: clip.url,
  })
  return { item, warning: 'No readable text on that page. Saved the link only.' }
}

/** Saves an image as a file item. `fileName` names a Blob that has no name of its own. */
export async function captureScreenshot(image: File | Blob, title?: string, fileName?: string): Promise<CaptureResult> {
  try {
    const name = fileName || (image instanceof File && image.name) || 'screenshot.png'
    if (!/\.(png|jpe?g|webp)$/i.test(name)) return { error: 'Unsupported image format' }
    const item = await createItem({
      type: 'file',
      title: title || titleFromFileName(name),
      content: `Screenshot: ${name}`,
      fileName: name,
      mime: image.type || 'image/png',
      size: image.size,
      blob: image,
    })
    return { item }
  } catch (e) {
    return { error: `Screenshot capture failed: ${e instanceof Error ? e.message : String(e)}` }
  }
}

export async function captureImageWithOCR(image: File | Blob, title?: string): Promise<CaptureResult> {
  const name = (image instanceof File && image.name) || 'screenshot.png'
  // Read the picked image once, up front: OCR and storage both use this in-memory copy, so a file that changes
  // or disappears after it was picked can't fail the save with "Failed to write blobs" (core/memoryBlob).
  let file: Blob
  try {
    file = await copyToMemory(image, image.type || 'image/png')
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) }
  }
  let text = ''
  try {
    text = await recognizeImage(file)
  } catch (e) {
    // Keep the picture even when reading it fails.
    const saved = await captureScreenshot(file, title, name)
    return saved.item ? { item: saved.item, warning: `Could not read text from the image (${e instanceof Error ? e.message : String(e)}). Saved the image only.` } : saved
  }
  if (!text) {
    const saved = await captureScreenshot(file, title, name)
    return saved.item ? { item: saved.item, warning: 'No text found in the image. Saved the image only.' } : saved
  }
  try {
    const item = await createItem({
      type: 'note',
      title: title || titleFromFileName(name),
      content: `${text}

---
*Text read from an image (OCR)*`,
      fileName: name,
      mime: file.type || 'image/png',
      size: file.size,
      blob: file,
    })
    return { item }
  } catch (e) {
    return { error: `OCR failed: ${e instanceof Error ? e.message : String(e)}` }
  }
}
