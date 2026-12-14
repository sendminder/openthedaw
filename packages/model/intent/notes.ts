import type { PublicEdit } from '../commands'
import { BAR, type Pattern } from '../project'
import { clipNoun, compact, numberIn, trackNoun } from './lexicon'
import { chosenClip, targets, type Context } from './targets'

const transpose = /\b(?:transpose|semitones?|octaves?)\b|반음|옥타브|조옮김/
const quantize = /\bquanti[sz]|퀀타/
const noteScope = /\b(?:selected notes?|selection)\b|선택(?:한|된)?\s*(?:음표|노트)/
const filler =
  /\b(?:change|set|make|transpose|semitones?|octaves?|quanti[sz]\w*|notes?|velocity|from|in|by|to|up|down|lower|clips?|patterns?|on|selection|of|for|a|an|one)\b|(?:음표|노트|퀀타이즈|퀀타|반음|옥타브|조옮김|만|클립|낮춰|올려|내려|해|줘|설정|으로|로|를|을|바꿔)/g

export function noteEdits(s: string, ctx: Context): PublicEdit[] | undefined {
  const velocity = s.match(/(?:\bvelocity|벨로시티|세기)\s*(?:to|by|를|을)?\s*([+-]?\d+)/)
  const ramp = s.match(
    /(?:\bvelocity|\bcrescendo|\bramp|벨로시티|크레센도)\s*(?:from\s*)?(\d+)\s*(?:to|→|부터|~)\s*(\d+)/,
  )
  if (!ramp && !velocity && !transpose.test(s) && !quantize.test(s)) return

  // Remove only the musical value. A bare number elsewhere may name a track.
  const shift = transpose.test(s)
    ? s.match(/([+-]?\d+)\s*(?:semitones?|octaves?|반음|옥타브)|(?:transpose|up|down|by)\s*([+-]?\d+)/)
    : null
  const resolution = s.match(/1\/(4|8|16|32)\b/)
  const selected = noteScope.test(s)
  const value = ramp ?? velocity ?? shift ?? resolution
  const query = compact(
    s
      .replace(value?.[0] ?? '', ' ')
      .replace(noteScope, ' ')
      .replace(filler, ' '),
  )
  const scope = targets(query, ctx, true)
  const byTrack = trackNoun.test(s) || (!!query && !clipNoun.test(s) && !selected)
  const clips: Pattern[] = []
  for (const t of scope) {
    const candidates = byTrack ? t.clips : [chosenClip(t, ctx)]
    const patterns = candidates.filter((c): c is Pattern => c.type === 'pattern' && c.notes.length > 0)
    if (!patterns.length) throw new Error('Choose a pattern with notes in ' + t.name + '.')
    clips.push(...patterns)
  }
  if (selected && (!ctx.notes?.length || clips.length !== 1 || clips[0].id !== ctx.clip))
    throw new Error('Select some notes in the piano roll first.')
  if (clips.length > 64) throw new Error('Select a smaller group of clips to edit.')
  return clips.map((clip): PublicEdit => {
    const target = { clip: clip.id, ...(selected ? { notes: ctx.notes } : {}) }
    if (ramp) return { op: 'velocityRamp', ...target, from: Number(ramp[1]), to: Number(ramp[2]) }
    if (velocity) {
      const n = Number(velocity[1])
      const relative = /^[+-]/.test(velocity[1])
      if (!relative && (n < 1 || n > 127)) throw new Error('Choose a note velocity between 1 and 127.')
      return { op: 'velocity', ...target, ...(relative ? { delta: n } : { value: n }) }
    }
    if (transpose.test(s)) {
      const amount = numberIn(shift, 1) * (/octave|옥타브/.test(s) ? 12 : 1)
      return {
        op: 'transpose',
        ...target,
        semitones: /\b(?:down|lower)\b|낮|내려/.test(s) ? -Math.abs(amount) : amount,
      }
    }
    return { op: 'quantize', ...target, grid: BAR / numberIn(resolution, 16) }
  })
}
