import { createClient } from '@supabase/supabase-js'
import {
  WORD_ILLUSTRATION_BUCKET,
  ILLUSTRATION_LIMIT,
} from '../../../packages/domain/src/word-illustration.ts'
import { authorizeFullAccessRequest } from '../_shared/authorizeFullAccess.ts'
import { consumeRequestQuotaWithServiceRole } from '../_shared/requestQuota.ts'
import { generateIllustration } from './gemini.ts'
import { sharedIllustrations } from './shared.ts'
import { createWordIllustrationHandler } from './handler.ts'

const serviceRole = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const client = createClient(Deno.env.get('SUPABASE_URL')!, serviceRole, {
  auth: { autoRefreshToken: false, persistSession: false },
})
const storage = client.storage.from(WORD_ILLUSTRATION_BUCKET)

Deno.serve(
  createWordIllustrationHandler({
    authorize: authorizeFullAccessRequest,
    shared: sharedIllustrations((name, params) => client.rpc(name, params)),
    consumeQuota: userId =>
      consumeRequestQuotaWithServiceRole(
        userId,
        'word-illustration',
        ILLUSTRATION_LIMIT,
        86_400
      ),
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
