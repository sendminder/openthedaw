import { BAR, clipTicks } from '../project'
import { compact, normalize } from './lexicon'
import { protectNames, selection, targets, trackOnly, type Context } from './targets'

// These requests only navigate the editor. They never contribute to the undo
// stack, solo a channel or write to a project.
const action =
  /\b(?:select|focus(?: on)?|open|view|show(?: me)?|inspect|zoom(?: in)?(?: on| to)?)\b|선택|보여|열어|집중|확대|자세히/
const notes = /\b(?:piano roll|notes?|note editor|midi editor)\b|피아노\s*롤|노트|음표/
const effects = /\b(?:effects?|fx|rack|mixer)\b|이펙트|효과|믹서/
const span =
  /\bbars?\s*(\d+)\s*(?:(?:-|–|through|to|~)\s*(?:bar\s*)?(\d+))?|(\d+)\s*(?:마디)?\s*(?:부터|~|-)\s*(\d+)\s*마디(?:까지)?/
export type Navigation = {
  track?: string
  tracks?: string[]
  clip?: string
  panel?: 'notes' | 'effects'
  bars?: [number, number]
  message: string
}

export function navigate(raw: string, ctx: Context): Navigation | undefined {
  if (raw.length > 240 || raw.trim().startsWith('[')) return
  let s = normalize(raw)
  if (!action.test(s)) return
  if (
    !/^(?:select|show|focus|open|view|inspect|zoom)\b/.test(s) &&
    !/(?:선택|보여|열어|집중|확대|자세히)(?:해|하기)?$/.test(s)
  )
    return
  s = protectNames(s, ctx)
  const range = s.match(span)
  const panel = notes.test(s) ? 'notes' : effects.test(s) ? 'effects' : undefined
  const query = compact(
    s
      .replace(span, ' ')
      .replace(notes, ' ')
      .replace(effects, ' ')
      .replace(new RegExp(action.source, 'g'), ' ')
      .replace(/\b(?:for|on|of|in|the|only)\b|(?:만|해|하기|화면|좀|을|를|에서|에)/g, ' '),
  )
  const result: Navigation = { message: '' }
  const info: string[] = []
  if (range) {
    const from = Number(range[1] ?? range[3]),
      to = Number(range[2] ?? range[4] ?? from)
    if (from < 1 || to < from || to > 4096) throw new Error('Use an ascending bar range between 1 and 4096.')
    result.bars = [from, to]
    info.push(from === to ? 'Bar ' + from : 'Bars ' + from + '–' + to)
  }
  if (query || panel) {
    const items = query ? targets(query, ctx, true) : selection(ctx)
    if (items.length > 1) trackOnly(items, ctx)
    const first = items[0]
    if (!first) throw new Error('Choose a track to focus.')
    result.track = first.id
    if (items.length > 1) result.tracks = items.map((t) => t.id)
    info.push(items.map((t) => t.name).join(' + '))
    if (panel === 'notes') {
      const patterns = first.clips.filter((c) => c.type === 'pattern')
      const at = range ? (result.bars![0] - 1) * BAR : ctx.tick
      const clip =
        (!range && patterns.find((c) => c.id === ctx.clip)) ||
        patterns.find((c) => c.tick <= at && c.tick + clipTicks(c, ctx.project.bpm) > at) ||
        patterns[0]
      if (!clip) throw new Error(first.name + ' has no editable note clips.')
      result.clip = clip.id
      info.push('Piano roll')
    } else if (panel) info.push('Effects')
    if (panel) result.panel = panel
  }
  if (!info.length) return
  return { ...result, message: info.join(' · ') }
}
