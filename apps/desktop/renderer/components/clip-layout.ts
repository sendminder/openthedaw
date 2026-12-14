import { clipTicks, type Clip } from '../../../../packages/model/project'

/** A merged track can contain simultaneous parts. Reuse a free row when a
 * clip ends so each part has its own hit target, including matching starts. */
export function layoutClips(clips: Clip[], bpm: number) {
  const ends: number[] = []
  const lines = new Map<string, number>()
  for (const c of [...clips].sort((a, b) => a.tick - b.tick)) {
    let row = ends.findIndex((end) => end <= c.tick)
    if (row === -1) row = ends.length
    ends[row] = c.tick + clipTicks(c, bpm)
    lines.set(c.id, row)
  }
  return { lines, rows: Math.max(1, ends.length) }
}
