import {
  admitsBankScene,
  knownHelpers,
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

import {
  sameSense,
  type BankFilter,
  type BankPin,
  type CardPin,
} from './catalog-selection'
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
export type Edition = {
  pin?: BankPin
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
export type Visit = {
  edition: string
  scene: string
  visits: number
  mistake?: boolean
}
export type Catalog = {
  version: 2
  owner: string
  language: LearningScope['language']
  received: number
  ttl: number
  editions: Edition[]
  familiar?: string[]
}
export type CatalogTask = { edition: string; scene: string; task: MiniTask }
export const catalogUuid = (v: unknown): v is string =>
  typeof v === 'string' &&
  /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(v)
export const catalogScene = (v: unknown): v is string =>
  typeof v === 'string' && /^[a-z][a-z0-9-]{0,47}$/.test(v)
function familiarOk(v: unknown) {
  return (
    v === undefined || (Array.isArray(v) && v.length <= 64000 && v.every(text))
  )
}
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
      'edition goal language target step scope_version entry_id revision_id content_hash scenes' +
        (e?.pin ? ' pin' : '')
    ) &&
    (!e.pin ||
      (exact(e.pin, 'lemma ru en') &&
        [e.pin.lemma, e.pin.ru, e.pin.en].every(text))) &&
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
    exact(
      c,
      'version owner language received ttl editions' +
        (c?.familiar ? ' familiar' : '')
    ) &&
    familiarOk(c.familiar) &&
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
    familiar?: string[]
  }
  if (
    !exact(
      m,
      'version owner language active changed ttl progress' +
        (m?.familiar ? ' familiar' : '')
    ) ||
    !familiarOk(m.familiar) ||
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
        (exact(p, 'edition scene visits') ||
          (exact(p, 'edition scene visits mistake') &&
            typeof p.mistake === 'boolean')) &&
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
    ...(m.familiar && { familiar: m.familiar }),
    editions,
  }
  return { catalog, progress: m.progress }
}

export function catalogDeck(
  scope: LearningScope,
  catalog: Catalog,
  progress: Visit[],
  now: number,
  filter?: BankFilter
): CatalogTask[] {
  if (!freshCatalog(catalog, now) || scope.language !== catalog.language)
    return []
  const known = filter
    ? knownHelpers(scope, catalog.familiar ?? [])
    : new Set<string>()
  const count = new Map(
    progress.map(row => [row.edition + row.scene, row.visits])
  )
  const errors = new Set(
    progress.filter(row => row.mistake).map(row => row.edition)
  )
  const pins = new Map<string, CardPin[]>()
  for (const card of filter?.cards ?? []) {
    const list = pins.get(card.entry_id) ?? []
    list.push(card)
    pins.set(card.entry_id, list)
  }
  const candidates = catalog.editions
    .flatMap(e => {
      const own = !!pins.get(e.entry_id)?.some(card => sameSense(card, e))
      const mistake = errors.has(e.edition)
      if (
        filter &&
        ((!own && !filter.thematic) ||
          (filter.mistakes && !mistake) ||
          (filter.prepositions && e.target !== 'prepositions') ||
          (filter.goals?.length && !filter.goals.includes(e.goal)))
      )
        return []
      return e.scenes.flatMap(s => {
        const visits = count.get(e.edition + s.id) ?? 0
        if (filter && visits) return []
        const choice = s.format === 'choice'
        const writing =
          !!e.pin &&
          e.scenes.filter(v => v.role === s.role).length === 1 &&
          admitsBankScene(scope, e, s, known, true)
        if (
          filter?.writing
            ? !writing
            : !admitsBankScene(scope, e, s, known, false)
        )
          return []
        const task: MiniTask = {
          grammar: { edition: e.edition, phase: s.role },
          ...(e.pin && {
            bank: {
              scene: s.id,
              goal: e.goal,
              entry_id: e.entry_id,
              revision_id: e.revision_id,
              target: e.target,
              mistake,
              writing,
              pin: e.pin,
              lemma: e.pin.lemma,
              gloss: e.pin[e.language],
            },
          }),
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
        const seconds = filter?.writing
          ? 125
          : choice
            ? 25
            : task.kind === 'pair'
              ? 60
              : 35
        const distance = Math.abs(
          courseSteps.indexOf(e.step) -
            courseSteps.indexOf(scope.course?.current ?? 'A1.1')
        )
        return [
          {
            edition: e.edition,
            scene: s.id,
            task,
            visits,
            own,
            mistake,
            distance,
            seconds,
          },
        ]
      })
    })
    .sort(
      (a, b) =>
        a.visits - b.visits ||
        Number(b.own) - Number(a.own) ||
        Number(b.mistake) - Number(a.mistake) ||
        (filter ? a.distance - b.distance : 0) ||
        Number(a.task.grammar?.phase === 'independent') -
          Number(b.task.grammar?.phase === 'independent')
    )
  const result: CatalogTask[] = []
  const used = new Set<string>()
  let remaining = filter?.seconds ?? Infinity
  for (const { edition, scene, task, seconds } of candidates) {
    if (result.length >= (filter?.limit ?? 4)) break
    if ((filter && used.has(edition)) || seconds > remaining) continue
    used.add(edition)
    remaining -= seconds
    result.push({ edition, scene, task })
  }
  return result
}

// Validate a claimed situation without ever admitting a reserve into the
// ordinary catalog, its cache, or the dynamic writing endpoint.
export function transferTask(
  e: Edition,
  raw: unknown,
  scope: LearningScope
): MiniTask | undefined {
  const scene = raw as Omit<Scene, 'role'> & { role: 'transfer' }
  if (scene?.role !== 'transfer' || scene.format !== 'word') return
  const proxy = { ...scene, role: 'independent' as const }
  // The server checks every helper against the owner's vocabulary under
  // the same lock as the claim. Recheck all prerequisites on this device.
  if (
    !validScene(proxy) ||
    !admitsBankScene(scope, e, proxy, new Set(scene.helpers), false)
  )
    return
  const { prompt, cue, why, instruction, answers } = scene
  return {
    grammar: { edition: e.edition, phase: 'transfer' },
    prompt,
    cue,
    why,
    instruction,
    answers,
    kind:
      answers[0].length === 2
        ? 'pair'
        : e.target === 'articles'
          ? 'article'
          : e.target === 'prepositions'
            ? 'prep'
            : 'word',
  }
}
