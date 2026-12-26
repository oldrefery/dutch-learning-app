import { matchesGap } from './sentence-check'
import { presentBank, type PresentItem } from './present-bank'
import { calendarDay } from './preposition-progress'
import {
  admits,
  materialVersion,
  type LearningScope,
  type Topic,
} from './learning-scope'
import type { SpellingWord } from './spelling-practice'

export type PresentMaterial = {
  preferred: string[]
  owned: string[]
  familiar: string[]
  seen: string[]
}
type Stage = 'learn' | 'repeat' | 'reserve'
export type PresentEvent = {
  id: string
  session: string
  day: string
  goal: string
  stage: Stage
  result: 'opened' | 'hint' | 'right' | 'wrong' | 'corrected' | 'revealed'
  platform: 'web' | 'ios' | 'android'
}
export type PresentFact = Pick<
  PresentEvent,
  'goal' | 'stage' | 'day' | 'result'
>
export type PresentTask = {
  item: PresentItem
  stage: Stage
  options: string[]
  prompt: string
  cue: string
  why: string
}
const normal = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFC')
    .replace(/[^\p{L}\p{M}]+/gu, ' ')
    .trim()
function near(a: string, b: string) {
  const x = a.split(' '),
    y = b.split(' ')
  return (
    a.includes(b) ||
    b.includes(a) ||
    (x.length === y.length && x.filter((s, i) => s !== y[i]).length <= 1)
  )
}
// Return only public lesson identifiers. No personal examples leave the selector.
export function presentMaterial(
  words: readonly SpellingWord[]
): PresentMaterial {
  const owned = new Set<string>(),
    familiar = new Set<string>(),
    seen = new Set<string>()
  const examples = new Set<string>()
  const preferred: string[] = []
  const reservedWords: Record<string, string> = {
    moeder: 'мама|мать|mother|mom|mum',
    leraar: 'учитель|преподаватель|teacher',
    werk: 'работа|work|job',
    melk: 'молоко|milk',
    auto: 'автомобиль|машина|car',
    tuin: 'сад|garden',
    vos: 'лиса|лис|fox',
    keuken: 'кухня|kitchen',
    tijd: 'время|time',
    bed: 'кровать|постель|bed',
    vader: 'отец|папа|father|dad',
    vriend: 'друг|friend',
  }
  for (const w of words) {
    const head = normal(w.dutch_lemma).replace(/^(de|het) /, '')
    const meanings = w.translations as { ru?: string[]; en?: string[] } | null
    const gloss = [meanings?.ru?.[0], meanings?.en?.[0]]
      .filter((s): s is string => typeof s === 'string' && !!s.trim())
      .map(s => normal(s).replace(/^to /, ''))
    if (Array.isArray(w.examples))
      for (const e of w.examples)
        if (typeof e?.nl === 'string' && e.nl.trim()) examples.add(normal(e.nl))
    for (const item of presentBank) {
      if (
        head === item.known &&
        (w.repetition_count ?? 0) > 0 &&
        gloss.length &&
        gloss.every(g => reservedWords[head]?.split('|').includes(g))
      )
        familiar.add(item.id)
      if (
        head !== item.head &&
        !(item.kind === 'prep' && head === item.head + ' ' + item.answer)
      )
        continue
      if (
        item.head === 'bos' &&
        w.article !== 'het' &&
        !/^het /i.test(w.dutch_lemma)
      )
        continue
      if (gloss.length && gloss.every(g => item.gloss.split('|').includes(g)))
        owned.add(item.id)
    }
  }
  for (const item of presentBank) {
    if (
      owned.has(item.id) &&
      examples.has(normal(item.learn[0].replace('___', item.answer)))
    )
      preferred.push(item.id)
    const reserved = normal(item.reserve[0].replace('___', item.answer))
    for (const line of examples)
      if (line && near(line, reserved)) {
        seen.add(item.id)
        break
      }
  }
  return {
    preferred,
    owned: [...owned],
    familiar: [...familiar],
    seen: [...seen],
  }
}

