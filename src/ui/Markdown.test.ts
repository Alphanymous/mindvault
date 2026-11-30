// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { renderMarkdown } from './Markdown'

describe('renderMarkdown', () => {
  it('keeps task list items as read-only checkboxes', () => {
    const html = renderMarkdown('- [x] done\n- [ ] todo', () => null)
    const doc = new DOMParser().parseFromString(html, 'text/html')
    const boxes = [...doc.querySelectorAll('input')]
    expect(boxes).toHaveLength(2)
    expect(boxes.every((b) => b.type === 'checkbox' && b.disabled)).toBe(true)
    expect(boxes[0].checked).toBe(true)
    expect(boxes[1].checked).toBe(false)
  })

  const parse = (md: string) => new DOMParser().parseFromString(renderMarkdown(md, () => null), 'text/html')

  it('keeps table column alignment', () => {
    const cells = [...parse('| a | b | c |\n|:-|:-:|--:|\n| 1 | 2 | 3 |').querySelectorAll('td')]
    expect(cells.map((c) => c.getAttribute('align'))).toEqual(['left', 'center', 'right'])
  })

  it('keeps the start number of an ordered list', () => {
    expect(parse('3. three\n4. four').querySelector('ol')?.getAttribute('start')).toBe('3')
  })

  it('keeps image size, language and direction attributes', () => {
    const doc = parse('<img src="https://x.test/a.png" width="120" height="80"> <p lang="ar" dir="rtl">سلام</p>')
    expect(doc.querySelector('img')?.getAttribute('width')).toBe('120')
    expect(doc.querySelector('img')?.getAttribute('height')).toBe('80')
    expect(doc.querySelector('p[lang]')?.getAttribute('dir')).toBe('rtl')
  })

  it('still strips unsafe URLs', () => {
    const doc = parse('[x](javascript:alert(1)) <img src="javascript:alert(1)"> <a href="data:text/html,hi">d</a>')
    for (const el of doc.querySelectorAll('a, img')) {
      expect(el.getAttribute('href') ?? el.getAttribute('src') ?? '').not.toMatch(/javascript:|data:/i)
    }
  })

  it('turns raw inputs into read-only checkboxes', () => {
    const input = parse('<input type="password">').querySelector('input')
    expect(input?.type).toBe('checkbox')
    expect(input?.disabled).toBe(true)
  })

  it('keeps pictures stored in the vault, marked so they can be loaded from storage', () => {
    const img = parse('![Whiteboard](mv-image:a1b2c3d4e5f6a7b8)').querySelector('img')
    // no src yet: the browser would try to load the private address and log an error
    expect(img?.hasAttribute('src')).toBe(false)
    expect(img?.getAttribute('data-mv-image')).toBe('a1b2c3d4e5f6a7b8')
    expect(img?.getAttribute('alt')).toBe('Whiteboard')
  })

  it('does not turn a picture address into a clickable link', () => {
    expect(parse('[open](mv-image:a1b2c3d4e5f6a7b8)').querySelector('a')?.hasAttribute('href')).toBe(false)
  })

  it('drops a picture address that is not a valid id', () => {
    expect(parse('![x](mv-image:../secret)').querySelector('img')?.hasAttribute('data-mv-image')).toBe(false)
  })

  it('still strips scripts and unknown schemes from image sources', () => {
    expect(parse('![x](javascript:alert(1))').querySelector('img')?.getAttribute('src') ?? null).toBeNull()
  })
})
