import {
  admits,
  constructionNames,
  courseSteps,
  knowledge,
  materialVersion,
  topicNames,
  type CourseStep,
  type Knowledge,
  type LearningScope,
} from '../learning-scope'
import type { MiniTask } from '../mini-lesson'
import { matchesAnswer } from '../sentence-check'

type Scene = {
  id: string
  role: 'lesson' | 'independent'
  format: 'word' | 'choice'
  requires: Knowledge[]
  helpers: string[]
  instruction: string
  prompt: string
  cue: string
  why: string
  answers: string[][]
  options: string[]
}
type Edition = {
  edition: string
  goal: string
  entry_id: string
  revision_id: string
  content_hash: string
  step: CourseStep
  language: LearningScope['language']
  target: Knowledge
  scope_version: string
  scenes: Scene[]
}
export type Visit = { edition: string; scene: string; visits: number }
export type Catalog = {
  version: 2
  owner: string
  language: LearningScope['language']
  received: number
  ttl: number
  editions: Edition[]
}
export type CatalogTask = { edition: string; scene: string; task: MiniTask }
export const catalogUuid = (v: unknown): v is string =>
  typeof v === 'string' &&
  /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(v)
export const catalogScene = (v: unknown): v is string =>
  typeof v === 'string' && /^[a-z][a-z0-9-]{0,47}$/.test(v)
function exact(v: unknown, keys: string) {
  const fields = keys.split(' ')
  return (
    !!v &&
    typeof v === 'object' &&
    !Array.isArray(v) &&
    Object.keys(v).length === fields.length &&
    fields.every(k => Object.hasOwn(v, k))
  )
}
function text(v: unknown) {
  return (
    typeof v === 'string' &&
    !!v.trim() &&
    v.length <= 500 &&
    !/[<>\p{Cc}\p{Cf}]/u.test(v)
  )
}
const strings = (v: unknown): v is string[] =>
  Array.isArray(v) && v.length <= 40 && v.every(x => text(x) && x.length <= 80)
const skill = (v: unknown) =>
  typeof v === 'string' &&
  (Object.hasOwn(topicNames, v) || Object.hasOwn(constructionNames, v))
