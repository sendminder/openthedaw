import { instruments, type Instrument, type Mood } from '../project'

export const words: Record<Instrument, RegExp> = {
  drums: /\b(?:drums?|beats?|percussion|groove)\b|드럼|비트|리듬/,
  bass: /\bbass(?:line)?\b|베이스/,
  keys: /\b(?:keys?|piano|rhodes|chords?)\b|피아노|건반|코드/,
  lead: /\b(?:leads?|melody|melodic|pluck)\b|리드|멜로디/,
  pad: /\b(?:pads?|ambient|atmosphere|strings)\b|패드|공간감|스트링/,
}

export const fold = (text: string) =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .replaceAll('−', '-')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .trim()
    .replace(/\s+/g, ' ')

// Correct a deliberately bounded vocabulary. In particular, never use edit
// distance to guess which channel the user wants to delete.
const corrections: Record<string, string> = {
  trak: 'track',
  trck: 'track',
  trk: 'track',
  trac: 'track',
  tarck: 'track',
  trackk: 'track',
  trakc: 'track',
  trcak: 'track',
  traks: 'tracks',
  trcks: 'tracks',
  trks: 'tracks',
  trackes: 'tracks',
  tarcks: 'tracks',
  trakcs: 'tracks',
  mergee: 'merge',
  merg: 'merge',
  megre: 'merge',
  mrege: 'merge',
  murge: 'merge',
  marge: 'merge',
  merage: 'merge',
  remve: 'remove',
  remvoe: 'remove',
  remova: 'remove',
  remoove: 'remove',
  reomve: 'remove',
  delte: 'delete',
  delet: 'delete',
  funckey: 'funky',
  funcky: 'funky',
  funkey: 'funky',
  funkky: 'funky',
  funki: 'funky',
  funck: 'funk',
  funckyier: 'funkier',
  funkeyer: 'funkier',
  fuky: 'funky',
}
export function normalize(text: string) {
  return fold(text)
    .replace(/[.!?。！？]+$/, '')
    .replace(/"[^"]*"|\b[a-z]+\b/g, (w) => (Object.hasOwn(corrections, w) ? corrections[w] : w))
    .replace(/^(?:hey[, ]+)?(?:(?:would|can|could) you (?:please )?|please |let's |pls |좀 |혹시 )/, '')
    .replace(/(?:,? (?:please|pls|thanks)|\s*(?:해\s*)?(?:주세요|줘요?|주라|주시겠어|주시겠어요))$/, '')
    .trim()
}
export const compact = (s: string) => s.replace(/\s+/g, ' ').trim()
export const numberIn = (match: RegExpMatchArray | null, fallback: number) =>
  Number(match?.slice(1).find(Boolean) ?? fallback)

export const kindsIn = (text: string) => instruments.filter((k) => words[k].test(text))
export const funk =
  /\b(?:funk(?:y|ier|iest)?|groov(?:y|ier))\b|(?:펑키|훵키|펑크|그루브|그루비|훵크)(?:한|하게|있게|있도록|감|를|스럽게)?/
export const moods: Record<Mood, RegExp> = {
  dreamy:
    /\b(?:dreamy|dreamier|dream|soft|airy|chill|chilled)\b|몽환(?:적인|적으로)?|잔잔(?:하게|한)?|차분(?:하게|한)?|부드(?:럽게|러운)?/,
  dark: /\b(?:dark|darker|moody|moodier)\b|어두(?:운|워)?|어둡게/,
  bright: /\b(?:bright|brighter|energy|energetic|upbeat)\b|밝(?:게|은)?|신나(?:게|는)?|강렬(?:한|하게)?/,
  warm: /\b(?:warm|warmer)\b|따뜻(?:한|하게)?/,
}
export const moodIn = (text: string) => (Object.keys(moods) as Mood[]).find((key) => moods[key].test(text))
export const trackNoun = /\btracks?(?=\b|#|\d)|트랙(?:들)?|트렉(?:들)?/
export const clipNoun = /\b(?:clips?|patterns?|regions?)\b|클립|패턴/
export const busNoun = /\b(?:bus|buses|busses)\b|버스/
export const placement =
  /(?:\b(?:at|from|to|starting(?:\s+at)?)\s+bar\s*#?)(\d+)|(\d+)\s*마디\s*(?:부터|에서|에|로)/
export const barCount = /(\d+)\s*(?:bars?\b|마디)/
export const creation = /\b(?:add|compose|generate|create|write|new|insert|build)\b|추가|생성|작곡|만들어?/
export const mergeVerb =
  /\b(?:merge|combine|join|consolidate|bounce|flatten)\b|합쳐|합치기|병합|합해|합쳐서|통합|바운스/
export const removeVerb =
  /\b(?:remove|delete|erase|del|discard|get rid of|take out)\b|삭제|제거|지워|지우기|없애|빼줘?|빼기/
export const duplicateVerb = /\b(?:duplicate|copy|clone|double)\b|복제|복사/
export const moveVerb = /\b(?:move|shift|relocate)\b|옮겨|이동/
export const tempoPattern = /(\d+(?:\.\d+)?)\s*bpm\b|(?:\bbpm|\btempo|템포)\s*(?:to\s*)?(\d+(?:\.\d+)?)/
export const dbPattern = /([+-]?\d+(?:\.\d+)?)\s*db\b/

export function removeAll(s: string, r: RegExp) {
  return s.replace(new RegExp(r.source, 'g'), ' ')
}
