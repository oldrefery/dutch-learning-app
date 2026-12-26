import type { SpellingWord } from '../spelling-practice'

// Lexical anchors, in scene order. Pronouns and function words are covered
// by the reviewed construction. No text from the learner enters the bank.
const anchors: Record<string, [string, string, string]> = {
  be: ['thuis', 'blij', 'arts'],
  possession: ['hond', 'sleutel', 'idee'],
  agreement: ['hotel', 'buiten', 'vaak nacht'],
  'cat-article': ['zien', 'voeren', 'miauwen hard'],
  article: ['lezen', 'kopen', 'kosten tien euro'],
  spelling: ['brief', 'naam', 'graag poëzie'],
  listen: ['concert', 'interview', 'broer zee'],
  familiar: ['buurman', 'arts', 'zus'],
  children: ['spelen', 'twee', 'zien'],
  ending: ['huis', 'hond', 'kiezen boek'],
  fronting: ['thuis', 'zus', 'maandag alleen'],
  ask: ['krant', 'wanneer', 'graag'],
  absence: ['hebben', 'huren', ''],
  ability: ['zwemmen', 'koken', 'zus lezen'],
  telephone: ['moeder', 'dokter', 'klantenservice'],
  feeling: ['ziek', 'moe', 'veilig'],
  'read-past': ['brief', 'verhaal', 'vader menu'],
  motion: ['uur', 'school', 'huis markt'],
  before: ['bericht', 'lied', 'arts verslag'],
  promise: ['thuis', 'alleen', 'broer winkel'],
  reason: ['komen', 'school', 'spreken Frans'],
  would: ['graag', 'kind', 'arts graag'],
  passive: ['verslag', 'brief', 'lied'],
  count: ['drie', 'winkel', 'school zoeken zus geven zes'],
}
const gloss: Record<string, string> = {
  arts: 'врач|доктор|doctor|physician',
  idee: 'идея|idea',
  vaak: 'часто|often',
  nacht: 'ночь|night',
  miauwen: 'мяукать|meow|miaow',
  hard: 'громко|loud|loudly',
  kosten: 'стоить|cost',
  tien: 'десять|ten',
  euro: 'евро|euro',
  graag: 'охотно|с удовольствием|gladly|like to',
  poëzie: 'поэзия|poetry',
  broer: 'брат|brother',
  zee: 'море|sea',
  zus: 'сестра|sister',
  zien: 'видеть|see',
  kiezen: 'выбирать|выбрать|choose',
  boek: 'книга|book',
  maandag: 'понедельник|monday',
  alleen: 'один|одна|в одиночку|alone',
  lezen: 'читать|read',
  klantenservice: 'служба поддержки|служба поддержки клиентов|customer service',
  veilig: 'безопасный|безопасно|safe',
  vader: 'отец|папа|father|dad',
  menu: 'меню|menu',
  huis: 'дом|house|home',
  markt: 'рынок|market',
  verslag: 'отчёт|отчет|report',
  winkel: 'магазин|shop|store',
  spreken: 'говорить|speak',
  frans: 'французский|французский язык|french',
  lied: 'песня|song',
  team: 'команда|team',
  steun: 'поддержка|support',
}
type Card = Pick<
  SpellingWord,
  | 'dutch_lemma'
  | 'repetition_count'
  | 'translations'
  | 'dictionary_content_conflict'
>
const normal = (s: string) => s.normalize('NFC').trim().toLowerCase()
export function familiarLemmas(words: readonly Card[]) {
  const known = new Set<string>()
  for (const w of words) {
    if (w.dictionary_content_conflict || !((w.repetition_count ?? 0) > 0))
      continue
    const head = normal(w.dutch_lemma).replace(/^(de|het) /u, '')
    if (!Object.hasOwn(gloss, head)) continue
    const t = w.translations as { ru?: unknown; en?: unknown } | null
    const values = [t?.ru, t?.en].filter(
      v => v != null && (!Array.isArray(v) || v.length)
    )
    if (
      values.length &&
      values.every(
        v =>
          Array.isArray(v) &&
          typeof v[0] === 'string' &&
          gloss[head].split('|').includes(normal(v[0]).replace(/^to /u, ''))
      )
    )
      known.add(head)
  }
  return known
}
export function helpersFor(id: string, index: 0 | 1 | 2, known = false) {
  const terms = anchors[id]?.[index]
  return terms === undefined
    ? undefined
    : terms
        .split(' ')
        .filter(Boolean)
        .map(lemma => ({ lemma: normal(lemma), known }))
}
