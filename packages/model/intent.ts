import { publicEdits, type PublicEdit } from './commands'
import { arrange, type Picker } from './intent/arrange'
import { feel } from './intent/feel'
import { generate } from './intent/generate'
import { compact, normalize, numberIn, tempoPattern } from './intent/lexicon'
import { mix, rename } from './intent/mix'
import { noteEdits } from './intent/notes'
import { protectNames, type Context } from './intent/targets'

export type { Context } from './intent/targets'
export type { Picker } from './intent/arrange'
export type Plan = Picker | { kind: 'edits'; edits: PublicEdit[] }
const negative =
  /\b(?:don['’]?t|do not|never|except|without|not|cancel|avoid|undo|redo|unless)\b|말고|빼고|제외|하지\s*마|지\s*마|취소|하지\s*않/
const unsupported = 'I couldn’t match that edit. Try “Merge tracks”, “Make it funkier” or “Remove track 2”.'

function command(raw: string, ctx: Context): PublicEdit[] | Picker {
  let s = normalize(raw)
  if (!s || negative.test(s) || /^(?:how|why|what|which|if|should|can i)\b|어떻게|방법|할까|가능해/.test(s))
    throw new Error(unsupported)
  const named = rename(raw, ctx)
  if (named) return named
  s = protectNames(s, ctx)
  const structural = arrange(s, ctx)
  if (structural) return structural
  const tempo = s.match(tempoPattern)
  const edits: PublicEdit[] = []
  let rest = s
  if (tempo) {
    const bpm = numberIn(tempo, ctx.project.bpm)
    if (bpm < 40 || bpm > 240) throw new Error('Choose a tempo between 40 and 240 BPM.')
    edits.push({ op: 'tempo', bpm })
    rest = compact(
      s
        .replace(tempoPattern, ' ')
        .replace(/\b(?:at|set|tempo|bpm|to|and|change|the)\b|템포|변경|바꿔|설정|으로|해|[,]/g, ' '),
    )
    if (!rest) return edits
  }
  const more = noteEdits(rest, ctx) ?? generate(rest, ctx) ?? feel(rest, ctx) ?? mix(rest, ctx)
  if (!more) throw new Error(unsupported)
  return [...edits, ...more]
}

/** Parse against a single revision. Nothing is published until the entire
 * request validates. A clarification is a UI plan, never a partial edit. */
export function planCommand(text: string, ctx: Context): Plan {
  const raw = text.trim()
  if (raw.startsWith('[')) return { kind: 'edits', edits: publicEdits.parse(JSON.parse(raw)) }
  if (raw.length > 1200) throw new Error('Try a shorter command or use a structured edit batch.')
  const lines = raw.split(/\s*(?:[;\n]+|\b(?:and then|then)\b|그\s*다음에?)\s*/i).filter(Boolean)
  if (!lines.length) throw new Error(unsupported)
  const actions: PublicEdit[] = []
  for (const line of lines) {
    const parsed = command(line, ctx)
    if (!Array.isArray(parsed)) {
      if (lines.length !== 1)
        throw new Error('Choose the exact tracks first, or send this request separately.')
      return parsed
    }
    actions.push(...parsed)
  }
  return { kind: 'edits', edits: publicEdits.parse(actions) }
}

export function interpret(text: string, ctx: Context): PublicEdit[] {
  const plan = planCommand(text, ctx)
  if (plan.kind === 'pick') throw new Error(plan.message)
  return plan.edits
}
