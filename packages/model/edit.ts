import { copyTrack, mergeInto } from './tracks'
import { shapeGroove } from './groove'
import { compose } from './composer'
import { edits, type Edit } from './commands'
import {
  BAR,
  channelNames,
  clipFrames,
  clipTicks,
  findChannel,
  frameAt,
  id,
  makeChannel,
  makeEffect,
  validateProject,
  type Channel,
  type Clip,
  type Project,
} from './project'

function start(a: { bar?: number; tick?: number }, fallback: number) {
  if (a.bar !== undefined && a.tick !== undefined) throw new Error('Choose either bar or tick')
  return a.tick ?? (a.bar === undefined ? fallback : Math.round((a.bar - 1) * BAR))
}
export function locate(p: Project, key: string) {
  for (const track of p.tracks) {
    const clip = track.clips.find((c) => c.id === key)
    if (clip) return { track, clip }
  }
  throw new Error('Clip not found')
}

function split(clip: Clip, tick: number, bpm: number): Clip {
  const length = tick - clip.tick
  const frames = frameAt(tick, bpm) - frameAt(clip.tick, bpm)
  if (length <= 0 || frames >= clipFrames(clip, bpm)) throw new Error('Split inside the clip')
  if (clip.type === 'audio') {
    const right = {
      ...clip,
      id: id(),
      tick,
      offsetFrames: clip.offsetFrames + frames,
      lengthFrames: clip.lengthFrames - frames,
    }
    clip.lengthFrames = frames
    return right
  }
  const right = {
    ...clip,
    id: id(),
    tick,
    lengthTicks: clip.lengthTicks - length,
    notes: clip.notes
      .filter((n) => n.tick + n.lengthTicks > length)
      .map((n) => ({
        ...n,
        id: id(),
        tick: Math.max(0, n.tick - length),
        lengthTicks: Math.min(n.lengthTicks, n.tick + n.lengthTicks - length),
      })),
  }
  clip.lengthTicks = length
  clip.notes = clip.notes.filter((n) => n.tick < length)
  for (const n of clip.notes) n.lengthTicks = Math.min(n.lengthTicks, length - n.tick)
  return right
}

