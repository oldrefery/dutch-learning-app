import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { externalRun } from '../external/panel.mjs'
import { frequencyRun } from '../frequency/panel.mjs'
import { bandRun } from '../bands/panel.mjs'
import { candidates, digest, levels } from '../external/select.mjs'
import { verifiedIndexes } from '../external/sources.mjs'
const seed = 'nl-hybrid-20261214-v1'
export function selectHybrid(data) {
  return selectPanel(data, seed, ['B1', 'B2'], [])
}
export function selectPanel(data, seed, largeLevels, extraRuns, excluded = []) {
  const prior = new Set(
    [
      externalRun('context'),
      bandRun('bands-guard'),
      frequencyRun(),
      ...extraRuns,
    ].flatMap(run => run.groups.flat().map(x => x.meaning.lemma))
  )
  for (const lemma of excluded) prior.add(lemma)
  const { primary, secondary, pool, eligible } = candidates(data)
  const separate = [...primary.values()]
    .filter(
      x =>
        x &&
        eligible(x.lemma) &&
        !secondary.has(x.lemma) &&
        /^(de|het) [a-zà-ÿ]+( zn\.)?$/u.test(x.term)
    )
    .map(x => ({
      lemma: x.lemma,
      pos: 'noun',
      article: x.term.split(' ')[0],
      kardamone: x.level,
    }))
  const rank = x => digest([seed, x.lemma])
  const rows = []
  for (const level of levels) {
    const count = largeLevels.includes(level) ? 8 : 4
    for (const stratum of ['outside', 'noun', 'verb', 'adjective']) {
      const list =
        stratum === 'outside' ? separate : pool.filter(x => x.pos === stratum)
      const selected = list
        .filter(x => x.kardamone === level && !prior.has(x.lemma))
        .sort((a, b) => rank(a).localeCompare(rank(b), 'en'))
        .slice(0, count)
      assert.equal(selected.length, count)
      selected.forEach(({ lemma, pos, article }, i) =>
        rows.push({
          lemma,
          pos,
          article,
          kardamone: level,
          stratum,
          half: i % 2,
          control: stratum === 'noun' && i < (count === 4 ? 2 : 4),
        })
      )
    }
  }
  assert.equal(new Set(rows.map(x => x.lemma)).size, 96)
  return { seed, rows }
}
if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  assert.equal(process.argv[2], '--check-public-lists')
  console.log(JSON.stringify(selectHybrid(await verifiedIndexes()), null, 2))
}
