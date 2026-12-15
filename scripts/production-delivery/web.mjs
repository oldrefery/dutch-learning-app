import { strict as assert } from 'node:assert'
import { setTimeout as sleep } from 'node:timers/promises'
import { assertMain, sha } from './plan.mjs'

const project = 'prj_AOPsndnmPiS7TSHfk6fTYuO9hZs4'
const team = 'team_SrQAwLVdBT8RevDdFwTk6kEg'
const repoId = 1049799465
const domain = 'woordenaar.app'
const deployments = '/v13/deployments'

// Project-scoped tokens cannot perform the CLI's user lookup. Only access
// deployment and promotion endpoints, never account or team resources.
async function vercel(path, payload) {
  assert.ok(process.env.VERCEL_TOKEN, 'Missing VERCEL_TOKEN')
  const response = await fetch(
    'https://api.vercel.com' + path + '?teamId=' + team,
    {
      method: payload ? 'POST' : 'GET',
      headers: {
        authorization: 'Bearer ' + process.env.VERCEL_TOKEN,
        'content-type': 'application/json',
      },
      body: JSON.stringify(payload),
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
    }
  )
  assert.ok(response.ok, 'Vercel ' + path + ' HTTP ' + response.status)
  if (path.startsWith(deployments)) return response.json()
}

function verifyDeployment(deployment) {
  assert.match(deployment.id, /^dpl_[a-zA-Z0-9]+$/)
  assert.equal(deployment.projectId, project)
  assert.equal(deployment.target, 'production')
  assert.equal(deployment.readyState, 'READY')
  return deployment
}

export async function smoke() {
  const page = await fetch('https://' + domain, {
    signal: AbortSignal.timeout(15000),
  })
  assert.equal(new URL(page.url).hostname, domain)
  assert.equal(page.status, 200)
  assert.match(await page.text(), /De Woordenaar/i)
}

export async function checkWebAccess(request = vercel, verifySite = smoke) {
  const current = verifyDeployment(await request(deployments + '/' + domain))
  const byId = verifyDeployment(await request(deployments + '/' + current.id))
  assert.equal(byId.id, current.id)
  await verifySite()
  console.log('Verified Vercel deployment and website', domain, current.id)
}

async function stage(revision, request, wait) {
  const source = { type: 'github', repoId, ref: 'main', sha: revision }
  const created = await request(deployments, {
    project,
    name: 'woordenaar-web',
    target: 'production',
    // Same per-deployment option as Vercel CLI --skip-domain.
    autoAssignCustomDomains: false,
    gitSource: source,
  })
  assert.match(created.id, /^dpl_[a-zA-Z0-9]+$/)
  console.log('Staged deployment', created.id)
  for (let attempt = 0; attempt < 90; attempt++) {
    const build = await request(deployments + '/' + created.id)
    assert.equal(build.id, created.id)
    if (build.readyState === 'READY') {
      verifyDeployment(build)
      assert.equal(build.gitSource?.type, source.type)
      assert.equal(String(build.gitSource.repoId), String(repoId))
      assert.equal(build.gitSource.ref, source.ref)
      assert.equal(build.gitSource.sha, revision)
      return build
    }
    assert.ok(
      ['INITIALIZING', 'QUEUED', 'BUILDING', 'PENDING'].includes(
        build.readyState
      ),
      'Unexpected Vercel build state: ' + build.readyState
    )
    await wait(10000)
  }
  throw Error('Vercel build timed out')
}

export async function releaseWeb({
  revision = sha,
  guard = assertMain,
  request = vercel,
  verifySite = smoke,
  wait = sleep,
} = {}) {
  guard()
  assert.match(revision, /^[a-f0-9]{40}$/)
  const current = async () =>
    verifyDeployment(await request(deployments + '/' + domain))
  const previous = await current()
  console.log('Previous deployment', previous.id)
  if ((previous.gitSource?.sha ?? previous.meta?.githubCommitSha) === revision)
    return verifySite()
  const next = await stage(revision, request, wait)
  assert.equal(
    (await current()).id,
    previous.id,
    'Production changed during build'
  )
  guard()
  await request('/v10/projects/' + project + '/promote/' + next.id, {})
  for (let attempt = 0; attempt < 12; attempt++) {
    if ((await current()).id === next.id) {
      await verifySite()
      console.log('Verified', domain, next.id, revision)
      return
    }
    await wait(5000)
  }
  throw Error('Production domain did not switch to ' + next.id)
}

if (import.meta.main) await releaseWeb()
