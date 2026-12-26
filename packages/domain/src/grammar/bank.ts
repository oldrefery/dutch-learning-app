import { admits, materialVersion, type LearningScope } from '../learning-scope'
import { helpersFor } from './support'
import { calendarDay } from '../preposition-progress'
import type { MiniTask } from '../mini-lesson'
import { published } from './release'
import type { GrammarWord } from './word'
import type { GrammarEntry, Phase } from './types'

const normalize = (value: string) =>
  value.normalize('NFC').trim().toLowerCase().replace(/\s+/gu, ' ')
const index = { lesson: 0, independent: 1, transfer: 2 } as const

// Card text never becomes an exercise. An explicit but stale reference may
// not silently fall back to a different edition with the same spelling.
function matches(entry: GrammarEntry, word: GrammarWord) {
  const { pin } = entry
  if (
    word.dictionary_content_conflict ||
    word.is_expression ||
    normalize(word.dutch_lemma) !== pin.lemma ||
    word.part_of_speech !== pin.pos ||
    word.article !== pin.article ||
    Boolean(word.is_reflexive) !== pin.reflexive ||
    Boolean(word.is_separable) !== pin.separable ||
    (word.preposition && normalize(word.preposition) !== pin.prep) ||
    (word.plural && normalize(word.plural) !== pin.plural)
  )
    return false
  const ref = word.grammarReference ?? word.dictionary_content_state?.reference
  if (
    ref &&
    (ref.entry_id !== pin.entry_id ||
      ![pin.revision_id, ...pin.alsoReviewed].includes(ref.revision_id))
  )
    return false
  const translations = word.translations as Record<string, unknown> | null
  // Both primary glosses must agree for a personal copy. Linked cards may
  // lack one language but local overrides must not change the pinned sense.
  let known = 0
  for (const lang of ['ru', 'en'] as const) {
    const values = translations?.[lang]
    if (values == null || (Array.isArray(values) && !values.length)) continue
    if (
      !Array.isArray(values) ||
      typeof values[0] !== 'string' ||
      normalize(values[0]) !== normalize(pin.gloss[lang])
    )
      return false
    known++
  }
  return known >= (ref ? 1 : 2)
}

// A stable primitive lets a lesson reset when a local edit changes the sense,
// without re-fetching for every render of an otherwise identical card.
export function grammarCandidates(w: GrammarWord) {
  return published
    .filter(e => matches(e, w))
    .map(e => e.edition)
    .join(',')
}
function eligible(
  p: LearningScope,
  e: GrammarEntry,
  phase: Phase,
  familiar?: readonly string[]
) {
  if (e.openOnly && p.mode !== 'open') return false
  const choice = !!e.tasks[index[phase]].options
  const helpers = helpersFor(
    e.id,
    index[phase],
    phase === 'transfer' && familiar?.includes(e.edition)
  )
  if (!helpers) return false
  return admits(p, {
    helpers,
    allowedFormats: choice ? ['choice'] : ['word'],
    target: e.target,
    requires:
      choice || e.target === 'spelling' ? e.needs : [...e.needs, 'spelling'],
    language: p.language,
    role: phase,
    format: choice ? 'choice' : 'word',
    version: materialVersion,
    support: choice ? 'choice' : phase === 'lesson' ? 'hint' : 'none',
    reviewed: true,
  })
}

function materialize(
  p: LearningScope,
  e: GrammarEntry,
  phase: Phase
): MiniTask {
  const q = e.tasks[index[phase]]
  const { language: l } = p
  const pair = q.answers[0].length === 2
  return {
    grammar: { edition: e.edition, phase },
    ...(!q.options && p.topics[e.target] === 1 ? { scaffold: true } : {}),
    kind: pair
      ? 'pair'
      : e.target === 'articles'
        ? 'article'
        : e.target === 'prepositions'
          ? 'prep'
          : 'word',
    prompt: q.prompt,
    answers: q.answers.map(a => [...a]),
    cue: q.cue[l],
    choices: q.options ? [...q.options] : undefined,
    why: e.rule[l],
    instruction:
      e.instruction[l] +
      (pair
        ? l === 'ru'
          ? ' · По одному слову в поле'
          : ' · One word per field'
        : ''),
  }
}
const fill = (q: MiniTask) =>
  q.answers[0].reduce((s, a) => s.replace('___', a), q.prompt)
const examples = (w: GrammarWord): string[] =>
  Array.isArray(w.examples)
    ? w.examples.flatMap(e =>
        typeof e?.nl === 'string' ? [normalize(e.nl)] : []
      )
    : []

