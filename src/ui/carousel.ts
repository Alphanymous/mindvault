import { MAX_CAROUSEL } from '../core/images'

/**
 * Pictures added together sit on consecutive lines of one paragraph (core/images `picturesBlock`). In read mode such a
 * paragraph becomes a carousel: one picture at a time, swiped (or arrowed) sideways, with a counter and dots.
 * Runs on rendered notes before loadPictures (ui/pictures), which then fills the same <img> elements.
 */
export function buildCarousels(root: HTMLElement | null): void {
  root?.querySelectorAll('p').forEach((p) => {
    const pictures = pictureRun(p)
    if (!pictures) return
    const groups: HTMLImageElement[][] = []
    for (let i = 0; i < pictures.length; i += MAX_CAROUSEL) groups.push(pictures.slice(i, i + MAX_CAROUSEL))
    p.replaceWith(...groups.map(makeCarousel))
  })
}

/** The vault pictures of a paragraph that holds nothing else, when there are at least two. */
function pictureRun(p: HTMLParagraphElement): HTMLImageElement[] | null {
  const pictures: HTMLImageElement[] = []
  for (const node of p.childNodes) {
    if (node.nodeType === node.TEXT_NODE && !node.textContent?.trim()) continue
    if (node.nodeName === 'BR') continue
    if (node.nodeName === 'IMG' && (node as HTMLImageElement).dataset.mvImage) {
      pictures.push(node as HTMLImageElement)
      continue
    }
    return null
  }
  return pictures.length > 1 ? pictures : null
}

/** Narrowest and widest frame, as width / height: the frame takes the first picture's shape within these. */
const TALLEST = 4 / 5
const WIDEST = 1.91

const CHEVRON = {
  prev: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  next: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
}

function makeCarousel(pictures: HTMLImageElement[]): HTMLElement {
  const doc = pictures[0].ownerDocument
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string) => {
    const e = doc.createElement(tag)
    e.className = className
    return e
  }
  const total = pictures.length
  const box = el('div', 'carousel')
  box.setAttribute('role', 'region')
  box.setAttribute('aria-roledescription', 'carousel')
  box.setAttribute('aria-label', `${total} pictures`)

  const track = el('div', 'carousel-track')
  track.tabIndex = 0
  pictures.forEach((img, i) => {
    const slide = el('div', 'carousel-slide')
    slide.setAttribute('role', 'group')
    slide.setAttribute('aria-roledescription', 'slide')
    slide.setAttribute('aria-label', `${i + 1} of ${total}`)
    slide.append(img)
    track.append(slide)
  })

  const navButton = (side: 'prev' | 'next', label: string) => {
    const b = el('button', `carousel-nav ${side}`)
    b.type = 'button'
    b.setAttribute('aria-label', label)
    b.innerHTML = CHEVRON[side]
    return b
  }
  const prev = navButton('prev', 'Previous picture')
  const next = navButton('next', 'Next picture')
  const count = el('span', 'carousel-count')
  count.setAttribute('aria-live', 'polite')
  const dots = el('div', 'carousel-dots')
  dots.setAttribute('aria-hidden', 'true')
  for (let i = 0; i < total; i++) dots.append(el('span', ''))
  box.append(track, prev, next, count, dots)

  let current = 0
  const show = (index: number) => {
    current = Math.min(total - 1, Math.max(0, index))
    count.textContent = `${current + 1}/${total}`
    ;[...dots.children].forEach((d, i) => d.classList.toggle('active', i === current))
    prev.disabled = current === 0
    next.disabled = current === total - 1
  }
  const goTo = (index: number) => {
    const still = doc.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    track.scrollTo({ left: index * track.clientWidth, behavior: still ? 'auto' : 'smooth' })
  }
  prev.addEventListener('click', () => goTo(current - 1))
  next.addEventListener('click', () => goTo(current + 1))

  let frame = 0
  track.addEventListener(
    'scroll',
    () => {
      if (frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        show(Math.round(track.scrollLeft / (track.clientWidth || 1)))
      })
    },
    { passive: true },
  )

  // The frame takes the first picture's shape (within Instagram-like limits) once it has loaded.
  pictures[0].addEventListener(
    'load',
    () => {
      const { naturalWidth: w, naturalHeight: h } = pictures[0]
      if (w && h) track.style.aspectRatio = String(Math.min(WIDEST, Math.max(TALLEST, w / h)))
    },
    { once: true },
  )

  show(0)
  return box
}
