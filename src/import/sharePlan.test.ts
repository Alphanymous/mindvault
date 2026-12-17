import { describe, expect, it } from 'vitest'
import { planShare } from './sharePlan'

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64')
const pdf = { name: 'Report Q3.pdf', mime: 'application/pdf', b64: 'JVBERi0=' }

describe('planShare', () => {
  it('saves plain text or a link as a note when no file is shared', () => {
    expect(planShare({ text: 'https://example.com' }).note).toEqual({ text: 'https://example.com', title: undefined })
    expect(planShare({ subject: 'Only a subject' }).note?.title).toBe('Only a subject')
    expect(planShare({}).note).toBeUndefined()
  })

  it('does not make a note from the subject when a file is shared', () => {
    expect(planShare({ subject: 'Report Q3.pdf', files: [pdf] })).toEqual({ files: [pdf] })
  })

  it('drops text that is only the file name, with or without extension', () => {
    expect(planShare({ text: 'Report Q3.pdf', files: [pdf] }).note).toBeUndefined()
    expect(planShare({ text: '  report q3 ', files: [pdf] }).note).toBeUndefined()
  })

  it('drops text that repeats the subject', () => {
    expect(planShare({ text: 'Weekly', subject: 'Weekly', files: [pdf] }).note).toBeUndefined()
  })

  it('drops a bare link sent along with the file', () => {
    expect(planShare({ text: 'https://drive.google.com/file/d/abc/view', files: [pdf] }).note).toBeUndefined()
  })

  it('drops text that is the content of a shared text file', () => {
    const body = '# Groceries\n\n- milk\n- eggs\n'
    const md = { name: 'groceries.md', mime: 'text/markdown', b64: b64(body) }
    expect(planShare({ text: body.trim(), files: [md] }).note).toBeUndefined()
    const txt = { name: 'notes', mime: 'text/plain', b64: b64('a  b\r\nc') }
    expect(planShare({ text: 'a b c', files: [txt] }).note).toBeUndefined()
  })

  it('keeps a real caption that adds something to the file', () => {
    const p = planShare({ text: 'Read section 4 before Monday', subject: 'Report Q3.pdf', files: [pdf] })
    expect(p.note).toEqual({ text: 'Read section 4 before Monday', title: 'Report Q3.pdf' })
    expect(p.files).toEqual([pdf])
  })
})
