import { id, type Asset, type Channel, type Project } from './project'

export function copyTrack(p: Project, source: Channel, name?: string) {
  const index = p.tracks.indexOf(source)
  if (index < 0) throw new Error('Choose a track to duplicate.')
  const copy = structuredClone(source)
  copy.id = id()
  copy.name = name ?? source.name.slice(0, 123) + ' copy'
  delete copy.frozen
  for (const f of copy.fx) f.id = id()
  for (const c of copy.clips) {
    c.id = id()
    if (c.type === 'pattern') for (const n of c.notes) n.id = id()
  }
  p.tracks.splice(index + 1, 0, copy)
  return copy
}

export function mergeSources(p: Project, keys: string[]) {
  if (keys.length < 2 || new Set(keys).size !== keys.length)
    throw new Error('Choose at least two different tracks.')
  return keys.map((key) => {
    const track = p.tracks.find((t) => t.id === key)
    if (!track) throw new Error('Only existing tracks can be merged. Check the selection.')
    return track
  })
}

export function mergedName(tracks: Channel[]) {
  return tracks
    .map((t) => t.name)
    .join(' + ')
    .slice(0, 128)
    .trim()
}

/** Retain the destination ID. Editable clips keep their IDs and instruments.
 * A stereo print contains all source processing before the first shared bus. */
export function mergeInto(p: Project, keys: string[], name?: string, print?: { asset: Asset; tick: number }) {
  const tracks = mergeSources(p, keys)
  const [target, ...rest] = tracks
  target.name = name ?? mergedName(tracks)
  delete target.frozen
  if (print) {
    target.kind = 'audio'
    target.pan = target.db = 0
    target.fx = []
    target.solo = tracks.some((t) => t.solo)
    target.mute = tracks.every((t) => t.mute)
    if (tracks.some((t) => t.out !== target.out)) target.out = 'master'
    target.clips = [
      {
        id: id(),
        type: 'audio',
        label: target.name,
        tick: print.tick,
        asset: print.asset,
        offsetFrames: 0,
        lengthFrames: print.asset.frames,
      },
    ]
  } else {
    const clips = tracks.flatMap((t) => t.clips)
    if (clips.length > 512)
      throw new Error('These tracks exceed the limit of 512 clips. Merge as audio instead.')
    target.clips = clips.sort((a, b) => a.tick - b.tick)
  }
  p.tracks = p.tracks.filter((t) => !rest.includes(t))
  return target
}