export function eligiblePresentItem(
  p: LearningScope,
  item: PresentItem,
  stage: Stage
) {
  const sentence = item[stage][0].replace('___', item.answer)
  const target =
    item.kind === 'prep'
      ? 'prepositions'
      : item.kind === 'verb'
        ? 'present'
        : 'spelling'
  const needs: Topic[] = target === 'present' ? [] : ['present']
  if (stage !== 'learn' && target !== 'spelling') needs.push('spelling')
  if (item.kind === 'word' || /\b(de|het|een)\b/i.test(sentence))
    needs.push('articles')
  if (target !== 'prepositions' && /\b(in|op|aan|met|bij)\b/i.test(sentence))
    needs.push('prepositions')
  return admits(p, {
    target,
    requires: needs,
    role:
      stage === 'reserve'
        ? 'transfer'
        : stage === 'learn'
          ? 'lesson'
          : 'independent',
    language: p.language,
    version: materialVersion,
    format: 'word',
    support: stage === 'learn' ? 'hint' : 'none',
    reviewed: true,
  })
}

export function presentDeck(
  p: LearningScope,
  m: PresentMaterial,
  history: PresentFact[],
  day: string,
  online = true
) {
  const now = calendarDay(day)
  const priority = [
    'wait',
    'have',
    'cat',
    'listen',
    'work',
    'read',
    'think',
    'live',
    'forest',
    'travel',
    'clock',
    'like',
    'waitverb',
  ]
  const tasks: { task: PresentTask; order: number }[] = []
  const past = history.filter(e => calendarDay(e.day) <= now)
  const first = (id: string) =>
    Math.min(
      ...past
        .filter(
          e =>
            e.goal === id &&
            e.stage === 'learn' &&
            e.result !== 'hint' &&
            e.result !== 'opened'
        )
        .map(e => calendarDay(e.day))
    )
  for (const [index, item] of presentBank.entries()) {
    const attempts = past.filter(e => e.goal === item.id)
    const age = now - first(item.id)
    if (item.id === 'waitverb' && now - first('wait') < 3) continue
    const due =
      age >= 7 &&
      online &&
      m.familiar.includes(item.id) &&
      !m.seen.includes(item.id) &&
      !attempts.some(e => e.stage === 'reserve') &&
      eligiblePresentItem(p, item, 'reserve')
    const stage = due
      ? 'reserve'
      : age >= 1 && eligiblePresentItem(p, item, 'repeat')
        ? 'repeat'
        : 'learn'
    if (!eligiblePresentItem(p, item, stage)) continue
    const [prompt, ru, en] = item[stage]
    const order = due
      ? 0
      : attempts.some(e => e.day === day)
        ? 6
        : age === 1
          ? 1
          : item.id === 'waitverb' && now - first('wait') === 3
            ? 2
            : m.preferred.includes(item.id)
              ? 2.5
              : m.owned.includes(item.id)
                ? 3
                : attempts.length
                  ? 5
                  : 4
    const options = [...item.options]
    const shift = (now + index) % options.length
    options.push(...options.splice(0, shift))
    tasks.push({
      order: order + priority.indexOf(item.id) / 100,
      task: {
        item,
        stage,
        options,
        prompt,
        cue: p.language === 'ru' ? ru : en,
        why: item.why[p.language === 'ru' ? 0 : 1],
      },
    })
  }
  const chosen: PresentTask[] = []
  for (const { task } of tasks.sort((a, b) => a.order - b.order)) {
    if (chosen.some(x => x.item.head === task.item.head)) continue
    if (
      chosen.length &&
      (chosen[0].stage === 'reserve') !== (task.stage === 'reserve')
    )
      break
    chosen.push(task)
    if (task.stage === 'reserve' || chosen.length === 5) break
  }
  return chosen
}
export function presentAnswer(task: PresentTask, value: string) {
  return matchesGap(value, task.item[task.stage][0], [task.item.answer])
}
export const presentTitle = (p: LearningScope) =>
  p.language === 'ru' ? 'Настоящее время' : 'Present tense'
