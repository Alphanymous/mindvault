// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { buildCarousels } from './carousel'
import { renderMarkdown } from './Markdown'

const pic = (n: number) => `![p${n}](mv-image:picture${String(n).padStart(4, '0')})`

function render(md: string): HTMLElement {
  const root = document.createElement('div')
  root.innerHTML = renderMarkdown(md, () => null)
  buildCarousels(root)
  return root
}

describe('buildCarousels', () => {
  it('turns pictures on consecutive lines into one carousel, a slide each, in order', () => {
    const root = render(`${pic(1)}\n${pic(2)}\n${pic(3)}`)
    const carousels = root.querySelectorAll('.carousel')
    expect(carousels).toHaveLength(1)
    const slides = [...carousels[0].querySelectorAll('.carousel-slide img')]
    expect(slides.map((i) => i.getAttribute('data-mv-image'))).toEqual(['picture0001', 'picture0002', 'picture0003'])
    expect(carousels[0].querySelector('.carousel-count')?.textContent).toBe('1/3')
    expect(carousels[0].querySelectorAll('.carousel-dots span')).toHaveLength(3)
    expect(root.querySelector('p')).toBeNull()
  })

  it('leaves pictures in separate paragraphs as single pictures', () => {
    const root = render(`${pic(1)}\n\n${pic(2)}`)
    expect(root.querySelector('.carousel')).toBeNull()
    expect(root.querySelectorAll('p img')).toHaveLength(2)
  })

  it('leaves a paragraph that mixes pictures and words alone', () => {
    const root = render(`Look:\n${pic(1)}\n${pic(2)}`)
    expect(root.querySelector('.carousel')).toBeNull()
  })

  it('leaves pictures from the web alone', () => {
    const root = render('![a](https://x.test/a.png)\n![b](https://x.test/b.png)')
    expect(root.querySelector('.carousel')).toBeNull()
  })

  it('splits more than 15 pictures into carousels of at most 15', () => {
    const root = render(Array.from({ length: 17 }, (_, i) => pic(i + 1)).join('\n'))
    const sizes = [...root.querySelectorAll('.carousel')].map((c) => c.querySelectorAll('.carousel-slide').length)
    expect(sizes).toEqual([15, 2])
  })

  it('can run again on the same note without nesting carousels', () => {
    const root = render(`${pic(1)}\n${pic(2)}`)
    buildCarousels(root)
    expect(root.querySelectorAll('.carousel')).toHaveLength(1)
    expect(root.querySelectorAll('.carousel-slide')).toHaveLength(2)
  })

  it('starts on the first picture with only "next" available', () => {
    const root = render(`${pic(1)}\n${pic(2)}`)
    expect(root.querySelector<HTMLButtonElement>('.carousel-nav.prev')?.disabled).toBe(true)
    expect(root.querySelector<HTMLButtonElement>('.carousel-nav.next')?.disabled).toBe(false)
  })
})
