import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import {
  type IllustrationRecord,
  createIllustrationCache,
  illustrationForCard,
  illustrationPreview,
  sharedReceipt,
} from '@woordenaar/domain'
import { WordIllustrationPicker } from '../analysis/WordIllustrationPicker'
import { createWordRow } from '../dictionary/__fixtures__/cards'
import { buildWordDetail } from './word-detail'
import { WordDetailCard } from './WordDetailCard'

const invoke = jest.fn()
const rpc = jest.fn()
const host = 'https://test.supabase.co'
const uuid = (id: number) =>
  '00000000-0000-4000-8000-' + String(id).padStart(12, '0')
const userId = uuid(1)
const card = { userId, wordId: uuid(2), entryId: uuid(3) }
const row = {
  wordId: card.wordId,
  entryId: card.entryId,
  revisionId: uuid(4),
  objectName: null,
  version: 0,
  imageOverride: null,
}
const target = {
  ...row,
  dutchLemma: 'het zwarte schaap',
  translation: 'the outcast',
}
const preview = {
  preview: 'data:image/png;base64,abc',
  proof: 'a'.repeat(64),
  expiresAt: Date.now() + 60000,
  target,
}
const objectName = preview.proof + '.png'
const url = host + '/storage/v1/object/public/word-illustrations/' + objectName
const current = { ...target, version: 1, objectName }
jest.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    functions: { invoke },
    rpc,
    auth: {
      getSession: async () => ({ data: { session: { user: { id: userId } } } }),
    },
  }),
}))

it('previews, cancels and publishes for one meaning, handles a concurrent update and restores the default on reconnect', async () => {
  const environment = jest.replaceProperty(process, 'env', {
    ...process.env,
    NEXT_PUBLIC_SUPABASE_URL: host,
  })
  try {
    rpc.mockResolvedValue({ data: [row] })
    const onUse = jest.fn()
    const word = buildWordDetail(
      createWordRow({
        word_id: card.wordId,
        dutch_lemma: 'het zwarte schaap',
        image_url: null,
      })
    )
    const draft = { data: preview }
    const winner = {
      ...current,
      version: 2,
      objectName: 'b'.repeat(64) + '.png',
    }
    invoke
      .mockResolvedValueOnce(draft)
      .mockResolvedValueOnce(draft)
      .mockResolvedValueOnce({ data: { status: 'published', current } })
      .mockResolvedValueOnce({ data: { ...preview, target: current } })
      .mockResolvedValueOnce({
        error: {
          context: {
            status: 409,
            json: async () => ({ status: 'conflict', current: winner }),
          },
        },
      })
    render(
      <>
        <WordDetailCard word={word} userId={userId} />
        <WordIllustrationPicker
          card={card}
          sharedOnly
          onUse={onUse}
          dutchLemma="private lemma"
          translation="private note"
        />
      </>
    )
    const generate = async () =>
      fireEvent.click(
        await screen.findByRole('button', { name: 'Generate illustration' })
      )
    const publish = async () =>
      fireEvent.click(
        await screen.findByRole('button', {
          name: 'Replace illustration for everyone',
        })
      )
    await generate()
    expect(
      await screen.findByText('het zwarte schaap · the outcast')
    ).toBeVisible()
    expect(invoke).toHaveBeenCalledWith(
      'word-illustration',
      expect.objectContaining({
        body: { action: 'generate-shared', wordId: card.wordId },
      })
    )
    fireEvent.click(screen.getByText('Cancel preview'))
    expect(invoke).toHaveBeenCalledTimes(1)
    expect(
      screen.getByRole('img', { name: /black sheep stands apart/i })
    ).toBeVisible()
    await generate()
    await publish()
    expect(
      await screen.findByText(/updated for everyone learning/)
    ).toBeVisible()
    expect(screen.getByRole('img')).toHaveAttribute('src', url)
    expect(invoke.mock.calls[2][1].body).toEqual({
      ...preview,
      action: 'publish-shared',
      target: {
        wordId: card.wordId,
        entryId: card.entryId,
        revisionId: row.revisionId,
        version: 0,
      },
    })
    await generate()
    await publish()
    expect(await screen.findByText(/meaning has changed/)).toBeVisible()
    expect(screen.getByRole('img')).toHaveAttribute(
      'src',
      url.replace(objectName, winner.objectName)
    )
    expect(onUse).not.toHaveBeenCalled()
    rpc.mockRejectedValueOnce(new Error('offline'))
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
    })
    expect(screen.getByRole('img')).toHaveAttribute(
      'src',
      url.replace(objectName, winner.objectName)
    )
    rpc.mockResolvedValue({ data: [{ ...row, version: 3 }] })
    window.dispatchEvent(new Event('online'))
    await waitFor(() =>
      expect(
        screen.getByRole('img', { name: /black sheep stands apart/i })
      ).toBeVisible()
    )
    expect(screen.queryByText(/meaning has changed/)).toBeNull()
  } finally {
    environment.restore()
  }
})

