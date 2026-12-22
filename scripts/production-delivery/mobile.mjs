import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { assertMain, sha } from './plan.mjs'

const platformFlag = '--platform'
const project = 'd968536e-1e9b-4224-9ed7-a1e9c6d821c8'
const endpoint = 'https://u.expo.dev/' + project
const database = 'https://josxavjbcjbcjgulwcyy.supabase.co'
export const runtimes = {
  ios: 'dca77c80f40f4b0bb099860315620a6bd93f182d',
  android: 'a1dff05d9b68f2b5929226385ce3905ba932a88c',
}
const platforms = Object.keys(runtimes)
const bin = '../../node_modules/.bin/'
const json = file => JSON.parse(readFileSync(file, 'utf8'))
const cli = (tool, ...args) =>
  JSON.parse(execFileSync(tool, args, { maxBuffer: 8 * 1024 * 1024 }))
const eas = (...args) => cli('eas', ...args, '--non-interactive', '--json')

export function releaseConfig(config) {
  const app = config.expo
  assert.equal(app.owner, 'oldrefery')
  assert.equal(app.slug, 'dutch-learning-app')
  assert.equal(app.extra.eas.projectId, project)
  assert.equal(app.updates.url, endpoint)
  assert.equal(app.runtimeVersion.policy, 'fingerprint')
  assert.equal(app.version, '2.6.4')
  assert.equal(app.ios.buildNumber, '99')
  assert.equal(app.android.versionCode, 99)
  return config
}

export function checkChannel(channel) {
  assert.equal(channel.name, 'production')
  const [branch] = channel.updateBranches
  assert.equal(channel.updateBranches.length, 1)
  assert.equal(branch.name, 'production')
  assert.equal(branch.id, '019ca58c-3911-7abc-af77-1c19784f14f3')
  assert.deepEqual(JSON.parse(channel.branchMapping).data, [
    { branchId: branch.id, branchMappingLogic: 'true' },
  ])
}

export function checkEnv(env) {
  assert.equal(env.EXPO_PUBLIC_SUPABASE_URL, database)
  assert.ok(env.EXPO_PUBLIC_SUPABASE_ANON_KEY && env.EXPO_PUBLIC_SENTRY_DSN)
  assert.equal(env.EXPO_PUBLIC_PREPOSITION_PRACTICE_MODE, 'sync')
  assert.equal(env.EXPO_PUBLIC_E2E_TEST_MODE, 'false')
  assert.equal(env.WOORDENAAR_QA_BUILD, 'false')
  assert.ok(!Object.keys(env).some(k => k.startsWith('EXPO_PUBLIC_DEV_USER_')))
  for (const flag of [
    'CONTENT',
    'FOLLOWING',
    'SHARED_ANALYSIS',
    'FOLLOWING_IMPORTS',
  ])
    assert.equal(env['EXPO_PUBLIC_DICTIONARY_' + flag + '_ENABLED'], 'true')
}

function fingerprint() {
  assert.equal(
    process.env.GITHUB_ACTIONS,
    'true',
    'Use a disposable Actions checkout'
  )
  const config = releaseConfig(json('app.base.json'))
  writeFileSync('app.base.json', JSON.stringify(config, null, 2) + '\n')
  for (const p of platforms) {
    const { hash } = cli(
      bin + 'expo-updates',
      'fingerprint:generate',
      platformFlag,
      p
    )
    console.log(p, hash)
    assert.equal(hash, runtimes[p], p + ' requires a reviewed native runtime')
  }
}

function inspect(p) {
  const dir = 'dist-' + p
  const bundle = dir + '/' + json(dir + '/metadata.json').fileMetadata[p].bundle
  const bytes = readFileSync(bundle)
  const map = json(bundle + '.map')
  assert.match(map.debugId, /^[a-f0-9-]{36}$/i)
  assert.ok(
    bytes.includes(map.debugId) &&
      bytes.includes(database) &&
      !bytes.includes('test.dutch.app@')
  )
  if (map.debug_id) assert.equal(map.debug_id, map.debugId)
  console.log(p, 'Debug ID', map.debugId)
  return {
    dir,
    bundle,
    map,
    hash: createHash('sha256').update(bytes).digest('base64url'),
  }
}

