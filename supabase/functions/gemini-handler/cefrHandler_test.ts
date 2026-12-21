import { assertEquals, assert } from '@std/assert'
import { estimateAnalysisCost } from './analysisDispatch.ts'
import { createGeminiCefrEstimate } from './cefr.ts'

// No sockets/listener or provider access: every HTTP operation is answered in memory.
const analysis = {
  dutch_lemma: 'huis',
  part_of_speech: 'noun',
  article: 'het',
  translations: { en: ['house'], ru: ['дом'] },
  examples: [{ nl: 'Dit is een huis.', en: 'This is a house.' }],
  cefr: {
    level: 'A1',
    confidence: 0.8,
    source: 'editorial',
    status: 'reviewed',
  },
}
const calls: {
  path: string
  query: string
  method: string
  body: Record<string, unknown>
}[] = []
let cached: Record<string, unknown>[] = []
let providerCefr: unknown = analysis.cefr
let providerArticle: string | null = 'het'
let providerOverrides: Record<string, unknown> = {}
let providerFailures: { status: number; retryAfter?: string }[] = []
let claimResult: Record<string, unknown> = { ticket: 'synthetic-ticket' }
let duplicate = false
let providerChoices: unknown = []
let cachedChoices: unknown[] | null = null
let resolvedVariant: unknown = null
for (const [key, value] of Object.entries({
  SUPABASE_URL: 'http://127.0.0.1:54321',
  SUPABASE_ANON_KEY: 'synthetic-anon-key',
  SUPABASE_SERVICE_ROLE_KEY: 'synthetic-service-key',
  GEMINI_API_KEY: 'synthetic-provider-key',
}))
  Deno.env.set(key, value)
Deno.env.delete('UNSPLASH_ACCESS_KEY')
Deno.env.delete('SENTRY_DSN')
globalThis.fetch = async (input, init) => {
  const req = new Request(input, init)
  const url = new URL(req.url)
  const text = await req.text()
  const body: Record<string, unknown> = text ? JSON.parse(text) : {}
  calls.push({
    path: url.pathname,
    query: url.search,
    method: req.method,
    body,
  })
  const reply = (data: unknown, status = 200) =>
    new Response(JSON.stringify(data), {
      status,
      headers: { 'content-type': 'application/json' },
    })
  if (url.hostname === 'generativelanguage.googleapis.com') {
    const failure = providerFailures.shift()
    if (failure) {
      return new Response('Synthetic provider error', {
        status: failure.status,
        headers: failure.retryAfter
          ? { 'Retry-After': failure.retryAfter }
          : undefined,
      })
    }
    return reply({
      modelVersion: 'gemini-3.8-flash',
      candidates: [
        {
          content: {
            parts: [
              {
                text: JSON.stringify(
                  JSON.stringify(body.generationConfig).includes('"choices"')
                    ? { choices: providerChoices }
                    : {
                        ...analysis,
                        article: providerArticle,
                        cefr: providerCefr,
                        ...providerOverrides,
                      }
                ),
              },
            ],
          },
        },
      ],
    })
  }
  if (url.origin !== 'http://127.0.0.1:54321')
    throw new Error('Unexpected test destination')
  if (url.pathname === '/auth/v1/user')
    return reply({ id: '11111111-1111-4111-8111-111111111111' })
  if (url.pathname === '/rest/v1/user_access_levels')
    return reply({ access_level: 'full_access' })
  if (url.pathname === '/rest/v1/rpc/claim_word_analysis_v1')
    return reply(claimResult)
  if (url.pathname === '/rest/v1/rpc/finish_word_analysis_v1')
    return reply(true)
  if (url.pathname === '/rest/v1/rpc/consume_edge_function_quota')
    return reply([{ allowed: true, remaining: 5, retry_after_seconds: 0 }])
  if (url.pathname === '/rest/v1/rpc/increment_cache_usage')
    return new Response(null, { status: 204 })
  if (url.pathname === '/rest/v1/word_variant_choices_cache') {
    return req.method === 'GET'
      ? reply(
          cachedChoices === null
            ? []
            : [{ choices: cachedChoices, resolved_variant: resolvedVariant }]
        )
      : new Response(null, { status: 201 })
  }
  if (url.pathname === '/rest/v1/word_analysis_cache') {
    if (req.method === 'GET') {
      const cutoff = url.searchParams.get('last_used_at')?.replace(/^gte\./, '')
      return reply(
        cached.filter(row => {
          const version = url.searchParams.get('cache_version')
          const lemma = url.searchParams
            .get('dutch_lemma')
            ?.replace(/^eq\./, '')
          const original = url.searchParams
            .get('dutch_original')
            ?.replace(/^eq\./, '')
          return (
            (!version?.startsWith('eq.') ||
              version === `eq.${row.cache_version}`) &&
            (!lemma || row.dutch_lemma === lemma) &&
            (!original || row.dutch_original === original) &&
            (!cutoff ||
              typeof row.last_used_at !== 'string' ||
              row.last_used_at >= cutoff)
          )
        })
      )
    }
    if (req.method === 'POST' && duplicate)
      return reply({ code: '23505', message: 'Synthetic duplicate' }, 409)
    return new Response(null, { status: 201 })
  }
  throw new Error(`Unexpected test path: ${url.pathname}`)
}
let handler: (req: Request) => Promise<Response> = () =>
  Promise.reject(new Error('Handler not registered'))
const realServe = Deno.serve
Deno.serve = ((callback: typeof handler) => {
  handler = callback
  return {}
}) as unknown as typeof Deno.serve
try {
  await import('./index.ts')
} finally {
  Deno.serve = realServe
}

// Settle the module-level cache client initialization before test leak tracking.
await new Promise(resolve => setTimeout(resolve, 0))

