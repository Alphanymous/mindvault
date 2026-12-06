/**
 * Optional sound for the graph: a short, soft tone when you point at or pick a note. Busier notes sound lower and
 * fuller, each region has its own pitch, so you can hear where you are. Off until switched on; the choice is kept.
 */
import { hash01 } from '../core/hash'

const KEY = 'mv.graph.sound'
/** A pentatonic scale, so any two tones sound fine together. Semitones above the base note. */
const SCALE = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21]
const BASE_HZ = 220
/** Hovering across many notes quickly plays at most one tone per this many ms. */
const MIN_GAP_MS = 90

let ctx: AudioContext | null = null
let last = 0

export function soundOn(): boolean {
  try {
    return localStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
}

export function setSoundOn(on: boolean) {
  try {
    localStorage.setItem(KEY, on ? '1' : '0')
  } catch {
    /* private mode: on for this visit only */
  }
  if (on) void audio()?.resume()
}

function audio(): AudioContext | null {
  if (ctx) return ctx
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctor) return null
  ctx = new Ctor()
  return ctx
}

/** The tone for a note: region picks the step of the scale, links make it lower and longer. */
export function toneFor(region: string, degree: number): { hz: number; seconds: number } {
  const step = SCALE[Math.floor(hash01('tone' + region, 7) * SCALE.length)]
  const octaveDown = degree >= 8 ? 0.5 : 1
  return { hz: BASE_HZ * Math.pow(2, step / 12) * octaveDown * 2, seconds: Math.min(0.9, 0.22 + Math.sqrt(degree) * 0.06) }
}

/** Play a note's tone, if sound is on. `strong` (a pick rather than a hover) is a little louder. */
export function playNode(region: string, degree: number, strong = false) {
  if (!soundOn()) return
  const now = performance.now()
  if (!strong && now - last < MIN_GAP_MS) return
  last = now
  const a = audio()
  if (!a) return
  if (a.state === 'suspended') void a.resume()
  const { hz, seconds } = toneFor(region, degree)
  const t = a.currentTime
  const gain = a.createGain()
  gain.gain.setValueAtTime(0, t)
  gain.gain.linearRampToValueAtTime(strong ? 0.09 : 0.045, t + 0.015)
  gain.gain.exponentialRampToValueAtTime(0.0001, t + seconds)
  gain.connect(a.destination)
  // A sine with a quiet octave above it: soft, like a glass being tapped.
  for (const [mult, level] of [[1, 1], [2, 0.25]] as const) {
    const osc = a.createOscillator()
    const g = a.createGain()
    osc.type = 'sine'
    osc.frequency.value = hz * mult
    g.gain.value = level
    osc.connect(g).connect(gain)
    osc.start(t)
    osc.stop(t + seconds + 0.05)
  }
}
