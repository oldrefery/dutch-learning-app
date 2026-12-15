import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import { assertMain, sha } from './plan.mjs'

const project = 'prj_AOPsndnmPiS7TSHfk6fTYuO9hZs4'
const team = 'team_SrQAwLVdBT8RevDdFwTk6kEg'
const domain = 'woordenaar.app'
async function inspect(name) {
  const response = await fetch(
    'https://api.vercel.com/v13/deployments/' + name + '?teamId=' + team,
    {
      headers: { authorization: 'Bearer ' + process.env.VERCEL_TOKEN },
      signal: AbortSignal.timeout(15000),
    }
  )
  assert.ok(response.ok, 'Vercel inspect HTTP ' + response.status)
  const deployment = await response.json()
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

function vercel(...args) {
  return execFileSync(
    'vercel',
    [
      ...args,
      '--scope',
      'rustems-projects',
      '--token',
      process.env.VERCEL_TOKEN,
    ],
    {
      env: { ...process.env, VERCEL_PROJECT_ID: project, VERCEL_ORG_ID: team },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'inherit'],
    }
  )
}

export async function checkWebAccess() {
  assert.ok(process.env.VERCEL_TOKEN, 'Missing VERCEL_TOKEN')
  const current = await inspect(domain)
  let summary
  try {
    summary = JSON.parse(vercel('inspect', domain, '--json'))
  } catch {
    // The failed command can contain the token in its arguments.
    throw Error('Vercel CLI could not inspect the production domain')
  }
  assert.equal(summary.id, current.id)
  await smoke()
  console.log('Verified Vercel API, CLI and website', domain, current.id)
}

async function release() {
  assertMain()
  assert.ok(process.env.VERCEL_TOKEN, 'Missing VERCEL_TOKEN')
  const previous = await inspect(domain)
  console.log('Previous deployment', previous.id)
  if (previous.meta.githubCommitSha === sha) return smoke()
  const url = vercel(
    'deploy',
    '--prod',
    '--yes',
    '--skip-domain',
    '--meta',
    'githubCommitSha=' + sha,
    '--meta',
    'githubCommitRef=main'
  ).trim()
  const hostname = new URL(url).hostname
  assert.ok(hostname.endsWith('.vercel.app'))
  const next = await inspect(hostname)
  assert.equal(next.meta.githubCommitSha, sha)
  assert.equal(
    (await inspect(domain)).id,
    previous.id,
    'Production changed during build'
  )
  assertMain()
  vercel('promote', url, '--yes')
  for (let attempt = 0; attempt < 12; attempt++) {
    if ((await inspect(domain)).id === next.id) {
      await smoke()
      console.log('Verified', domain, next.id, sha)
      return
    }
    await sleep(5000)
  }
  throw Error('Production domain did not switch to ' + next.id)
}

if (import.meta.main) {
  // Avoid printing CLI arguments, which include the Vercel credential.
  try {
    await release()
  } catch (error) {
    console.error(error.cmd ? 'Vercel CLI failed' : error.message)
    process.exitCode = 1
  }
}
