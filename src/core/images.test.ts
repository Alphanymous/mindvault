import { describe, expect, it } from 'vitest'
import { blobRefs, fitWithin, imageIds, imageMarkdown, picturesBlock, shrinkTarget, withoutImageLinks } from './images'

describe('imageMarkdown', () => {
  it('writes a Markdown image pointing at the stored picture', () => {
    expect(imageMarkdown('a1b2c3d4e5f6a7b8', 'Holiday photo.jpg')).toBe('![Holiday photo](mv-image:a1b2c3d4e5f6a7b8)')
  })

  it('keeps brackets out of the description so the Markdown stays valid', () => {
    expect(imageMarkdown('a1b2c3d4e5f6a7b8', '[draft] plan].png')).toBe('![draft plan](mv-image:a1b2c3d4e5f6a7b8)')
  })

  it('falls back to "Picture" when there is no usable name', () => {
    expect(imageMarkdown('a1b2c3d4e5f6a7b8', '')).toBe('![Picture](mv-image:a1b2c3d4e5f6a7b8)')
    expect(imageMarkdown('a1b2c3d4e5f6a7b8', 'image.png')).toBe('![Picture](mv-image:a1b2c3d4e5f6a7b8)')
  })
})

describe('imageIds', () => {
  it('lists every picture in a note once, in order', () => {
    const md = 'Intro\n\n![one](mv-image:aaaaaaaa11)\ntext ![two](mv-image:bbbbbbbb22) and ![one again](mv-image:aaaaaaaa11)'
    expect(imageIds(md)).toEqual(['aaaaaaaa11', 'bbbbbbbb22'])
  })

  it('ignores pictures shown as code, web images and malformed ids', () => {
    const md = '`![x](mv-image:cccccccc33)`\n```\n![y](mv-image:dddddddd44)\n```\n![web](https://x.test/a.png) ![bad](mv-image:../../etc)'
    expect(imageIds(md)).toEqual([])
  })
})

describe('blobRefs', () => {
  it('names the attached file and every picture in the text', () => {
    expect(blobRefs({ blobId: 'pdf0000001', content: '![p](mv-image:eeeeeeee55)' })).toEqual(['pdf0000001', 'eeeeeeee55'])
  })

  it('names nothing for a deleted item', () => {
    expect(blobRefs({ blobId: 'pdf0000001', content: '![p](mv-image:eeeeeeee55)', deleted: true })).toEqual([])
  })
})

describe('withoutImageLinks', () => {
  it('keeps the description but drops the internal address, so searching "image" does not match every picture', () => {
    expect(withoutImageLinks('Before ![Whiteboard](mv-image:ffffffff66) after')).toBe('Before Whiteboard after')
  })
})

describe('picturesBlock', () => {
  it('keeps one picture as it is', () => {
    expect(picturesBlock(['![a](mv-image:aaaaaaaa11)'])).toBe('![a](mv-image:aaaaaaaa11)')
  })

  it('puts several pictures on consecutive lines, one paragraph, so read mode shows them as a carousel', () => {
    expect(picturesBlock(['![a](mv-image:aaaaaaaa11)', '![b](mv-image:bbbbbbbb22)'])).toBe('![a](mv-image:aaaaaaaa11)\n![b](mv-image:bbbbbbbb22)')
  })
})

describe('fitWithin', () => {
  it('scales the longest side down to the limit and keeps the shape', () => {
    expect(fitWithin(4000, 3000, 1600)).toEqual({ width: 1600, height: 1200 })
    expect(fitWithin(3000, 4000, 1600)).toEqual({ width: 1200, height: 1600 })
  })

  it('never enlarges a small picture', () => {
    expect(fitWithin(800, 600, 1600)).toEqual({ width: 800, height: 600 })
  })

  it('never returns a zero side for a very thin picture', () => {
    expect(fitWithin(10000, 2, 1600)).toEqual({ width: 1600, height: 1 })
  })
})

describe('shrinkTarget', () => {
  it('re-encodes photos as JPEG', () => {
    expect(shrinkTarget('image/jpeg')).toBe('image/jpeg')
  })

  it('re-encodes pictures that may be transparent as WebP, which keeps transparency', () => {
    expect(shrinkTarget('image/png')).toBe('image/webp')
    expect(shrinkTarget('image/webp')).toBe('image/webp')
  })

  it('leaves animations, drawings and unknown kinds alone', () => {
    expect(shrinkTarget('image/gif')).toBeNull()
    expect(shrinkTarget('image/svg+xml')).toBeNull()
    expect(shrinkTarget('image/heic')).toBeNull()
    expect(shrinkTarget('')).toBeNull()
  })
})
