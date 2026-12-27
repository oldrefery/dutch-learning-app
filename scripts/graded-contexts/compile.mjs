import { safeDraft } from '../graded-batch/pipeline.mjs'
import { canonical, fill } from '../graded-eval/references.mjs'
import { visible } from '../graded-batch/requests.mjs'

// Preserve original offsets, capitalization and punctuation. Never cut into
// a compound, guess which duplicate to hide or leave the answer in the stem.
export function mark(nl, key, anchor = []) {
  if (
    typeof nl !== 'string' ||
    /[\[\]_]/u.test(nl) ||
    ![1, 2].includes(key.length)
  )
    return null
  const tokens = [
    ...nl.matchAll(/[\p{L}\p{M}\p{N}]+(?:[-’'\p{Pd}][\p{L}\p{M}\p{N}]+)*/gu),
  ]
  const is = (m, w) => m[0].normalize('NFC').toLowerCase() === w
  if (anchor.length && !tokens.some(m => anchor.some(w => is(m, w))))
    return null
  let cursor = 0
  let line = ''
  for (const word of key) {
    const matches = tokens.filter(m => is(m, word))
    if (matches.length !== 1 || matches[0].index < cursor) return null
    const [m] = matches
    line += nl.slice(cursor, m.index) + '[' + m[0] + ']'
    cursor = m.index + m[0].length
  }
  return line + nl.slice(cursor)
}
export function compile(i, value) {
  if (
    !value ||
    Object.keys(value).sort().join() !== 'en,nl,ru' ||
    !Object.values(value).every(
      s => typeof s === 'string' && !/[\[\]_]/u.test(s)
    )
  )
    return null
  const nl = mark(value.nl, i.key, i.anchor)
  if (!nl) return null
  const v = {
    ...value,
    nl,
    whyRu: i.whyRu,
    whyEn: i.whyEn,
    wrong: i.bad.join(' '),
    alternatives: i.alternatives,
    extraSkills: [],
  }
  if (!safeDraft(v)) return null
  const { prompt, lemma } = visible(i, v, 'ru')
  const visibleWords = canonical(prompt + ' ' + (lemma ?? '')).split(' ')
  if (
    [i.key.join(' '), ...i.alternatives].some(a =>
      a.split(' ').every(w => visibleWords.includes(w))
    )
  )
    return null
  if (canonical(fill(prompt, i.key)) !== canonical(value.nl)) return null
  return v
}

// Assess complete tuples, never the Cartesian product of per-gap forms.
// A grammatical alternative missing from the contract must block this edition.
export function classify(i, text) {
  const t = canonical(text)
  if ([i.key.join(' '), ...i.alternatives].some(a => canonical(a) === t))
    return 'accepted'
  if (canonical(i.bad.join(' ')) === t) return 'distractor'
  return 'unknown'
}
export function suggestions(r) {
  const entries = new Map()
  for (const lang of ['ru', 'en']) {
    for (const text of r[lang]?.alternatives ?? []) {
      const key = canonical(text)
      if (!entries.has(key))
        entries.set(key, { text, kind: classify(r.i, text) })
    }
  }
  return [...entries.values()]
}
