import { familiarLemmas } from './grammar/support'
import type { SpellingWord } from './spelling-practice'
import type { LearningScope } from './learning-scope'
import { acceptsLine } from './scope-material'
import {
  calendarDay,
  contextKey,
  normalize,
  type PrepositionPracticeState,
} from './preposition-progress'
import {
  prepositionCatalog,
  type PrepositionGoal,
  type PrepositionTheme,
} from './preposition-catalog'
import type { VocabularyPracticeWord } from './vocabulary-practice'

type PracticeWord = Omit<VocabularyPracticeWord, 'article'> &
  Pick<
    SpellingWord,
    'repetition_count' | 'translations' | 'dictionary_content_conflict'
  >
// Identifies why the construction was offered, including during delayed recall.
type Source = 'personal-example' | 'personal-expression' | 'theme'
interface Context {
  prompt: string
  sentence: string
  contextSource: string
  source: Source
  wordId?: string
  ambiguousOwnerCard?: true
}
export interface PrepositionQuestion extends Context {
  goalId: string
  mode: 'choice' | 'recall'
  // Editorial complexity of this example, separate from a word's CEFR estimate.
  difficulty: 'basic' | 'extended' | 'unrated'
  answer: string
  options: readonly string[]
  meaning: PrepositionGoal['meaning']
}
// Compare the clause that is actually tested. A different lead-in, punctuation
// or a single substituted name must not turn a familiar sentence into transfer.
function clauseWords(clause: string) {
  return normalize(clause).match(/[\p{L}\p{N}]+/gu) ?? []
}

function isDistinctContext(
  prompt: string,
  answer: string,
  known: Map<number, string[][]>,
  seen: readonly string[]
) {
  const clause = prompt.split(/[.!?]/u).find(part => part.includes('___'))!
  const target = clauseWords(clause.replace('___', answer))
  const similar = (words: string[]) =>
    words.length === target.length &&
    words.filter((word, index) => word !== target[index]).length <= 1
  if (known.get(target.length)?.some(similar)) return false
  return !seen.some(prior =>
    prior
      .split(/[.!?]/u)
      .some(
        part =>
          part.includes('___') &&
          similar(clauseWords(part.replace('___', answer)))
      )
  )
}

function exampleTexts(word: PracticeWord): string[] {
  if (!Array.isArray(word.examples)) return []
  return word.examples.flatMap(example =>
    typeof example?.nl === 'string' && example.nl.trim()
      ? [example.nl.trim().normalize('NFC')]
      : []
  )
}
function matchesVerb(word: PracticeWord, goal: PrepositionGoal) {
  if (!goal.verb) return false
  const headword = normalize(word.dutch_lemma)
  const phrase = goal.verb + ' ' + goal.answer
  const prep = normalize(word.preposition ?? '')
  if (prep && prep !== goal.answer) return false
  return (
    ((word.part_of_speech === 'verb' || word.part_of_speech === 'expression') &&
      headword === phrase) ||
    (word.part_of_speech === 'verb' &&
      headword === goal.verb &&
      prep === goal.answer)
  )
}

function findPersonalContexts(words: readonly PracticeWord[]) {
  const byGoal = new Map<string, Context[]>()
  const ownedClauses = new Map<number, string[][]>()
  const recorded = new Map<string, Context>()
  const sourceIndex = new Map<
    string,
    { goal: PrepositionGoal; prompt: string; sourceId: string }[]
  >()
  for (const goal of prepositionCatalog) {
    for (const [sourceId, prompt] of goal.examples) {
      const key = contextKey(prompt.replace('___', goal.answer))
      const matches = sourceIndex.get(key) ?? []
      matches.push({ goal, prompt, sourceId })
      sourceIndex.set(key, matches)
    }
  }
  function add(
    goal: PrepositionGoal,
    prompt: string,
    wordId: string,
    source: Source,
    contextSource: string,
    sentence = prompt.replace('___', goal.answer)
  ) {
    const contexts = byGoal.get(goal.id) ?? []
    const key = JSON.stringify([goal.id, source, contextKey(prompt)])
    const previous = recorded.get(key)
    if (previous) {
      if (previous.wordId !== wordId) previous.ambiguousOwnerCard = true
      return
    }
    const item = { prompt, wordId, source, sentence, contextSource }
    recorded.set(key, item)
    contexts.push(item)
    byGoal.set(goal.id, contexts)
  }
  for (const word of [...words].sort((a, b) =>
    a.word_id.localeCompare(b.word_id)
  )) {
    for (const text of exampleTexts(word)) {
      const key = contextKey(text)
      for (const part of text.split(/[.!?]/u)) {
        const tokens = clauseWords(part)
        if (!tokens.length) continue
        const group = ownedClauses.get(tokens.length) ?? []
        group.push(tokens)
        ownedClauses.set(tokens.length, group)
      }
      for (const { goal, prompt, sourceId } of sourceIndex.get(key) ?? []) {
        add(goal, prompt, word.word_id, 'personal-example', sourceId, text)
      }
      for (const goal of prepositionCatalog) {
        if (text.length > 160) continue
        const match = goal.personalPattern?.exec(text)
        if (!match) continue
        const surroundingWords = normalize(match[1] + ' ' + match[2]).split(
          /[^\p{L}]+/u
        )
        const prompt = match[1] + '___' + match[2]
        if (
          surroundingWords.includes(goal.answer) ||
          goal.reserve.some(
            reserved => contextKey(reserved) === contextKey(prompt)
          )
        )
          continue
        add(
          goal,
          prompt,
          word.word_id,
          'personal-example',
          'saved-example',
          text
        )
      }
    }
    for (const goal of prepositionCatalog) {
      if (matchesVerb(word, goal))
        add(
          goal,
          goal.examples[0][1],
          word.word_id,
          'personal-expression',
          goal.examples[0][0]
        )
    }
  }
  return { byGoal, ownedClauses }
}

