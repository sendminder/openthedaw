import type { PublicEdit } from '../commands'
import type { Channel } from '../project'
import { effectIn, effects } from './arrange'
import { compact, dbPattern } from './lexicon'
import { single, targets, type Context } from './targets'

const flag = /\b(?:unmute|un-mute|mute|unsolo|un-solo|solo|silence)\b|(?:음소거|뮤트|솔로)/
const punch = /\b(?:punch|punchier|punchy|stronger|hit harder)\b|펀치(?:감)?|타격(?:감)?|세게|강하게|힘있게/
const louder = /\b(?:louder|boost|increase|raise|up)\b|키워|크게|높여|올려/
const quieter = /\b(?:quieter|softer|lower|reduce|decrease|down)\b|줄여|작게|낮춰|내려/
const pan = /\b(?:pan|panning)\b|패닝|팬을|팬\s/
const bypass = /\b(?:bypass|disable|turn off|off|deactivate)\b|꺼|바이패스|비활성화/
const filler =
  /\b(?:a|some|give|please|your|me|it|turn|off|on|activate|deactivate|disable|enable|bypass|apply|add|insert|set|to|of|at|for|from|with|make|more|little|much|slightly|bit|sound|volume|level|gain|by|louder|quieter|softer|boost|increase|decrease|lower|reduce|raise|down|up)\b|(?:줘|해주세요|해|소리|볼륨|레벨|게인|크기|만|좀|조금|더|적용|추가|넣어|걸어|키워|줄여|내려|올려|크게|작게|낮춰|높여|켜|꺼|해제|바이패스|비활성화|를|을|으로|있게|하게|설정|바꿔)/g
const destinations = (query: string, ctx: Context) => targets(compact(query.replace(filler, ' ')), ctx, true)

export function rename(raw: string, ctx: Context): PublicEdit[] | undefined {
  const match =
    raw.match(/^(?:please\s+)?(?:rename|name)\s+(.+?)\s+(?:to|as)\s+(.+?)$/i) ??
    raw.match(/^(.+?)\s*이름(?:을|을\s+)?\s*(.+?)(?:으로|로)\s*(?:변경|바꿔)(?:해)?\s*(?:줘|주세요)?$/)
  if (!match) return
  const name = match[2].trim().replace(/^["“](.+)["”]$/, '$1')
  if (/^(?:the )?(?:project|song|프로젝트|곡)$/i.test(match[1])) return [{ op: 'rename', name }]
  const t = single(targets(match[1].toLowerCase(), ctx))
  return [{ op: 'mix', track: t.id, name }]
}

export function mix(s: string, ctx: Context): PublicEdit[] | undefined {
  if (flag.test(s)) {
    const prop = /\b(?:un-?)?solo\b|솔로/.test(s) ? 'solo' : 'mute'
    const enabled = !/\b(?:un-?(?:mute|solo)|off)\b|해제|꺼/.test(s)
    return destinations(s.replace(flag, ' '), ctx).map((t) => ({ op: 'mix', track: t.id, [prop]: enabled }))
  }
  if (pan.test(s)) {
    const side = /\b(?:left|right|cent(?:er|re)|middle)\b|왼쪽|오른쪽|중앙|가운데/
    const amount = /([+-]?\d+(?:\.\d+)?)\s*%?/
    const body = compact(s.replace(pan, ' '))
    const masked = body.replace(/\btrack\s*#?\d+|\d+번|트랙\s*\d+|@channel\d+/g, (w) => ' '.repeat(w.length))
    const value = body.match(/([+-]?\d+(?:\.\d+)?)\s*%/) ?? masked.match(amount)
    const left = /\bleft\b|왼쪽/.test(s)
    const middle = /\b(?:cent(?:er|re)|middle)\b|중앙|가운데/.test(s)
    if (!value && !side.test(s)) throw new Error('Choose a pan position, such as “Pan Bass 30% left”.')
    const pct = middle ? 0 : Number(value?.[1] ?? 100) * (left ? -1 : 1)
    if (Math.abs(pct) > 100) throw new Error('Use a pan position between −100% and 100%.')
    const position = value?.index ?? 0
    const query = value ? body.slice(0, position) + ' ' + body.slice(position + value[0].length) : body
    return destinations(query.replace(side, ' '), ctx).map((t) => ({
      op: 'mix',
      track: t.id,
      pan: pct / 100,
    }))
  }
  const db = s.match(dbPattern)
  const fx = effectIn(s)
  if (punch.test(s)) {
    return destinations(s.replace(punch, ' '), ctx).flatMap((t): PublicEdit[] => [
      { op: 'effect', track: t.id, type: 'compressor', params: { Threshold: -24, Ratio: 6, Attack: 28 } },
      { op: 'effect', track: t.id, type: 'eq', params: { Low: 4, High: 3 } },
    ])
  }
  if (fx) {
    const query = s
      .replace(effects[fx], ' ')
      .replace(dbPattern, ' ')
      .replace(/\b(?:threshold|ceiling|effect|fx|plugin)\b|이펙트/g, ' ')
    return destinations(query, ctx).map((t) => {
      if (bypass.test(s)) {
        const inserts = t.fx.filter((f) => f.type === fx)
        if (inserts.length !== 1) throw new Error('Choose one matching effect in the ' + t.name + ' rack.')
        return { op: 'setEffect', track: t.id, effect: inserts[0].id, enabled: false }
      }
      if (db && fx !== 'limiter' && fx !== 'compressor')
        throw new Error('Choose the effect control in the rack.')
      const params: Record<string, number> | undefined =
        fx === 'limiter'
          ? { Ceiling: db ? Number(db[1]) : -1 }
          : fx === 'compressor' && db
            ? { Threshold: Number(db[1]) }
            : undefined
      return { op: 'effect', track: t.id, type: fx, ...(params ? { params } : {}) }
    })
  }
  if (db || louder.test(s) || quieter.test(s)) {
    const delta = quieter.test(s) ? -1 : louder.test(s) ? 1 : 0
    const level = (t: Channel) => {
      const value = Number(db?.[1] ?? 3)
      const gain = delta ? t.db + delta * Math.abs(value) : value
      if (gain < -60 || gain > 6) throw new Error('Use a gain between −60 and +6 dB.')
      return gain
    }
    return destinations(s.replace(dbPattern, ' '), ctx).map((t) => ({ op: 'mix', track: t.id, db: level(t) }))
  }
}