// Workshop callers can rank the whole catalog. Mini lessons stay strictly on
// the selected sense. The transfer branch has a separate guarded entry point.
export function grammarPractice(
  p: LearningScope,
  active: readonly string[],
  words: readonly GrammarWord[],
  phase: 'lesson' | 'independent',
  onlyOwned = false
) {
  if (phase !== 'lesson' && phase !== 'independent') return []
  return published
    .flatMap(e => {
      if (!active.includes(e.edition) || !eligible(p, e, phase)) return []
      const owners = words.filter(w => matches(e, w))
      if (onlyOwned && !owners.length) return []
      const task = materialize(p, e, phase)
      const preferred = owners.some(w =>
        examples(w).includes(normalize(fill(task)))
      )
      const rank = preferred ? 0 : owners.length ? 1 : 2
      return [{ goal: e.id, topic: e.target, group: e.group, rank, task }]
    })
    .sort((a, b) => a.rank - b.rank || p.topics[a.topic] - p.topics[b.topic])
}

export function grammarLesson(
  p: LearningScope,
  w: GrammarWord,
  active: readonly string[]
) {
  const guided = grammarPractice(p, active, [w], 'lesson', true)
  const independent = grammarPractice(p, active, [w], 'independent', true)
  return guided.slice(0, 2).flatMap(({ goal, task }) => {
    const second = independent.find(r => r.goal === goal)?.task
    return second ? [task, { ...second, example: fill(task) }] : [task]
  })
}

const tokens = (s: string) => normalize(s).match(/[\p{L}\p{N}]+/gu) ?? []
function near(left: readonly string[], right: readonly string[]) {
  if (!left.length || !right.length) return false
  const [small, large] =
    left.length <= right.length ? [left, right] : [right, left]
  if (small.length < 2)
    return left.length === right.length && left[0] === right[0]
  for (let i = 0; i <= large.length - small.length; i++) {
    let differences = 0
    for (let k = 0; k < small.length; k++) {
      if (large[i + k] !== small[k] && ++differences > 1) break
    }
    if (differences <= 1) return true
  }
  return false
}
// Tokenize learner examples once, even in a large collection. No personal
// example text is included in the public library or the progress request.
function contexts(seen: readonly string[]) {
  const parts = seen.flatMap(s => s.split(/[.!?]/u)).filter(Boolean)
  return {
    lines: parts.filter(s => !s.includes('___')).map(tokens),
    masked: parts.filter(s => s.includes('___')),
  }
}
export function seenTransfers(words: readonly GrammarWord[]) {
  const seen = contexts(words.flatMap(examples))
  return published.filter(e => overlap(e.tasks[2], seen)).map(e => e.edition)
}
function overlap(
  task: { prompt: string; answers: readonly string[][] },
  seen: ReturnType<typeof contexts>
) {
  const clause = task.prompt.split(/[.!?]/u).find(s => s.includes('___'))
  return (
    !clause ||
    task.answers.some(a => {
      const fill = (text: string) =>
        tokens(a.reduce((s, w) => s.replace('___', w), text))
      const line = fill(clause)
      return (
        seen.lines.some(other => near(line, other)) ||
        seen.masked.some(part => near(line, fill(part)))
      )
    })
  )
}
export function grammarTransfer(
  p: LearningScope,
  active: readonly string[],
  history: {
    edition: string
    firstDay: string
    today: string
    online: boolean
    opened: boolean
    familiar?: readonly string[]
    seen: readonly string[]
  }
) {
  const e = published.find(x => x.edition === history.edition)
  if (
    !e ||
    !active.includes(e.edition) ||
    !history.online ||
    history.opened ||
    !eligible(p, e, 'transfer', history.familiar)
  )
    return
  try {
    if (calendarDay(history.today) - calendarDay(history.firstDay) < 7) return
  } catch {
    return
  }
  const task = materialize(p, e, 'transfer')
  if (overlap(task, contexts(history.seen))) return
  return task
}

// No network on unsupported words. A stale release, absent RPC, timeout or
// revoked edition falls back to the original local lesson.
export async function activeGrammar(
  candidates: string,
  read: (signal: AbortSignal) => Promise<unknown>
) {
  if (!candidates) return []
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const result = await Promise.race([
      read(controller.signal),
      new Promise<null>(resolve => {
        timer = setTimeout(() => {
          resolve(null)
          controller.abort()
        }, 2300)
      }),
    ])
    if (!Array.isArray(result)) return []
    const active = new Set(result)
    return candidates.split(',').filter(id => active.has(id))
  } catch {
    return []
  } finally {
    clearTimeout(timer)
  }
}
