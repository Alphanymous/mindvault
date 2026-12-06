import { describe, expect, it } from 'vitest'
import { sniffBytes } from './sniff'

const bytes = (...v: number[]) => new Uint8Array(v)
const text = (s: string) => new TextEncoder().encode(s)

describe('sniffBytes', () => {
  it('recognises PDFs and pictures by their signature', () => {
    expect(sniffBytes(text('%PDF-1.7\n'))).toBe('pdf')
    expect(sniffBytes(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a))).toBe('png')
    expect(sniffBytes(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe('jpeg')
    expect(sniffBytes(text('RIFF\0\0\0\0WEBPVP8 '))).toBe('webp')
  })

  it('treats readable UTF-8 as text, even when a character is cut at the end', () => {
    expect(sniffBytes(text('Notas de la reunión'))).toBe('text')
    expect(sniffBytes(text('reunión').subarray(0, 6))).toBe('text')
  })

  it('calls anything with zero bytes or invalid UTF-8 binary', () => {
    expect(sniffBytes(bytes(0x50, 0x4b, 0x03, 0x04, 0x00))).toBe('binary')
    expect(sniffBytes(bytes(0xc3, 0x28, 0x41, 0x42, 0x43, 0x44))).toBe('binary')
    expect(sniffBytes(bytes())).toBe('binary')
  })
})
