import { BAR, PPQ, id, type Note, type Pattern } from './project'

export const grooveStyles = ['funk', 'laidBack', 'drive', 'humanize', 'straight'] as const
export type GrooveStyle = (typeof grooveStyles)[number]
const step = PPQ / 4
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(n)))
const velocity = (n: number) => clamp(n, 1, 127)
const grid = (n: Note) => Math.round(n.tick / step)

// Mutate only the working copy owned by the edit. Keep the original note IDs,
// pitches, chord voicings and clip boundaries, including off-grid pickup notes.
export function shapeGroove(clip: Pattern, style: GrooveStyle, amount = 80, ids?: string[]) {
  if (!clip.notes.length) throw new Error('This pattern has no notes to shape.')
  const keys = ids ? new Set(ids) : undefined
  const notes = keys ? clip.notes.filter((n) => keys.has(n.id)) : clip.notes
  if (ids && notes.length !== ids.length) throw new Error('Note not found or repeated')
  const strength = amount / 100
  const kit = clip.instrument === 'drums'
  const extra: Note[] = []
  const occupied = new Set(clip.notes.map((n) => grid(n) * 128 + n.pitch))
  const add = (source: Note, tick: number, length: number, accent: number) => {
    const key = Math.round(tick / step) * 128 + source.pitch
    if (
      tick < 0 ||
      tick >= clip.lengthTicks ||
      occupied.has(key) ||
      clip.notes.length + extra.length >= 16384
    )
      return
    occupied.add(key)
    extra.push({
      ...source,
      id: id(),
      tick,
      lengthTicks: Math.min(length, clip.lengthTicks - tick),
      velocity: velocity(accent),
    })
  }
  for (const n of notes) {
    const slot = grid(n)
    const pos = slot % 16
    const odd = pos % 2 === 1
    const off = pos % 4 === 2
    const downbeat = pos === 0
    const anchor = kit && (n.pitch === 35 || n.pitch === 36 || n.pitch === 38 || n.pitch === 40)
    const hash = Math.imul(slot + 137 * clip.seed + 23, 0x9e3779b1) >>> 0
    let shift = 0,
      accent = 0,
      gate = n.lengthTicks
    switch (style) {
      case 'funk': {
        // Leave the one in place. Push the second half of the bar early on
        // pitched material and lay alternate sixteenths back against it.
        shift = !kit && pos === 8 ? -step * 0.92 : odd ? 45 : off ? 24 : anchor && !downbeat ? 11 : 0
        accent = downbeat ? 7 : odd ? -14 : off ? 15 : anchor ? 8 : -7
        if (kit) {
          gate = Math.min(gate, anchor ? 445 : 103)
          if ((n.pitch === 38 || n.pitch === 40) && (pos === 4 || pos === 12) && strength >= 0.4) {
            // A quiet snare drag just before the backbeat.
            add(n, slot * step - step + Math.round(40 * strength), 126, n.velocity * 0.37 * strength)
          }
        } else {
          const pad = clip.instrument === 'pad'
          const maxGate = pad ? 860 : clip.instrument === 'bass' ? 380 : 322
          gate = Math.min(gate, maxGate)
          // Retrigger held chords on the "a" of one and the "&" of three.
          // Repeated requests cannot pile more notes on the same grid cell.
          if (strength >= 0.5 && n.lengthTicks >= PPQ * 1.2) {
            const first = pad ? 5 : 3
            for (const offset of [first, 10]) {
              const start = n.tick + step * offset + Math.round((offset % 2 ? 45 : 24) * strength)
              if (start + maxGate / 2 > n.tick + n.lengthTicks || start >= n.tick + BAR) continue
              add(n, start, Math.round(maxGate * 0.8), n.velocity * (0.66 + 0.3 * strength))
            }
          }
        }
        break
      }
      case 'laidBack':
        shift = downbeat ? 0 : off ? 104 : odd ? 50 : 23
        accent = off ? -14 : downbeat ? 3 : -6
        break
      case 'drive':
        shift = downbeat ? 0 : off ? -28 : -12
        accent = off ? 17 : 10
        gate = Math.min(gate, kit ? 480 : PPQ)
        break
      case 'humanize':
        shift = (hash % 45) - 22
        accent = (((hash >>> 16) + n.pitch) % 19) - 9
        break
      case 'straight':
        shift = slot * step - n.tick
        accent = 90 - n.velocity
    }
    n.tick = clamp(n.tick + shift * strength, 0, clip.lengthTicks - 1)
    n.lengthTicks = clamp(n.lengthTicks + (gate - n.lengthTicks) * strength, 1, clip.lengthTicks - n.tick)
    n.velocity = velocity(n.velocity + accent * strength)
  }
  clip.notes.push(...extra)
  // Release a pitched voice before its next attack. A MIDI note-off from an
  // overlapping chord stab would otherwise cut off the following note.
  if (!kit) {
    const next = new Map<number, number>()
    const changed = new Set([...notes, ...extra])
    for (const n of [...clip.notes].sort((a, b) => b.tick - a.tick)) {
      const to = next.get(n.pitch)
      if (changed.has(n) && to !== undefined && to > n.tick)
        n.lengthTicks = Math.min(n.lengthTicks, to - n.tick)
      next.set(n.pitch, n.tick)
    }
  }
}
