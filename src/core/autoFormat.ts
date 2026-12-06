/**
 * Gives plain, unformatted text a Markdown shape when it is captured: a title, section headings, real lists and
 * paragraphs instead of hard-wrapped lines. Text that already uses Markdown is left alone (only line endings and
 * runs of blank lines are tidied), so nothing the user wrote on purpose is changed.
 */

const MARKDOWN_HINTS = [
  /^#{1,6} \S/m, // heading
  /^\s*[-*+] \S/m, // bullet list
  /^\s*\d+\. \S/m, // numbered list
  /^> /m, // quote
  /^```/m, // code block
  /\[[^\]\n]+\]\([^)\s]+\)/, // [link](url)
  /\[\[[^\]\n]+\]\]/, // [[wikilink]]
  /\*\*[^*\n]+\*\*/, // **bold**
  /^\|.+\|\s*$/m, // table row
  /^---\s*$/m, // rule or frontmatter
]

export function hasMarkdown(text: string): boolean {
  return MARKDOWN_HINTS.some((re) => re.test(text))
}

const BULLET = /^\s*[•●▪◦·‣⁃–—*-]\s+(.*)$/
const NUMBERED = /^\s*\(?(\d{1,3})[.)]\s+(.*)$/
const ENDS_SENTENCE = /[.!?;,"'”’)\]]$/
const MAX_HEADING_CHARS = 60
const MAX_HEADING_WORDS = 8

function tidy(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** Lines → paragraphs (blocks separated by blank lines). */
function blocks(text: string): string[][] {
  return text
    .split(/\n\s*\n/)
    .map((b) => b.split('\n').map((l) => l.replace(/\s+$/, '')))
    .filter((b) => b.some((l) => l.trim()))
}

function listLine(line: string): string | null {
  const b = BULLET.exec(line)
  if (b && b[1].trim()) return `- ${b[1].trim()}`
  const n = NUMBERED.exec(line)
  if (n && n[2].trim()) return `${Number(n[1])}. ${n[2].trim()}`
  return null
}

/** Join lines that were wrapped mid-sentence (PDFs, emails, terminals). Lines that look deliberate stay. */
function unwrap(lines: string[]): string[] {
  const out: string[] = []
  for (const raw of lines) {
    const line = raw.trim()
    const prev = out[out.length - 1]
    if (prev !== undefined && /^[a-zà-ÿ(]/.test(line) && !ENDS_SENTENCE.test(prev) && !prev.endsWith(':')) {
      out[out.length - 1] = prev.endsWith('-') && /^[a-zà-ÿ]/.test(line) ? prev.slice(0, -1) + line : `${prev} ${line}`
    } else {
      out.push(line)
    }
  }
  return out
}

function looksLikeHeading(line: string): boolean {
  const t = line.trim().replace(/:$/, '')
  if (!t || t.length > MAX_HEADING_CHARS || ENDS_SENTENCE.test(t)) return false
  if (/^https?:\/\//i.test(t)) return false
  return t.split(/\s+/).length <= MAX_HEADING_WORDS
}

/** "IMPORTANT DATES" → "Important dates"; mixed case stays as written. */
function headingText(line: string): string {
  const t = line.trim().replace(/:$/, '')
  if (t === t.toUpperCase() && /[A-Z]/.test(t)) return t.charAt(0) + t.slice(1).toLowerCase()
  return t
}

function formatBlock(lines: string[], isFirst: boolean, isOnly: boolean): string {
  // A paragraph whose every line is a list item, or that starts with a label line followed by list items.
  const asList = lines.map(listLine)
  if (asList.every(Boolean)) return asList.join('\n')
  if (lines.length > 1 && asList.slice(1).every(Boolean) && looksLikeHeading(lines[0])) {
    return `## ${headingText(lines[0])}\n\n${asList.slice(1).join('\n')}`
  }
  if (lines.length === 1 && !isOnly && looksLikeHeading(lines[0])) {
    return `${isFirst ? '#' : '##'} ${headingText(lines[0])}`
  }
  // First line of the text as a title when it stands apart from what follows ("Title\nBody text…").
  if (isFirst && lines.length > 1 && looksLikeHeading(lines[0]) && !lines[0].trim().endsWith(':')) {
    return `# ${headingText(lines[0])}\n\n${unwrap(lines.slice(1)).join('\n')}`
  }
  return unwrap(lines).join('\n')
}

/** Give unformatted text a Markdown structure. Already formatted text only gets its whitespace tidied. */
export function autoFormat(text: string): string {
  const clean = tidy(text.replace(/ /g, ' '))
  if (!clean || hasMarkdown(clean)) return clean
  const parts = blocks(clean)
  // A single line or a single short paragraph is fine as it is.
  if (parts.length === 1 && parts[0].length <= 2 && !parts[0].map(listLine).every(Boolean)) return clean
  return parts.map((b, i) => formatBlock(b, i === 0, parts.length === 1)).join('\n\n')
}
