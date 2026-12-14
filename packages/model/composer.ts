import {
  BAR,
  PPQ,
  channelNames,
  id,
  tonics,
  type Feel,
  type Instrument,
  type Mood,
  type Pattern,
  type Note,
} from './project'

export const pitchName = (n: number) => tonics[n % 12].replace('#', '♯') + (Math.floor(n / 12) - 1)

const voicings = [
  [45, 52, 60, 64],
  [41, 48, 57, 60],
  [48, 55, 59, 64],
  [43, 50, 59, 62],
]

// Voice each chord with distinct pitches so overlapping unisons do not hide notes.
const keyboardVoicings = [
  [57, 60, 64, 67],
  [53, 57, 60, 64],
  [55, 59, 60, 64],
  [55, 59, 62, 67],
]

/** Generate editable events exactly once. Moving a clip never recomposes it. */
export function compose(
  instrument: Instrument,
  tick: number,
  bars: number,
  mood: Mood,
  seed: number,
  title?: string,
  empty = false,
  feel?: Feel,
): Pattern {
  const lengthTicks = bars * BAR
  const notes: Note[] = []
  const major = feel?.scale === 'major'
  const shift =
    feel && instrument !== 'drums' ? ((tonics.indexOf(feel.tonic) - (major ? 0 : 9) + 18) % 12) - 6 : 0
  const swing = (feel?.swing ?? 50) / 100 - 0.5
  const keyName = feel && instrument !== 'drums' ? ' · ' + feel.tonic + ' ' + feel.scale : ''
  const clip: Pattern = {
    id: id(),
    type: 'pattern',
    instrument,
    seed,
    mood,
    ...(feel ? { feel } : {}),
    label: title || channelNames[instrument] + ' · ' + mood + keyName,
    tick,
    lengthTicks,
    generator: 1,
    notes,
  }
  if (empty) return clip

  const airy = mood === 'dreamy',
    bright = mood === 'bright',
    dark = mood === 'dark'
  let random = (seed + 13) * 331
  const human = () => ((random = (Math.imul(random, 1664525) + 1013904223) >>> 0) >>> 28) - 7
  for (let bar = 0; bar < bars; bar++) {
    const harmony = (bar + Math.floor(tick / BAR) + (major ? 2 : 0)) % 4
    const chord = voicings[harmony]
    const busy = bright || (!airy && (seed + bar) % 3 === 2)
    const put = (beat: number, beats: number, pitch: number, accent: number) => {
      // Delay the offbeat eighth and interpolate sixteenths between adjacent beats.
      const fraction = beat % 1
      const offset = 2 * swing * Math.min(fraction, 1 - fraction)
      const start = bar * BAR + Math.round((beat + offset) * PPQ)
      if (start >= lengthTicks) return
      notes.push({
        id: id(),
        tick: start,
        lengthTicks: Math.min(lengthTicks - start, Math.round(PPQ * beats)),
        pitch: pitch + shift,
        velocity: Math.min(127, Math.max(1, accent + human())),
      })
    }
    switch (instrument) {
      case 'drums':
        for (const step of bright ? [0, 1, 2, 3] : busy ? [0, 0.75, 2, 2.5, 3.75] : [0, 1.5, 2.5])
          put(step, 0.62, 36, 116)
        for (const step of [1, 3]) put(step, 0.42, 38, 98)
        for (let j = 0; j < (busy ? 16 : 8); j++)
          put(j / (busy ? 4 : 2) + (j % 2) * 0.026, 0.15, 42, (j % 2 ? 49 : 77) - (airy ? 20 : 0))
        break
      case 'bass':
        for (const [step, len, oct] of [
          [0, 1.34, 0],
          [1.5, 0.45, 12],
          [2, 0.38, 0],
          [2.5, busy ? 0.7 : 1.3, 0],
          ...(busy ? [[3.5, 0.42, 7]] : []),
        ])
          put(step, len, chord[0] - 12 + oct, 107)
        break
      case 'keys':
        keyboardVoicings[harmony].forEach((voice, i) => {
          put(0.014 * i, 2.1, voice, 91)
          if (!airy) put((busy ? 2 : 2.5) + 0.018 * i, 1.3, voice, 68)
        })
        break
      case 'lead':
        ;(airy ? [0, 1.5, 2.5] : [0, 0.5, 0.75, 1.5, 2.5, 3, 3.5]).forEach((step, i) => {
          const pitch = chord[(i + bar + seed) % 4]
          put(step, airy ? 1.25 : 0.59, pitch + (pitch < 55 ? 24 : 12) - (dark ? 12 : 0), 89)
        })
        break
      case 'pad':
        chord.forEach((pitch, i) => put(0, 4, pitch + (i === 0 ? 12 : 0) + (airy ? 12 : dark ? -12 : 0), 78))
        break
    }
  }
  return clip
}
