import { z } from 'zod'
import { grooveStyles } from './groove'
import { builtinIds } from './devices'
import {
  MAX_TICKS,
  assetInfo,
  feelSchema,
  db,
  identifier,
  instruments,
  label,
  moods,
  noteData,
  pan,
  params,
  pluginRef,
  tempo,
  toneAmount,
  tick,
  velocity,
} from './project'

const style = z.enum(grooveStyles)
const merge = { tracks: z.array(identifier).min(2).max(64), name: label.optional() }
const alias = z.string().regex(/^[a-zA-Z][a-zA-Z0-9]{0,29}$/)
const ref = z.union([identifier, z.string().regex(/^\$[a-zA-Z][a-zA-Z0-9]{0,29}$/)])
const bar = z.number().min(1).max(4096)
const place = { bar: bar.optional(), tick: tick.optional() }
const transpose = z.int().min(-127).max(127)
const builtin = z.enum(builtinIds)
const positiveTick = tick.min(1)
const noteIds = z.array(identifier).min(1).max(16384)
const deltaTicks = z.int().min(-MAX_TICKS).max(MAX_TICKS)

export const sharedCommands = [
  z.strictObject({ op: z.literal('tempo'), bpm: tempo }),
  z.strictObject({ op: z.literal('rename'), name: label }),
  z.strictObject({ op: z.literal('bus'), name: label, as: alias.optional() }),
  z.strictObject({
    op: z.literal('track'),
    name: label,
    kind: z.enum([...instruments, 'audio']).optional(),
    as: alias.optional(),
  }),
  z.strictObject({
    op: z.literal('generate'),
    kind: z.enum(instruments),
    track: ref.optional(),
    name: label.optional(),
    ...place,
    bars: z.int().min(1).max(32).optional(),
    seed: z.int().min(0).max(1000000).optional(),
    mood: z.enum(moods).optional(),
    feel: feelSchema.optional(),
    empty: z.boolean().optional(),
    groove: style.optional(),
    as: alias.optional(),
  }),
  z.strictObject({
    op: z.literal('mix'),
    track: ref,
    db: db.optional(),
    pan: pan.optional(),
    out: ref.optional(),
    solo: z.boolean().optional(),
    mute: z.boolean().optional(),
    name: label.optional(),
  }),
  z.strictObject({
    op: z.literal('effect'),
    track: ref,
    type: builtin,
    params: params.optional(),
    enabled: z.boolean().optional(),
    add: z.boolean().optional(),
  }),
  z.strictObject({
    op: z.literal('setEffect'),
    track: ref,
    effect: identifier,
    params: params.optional(),
    enabled: z.boolean().optional(),
  }),
  z.strictObject({ op: z.literal('removeEffect'), track: ref, effect: identifier }),
  z.strictObject({ op: z.literal('removeTrack'), track: ref }),
  z.strictObject({ op: z.literal('duplicateTrack'), track: ref, name: label.optional() }),
  z.strictObject({ op: z.literal('mergeTracks'), ...merge, mode: z.enum(['clips', 'audio']).optional() }),
  z.strictObject({
    op: z.literal('groove'),
    clip: identifier,
    notes: noteIds.optional(),
    style,
    amount: z.int().min(1).max(100).optional(),
  }),
  z.strictObject({
    op: z.literal('tone'),
    clip: identifier,
    mood: z.enum(moods),
    amount: toneAmount.optional(),
  }),
  z.strictObject({ op: z.literal('move'), clip: identifier, track: ref.optional(), ...place }),
  z.strictObject({ op: z.literal('duplicate'), clip: identifier, track: ref.optional(), ...place }),
  z.strictObject({ op: z.literal('remove'), clip: identifier }),
  z.strictObject({ op: z.literal('split'), clip: identifier, tick: positiveTick }),
  z.strictObject({ op: z.literal('addNotes'), clip: identifier, notes: z.array(noteData).min(1).max(1024) }),
  z.strictObject({
    op: z.literal('editNote'),
    clip: identifier,
    note: identifier,
    changes: noteData.partial(),
  }),
  z.strictObject({ op: z.literal('deleteNotes'), clip: identifier, notes: noteIds }),
  z.strictObject({
    op: z.literal('velocity'),
    clip: identifier,
    notes: noteIds.optional(),
    value: velocity.optional(),
    delta: z.int().min(-126).max(126).optional(),
  }),
  z.strictObject({
    op: z.literal('velocityRamp'),
    clip: identifier,
    notes: noteIds.optional(),
    from: velocity,
    to: velocity,
  }),
  z.strictObject({
    op: z.literal('shiftNotes'),
    clip: identifier,
    notes: noteIds.optional(),
    ticks: deltaTicks.optional(),
    length: deltaTicks.optional(),
    semitones: transpose.optional(),
  }),
  z.strictObject({
    op: z.literal('transpose'),
    clip: identifier,
    notes: noteIds.optional(),
    semitones: transpose,
  }),
  z.strictObject({
    op: z.literal('quantize'),
    clip: identifier,
    notes: noteIds.optional(),
    grid: positiveTick,
  }),
] as const

export const publicEdits = z.array(z.discriminatedUnion('op', sharedCommands)).min(1).max(64)
// Only trusted Main adapters can introduce external assets or new native plug-ins.
export const edits = z
  .array(
    z.discriminatedUnion('op', [
      ...sharedCommands,
      z.strictObject({ op: z.literal('renderedMerge'), ...merge, asset: assetInfo, tick }),
      z.strictObject({
        op: z.literal('importAudio'),
        name: label,
        tick,
        asset: assetInfo,
        track: ref.optional(),
      }),
      z.strictObject({
        op: z.literal('importMidi'),
        name: label,
        tick,
        kind: z.enum(instruments),
        notes: z.array(noteData).min(1).max(16384),
      }),
      z.strictObject({ op: z.literal('insertVst'), track: ref, plugin: pluginRef, params }),
    ]),
  )
  .min(1)
  .max(64)

export type Edit = z.infer<typeof edits>[number]
export type PublicEdit = z.infer<typeof publicEdits>[number]
