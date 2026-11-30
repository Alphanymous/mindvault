import { useEffect, useMemo, useRef, useState } from 'react'
import { applyFormat, diffEdit, insertBlock, type Edit, type FormatKind } from '../../core/format'
import { addToCarousel, carouselAt, imageMarkdown, MAX_CAROUSEL, picturesBlock } from '../../core/images'
import { logError } from '../../data/errorLog'
import { saveImage, useAppState } from '../../data/store'
import { Icon } from '../Icon'
import { shrinkPicture } from '../shrinkPicture'
import { toast } from '../toast'
import { TYPE_META } from '../util'

const TOOLS: { kind: FormatKind; icon: string; label: string }[] = [
  { kind: 'wikilink', icon: 'wikilink', label: 'Link a note [[ ]]' },
  { kind: 'heading', icon: 'heading', label: 'Heading' },
  { kind: 'bold', icon: 'bold', label: 'Bold' },
  { kind: 'italic', icon: 'italic', label: 'Italic' },
  { kind: 'task', icon: 'task', label: 'Task' },
  { kind: 'tag', icon: 'hash', label: 'Tag' },
  { kind: 'code', icon: 'code', label: 'Code' },
]

/**
 * Apply an edit through the browser's editing commands so it lands in the textarea's undo history (Ctrl+Z works).
 * Falls back to a plain state update where execCommand is missing or does something unexpected.
 */
function commitEdit(el: HTMLTextAreaElement, edit: Edit, onChange: (v: string) => void, after: () => void) {
  const change = diffEdit(el.value, edit.value)
  if (change) {
    el.focus()
    el.setSelectionRange(change.from, change.to)
    let ok = false
    try {
      ok = document.execCommand(change.text ? 'insertText' : 'delete', false, change.text)
    } catch {
      ok = false
    }
    if (!ok || el.value !== edit.value) onChange(edit.value)
  }
  requestAnimationFrame(() => {
    el.focus()
    el.setSelectionRange(edit.start, edit.end)
    after()
  })
}

/** Markdown textarea with a formatting toolbar and [[wikilink]] autocomplete. */
/** Store one picture, made smaller first, and return its Markdown; on failure say why and return null. */
async function storePicture(file: File): Promise<string | null> {
  try {
    return imageMarkdown(await saveImage(await shrinkPicture(file)), file.name)
  } catch (e) {
    logError('picture', e, file.name)
    toast(e instanceof Error ? e.message : `Could not add ${file.name}.`, 'error')
    return null
  }
}

