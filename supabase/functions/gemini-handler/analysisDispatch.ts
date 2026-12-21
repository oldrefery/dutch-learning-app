import { createClient } from '@supabase/supabase-js'
import { CORS_HEADERS } from './constants.ts'

type Stage = 'discovery' | 'analysis'
type Charge = {
  ticket: string
  state: 'denied' | 'failed' | 'received'
  estimate: number | null
}

// Same standard text rates as the dictionary usage ledger (nanodollars/token).
// Missing or changed pricing must remain visible instead of reporting a zero.
export function estimateAnalysisCost(response: unknown): number | null {
  if (!response || typeof response !== 'object') return null
  const { modelVersion, usageMetadata: usage } = response as {
    modelVersion?: unknown
    usageMetadata?: Record<string, unknown>
  }
  if (
    modelVersion !== 'gemini-3.8-flash' ||
    usage?.serviceTier !== 'standard' ||
    (usage.toolUsePromptTokenCount ?? 0) !== 0
  )
    return null
  const {
    promptTokenCount: input,
    totalTokenCount: total,
    cachedContentTokenCount: cached = 0,
  } = usage
  const valid = (value: unknown): value is number =>
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value <= 1_000_000
  if (
    !valid(input) ||
    !valid(total) ||
    !valid(cached) ||
    total < input ||
    cached > input
  )
    return null
  return (input - cached) * 750 + cached * 75 + (total - input) * 3750
}

const unavailable = (busy: boolean) =>
  Response.json(
    {
      success: false,
      code: busy ? 'analysis_in_progress' : 'analysis_guard_unavailable',
      error: busy
        ? 'Analysis is already in progress. Try again shortly.'
        : 'Could not start analysis. Please try again shortly.',
    },
    {
      status: busy ? 409 : 503,
      headers: { ...CORS_HEADERS, 'Retry-After': '10' },
    }
  )

// One instance per HTTP request. Keep claims until cache writes complete,
// including discovery followed by automatic analysis in the same request.
export function analysisDispatch(owner: string) {
  const charges: Charge[] = []
  const client = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    { auth: { persistSession: false, autoRefreshToken: false } }
  )
  return {
    async start(
      stage: Stage,
      identity: unknown,
      quota: () => Promise<Response | null>
    ) {
      const bytes = new TextEncoder().encode(
        JSON.stringify([owner, stage, identity])
      )
      const hash = await crypto.subtle.digest('SHA-256', bytes)
      const fingerprint = Array.from(new Uint8Array(hash), n =>
        n.toString(16).padStart(2, '0')
      ).join('')
      const { data, error } = await client.rpc('claim_word_analysis_v1', {
        p_fingerprint: fingerprint,
        p_stage: stage,
      })
      if (error || typeof data?.ticket !== 'string')
        return unavailable(!error && data?.busy === true)
      const charge: Charge = {
        ticket: data.ticket,
        state: 'denied',
        estimate: null,
      }
      charges.push(charge)
      const denied = await quota()
      if (!denied) charge.state = 'failed'
      return denied
    },
    received(response: unknown) {
      const charge = charges.at(-1)!
      charge.state = 'received'
      charge.estimate = estimateAnalysisCost(response)
      if (Date.now() >= Date.parse('2027-01-01T00:00:00Z'))
        console.warn('word_analysis_rate_review_due')
      if (charge.estimate === null) console.warn('word_analysis_usage_unpriced')
    },
    async finish() {
      await Promise.all(
        charges.map(async charge => {
          try {
            const { data, error } = await client.rpc(
              'finish_word_analysis_v1',
              {
                p_ticket: charge.ticket,
                p_state: charge.state,
                p_estimate: charge.estimate,
              }
            )
            if (!error && data === true) return
          } catch {
            /* The lease expires independently of this worker. */
          }
          console.warn('word_analysis_settlement_unconfirmed')
        })
      )
    },
  }
}
