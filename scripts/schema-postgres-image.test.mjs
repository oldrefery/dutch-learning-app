import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { pullSchemaPostgres } from './schema-postgres-image.mjs'

const image = 'postgres@sha256:' + 'a'.repeat(64)
const primary = 'mirror.gcr.io/library/' + image
const backup = 'public.ecr.aws/docker/library/' + image

test('a successful pull selects the exact digest without another request', () => {
  const calls = []
  const selected = pullSchemaPostgres(image, (...args) => calls.push(args))
  assert.equal(selected, primary)
  assert.deepEqual(calls, [['docker', ['pull', primary]]])
})

test('a mirror failure preserves the digest when switching registries', () => {
  const calls = []
  const selected = pullSchemaPostgres(image, (...args) => {
    calls.push(args)
    if (calls.length === 1) throw new Error('registry unavailable')
  })
  assert.equal(selected, backup)
  assert.deepEqual(calls, [
    ['docker', ['pull', primary]],
    ['docker', ['pull', backup]],
  ])
})

test('both pull failures block verification and retain their diagnostics', () => {
  assert.throws(
    () =>
      pullSchemaPostgres(image, () => {
        throw new Error('pull failed')
      }),
    error => error instanceof AggregateError && error.errors.length === 2
  )
})

test('reject tags, other repositories and malformed digests before pull', () => {
  for (const ref of [
    'postgres:16',
    'example.org/' + image,
    image.slice(0, -1),
  ]) {
    assert.throws(() => pullSchemaPostgres(ref, assert.fail), /digest-pinned/)
  }
})
