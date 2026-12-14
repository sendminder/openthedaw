import { devices } from './devices'
import { BAR, channels, type Effect, type Project } from './project'
import { pitchName } from './composer'

const effectName = (f: Effect) => (f.type === 'vst3' ? f.plugin.name : devices[f.type].name)
const number = (n: number) => Number(n.toFixed(3))
const bar = (tick: number) => 'bar ' + number(1 + tick / BAR)

/** Compare the validated projects so a proposal title cannot conceal additional edits. */
export function describe(before: Project, after: Project) {
  const result: string[] = []
  const change = (name: string, a: unknown, b: unknown) => {
    if (a !== b) result.push(`${name} · ${a} → ${b}`)
  }
  change('Project name', before.name, after.name)
  change('BPM', before.bpm, after.bpm)
  const prior = new Map(channels(before).map((t) => [t.id, t]))
  const next = new Map(channels(after).map((t) => [t.id, t]))
  for (const [id, t] of prior)
    if (!next.has(id)) result.push(`Remove ${t.kind === 'bus' ? 'bus' : 'track'} · ${t.name}`)
  for (const [id, t] of next) {
    const old = prior.get(id)
    const label = t.name
    if (!old) result.push(`New ${t.kind === 'bus' ? 'bus' : 'track'} · ${label}`)
    else change('Channel name', old.name, label)
    change(label + ' gain', number(old?.db ?? 0) + ' dB', number(t.db) + ' dB')
    change(label + ' pan', number((old?.pan ?? 0) * 100), number(t.pan * 100))
    change(label + ' solo', old?.solo ?? false, t.solo)
    change(label + ' mute', old?.mute ?? false, t.mute)
    change(label + ' output', prior.get(old?.out ?? 'master')?.name, next.get(t.out)?.name)
    for (const f of old?.fx ?? [])
      if (!t.fx.some((d) => d.id === f.id)) result.push('Remove ' + effectName(f) + ' · ' + label)
    for (const f of t.fx) {
      const prev = old?.fx.find((d) => d.id === f.id)
      const name = label + ' · ' + effectName(f)
      if (!prev) result.push('Add ' + name)
      change(name + ' enabled', prev?.enabled ?? true, f.enabled)
      for (const [key, value] of Object.entries(f.params)) {
        if (prev) change(name + ' ' + key, number(prev.params[key]), number(value))
        else if (f.type !== 'vst3') result.push(key + ' · ' + number(value))
      }
    }
    const originals = new Map(old?.clips.map((c) => [c.id, c]))
    for (const [key, c] of originals)
      if (!t.clips.some((d) => d.id === key)) result.push(`Remove ${label} · ${c.label} at ${bar(c.tick)}`)
    for (const c of t.clips) {
      const prev = originals.get(c.id)
      if (!prev) {
        result.push(
          `${label} · Add ${c.label} at ${bar(c.tick)}` +
            (c.type === 'pattern' ? ' · ' + c.notes.length + ' notes' : ''),
        )
        continue
      }
      change(c.label, bar(prev.tick), bar(c.tick))
      if (c.type === 'audio' && prev.type === 'audio')
        change(c.label + ' frames', prev.lengthFrames, c.lengthFrames)
      if (c.type !== 'pattern' || prev.type !== 'pattern') continue
      change(c.label + ' tone', prev.mood, c.mood)
      change(c.label + ' tone strength', (prev.toneAmount ?? 50) + '%', (c.toneAmount ?? 50) + '%')
      change(c.label + ' length in ticks', prev.lengthTicks, c.lengthTicks)
      const notes = new Map(prev.notes.map((n) => [n.id, n]))
      change(c.label + ' note count', notes.size, c.notes.length)
      let changed = 0
      for (const n of c.notes) {
        const source = notes.get(n.id)
        if (!source) continue
        if (
          source.pitch === n.pitch &&
          source.tick === n.tick &&
          source.lengthTicks === n.lengthTicks &&
          source.velocity === n.velocity
        )
          continue
        if (++changed > 8) continue
        const title = c.label + ' · ' + pitchName(source.pitch) + ' at tick ' + source.tick
        change(title, pitchName(source.pitch), pitchName(n.pitch))
        change(title + ' start', source.tick, n.tick)
        change(title + ' length', source.lengthTicks, n.lengthTicks)
        change(title + ' velocity', source.velocity, n.velocity)
      }
      if (changed > 8) result.push(`${changed - 8} more note edits in ${c.label}`)
    }
  }
  return result
}
