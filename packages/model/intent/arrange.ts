import type { PublicEdit } from '../commands'
import type { Builtin } from '../devices'
import { BAR, type Channel } from '../project'
import {
  busNoun,
  clipNoun,
  compact,
  duplicateVerb,
  mergeVerb,
  moveVerb,
  numberIn,
  placement,
  removeAll,
  removeVerb,
  trackNoun,
} from './lexicon'
import { chosenClip, single, targets, TargetError, trackOnly, type Context } from './targets'

export const effects: Record<Builtin, RegExp> = {
  eq: /\b(?:eq|equali[sz]er)\b|이퀄라이저|이큐/,
  compressor: /\b(?:compressor|comp|compress|compression)\b|컴프(?:레서|레셔)?/,
  limiter: /\b(?:limiter|limit)\b|리미터/,
  echo: /\b(?:echo|delay)\b|에코|딜레이/,
  pocket: /\b(?:pocket|rhythmic gate)\b|포켓/,
}
export const effectIn = (s: string) =>
  (Object.keys(effects) as Builtin[]).find((type) => effects[type].test(s))

export type Picker = {
  kind: 'pick'
  op: 'mergeTracks' | 'removeTrack'
  tracks: string[]
  mode?: 'audio' | 'clips'
  message: string
}
const names = (tracks: Channel[]) => tracks.map((t) => t.id)
const noteNoun = /\bnotes?\b|노트|음표/
const splitVerb = /\b(?:split|cut)\b|자르기|잘라|분할/
const audioMode =
  /\b(?:as audio|to audio|to (?:one |a )?(?:stereo |audio )?(?:file|stem)|into (?:a |one )?(?:stereo|audio)(?: track)?|bounce|flatten|render)\b|오디오로|렌더링|바운스/
const cleanMode =
  /\b(?:as clips|keep (?:the )?(?:notes|clips) editable|into (?:(?:a |one )(?:single )?|single )track|into one|together)\b|하나로|한\s*트랙으로/
const stripClip = (s: string) =>
  compact(
    s.replace(clipNoun, ' ').replace(/\b(?:at|from|to|on|in|of)\b|(?:에서|으로|에|을|를)(?=\s|$)/g, ' '),
  )

function merge(s: string, ctx: Context): PublicEdit[] | Picker {
  if (ctx.project.tracks.length < 2) throw new Error('A merge needs at least two tracks in the timeline.')
  if (clipNoun.test(s) && !cleanMode.test(s) && !/as clips/.test(s))
    throw new Error('To merge whole tracks, try “Merge tracks 1 and 2”.')
  const mode = audioMode.test(s) ? 'audio' : 'clips'
  const query = removeAll(s, audioMode).replace(mergeVerb, ' ').replace(cleanMode, ' ')
  const pick = (message: string, tracks: string[] = []): Picker => ({
    kind: 'pick',
    op: 'mergeTracks',
    tracks,
    mode,
    message,
  })
  try {
    const sources = trackOnly(targets(query, ctx, true), ctx)
    if (sources.length < 2) {
      return pick('Choose at least two tracks to merge.', names(sources))
    }
    const ids = names(sources)
    // "Merge bass into drums" keeps the target of "into" as the destination.
    if (/\binto\b/.test(query)) ids.unshift(ids.pop()!)
    return [{ op: 'mergeTracks', tracks: ids, mode }]
  } catch (e) {
    if (!(e instanceof TargetError)) throw e
    return pick(e.message)
  }
}

