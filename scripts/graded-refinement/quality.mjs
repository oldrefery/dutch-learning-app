import { compile } from './compile.mjs'
import { generate, solve, review, dimensions } from './requests.mjs'
import { hash } from '../graded-batch/goals.mjs'

const canonical = s =>
  s
    .normalize('NFC')
    .trim()
    .toLowerCase()
    .replace(/[\p{P}\s]/gu, '')
export function solves(scene, value) {
  function accepts(tuple) {
    return (
      Array.isArray(tuple) &&
      tuple.length === scene.answers[0].length &&
      tuple.every(
        s =>
          typeof s === 'string' &&
          /^\s*\p{L}+[.,?!;:…]*\s*$/u.test(s.normalize('NFC'))
      ) &&
      scene.answers.some(a =>
        a.every((v, i) => canonical(tuple[i]) === canonical(v))
      )
    )
  }
  return (
    accepts(value?.best) &&
    Array.isArray(value.problems) &&
    !value.problems.length &&
    Array.isArray(value.alternatives) &&
    value.alternatives.every(accepts)
  )
}
export function concerns(value) {
  if (!Array.isArray(value?.issues)) return ['malformed']
  const reasons = dimensions.filter(k => value[k] !== true)
  return reasons.length ? reasons : value.issues.length ? ['issues'] : []
}
export function drafts(words, lookup) {
  return words.map(w => {
    const first = lookup(generate(w))
    const extended = !w.situations && first?.result?.reason === 'incomplete'
    const row = extended ? lookup(generate(w, true)) : first
    const base = { w, extended }
    if (row?.state !== 'done')
      return { ...base, reason: row?.result?.reason ?? 'pending' }
    try {
      const draft = compile(w, row.result.value)
      return { ...base, draft }
    } catch (error) {
      if (!/^[a-z_]+$/.test(error.message)) throw error
      return { ...base, reason: error.message }
    }
  })
}
export function inspect(rows, lookup) {
  return rows.map(({ w, draft, reason, extended }) => {
    if (reason) return { w, reason, extended }
    const exams = solve(w, draft)
    const scenes = [...draft.ru, ...draft.en]
    const failures = exams.map((j, i) =>
      solves(scenes[i], lookup(j)?.result?.value) ? 0 : 1
    )
    const critics = [false, true].map(strong => review(w, draft, strong))
    const notes = critics.map(j => concerns(lookup(j)?.result?.value))
    return {
      w,
      draft,
      extended,
      exams,
      critics,
      notes,
      failures,
      reason: failures.includes(1)
        ? 'solve'
        : notes[0].length
          ? 'flash'
          : notes[1].length
            ? 'pro'
            : 'accepted',
    }
  })
}
export function manifest(rows) {
  return hash(
    rows.map(({ w, draft, reason, extended }) => [
      w.entry_id,
      extended,
      draft ?? reason,
    ])
  )
}
export function report(items, receipts) {
  const costs = new Map(
    receipts.map(r => [r.job, Number(r.charged ?? r.ceiling)])
  )
  const count = (arr, name) => arr.filter(r => r.reason === name).length
  function group(rows) {
    const charged = rows
      .flatMap(r => [
        generate(r.w),
        ...(r.w.situations ? [] : [generate(r.w, true)]),
        ...(r.exams ?? []),
        ...(r.critics ?? []),
      ])
      .reduce((s, j) => s + (costs.get(j.job) ?? 0), 0)
    const accepted = count(rows, 'accepted')
    return {
      targets: rows.length,
      extended: rows.filter(r => r.extended).length,
      first: count(
        rows.filter(r => !r.extended),
        'accepted'
      ),
      reasons: Object.fromEntries(
        [...new Set(rows.map(r => r.reason))]
          .sort()
          .map(k => [k, count(rows, k)])
      ),
      charged,
      perAccepted: accepted ? Math.round(charged / accepted) : null,
    }
  }
  const simple = r => ['noun', 'verb', 'modifier'].includes(r.w.group)
  return {
    diagnostics: diagnostics(items, receipts),
    all: group(items),
    simple: group(items.filter(simple)),
    complex: group(items.filter(r => !simple(r))),
    groups: Object.fromEntries(
      [...new Set(items.map(r => r.w.group))].map(k => [
        k,
        group(items.filter(r => r.w.group === k)),
      ])
    ),
  }
}

export function diagnostics(items, receipts) {
  const rejected = items.filter(r => r.reason === 'solve')
  const reviewed = items.filter(r => r.draft && !r.failures.includes(1))
  const bucket = arr =>
    Object.fromEntries(
      Object.entries(Object.groupBy(arr, s => s))
        .sort()
        .map(([k, a]) => [k, a.length])
    )
  const critic = idx =>
    bucket(
      reviewed
        .filter(r => lookup.has(r.critics[idx].job))
        .flatMap(r => r.notes[idx])
    )
  const lookup = new Map(receipts.map(r => [r.job, r]))
  const sum = jobs =>
    jobs.reduce((s, j) => s + Number(lookup.get(j.job).charged), 0)
  const flashBlocks = reviewed.filter(
    r => r.notes[0].length && lookup.has(r.critics[1].job)
  )
  const reasons = rejected.flatMap(r =>
    r.exams.flatMap((j, i) => {
      if (!r.failures[i]) return []
      const v = lookup.get(j.job).result.value
      const scene = [...r.draft.ru, ...r.draft.en][i]
      if (!v) return ['missing']
      if (v.problems?.length) return ['problem']
      if (!solves(scene, { ...v, alternatives: [] })) return ['best']
      return ['alternative']
    })
  )
  const stages = Object.fromEntries(
    Object.entries(Object.groupBy(receipts, r => r.stage))
      .sort()
      .map(([stage, rs]) => [stage, { jobs: rs.length, charged: sum(rs) }])
  )
  return {
    stages,
    extendedCost: sum(
      items.filter(r => r.extended).map(r => generate(r.w, true))
    ),
    structural: items.filter(r => r.draft).length,
    solved: reviewed.length,
    wrongByReason: bucket(reasons),
    flash: critic(0),
    pro: critic(1),
    bothReject: flashBlocks.filter(r => r.notes[1].length).length,
    avoidablePro: sum(flashBlocks.map(r => r.critics[1])),
    acceptedPairs: items
      .filter(r => r.reason === 'accepted')
      .flatMap(r => r.draft.ru)
      .filter(s => s.answers[0].length === 2).length,
  }
}
