import { z } from 'zod'
import { publicEdits } from '../model/commands'
import { identifier, label, tick } from '../model/project'

export const editRequest = z.strictObject({
  projectId: identifier,
  baseRevision: z.int().nonnegative(),
  requestId: identifier,
  actions: publicEdits,
})
const range = { track: identifier.optional(), fromTick: tick.optional(), toTick: tick.optional() }
const previewId = z.strictObject({ previewId: identifier })
const focus = z.strictObject({
  tracks: z.array(identifier).min(1).max(64).optional(),
  track: identifier.optional(),
  clip: identifier.optional(),
  bars: z.tuple([z.int().min(1).max(4096), z.int().min(1).max(4096)]).optional(),
  panel: z.enum(['notes', 'effects', 'assistant', 'terminal']).optional(),
})

export const definitions = {
  project_inspect: {
    description:
      'Read project ID, revision, tempo, playhead, editor selection (up to 256 selected note IDs), 1-based track numbers, channel IDs, routing and clips. Pass a clip ID to inspect notes with IDs. Times are ticks at 960 PPQ.',
    input: z.strictObject({ clip: identifier.optional(), offset: z.int().nonnegative().optional() }),
  },
  edit_preview: {
    description:
      'Preview a transaction, without saving. Use IDs, not names. Optional "as" binds a new track in this batch for "$alias" references. Bar 1 starts at tick zero. Note positions are relative to the clip. For velocity, send exactly one of value (1–127) or delta, optionally with note IDs. velocityRamp interpolates from and to velocities by note onset. For groove, target an existing clip with style funk, drive, laidBack, straight or humanize and optional amount 1–100. Use the pocket effect on audio. To combine tracks use mergeTracks with distinct track IDs. Mode clips keeps the first track mix. Mode audio prints all selected sources before buses, ignoring mute/solo, as a standalone edit. Use removeTrack to delete an existing track. Use a new lowercase UUID for requestId.',
    input: editRequest.extend({ title: label, view: focus.optional() }),
  },
  edit_commit: {
    description:
      'Apply a preview as one undo step. Requires permission for edits in this project. Otherwise ask the musician to use Apply in the editor.',
    input: previewId,
  },
  edit_cancel: { description: 'Discard a proposal without changing the saved project.', input: previewId },
  edit_undo: {
    description: 'Undo the last change on this exact project revision. Requires permission for edits.',
    input: z.strictObject({ projectId: identifier, baseRevision: z.int().nonnegative() }),
  },
  view_focus: {
    description:
      'Focus a channel, a group of tracks or a clip, zoom to a 1-based bar range, or choose a panel. This never launches a terminal session.',
    input: focus,
  },
  audio_analyze: {
    description:
      'Measure a mix or track stem, optionally over a half-open tick range. Returns sample peak and RMS in dBFS and full-scale sample count.',
    input: z.strictObject(range),
  },
  audio_preview: {
    description:
      'Request up to ten seconds of stereo WAV. Only when sharing is enabled in this project. Prefer audio_analyze for metrics.',
    input: z.strictObject(range),
  },
  stems_search: {
    description: 'Search the catalog previously opened by the musician. No network access.',
    input: z.strictObject({ query: z.string().max(80).optional() }),
  },
  stems_place: {
    description:
      'Preview an already downloaded catalog stem on a new track at a tick. Never downloads or executes external code.',
    input: z.strictObject({
      projectId: identifier,
      baseRevision: z.int().nonnegative(),
      requestId: identifier,
      assetId: identifier,
      tick,
    }),
  },
}
export type ToolName = keyof typeof definitions
export type ToolRequest = {
  [K in ToolName]: { tool: K; args: z.infer<(typeof definitions)[K]['input']> }
}[ToolName]
export type ToolResult = { text: string; audio?: string }
export function parseTool(name: string, args: unknown): ToolRequest {
  if (!Object.hasOwn(definitions, name)) throw new Error('Unknown DAW operation')
  const tool = name as ToolName
  return { tool, args: definitions[tool].input.parse(args) } as ToolRequest
}