it('preserves personal choices and rejects a different sense or an unrelated receipt', () => {
  const personal = url.replace(objectName, 'b'.repeat(64) + '.jpg')
  expect(illustrationForCard(current, personal, host)).toBe(personal)
  expect(
    illustrationForCard({ ...current, imageOverride: 'set' }, 'my-photo', host)
  ).toBe('my-photo')
  expect(
    illustrationForCard({ ...current, imageOverride: 'remove' }, null, host)
  ).toBeNull()
  const other = { ...row, entryId: uuid(5) }
  expect(() => illustrationPreview(preview, other)).toThrow()
  expect(() =>
    sharedReceipt({ status: 'published', current }, other, host)
  ).toThrow()
})

it('keeps cache entries separate by owner and sense, ignores a late request, and recovers offline without storing secrets', async () => {
  const storage = new Map<string, string>()
  const load = jest.fn().mockResolvedValueOnce([row])
  const options = {
    host: () => host,
    load,
    read: async (key: string) => storage.get(key) ?? null,
    save: async (key: string, value: string | null) => {
      if (value) storage.set(key, value)
      else storage.delete(key)
    },
  }
  const cache = createIllustrationCache(options)
  await cache.refresh(card)
  let finish: (data: unknown) => void = () => {}
  load.mockReturnValueOnce(
    new Promise(resolve => {
      finish = resolve
    })
  )
  const pending = cache.refresh(card)
  cache.apply(
    card,
    sharedReceipt({ status: 'published', current }, row, host).record
  )
  finish([])
  await pending
  expect(cache.get(card)?.objectName).toBe(objectName)
  expect(cache.get({ ...card, userId: uuid(6) })).toBeUndefined()
  expect(cache.get({ ...card, entryId: uuid(7) })).toBeNull()
  expect([...storage.values()][0]).not.toMatch(
    /proof|translation|preview|dutchLemma/
  )
  load.mockRejectedValueOnce(new Error('offline'))
  const restarted = createIllustrationCache(options)
  await restarted.refresh(card)
  expect(restarted.get(card)?.objectName).toBe(objectName)
  load.mockResolvedValueOnce([{ ...row, objectName: '../bad.png', version: 3 }])
  await restarted.refresh(card)
  expect(restarted.get(card)?.objectName).toBe(objectName)
  load.mockResolvedValueOnce([])
  await restarted.refresh(card)
  expect(restarted.get(card)).toBeNull()
  expect(storage.size).toBe(0)
})

it('revalidates once per resume even when an older read has not settled', async () => {
  let release!: () => void
  const delayed = new Promise<void>(resolve => {
    release = resolve
  })
  const load = jest
    .fn()
    .mockReturnValueOnce(delayed.then(() => []))
    .mockResolvedValueOnce([{ ...row, version: 1, objectName }])
  const cache = createIllustrationCache({
    host: () => host,
    load,
    read: async () => null,
    save: async () => {},
  })
  const old = cache.refresh(card)
  const fresh = cache.revalidate(card)
  expect(cache.revalidate(card)).toBe(fresh)
  expect(load).toHaveBeenCalledTimes(2)
  await fresh
  expect(cache.get(card)?.objectName).toBe(objectName)
  release()
  await old
  expect(cache.get(card)?.objectName).toBe(objectName)
})

it('receives a mobile publication on web and keeps a second meaning unchanged', async () => {
  const phone = { userId: uuid(20), wordId: uuid(21), entryId: row.entryId }
  const homonym = { ...card, wordId: uuid(23), entryId: uuid(24) }
  const cards = [phone, card, homonym]
  let latest: IllustrationRecord = { ...row, objectName: null as string | null }
  const makeClient = () =>
    createIllustrationCache({
      host: () => host,
      read: async () => null,
      save: async () => {},
      load: async (owner, id) => {
        const owned = cards.find(
          item => item.wordId === id && item.userId === owner
        )
        if (!owned) return []
        return [
          {
            ...(owned.entryId === latest.entryId ? latest : row),
            wordId: id,
            entryId: owned.entryId,
          },
        ]
      },
    })
  const web = makeClient()
  const mobile = makeClient()
  await Promise.all([
    mobile.refresh(phone),
    web.refresh(card),
    web.refresh(homonym),
  ])
  const result = sharedReceipt(
    { status: 'published', current: { ...current, wordId: phone.wordId } },
    { ...row, wordId: phone.wordId },
    host
  )
  latest = result.record
  mobile.apply(phone, result.record)
  expect(web.get(card)?.objectName).toBeNull()
  await Promise.all([web.refresh(card), web.refresh(homonym)])
  expect(illustrationForCard(web.get(card), null, host)).toBe(url)
  expect(web.get(homonym)?.objectName).toBeNull()
  expect(mobile.get(phone)?.objectName).toBe(web.get(card)?.objectName)
})

