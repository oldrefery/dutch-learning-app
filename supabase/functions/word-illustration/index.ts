import { createClient } from '@supabase/supabase-js'
import { WORD_ILLUSTRATION_BUCKET } from '../../../packages/domain/src/word-illustration.ts'
import { authorizeFullAccessRequest } from '../_shared/authorizeFullAccess.ts'
import { generateIllustration } from './gemini.ts'
import { sharedIllustrations } from './shared.ts'
import { createWordIllustrationHandler } from './handler.ts'

const serviceRole = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const client = createClient(Deno.env.get('SUPABASE_URL')!, serviceRole, {
  auth: { autoRefreshToken: false, persistSession: false },
})
const storage = client.storage.from(WORD_ILLUSTRATION_BUCKET)

async function budget(
  userId: string,
  ticket: string,
  action: 'reserve' | 'commit' | 'release'
) {
  const { data, error } = await client.rpc('illustration_budget_v1', {
    p_user_id: userId,
    p_ticket: ticket,
    p_action: action,
  })
  if (
    error ||
    typeof data?.allowed !== 'boolean' ||
    !Number.isSafeInteger(data.remaining) ||
    data.remaining < 0
  )
    throw Error('Illustration quota unavailable')
  return data as {
    allowed: boolean
    remaining: number
    retryAfterSeconds: number
  }
}
Deno.serve(
  createWordIllustrationHandler({
    authorize: authorizeFullAccessRequest,
    shared: sharedIllustrations((name, params) => client.rpc(name, params)),
    reserve: async (userId, ticket) => {
      const { allowed, remaining, retryAfterSeconds } = await budget(
        userId,
        ticket,
        'reserve'
      )
      return allowed
        ? { ok: true, remaining }
        : {
            ok: false,
            status: 429,
            code: 'rate_limit_exceeded',
            message: 'Illustration limit reached',
            retryAfterSeconds,
          }
    },
    settle: async (userId, ticket, action) =>
      (await budget(userId, ticket, action)).remaining,
    generate: subject => {
      const key = Deno.env.get('GEMINI_API_KEY')
      if (!key) throw new Error('Gemini is not configured')
      return generateIllustration(subject, key)
    },
    store: async (name, image, contentType) => {
      const { error } = await storage.upload(name, image, {
        contentType,
        cacheControl: '86400',
        upsert: true,
      })
      if (error) throw error
    },
    signingSecret: serviceRole,
  })
)
