import { writeFile, unlink } from 'node:fs/promises'
import { z } from 'zod'
import { compose } from '../../../../packages/model/composer'
import { builtinIds } from '../../../../packages/model/devices'
import {
  db,
  frameAt,
  fresh,
  id,
  identifier,
  instruments,
  label,
  makeChannel,
  moods,
  pan,
  params,
  PPQ,
  tempo,
  validateProject,
  type Asset,
  type Channel,
  type Clip,
} from '../../../../packages/model/project'
import type { AudioHost } from '../native/audio'

const beat = z.number().nonnegative().max(4096)
const oldClip = z.object({
  id: identifier,
  label,
  start: beat,
  length: beat.positive(),
  offset: beat,
  asset: identifier.optional(),
  kind: z.enum(instruments).optional(),
  mood: z.enum(moods).optional(),
  variant: z.int().min(0).max(1000000).optional(),
  bars: z.int().min(1).max(32).optional(),
})
const oldChannel = z.object({
  id: identifier,
  name: label,
  kind: z.enum([...instruments, 'audio', 'bus', 'master']),
  mute: z.boolean(),
  solo: z.boolean(),
  db,
  pan,
  out: identifier,
  clips: z.array(oldClip).max(512),
  fx: z.array(z.object({ type: z.enum(builtinIds), on: z.boolean(), params })).max(12),
})
const legacy = z.object({
  project: z.object({
    version: z.literal(1),
    bpm: tempo,
    name: label,
    tracks: z.array(oldChannel).max(64),
    buses: z.array(oldChannel).max(16),
    master: oldChannel,
  }),
  assets: z.record(identifier, z.string()),
})

/** Convert in a fresh working copy. v1 contained recipes, not recorded MIDI events. */
export async function migrate(input: unknown, host: AudioHost) {
  const { project: old, assets } = legacy.parse(input)
  const p = fresh(old.name)
  p.bpm = old.bpm
  const media = new Map<string, Asset>()
  for (const c of old.tracks.flatMap((t) => t.clips)) {
    if (!c.asset || media.has(c.asset)) continue
    const bytes = Buffer.from(assets[c.asset] || '', 'base64')
    if (bytes[0] === 0x1a && bytes[1] === 0x45)
      throw new Error('Convert legacy WebM takes to WAV before importing them.')
    const temp = host.files.temp('.wav')
    try {
      await writeFile(temp, bytes, { flag: 'wx' })
      media.set(c.asset, await host.ingest(temp))
    } finally {
      await unlink(temp).catch(() => {})
    }
  }
  const convertClip = (c: z.infer<typeof oldClip>): Clip => {
    const tick = Math.round(c.start * PPQ),
      lengthTicks = Math.max(1, Math.round(c.length * PPQ)),
      offset = Math.round(c.offset * PPQ)
    const asset = c.asset && media.get(c.asset)
    if (asset) {
      const offsetFrames = frameAt(offset, p.bpm)
      return {
        id: c.id,
        label: c.label,
        tick,
        type: 'audio',
        asset,
        offsetFrames,
        lengthFrames: Math.min(asset.frames - offsetFrames, frameAt(lengthTicks, p.bpm)),
      }
    }
    if (!c.kind || !c.bars) throw new Error('Missing legacy clip data')
    const origin = (((tick - offset) % (16 * PPQ)) + 16 * PPQ) % (16 * PPQ)
    const clip = compose(c.kind, origin, c.bars, c.mood || 'warm', c.variant ?? 0, c.label)
    clip.notes = clip.notes.flatMap((n) => {
      const a = Math.max(0, n.tick - offset),
        b = Math.min(lengthTicks, n.tick + n.lengthTicks - offset)
      return b > a ? [{ ...n, tick: a, lengthTicks: b - a }] : []
    })
    return { ...clip, id: c.id, tick, lengthTicks }
  }
  const convert = (t: z.infer<typeof oldChannel>): Channel => ({
    ...makeChannel(t.name, t.kind),
    ...t,
    clips: t.clips.map(convertClip),
    fx: t.fx.map((f) => ({ id: id(), type: f.type, enabled: f.on, params: f.params })),
  })
  p.tracks = old.tracks.map(convert)
  p.buses = old.buses.map(convert)
  p.master = convert(old.master)
  return validateProject(p)
}
