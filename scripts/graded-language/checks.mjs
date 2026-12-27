import assert from 'node:assert/strict'
import { canonical } from '../graded-eval/references.mjs'
import { hash } from '../graded-batch/goals.mjs'

export const sentence = v => v.nl.replace(/[\[\]]/gu, '')
const words = s => canonical(s).replaceAll('ё', 'е').split(' ')
const has = (tokens, forms) =>
  forms
    .replaceAll('ё', 'е')
    .split(' ')
    .some(form =>
      form.endsWith('*')
        ? tokens.some(w => w.startsWith(form.slice(0, -1)))
        : tokens.includes(form)
    )
export function grammar(i, v, features) {
  const nl = sentence(v)
  const tags = features[hash(nl)]
  assert(Array.isArray(tags), 'Missing Dutch parse. Rebuild the snapshot.')
  const basic = i.step === 'A1.1'
  const denials = tags.filter(
    tag =>
      tag === 'agreement' ||
      !i.skills.includes(tag) ||
      (basic && tag !== 'plural')
  )
  if (/\b(?:hotel|tafel|kamer|restaurant) reservering(?:en)?\b/iu.test(nl))
    denials.push('compound-spelling')
  return denials
}

// The concept is selected before generation. A missing cue defers a synonym
// for review; a matching one alone can never approve a translation.
export function translations(i, v) {
  const bad = []
  const nl = words(sentence(v)),
    ru = words(v.ru),
    en = words(v.en)
  if (i.concept)
    for (const [lang, tokens] of Object.entries({ nl, ru, en }))
      if (!has(tokens, i.concept[lang])) bad.push('cue-' + lang)
  return [
    ...bad,
    ...consistency(nl, ru, en, v.en),
    ...specific(i, v, nl, ru, en),
  ]
}
function consistency(nl, ru, en, english) {
  const bad = []
  const neg = has(nl, 'geen niet nooit niemand niets')
  if (neg !== has(ru, 'не нет никогда никто никого ничего ни'))
    bad.push('polarity-ru')
  if (
    neg !==
    (has(en, 'not no never nobody nothing') || /n['’]t\b/iu.test(english))
  )
    bad.push('polarity-en')
  if (nl[0] === 'ik') {
    if (!has(en, 'i me')) bad.push('person-en')
    if (!has(ru, 'я мне меня мной мною')) bad.push('person-ru')
  }
  return bad
}
function specific(i, v, nl, ru, en) {
  const bad = []
  if (i.goal === 'wait' && /\bthe permission[.!?]*$/iu.test(v.en.trim()))
    bad.push('article-in-context')
  if (i.goal === 'received' && has(nl, 'wordt') && has(nl, 'ontvangen')) {
    if (has(ru, 'получается получаются')) bad.push('ru-calque')
    if (
      has(
        ru,
        'был была было были будет будут получен получена получено получены получил* принял* встретил* получат получит примут примет'
      )
    )
      bad.push('ru-tense')
    if (
      !/\b(?:is|gets) (?:\w+ )?(?:received|accepted|welcomed|greeted)\b/u.test(
        en.join(' ')
      )
    )
      bad.push('en-tense')
  }
  return bad
}
export function language({ i, v }, features) {
  return v ? [...grammar(i, v, features), ...translations(i, v)] : ['contract']
}
