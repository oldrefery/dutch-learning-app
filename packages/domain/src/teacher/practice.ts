import type { SpellingQuestion } from '../spelling-practice'
import type { Exercise, PersonalMaterial } from '../personal-history'
import { toLocalDateKey } from '../review-insights'
import { teacherMemory } from './memory'
import { teacherId, type TeacherFact } from './facts'
import { LessonMeasures } from './measures'
import type { TeacherStore } from './store'

type Digest = (s: string) => Promise<string>
type Spec = Pick<TeacherFact, 'format' | 'source' | 'skill' | 'language'> & {
  cue: string
}
type Note = (
  result: TeacherFact['result'],
  attempt?: number
) => Promise<boolean>

// Bind the effective, localized-independent target. A change of UI language,
// example, ordering of collections or current SRS state does not change it.
export async function teacherTarget(
  owner: string,
  q: SpellingQuestion,
  digest: Digest
) {
  const parts = [
    owner,
    q.wordId,
    q.revision ?? null,
    q.answer,
    q.localized?.ru ?? '',
    q.localized?.en ?? '',
    q.localized ? '' : q.prompt,
  ]
  return {
    word: q.wordId,
    meaning: await digest(JSON.stringify(parts).normalize('NFC')),
  }
}

function language(q: SpellingQuestion) {
  const cues = q.cues ?? q.localized
  if (cues?.ru === q.prompt) return 'ru'
  if (cues?.en === q.prompt) return 'en'
  return 'mixed'
}

export class TeacherJournal {
  private viewed = new Set<string>()
  shown(id: string) {
    this.viewed.add(id)
  }
  constructor(
    readonly store: TeacherStore,
    private platform: TeacherFact['platform'],
    private uuid: () => string,
    private digest: Digest
  ) {}
  lesson(day: string, planned: number, suggested: boolean) {
    try {
      return new LessonMeasures(
        {
          day,
          planned,
          suggested,
          platform: this.platform,
          lesson: this.uuid(),
        },
        stats => this.store.measure(stats)
      )
    } catch {
      return undefined
    }
  }
  target(q: SpellingQuestion) {
    return teacherTarget(this.store.owner, q, this.digest)
  }
  async memories(
    questions: SpellingQuestion[],
    day?: string,
    recallLanguage?: 'ru' | 'en'
  ) {
    const cards = questions.filter(q => !q.conflict)
    const snapshot = await this.store.load(
      cards.map(q => q.wordId),
      day
    )
    if (!snapshot) return
    try {
      const targets = await Promise.all(cards.map(q => this.target(q)))
      return targets.flatMap(
        t => teacherMemory(snapshot, this.store.owner, t, recallLanguage) ?? []
      )
    } catch {
      return
    }
  }
  context(q: SpellingQuestion, format: Spec['format'], cue: string) {
    return this.digest(
      JSON.stringify([this.store.owner, q.wordId, format, cue]).normalize('NFC')
    )
  }
  // One closure per task, including any hints, corrections and withdrawal.
  begin(
    q: SpellingQuestion,
    spec: Spec,
    project?: (fact: TeacherFact) => Promise<void>
  ): Note | undefined {
    if (!teacherId(q.wordId) || q.conflict) return
    try {
      const task = this.uuid()
      const { cue, ...meta } = spec
      const binding = Promise.all([
        this.target(q),
        this.context(q, meta.format, cue),
      ]).catch(() => undefined)
      return async (result, attempt = 1) => {
        try {
          const now = new Date()
          const id = this.uuid()
          const pair = await binding
          if (!pair) return false
          const [target, context] = pair
          const fact = {
            ...target,
            ...meta,
            context,
            id,
            task,
            day: toLocalDateKey(now),
            at: now.getTime(),
            attempt,
            platform: this.platform,
            result,
          }
          const saved = await this.store.record(fact)
          if (saved && project) await project(fact).catch(() => {})
          return saved
        } catch {
          return false
        }
      }
    } catch {
      return
    }
  }
  spelling(q: SpellingQuestion, result: TeacherFact['result']) {
    const note = this.begin(q, {
      source: 'spelling',
      skill: 'spelling',
      format: 'typed',
      language: language(q),
      cue: q.context ?? '',
    })
    if (this.viewed.has(q.wordId)) void note?.('seen')
    return note?.(result)
  }
  personal(material: PersonalMaterial, ex: Exercise, choice: boolean) {
    const [, id] = ex.wordId.split(':')
    let word = id
    if (ex.skill === 'prepositions') {
      // An incidental example, a theme or a shared goal has no personal sense.
      const matches = material.prepositions?.personal[id]?.filter(
        item =>
          item.prompt === ex.prompt && item.source === 'personal-expression'
      )
      if (
        matches?.length !== 1 ||
        !matches[0].wordId ||
        matches[0].ambiguousOwnerCard
      )
        return
      word = matches[0].wordId
    }
    const card = material.spelling.find(q => q.wordId === word)
    if (!card) return
    const skill =
      ex.skill === 'articles'
        ? 'article'
        : ex.skill === 'prepositions'
          ? 'preposition'
          : 'spelling'
    if (skill === 'article' && !card.answer.startsWith(ex.answer + ' ')) return
    const note = this.begin(card, {
      source: 'personal',
      skill,
      format: choice ? 'choice' : skill === 'spelling' ? 'typed' : 'gap',
      language: skill === 'spelling' ? language(card) : 'nl',
      cue: skill === 'spelling' ? (ex.recall ? '' : (ex.cue ?? '')) : ex.prompt,
    })
    if (this.viewed.has(ex.wordId)) void note?.('seen')
    return note
  }
}
