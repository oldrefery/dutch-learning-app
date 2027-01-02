import { fronted, wordsFor } from './situations.mjs'
import { patterns } from './targets.mjs'
import { functionWords, prepositions, vocab, finite } from './lexicon.mjs'
const roles = ['lesson', 'independent', 'transfer']
const tidy = s =>
  s
    .normalize('NFC')
    .trim()
    .toLowerCase()
    .replace(/\s+/gu, ' ')
    .replace(/[.!?…]+$/u, '')
    .trim()
function ensure(ok, code) {
  if (!ok) throw Error(code)
}
// Match complete frames. Wildcards are bounded by the sentence length and
// cannot cross a fixed anchor. Two possible alignments make the gap unsafe.
function align(frame, tokens) {
  const rules = frame.split(' ')
  const fits = []
  function visit(i, j, prompt, answers) {
    if (i === rules.length) {
      if (j === tokens.length) fits.push({ prompt, answers })
      return
    }
    const r = rules[i]
    if (r === '*') {
      for (let k = j; k <= tokens.length; k++)
        visit(i + 1, k, [...prompt, ...tokens.slice(j, k)], answers)
    } else if (r.startsWith('[')) {
      const options = r.slice(1, -1).split('/')
      for (const value of options) {
        const end = j + 1
        if (tokens[j] === value)
          visit(
            i + 1,
            end,
            [...prompt, '___'],
            answers.flatMap(a => options.map(v => [...a, v]))
          )
      }
    } else if (tokens[j] === r) visit(i + 1, j + 1, [...prompt, r], answers)
  }
  visit(0, 0, [], [[]])
  ensure(fits.length === 1, 'frame')
  return fits[0]
}
function slots(w, tokens, i) {
  const frames = patterns(w)
  if (frames) return align(frames[i], tokens)
  const index = tokens.indexOf(w.lemma)
  ensure(index >= 0 && index === tokens.lastIndexOf(w.lemma), 'sense')
  const noun = w.group === 'noun'
  const at = noun ? index - 1 : index
  const answer = noun ? w.article : w.lemma
  ensure(tokens[at] === answer, 'article')
  return { prompt: tokens.with(at, '___'), answers: [[answer]] }
}
export const filled = (s, tuple) =>
  tuple.reduce((p, k) => p.replace('___', k), s.prompt)
