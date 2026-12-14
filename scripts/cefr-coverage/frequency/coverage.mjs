// Exploratory coverage audit only. No Gemini predictions or lexical rows leave this process.
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { candidates } from '../external/select.mjs'
import { verifiedIndexes } from '../external/sources.mjs'
import { loadCorpus, lookup } from './rule.mjs'

export function nounCoverage(data, index) {
  const { primary, secondary } = candidates(data)
  const summary = {}
  for (const level of ['A2', 'B1', 'B2']) {
    const nouns = [...primary.values()].filter(
      x => x?.level === level && /^(de|het) [a-zà-ÿ]+( zn\.)?$/u.test(x.term)
    )
    summary[level] = {}
    for (const name of ['shared', 'outside']) {
      const rows = nouns.filter(x =>
        name === 'shared'
          ? secondary.get(x.lemma)?.pos === 'noun' &&
            secondary.get(x.lemma).level === level
          : !secondary.has(x.lemma)
      )
      const signals = rows.map(({ lemma }) =>
        lookup({ lemma, part_of_speech: 'noun' }, index)
      )
      summary[level][name] = {
        total: rows.length,
        supported: signals.filter(x => x.status === 'supported').length,
      }
    }
  }
  return summary
}
if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  assert.equal(process.argv[2], '--check-public-lists')
  const index = loadCorpus(process.argv[3])
  const data = await verifiedIndexes()
  console.log(JSON.stringify(nounCoverage(data, index), null, 2))
}
