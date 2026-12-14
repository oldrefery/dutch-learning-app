import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { readPart } from '../automatic/report.mjs'
import { bandWorker } from '../bands/panel.mjs'
import { profiles, contextRun } from './panel.mjs'
import { byKind, checked, compare } from './report.mjs'
import { evidenceProfile, evidenceRun } from './evidence.mjs'

const [base, strict] = profiles.slice(0, 2).map(contextRun)
const experiment = evidenceRun()

function signal(row) {
  if (row?.agreement === 'consistent' && row.outcome === 'estimated')
    return 'support'
  if (row?.outcome !== 'unknown') return 'invalid'
  if (row.agreement === 'uncertain') return 'unclear'
  return row.agreement === 'conflict' ? 'conflict' : 'invalid'
}
// Never let a refusal caused by an error or missing metadata count as neutral.
export function permits(results) {
  const votes = results.map(signal)
  return (
    votes.includes('support') &&
    votes.every(x => x === 'support' || x === 'unclear')
  )
}
export function explore(first, second, examples) {
  const a = checked(base, first),
    b = checked(strict, second),
    c = checked(experiment, examples)
  const sentences = experiment.groups.flat().map(({ id, kind, meaning }) => {
    const vote = signal(c.index.get(id))
    return {
      kind,
      lemma: meaning.lemma,
      support: vote === 'support',
      unclear: vote === 'unclear',
      conflict: vote === 'conflict',
      invalid: vote === 'invalid',
    }
  })
  const items = strict.groups.flat()
  const rows = compare(items, a.index, b.index, c.index, permits)
  const unanimous = compare(items, a.index, b.index, c.index, set =>
    set.every(x => signal(x) === 'support')
  )
  const paired = rows.map((row, i) => ({
    ...row,
    unanimous: unanimous[i].after,
  }))
  const deviations = paired.filter(
    x => ['single', 'double', 'mixed'].includes(x.kind) !== x.after
  )
  return {
    qualified: false,
    exploratory: true,
    run: c.stats,
    complete:
      [a, b, c].every(x => x.stats.complete) && !sentences.some(x => x.invalid),
    examples: byKind(sentences, ['support', 'unclear', 'conflict', 'invalid']),
    cards: byKind(paired, ['before', 'unanimous', 'after']),
    deviations,
    changed: paired
      .filter(x => x.after !== x.unanimous)
      .map(({ kind, lemma }) => ({ kind, lemma })),
    ambiguousAccepted: sentences
      .filter(x => x.kind === 'short' && x.support)
      .map(x => x.lemma),
  }
}
export function evidenceReport(dir) {
  const read = (name, run) =>
    run.groups.flatMap((group, i) =>
      readPart(join(dir, name), i, group, run.hash, bandWorker)
    )
  return explore(
    read(profiles[0], base),
    read(profiles[1], strict),
    read(evidenceProfile, experiment)
  )
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  console.log(JSON.stringify(evidenceReport(process.argv[2]), null, 2))
