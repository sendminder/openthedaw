import type { PublicEdit } from '../commands'
import type { GrooveStyle } from '../groove'
import type { Channel, Clip, Pattern } from '../project'
import { clipNoun, compact, funk, moodIn, moods, trackNoun } from './lexicon'
import { chosenClip, selection, targets, type Context } from './targets'

const styles: Record<GrooveStyle, RegExp> = {
  funk: new RegExp(funk.source + String.raw`|\b(?:groove|syncopat(?:e|ed|ion))\b`),
  laidBack:
    /\b(?:laid[ -]?back|relaxed|looser|swing(?:y|ier)?|shuffle)\b|느긋하게|늘어지게|여유롭게|스윙(?:감|을|있게)?|셔플/,
  drive:
    /\b(?:drive|driving|energetic|upbeat|energy|bouncy|bouncey)\b|신나게|경쾌하게|힘차게|재밌게|재미있게/,
  humanize: /\b(?:humani[sz]e|human|natural|organic)\b|사람처럼|자연스럽게|휴머나이즈/,
  straight: /\b(?:straight(?:en)?|tighter|tightly)\b|반듯하게|정박으로/,
}
const strength = /(?:\b(?:amount|strength)\s*(?:to|at)?\s*)?(\d+)\s*%/
const filler =
  /\b(?:it|this|that|sound|sounds|feel|feeling|make|more|a|bit|little|much|really|some|very|slightly|even|give|me|please|add|apply|to|on|with|of|at|in|for|vibe|rhythm|style|play|way|whole|entire|like)\b|(?:조금만?|좀|더|약간만?|정말|훨씬|많이|느낌(?:으로)?|스타일(?:로)?|전체|만들어|추가|바꿔|넣어|주세요|줘|해|하게|있게|감|있도록|살려|이걸|이거|를|을|으로)/g
function pocket(t: Channel, amount: number, style: GrooveStyle, explicit: boolean): PublicEdit {
  const previous = t.fx.find((f) => f.type === 'pocket')
  const depth = explicit
    ? amount
    : Math.min(100, Math.max(Math.round(amount * 0.72), previous?.enabled ? previous.params.Depth + 12 : 0))
  return {
    op: 'effect',
    type: 'pocket',
    track: t.id,
    params: {
      Depth: depth,
      Swing: style === 'straight' ? 50 : style === 'laidBack' ? 64 : 58,
      Sustain: style === 'drive' ? 52 : 68,
    },
  }
}

export function feel(s: string, ctx: Context): PublicEdit[] | undefined {
  const style = (Object.keys(styles) as GrooveStyle[]).find((k) => styles[k].test(s))
  const mood = moodIn(s)
  if (!style && !mood) return
  const explicit = s.match(strength)?.[1]
  const amount = Number(explicit ?? (/\b(?:slightly|bit|little)\b|약간|조금/.test(s) ? 40 : 80))
  if (amount < 1 || amount > 100) throw new Error('Use a strength from 1% to 100%.')
  const picked = /\bselected notes?\b|선택(?:한|된)?\s*(?:노트|음표)만?/.test(s)
  if (picked && (!ctx.notes?.length || !ctx.clip || !style))
    throw new Error('Select notes in the piano roll and choose a groove.')
  let query = s.replace(strength, ' ').replace(/\bselected notes?\b|선택(?:한|된)?\s*(?:노트|음표)만?/, ' ')
  if (style) query = query.replace(styles[style], ' ')
  if (mood) query = query.replace(moods[mood], ' ')
  query = compact(query.replace(clipNoun, ' ').replace(filler, ' '))
  const all = trackNoun.test(s) || /\b(?:whole|entire|all)\b|전체/.test(s)
  const tracks = query ? targets(query, ctx, true) : selection(ctx)
  if (!tracks.length) throw new Error('Select a track or a note clip to shape its groove.')
  const actions: PublicEdit[] = []
  for (const t of tracks) {
    const current = t.clips.find((c) => c.id === ctx.clip)
    if (picked && (!current || query || tracks.length > 1))
      throw new Error('Choose just the selected notes, or name the whole track.')
    const clips: Clip[] = clipNoun.test(s)
      ? [chosenClip(t, ctx)]
      : !all && !query && current
        ? [current]
        : t.clips
    const patterns = clips.filter((c): c is Pattern => c.type === 'pattern' && c.notes.length > 0)
    if (!patterns.length) {
      if (!clips.some((c) => c.type === 'audio') && t.kind !== 'bus' && t.kind !== 'master')
        throw new Error(t.name + ' has no audio or notes yet.')
      if (style === 'humanize') throw new Error('Select a note pattern to humanize its timing.')
      if (style) actions.push(pocket(t, amount, style, !!explicit))
      else
        actions.push({
          op: 'effect',
          track: t.id,
          type: 'eq',
          params:
            mood === 'bright'
              ? { High: 4, Mid: 1 }
              : mood === 'warm'
                ? { Low: 3, High: -2 }
                : { High: -5, Mid: -2 },
        })
      continue
    }
    for (const clip of patterns) {
      if (style)
        actions.push({
          op: 'groove',
          clip: clip.id,
          style,
          ...(picked ? { notes: ctx.notes } : {}),
          ...(amount === 80 ? {} : { amount }),
        })
      else if (mood) {
        const next = explicit
          ? amount
          : clip.mood === mood
            ? Math.min(100, (clip.toneAmount ?? 50) + Math.round(amount / 4))
            : 50
        actions.push({ op: 'tone', clip: clip.id, mood, ...(next === 50 ? {} : { amount: next }) })
      }
    }
  }
  if (actions.length > 64)
    throw new Error('Choose a smaller group of clips. One preview can contain up to 64 edits.')
  return actions
}