it('keeps a personal association off the shared path and restores the previous card image', async () => {
  const env = jest.replaceProperty(process, 'env', {
    ...process.env,
    NEXT_PUBLIC_SUPABASE_URL: host,
  })
  try {
    const own = { ...row, wordId: uuid(71), version: 3 }
    const pick = { ...card, wordId: own.wordId }
    const key = {
      wordId: own.wordId,
      entryId: own.entryId,
      revisionId: own.revisionId,
      version: 0,
    }
    const draft = { ...preview, remaining: 8, target: { ...target, ...key } }
    rpc.mockImplementation(async name => ({
      data: name === 'illustration_remaining_v1' ? { remaining: 9 } : [own],
    }))
    invoke
      .mockReset()
      .mockResolvedValueOnce({ data: draft })
      .mockResolvedValueOnce({ data: draft })
      .mockResolvedValueOnce({
        data: { ...own, personalVersion: 1, personalObjectName: objectName },
      })
      .mockResolvedValueOnce({
        data: { ...own, personalVersion: 2, personalObjectName: null },
      })
    const onUse = jest.fn()
    const word = buildWordDetail(
      createWordRow({
        word_id: own.wordId,
        dutch_lemma: 'het zwarte schaap',
        image_url: null,
      })
    )
    render(
      <>
        <WordDetailCard word={word} userId={userId} />
        <WordIllustrationPicker
          card={pick}
          currentImageUrl="https://example.test/old.png"
          sharedOnly
          onUse={onUse}
          dutchLemma="private"
          translation="private"
        />
      </>
    )
    const field = await screen.findByLabelText('Your association (optional)')
    const change = (value: string) =>
      fireEvent.change(field, { target: { value } })
    const click = async (name: string) =>
      fireEvent.click(await screen.findByRole('button', { name }))
    expect(await screen.findByText(/9 of 30/)).toBeInTheDocument()
    change('  Овца в красном шарфе  ')
    fireEvent.click(
      screen.getByLabelText('Remember description on this device')
    )
    await click('Generate for me')
    expect(await screen.findByText(/8 of 30/)).toBeInTheDocument()
    expect(invoke.mock.calls[0][1].body).toEqual({
      action: 'generate-personal',
      target: key,
      description: 'Овца в красном шарфе',
    })
    expect(screen.queryByText('Replace illustration for everyone')).toBeNull()
    expect(screen.getByAltText('Current card image')).toHaveAttribute(
      'src',
      'https://example.test/old.png'
    )
    expect(screen.getByAltText('Generated illustration preview')).toBeVisible()
    change('Чёрная овца на луне')
    expect(screen.queryByText('Use on my card')).toBeNull()
    await click('Generate for me')
    await click('Use on my card')
    expect(
      await screen.findByText('Illustration saved on your card.')
    ).toBeInTheDocument()
    expect(screen.getByRole('img')).toHaveAttribute('src', url)
    expect(invoke.mock.calls[2][1].body).toEqual({
      action: 'save-personal',
      target: key,
      preview: preview.preview,
      proof: preview.proof,
      expiresAt: preview.expiresAt,
    })
    await click('Edit previous description')
    expect(field).toHaveValue('Чёрная овца на луне')
    expect(JSON.stringify(localStorage)).toContain('Чёрная овца на луне')
    await click('Restore previous image')
    expect(
      await screen.findByText('Previous image restored.')
    ).toBeInTheDocument()
    expect(JSON.stringify(localStorage)).not.toContain('Чёрная овца на луне')
    expect(
      screen.getByRole('img', { name: /black sheep stands apart/i })
    ).not.toHaveAttribute('src', url)
    expect(invoke.mock.calls[3][1].body).toEqual({
      action: 'reset-personal',
      target: { ...key, version: 1 },
    })
    expect(onUse).not.toHaveBeenCalled()
  } finally {
    env.restore()
  }
})

test('local cues are opt-in, isolated by learner, removable and quota recovers without closing the picker', async () => {
  const { IllustrationTools, illustrationToolKey } =
    await import('@woordenaar/domain')
  const rows = new Map<string, string>()
  const storage = {
    read: async (key: string) => rows.get(key) ?? null,
    write: async (key: string, value: string) => {
      if (value) rows.set(key, value)
      else rows.delete(key)
    },
  }
  const key = illustrationToolKey(card.userId, card.wordId, card.entryId)
  const load = jest
    .fn()
    .mockResolvedValueOnce({ remaining: 0, retryAfterSeconds: 2 })
    .mockResolvedValue({ remaining: 30 })
  const local = new IllustrationTools(load, storage, key)
  await local.save('on the moon')
  expect(rows.size).toBe(0)
  local.remember(true)
  await local.save('red scarf')
  expect(illustrationToolKey(uuid(8), card.wordId, card.entryId)).not.toBe(key)
  const next = new IllustrationTools(load, storage, key)
  jest.useFakeTimers()
  const stop = next.mount()
  try {
    await jest.advanceTimersByTimeAsync(1)
    expect(next.snapshot()).toMatchObject({
      previous: 'red scarf',
      remember: true,
      remaining: 0,
    })
    await jest.advanceTimersByTimeAsync(3000)
    expect(next.snapshot().remaining).toEqual(30)
    next.remember(false)
    expect(rows.size).toBe(0)
  } finally {
    stop()
    jest.useRealTimers()
  }
})
