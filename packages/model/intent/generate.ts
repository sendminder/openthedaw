import type { PublicEdit } from '../commands'
import { BAR, instruments, tonics, type Feel } from '../project'
import {
  barCount,
  compact,
  creation,
  funk,
  kindsIn,
  moodIn,
  moods,
  numberIn,
  placement,
  removeAll,
  trackNoun,
  words,
} from './lexicon'
import type { Context } from './targets'

const keySignature = /(?:^|[\s(])([a-g])([#♯b♭]?)\s*(minor|major|장조|단조|마이너|메이저)/
const swingValue = /(?:swing|스윙)\s*(\d+)|(\d+)\s*%?\s*(?:swing|스윙)/
function feelFrom(text: string): Feel | undefined {
  const key = text.match(keySignature)
  const swing = text.match(swingValue)
  if (!key && !swing && !/swing|스윙/.test(text)) return
  const major = key && /major|장조|메이저/.test(key[3])
  const accidental = key?.[2] || ''
  const delta = /[#♯]/.test(accidental) ? 1 : /[b♭]/.test(accidental) ? -1 : 0
  const index = key ? tonics.findIndex((k) => k === key[1].toUpperCase()) : 9
  const amount = numberIn(swing, /swing|스윙/.test(text) ? 60 : 50)
  if (amount < 50 || amount > 75) throw new Error('Use a swing amount from 50% to 75%.')
  return { tonic: tonics[(index + delta + 12) % 12], scale: major ? 'major' : 'minor', swing: amount }
}

const song = /\b(?:song|lo-?fi|arrangement|backing track|music)\b|곡\s*만들|음악|노래|작곡|반주/
const bareCreate =
  /^(?:add|create|new|insert)?\s*(?:a\s+)?(?:new\s+)?(?:empty\s+|blank\s+)?(?:audio\s+)?(?:track|bus)$|^(?:새\s*)?(?:빈\s*)?(?:오디오\s*)?(?:트랙|트렉|버스)\s*(?:추가|생성|만들어)?$/
const modifiers =
  /\b(?:more|less|much|even|funkier|groovier|brighter|warmer|darker|dreamier|louder|quieter|it|this|that|current|selected|existing|my|the)\b|(?:좀|더|선택|기존|이\s*트랙|하게|스럽게|어둡게|밝게)/
const filler =
  /\b(?:a|an|the|and|with|some|another|in|of|for|at|on|new|make|me|give|please|swing|pattern|part|loop|line|layer|instrumental)\b|(?:하나|짜리|스윙|패턴|만들어|주세요|줘|넣어|추가|하고|이랑|랑|와|과|에|을|를|로|해|한|새)|[(),%+&]/g

/** Only explicit creation or a completely understood musical description
 * can create channels. An unmatched verb never falls through to generation. */
export function generate(s: string, ctx: Context): PublicEdit[] | undefined {
  const explicit = creation.test(s)
  if (bareCreate.test(s) && explicit) {
    const bus = /\bbus\b|버스/.test(s)
    return bus
      ? [{ op: 'bus', name: 'Bus ' + (ctx.project.buses.length + 1) }]
      : [{ op: 'track', name: 'Audio ' + (ctx.project.tracks.length + 1), kind: 'audio' }]
  }
  const kinds = kindsIn(s)
  if (!kinds.length && !song.test(s)) return
  // “Make bass funky” describes an existing part. “Make a funky bass”
  // describes a new one. Named edits always win over a loose recipe.
  const firstKind = Math.min(...kinds.map((kind) => s.search(words[kind])))
  const description = Math.max(s.search(funk), ...Object.values(moods).map((r) => s.search(r)))
  const adding = /\b(?:add|new|generate|compose|create|insert|write)\b|추가|새로운|생성/.test(s)
  if (
    !adding &&
    ((modifiers.test(s) && (!explicit || /\b(?:more|less)\b|더|선택|하게|스럽게|어둡게|밝게/.test(s))) ||
      (firstKind < description && !barCount.test(s)))
  )
    return
  const when = s.match(placement)
  const length = s.replace(placement, ' ').match(barCount)
  const mood = moodIn(s)
  const feel = feelFrom(s)
  const funky = funk.test(s)
  if (!explicit && !mood && !funky && !song.test(s) && !feel && !length && !when) return
  let rest = s
    .replace(placement, ' ')
    .replace(barCount, ' ')
    .replace(keySignature, ' ')
    .replace(swingValue, ' ')
  for (const pattern of [song, creation, trackNoun, ...Object.values(moods), funk, ...Object.values(words)])
    rest = removeAll(rest, pattern)
  if (compact(rest.replace(filler, ' '))) return
  const bar = numberIn(when, Math.floor(ctx.tick / BAR) + 1)
  const bars = numberIn(length, 4)
  if (bars < 1 || bars > 32) throw new Error('Choose a pattern length of 1 to 32 bars.')
  if (bar < 1 || bar + bars > 4097) throw new Error('Choose a starting bar inside the song.')
  return (kinds.length ? kinds : instruments).map((kind) => ({
    op: 'generate',
    kind,
    bar,
    bars,
    seed: ctx.project.tracks.length,
    mood: mood || 'warm',
    ...(feel ? { feel } : {}),
    ...(funky ? { groove: 'funk' as const } : {}),
  }))
}
