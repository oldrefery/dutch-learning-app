import { Buffer } from 'node:buffer'
import { strict as assert } from 'node:assert'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'

export function seal(data, key, revision) {
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, nonce)
  cipher.setAAD(Buffer.from(revision))
  const ciphertext = Buffer.concat([cipher.update(data), cipher.final()])
  return Buffer.concat([nonce, cipher.getAuthTag(), ciphertext])
}

export function open(bytes, key, revision) {
  const cipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12))
  cipher.setAAD(Buffer.from(revision))
  cipher.setAuthTag(bytes.subarray(12, 28))
  return Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()])
}

if (import.meta.main) {
  const key = Buffer.from(process.env.OTA_ARCHIVE_KEY.trim(), 'hex')
  const revision = process.env.GITHUB_SHA
  const mode = process.argv[2]
  assert.ok(['seal', 'open'].includes(mode))
  const input = mode === 'seal' ? 'ota.tar.gz' : 'ota.enc'
  const output = mode === 'seal' ? 'ota.enc' : 'ota.tar.gz'
  writeFileSync(
    output,
    (mode === 'seal' ? seal : open)(readFileSync(input), key, revision),
    { mode: 0o600 }
  )
}
