import { readFileSync, writeFileSync } from 'node:fs'
import {
  build,
  validateReturn,
  compareReturns,
  calibrationSummary,
} from './packet.mjs'
import assert from 'node:assert/strict'
const [action, file, second] = process.argv.slice(2)
const { packet, manifest } = build()
const answer = path => JSON.parse(readFileSync(path, 'utf8'))
if (action !== 'audit')
  assert.deepEqual(
    { revision: packet.revision, packet_sha256: packet.sha256, ...manifest },
    JSON.parse(readFileSync(new URL('./manifest.json', import.meta.url)))
  )
if (['compare', 'check', 'calibration'].includes(action)) {
  // Parsing errors and failed assertions can contain reviewer input.
  try {
    const first = answer(file)
    const result = {
      check: () => validateReturn(first, packet),
      compare: () => compareReturns(first, answer(second), packet),
      calibration: () => calibrationSummary(first, answer(second)),
    }[action]()
    console.log(JSON.stringify(result))
  } catch {
    console.error(
      'Review rejected. Check completeness, version, reviewer codes, prior exposure and evidence.'
    )
    process.exitCode = 1
  }
} else if (action === 'form') {
  const template = readFileSync(new URL('./form.html', import.meta.url), 'utf8')
  assert.equal(template.split('__PACKET__').length, 2)
  const html = template.replace('__PACKET__', () =>
    JSON.stringify(packet).replaceAll('<', '\\u003c')
  )
  writeFileSync(file, html, { mode: 0o600, flag: 'wx' })
  console.log({ items: packet.items.length, sha256: packet.sha256 })
} else if (action === 'audit') {
  console.log(
    JSON.stringify(
      { revision: packet.revision, packet_sha256: packet.sha256, ...manifest },
      null,
      2
    )
  )
} else
  throw Error(
    'Use audit, form <output.html>, check <answers.json> or calibration|compare <first.json> <second.json>'
  )