const request = async (
  enabled: boolean,
  expectedStatus = 200,
  word = 'het huis',
  options: Record<string, unknown> = {}
) => {
  calls.length = 0
  if (enabled) Deno.env.set('CEFR_ANALYSIS_ENABLED', 'true')
  else Deno.env.delete('CEFR_ANALYSIS_ENABLED')
  const response = await handler(
    new Request('http://127.0.0.1/analysis', {
      method: 'POST',
      headers: {
        authorization: 'Bearer synthetic-user-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ word, ...options }),
    })
  )
  assertEquals(response.status, expectedStatus)
  const data = await response.json()
  return data
}

Deno.test(
  'a temporary Gemini 503 retries once within the same quota charge',
  async () => {
    cached = []
    providerFailures = [{ status: 503 }]
    try {
      const result = await request(false)
      assertEquals(result.success, true)
      assertEquals(
        calls.filter(call => call.path.includes('/models/')).length,
        2
      )
      assertEquals(
        calls.filter(
          call => call.path === '/rest/v1/rpc/consume_edge_function_quota'
        ).length,
        1
      )
    } finally {
      providerFailures = []
    }
  }
)

Deno.test('a repeated Gemini 503 stops after a single retry', async () => {
  cached = []
  providerFailures = [{ status: 503 }, { status: 503 }]
  try {
    const result = await request(false, 500)
    assertEquals(result.success, false)
    assert(result.error.startsWith('Gemini API error: 503'))
    assertEquals(calls.filter(call => call.path.includes('/models/')).length, 2)
  } finally {
    providerFailures = []
  }
})

for (const failure of [{ status: 429 }, { status: 503, retryAfter: '30' }]) {
  Deno.test(
    `Gemini HTTP ${failure.status} with rate-limit or retry guidance makes no immediate retry`,
    async () => {
      cached = []
      providerFailures = [failure]
      try {
        const result = await request(false, 500)
        assert(result.error.startsWith(`Gemini API error: ${failure.status}`))
        assertEquals(
          calls.filter(call => call.path.includes('/models/')).length,
          1
        )
      } finally {
        providerFailures = []
      }
    }
  )
}

Deno.test(
  'default-off handler preserves legacy prompt, response and cache write',
  async () => {
    cached = []
    duplicate = false
    const result = await request(false)
    assertEquals(Object.hasOwn(result.data, 'cefr'), false)
    const write = calls.find(
      x => x.path === '/rest/v1/word_analysis_cache' && x.method === 'POST'
    )
    assert(write)
    assertEquals(Object.hasOwn(write.body, 'cefr_estimate'), false)
    const provider = calls.find(x => x.path.includes('/models/'))
    assert(provider)
    assertEquals(
      JSON.stringify(provider.body).includes('This is a model estimate'),
      false
    )
  }
)

Deno.test(
  'enabled fresh handler stamps estimates, persists them and clears invalid refresh',
  async () => {
    cached = []
    duplicate = true
    providerCefr = analysis.cefr
    const result = await request(true)
    assertEquals(
      calls.some(x =>
        JSON.stringify(x.body).includes('This is a model estimate')
      ),
      true
    )
    assertEquals(result.data.cefr.source, 'model')
    assertEquals(result.data.cefr.status, 'estimated')
    const write = calls.find(x => x.method === 'PATCH')
    assert(write)
    assertEquals(write.body.cefr_estimate, result.data.cefr)
    providerCefr = { level: 'A1', confidence: 9 }
    const invalid = await request(true)
    assertEquals(invalid.data.cefr, null)
    assertEquals(
      calls.find(x => x.method === 'PATCH')?.body.cefr_estimate,
      null
    )
    providerCefr = analysis.cefr
    duplicate = false
  }
)

Deno.test(
  'enabled cache hits support old rows and reject stale content without provider calls',
  async () => {
    cached = [
      {
        ...analysis,
        cache_id: '22222222-2222-4222-8222-222222222222',
        cache_version: 2,
        usage_count: 1,
      },
    ]
    const legacy = await request(true)
    assertEquals(legacy.data.cefr, null)
    const estimate = await createGeminiCefrEstimate(analysis.cefr, analysis)
    cached[0].cefr_estimate = estimate
    const current = await request(true)
    assertEquals(current.data.cefr, estimate)
    cached[0].translations = { en: ['home'], ru: [] }
    const stale = await request(true)
    assertEquals(stale.data.cefr, null)
    assertEquals(
      calls.some(x => x.path.includes('/models/')),
      false
    )
    assertEquals(
      calls.some(x => x.path.includes('consume_edge_function_quota')),
      false
    )
  }
)

Deno.test(
  'article-free cache refresh uses SQL NULL semantics for its duplicate row',
  async () => {
    cached = []
    duplicate = true
    providerArticle = null
    try {
      const result = await request(true)
      const write = calls.find(x => x.method === 'PATCH')
      assert(write)
      assertEquals(
        new URLSearchParams(write.query).get('or'),
        '(article.is.null,article.eq.)'
      )
      assertEquals(write.body.cefr_estimate, result.data.cefr)
    } finally {
      providerArticle = 'het'
      duplicate = false
    }
  }
)

Deno.test(
  'fresh persisted known and unknown estimates survive a real handler cache round-trip',
  async () => {
    try {
      for (const candidate of [
        analysis.cefr,
        { level: null, confidence: null },
      ]) {
        cached = []
        duplicate = false
        providerCefr = candidate
        const fresh = await request(true)
        assert(fresh.data.cefr)
        assertEquals(fresh.data.cefr.level, candidate.level)
        const write = calls.find(
          x => x.path === '/rest/v1/word_analysis_cache' && x.method === 'POST'
        )
        assert(write)
        assertEquals(write.body.cefr_estimate, fresh.data.cefr)
        cached = [
          { ...write.body, cache_id: '22222222-2222-4222-8222-222222222222' },
        ]
        const hit = await request(true)
        assertEquals(hit.meta.cache_hit, true)
        assertEquals(hit.data.cefr, fresh.data.cefr)
        assertEquals(
          calls.some(x => x.path.includes('/models/')),
          false
        )
        const disabled = await request(false)
        assertEquals(Object.hasOwn(disabled.data, 'cefr'), false)
      }
    } finally {
      cached = []
      providerCefr = analysis.cefr
    }
  }
)

Deno.test(
  'default-off duplicate refresh omits CEFR and stale retained metadata is rejected on re-enable',
  async () => {
    const prior = await createGeminiCefrEstimate(analysis.cefr, {
      ...analysis,
      translations: { en: ['household'], ru: [] },
    })
    assert(prior)
    cached = []
    duplicate = true
    try {
      await request(false)
      const write = calls.find(x => x.method === 'PATCH')
      assert(write)
      assertEquals(Object.hasOwn(write.body, 'cefr_estimate'), false)
      cached = [{ ...analysis, ...write.body, cefr_estimate: prior }]
      const hit = await request(true)
      assertEquals(hit.meta.cache_hit, true)
      assertEquals(hit.data.cefr, null)
      assertEquals(
        calls.some(x => x.path.includes('/models/')),
        false
      )
    } finally {
      cached = []
      duplicate = false
    }
  }
)

Deno.test(
  'bad Russian cached variants and exact hits are skipped before usage; valid provider result is cached',
  async () => {
    cached = [
      {
        ...analysis,
        translations: { en: ['house'], ru: ['dom'] },
        cache_id: '22222222-2222-4222-8222-222222222222',
      },
    ]
    providerOverrides = {
      translations: { en: ['house'], ru: ['дом'] },
      examples: [
        { nl: 'Dit is een huis.', en: 'This is a house.', ru: 'Это дом.' },
      ],
    }
    try {
      for (const word of ['het huis', 'huis']) {
        const result = await request(false, 200, word)
        assertEquals(result.data.translations.ru, ['дом'])
        assertEquals(calls.filter(x => x.path.includes('/models/')).length, 1)
        assertEquals(
          calls.filter(x => x.path.includes('increment_cache_usage')).length,
          0
        )
        assert(
          calls.some(
            x =>
              x.path === '/rest/v1/word_analysis_cache' && x.method === 'POST'
          )
        )
      }
    } finally {
      providerOverrides = {}
      cached = []
    }
  }
)

Deno.test(
  'provider transliteration fails before media or cache writes without automatic retry',
  async () => {
    cached = []
    providerOverrides = {
      translations: { en: ['aftereffects'], ru: ['posledstviya', 'otголоски'] },
    }
    try {
      const result = await request(false, 500)
      assertEquals(result.success, false)
      assert(result.error.includes('Russian analysis must use Cyrillic'))
      assertEquals(result.meta, { source: 'gemini', model: 'gemini-3.8-flash' })
      assertEquals(calls.filter(x => x.path.includes('/models/')).length, 1)
      assertEquals(
        calls.some(
          x => x.path === '/rest/v1/word_analysis_cache' && x.method !== 'GET'
        ),
        false
      )
      assertEquals(
        calls.some(
          x => x.path.includes('images') || x.path.includes('unsplash')
        ),
        false
      )
    } finally {
      providerOverrides = {}
    }
  }
)

Deno.test(
  'direct cache write rejects invalid Russian before persistence',
  async () => {
    const { saveToCache } = await import('./cacheUtils.ts')
    calls.length = 0
    let rejected = false
    try {
      await saveToCache({
        dutch_original: 'huis',
        dutch_lemma: 'huis',
        part_of_speech: 'noun',
        is_irregular: false,
        is_reflexive: false,
        is_expression: false,
        is_separable: false,
        translations: { en: ['house'], ru: ['dom'] },
        examples: [],
        synonyms: [],
        antonyms: [],
        analysis_notes: '',
        usage_notes: null,
      })
    } catch (error) {
      rejected =
        error instanceof Error &&
        error.message.includes('Russian analysis must use Cyrillic')
    }
    assertEquals(rejected, true)
    assertEquals(calls.length, 0)
  }
)

Deno.test(
  'valid Cyrillic cache remains a free hit without provider calls',
  async () => {
    cached = [
      {
        ...analysis,
        translations: { en: ['house'], ru: ['дом'] },
        cache_id: '22222222-2222-4222-8222-222222222222',
      },
    ]
    try {
      for (const word of ['het huis', 'huis']) {
        const result = await request(false, 200, word)
        assertEquals(result.data.translations.ru, ['дом'])
        assertEquals(
          calls.some(
            x =>
              x.path.includes('/models/') ||
              x.path.includes('consume_edge_function_quota')
          ),
          false
        )
      }
    } finally {
      cached = []
    }
  }
)

Deno.test(
  'empty cached translations fall through for both lookup strategies',
  async () => {
    cached = [{ ...analysis, translations: { en: [], ru: [] } }]
    try {
      for (const word of ['huis', 'het huis']) {
        const result = await request(false, 200, word)
        assertEquals(result.meta.source, 'gemini')
        assertEquals(result.data.translations.en, ['house'])
        assert(!calls.some(call => call.path.includes('increment_cache_usage')))
      }
    } finally {
      cached = []
    }
  }
)

Deno.test(
  'a provider response without usable English never reaches the cache',
  async () => {
    providerOverrides = { translations: { en: [' ', 42], ru: [] } }
    try {
      const result = await request(false, 500)
      assert(result.error.includes('English translation'))
      assert(
        !calls.some(
          call =>
            call.path.endsWith('/word_analysis_cache') && call.method !== 'GET'
        )
      )
    } finally {
      providerOverrides = {}
    }
  }
)

Deno.test(
  'new bilingual analyses require a Russian translation before caching',
  async () => {
    cached = []
    providerOverrides = { translations: { en: ['house'], ru: ['  '] } }
    try {
      const result = await request(false, 500)
      assert(result.error.includes('Russian translation'))
      assert(
        !calls.some(
          call =>
            call.path.endsWith('/word_analysis_cache') && call.method !== 'GET'
        )
      )
    } finally {
      providerOverrides = {}
    }
  }
)

Deno.test(
  'provider schema follows the CEFR switch and excludes derived media',
  async () => {
    cached = []
    for (const enabled of [false, true]) {
      await request(enabled)
      const provider = calls.find(call => call.path.includes('/models/'))
      assert(provider)
      const config = provider.body.generationConfig as {
        responseJsonSchema: {
          required: string[]
          properties: Record<string, unknown>
        }
      }
      const schema = config.responseJsonSchema
      assertEquals(schema.required.includes('cefr'), enabled)
      assertEquals(Object.hasOwn(schema.properties, 'cefr'), enabled)
      assert(schema.required.includes('translations'))
      assert(!Object.hasOwn(schema.properties, 'image_url'))
    }
  }
)

Deno.test(
  'four-year-old analyses are reused and six-year-old analyses expire',
  async () => {
    try {
      for (const age of [4, 6]) {
        cached = [
          {
            ...analysis,
            translations: { en: ['house'], ru: ['дом'] },
            cache_id: '22222222-2222-4222-8222-222222222222',
            last_used_at: new Date(
              Date.UTC(new Date().getUTCFullYear() - age, 5, 15)
            ).toISOString(),
          },
        ]
        for (const word of ['het huis', 'huis']) {
          await request(false, 200, word)
          assertEquals(
            calls.some(call => call.path.includes('/models/')),
            age === 6
          )
        }
      }
    } finally {
      cached = []
    }
  }
)

Deno.test(
  'variant discovery returns only choices and reuses a saved shortlist',
  async () => {
    const choices = [
      {
        lemma: 'idee',
        partOfSpeech: 'noun',
        article: 'het',
        translations: { en: 'idea', ru: 'идея' },
      },
      {
        lemma: 'idee',
        partOfSpeech: 'noun',
        article: 'de',
        translations: { en: 'concept', ru: 'понятие' },
      },
    ]
    providerChoices = choices
    try {
      const fresh = await request(false, 200, 'idee noun', {
        resolveVariants: true,
      })
      assertEquals(fresh.choices, choices)
      assertEquals(calls.filter(x => x.path.includes('/models/')).length, 1)
      assertEquals(
        calls.find(
          x => x.path === '/rest/v1/word_analysis_cache' && x.method === 'POST'
        ),
        undefined
      )

      cachedChoices = choices
      const hit = await request(false, 200, 'idee', { resolveVariants: true })
      assertEquals(hit, fresh)
      assertEquals(calls.filter(x => x.path.includes('/models/')).length, 0)
      await request(false, 400, 'de idee (het)', { resolveVariants: true })
      assertEquals(calls.filter(x => x.path.includes('/models/')).length, 0)
    } finally {
      providerChoices = []
      cachedChoices = null
    }
  }
)

Deno.test(
  'selected variant ignores legacy alias and writes the canonical lemma',
  async () => {
    const verb = {
      ...analysis,
      dutch_lemma: 'overlijden',
      part_of_speech: 'verb',
      article: null,
      translations: { en: ['to pass away'], ru: ['скончаться'] },
    }
    cached = [{ ...verb, dutch_lemma: 'overleden', cache_version: 2 }]
    providerOverrides = verb
    try {
      const selectedVariant = { lemma: 'overlijden', partOfSpeech: 'verb' }
      const result = await request(false, 200, 'overleden v', {
        resolveVariants: true,
        selectedVariant,
      })
      assertEquals(result.data.dutch_lemma, 'overlijden')
      assertEquals(result.data.dutch_original, 'overleden')
      const write = calls.find(
        x => x.path === '/rest/v1/word_analysis_cache' && x.method === 'POST'
      )
      assert(write)
      assertEquals(write.body.dutch_lemma, 'overlijden')
      assertEquals(write.body.dutch_original, 'overleden')
      assertEquals(write.body.cache_version, 3)

      cached = [{ ...verb, ...write.body }]
      const hit = await request(false, 200, 'overleden (verb)', {
        resolveVariants: true,
      })
      assertEquals(hit.data.dutch_lemma, 'overlijden')
      assertEquals(hit.meta.cache_hit, true)
      assertEquals(
        calls.filter(x => x.path.endsWith('/consume_edge_function_quota'))
          .length,
        0
      )

      await request(false, 500, 'overleden adj', { resolveVariants: true })
      assertEquals(
        calls.find(
          x => x.path === '/rest/v1/word_analysis_cache' && x.method === 'POST'
        ),
        undefined
      )

      providerOverrides = {
        ...verb,
        dutch_lemma: 'overleden',
        part_of_speech: 'adjective',
        translations: { en: ['deceased'], ru: ['покойный'] },
      }
      const adjective = await request(false, 200, 'overleden (adjective)', {
        resolveVariants: true,
        forceRefresh: true,
      })
      assertEquals(adjective.data.dutch_lemma, 'overleden')
      assertEquals(adjective.data.part_of_speech, 'adjective')
    } finally {
      cached = []
      providerOverrides = {}
    }
  }
)

Deno.test(
  'de eieren keeps the attested plural headword and speech when Gemini returns het ei',
  async () => {
    const egg = {
      ...analysis,
      dutch_lemma: 'ei',
      article: 'het',
      plural: 'eieren',
      translations: { en: ['eggs'], ru: ['яйца'] },
      examples: [{ nl: 'De eieren zijn vers.', en: 'The eggs are fresh.' }],
      analysis_notes: 'Singular: het ei.',
    }
    providerOverrides = egg
    try {
      const fresh = await request(false, 200, 'de eieren', {
        resolveVariants: true,
      })
      assertEquals(fresh.data.dutch_lemma, 'eieren')
      assertEquals(fresh.data.dutch_original, 'de eieren')
      assertEquals(fresh.data.article, 'de')
      assertEquals(fresh.data.plural, null)
      assertEquals(fresh.data.translations, egg.translations)
      assertEquals(fresh.data.examples, egg.examples)
      assertEquals(new URL(fresh.data.tts_url).searchParams.get('q'), 'eieren')
      assert(
        calls.some(call =>
          JSON.stringify(call.body).includes('plural translations and examples')
        )
      )
      const write = calls.find(
        call =>
          call.path === '/rest/v1/word_analysis_cache' && call.method === 'POST'
      )
      assert(write)
      assertEquals(write.body.dutch_lemma, 'eieren')
      assertEquals(write.body.article, 'de')

      cached = [write.body]
      const hit = await request(false, 200, 'de eieren', {
        resolveVariants: true,
      })
      assertEquals(hit.meta.source, 'cache')
      assertEquals(hit.data.dutch_lemma, 'eieren')

      const refresh = await request(false, 200, 'de eieren', {
        resolveVariants: true,
        forceRefresh: true,
        selectedVariant: {
          lemma: 'eieren',
          partOfSpeech: 'noun',
          article: 'de',
        },
      })
      assertEquals(refresh.data.dutch_lemma, 'eieren')

      await request(false, 500, 'de ei', { resolveVariants: true })
      assert(
        !calls.some(
          call =>
            call.path === '/rest/v1/word_analysis_cache' &&
            call.method === 'POST'
        )
      )

      providerOverrides = {
        ...egg,
        translations: { en: ['egg'], ru: ['яйцо'] },
      }
      const singular = await request(false, 200, 'het ei', {
        resolveVariants: true,
      })
      assertEquals(singular.data.dutch_lemma, 'ei')
      assertEquals(singular.data.article, 'het')
      assertEquals(singular.data.plural, 'eieren')
    } finally {
      providerOverrides = {}
      cached = []
    }
  }
)

Deno.test(
  'de nouns bypass a cached singular alias when the typed form is its plural',
  async () => {
    const singular = {
      ...analysis,
      dutch_lemma: 'stoel',
      article: 'de',
      plural: 'stoelen',
      translations: { en: ['chair'], ru: ['стул'] },
    }
    cached = [{ ...singular, dutch_original: 'stoelen', cache_version: 3 }]
    providerOverrides = {
      ...singular,
      dutch_lemma: 'stoelen',
      plural: null,
      translations: { en: ['chairs'], ru: ['стулья'] },
    }
    try {
      const plural = await request(false, 200, 'de stoelen', {
        resolveVariants: true,
      })
      assertEquals(plural.meta.source, 'gemini')
      assertEquals(plural.data.dutch_lemma, 'stoelen')
      assertEquals(plural.data.translations.en, ['chairs'])

      const exact = await request(false, 200, 'de stoel', {
        resolveVariants: true,
      })
      assertEquals(exact.meta.source, 'cache')
      assertEquals(exact.data.dutch_lemma, 'stoel')
      assertEquals(exact.data.plural, 'stoelen')
    } finally {
      providerOverrides = {}
      cached = []
    }
  }
)

Deno.test(
  'a single discovery candidate cannot veto an independently identified spelling correction',
  async () => {
    const word = 'ontgemakkelijk'
    const variant = {
      lemma: word,
      partOfSpeech: 'adjective',
      translations: { en: 'awkward', ru: 'неловкий' },
    }
    cachedChoices = [variant]
    providerOverrides = {
      dutch_lemma: 'ongemakkelijk',
      part_of_speech: 'adjective',
      article: null,
      analysis_notes:
        "Input 'ontgemakkelijk' was corrected to 'ongemakkelijk'.",
    }
    try {
      const fresh = await request(false, 200, word, { resolveVariants: true })
      assertEquals(fresh.data.dutch_lemma, 'ongemakkelijk')
      const write = calls.find(
        c => c.method === 'POST' && c.path.endsWith('/word_analysis_cache')
      )
      assert(write)
      cached = [write.body]
      const hit = await request(false, 200, word, { resolveVariants: true })
      assertEquals(hit.meta.source, 'cache')
      assertEquals(hit.data.dutch_lemma, 'ongemakkelijk')
      await request(false, 500, word, {
        resolveVariants: true,
        selectedVariant: variant,
      })
      providerOverrides = { ...providerOverrides, part_of_speech: 'noun' }
      await request(false, 500, word, {
        resolveVariants: true,
        forceRefresh: true,
      })
    } finally {
      cached = []
      cachedChoices = null
      providerOverrides = {}
    }
  }
)

Deno.test(
  'a recognized phrase typo returns its card immediately and caches the canonical spelling',
  async () => {
    const entered = 'op zijn tandvlees looen'
    const corrected = 'op zijn tandvlees lopen'
    providerOverrides = {
      dutch_lemma: corrected,
      part_of_speech: 'expression',
      article: null,
      analysis_notes: 'Spelling correction: looen → lopen.',
    }
    try {
      const fresh = await request(false, 200, entered, {
        resolveVariants: true,
      })
      assertEquals(fresh.data.dutch_lemma, corrected)
      assertEquals(fresh.data.dutch_original, entered)
      assertEquals(new URL(fresh.data.tts_url).searchParams.get('q'), corrected)
      const write = calls.find(
        c => c.method === 'POST' && c.path.endsWith('/word_analysis_cache')
      )
      assert(write)
      assertEquals(write.body.dutch_lemma, corrected)
      assertEquals(calls.filter(c => c.path.includes('/models/')).length, 1)
      cached = [write.body]
      for (const input of [entered, corrected]) {
        const repeat = await request(false, 200, input, {
          resolveVariants: true,
        })
        assertEquals(repeat.meta.source, 'cache')
        assertEquals(repeat.data.dutch_lemma, corrected)
        assertEquals(repeat.data.dutch_original, input)
      }
      await request(false, 500, entered, {
        resolveVariants: true,
        selectedVariant: { lemma: entered, partOfSpeech: 'expression' },
      })
      const accepted = await request(false, 200, corrected, {
        resolveVariants: true,
      })
      assertEquals(accepted.data.dutch_lemma, corrected)
      assertEquals(
        new URL(accepted.data.tts_url).searchParams.get('q'),
        corrected
      )
    } finally {
      cached = []
      providerOverrides = {}
    }
  }
)

Deno.test(
  'exact phrases keep the complete utterance for translations, cache and speech',
  async () => {
    const phrase = 'ik heb er zin in'
    cached = [
      {
        ...analysis,
        cache_version: 3,
        dutch_original: phrase,
        dutch_lemma: 'zin hebben in',
      },
    ]
    providerOverrides = {
      ...analysis,
      dutch_lemma: phrase,
      part_of_speech: 'expression',
      article: null,
      preposition: 'in',
      translations: { en: ["I'm looking forward to it"], ru: ['Я этого жду'] },
    }
    try {
      const fresh = await request(false, 200, 'Ik  heb er zin in', {
        resolveVariants: true,
      })
      assertEquals(fresh.data.dutch_lemma, 'Ik heb er zin in')
      assertEquals(fresh.data.preposition, null)
      assertEquals(new URL(fresh.data.tts_url).searchParams.get('q'), phrase)
      const write = calls.find(
        c => c.path === '/rest/v1/word_analysis_cache' && c.method === 'POST'
      )
      assert(write)
      assertEquals(write.body.cache_version, 4)
      cached = [write.body]
      const hit = await request(false, 200, phrase, { resolveVariants: true })
      assertEquals(hit.meta.source, 'cache')
      providerOverrides = { ...providerOverrides, dutch_lemma: 'zin hebben in' }
      await request(true, 500, phrase, {
        resolveVariants: true,
        forceRefresh: true,
      })
    } finally {
      providerOverrides = {}
      cached = []
    }
  }
)

Deno.test(
  'fragment prompts ask for more sounds before quota or cached analyses',
  async () => {
    for (const word of ['s...ng', 'х…н', 'b..k']) {
      const result = await request(false, 400, word, { resolveVariants: true })
      assertEquals(result.code, 'WORD_NEEDS_CLARIFICATION')
      assert(result.error.includes('full Dutch phrase'))
      assert(
        !calls.some(
          c =>
            c.path.includes('/models/') ||
            c.path.includes('cache') ||
            c.path.includes('quota')
        )
      )
    }
  }
)

Deno.test(
  'sound spellings resolve to Dutch; ambiguity requires a choice or clarification',
  async () => {
    const bike = {
      lemma: 'fiets',
      partOfSpeech: 'noun',
      article: 'de',
      translations: { en: 'bike', ru: 'велосипед' },
    }
    const other = {
      ...bike,
      lemma: 'vies',
      partOfSpeech: 'adjective',
      article: '',
    }
    const opts = { resolveVariants: true }
    try {
      providerChoices = [bike]
      providerOverrides = { dutch_lemma: 'fiets', article: 'de' }
      const result = await request(false, 200, 'фитс', opts)
      assertEquals(
        [result.data.dutch_original, result.data.dutch_lemma],
        ['фитс', 'fiets']
      )
      const provider = calls.filter(c => c.path.includes('/models/'))
      assertEquals(provider.length, 2)
      assert(JSON.stringify(provider[0].body).includes('фитс'))
      assert(!JSON.stringify(provider[1].body).includes('фитс'))
      cachedChoices = [bike, other]
      const choices = await request(false, 200, 'фитс', opts)
      assertEquals(choices.choices.length, 2)
      const chosen = await request(false, 200, 'фитс', {
        ...opts,
        selectedVariant: bike,
      })
      assertEquals(chosen.data.dutch_lemma, 'fiets')
      assertEquals(
        (await request(false, 400, 'фитс')).code,
        'WORD_NEEDS_CLARIFICATION'
      )
      cachedChoices = []
      assertEquals(
        (await request(false, 400, 'тшг', opts)).code,
        'WORD_NEEDS_CLARIFICATION'
      )
      assert(!calls.some(c => c.path.includes('/models/')))
    } finally {
      providerChoices = []
      providerOverrides = {}
      cachedChoices = null
    }
  }
)

Deno.test(
  'reflexive analysis reconciles only the inferred verb and survives a cache hit',
  async () => {
    const verb = {
      lemma: 'verslapen',
      partOfSpeech: 'verb',
      translations: { en: 'oversleep', ru: 'проспать' },
    }
    const opts = { resolveVariants: true }
    try {
      cachedChoices = [verb]
      providerOverrides = {
        dutch_lemma: 'zich verslapen',
        part_of_speech: 'verb',
        is_reflexive: true,
        article: null,
      }
      for (const lemma of ['verslapen', 'zich verslapen']) {
        providerOverrides = { ...providerOverrides, dutch_lemma: lemma }
        const fresh = await request(false, 200, 'verslaapt', {
          ...opts,
          forceRefresh: true,
        })
        assertEquals(fresh.data.dutch_lemma, 'zich verslapen')
        const row = calls.find(
          c => c.method === 'POST' && c.path.endsWith('/word_analysis_cache')
        )
        assert(row)
        cached = [row.body]
        const warm = await request(false, 200, 'verslaapt', opts)
        assertEquals(warm.data.dutch_lemma, 'zich verslapen')
        assertEquals(warm.meta.source, 'cache')
      }
      await request(false, 500, 'verslaapt', {
        ...opts,
        selectedVariant: verb,
        forceRefresh: true,
      })
      providerOverrides = {
        ...providerOverrides,
        dutch_lemma: 'zich vergissen',
      }
      await request(false, 500, 'verslaapt', { ...opts, forceRefresh: true })
    } finally {
      cached = []
      cachedChoices = null
      providerOverrides = {}
    }
  }
)

Deno.test(
  'empty discovery remembers a canonical variant across alternate spellings without a quota charge',
  async () => {
    const options = { resolveVariants: true }
    const typed = 'kadoow'
    cachedChoices = []
    providerOverrides = {
      dutch_lemma: 'cadeau',
      article: 'het',
      analysis_notes: "Input 'kadoow' was corrected to 'cadeau'.",
    }
    try {
      const fresh = await request(false, 200, typed, options)
      const saved = calls.find(
        c => c.method === 'POST' && c.path.endsWith('/word_analysis_cache')
      )
      const link = calls.find(
        c =>
          c.method === 'PATCH' && c.path.endsWith('/word_variant_choices_cache')
      )
      assert(saved && link)
      const params = new URLSearchParams(link.query)
      assertEquals(params.get('lookup_form'), 'eq.kadoow')
      assertEquals(params.get('choices'), 'eq.[]')
      assertEquals(link.body, {
        resolved_variant: {
          lemma: 'cadeau',
          partOfSpeech: 'noun',
          article: 'het',
        },
      })
      cached = [saved.body]
      // A pre-migration alias has no stored link.
      const old = await request(false, 200, typed, options)
      assertEquals(old.meta.source, 'cache')
      resolvedVariant = link.body.resolved_variant
      // A second spelling refreshes the same semantic row.
      cached = [
        { ...saved.body, article: 'de' },
        { ...saved.body, dutch_original: 'kadoo', analysis_notes: '' },
      ]
      const repeat = await request(false, 200, 'Kadoow', options)
      assertEquals(repeat.meta.source, 'cache')
      assertEquals(repeat.data.dutch_original, 'Kadoow')
      assertEquals(repeat.data.dutch_lemma, fresh.data.dutch_lemma)
      assertEquals(repeat.data.article, 'het')
      assert(
        !calls.some(
          c =>
            c.path.includes('/models/') ||
            c.path.includes('consume_edge_function_quota')
        )
      )
      const forced = await request(false, 200, typed, {
        ...options,
        forceRefresh: true,
      })
      assertEquals(forced.meta.source, 'gemini')
      cached = [{ ...saved.body, last_used_at: '2000-01-01T00:00:00Z' }]
      assertEquals(
        (await request(false, 200, typed, options)).meta.source,
        'gemini'
      )
    } finally {
      cached = []
      cachedChoices = null
      resolvedVariant = null
      providerOverrides = {}
    }
  }
)

Deno.test(
  'empty discovery ignores conflicting corrections, unrelated aliases and filtered choices',
  async () => {
    const opts = { resolveVariants: true }
    const row = {
      ...analysis,
      cache_version: 3,
      dutch_original: 'huiz',
      analysis_notes: 'Corrected huiz to huis.',
    }
    cachedChoices = []
    try {
      for (const entries of [
        [{ ...row, analysis_notes: '' }],
        [
          row,
          {
            ...row,
            dutch_lemma: 'huid',
            analysis_notes: 'Corrected huiz to huid.',
          },
        ],
      ]) {
        cached = entries
        assertEquals(
          (await request(false, 200, 'huiz', opts)).meta.source,
          'gemini'
        )
      }
      cached = [row]
      cachedChoices = [
        {
          lemma: 'huizen',
          partOfSpeech: 'verb',
          translations: { en: 'reside', ru: 'жить' },
        },
      ]
      assertEquals(
        (await request(false, 200, 'huiz noun', opts)).meta.source,
        'gemini'
      )
      assert(!calls.some(c => c.method === 'PATCH'))
    } finally {
      cached = []
      cachedChoices = null
    }
  }
)

Deno.test(
  'phrase cache separates the normalized key from casing and never restores a typo',
  async () => {
    const opts = { resolveVariants: true }
    const phrase = 'Ik woon in Den Haag.'
    const typo = 'Ik wono in Den Haag.'
    providerOverrides = {
      dutch_lemma: phrase,
      part_of_speech: 'expression',
      article: null,
      analysis_notes: 'Spelling correction: wono → woon.',
    }
    try {
      await request(false, 200, typo, opts)
      const saved = calls.find(
        c => c.method === 'POST' && c.path.endsWith('/word_analysis_cache')
      )
      assert(saved)
      assertEquals(saved.body.dutch_lemma, phrase.toLowerCase())
      assertEquals(saved.body.display_lemma, phrase)
      cached = [saved.body]
      for (const input of [typo, phrase, phrase.toUpperCase()]) {
        const hit = await request(false, 200, input, opts)
        assertEquals(hit.meta.source, 'cache')
        assertEquals(hit.data.dutch_lemma, input === typo ? phrase : input)
        assert(
          !calls.some(
            c =>
              c.path.includes('/models/') ||
              c.path.includes('consume_edge_function_quota')
          )
        )
      }
      for (const display_lemma of [null, 'Wrong phrase']) {
        cached = [{ ...saved.body, display_lemma }]
        const legacy = await request(false, 200, phrase, opts)
        assertEquals(legacy.meta.source, 'cache')
        assertEquals(legacy.data.dutch_lemma, phrase)
      }
    } finally {
      cached = []
      providerOverrides = {}
    }
  }
)

Deno.test(
  'spelen is regular before CEFR hashing, on write and on old cache hits',
  async () => {
    const options = { resolveVariants: true }
    const conjugation = {
      present: 'speel',
      simple_past: 'speelde',
      simple_past_plural: 'speelden',
      past_participle: 'gespeeld',
    }
    cachedChoices = [
      {
        lemma: 'spelen',
        partOfSpeech: 'verb',
        translations: { en: 'play', ru: 'играть' },
      },
    ]
    providerOverrides = {
      dutch_lemma: 'spelen',
      part_of_speech: 'verb',
      article: null,
      is_irregular: true,
      conjugation,
      translations: { en: ['to play'], ru: ['играть'] },
    }
    try {
      const fresh = await request(true, 200, 'spelen', options)
      assertEquals(fresh.data.is_irregular, false)
      assertEquals(fresh.data.conjugation, conjugation)
      const saved = calls.find(
        c => c.method === 'POST' && c.path.endsWith('/word_analysis_cache')
      )
      assert(saved)
      assertEquals(saved.body.is_irregular, false)
      assert(saved.body.cefr_estimate)
      const old = { ...saved.body, is_irregular: true }
      cached = [old]
      const hit = await request(true, 200, 'spelen', options)
      assertEquals(hit.meta.source, 'cache')
      assertEquals(hit.data.is_irregular, false)
      assertEquals(hit.data.cefr, fresh.data.cefr)
      assertEquals(hit.data.conjugation, conjugation)
      assert(
        !calls.some(
          c =>
            c.path.includes('/models/') ||
            c.path.endsWith('consume_edge_function_quota')
        )
      )
      cached = [
        {
          ...old,
          cefr_estimate: await createGeminiCefrEstimate(analysis.cefr, old),
        },
      ]
      assertEquals(
        (await request(true, 200, 'spelen', options)).data.cefr,
        null
      )
    } finally {
      cached = []
      providerOverrides = {}
      cachedChoices = null
    }
  }
)

Deno.test(
  'a competing worker or unavailable guard cannot spend quota or call the provider',
  async () => {
    cached = []
    cachedChoices = null
    try {
      for (const [status, result] of [
        [409, { busy: true }],
        [503, {}],
      ] as const) {
        claimResult = result
        for (const options of [
          { resolveVariants: true },
          { forceRefresh: true },
          {
            resolveVariants: true,
            selectedVariant: {
              lemma: 'huis',
              article: 'het',
              partOfSpeech: 'noun',
            },
          },
        ]) {
          const result = await request(false, status, 'huis', options)
          assertEquals(result.success, false)
          assert(
            !calls.some(
              c => c.path.includes('/models/') || c.path.includes('quota')
            )
          )
          const claim = calls.find(c =>
            c.path.endsWith('claim_word_analysis_v1')
          )
          assert(/^[a-f0-9]{64}$/.test(String(claim?.body.p_fingerprint)))
          assert(!JSON.stringify(claim?.body).includes('huis'))
        }
      }
    } finally {
      claimResult = { ticket: 'synthetic-ticket' }
    }
  }
)

Deno.test(
  'usage estimates include thinking tokens, discount cached inputs and flag unknown rates',
  () => {
    const response = {
      modelVersion: 'gemini-3.8-flash',
      usageMetadata: {
        serviceTier: 'standard',
        promptTokenCount: 100,
        cachedContentTokenCount: 80,
        totalTokenCount: 150,
      },
    }
    assertEquals(estimateAnalysisCost(response), 208500)
    assertEquals(
      estimateAnalysisCost({ ...response, modelVersion: 'other' }),
      null
    )
    assertEquals(estimateAnalysisCost({}), null)
    assertEquals(
      estimateAnalysisCost({
        ...response,
        usageMetadata: {
          ...response.usageMetadata,
          cachedContentTokenCount: 101,
        },
      }),
      null
    )
  }
)

Deno.test(
  'corrects the reviewed adjective on creation, cache write and old cache read before checking CEFR',
  async () => {
    const selectedVariant = { lemma: 'schuchter', partOfSpeech: 'adjective' }
    const options = { resolveVariants: true, selectedVariant }
    const translations = {
      en: ['timid', 'shy'],
      ru: ['робость', 'застенчивый'],
    }
    providerOverrides = {
      dutch_lemma: selectedVariant.lemma,
      part_of_speech: selectedVariant.partOfSpeech,
      article: null,
      translations,
    }
    cached = []
    try {
      const fresh = await request(true, 200, 'schuchter', options)
      assertEquals(fresh.data.translations.ru, ['робкий', 'застенчивый'])
      const saved = calls.find(
        c => c.method === 'POST' && c.path.endsWith('/word_analysis_cache')
      )
      assert(saved)
      assertEquals(saved.body.translations, fresh.data.translations)
      assert(fresh.data.cefr)
      const legacy = { ...saved.body, translations }
      cached = [legacy]
      const hit = await request(true, 200, 'schuchter', options)
      assertEquals(hit.meta.source, 'cache')
      assertEquals(hit.data.translations, fresh.data.translations)
      assertEquals(hit.data.cefr, fresh.data.cefr)
      assert(
        !calls.some(
          c =>
            c.path.includes('/models/') ||
            c.path.endsWith('consume_edge_function_quota')
        )
      )
      cached = [
        {
          ...legacy,
          cefr_estimate: await createGeminiCefrEstimate(analysis.cefr, legacy),
        },
      ]
      assertEquals(
        (await request(true, 200, 'schuchter', options)).data.cefr,
        null
      )
    } finally {
      cached = []
      providerOverrides = {}
    }
  }
)

Deno.test(
  'invalid discovery cannot cache an empty selection or silently choose a meaning',
  async () => {
    cachedChoices = null
    try {
      for (const bad of [{ content: 'truncated' }, [{ lemma: 'test' }]]) {
        providerChoices = bad
        const result = await request(false, 502, 'schuchterheid', {
          resolveVariants: true,
        })
        assertEquals(result.code, 'invalid_word_variants')
        assertEquals(result.meta.source, 'gemini')
        assertEquals(calls.filter(c => c.path.includes('/models/')).length, 1)
        assert(
          !calls.some(c => c.method === 'POST' && c.path.endsWith('_cache'))
        )
        assert(
          calls.some(
            c =>
              c.path.endsWith('finish_word_analysis_v1') &&
              c.body.p_state === 'received'
          )
        )
      }
    } finally {
      providerChoices = []
    }
  }
)

Deno.test(
  'broken discovery offers one exact cached meaning only after explicit confirmation',
  async () => {
    const options = { resolveVariants: true }
    const noun = {
      ...analysis,
      cache_version: 3,
      last_used_at: new Date().toISOString(),
      dutch_lemma: 'schuchterheid',
      article: 'de',
      translations: { en: ['shyness'], ru: ['застенчивость'] },
    }
    const choice = {
      lemma: noun.dutch_lemma,
      partOfSpeech: 'noun',
      article: 'de',
      translations: { en: 'shyness', ru: 'застенчивость' },
    }
    providerChoices = [choice, { lemma: 'incomplete' }]
    cachedChoices = null
    cached = [noun]
    try {
      const preview = await request(false, 200, noun.dutch_lemma, options)
      assertEquals(preview.choices, [choice])
      assertEquals(preview.meta.cache_strategy, 'meaning_confirmation')
      assertEquals(preview.data, undefined)
      assertEquals(calls.filter(c => c.path.includes('/models/')).length, 1)
      assert(!calls.some(c => c.method === 'POST' && c.path.endsWith('_cache')))
      const result = await request(false, 200, noun.dutch_lemma, {
        ...options,
        selectedVariant: preview.choices[0],
      })
      assertEquals(result.data.translations, noun.translations)
      assertEquals(result.meta.source, 'cache')
      assert(
        !calls.some(
          c =>
            c.path.includes('/models/') ||
            c.path.endsWith('consume_edge_function_quota')
        )
      )
      await request(false, 502, noun.dutch_lemma, {
        ...options,
        forceRefresh: true,
      })
      await request(false, 502, 'фитс', options)
      assert(!calls.some(c => c.path.endsWith('word_analysis_cache')))
      for (const invalid of [
        { cache_version: 2 },
        { last_used_at: '2000-01-01T00:00:00Z' },
        { article: null },
        { translations: { en: ['shyness'], ru: ['shyness'] } },
        { dutch_lemma: 'schuchter', dutch_original: noun.dutch_lemma },
      ]) {
        cached = [{ ...noun, ...invalid }]
        await request(false, 502, noun.dutch_lemma, options)
        assert(
          !calls.some(c => c.method === 'POST' && c.path.endsWith('_cache'))
        )
      }
    } finally {
      providerChoices = []
      cached = []
    }
  }
)

Deno.test(
  'cached alternatives respect noun hints and reviewed glosses on discovery failure',
  async () => {
    providerChoices = { content: 'truncated' }
    cachedChoices = null
    const options = { resolveVariants: true }
    const base = {
      ...analysis,
      cache_version: 3,
      dutch_lemma: 'haar',
      translations: { en: ['hair'], ru: ['волосы'] },
    }
    cached = [
      base,
      {
        ...base,
        article: null,
        part_of_speech: 'pronoun',
        translations: { en: ['her'], ru: ['её'] },
      },
    ]
    try {
      const both = await request(false, 200, 'haar', options)
      assertEquals(both.choices.length, 2)
      const noun = await request(false, 200, 'haar noun', options)
      assertEquals(noun.choices, [both.choices[0]])
      cached = [
        {
          ...base,
          dutch_lemma: 'schuchter',
          article: null,
          part_of_speech: 'adjective',
          translations: { en: ['timid'], ru: ['робокий'] },
        },
      ]
      const adj = await request(false, 200, 'schuchter', options)
      assertEquals(adj.choices[0].translations.ru, 'робкий')
      await request(false, 502, 'schuchter noun', options)
    } finally {
      providerChoices = []
      cached = []
    }
  }
)

Deno.test(
  'a damaged shortlist cannot cause silent selection or overwrite the exact cached card',
  async () => {
    cachedChoices = [
      {
        lemma: 'zeestraat',
        partOfSpeech: 'noun',
        article: 'de',
        translations: { en: 'strait', ru: 'пролив' },
      },
      { lemma: 'truncated' },
    ]
    providerChoices = { content: 'truncated' }
    cached = [
      {
        ...analysis,
        cache_version: 3,
        dutch_lemma: 'zeestraat',
        article: 'de',
        translations: { en: ['strait'], ru: ['пролив'] },
      },
    ]
    try {
      const preview = await request(false, 200, 'zeestraat', {
        resolveVariants: true,
      })
      assertEquals(preview.data, undefined)
      assertEquals(preview.choices, cachedChoices.slice(0, 1))
      assertEquals(preview.meta.cache_strategy, 'meaning_confirmation')
      assert(!calls.some(c => c.method === 'POST' && c.path.endsWith('_cache')))
    } finally {
      providerChoices = []
      cachedChoices = null
      cached = []
    }
  }
)
