import assert from 'node:assert/strict'
import { contrast } from './requests.mjs'
import { outcomes, drafts } from './pipeline.mjs'
import { amendments } from './editorial.mjs'
import { hash } from './goals.mjs'

export const controls = [
  ['Jij werkt in een hotel.', 'Hij werkt in een bakkerij.', 'repeat'],
  ['Ik heb een uur gefietst.', 'Ik heb twee uur gefietst.', 'repeat'],
  ['Ik wacht op de bus.', 'Ik wacht op de trein.', 'repeat'],
  ['Ik bel mijn moeder op.', 'Ik bel mijn vader op.', 'repeat'],
  ['De kinderen spelen.', 'De kinderen spelen!', 'repeat'],
  [
    'Ik koop brood bij de bakker.',
    'Zij koopt brood bij de supermarkt.',
    'repeat',
  ],
  [
    'Ik schrijf mijn naam op het formulier.',
    'De journalist schrijft over het ongeluk.',
    'distinct',
  ],
  [
    'Hij wacht op de tram.',
    'Het publiek wacht op het begin van de voorstelling.',
    'distinct',
  ],
  [
    'Ik fiets elke dag naar kantoor.',
    'Zij fietst voor het goede doel.',
    'distinct',
  ],
  ['Hij werkt in de bouw.', 'De medicatie werkt al.', 'distinct'],
  [
    'Zij belt de huisarts op voor advies.',
    'Ik bel je op om je te feliciteren.',
    'distinct',
  ],
  ['Het kind speelt buiten.', 'De kinderen helpen bij de afwas.', 'distinct'],
]
export const controlJobs = controls.map(([a, b], n) =>
  contrast('wait-lesson-control-' + n, [a], b)
)
export function verdict(v) {
  return ['repeat', 'distinct', 'unsure'].includes(v?.label) &&
    typeof v.reason === 'string' &&
    v.reason.trim() &&
    v.reason.length <= 400
    ? v.label
    : 'unsure'
}
export function validation(history) {
  const results = outcomes(controlJobs, history)
  const labels = controlJobs.map((j, n) => ({
    expected: controls[n][2],
    found: verdict(results.get(j.id)),
  }))
  return {
    digest: hash(controls),
    labels,
    passes: labels.every(r => r.expected === r.found),
  }
}
function contexts(rows) {
  const jobs = []
  const seen = new Map()
  for (const { i, v } of rows) {
    if (i.role === 'challenge' || !v) continue
    const earlier = seen.get(i.goal) ?? []
    const line = v.nl.replace(/[\[\]]/gu, '')
    if (earlier.length) jobs.push(contrast(i.id + '-contrast', earlier, line))
    seen.set(i.goal, [...earlier, line])
  }
  return jobs
}
export function contextJobs(history) {
  assert(validation(history).passes, 'Failed semantic calibration')
  return [
    ...contexts(drafts(history)),
    ...contexts(amendments(history)),
  ].filter((j, n, all) => all.findIndex(k => k.job === j.job) === n)
}
export function reassess(history, rows) {
  const results = outcomes(contexts(rows), history)
  return rows.map(r => {
    if (['lesson', 'challenge'].includes(r.i.role)) return r
    const label = verdict(results.get(r.i.id + '-contrast'))
    // Replace only the Flash repeat heuristic. Never bypass local duplicate
    // checks, Pro vetoes, or any of the linguistic or blind-solution failures.
    const flags = r.flags.filter(f => f !== 'repeat')
    if (label !== 'distinct') flags.push('context-' + label)
    return { ...r, label, flags, pass: flags.length === 0 }
  })
}