const unique = (v: string[]) => new Set(v).size === v.length
function validScene(s: Scene) {
  if (
    !exact(
      s,
      'id role format requires helpers instruction prompt cue why answers options'
    ) ||
    !catalogScene(s.id) ||
    !['lesson', 'independent'].includes(s.role) ||
    !strings(s.requires) ||
    !s.requires.every(skill) ||
    !strings(s.helpers) ||
    ![s.instruction, s.prompt, s.cue, s.why].every(text) ||
    !strings(s.options)
  )
    return false
  const gaps = s.prompt.split('___').length - 1
  if (
    gaps < 1 ||
    gaps > 2 ||
    s.prompt.replaceAll('___', '').includes('_') ||
    !Array.isArray(s.answers) ||
    !s.answers.length ||
    s.answers.length > 8 ||
    !s.answers.every(a => strings(a) && a.length === gaps)
  )
    return false
  if (s.format === 'word') return !s.options.length
  return (
    s.format === 'choice' &&
    s.role === 'lesson' &&
    gaps === 1 &&
    s.options.length === 2 &&
    s.options.filter(option =>
      s.answers.some(([a]) => matchesAnswer(option, a))
    ).length === 1
  )
}
function validEdition(e: Edition, language: string) {
  return (
    exact(
      e,
      'edition goal language target step scope_version entry_id revision_id content_hash scenes'
    ) &&
    [e.edition, e.entry_id, e.revision_id].every(catalogUuid) &&
    typeof e.goal === 'string' &&
    /^[a-z][a-z0-9-]{0,79}$/.test(e.goal) &&
    typeof e.content_hash === 'string' &&
    /^[a-f0-9]{64}$/.test(e.content_hash) &&
    e.language === language &&
    skill(e.target) &&
    courseSteps.includes(e.step) &&
    e.scope_version === materialVersion &&
    Array.isArray(e.scenes) &&
    e.scenes.length <= 32 &&
    e.scenes.every(validScene) &&
    unique(e.scenes.map(s => s.id)) &&
    e.scenes.some(s => s.role === 'lesson') &&
    e.scenes.some(s => s.role === 'independent')
  )
}
const ttlOk = (ttl: number) => Number.isInteger(ttl) && ttl > 0 && ttl <= 86400
export function freshCatalog(cache: Catalog, now: number) {
  return (
    Number.isSafeInteger(cache.received) &&
    ttlOk(cache.ttl) &&
    cache.received <= now &&
    now - cache.received < cache.ttl * 1000
  )
}
export function readCatalog(
  raw: unknown,
  owner: string,
  language: LearningScope['language'],
  now: number
) {
  const c = raw as Catalog
  if (
    exact(c, 'version owner language received ttl editions') &&
    c.version === 2 &&
    c.owner === owner &&
    c.language === language &&
    freshCatalog(c, now) &&
    Array.isArray(c.editions) &&
    c.editions.length <= 2000 &&
    c.editions.every(e => validEdition(e, language)) &&
    unique(c.editions.map(e => e.edition))
  )
    return c
}
// An empty live set is a recall, not a network failure. Never partially merge
// a corrupt response with local bodies, or pass unknown fields to storage.
export function mergeCatalog(
  raw: unknown,
  owner: string,
  language: LearningScope['language'],
  now: number,
  cache?: Catalog
) {
  const m = raw as {
    version: number
    owner: string
    language: string
    active: string[]
    changed: Edition[]
    ttl: number
    progress: Visit[]
  }
  if (
    !exact(m, 'version owner language active changed ttl progress') ||
    m.version !== 2 ||
    m.owner !== owner ||
    m.language !== language ||
    !ttlOk(m.ttl) ||
    !Array.isArray(m.active) ||
    m.active.length > 2000 ||
    !m.active.every(catalogUuid) ||
    !unique(m.active) ||
    !Array.isArray(m.changed) ||
    m.changed.length > m.active.length ||
    !Array.isArray(m.progress) ||
    m.progress.length > m.active.length * 32
  )
    return
  const live = new Set(m.active)
  const bodies = new Map(
    readCatalog(cache, owner, language, now)?.editions.map(e => [e.edition, e])
  )
  for (const row of m.changed) {
    if (
      !validEdition(row, language) ||
      !live.has(row.edition) ||
      bodies.has(row.edition)
    )
      return
    bodies.set(row.edition, row)
  }
  const editions: Edition[] = []
  for (const id of live) {
    const e = bodies.get(id)
    if (!e) return
    editions.push(e)
  }
  if (!unique(editions.map(e => e.goal))) return
  if (
    !m.progress.every(
      p =>
        exact(p, 'edition scene visits') &&
        live.has(p.edition) &&
        Number.isSafeInteger(p.visits) &&
        p.visits > 0 &&
        bodies.get(p.edition)?.scenes.some(s => s.id === p.scene)
    )
  )
    return
  const catalog: Catalog = {
    version: 2,
    owner,
    language,
    received: now,
    ttl: m.ttl,
    editions,
  }
  return { catalog, progress: m.progress }
}

export function catalogDeck(
  scope: LearningScope,
  catalog: Catalog,
  progress: Visit[],
  now: number
): CatalogTask[] {
  if (!freshCatalog(catalog, now) || scope.language !== catalog.language)
    return []
  const count = new Map(
    progress.map(row => [row.edition + row.scene, row.visits])
  )
  return catalog.editions
    .flatMap(e =>
      e.scenes.flatMap(s => {
        const choice = s.format === 'choice'
        const support = choice
          ? 'choice'
          : s.role === 'lesson'
            ? 'hint'
            : 'none'
        if (
          !admits(scope, {
            target: e.target,
            requires:
              choice || e.target === 'spelling'
                ? s.requires
                : [...s.requires, 'spelling'],
            language: e.language,
            format: s.format,
            role: s.role,
            support,
            version: e.scope_version,
            reviewed: true,
            helpers: s.helpers.map(lemma => ({ lemma })),
          })
        )
          return []
        const task: MiniTask = {
          grammar: { edition: e.edition, phase: s.role },
          kind:
            s.answers[0].length === 2
              ? 'pair'
              : e.target === 'articles'
                ? 'article'
                : e.target === 'prepositions'
                  ? 'prep'
                  : 'word',
          prompt: s.prompt,
          answers: s.answers,
          cue: s.cue,
          why: s.why,
          instruction: s.instruction,
          ...(choice
            ? { choices: s.options }
            : { scaffold: knowledge(scope, e.target) === 1 }),
        }
        return [
          {
            edition: e.edition,
            scene: s.id,
            task,
            visits: count.get(e.edition + s.id) ?? 0,
          },
        ]
      })
    )
    .sort(
      (a, b) =>
        a.visits - b.visits ||
        Number(a.task.grammar?.phase === 'independent') -
          Number(b.task.grammar?.phase === 'independent')
    )
    .slice(0, 4)
}
