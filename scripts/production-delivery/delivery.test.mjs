import { Buffer } from 'node:buffer'
import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { transpileModule, ModuleKind } from 'typescript'
import { targets, baseline, lastSuccess } from './plan.mjs'
import { checkChannel, checkEnv, releaseConfig } from './mobile.mjs'
import { open, seal } from './archive.mjs'

test('infrastructure, documentation and tests alone publish nothing', () => {
  assert.deepEqual(
    targets([
      '.github/workflows/quality.yml',
      '.github/workflows/production-access.yml',
      'docs/sample.md',
      'apps/mobile/src/__tests__/example.ts',
      'apps/web/e2e/home.ts',
      'packages/domain/src/review.test.ts',
      'apps/mobile/.maestro/test.yaml',
      'scripts/production-delivery/web.mjs',
    ]),
    { web: false, ota: false, backend: false }
  )
})
test('access checks are manual and preserve both deployment baselines', () => {
  const workflow = readFileSync(
    new URL('../../.github/workflows/production-access.yml', import.meta.url),
    'utf8'
  )
  assert.match(workflow, /^on:\s+workflow_dispatch:\s+permissions:/m)
  for (const target of ['web', 'ota']) {
    assert.ok(
      workflow.includes(
        'name: woordenaar-' + target + '-production\n      deployment: false'
      )
    )
  }
  assert.doesNotMatch(
    workflow,
    /eas update|vercel (deploy|promote)|sourcemaps upload|upload-artifact/
  )
})
test('only a successful main push can plan releases and each job reads its own secrets', () => {
  const workflow = readFileSync(
    new URL('../../.github/workflows/quality.yml', import.meta.url),
    'utf8'
  )
  const [checks, plan, web, ota] = workflow.split(/^  (?:plan|web|ota):$/m)
  assert.match(
    plan,
    /needs: \[lint-e2e-tests, database, web-fixtures, quality\]/
  )
  assert.match(plan, /github\.repository == 'oldrefery\/dutch-learning-app'/)
  assert.match(
    plan,
    /github\.event_name == 'push' && github\.ref == 'refs\/heads\/main'/
  )
  assert.match(plan, /vars\.PRODUCTION_DELIVERY_PAUSED != 'true'/)
  assert.doesNotMatch(checks + plan, /secrets\.|secrets: inherit/)
  assert.match(web, /needs: plan\s+if: needs\.plan\.outputs\.web == 'true'/)
  assert.match(web, /name: woordenaar-web-production/)
  assert.match(web, /secrets\.VERCEL_TOKEN/)
  assert.doesNotMatch(
    web,
    /secrets\.(EXPO_TOKEN|SENTRY_AUTH_TOKEN|OTA_ARCHIVE_KEY)/
  )
  assert.match(ota, /needs: plan\s+if: needs\.plan\.outputs\.ota == 'true'/)
  assert.match(ota, /environment: woordenaar-ota-production/)
  assert.match(ota, /secrets\.EXPO_TOKEN/)
  assert.match(ota, /secrets\.SENTRY_AUTH_TOKEN/)
  assert.match(ota, /secrets\.OTA_ARCHIVE_KEY/)
  assert.doesNotMatch(ota, /secrets\.VERCEL_TOKEN/)
})
test('a type-only RPC overlay alongside a web change does not publish an OTA', () => {
  const path = 'packages/supabase-contracts/src/database.ts'
  const source = readFileSync(new URL('../../' + path, import.meta.url), 'utf8')
  const { outputText } = transpileModule(source, {
    compilerOptions: { module: ModuleKind.ESNext, removeComments: true },
  })
  assert.equal(outputText.trim(), 'export {};')
  assert.deepEqual(
    targets([path, 'apps/web/src/features/search/repository.ts']),
    {
      web: true,
      ota: false,
      backend: false,
    }
  )
})
test('web, mobile, shared packages and backend are selected independently', () => {
  assert.deepEqual(targets(['apps/web/src/app/page.tsx']), {
    web: true,
    ota: false,
    backend: false,
  })
  assert.deepEqual(targets(['apps/mobile/src/app/card.tsx']), {
    web: false,
    ota: true,
    backend: false,
  })
  for (const path of [
    'packages/domain/src/index.ts',
    'package-lock.json',
    'packages/content/src/data.json',
  ])
    assert.deepEqual(targets([path]), { web: true, ota: true, backend: false })
  assert.deepEqual(
    targets([
      'supabase/migrations/new.sql',
      'packages/supabase-contracts/target-schema.json',
      'packages/supabase-contracts/src/database.target.generated.ts',
    ]),
    { web: false, ota: false, backend: true }
  )
  assert.equal(targets(['packages/supabase-contracts/src/index.ts']).ota, true)
  assert.equal(targets(['supabase/functions/a/index.ts']).backend, true)
})
test('failed and unfinished deployments do not advance the baseline', () => {
  const results = {
    'deployments?environment=woordenaar-web-production&per_page=100&page=1': [
      { id: 3, ref: 'main', sha: 'new' },
      { id: 2, ref: 'main', sha: 'broken' },
      { id: 1, ref: 'main', sha: 'released' },
    ],
    'deployments/3/statuses': [{ state: 'in_progress' }],
    'deployments/2/statuses': [{ state: 'failure' }],
    'deployments/1/statuses': [{ state: 'success' }],
  }
  assert.equal(
    lastSuccess('web', path => results[path]),
    'released'
  )
  assert.equal(
    lastSuccess('ota', () => []),
    baseline
  )
})
test('release is pinned to the reviewed application and native version', () => {
  const source = () =>
    JSON.parse(
      readFileSync(new URL('../../apps/mobile/app.base.json', import.meta.url))
    )
  const config = releaseConfig(source())
  assert.equal(config.expo.version, '2.6.4')
  assert.equal(config.expo.ios.buildNumber, '99')
  assert.equal(config.expo.android.versionCode, 99)
  config.expo.ios.buildNumber = '98'
  assert.throws(() => releaseConfig(config))
  const other = source()
  other.expo.extra.eas.projectId = 'pilot'
  assert.throws(() => releaseConfig(other))
})
test('reject split traffic or a pilot branch', () => {
  const branch = {
    id: '019ca58c-3911-7abc-af77-1c19784f14f3',
    name: 'production',
  }
  const channel = {
    name: 'production',
    updateBranches: [branch],
    branchMapping: JSON.stringify({
      data: [{ branchId: branch.id, branchMappingLogic: 'true' }],
    }),
  }
  checkChannel(channel)
  assert.throws(() =>
    checkChannel({ ...channel, updateBranches: [branch, branch] })
  )
  assert.throws(() =>
    checkChannel({ ...channel, updateBranches: [{ ...branch, name: 'pilot' }] })
  )
  assert.throws(() =>
    checkChannel({ ...channel, branchMapping: '{"data":[]}' })
  )
})
test('QA, other databases and dev credentials cannot enter the production export', () => {
  const env = {
    EXPO_PUBLIC_SUPABASE_URL: 'https://josxavjbcjbcjgulwcyy.supabase.co',
    EXPO_PUBLIC_SUPABASE_ANON_KEY: 'test',
    EXPO_PUBLIC_SENTRY_DSN: 'test',
    EXPO_PUBLIC_PREPOSITION_PRACTICE_MODE: 'sync',
    EXPO_PUBLIC_E2E_TEST_MODE: 'false',
    WOORDENAAR_QA_BUILD: 'false',
    EXPO_PUBLIC_DICTIONARY_CONTENT_ENABLED: 'true',
    EXPO_PUBLIC_DICTIONARY_FOLLOWING_ENABLED: 'true',
    EXPO_PUBLIC_DICTIONARY_SHARED_ANALYSIS_ENABLED: 'true',
    EXPO_PUBLIC_DICTIONARY_FOLLOWING_IMPORTS_ENABLED: 'true',
  }
  checkEnv(env)
  for (const key of [
    'EXPO_PUBLIC_SUPABASE_URL',
    'WOORDENAAR_QA_BUILD',
    'EXPO_PUBLIC_DEV_USER_EMAIL',
    'EXPO_PUBLIC_E2E_TEST_MODE',
  ])
    assert.throws(() => checkEnv({ ...env, [key]: 'true' }))
})
test('encrypted recovery is tied to one commit and fails closed on tampering', () => {
  const key = randomBytes(32)
  const data = Buffer.from('bundle and map')
  const archive = seal(data, key, baseline)
  assert.deepEqual(open(archive, key, baseline), data)
  assert.throws(() => open(archive, key, 'other'))
  archive[30] ^= 1
  assert.throws(() => open(archive, key, baseline))
})
