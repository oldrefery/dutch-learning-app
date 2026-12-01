import { ReviewDetailCache } from './review-detail-cache'

test('opening a card again replaces its cancelled request and keeps the new cached details', async () => {
  const originalFetch = global.fetch
  const details = { status: 'success', word: { id: 'word' } }
  const fetchMock = jest
    .fn()
    .mockImplementationOnce(
      (_url, { signal }: { signal: AbortSignal }) =>
        new Promise((_resolve, reject) =>
          signal.addEventListener('abort', () => reject(signal.reason), {
            once: true,
          })
        )
    )
    .mockResolvedValueOnce({ ok: true, json: async () => details })
  global.fetch = fetchMock

  try {
    const cache = new ReviewDetailCache()
    const first = new AbortController()
    const replaced = cache.load('owner', 'word', 0, first.signal)
    first.abort()
    const second = new AbortController()
    const loaded = cache.load('owner', 'word', 0, second.signal)
    await expect(replaced).resolves.toMatchObject({ status: 'error' })
    await expect(loaded).resolves.toEqual(details)
    second.abort()
    const third = new AbortController()
    await expect(cache.load('owner', 'word', 0, third.signal)).resolves.toEqual(
      details
    )
    expect(fetchMock).toHaveBeenCalledTimes(2)
  } finally {
    global.fetch = originalFetch
  }
})
