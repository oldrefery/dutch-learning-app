import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createTestDatabase } from './sqlite.fixture'
import { wordRepository } from '../wordRepository'
import { getDatabase } from '../initDB'

jest.mock('../initDB')
jest.mock('@/lib/sentry')

describe('duplicate check during sync', () => {
  let directory: string
  let db: DatabaseSync
  let writer: DatabaseSync
  let unlock: ReturnType<typeof setTimeout> | undefined
  const lookup = () =>
    wordRepository.getWordBySemanticKey('owner', ' Huis ', 'noun', 'het')

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'duplicate-lookup-'))
    const path = join(directory, 'cards.db')
    db = createTestDatabase(path)
    writer = new DatabaseSync(path)
    db.exec(`INSERT INTO words(word_id, user_id, dutch_lemma, part_of_speech, article, translations,
        next_review_date,created_at,updated_at,sync_status,repetition_count) VALUES
        ('one','owner','huis','noun','het','{}','2026-12-01','2026-11-01','2026-11-01','pending',7),
        ('two','other','huis','noun','het','{}','2026-12-01','2026-11-05','2026-11-05','synced',1)`)
  })
  afterEach(() => {
    clearTimeout(unlock)
    writer.close()
    db.close()
    rmSync(directory, { recursive: true, force: true })
  })

  it('reads the committed duplicate without crossing accounts or changing progress', async () => {
    writer.exec(
      "BEGIN EXCLUSIVE; UPDATE words SET repetition_count=8 WHERE word_id='one'"
    )
    unlock = setTimeout(() => writer.exec('COMMIT'), 20)
    const read = jest.spyOn(await getDatabase(), 'getFirstAsync')
    expect(await lookup()).toMatchObject({
      word_id: 'one',
      repetition_count: 8,
      sync_status: 'pending',
    })
    expect(read.mock.calls.length).toBeGreaterThan(1)
    expect(await wordRepository.getReadableWordIds('owner')).toEqual(['one'])
    db.exec("UPDATE words SET deleted_at='2026-12-01' WHERE word_id='one'")
    expect(await lookup()).toBeNull()
    expect(await wordRepository.getReadableWordIds('owner')).toEqual([])
  })
  it('reports a persistent lock after four attempts and never retries other failures', async () => {
    const read = jest.spyOn(await getDatabase(), 'getFirstAsync')
    writer.exec('BEGIN EXCLUSIVE')
    await expect(lookup()).rejects.toThrow('database is locked')
    expect(read).toHaveBeenCalledTimes(4)
    writer.exec('ROLLBACK')
    read.mockRejectedValueOnce(new Error('schema mismatch'))
    await expect(lookup()).rejects.toThrow('schema mismatch')
    expect(read).toHaveBeenCalledTimes(5)
  })
})
