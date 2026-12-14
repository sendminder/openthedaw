import { z } from 'zod'
import { builtinIds, defaults, validateParameters, type Builtin } from './devices'

export const RATE = 48000
export const PPQ = 960
export const BAR = 4 * PPQ
export const MAX_TICKS = BAR * 4096
export const MAX_FRAMES = RATE * 60 * 30
export const instruments = ['drums', 'bass', 'keys', 'lead', 'pad'] as const
export const tonics = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const
export const feelSchema = z.strictObject({
  tonic: z.enum(tonics),
  scale: z.enum(['major', 'minor']),
  swing: z.int().min(50).max(75),
})
export type Feel = z.infer<typeof feelSchema>
export const moods = ['warm', 'dreamy', 'dark', 'bright'] as const
export const channelNames = {
  drums: 'Drums',
  bass: 'Bass',
  keys: 'Keys',
  lead: 'Lead',
  pad: 'Atmosphere',
  audio: 'Audio',
  bus: 'Group',
  master: 'Master',
} as const
export type Instrument = (typeof instruments)[number]
export type Mood = (typeof moods)[number]
export const id = () => crypto.randomUUID() as string
export const identifier = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/)
export const label = z.string().trim().min(1).max(128)
export const hash = z.string().regex(/^[a-f0-9]{64}$/)
export const tick = z.int().min(0).max(MAX_TICKS)
export const tempo = z.number().min(40).max(240)
export const db = z.number().min(-60).max(6)
export const pan = z.number().min(-1).max(1)
const length = z.int().positive().max(MAX_FRAMES)
export const parameterId = z.string().regex(/^[a-zA-Z0-9-]{1,80}$/)
export const params = z.record(parameterId, z.number())

const clipBase = { id: identifier, label, tick }
const attribution = z.strictObject({
  hash,
  credit: z.string().max(512).optional(),
  license: z.string().max(256).optional(),
  catalogId: identifier.optional(),
})
export const assetInfo = attribution.extend({
  frames: length,
  original: hash.optional(),
  // A printed mix retains attribution for its constituent media.
  sources: z.array(attribution).max(32768).optional(),
  rendered: z.literal(true).optional(),
})
const audio = z.strictObject({
  ...clipBase,
  type: z.literal('audio'),
  asset: assetInfo,
  offsetFrames: z.int().nonnegative().max(MAX_FRAMES),
  lengthFrames: length,
})
export const toneAmount = z.int().min(1).max(100)
export const pitch = z.int().min(0).max(127)
export const velocity = z.int().min(1).max(127)
export const noteData = z.strictObject({ tick, lengthTicks: tick.min(1), pitch, velocity })
export const noteSchema = noteData.extend({ id: identifier })
export type Note = z.infer<typeof noteSchema>
export type NewNote = z.infer<typeof noteData>

const pattern = z.strictObject({
  ...clipBase,
  type: z.literal('pattern'),
  instrument: z.enum(instruments),
  mood: z.enum(moods),
  toneAmount: toneAmount.optional(),
  seed: z.int().min(0).max(1000000),
  lengthTicks: tick.min(1),
  feel: feelSchema.optional(),
  generator: z.literal(1),
  notes: z.array(noteSchema).max(16384),
})
const clip = z.discriminatedUnion('type', [audio, pattern])
export const pluginRef = z.strictObject({
  key: hash,
  name: label,
  vendor: z.string().max(256),
  version: z.string().max(128),
})
const effect = z.discriminatedUnion('type', [
  z.strictObject({ id: identifier, type: z.enum(builtinIds), enabled: z.boolean(), params }),
  z.strictObject({
    id: identifier,
    type: z.literal('vst3'),
    enabled: z.boolean(),
    params,
    plugin: pluginRef,
    state: hash.optional(),
  }),
])
const channel = z.strictObject({
  id: identifier,
  name: label,
  kind: z.enum([...instruments, 'audio', 'bus', 'master']),
  db,
  pan,
  mute: z.boolean(),
  solo: z.boolean(),
  out: identifier,
  fx: z.array(effect).max(12),
  clips: z.array(clip).max(512),
  frozen: z.strictObject({ source: hash, asset: assetInfo }).optional(),
})
export const projectSchema = z.strictObject({
  version: z.literal(2),
  id: identifier,
  name: label,
  bpm: tempo,
  tracks: z.array(channel).max(64),
  buses: z.array(channel).max(16),
  master: channel,
})