function remove(s: string, ctx: Context): PublicEdit[] | Picker {
  const rest = compact(s.replace(removeVerb, ' '))
  if (/^(?:this|it|that|이거|이걸)$/.test(rest) && ctx.clip) return [{ op: 'remove', clip: ctx.clip }]
  const fx = effectIn(rest)
  if (fx) {
    const dest = targets(
      rest.replace(effects[fx], ' ').replace(/\b(?:effect|plugin|fx|from|on)\b|이펙트|효과/g, ' '),
      ctx,
    )
    return dest.map((t) => {
      const inserts = t.fx.filter((f) => f.type === fx)
      if (inserts.length !== 1) throw new Error('Choose one matching effect in the ' + t.name + ' rack.')
      return { op: 'removeEffect', track: t.id, effect: inserts[0].id }
    })
  }
  if (noteNoun.test(rest)) {
    const target = single(targets(stripClip(rest.replace(noteNoun, ' ')), ctx))
    const c = chosenClip(target, ctx)
    if (c.type !== 'pattern' || !ctx.notes?.length || c.id !== ctx.clip)
      throw new Error('Select the notes to remove in the piano roll first.')
    return [{ op: 'deleteNotes', clip: c.id, notes: ctx.notes }]
  }
  if (clipNoun.test(rest)) {
    const match = rest.match(placement)
    const target = single(targets(stripClip(rest.replace(placement, ' ')), ctx))
    const c = chosenClip(target, ctx, match ? (numberIn(match, 1) - 1) * BAR : undefined)
    return [{ op: 'remove', clip: c.id }]
  }
  if (!rest) throw new Error('What should I remove? Try “Remove track”, “Remove clip” or “Remove EQ”.')
  if (
    /\b(?:fx|effects?|plugins?|silence|reverb|noise|vocals? from|all but)\b|노이즈|잡음|보컬만|이펙트|제외/.test(
      rest,
    )
  )
    throw new Error('Name a single effect to remove, or choose it in the effects rack.')
  if (busNoun.test(rest)) {
    const bus = single(targets(rest, ctx))
    if (bus.kind !== 'bus') throw new Error('Choose a bus by name.')
    return [{ op: 'removeTrack', track: bus.id }]
  }
  try {
    const candidates = trackOnly(targets(rest, ctx, trackNoun.test(rest)), ctx)
    return candidates.map((t) => ({ op: 'removeTrack', track: t.id }))
  } catch (e) {
    if (!(e instanceof TargetError) || !ctx.project.tracks.length) throw e
    return { kind: 'pick', op: 'removeTrack', tracks: [], message: e.message }
  }
}

export function arrange(s: string, ctx: Context): PublicEdit[] | Picker | undefined {
  if (mergeVerb.test(s) && removeVerb.test(s)) throw new Error('Preview a merge or a removal separately.')
  if (mergeVerb.test(s)) return merge(s, ctx)
  if (removeVerb.test(s)) return remove(s, ctx)
  if (duplicateVerb.test(s)) {
    const query = compact(s.replace(duplicateVerb, ' ').replace(placement, ' '))
    if (!clipNoun.test(s) && (trackNoun.test(query) || (query && query !== 'it' && query !== 'this'))) {
      if (placement.test(s)) throw new Error('Choose a clip to duplicate at a bar.')
      return trackOnly(targets(query, ctx), ctx).map((t) => ({ op: 'duplicateTrack', track: t.id }))
    }
    const clip = chosenClip(single(targets(stripClip(query), ctx)), ctx)
    const match = s.match(placement)
    return [{ op: 'duplicate', clip: clip.id, ...(match ? { bar: numberIn(match, 1) } : {}) }]
  }
  const split = splitVerb.test(s)
  if (split || moveVerb.test(s)) {
    const match = s.match(placement)
    if (!match && !split) throw new Error('Choose a destination, such as “Move clip to bar 9”.')
    const rest = s.replace(split ? splitVerb : moveVerb, ' ').replace(placement, ' ')
    if (trackNoun.test(rest) && !clipNoun.test(rest))
      throw new Error('Select a clip and specify its destination bar.')
    const track = single(targets(stripClip(rest), ctx))
    const clip = chosenClip(track, ctx)
    const bar = numberIn(match, 1)
    if (split) return [{ op: 'split', clip: clip.id, tick: match ? (bar - 1) * BAR : ctx.tick }]
    return [{ op: 'move', clip: clip.id, bar }]
  }
}
