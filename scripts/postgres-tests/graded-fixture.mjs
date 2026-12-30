import { randomUUID } from 'node:crypto'
import { asUser, literal, owner } from './fixtures.mjs'
import { hash, json } from './cefr-queue-fixtures.mjs'
const scene = (role, id, prompt) => ({
  id,
  role,
  prompt,
  format: 'word',
  requires: ['present'],
  helpers: [],
  options: [],
  instruction: 'Вставьте слово',
  cue: 'Тест',
  why: 'Объяснение',
  answers: [['ben']],
})
export function triple() {
  return [
    scene('lesson', 'home', 'Ik ___ thuis.'),
    scene('independent', 'school', 'Ik ___ op school.'),
    scene('transfer', 'market', 'Ik ___ op de markt.'),
  ]
}
export function harness(db) {
  const write = async (
    source,
    {
      goal = 'test',
      lang = 'ru',
      items = triple(),
      target = 'present',
      digest,
    } = {}
  ) => {
    const id = randomUUID()
    await db.sql(`
      insert into private.graded_reserves_v2 values('${id}',${json(items.filter(s => s.role === 'transfer'))});
      insert into private.graded_editions_v2
        select '${id}','${goal}','${lang}','${target}','A1.1','7.1.0',entry_id,revision_id,
          ${digest ? literal(digest) : 'content_sha256'},${json(items.filter(s => s.role !== 'transfer'))},'${id}'
        from public.dictionary_revisions where revision_id='${source.revision}'`)
    return id
  }
  const state = id =>
    db.sql(`select state from private.graded_status_v2 where edition='${id}'`)
  const submit = (id, parent = null) =>
    db.sql(`select private.graded_submit_v2('${id}',${literal(parent)})`)
  const report = async (id, parent) => {
    const fingerprint = await submit(id, parent)
    const reviews = Object.fromEntries(
      triple().map(s => [
        s.id,
        {
          evidence: hash(s.id),
          grammar: true,
          translation: true,
          natural: true,
          solveRU: true,
          solveEN: true,
          alternatives: true,
          explanation: true,
          scope: true,
          pro: true,
        },
      ])
    )
    return {
      decision: 'accept',
      fingerprint,
      schema: true,
      meaning: true,
      scope: true,
      distinct: true,
      disputes: [],
      reviews,
      ...(parent && { sameMeaning: true }),
    }
  }
  const finish = (id, proof) =>
    db.sql(`select private.graded_finish_v2('${id}',${json(proof)})`)
  const ready = async (source, options, parent) => {
    const id = await write(source, options)
    await finish(id, await report(id, parent))
    return id
  }
  const gen = id =>
    `(select private.graded_generation_v2(goal,language) from private.graded_editions_v2 where edition='${id}')`
  const changeSql = (id, action = 'publish', token = gen(id)) =>
    `select private.graded_change_v2('${id}','${action}',${token},'fixture');`
  const change = (...args) => db.sql(changeSql(...args))
  const rpc = (events = [], lang = 'ru', user = owner, known = []) =>
    asUser(
      user,
      `select public.grammar_catalog_v2('${user}',2,'${lang}',ARRAY[${known.map(literal)}]::uuid[],${json(events)})`
    )
  const read = (...args) => db.sql(rpc(...args)).then(JSON.parse)
  return {
    write,
    state,
    submit,
    finish,
    report,
    ready,
    changeSql,
    change,
    rpc,
    read,
  }
}