export function Editor({ value, onChange, selfId }: { value: string; onChange(v: string): void; selfId: string }) {
  const { items } = useAppState()
  const ref = useRef<HTMLTextAreaElement>(null)
  const [query, setQuery] = useState<{ q: string; start: number } | null>(null)
  const [sel, setSel] = useState(0)

  const options = useMemo(() => {
    if (!query) return []
    const q = query.q.toLowerCase()
    return items
      .filter((i) => !i.deleted && i.id !== selfId && i.title.toLowerCase().includes(q))
      .sort((a, b) => Number(b.title.toLowerCase().startsWith(q)) - Number(a.title.toLowerCase().startsWith(q)) || b.updatedAt - a.updatedAt)
      .slice(0, 6)
  }, [query, items, selfId])

  const detect = (el: HTMLTextAreaElement) => {
    const before = el.value.slice(0, el.selectionStart)
    const m = /\[\[([^\]\n|#]*)$/.exec(before)
    setQuery(m ? { q: m[1], start: el.selectionStart - m[1].length } : null)
    setSel(0)
  }

  const insert = (title: string) => {
    const el = ref.current
    if (!el || !query) return
    const end = el.selectionStart
    const after = el.value.slice(end).startsWith(']]') ? '' : ']]'
    const next = el.value.slice(0, query.start) + title + after + el.value.slice(end)
    const pos = query.start + title.length + 2
    commitEdit(el, { value: next, start: pos, end: pos }, onChange, () => setQuery(null))
  }

  // Typing # over selected words makes them a tag, like the toolbar button. Without this the browser's default
  // replaces the selection with a lone "#". Native listener: React's onBeforeInput doesn't expose inputType.
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const onBeforeInput = (e: InputEvent) => {
      if (e.inputType !== 'insertText' || e.data !== '#') return
      if (!el.value.slice(el.selectionStart, el.selectionEnd).trim()) return
      e.preventDefault()
      format('tag')
    }
    el.addEventListener('beforeinput', onBeforeInput)
    return () => el.removeEventListener('beforeinput', onBeforeInput)
  })

  // Pictures being stored right now; pastes and drops during a save go through too.
  const [adding, setAdding] = useState(0)
  const pictureInput = useRef<HTMLInputElement>(null)
  // Which toolbar button opened the picker: Carousel adds to the carousel at the cursor.
  const toCarousel = useRef(false)

  const pick = (carousel: boolean) => {
    toCarousel.current = carousel
    pictureInput.current?.click()
  }

  /**
   * Store pictures (pasted, dropped or picked), made smaller first, and put them in the note where the cursor is.
   * Several added together become one carousel (core/images `picturesBlock`), of at most MAX_CAROUSEL pictures.
   * With `carousel`, they join the carousel (or single picture) at the cursor, so phones can pick one at a time.
   */
  const addPictures = async (picked: File[], carousel = false) => {
    const el = ref.current
    if (!el || !picked.length) return
    const spot = carousel ? carouselAt(el.value, el.selectionStart, el.selectionEnd) : null
    const room = spot && spot.count < MAX_CAROUSEL ? MAX_CAROUSEL - spot.count : MAX_CAROUSEL
    const files = picked.slice(0, room)
    if (picked.length > room) toast(`A carousel holds up to ${MAX_CAROUSEL} pictures. ${room === 1 ? 'One was' : `${room} were`} added.`, 'warn')
    setAdding((n) => n + 1)
    const blocks: string[] = []
    try {
      for (const file of files) {
        const block = await storePicture(file)
        if (block) blocks.push(block)
      }
    } finally {
      setAdding((n) => n - 1)
    }
    if (!blocks.length) return
    // Read the cursor after saving: typing may have moved it while the pictures were stored.
    const now = carousel ? carouselAt(el.value, el.selectionStart, el.selectionEnd) : null
    const join = now && now.count + blocks.length <= MAX_CAROUSEL
    const edit = join ? addToCarousel(el.value, now, blocks) : insertBlock(el.value, el.selectionStart, el.selectionEnd, picturesBlock(blocks))
    commitEdit(el, edit, onChange, () => detect(el))
    if (carousel && !join && blocks.length === 1) toast('Carousel started. Tap Carousel again to add the next picture.')
  }

  const imageFiles = (list: FileList | null | undefined) => [...(list ?? [])].filter((f) => f.type.startsWith('image/'))

  const format = (kind: FormatKind) => {
    const el = ref.current
    if (!el) return
    commitEdit(el, applyFormat(el.value, el.selectionStart, el.selectionEnd, kind), onChange, () => detect(el))
  }

  return (
    <div className="editor">
      <div className="md-toolbar glass" role="toolbar" aria-label="Formatting">
        {/* Pictures first: on phones the toolbar scrolls sideways and the end is out of sight. */}
        <button type="button" className="md-tool labeled" onMouseDown={(e) => e.preventDefault()} onClick={() => pick(false)} disabled={adding > 0} title="Add pictures (or paste / drop them)">
          <Icon name={adding ? 'spin' : 'image'} size={17} />
          <span>{adding ? 'Adding…' : 'Picture'}</span>
        </button>
        <button type="button" className="md-tool labeled accent" onMouseDown={(e) => e.preventDefault()} onClick={() => pick(true)} disabled={adding > 0} title={`Upload pictures into a swipeable carousel, up to ${MAX_CAROUSEL}. Tap again to add more.`}>
          <Icon name="carousel" size={17} />
          <span>Carousel</span>
        </button>
        {TOOLS.map((t) => (
          <button key={t.kind} type="button" className={`md-tool ${t.kind === 'wikilink' ? 'lead' : ''}`} onMouseDown={(e) => e.preventDefault()} onClick={() => format(t.kind)} aria-label={t.label} title={t.label}>
            <Icon name={t.icon} size={17} />
          </button>
        ))}
        <input
          ref={pictureInput}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(e) => {
            const picked = [...(e.target.files ?? [])]
            e.target.value = ''
            void addPictures(picked, toCarousel.current)
          }}
        />
        <span className="spacer" />
        <span className="md-hint">Markdown</span>
      </div>
      <textarea
        ref={ref}
        value={value}
        autoFocus
        spellCheck
        placeholder="Write in Markdown. [[Link]] to other notes, #tag inline."
        aria-label="Note text"
        onChange={(e) => {
          onChange(e.target.value)
          detect(e.target)
        }}
        onClick={(e) => detect(e.currentTarget)}
        onPaste={(e) => {
          // Text wins: spreadsheets and some apps put a picture of the copied text on the clipboard too.
          if (e.clipboardData.getData('text/plain').trim()) return
          const pics = imageFiles(e.clipboardData.files)
          if (!pics.length) return
          e.preventDefault()
          void addPictures(pics)
        }}
        onDragOver={(e) => {
          if ([...e.dataTransfer.items].some((i) => i.kind === 'file')) e.preventDefault()
        }}
        onDrop={(e) => {
          const pics = imageFiles(e.dataTransfer.files)
          if (!pics.length) return
          e.preventDefault()
          ref.current?.focus()
          void addPictures(pics)
        }}
        onKeyDown={(e) => {
          const mod = e.ctrlKey || e.metaKey
          if (mod && e.key.toLowerCase() === 'b') { e.preventDefault(); format('bold'); return }
          if (mod && e.key.toLowerCase() === 'i') { e.preventDefault(); format('italic'); return }
          if (!options.length) return
          if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => (s + 1) % options.length) }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => (s - 1 + options.length) % options.length) }
          else if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); insert(options[sel].title) }
          else if (e.key === 'Escape') setQuery(null)
        }}
      />
      {options.length > 0 && (
        <ul className="ac" role="listbox">
          {options.map((o, i) => (
            <li key={o.id} role="option" aria-selected={i === sel} className={i === sel ? 'on' : ''} onMouseDown={(e) => { e.preventDefault(); insert(o.title) }}>
              <Icon name={TYPE_META[o.type].icon} size={14} /> {o.title}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
