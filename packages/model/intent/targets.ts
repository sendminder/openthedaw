import { channels, clipTicks, instruments, type Channel, type Clip, type Project } from '../project'
import { compact, fold, removeAll, trackNoun, words } from './lexicon'

export type Context = {
  project: Project
  tick: number
  track?: string
  tracks?: string[]
  clip?: string
  notes?: string[]
}

export class TargetError extends Error {}
const cardinal = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']
const ordinal = [
  'first',
  'second',
  'third',
  'fourth',
  'fifth',
  'sixth',
  'seventh',
  'eighth',
  'ninth',
  'tenth',
]
const selectedWords =
  /^(?:(?:the|my|this|these|current|active|selected|selection|it|those|them|that|both|선택한|선택된|선택|현재|해당|이|지금|지금의|이거|이걸|얘|두|두개|두개를|이것)\s*)+$/

// Shield literal channel names from the action and effect vocabulary.
export function protectNames(s: string, ctx: Context) {
  const list = channels(ctx.project)
  return s.replace(/"([^"]*)"/g, (_, name: string) => {
    const match = mustChoose(
      list.filter((t) => fold(t.name) === name),
      name,
    )
    return '@channel' + list.indexOf(match)
  })
}

export function selection(ctx: Context) {
  const items = channels(ctx.project)
  const ids = ctx.tracks?.length ? ctx.tracks : ctx.track ? [ctx.track] : []
  const tracks = ids.map((id) => items.find((t) => t.id === id)).filter((t): t is Channel => !!t)
  if (tracks.length) return tracks
  return items.filter((t) => t.clips.some((c) => c.id === ctx.clip))
}

function mustChoose(items: Channel[], label: string) {
  if (items.length > 1) throw new TargetError('Several tracks match “' + label + '”. Use a track number.')
  if (!items.length)
    throw new TargetError('I couldn’t find “' + label + '”. Check its name or use a track number.')
  return items[0]
}
const tidy = (s: string) =>
  compact(
    s
      .replace(/\b(?:the|my|your|please|named|called)\b/g, ' ')
      .replace(/(?:에게|에서|한테|에게서|부터|까지|을|를|은|는|도|에|으로|로|의)(?=\s|$)/g, ' ')
      .replace(/^(?:from|on|for|of|in|to|with|into)\s+/, '')
      .replace(/(?:해|좀|부탁해|줘|해주세요)$/, ''),
  )