export type Clip = z.infer<typeof clip>
export type Pattern = z.infer<typeof pattern>
export type Asset = z.infer<typeof assetInfo>
export type Effect = z.infer<typeof effect>
export type PluginRef = z.infer<typeof pluginRef>
export type Channel = z.infer<typeof channel>
export type Project = z.infer<typeof projectSchema>
export type Kind = Channel['kind']
export function channels(p: Project) {
  return [...p.tracks, ...p.buses, p.master]
}
export function findChannel(p: Project, key: string) {
  const t = channels(p).find((t) => t.id === key)
  if (!t) throw new Error('Channel not found: ' + key)
  return t
}
export function makeChannel(name: string, kind: Kind): Channel {
  return { id: id(), name, kind, db: 0, pan: 0, mute: false, solo: false, out: 'master', fx: [], clips: [] }
}
export function makeEffect(type: Builtin): Effect {
  return { id: id(), type, enabled: true, params: defaults(type) }
}
export function fresh(name = 'Untitled'): Project {
  return {
    version: 2,
    id: id(),
    name,
    bpm: 96,
    tracks: [],
    buses: [],
    master: { ...makeChannel('Master', 'master'), id: 'master', fx: [makeEffect('limiter')] },
  }
}
export function frameAt(ticks: number, bpm: number) {
  return Math.round((ticks * RATE * 60) / (bpm * PPQ))
}
export function tickAt(frames: number, bpm: number) {
  return Math.round((frames * bpm * PPQ) / (60 * RATE))
}
export function clipFrames(c: Clip, bpm: number) {
  return c.type === 'audio' ? c.lengthFrames : frameAt(c.tick + c.lengthTicks, bpm) - frameAt(c.tick, bpm)
}
export function clipTicks(c: Clip, bpm: number) {
  return c.type === 'audio' ? Math.max(1, tickAt(c.lengthFrames, bpm)) : c.lengthTicks
}
export function duration(p: Project) {
  return Math.max(
    frameAt(BAR, p.bpm),
    ...p.tracks.flatMap((t) => t.clips.map((c) => frameAt(c.tick, p.bpm) + clipFrames(c, p.bpm))),
  )
}
export function validateProject(input: unknown): Project {
  const p = projectSchema.parse(input)
  const ids = new Set<string>()
  const unique = (key: string) => {
    if (ids.has(key)) throw new Error('Duplicate ID: ' + key)
    ids.add(key)
  }
  unique(p.id)
  if (
    p.master.id !== 'master' ||
    p.master.kind !== 'master' ||
    p.buses.some((b) => b.kind !== 'bus') ||
    p.tracks.some((t) => t.kind === 'bus' || t.kind === 'master')
  )
    throw new Error('Invalid channel kind')
  for (const t of channels(p)) {
    unique(t.id)
    const track = p.tracks.includes(t)
    if (!track && (t.clips.length || t.solo)) throw new Error('Only tracks can contain clips or be soloed')
    if (t.out !== 'master' && (!track || !p.buses.some((b) => b.id === t.out)))
      throw new Error('Invalid bus route')
    for (const f of t.fx) {
      unique(f.id)
      if (f.type === 'vst3') {
        if (Object.keys(f.params).length > 4096 || Object.values(f.params).some((v) => v < 0 || v > 1))
          throw new Error('Invalid VST3 parameter')
      } else validateParameters(f.type, f.params)
    }
    for (const c of t.clips) {
      unique(c.id)
      if (c.type === 'audio') {
        if (c.offsetFrames + c.lengthFrames > c.asset.frames)
          throw new Error('Clip extends beyond its source')
      } else {
        for (const n of c.notes) {
          unique(n.id)
          if (n.tick + n.lengthTicks > c.lengthTicks) throw new Error('Note extends beyond clip')
        }
      }
    }
  }
  if (duration(p) > MAX_FRAMES) throw new Error('Maximum timeline length is 30 minutes')
  return p
}
