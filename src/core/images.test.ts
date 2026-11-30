import { describe, expect, it } from 'vitest'
import { blobRefs, imageIds, imageMarkdown, withoutImageLinks } from './images'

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
