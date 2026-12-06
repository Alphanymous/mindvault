import { describe, expect, it } from 'vitest'
import { autoFormat, hasMarkdown } from './autoFormat'

describe('autoFormat', () => {
  it('leaves text that already uses Markdown alone, apart from whitespace', () => {
    const md = '# Plan\r\n\r\n\r\n\r\n- one\r\n- two  '
    expect(autoFormat(md)).toBe('# Plan\n\n- one\n- two')
    expect(hasMarkdown('see [[Other note]]')).toBe(true)
  })

  it('keeps a single line or a short paragraph as written', () => {
    expect(autoFormat('Buy milk tomorrow')).toBe('Buy milk tomorrow')
    expect(autoFormat('Call Ana.\nShe has the keys.')).toBe('Call Ana.\nShe has the keys.')
  })

  it('turns a standalone first line into the title and later short lines into headings', () => {
    const text = 'Trip to Lisbon\n\nWe land on Friday morning and take the train.\n\nPACKING\n\nThe weather will be mild, bring a jacket.'
    expect(autoFormat(text)).toBe(
      '# Trip to Lisbon\n\nWe land on Friday morning and take the train.\n\n## Packing\n\nThe weather will be mild, bring a jacket.',
    )
  })

  it('makes a title from a first line followed directly by body text', () => {
    expect(autoFormat('Meeting notes\nWe agreed on the budget.\nNext call is Monday.')).toBe(
      '# Meeting notes\n\nWe agreed on the budget.\nNext call is Monday.',
    )
  })

  it('converts bullet characters and numbered items into Markdown lists', () => {
    const text = 'Groceries\n\nShopping:\n• eggs\n• bread\n\n1) wash\n2) dry'
    expect(autoFormat(text)).toBe('# Groceries\n\n## Shopping\n\n- eggs\n- bread\n\n1. wash\n2. dry')
  })

  it('joins lines that were wrapped mid-sentence, including hyphenated words', () => {
    const text = 'Report\n\nThe results show a clear\nimprovement in the infor-\nmation retrieval task.'
    expect(autoFormat(text)).toBe('# Report\n\nThe results show a clear improvement in the information retrieval task.')
  })

  it('does not turn a greeting or a sentence into a heading', () => {
    const text = 'Hi John,\nthanks for the files.\n\nSee you soon.'
    expect(autoFormat(text)).toBe('Hi John,\nthanks for the files.\n\nSee you soon.')
  })
})
