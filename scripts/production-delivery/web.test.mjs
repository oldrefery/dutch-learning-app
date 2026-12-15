import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { checkWebAccess, releaseWeb } from './web.mjs'

const projectId = 'prj_AOPsndnmPiS7TSHfk6fTYuO9hZs4'
const revision = 'a'.repeat(40)
const source = {
  type: 'github',
  repoId: 1049799465,
  ref: 'main',
  sha: revision,
}
const previous = {
  id: 'dpl_previous',
  projectId,
  target: 'production',
  readyState: 'READY',
}
const next = { ...previous, id: 'dpl_next', gitSource: source }
const byDomain = '/v13/deployments/woordenaar.app'
const create = '/v13/deployments'
const promote = '/v10/projects/' + projectId + '/promote/dpl_next'

function fixture(replies) {
  const events = []
  const request = async (path, payload) => {
    events.push(payload ? ['POST', path, payload] : ['GET', path])
    assert.ok(replies.length, 'Unexpected request')
    return replies.shift()
  }
  const verifySite = async () => events.push('site')
  const options = {
    revision,
    request,
    verifySite,
    guard: () => events.push('main'),
    wait: async () => {},
  }
  return { options, events }
}

test('credential check reads the same deployment twice without account access or writes', async () => {
  const { options, events } = fixture([previous, previous])
  await checkWebAccess(options.request, options.verifySite)
  assert.deepEqual(events, [
    ['GET', byDomain],
    ['GET', create + '/dpl_previous'],
    'site',
  ])
})

test('only promote a ready, SHA-pinned GitHub build after rechecking main and domain', async () => {
  const { options, events } = fixture([
    previous,
    { id: next.id },
    { ...next, readyState: 'BUILDING' },
    next,
    previous,
    {},
    previous,
    next,
  ])
  await releaseWeb(options)
  assert.deepEqual(events, [
    'main',
    ['GET', byDomain],
    [
      'POST',
      create,
      {
        project: projectId,
        name: 'woordenaar-web',
        target: 'production',
        autoAssignCustomDomains: false,
        gitSource: source,
      },
    ],
    ['GET', create + '/dpl_next'],
    ['GET', create + '/dpl_next'],
    ['GET', byDomain],
    'main',
    ['POST', promote, {}],
    ['GET', byDomain],
    ['GET', byDomain],
    'site',
  ])
})

test('a different repository, branch, revision, project or failed build cannot be promoted', async () => {
  for (const override of [
    { projectId: 'another' },
    { target: null },
    { readyState: 'ERROR' },
    { gitSource: undefined },
    { gitSource: { ...source, repoId: 0 } },
    { gitSource: { ...source, ref: 'other' } },
    { gitSource: { ...source, sha: 'b'.repeat(40) } },
  ]) {
    const { options, events } = fixture([
      previous,
      next,
      { ...next, ...override },
      previous,
      {},
      next,
    ])
    await assert.rejects(releaseWeb(options))
    assert.ok(!events.some(event => event[1] === promote))
  }
})

test('domain changes during staging stop promotion', async () => {
  const { options, events } = fixture([
    previous,
    next,
    next,
    { ...previous, id: 'dpl_other' },
  ])
  await assert.rejects(releaseWeb(options), /Production changed/)
  assert.ok(!events.some(event => event[1] === promote))
})

test('a superseding main revision stops promotion', async () => {
  const { options, events } = fixture([previous, next, next, previous])
  let checks = 0
  options.guard = () => {
    if (++checks === 2) throw Error('stale revision')
  }
  await assert.rejects(releaseWeb(options), /stale revision/)
  assert.ok(!events.some(event => event[1] === promote))
})

test('retries check an already live revision without a duplicate deployment', async () => {
  const { options, events } = fixture([next])
  await releaseWeb(options)
  assert.deepEqual(events, ['main', ['GET', byDomain], 'site'])
})
