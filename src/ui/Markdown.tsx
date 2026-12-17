import { useMemo, type MouseEvent } from 'react'
import { Marked } from 'marked'
import DOMPurify from 'dompurify'
import { parseFrontmatter, sameTitle } from '../core/markdown'
import { useAppState } from '../data/store'
import { openOrCreateNote } from './commands'
import { IMAGE_SCHEME, isImageId } from '../core/images'
import { enhanceProse, handleCodeCopy } from './proseEnhance'
import { buildCarousels } from './carousel'
import { loadPictures } from './pictures'
import { go } from './router'

const marked = new Marked({ gfm: true, breaks: true })
/** Attributes that never hold a URL: task-list checkboxes, table alignment, list numbering, image size, text direction. */
const PLAIN_ATTRS = ['type', 'align', 'start', 'width', 'height', 'lang', 'dir', 'colspan', 'rowspan']

DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  // Only GFM task lists should produce inputs; make any input a read-only checkbox so notes can't render text or password fields.
  if (node.tagName === 'INPUT') {
    node.setAttribute('type', 'checkbox')
    node.setAttribute('disabled', '')
  }
  // A picture stored in the vault: keep its id for loadPictures and drop the src, which the browser can't load.
  if (node.tagName === 'IMG') {
    const src = node.getAttribute('src') ?? ''
    if (src.toLowerCase().startsWith(IMAGE_SCHEME)) {
      node.removeAttribute('src')
      const id = src.slice(IMAGE_SCHEME.length)
      if (isImageId(id)) node.setAttribute('data-mv-image', id)
    }
  }
  if (node.tagName === 'A') {
    const href = node.getAttribute('href') ?? ''
    if (href.toLowerCase().startsWith(IMAGE_SCHEME)) node.removeAttribute('href')
    if (/^https?:/i.test(href)) {
      node.setAttribute('target', '_blank')
      node.setAttribute('rel', 'noopener noreferrer')
    }
  }
})

/** Turn [[Target|alias]] into links with a private scheme, outside of code. */
function wikilinksToLinks(src: string, resolve: (t: string) => string | null): string {
  const codeSpans: string[] = []
  const hidden = src.replace(/```[\s\S]*?```|`[^`\n]*`/g, (m) => {
    codeSpans.push(m)
    return `\u0000${codeSpans.length - 1}\u0000`
  })
  const linked = hidden.replace(/\[\[([^\]\n]+?)\]\]/g, (_, inner: string) => {
    const [targetPart, ...aliasParts] = inner.split('|')
    const target = targetPart.split('#')[0].trim()
    if (!target) return inner
    const label = (aliasParts.join('|').trim() || targetPart.trim()).replace(/[[\]]/g, '')
    const found = resolve(target)
    return `[${label}](wikilink:${encodeURIComponent(found ?? target)}${found ? '' : '?missing'})`
  })
  return linked.replace(/\u0000(\d+)\u0000/g, (_, i: string) => codeSpans[Number(i)])
}

export function renderMarkdown(src: string, resolve: (t: string) => string | null): string {
  const body = parseFrontmatter(src).body
  const html = marked.parse(wikilinksToLinks(body, resolve), { async: false }) as string
  return DOMPurify.sanitize(html, {
    ADD_ATTR: ['target'],
    // The strict regex below is checked against every attribute DOMPurify doesn't know is URL-free, so name the plain ones.
    ADD_URI_SAFE_ATTR: PLAIN_ATTRS,
    ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto|wikilink|tel|mv-image):|#)/i,
  })
}

/**
 * `title`: the note's title, already shown in its header. A first heading repeating it is hidden, not removed, so the
 * rendered text (which saved highlights index into by character offset) stays the same.
 */
export function Markdown({ source, title }: { source: string; title?: string }) {
  const { links } = useAppState()
  const html = useMemo(() => renderMarkdown(source, links.resolve), [source, links])

  const onClick = async (e: MouseEvent<HTMLDivElement>) => {
    // synchronous check: the wikilink branch below must still be able to preventDefault
    if ((e.target as HTMLElement).closest('.code-copy')) {
      void handleCodeCopy(e.target as HTMLElement)
      return
    }
    const a = (e.target as HTMLElement).closest('a')
    const href = a?.getAttribute('href')
    if (!a || !href?.startsWith('wikilink:')) return
    e.preventDefault()
    const [raw, flag] = href.slice('wikilink:'.length).split('?')
    const value = decodeURIComponent(raw)
    if (flag === 'missing') {
      await openOrCreateNote(value)
    } else {
      go({ name: 'item', id: value })
    }
  }

  return (
    <div
      className="prose"
      onClick={onClick}
      dangerouslySetInnerHTML={{ __html: html }}
      // wikilinks to missing notes get a dashed style
      ref={(el) => {
        el?.querySelectorAll('a[href^="wikilink:"]').forEach((a) => {
          a.classList.add('wikilink')
          if ((a.getAttribute('href') ?? '').includes('?missing')) a.classList.add('missing')
        })
        const first = el?.firstElementChild
        if (first && /^H[1-6]$/.test(first.tagName)) (first as HTMLElement).hidden = !!title && sameTitle(first.textContent ?? '', title)
        // Task checkboxes are read-only: name each after its item so a screen reader says what is ticked.
        el?.querySelectorAll<HTMLInputElement>('li > input[type="checkbox"]').forEach((box) => {
          const own = [...box.parentElement!.childNodes].filter((n) => !(n instanceof HTMLElement && /^(UL|OL)$/.test(n.tagName)))
          box.setAttribute('aria-label', own.map((n) => n.textContent ?? '').join('').trim() || 'Task')
        })
        enhanceProse(el)
        buildCarousels(el)
        loadPictures(el)
      }}
    />
  )
}

