import assert from 'node:assert/strict'
import {
  published,
  prepositionCatalog,
  presentBank,
  grammarPractice,
  starterScope,
} from '../exercise-coverage/domain.mjs'
import { paradigms } from '../grammar-bank/forms.mjs'
import { check, outputs } from '../grammar-bank/review.mjs'
import { cases, controls, index, pin, verify, version } from './references.mjs'
import {
  acceptance,
  admission,
  candidate,
  corrupt,
  differences,
} from './checks.mjs'
import { getVerdict } from './probe-review.mjs'

const pins = new Map(
  outputs().registry.map(r => [
    r.edition,
    pin({ ...r, content_sha256: r.content_hash }),
  ])
)
const ordinary = published.flatMap(e =>
  e.tasks.slice(0, 2).map((scene, i) => ({
    source: 'grammar',
    lemma: e.pin.lemma,
    revision: pins.get(e.edition),
    phase: i ? 'independent' : 'lesson',
    edition: e.edition,
    ...scene,
  }))
)
for (const g of presentBank) {
  for (const [i, [prompt]] of [g.learn, g.repeat].entries())
    ordinary.push({
      source: 'present',
      lemma: g.head,
      phase: i ? 'repeat' : 'learn',
      prompt,
      answers: [[g.answer]],
    })
}
for (const g of prepositionCatalog) {
  if (!g.verb) continue
  for (const [, prompt] of g.examples)
    ordinary.push({
      source: 'preposition',
      lemma: g.verb,
      phase: 'example',
      prompt,
      answers: [[g.answer]],
    })
}
function score(c, q) {
  if (!q) return null
  const { forms, negative, ok } = acceptance(q, c)
  return { ok, valid: forms.map(t => t.every(Boolean)), invalid: negative }
}
export function coverage(c) {
  const rows = ordinary.filter(
    q =>
      q.lemma === c.lemma &&
      q.prompt === c.prompt &&
      (!q.revision || q.revision === c.revision)
  )
  const existing = rows.map(q => {
    const starter =
      q.source === 'grammar'
        ? grammarPractice(starterScope, [q.edition], [], q.phase).length > 0
        : null
    return { source: q.source, phase: q.phase, starter, ...score(c, q) }
  })
  // Only independently attested forms in the existing morphology table.
  // Feed the masked prompt and requested form, never the expected answer.
  const template = c.form === '-' ? null : paradigms[c.lemma]?.[c.form]
  const result = template
    ? score(c, {
        prompt: c.prompt,
        answers: template.split('|').map(v => v.split(' ')),
      })
    : null
  return { existing, template: result }
}
// Count each reference once. All matching sources must handle every variant.
export function combine(existing) {
  if (!existing.length) return null
  return {
    ok: existing.every(r => r.ok),
    valid: existing[0].valid.map((_, i) => existing.every(r => r.valid[i])),
    invalid: existing[0].invalid.map((_, i) =>
      existing.some(r => r.invalid[i])
    ),
  }
}
function performance(rows) {
  const available = rows.filter(Boolean)
  if (!available.length) return null
  const valid = available.flatMap(v => v.valid)
  const invalid = available.flatMap(v => v.invalid)
  return {
    covered: available.length,
    passed: available.filter(v => v.ok).length,
    valid: valid.length,
    rejectedValid: valid.filter(x => !x).length,
    invalid: invalid.length,
    acceptedInvalid: invalid.filter(Boolean).length,
  }
}
function summarize(rows) {
  const old = rows.map(x => combine(x.existing))
  const templates = rows.map(x => x.template)
  const paired = rows.filter(x => x.existing.length && x.template)
  return {
    total: rows.length,
    reuse: performance(old),
    template: performance(templates),
    paired: paired.length
      ? {
          reuse: performance(paired.map(x => combine(x.existing))),
          template: performance(paired.map(x => x.template)),
        }
      : null,
    missing: rows.filter(x => !x.existing.length && !x.template).length,
    scopeViolations: rows.filter(
      x => !x.c.starter && x.existing.some(q => q.starter)
    ).length,
  }
}
function breakdown(rows, field) {
  return Object.fromEntries(
    [...new Set(rows.map(r => r.c[field]))].map(k => [
      k,
      summarize(rows.filter(r => r.c[field] === k)),
    ])
  )
}
export function evaluate() {
  verify()
  check()
  const rows = cases.map(c => ({
    c,
    ...coverage(c),
    ru: admission(c, 'ru'),
    en: admission(c, 'en'),
    flags: differences(c, candidate(c)),
  }))
  const challenges = controls.map(m => ({
    expected: m.expected,
    detected: differences(index.get(m.id), corrupt(m)).includes(m.expected),
  }))
  const failures = rows.filter(x => !x.ru.ok || !x.en.ok || x.flags.length)
  return {
    version,
    total: summarize(rows),
    split: breakdown(rows, 'split'),
    group: breakdown(rows, 'group'),
    step: breakdown(rows, 'step'),
    coveredBy: {
      reuse: rows.filter(x => x.existing.length).map(x => x.c.id),
      template: rows.filter(x => x.template).map(x => x.c.id),
    },
    publicReferences: cases.filter(c => c.revision !== '-').length,
    uniqueRevisions: new Set(cases.map(c => c.revision).filter(s => s !== '-'))
      .size,
    projections: rows.length * 2,
    testedTuples: cases.reduce((n, c) => n + c.answers.length, 0),
    starterAllowed: cases.filter(c => c.starter).length,
    beginnerTraps: cases.filter(c => c.group === 'T' && !c.starter).length,
    referenceFailures: failures.map(x => x.c.id),
    failuresBy: {
      reuse: rows.filter(x => x.existing.some(q => !q.ok)).map(x => x.c.id),
      template: rows.filter(x => x.template?.ok === false).map(x => x.c.id),
    },
    unrecognized: rows
      .filter(x => x.existing.some(q => !q.ok) || x.template?.ok === false)
      .map(x => x.c.id),
    defects: Object.fromEntries(
      [...new Set(challenges.map(d => d.expected))].map(k => {
        const group = challenges.filter(x => x.expected === k)
        return [
          k,
          { found: group.filter(x => x.detected).length, total: group.length },
        ]
      })
    ),
    missed: challenges.filter(d => !d.detected).length,
    live: getVerdict(),
  }
}
if (import.meta.main) {
  const result = evaluate()
  console.log(JSON.stringify(result, null, 2))
  assert.equal(result.missed, 0)
  assert.deepEqual(result.referenceFailures, [])
  assert.equal(result.total.scopeViolations, 0)
}
