import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { canonicalizeJson } from '../../../packages/domain/src/shared-dictionary.ts'
import { followupRun } from '../automatic/followup.mjs'
import { createPanels } from '../automatic/boundaries.mjs'
import { paired, anchored } from '../automatic/fresh.mjs'
import { previouslySeen } from '../review/packet.mjs'
import { frozenSeries } from '../automatic/series.mjs'

const seed = 'nl-prospective-20261214-v1'
export const levels = ['A1', 'A2', 'B1', 'B2']
export const digest = value =>
  createHash('sha256').update(canonicalizeJson(value)).digest('hex')
const rank = lemma =>
  createHash('sha256')
    .update(seed + ':' + lemma)
    .digest('hex')
const family = s =>
  s
    .toLowerCase()
    .normalize('NFC')
    .trim()
    .replace(/^(de|het|zich) /u, '')
const quotas = { noun: 10, verb: 6, adjective: 4 }
const tags = { noun: 'zn.', verb: 'ww.', adjective: 'bn.' }
function index(rows) {
  const map = new Map()
  for (const row of rows) {
    // Ambiguity across lists or parts of speech excludes a form altogether.
    map.set(row.lemma, map.has(row.lemma) ? null : row)
  }
  return map
}
export function candidates(data) {
  const prior = [
    ...createPanels().flat(),
    ...frozenSeries().flat(),
    ...paired('base').groups.flat(),
    ...paired('base', true).groups.flat(),
    ...followupRun('repeat').groups.flat(),
  ]
  const seen = new Set(prior.map(x => family(x.meaning.lemma)))
  const eligible = lemma =>
    /^[a-zà-ÿ]{3,24}$/.test(lemma) &&
    !previouslySeen(lemma) &&
    !seen.has(family(lemma)) &&
    !new RegExp('\\b' + lemma + '\\b', 'i').test(anchored)
  const { primary, secondary, pool } = referenceRows(data, eligible)
  return { pool, secondary, primary, eligible }
}

// Coverage audits include previously tested headwords. Evaluation panels still
// pass their original exclusion rules above.
export function referenceRows(
  data,
  eligible = lemma => /^[a-zà-ÿ]{3,24}$/.test(lemma)
) {
  const secondary = index(
    [...levels, 'C1'].flatMap(level =>
      data['c-' + level.toLowerCase()].map(([lemma, pos]) => ({
        lemma,
        pos,
        level,
      }))
    )
  )
  const primary = index(
    levels.flatMap(level =>
      data['k-' + level.toLowerCase()].map(term => ({
        term,
        level,
        lemma: term.replace(/^(de|het) /, '').replace(/ (bn|ww|bw|zn)\.$/, ''),
      }))
    )
  )
  const pool = []
  for (const [lemma, row] of primary) {
    const pos = secondary.get(lemma)?.pos
    if (!row || !Object.hasOwn(quotas, pos) || !eligible(lemma)) continue
    const article = row.term.match(/^(de|het) /)?.[1] ?? null
    if ((pos === 'noun') !== !!article) continue
    const form = [article, lemma].filter(Boolean).join(' ')
    if (row.term !== form && row.term !== form + ' ' + tags[pos]) continue
    pool.push({
      lemma,
      pos,
      article,
      kardamone: row.level,
      cefrNl: secondary.get(lemma).level,
    })
  }
  return { pool, secondary, primary }
}
export function select(data) {
  const { pool, secondary, primary, eligible } = candidates(data)
  const byRank = (a, b) => rank(a.lemma).localeCompare(rank(b.lemma), 'en')
  const rows = []
  for (const level of levels)
    for (const [pos, count] of Object.entries(quotas)) {
      const selected = pool
        .filter(x => x.kardamone === level && x.pos === pos)
        .sort(byRank)
        .slice(0, count)
      assert.equal(selected.length, count)
      rows.push(...selected)
    }
  const upper = [...secondary.values()]
    .filter(
      x =>
        x?.level === 'C1' &&
        Object.hasOwn(quotas, x.pos) &&
        eligible(x.lemma) &&
        !primary.has(x.lemma)
    )
    .sort(byRank)
    .slice(0, 8)
  assert.equal(upper.length, 8)
  return {
    seed,
    rows,
    upper: upper.map(({ lemma, pos, level }) => ({
      lemma,
      pos,
      cefrNl: level,
    })),
  }
}
export const files = [
  ...levels.map(l => 'k-' + l.toLowerCase()),
  ...[...levels, 'C1'].map(l => 'c-' + l.toLowerCase()),
]
export function snapshot(dir) {
  const read = name =>
    JSON.parse(readFileSync(join(dir, name + '.json'), 'utf8'))
  const data = Object.fromEntries(files.map(k => [k, read(k)]))
  const pages = read('pages')
  for (const name of files) {
    assert.equal(pages.pages[name].count, data[name].length)
    pages.pages[name].headwords = digest(data[name])
  }
  return { ...select(data), sources: pages }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  console.log(JSON.stringify(snapshot(process.argv[2]), null, 2))
