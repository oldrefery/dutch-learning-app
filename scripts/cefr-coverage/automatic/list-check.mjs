// Optional research cross-check only. Never copy the lists into product data
// or revise the frozen expected levels after seeing a prediction.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { boundaryRun } from './boundaries.mjs'
import { followupRun } from './followup.mjs'
import { readPart } from './report.mjs'

const levels = ['A1', 'A2', 'B1', 'B2']
const tags = { verb: 'ww.', noun: 'zn.', adjective: 'bn.', adverb: 'bw.' }
const normalize = s =>
  s.normalize('NFC').trim().toLowerCase().replace(/\s+/gu, ' ')

export function lookup(meaning, lists) {
  const { article, lemma, part_of_speech: pos } = meaning
  const tag = tags[pos]
  if (!tag || (pos === 'noun' && !article)) return null
  const term = normalize([article, lemma].filter(Boolean).join(' '))
  const hits = levels.filter(
    level => lists[level].has(term) || lists[level].has(term + ' ' + tag)
  )
  return hits.length === 1 ? hits[0] : null
}

async function download() {
  const lists = {}
  for (const level of levels) {
    const url =
      'https://kardamone.eu/nl/woordenschat/nederlands/' + level.toLowerCase()
    const response = await fetch(url, {
      redirect: 'error',
      signal: AbortSignal.timeout(20000),
    })
    assert.ok(response.ok)
    const html = await response.text()
    assert.ok(html.includes('niveau ' + level))
    const entries = [...html.matchAll(/<li id="w-\d+"[^>]*>([\s\S]*?)<\/li>/gu)]
    lists[level] = new Set(
      entries.map(x =>
        normalize(x[1].replace(/<[^>]+>/gu, '').replaceAll('&nbsp;', ' '))
      )
    )
    assert.ok(lists[level].size > 500, 'Unexpected vocabulary page')
  }
  return lists
}

function count(rows) {
  const disagreements = rows.filter(x => x.previous !== x.expected)
  return {
    matched: rows.length,
    codex: rows.filter(x => x.expected === x.list).length,
    previous: rows.filter(x => x.previous === x.list).length,
    candidate: rows.filter(x => x.candidate === x.list).length,
    disagreements: disagreements.length,
    listSupportsPrevious: disagreements.filter(x => x.previous === x.list)
      .length,
    listSupportsCodex: disagreements.filter(x => x.expected === x.list).length,
  }
}
export function checkLists(dir, lists) {
  const rows = []
  for (const [build, profiles] of [
    [boundaryRun, ['reference', 'contrast']],
    [followupRun, ['repeat', 'extended']],
  ]) {
    const runs = profiles.map(profile => {
      const { groups, hash } = build(profile)
      return groups.flatMap((group, i) =>
        readPart(join(dir, profile), i, group, hash)
      )
    })
    for (const [i, item] of build(profiles[0]).groups.flat().entries()) {
      if (!item.expected || item.split === 'stress') continue
      const list = lookup(item.meaning, lists)
      if (!list) continue
      rows.push({
        list,
        expected: item.expected,
        previous: runs[0][i].level,
        candidate: runs[1][i].level,
        series: profiles[1],
      })
    }
  }
  return {
    source: 'https://kardamone.eu/nl/woordenschat/nederlands/',
    qualified: false,
    kind: 'exploratory-lemma-only',
    inputs: 64,
    total: count(rows),
    bySeries: Object.fromEntries(
      ['contrast', 'extended'].map(name => [
        name,
        count(rows.filter(x => x.series === name)),
      ])
    ),
    byOriginalLevel: Object.fromEntries(
      ['A2', 'B1', 'B2', 'C1'].map(level => [
        level,
        count(rows.filter(x => x.expected === level)),
      ])
    ),
  }
}
if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  assert.ok(process.argv[2] && process.argv[3] === '--fetch-public-lists')
  console.log(
    JSON.stringify(checkLists(process.argv[2], await download()), null, 2)
  )
}
