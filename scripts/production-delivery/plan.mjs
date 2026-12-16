import { execFileSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { strict as assert } from 'node:assert'

// Last verified manual web and both OTA releases before automation.
export const baseline = '5006a1b62d033853bac9826a84fc338eca473eb0'
const repo = 'oldrefery/dutch-learning-app'
export const sha = process.env.GITHUB_SHA
export const gh = path =>
  JSON.parse(execFileSync('gh', ['api', 'repos/' + repo + '/' + path]))

export function targets(files) {
  const relevant = files.filter(
    path =>
      !(
        // Private migrations advance the schema watermark without changing runtime code.
        path === 'packages/supabase-contracts/target-schema.json' ||
        path ===
          'packages/supabase-contracts/src/database.target.generated.ts' ||
        // The overlay contains only TS types. A test guards against runtime exports.
        path === 'packages/supabase-contracts/src/database.ts' ||
        /(^|\/)(__tests__|__mocks__|e2e|\.maestro)\//.test(path) ||
        /\.(test|spec)\.[jt]sx?$|\.md$/.test(path) ||
        /^apps\/(mobile|web)\/(jest\.|eslint\.|playwright\.|env\.)/.test(path)
      )
  )
  const shared = relevant.some(path =>
    /^(packages\/|package(-lock)?\.json$|\.npmrc$|\.nvmrc$)/.test(path)
  )
  return {
    web:
      shared ||
      relevant.some(
        path => path.startsWith('apps/web/') || path === '.vercelignore'
      ),
    ota: shared || relevant.some(path => path.startsWith('apps/mobile/')),
    backend: relevant.some(path =>
      /^supabase\/(migrations|functions)\//.test(path)
    ),
  }
}

export function assertMain() {
  assert.equal(process.env.GITHUB_REPOSITORY, repo)
  assert.equal(process.env.GITHUB_REF, 'refs/heads/main')
  assert.equal(process.env.GITHUB_EVENT_NAME, 'push')
  assert.equal(
    execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    sha
  )
  assert.equal(gh('commits/main').sha, sha, 'A newer revision reached main')
}

// Never assume HEAD^ was released. A cancelled run or a failed deployment
// must remain in the diff, even when the next merge changes only docs.
export function lastSuccess(target, get = gh) {
  for (let page = 1; ; page++) {
    const deployments = get(
      'deployments?environment=woordenaar-' +
        target +
        '-production&per_page=100&page=' +
        page
    )
    for (const deployment of deployments) {
      if (
        deployment.ref !== 'main' &&
        deployment.ref !== 'refs/heads/main' &&
        deployment.ref !== deployment.sha
      )
        continue
      const statuses = get('deployments/' + deployment.id + '/statuses')
      if (statuses.some(status => status.state === 'success'))
        return deployment.sha
    }
    if (deployments.length < 100) return baseline
  }
}

function changes(base) {
  assert.match(base, /^[a-f0-9]{40}$/)
  execFileSync('git', ['merge-base', '--is-ancestor', base, sha])
  const paths = execFileSync(
    'git',
    ['diff', '--no-renames', '--name-only', '-z', base, sha],
    { encoding: 'utf8' }
  )
  return targets(paths.split('\0'))
}

if (import.meta.main) {
  assertMain()
  if (process.argv[2] !== 'guard') {
    const plan = {}
    for (const target of ['web', 'ota']) {
      const base = lastSuccess(target)
      plan[target] = changes(base)[target]
      console.log(
        target,
        base,
        '→',
        sha,
        plan[target] ? 'release' : 'unchanged'
      )
    }
    if (
      (plan.web || plan.ota) &&
      changes(process.env.PRODUCTION_BACKEND_SHA || baseline).backend
    )
      throw Error(
        'Confirm production Supabase deployment with PRODUCTION_BACKEND_SHA before releasing clients'
      )
    for (const [target, selected] of Object.entries(plan))
      appendFileSync(process.env.GITHUB_OUTPUT, target + '=' + selected + '\n')
  }
}
