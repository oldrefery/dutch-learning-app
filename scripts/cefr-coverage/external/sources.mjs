import { readFileSync } from 'node:fs'
import { select, digest, files } from './select.mjs'
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
const frozen = JSON.parse(
  readFileSync(new URL('./selection.json', import.meta.url))
)
export async function verifiedIndexes() {
  const data = {}
  async function download(url) {
    const response = await fetch(url, {
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
    })
    assert.ok(response.ok, 'HTTP ' + response.status + ' for ' + url)
    return response.text()
  }
  for (const level of ['a1', 'a2', 'b1', 'b2']) {
    const url = 'https://kardamone.eu/nl/woordenschat/nederlands/' + level
    const html = await download(url)
    assert.ok(html.includes('niveau ' + level.toUpperCase()))
    const rows = [
      ...html.matchAll(/<li id="w-\d+"[^>]*>([\s\S]*?)<\/li>/gu),
    ].map(x =>
      x[1]
        .replace(/<[^>]+>/gu, '')
        .replaceAll('&nbsp;', ' ')
        .trim()
        .normalize('NFC')
    )
    assert.ok(rows.length > 500)
    data['k-' + level] = rows
  }
  const url = 'https://www.cefr.nl/data/nl/'
  const manifest = JSON.parse(await download(url + 'manifest.json'))
  for (const [key, f] of Object.entries(manifest.files)) {
    if (!/^words\.[ABC][12]$/.test(key) || f.path !== key + '.json') continue
    const name = 'c-' + key.split('.')[1].toLowerCase()
    if (!files.includes(name)) continue
    const text = await download(url + f.path)
    const rows = JSON.parse(text).words.map(({ dutch, pos, level }) => {
      assert.equal(level, key.split('.')[1])
      return [dutch ?? null, pos ?? null]
    })
    data[name] = rows
  }
  for (const name of files) {
    assert.ok(data[name], name + ' missing')
    assert.equal(
      digest(data[name]),
      frozen.sources.pages[name].headwords,
      name + ' public list changed'
    )
  }
  const { seed, rows, upper } = frozen
  assert.deepEqual(select(data), { seed, rows, upper })
  return data
}
if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  assert.equal(process.argv[2], '--check-public-lists')
  await verifiedIndexes()
  const { rows, upper } = frozen
  console.log(
    'Verified',
    files.length,
    'public indexes and',
    rows.length + upper.length,
    'selected lemmas'
  )
}
