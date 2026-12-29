import assert from 'node:assert/strict'
import { examplesQuery } from './overlap.mjs'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Buffer } from 'node:buffer'
import { sourcesMatch, sourcesQuery } from './goals.mjs'

const project = 'josxavjbcjbcjgulwcyy'
export function query(sql, write = false) {
  const dir = mkdtempSync(join(tmpdir(), 'wd-graded-'))
  try {
    const path = join(dir, 'query.sql')
    writeFileSync(path, sql, { mode: 0o600 })
    const out = execFileSync(
      'supabase',
      [
        'db',
        'query',
        '--remote=' + project,
        write ? '--yes' : '--read-only',
        '-o',
        'json',
        '--file',
        path,
      ],
      {
        stdio: ['ignore', 'pipe', 'pipe'],
        encoding: 'utf8',
        timeout: 60000,
        maxBuffer: 16 * 1024 * 1024,
      }
    )
    const { rows } = JSON.parse(out)
    assert(Array.isArray(rows))
    return rows
  } catch (e) {
    const reason = String(e.stderr).match(
      /Trial budget exceeded|Stale or repeated work|permission denied|Login required|relation .* does not exist/i
    )?.[0]
    throw Error(
      'Editorial ledger request failed: ' + (reason ?? e.status ?? 'unknown')
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
// Encode all external data as a single JSON value, never SQL syntax.
export const json = x =>
  `convert_from(decode('${Buffer.from(JSON.stringify(x)).toString('base64')}','base64'),'UTF8')::jsonb`
const label = s => {
  assert.match(s, /^wd74-[0-9a-f]{40}$/)
  return "'" + s + "'"
}
const receipt = s => {
  assert.match(s, /^batches\/[a-zA-Z0-9_-]+$/)
  return "'" + s + "'"
}
export const checkSources = () =>
  assert(
    sourcesMatch(query(sourcesQuery())),
    'Dictionary changed. Stop and re-review the input.'
  )
export const examples = () => query(examplesQuery())
// Historical trial reports retain their original population. The SQL cap
// still includes every wave, even when running an older client.
export const ledger = (includeBank = false) =>
  query(
    // One snapshot even when the CLI limits the number of result rows.
    `with ordered as (
      select job,attempt,stage,display,provider,ceiling,charged,state,result,
        row_number() over(order by created_at,attempt,job) as seq
      from private.graded_batch_v1
      ${includeBank ? '' : "where left(display,9) <> 'wd74-760a'"}
    )
    select jsonb_agg(to_jsonb(o)-'seq' order by seq) as entries
    from ordered o group by (seq-1)/100 order by (seq-1)/100`
  ).flatMap(page => {
    assert(Array.isArray(page.entries))
    return page.entries
  })
export function reserve(display, stage, rows) {
  assert(['generate', 'solve', 'review', 'resolve'].includes(stage))
  return query(
    `select private.graded_reserve_v1(${label(display)},'${stage}',${json(rows)}) granted`,
    true
  )[0].granted
}
export function attach(display, provider) {
  const token = receipt(provider)
  const changed = query(
    `update private.graded_batch_v1 set provider=${token}
 where display=${label(display)} and (provider is null or provider=${token}) returning job`,
    true
  )
  assert(changed.length, 'Receipt does not match')
}
export function settle(display, provider, values) {
  query(
    `update private.graded_batch_v1 b set state=w.state,charged=w.charged,result=w.result
 from jsonb_to_recordset(${json(values)}) w(job text,state text,charged bigint,result jsonb)
 where b.display=${label(display)} and b.provider=${receipt(provider)} and b.state='held' and w.job=b.job returning b.job`,
    true
  )
}
// Append a pinned editorial revision alongside the untouched response.
export function appendEdits(values, revision = 1) {
  assert(revision === 1 || revision === 2)
  const field = revision === 1 ? 'editorial' : 'editorial2'
  const rows = query(
    `update private.graded_batch_v1 b
 set result=jsonb_set(b.result,'{${field}}',w.edit)
 from jsonb_to_recordset(${json(values)}) w(job text,edit jsonb)
 where b.job=w.job and b.state='done' and b.stage='generate'
 and (${revision}=1 or b.result ? 'editorial')
 and (not b.result ? '${field}' or b.result->'${field}'=w.edit)
 returning b.job`,
    true
  )
  assert.equal(rows.length, values.length)
}