export type Changed = {
  project: Project
  track?: string
  clip?: string
  note?: string
  aliases: Record<string, string>
}
export function apply(project: Project, input: readonly Edit[]): Changed {
  const p = structuredClone(project)
  const touched: Changed = { project: p, aliases: Object.create(null) }
  const resolve = (ref: string) => {
    if (!ref.startsWith('$')) return ref
    const result = touched.aliases[ref.slice(1)]
    if (!result) throw new Error('Unknown batch reference ' + ref)
    return result
  }
  const existing = (ref: string) => findChannel(p, resolve(ref))
  const select = (t: Channel, clip?: Clip, alias?: string) => {
    if (alias) {
      if (Object.hasOwn(touched.aliases, alias)) throw new Error('Duplicate batch alias')
      touched.aliases[alias] = t.id
    }
    if (t.id !== touched.track || clip) {
      touched.clip = clip?.id
      touched.note = undefined
    }
    touched.track = t.id
  }
  const target = (ref: string | undefined, name: string, kind: Channel['kind']) => {
    if (ref) return existing(ref)
    const t = makeChannel(name, kind)
    p.tracks.push(t)
    return t
  }
  for (const a of edits.parse(input)) {
    switch (a.op) {
      case 'tempo':
        p.bpm = a.bpm
        break
      case 'rename':
        p.name = a.name
        break
      case 'bus': {
        const t = makeChannel(a.name, 'bus')
        p.buses.push(t)
        select(t, undefined, a.as)
        break
      }
      case 'track':
        select(target(undefined, a.name, a.kind || 'audio'), undefined, a.as)
        break
      case 'generate': {
        const t = target(a.track, a.name || channelNames[a.kind] + ' ' + (p.tracks.length + 1), a.kind)
        const c = compose(
          a.kind,
          start(a, 0),
          a.bars ?? 4,
          a.mood || 'warm',
          a.seed ?? 0,
          a.name,
          a.empty,
          a.feel,
        )
        if (a.groove) shapeGroove(c, a.groove)
        t.clips.push(c)
        select(t, c, a.as)
        break
      }
      case 'mix': {
        const t = existing(a.track)
        if (Object.keys(a).length < 3) throw new Error('Choose at least one mix setting')
        if (a.db !== undefined) t.db = a.db
        if (a.pan !== undefined) t.pan = a.pan
        if (a.name !== undefined) t.name = a.name
        if (a.solo !== undefined) t.solo = a.solo
        if (a.mute !== undefined) t.mute = a.mute
        if (a.out !== undefined) t.out = existing(a.out).id
        select(t)
        break
      }
      case 'effect': {
        const t = existing(a.track)
        const matches = t.fx.filter((f) => f.type === a.type)
        if (!a.add && matches.length > 1) throw new Error('Select the effect by ID')
        const f = a.add || !matches.length ? makeEffect(a.type) : matches[0]
        if (!t.fx.includes(f)) t.fx.push(f)
        f.enabled = a.enabled ?? true
        f.params = { ...f.params, ...a.params }
        select(t)
        break
      }
      case 'insertVst': {
        const t = existing(a.track)
        t.fx.push({ id: id(), type: 'vst3', enabled: true, plugin: a.plugin, params: a.params })
        select(t)
        break
      }
      case 'setEffect':
      case 'removeEffect': {
        const t = existing(a.track)
        const f = t.fx.find((f) => f.id === a.effect)
        if (!f) throw new Error('Effect not found')
        if (a.op === 'removeEffect') t.fx = t.fx.filter((x) => x !== f)
        else {
          if (a.params)
            for (const [key, value] of Object.entries(a.params)) {
              if (!Object.hasOwn(f.params, key)) throw new Error('Unknown parameter ' + key)
              f.params[key] = value
            }
          f.enabled = a.enabled ?? f.enabled
        }
        select(t)
        break
      }
      case 'duplicateTrack': {
        const copy = copyTrack(p, existing(a.track), a.name)
        select(copy, copy.clips[0])
        break
      }
      case 'mergeTracks':
      case 'renderedMerge': {
        if (a.op === 'mergeTracks' && a.mode === 'audio') throw new Error('Audio merge requires a renderer.')
        const t = mergeInto(p, a.tracks, a.name, a.op === 'renderedMerge' ? a : undefined)
        select(t, t.clips[0])
        break
      }
      case 'removeTrack': {
        const t = existing(a.track)
        if (t === p.master) throw new Error('Cannot remove master')
        const index = p.tracks.indexOf(t)
        p.tracks = p.tracks.filter((x) => x !== t)
        p.buses = p.buses.filter((x) => x !== t)
        for (const x of p.tracks) if (x.out === t.id) x.out = 'master'
        select(p.tracks[index] ?? p.tracks.at(-1) ?? p.master)
        break
      }
      case 'importAudio': {
        const t = target(a.track, a.name, 'audio')
        const c: Clip = {
          id: id(),
          type: 'audio',
          label: a.name,
          tick: a.tick,
          offsetFrames: 0,
          lengthFrames: a.asset.frames,
          asset: a.asset,
        }
        t.clips.push(c)
        select(t, c)
        break
      }
      case 'importMidi': {
        const t = target(undefined, a.name, a.kind)
        const c = compose(a.kind, a.tick, 1, 'warm', 0, a.name, true)
        c.notes = a.notes.map((n) => ({ ...n, id: id() }))
        c.lengthTicks = Math.ceil(Math.max(...c.notes.map((n) => n.tick + n.lengthTicks)) / BAR) * BAR
        t.clips.push(c)
        select(t, c)
        break
      }
      case 'move':
      case 'duplicate':
      case 'split':
      case 'remove': {
        const { track, clip } = locate(p, a.clip)
        if (a.op === 'split') {
          const right = split(clip, a.tick, p.bpm)
          track.clips.push(right)
          select(track, right)
          break
        }
        if (a.op !== 'duplicate') track.clips = track.clips.filter((c) => c !== clip)
        if (a.op === 'remove') {
          select(track)
          touched.clip = undefined
          break
        }
        const t = a.track ? existing(a.track) : track
        const next = structuredClone(clip)
        if (a.op === 'duplicate') {
          next.id = id()
          if (next.type === 'pattern') for (const n of next.notes) n.id = id()
        }
        next.tick = start(a, clip.tick + (a.op === 'duplicate' ? clipTicks(clip, p.bpm) : 0))
        t.clips.push(next)
        select(t, next)
        break
      }
      case 'groove':
      case 'tone':
      case 'addNotes':
      case 'editNote':
      case 'deleteNotes':
      case 'velocity':
      case 'velocityRamp':
      case 'shiftNotes':
      case 'transpose':
      case 'quantize': {
        const { track, clip } = locate(p, a.clip)
        if (clip.type !== 'pattern') throw new Error('Select a note clip')
        select(track, clip)
        if (a.op === 'groove') {
          shapeGroove(clip, a.style, a.amount, a.notes)
          break
        }
        if (a.op === 'tone') {
          clip.mood = a.mood
          if (a.amount === undefined || a.amount === 50) delete clip.toneAmount
          else clip.toneAmount = a.amount
          break
        }
        if (a.op === 'addNotes') {
          const added = a.notes.map((n) => ({ ...n, id: id() }))
          clip.notes.push(...added)
          touched.note = added[0].id
          break
        }
        const picked = a.op === 'editNote' ? [a.note] : a.notes
        const keys = picked ? new Set(picked) : undefined
        const notes = clip.notes.filter((n) => !keys || keys.has(n.id))
        if (!notes.length || (picked && notes.length !== picked.length))
          throw new Error('Note not found or repeated')
        if (a.op === 'deleteNotes') clip.notes = clip.notes.filter((n) => !keys!.has(n.id))
        else if (a.op === 'editNote') {
          Object.assign(notes[0], a.changes)
          touched.note = notes[0].id
        } else if (a.op === 'shiftNotes') {
          for (const n of notes) {
            n.pitch += a.semitones ?? 0
            n.tick += a.ticks ?? 0
            n.lengthTicks += a.length ?? 0
          }
        } else if (a.op === 'velocityRamp') {
          const ticks = notes.map((n) => n.tick)
          const first = Math.min(...ticks),
            last = Math.max(...ticks)
          if (first === last) throw new Error('Select notes at two or more different times.')
          for (const n of notes)
            n.velocity = Math.round(a.from + ((a.to - a.from) * (n.tick - first)) / (last - first))
        } else if (a.op === 'velocity') {
          if ((a.value === undefined) === (a.delta === undefined))
            throw new Error('Set one velocity value or relative delta')
          for (const n of notes) n.velocity = a.value ?? Math.max(1, Math.min(127, n.velocity + a.delta!))
        } else
          for (const n of notes) {
            if (a.op === 'quantize')
              n.tick = Math.min(clip.lengthTicks - n.lengthTicks, Math.round(n.tick / a.grid) * a.grid)
            else n.pitch += a.semitones
          }
        break
      }
    }
  }
  touched.project = validateProject(p)
  return touched
}
