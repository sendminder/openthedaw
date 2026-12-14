import type { PublicEdit } from '../../../../packages/model/commands'
import { BAR, channels, type Project } from '../../../../packages/model/project'
import { mergedName } from '../../../../packages/model/tracks'

const grooves = {
  funk: 'Funk',
  laidBack: 'Laid-back swing',
  drive: 'Drive',
  humanize: 'Humanize',
  straight: 'Straight timing',
}
export function editSummary(p: Project, edits: PublicEdit[], raw: string) {
  const first = edits[0]
  const title = (raw.startsWith('[') ? 'Custom edits' : raw).slice(0, 120)
  if (first.op === 'mergeTracks' && edits.length === 1) {
    const tracks = first.tracks.map((id) => p.tracks.find((t) => t.id === id)!).filter(Boolean)
    if (!tracks.length) return { title }
    const clips = tracks.flatMap((t) => t.clips)
    const tick = Math.min(...clips.map((c) => c.tick))
    const audio = first.mode === 'audio'
    const dest = tracks[0]
    const mixed = tracks.some((t) => t.out !== dest.out)
    return {
      title: ('Merge ' + tracks.length + ' tracks · ' + (first.name ?? mergedName(tracks))).slice(0, 120),
      detail: audio
        ? 'One stereo clip with track levels, pan and effects. Mute and solo are ignored. ' +
          (mixed ? 'Different routes go to Master.' : 'The shared output stays in place.')
        : clips.length +
          ' editable clips. All use ' +
          dest.name +
          '’s volume, pan, effects and output. Undo restores the original tracks.',
      tick: isFinite(tick) ? tick : 0,
    }
  }
  if (first.op === 'removeTrack' && edits.every((a) => a.op === 'removeTrack')) {
    const tracks = channels(p).filter((t) => edits.some((a) => a.track === t.id))
    const clips = tracks.flatMap((t) => t.clips)
    const tick = Math.min(...clips.map((c) => c.tick))
    return {
      title: ('Remove ' + tracks.map((t) => t.name).join(', ')).slice(0, 120),
      detail: tracks.some((t) => t.kind === 'bus')
        ? 'Tracks routed to this bus will go to Master.'
        : 'Remove ' +
          tracks.length +
          ' track' +
          (tracks.length !== 1 ? 's' : '') +
          ' and ' +
          clips.length +
          ' clip' +
          (clips.length !== 1 ? 's' : '') +
          '. Undo restores them together.',
      tick: isFinite(tick) ? tick : 0,
    }
  }
  if (first.op === 'groove' && edits.every((a) => a.op === 'groove')) {
    const ids = new Set(edits.map((a) => a.clip))
    const tracks = p.tracks.filter((t) => t.clips.some((c) => ids.has(c.id)))
    const clips = tracks.flatMap((t) => t.clips.filter((c) => ids.has(c.id)))
    const c = clips[0]
    if (!c) return { title }
    return {
      title: (grooves[first.style] + ' · ' + tracks.map((t) => t.name).join(', ')).slice(0, 120),
      detail:
        (first.notes
          ? first.notes.length + ' selected notes'
          : clips.length === 1
            ? c.label + ' at bar ' + (1 + Math.floor(c.tick / BAR))
            : clips.length + ' patterns') +
        (first.style === 'funk'
          ? ' · Syncopated accents, tighter notes and a little swing.'
          : ' · Timing and dynamics adjusted.') +
        ' Your pitches stay the same.',
      tick: Math.min(...clips.map((c) => c.tick)),
      clip: c.id,
    }
  }
  if (
    first.op === 'tone' &&
    edits.every((a) => a.op === 'tone') &&
    edits.every((a) => a.mood === first.mood)
  ) {
    const ids = new Set(edits.map((a) => a.clip))
    const tracks = p.tracks.filter((t) => t.clips.some((c) => ids.has(c.id)))
    const clips = tracks.flatMap((t) => t.clips.filter((c) => ids.has(c.id))).sort((a, b) => a.tick - b.tick)
    const c = clips[0]
    if (!c) return { title }
    const label = first.mood[0].toUpperCase() + first.mood.slice(1)
    return {
      title: (label + ' · ' + tracks.map((t) => t.name).join(', ')).slice(0, 120),
      detail:
        (clips.length === 1
          ? c.label + ' at bar ' + (1 + Math.floor(c.tick / BAR))
          : clips.length + ' patterns') +
        ' · Adjusts the tone of the instrument. Your notes and track effects stay the same.',
      tick: c.tick,
      clip: c.id,
    }
  }
  if (first.op === 'effect' && first.type === 'pocket' && edits.length === 1) {
    const t = channels(p).find((t) => t.id === first.track)
    if (t)
      return {
        title: ('Pocket · ' + t.name).slice(0, 120),
        detail: 'A tempo-synced gate accents the offbeats. Adjust Depth, Swing and Sustain in Effects.',
        tick: t.clips[0]?.tick,
      }
  }
  return { title }
}