/** Words must already be hydrated for the signed-in user. Topics are opt-in. */
export function buildPrepositionDeck(
  words: readonly PracticeWord[],
  state: PrepositionPracticeState,
  day: string,
  theme?: PrepositionTheme
) {
  return selectPrepositionDeck(
    preparePrepositionMaterial(words),
    state,
    day,
    theme
  )
}

/** A serializable selection of owned material. Unrelated private examples stay on the server. */
export function preparePrepositionMaterial(words: readonly PracticeWord[]) {
  const { byGoal, ownedClauses } = findPersonalContexts(words)
  const reserves: Record<string, string[]> = {}
  for (const goal of prepositionCatalog) {
    reserves[goal.id] = goal.reserve.filter(prompt =>
      isDistinctContext(prompt, goal.answer, ownedClauses, [])
    )
  }
  const legacyWords = words
    .filter(w =>
      /^(wachten( op)?|houden( van)?|luisteren( naar)?)$/iu.test(
        w.dutch_lemma.trim()
      )
    )
    .map(({ word_id, dutch_lemma }) => ({ word_id, dutch_lemma }))
  const known = familiarLemmas(words)
  const familiar = known.has('team') && known.has('steun') ? ['rekenen-op'] : []
  return {
    personal: Object.fromEntries(byGoal),
    reserves,
    legacyWords,
    ...(familiar.length ? { familiar } : {}),
  }
}
export type PrepositionMaterial = ReturnType<
  typeof preparePrepositionMaterial
> & { scope?: LearningScope; revision?: number }
export function scopePrepositions(
  input: PrepositionMaterial,
  scope?: LearningScope,
  revision = 0
): PrepositionMaterial {
  if (!scope) return input
  const personal: PrepositionMaterial['personal'] = {}
  const reserves: PrepositionMaterial['reserves'] = {}
  for (const g of prepositionCatalog) {
    const keep = (input.personal[g.id] ?? []).filter(
      p =>
        acceptsLine(scope, g.id, p.prompt) &&
        (scope.mode === 'open' ||
          p.sentence === p.prompt.replace('___', g.answer))
    )
    if (keep.length) personal[g.id] = keep
    reserves[g.id] = (input.reserves[g.id] ?? []).filter(
      p =>
        (scope.mode === 'open' || input.familiar?.includes(g.id)) &&
        acceptsLine(scope, g.id, p, 'transfer')
    )
  }
  return { ...input, personal, reserves, scope, revision }
}
export function selectPrepositionDeck(
  material: PrepositionMaterial,
  state: PrepositionPracticeState,
  day: string,
  theme?: PrepositionTheme
) {
  const today = calendarDay(day)
  const dueGoals = new Set(
    prepositionCatalog
      .filter(goal => {
        const history = state.goals[goal.id]
        return (
          history?.first &&
          !history.transfer &&
          today - calendarDay(history.first.day) >= 7
        )
      })
      .map(goal => goal.id)
  )
  const questions: PrepositionQuestion[] = []
  for (const goal of prepositionCatalog) {
    const history = state.goals[goal.id]
    const personal = material.personal[goal.id]
    const topicSource = theme && goal.topics[theme]
    if (!personal && !topicSource) continue
    const available: Context[] =
      personal ??
      goal.examples
        .filter(
          ([source, p]) =>
            source === topicSource && acceptsLine(material.scope, goal.id, p)
        )
        .map(([contextSource, prompt]) => ({
          prompt,
          source: 'theme',
          contextSource,
          sentence: prompt.replace('___', goal.answer),
        }))
    if (!available.length) continue
    const examples = available.filter(x => x.source === 'personal-example')
    const candidates = examples.length ? examples : available
    const familiar =
      candidates.find(x => !history?.seen.includes(contextKey(x.prompt))) ??
      candidates[0]
    const reserve =
      dueGoals.has(goal.id) &&
      material.reserves[goal.id].find(
        prompt =>
          !history.seen.includes(contextKey(prompt)) &&
          isDistinctContext(prompt, goal.answer, new Map(), history.seen)
      )
    const reviewed = goal.examples.find(([id]) => id === familiar.contextSource)
    questions.push({
      ...familiar,
      goalId: goal.id,
      mode: reserve ? 'recall' : 'choice',
      prompt: reserve || familiar.prompt,
      answer: goal.answer,
      difficulty: reserve
        ? 'basic'
        : reviewed
          ? (reviewed[2] ?? 'basic')
          : 'unrated',
      contextSource: reserve ? 'weekly-reserve' : familiar.contextSource,
      sentence: reserve
        ? reserve.replace('___', goal.answer)
        : familiar.sentence,
      meaning: goal.meaning,
      options: goal.options,
    })
  }
  questions.sort(
    (a, b) =>
      Number(a.source === 'theme') - Number(b.source === 'theme') ||
      Number(b.mode === 'recall') - Number(a.mode === 'recall') ||
      (state.goals[a.goalId]?.latestDay ?? '').localeCompare(
        state.goals[b.goalId]?.latestDay ?? ''
      )
  )
  return {
    personalCount: Object.keys(material.personal).length,
    questions: questions.slice(0, 5),
  }
}
