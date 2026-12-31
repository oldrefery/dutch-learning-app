import assert from 'node:assert/strict'
import { hash } from '../graded-batch/goals.mjs'
import { query, json } from '../graded-batch/ledger.mjs'
import { profiles } from '../exercise-coverage/banks.mjs'
import { changeStep, changeKnowledge } from '../exercise-coverage/domain.mjs'
import { languages, roles } from './source.mjs'
const { readCatalog, catalogDeck } =
  await import('../../packages/domain/src/grammar/catalog.ts')
const { admits, materialVersion, courseSteps } =
  await import('../../packages/domain/src/learning-scope.ts')

const key = v =>
  hash(v)
    .slice(0, 32)
    .replace(/^(........)(....)(....)(....)(............)$/, '$1-$2-$3-$4-$5')
// Surface forms are deliberately conservative until 7.7 resolves their lemmas
// against the learner. Never mark unknown vocabulary as familiar in storage.
const helpers = prompt =>
  Array.from(
    new Set(
      prompt
        .toLowerCase()
        .normalize('NFC')
        .match(/[\p{L}]+/gu)
    )
  )
export function edition({ g, scenes, reviews }, language) {
  const { goal, target, requires, step, pin } = g
  const items = scenes.map(({ role, prompt, answers, ...copy }) => ({
    id: role,
    role,
    format: 'word',
    requires,
    helpers: helpers(prompt),
    prompt,
    answers,
    options: [],
    ...copy[language],
  }))
  assert.deepEqual(
    items.map(i => i.id),
    roles
  )
  const body = {
    goal,
    language,
    target,
    step,
    ...pin,
    scope_version: materialVersion,
  }
  return {
    edition: key([body, items]),
    ...body,
    scenes: items.slice(0, 2),
    reserve: items.slice(2),
    reviews,
  }
}
function simulateOne({ now, owner, scope, language, e, reserve, totals }) {
  const raw = {
    version: 2,
    language,
    owner,
    received: now,
    ttl: 3600,
    editions: [e],
  }
  const c = readCatalog(raw, owner, language, now)
  assert(c && !readCatalog(raw, owner, language, now + 3600000))
  const [s] = reserve
  assert(!JSON.stringify(c).includes(s.prompt))
  // Synthetic students with all support words known, or none known.
  const familiar = {
    ...c,
    editions: [{ ...e, scenes: e.scenes.map(x => ({ ...x, helpers: [] })) }],
  }
  const deck = catalogDeck(scope, familiar, [], now)
  const cold = catalogDeck(scope, c, [], now)
  if (scope.mode !== 'open')
    assert(
      cold.every(x => e.scenes.find(i => i.id === x.scene).helpers.length <= 1)
    )
  for (const task of deck) {
    assert(['lesson', 'independent'].includes(task.scene))
    totals[roles.indexOf(task.scene)]++
  }
  const transfer = {
    ...s,
    target: e.target,
    language,
    requires: [...s.requires, 'spelling'],
    support: 'none',
    version: materialVersion,
    reviewed: true,
    helpers: s.helpers.map(lemma => ({ lemma, known: true })),
  }
  const ok = admits(scope, transfer)
  if (ok) totals[2]++
  if (scope.mode !== 'open')
    assert(!admits(scope, { ...transfer, helpers: [{ lemma: 'unknown' }] }))
  return { deck, ok }
}
function verifyProfile({ name, e, deck, ok, reserve }) {
  const [s] = reserve
  if (['family', 'start', 'A1.1'].includes(name) && e.step !== 'A1.1')
    assert(!deck.length && !ok, e.goal + ' starter leak')
  if (name === 'noPast' && [e.target, ...s.requires].includes('past'))
    assert(!deck.length && !ok)
  if (name === 'open' || name === e.step)
    assert(deck.length === 2 && ok, e.goal + ' unavailable on ' + name)
}
export function simulate(rows, language) {
  const now = Date.now(),
    owner = key('synthetic')
  const ps = profiles(language)
  ps.family = changeStep(
    changeStep(ps.start, 'completed', 'A1.1'),
    'current',
    'A1.2'
  )
  ps.noPast = changeKnowledge(ps['B2.3'], 'past', 0)
  const counts = {}
  for (const [name, scope] of Object.entries(ps)) {
    const totals = [0, 0, 0]
    for (const { reserve, reviews, ...e } of rows.filter(
      r => r.language === language
    )) {
      const { deck, ok } = simulateOne({
        now,
        owner,
        scope,
        language,
        e,
        reserve,
        totals,
      })
      verifyProfile({ name, e, deck, ok, reserve })
    }
    counts[name] = totals
  }
  assert.deepEqual(counts.family, counts.start)
  assert(counts.start[0] > 0)
  assert.deepEqual(counts.open, [80, 80, 80])
  return counts
}
const replaceDraft = `  IF old_id IS NULL OR NOT EXISTS(SELECT FROM private.graded_status_v2 s
       WHERE s.edition=old_id AND s.state='ready' AND s.goal=v->>'goal'
         AND s.language=v->>'language' AND s.entry_id=(v->>'entry_id')::uuid
         AND s.revision_id=(v->>'revision_id')::uuid AND s.target=v->>'target' AND s.step=v->>'step')
      OR private.graded_generation_v2(v->>'goal',v->>'language')<>0
      OR EXISTS(SELECT FROM private.graded_attempts_v2 WHERE edition=old_id)
      OR EXISTS(SELECT FROM private.graded_status_v2 s WHERE s.goal=v->>'goal'
                 AND s.language=v->>'language' AND s.edition<>old_id)
    THEN RAISE EXCEPTION 'Stale or served draft'; END IF;
   PERFORM private.graded_change_v2(old_id,'withdraw',0,'7.10.1 reviewed replacement of closed draft');
`
const requireNew = `  IF EXISTS(SELECT FROM private.graded_editions_v2 WHERE goal=v->>'goal' AND language=v->>'language')
   THEN RAISE EXCEPTION 'Use editorial correction workflow'; END IF;
`
// prior pairs are allowed only for a never-served, pinned draft. This is
// deliberately narrower than the 7.5 correction process for a live family.
export function prepareSQL(items, commit, prior = {}) {
  assert.equal(items.length, 160)
  return `BEGIN;
 DO $wave$
 DECLARE v jsonb; id uuid; stamp text; old_id uuid; parent uuid;
 old_ids jsonb:=${json(prior)}; BEGIN
 PERFORM pg_advisory_xact_lock(7620261229);
 IF old_ids<>'{}' THEN PERFORM pg_advisory_xact_lock(7520261229); END IF;
 FOR v IN SELECT value FROM jsonb_array_elements(${json(items)}) LOOP
  id:=(v->>'edition')::uuid;
  IF EXISTS(SELECT FROM private.graded_editions_v2 WHERE edition=id) THEN
    IF NOT EXISTS(SELECT FROM private.graded_status_v2 s JOIN private.graded_editions_v2 e USING(edition)
     JOIN private.graded_reserves_v2 r USING(reserve_id)
     JOIN private.graded_checks_v2 c USING(edition)
     WHERE s.edition=id AND s.state='ready' AND (to_jsonb(e)-'reserve_id')=(v-'reserve'-'reviews')
      AND r.scenes=v->'reserve' AND c.report->'reviews'=v->'reviews'
      AND private.graded_source_current_v2(id) AND private.graded_pass_v2(id,c.report))
    THEN RAISE EXCEPTION 'Existing edition mismatch'; END IF;
    CONTINUE;
  END IF;
  old_id:=(old_ids->>(id::text))::uuid;
  parent:=NULL;
${Object.keys(prior).length ? replaceDraft : requireNew}
  INSERT INTO private.graded_reserves_v2 VALUES(id,v->'reserve');
  INSERT INTO private.graded_editions_v2 SELECT * FROM jsonb_populate_record(NULL::private.graded_editions_v2,
   (v-'reserve'-'reviews')||jsonb_build_object('reserve_id',id));
  IF old_id IS NOT NULL AND private.graded_identity_v2(old_id)=private.graded_identity_v2(id)
   THEN parent:=old_id; END IF;
  stamp:=private.graded_submit_v2(id,parent);
  PERFORM private.graded_finish_v2(id,jsonb_build_object('fingerprint',stamp,'decision','accept',
   'schema',true,'meaning',true,'distinct',true,'scope',true,'reviews',v->'reviews','sameMeaning',parent IS NOT NULL,'disputes','[]'::jsonb));
 END LOOP;
 -- Exercise the real historical boundaries, then undo *only* this simulation.
 BEGIN
  PERFORM private.graded_bind_v2(e.edition) FROM private.graded_editions_v2 e
   WHERE e.edition IN (${items
     .map(e => {
       assert.match(e.edition, /^[a-f0-9-]{36}$/)
       return "'" + e.edition + "'"
     })
     .join(',')});
  RAISE EXCEPTION USING ERRCODE='W7600',MESSAGE='End boundary simulation';
 EXCEPTION WHEN SQLSTATE 'W7600' THEN NULL;
 END;
 END $wave$;
 ${commit ? 'COMMIT' : 'ROLLBACK'};
 SELECT count(*)::int AS ready FROM private.graded_status_v2 WHERE state='ready'
 AND edition IN (${items.map(e => "'" + e.edition + "'").join(',')});`
}
export function release(data, commit) {
  assert.equal(data.ready.length, 80)
  assert.equal(data.errors.length, 0)
  const items = data.ready.flatMap(x => languages.map(l => edition(x, l)))
  assert.equal(new Set(items.map(i => i.edition)).size, 160)
  const counts = languages.map(lang => simulate(items, lang))
  assert.deepEqual(...counts)
  const steps = Object.fromEntries(
    courseSteps.map(step => [
      step,
      items.filter(i => i.step === step).length / 2,
    ])
  )
  const [status] = query(prepareSQL(items, commit), true)
  if (commit) assert.equal(status.ready, 160)
  return { steps, counts: counts[0], status, digest: hash(items) }
}