function unquote(s: string) {
  return s.replace(/^["'](.+)["']$/, '$1')
}

// Parse complete references, never a substring match. A miss in a list
// rejects the whole request so "remove bass and vocals" can't remove just bass.
export function targets(raw: string, ctx: Context, allowAll = false): Channel[] {
  const { project: p } = ctx
  const list = channels(p)
  // Position references win over numeric names. Quoted names have already
  // been resolved to @channel tokens by protectNames.
  const numeric = /^#?\s*(\d+)(?:st|nd|rd|th|번(?:째)?)?$/
  const named = (s: string) =>
    numeric.test(compact(removeAll(s, trackNoun))) ? [] : list.filter((t) => fold(t.name) === unquote(s))
  const numbered = (n: number) => {
    if (!p.tracks[n - 1])
      throw new TargetError('There is no track ' + n + '. This song has ' + p.tracks.length + ' tracks.')
    return p.tracks[n - 1]
  }
  const selected = (reference = '') => {
    const result = selection(ctx)
    if (!result.length) throw new TargetError('Select a track in the timeline first.')
    if (/(?:\bboth\b|두\s*(?:개)?)/.test(reference) && result.length !== 2)
      throw new TargetError('Select two tracks or name them both.')
    return result
  }
  let text = compact(raw)
  if (
    text &&
    named(text).length &&
    (!/^(?:tracks?|it|selected|all|트랙|트렉)$/.test(text) || text.startsWith('"'))
  )
    return [mustChoose(named(text), text)]
  text = tidy(text)
  if (text && named(text).length && !/^(?:tracks?|it|selected|all|트랙|트렉)$/.test(text))
    return [mustChoose(named(text), text)]
  // Strip the focus particle only after checking the full name. A track
  // named "낭만" must not turn into "낭" when followed by "트랙".
  const reference = (phrase: string) => {
    const bare = tidy(removeAll(phrase, trackNoun))
    if (named(bare).length) return bare
    return bare.replace(/만$/, '').trim()
  }
  const noNoun = reference(text)
  if (!noNoun || selectedWords.test(noNoun)) return selected(noNoun)
  if (/^(?:all|every|everything|all of them|전체|모든|모두|다)$/.test(noNoun)) {
    if (!allowAll || !p.tracks.length) throw new TargetError('Choose the tracks you want to change.')
    return p.tracks
  }
  const range = noNoun.match(/^#?(\d+)(?:번)?\s*(?:to|through|[-–~]|부터)\s*#?(\d+)(?:번)?$/)
  if (range) {
    const a = +range[1],
      b = +range[2]
    numbered(a)
    numbered(b)
    if (b < a) throw new TargetError('Use an ascending range of track numbers.')
    return p.tracks.slice(a - 1, b)
  }
  const parse = (entry: string): Channel[] => {
    const q = tidy(entry)
    const token = q.match(/^@channel(\d+)$/)
    if (token && list[+token[1]]) return [list[+token[1]]]
    if (q && named(q).length) return [mustChoose(named(q), q)]
    const s = reference(q)
    if (!s && q) throw new TargetError('Specify which tracks to include in the list.')
    if (s !== q && s.startsWith('@channel')) return parse(s)
    if (selectedWords.test(s)) return selected(s)
    const num = s.match(numeric)
    if (num) return [numbered(+num[1])]
    if (named(s).length) return [mustChoose(named(s), s)]
    if (cardinal.includes(s)) return [numbered(cardinal.indexOf(s) + 1)]
    if (ordinal.includes(s)) return [numbered(ordinal.indexOf(s) + 1)]
    if (/^(?:last|마지막)$/.test(s)) return [numbered(p.tracks.length)]
    if (/^(?:마스터|master|mix|믹스)$/.test(s)) return [p.master]
    if (/^(?:bus|버스)$/.test(s)) return [mustChoose(p.buses, s)]
    if (/^(?:audio|오디오)$/.test(s))
      return [
        mustChoose(
          p.tracks.filter((t) => t.kind === 'audio'),
          s,
        ),
      ]
    for (const k of instruments) {
      if (words[k].exec(s)?.[0] === s)
        return [
          mustChoose(
            p.tracks.filter((t) => t.kind === k),
            s,
          ),
        ]
    }
    if (/^#?\d+번?(?:\s+#?\d+번?)+$/.test(s)) return s.split(' ').flatMap((word) => parse(word))
    throw new TargetError('I couldn’t find “' + unquote(s) + '”. Use the track name or number.')
  }
  // Preserve quoted names and Oxford commas. An incomplete list such as
  // "remove drums and" must not collapse to its first valid target.
  const incomplete = () => new TargetError('Finish the list of tracks or choose them by number.')
  const parts: string[] = []
  let start = 0
  for (const m of text.matchAll(
    /"[^"]*"|(?:\s*(?:,(?:\s+and\b)?|\+|&|\/|와|과|이랑|랑|하고|및|\b(?:and|with|into|plus)\b)\s*)/g,
  )) {
    if (m[0].startsWith('"')) continue
    const token = text.slice(start, m.index).trim()
    if (!token) throw incomplete()
    parts.push(token)
    start = m.index + m[0].length
  }
  const tail = text.slice(start).trim()
  if (!tail) throw incomplete()
  parts.push(tail)
  const matches = parts.flatMap(parse)
  if (!matches.length) throw new TargetError('Choose a track by name or number.')
  return Array.from(new Set(matches))
}

export function single(items: Channel[]) {
  if (items.length !== 1) throw new TargetError('Choose one track by name or number.')
  return items[0]
}
export function trackOnly(items: Channel[], ctx: Context) {
  if (items.some((t) => !ctx.project.tracks.includes(t)))
    throw new TargetError('Select a track in the timeline. Buses and Master have separate controls.')
  return items
}

export function chosenClip(track: Channel, ctx: Context, at?: number): Clip {
  const items = track.clips.filter((c) =>
    at === undefined ? c.id === ctx.clip : c.tick <= at && at < c.tick + clipTicks(c, ctx.project.bpm),
  )
  if (items.length === 1) return items[0]
  if (at === undefined && track.clips.length === 1) return track.clips[0]
  if (items.length > 1) throw new Error('Several clips overlap there. Select the clip you want to edit.')
  throw new Error(at === undefined ? 'Select a clip in the timeline first.' : 'There is no clip at that bar.')
}
