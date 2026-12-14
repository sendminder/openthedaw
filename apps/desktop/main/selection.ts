import { z } from 'zod'
import { channels, identifier } from '../../../packages/model/project'
import type { EditorSelection, SessionState } from '../../../packages/protocol'

export const selectionSchema = z.strictObject({
  projectId: identifier,
  revision: z.int().nonnegative(),
  preview: identifier.optional(),
  track: identifier,
  tracks: z.array(identifier).max(64),
  clip: identifier.optional(),
  notes: z.array(identifier).max(256),
  noteCount: z.int().min(0).max(16384),
})

export function validSelection(value: EditorSelection, state: SessionState) {
  const p = state.project
  if (value.projectId !== p.id || value.revision !== state.revision || value.preview !== state.preview?.id)
    return false
  const channel = channels(p).find((t) => t.id === value.track)
  const clip = channel?.clips.find((c) => c.id === value.clip)
  if (!channel || (value.clip && !clip) || value.tracks.some((id) => !p.tracks.some((t) => t.id === id)))
    return false
  if (new Set(value.tracks).size !== value.tracks.length || new Set(value.notes).size !== value.notes.length)
    return false
  if (value.notes.length !== Math.min(256, value.noteCount)) return false
  if (value.noteCount) {
    if (clip?.type !== 'pattern' || clip.notes.length < value.noteCount) return false
    const ids = new Set(clip.notes.map((n) => n.id))
    if (value.notes.some((id) => !ids.has(id))) return false
  }
  return true
}