export async function live(p, allowEmpty = false) {
  const response = await fetch(endpoint, {
    signal: AbortSignal.timeout(20000),
    headers: {
      'expo-protocol-version': '1',
      'expo-platform': p,
      'expo-runtime-version': runtimes[p],
      'expo-channel-name': 'production',
      accept: 'multipart/mixed,application/expo+json,application/json',
    },
  })
  // A new native fingerprint has no OTA before its first publication.
  if (allowEmpty && response.status === 204) return null
  assert.equal(response.status, 200)
  const line = (await response.text())
    .split(/\r?\n/)
    .find(x => x.startsWith('{') && x.includes('launchAsset'))
  const manifest = JSON.parse(line)
  assert.equal(manifest.runtimeVersion, runtimes[p])
  assert.ok(manifest.id && manifest.launchAsset.hash)
  return manifest
}

export async function checkExpoAccess() {
  assert.ok(process.env.EXPO_TOKEN, 'Missing EXPO_TOKEN')
  checkChannel(eas('channel:view', 'production').currentPage)
  for (const p of platforms) {
    const manifest = await live(p)
    console.log('Verified production manifest', p, manifest.id)
  }
}

async function publish(p) {
  const { dir, hash } = inspect(p)
  checkChannel(eas('channel:view', 'production').currentPage)
  const current = await live(p, true)
  if (current?.launchAsset.hash === hash) {
    console.log(p, 'Already live', current.id)
    return
  }
  assertMain()
  const results = eas(
    'update',
    '--channel',
    'production',
    platformFlag,
    p,
    '--environment',
    'production',
    '--message',
    'main ' + sha + ' (2.6.4 build 99)',
    '--skip-bundler',
    '--input-dir',
    dir
  )
  assert.equal(results.length, 1)
  const [update] = results
  assert.equal(update.platform, p)
  assert.equal(update.branch, 'production')
  assert.equal(update.runtimeVersion, runtimes[p])
  console.log(p, 'Published', update.group, update.id)
  for (let i = 0; i < 12; i++) {
    const manifest = await live(p)
    if (manifest.id === update.id) {
      assert.equal(manifest.launchAsset.hash, hash)
      console.log(p, 'Verified live SHA-256', hash)
      return
    }
    await sleep(5000)
  }
  throw Error('Expo did not serve the expected manifest')
}

async function maps(p) {
  const { bundle, map } = inspect(p)
  writeFileSync(
    bundle + '.map',
    JSON.stringify({ ...map, debug_id: map.debugId })
  )
  for (let i = 0; i < 3; i++) {
    try {
      const report = execFileSync(
        bin + 'sentry-cli',
        [
          'sourcemaps',
          'upload',
          '--debug-id-reference',
          bundle,
          bundle + '.map',
        ],
        { encoding: 'utf8' }
      )
      assert.ok(
        report.includes(map.debugId),
        'Sentry did not report the expected Debug ID'
      )
      console.log(p, 'Sentry upload verified', map.debugId)
      return
    } catch (error) {
      if (i === 2) throw error
      await sleep(10000)
    }
  }
}

if (import.meta.main) {
  const [, , command, platform] = process.argv
  switch (command) {
    case 'fingerprint':
      fingerprint()
      break
    case 'export':
      checkEnv(process.env)
      for (const p of platforms) {
        execFileSync(
          bin + 'expo',
          [
            'export',
            platformFlag,
            p,
            '--max-workers',
            '2',
            '--source-maps',
            '--dump-assetmap',
            '--output-dir',
            'dist-' + p,
          ],
          { stdio: 'inherit' }
        )
        inspect(p)
      }
      break
    case 'publish':
      assert.ok(platforms.includes(platform))
      await publish(platform)
      break
    case 'maps':
      assert.ok(platforms.includes(platform))
      await maps(platform)
      break
    default:
      throw Error('Unknown command')
  }
}
