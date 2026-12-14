import { compose } from './composer'
import { BAR, channelNames, fresh, instruments, makeChannel, makeEffect, validateProject } from './project'

const arrangements: Array<Array<[number, number, string]>> = [
  [
    [0, 4, 'Pocket Beat'],
    [4, 4, 'Pocket Beat'],
    [8, 4, 'Full Beat'],
    [12, 4, 'Full Beat'],
  ],
  [
    [2, 6, 'Sub Bass'],
    [8, 4, 'Sub Bass'],
    [12, 4, 'Bass Fill'],
  ],
  [
    [0, 8, 'Electric Piano'],
    [8, 8, 'Electric Piano'],
  ],
  [
    [4, 4, 'Pluck Melody'],
    [10, 4, 'Pluck Melody'],
  ],
  [
    [0, 4, 'Soft Pad'],
    [6, 6, 'Air Texture'],
    [12, 4, 'Soft Pad'],
  ],
]
export function demo() {
  const p = fresh('Midnight Drive')
  const music = makeChannel('Music bus', 'bus')
  p.buses.push(music)
  p.tracks = instruments.map((instrument, i) => {
    const t = makeChannel(channelNames[instrument], instrument)
    t.db = [-3, -5, -6, -8, -9][i]
    t.pan = [0, 0, -0.14, 0.16, 0.1][i]
    t.clips = arrangements[i].map(([bar, len, title], seed) =>
      compose(instrument, bar * BAR, len, 'warm', seed, title),
    )
    if (i > 1) t.out = music.id
    t.fx = [makeEffect('eq')]
    if (!i) {
      Object.assign(t.fx[0].params, { Low: 3, Mid: -2, High: 2 })
      t.fx.push(makeEffect('compressor'), makeEffect('limiter'))
    }
    if (instrument === 'lead') t.fx.push(makeEffect('echo'))
    return t
  })
  return validateProject(p)
}