function copy(w, lang, answers, subject) {
  const ru = lang === 'ru'
  const noun = w.group === 'noun'
  if (noun) {
    const pair = w.article + ' ' + w.lemma
    return ru
      ? [
          'Вставьте определённый артикль de или het.',
          'Запомните существительное с определённым артиклем «' + pair + '».',
        ]
      : [
          'Fill in the definite article de or het.',
          'Learn the noun with its definite article “' + pair + '”.',
        ]
  }
  const tuple = answers[0],
    pair = tuple.length === 2
  const form = answers.map(a => a.join(' … ')).join(' / ')
  const letters = tuple
    .map((s, i) =>
      [
        ...new Set(
          answers.map(a =>
            a[i]
              .split(' ')
              .map(word => word[0] + '·' + word.length)
              .join(' ')
          )
        ),
      ].join('/')
    )
    .join(' | ')
  if (w.group === 'modifier')
    return ru
      ? [
          'Вставьте слово по переводу. Первая буква и длина — ' + letters + '.',
          'Здесь «' + w.lemma + '» означает «' + w.ru + '».',
        ]
      : [
          'Complete the translation. First letter and length — ' +
            letters +
            '.',
          'Here “' + w.lemma + '” means “' + w.en + '”.',
        ]
  const generic = ru ? 'Настоящее время. ' : 'Present tense. '
  const rule = ru
    ? 'Первая буква и длина каждого слова — '
    : 'First letter and length of each word — '
  const count = pair ? (ru ? 'Два пропуска. ' : 'Two gaps. ') : ''
  const why = ru
    ? 'С «' + subject + '» используем «' + form + '». '
    : 'With “' + subject + '” use “' + form + '”. '
  const note = usage(w, ru)
  return [generic + count + rule + letters + '.', why + note]
}
const weak = new Set([...functionWords, ...prepositions, 'zich'])
function checkText(s, stop) {
  ensure(
    typeof s?.nl === 'string' &&
      /^\p{Lu}\p{L}*( \p{L}+){3,9}[.?]$/u.test(s.nl) &&
      s.nl.endsWith(stop),
    'format'
  )
  for (const lang of ['ru', 'en']) {
    const v = s[lang]
    ensure(
      typeof v === 'string' &&
        v.length <= 200 &&
        !/[<>_\p{C}]|:\/\//u.test(v) &&
        (lang === 'ru'
          ? /[а-яё]/iu.test(v) && !/[a-z]/iu.test(v)
          : /[a-z]/i.test(v) && !/[а-яё]/iu.test(v)),
      'language'
    )
  }
}
function skills(w, prompt, answers, inversion, question) {
  const visible = prompt.filter(t => t !== '___')
  ensure(
    !visible.some(t => answers.some(a => a.includes(t))) || w.group === 'noun',
    'leak'
  )
  const hasPrep = !!w.prep || visible.some(t => prepositions.includes(t))
  const reflexive = w.lemma.startsWith('zich ')
  return [
    'present',
    'articles',
    ...(inversion ? ['inversion'] : []),
    ...(question ? ['question'] : []),
    ...(hasPrep ? ['prepositions'] : []),
    ...(w.prefix ? ['separable'] : []),
    ...(reflexive ? ['reflexive'] : []),
  ]
}
function vocabulary(w, tokens, prompt, i) {
  const fr = patterns(w)?.[i]
  const fixed =
    fr?.split(' ').filter(k => k !== '*' && !k.startsWith('[')) ?? []
  const { nouns, verbs } = vocab(w.step === 'A1.1')
  const finiteAt = fr
    ? -1
    : [
          'de',
          'het',
          'een',
          'mijn',
          'onze',
          'zijn',
          'haar',
          'jouw',
          'uw',
          'hun',
          'dit',
          'deze',
          'die',
        ].includes(tokens[0])
      ? 2
      : 1
  if (!fr)
    ensure(
      verbs.flat().includes(tokens[finiteAt]) ||
        'ben bent is zijn heb heeft hebt hebben'
          .split(' ')
          .includes(tokens[finiteAt]),
      'finite'
    )
  const helpers = [
    ...new Set(
      prompt.flatMap((t, j) => {
        if (t === '___') return []
        const root = j === finiteAt ? finite.get(t) : null
        ensure(
          root ||
            weak.has(t) ||
            fixed.includes(t) ||
            nouns.includes(t) ||
            wordsFor(w).includes(t) ||
            t === w.lemma,
          'vocabulary'
        )
        return [root ?? t]
      })
    ),
  ]
  const signature = helpers.filter(
    t => !weak.has(t) && !fixed.includes(t) && t !== w.lemma
  )
  ensure(signature.length, 'context')
  return { helpers, signature }
}
function scene(w, s, i) {
  const inversion = fronted(w) && i > 0
  const question = inversion && i === 1
  const stop = question ? '?' : '.'
  checkText(s, stop)
  const tokens = tidy(s.nl).split(' ')
  const { prompt, answers } = slots(w, tokens, i)
  if (inversion) {
    const first = prompt.indexOf('___')
    ensure(
      question
        ? first === 0
        : first >= 2 && first <= 4 && prepositions.includes(prompt[0]),
      'front'
    )
  }
  if (w.situations && w.prep) {
    const pos = tokens.indexOf(w.prep)
    ensure(pos >= 0 && pos < tokens.length - 1, 'complement')
  }
  const requires = skills(w, prompt, answers, inversion, question)
  const { helpers, signature } = vocabulary(w, tokens, prompt, i)
  const line = prompt.join(' ') + stop
  const item = {
    role: roles[i],
    id: roles[i],
    format: 'word',
    requires,
    helpers,
    answers,
    options: [],
    prompt: line[0].toUpperCase() + line.slice(1),
  }
  ensure(
    answers.some(a => tidy(filled(item, a)) === tidy(s.nl)),
    'roundtrip'
  )
  function localize(lang) {
    const [instruction, why] = copy(
      w,
      lang,
      answers,
      inversion ? ['ik', 'hij', 'wij'][i] : tokens[0]
    )
    return { ...item, instruction, why, cue: s[lang].trim() }
  }
  return { signature, ru: localize('ru'), en: localize('en') }
}
export function compile(w, data) {
  ensure(Array.isArray(data?.stories) && data.stories.length === 3, 'structure')
  const rows = data.stories.map((s, i) => scene(w, s, i))
  for (const [i, row] of rows.entries()) {
    for (const prev of rows.slice(0, i)) {
      const common = prev.signature.filter(t =>
        row.signature.includes(t)
      ).length
      ensure(
        common / Math.max(prev.signature.length, row.signature.length) < 0.75,
        'repeat'
      )
      ensure(
        ['ru', 'en'].every(
          lang => tidy(prev[lang].cue) !== tidy(row[lang].cue)
        ),
        'repeat'
      )
    }
  }
  return { ru: rows.map(r => r.ru), en: rows.map(r => r.en) }
}

function usage(w, ru) {
  return w.prep
    ? (ru
        ? 'Предлог в этом значении — '
        : 'The preposition in this sense is ') +
        w.prep +
        '.'
    : w.prefix
      ? ru
        ? 'Отделяемая часть «' + w.prefix + '» стоит в конце.'
        : 'The particle “' + w.prefix + '” goes at the end.'
      : (ru ? 'Словарная форма — ' : 'Dictionary form — ') + w.lemma + '.'
}
