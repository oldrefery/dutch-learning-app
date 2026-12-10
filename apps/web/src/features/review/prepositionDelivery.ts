import { prepositionDelivery } from '@woordenaar/domain'

export const webPracticeDelivery = (owner: string) =>
  prepositionDelivery(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_PREPOSITION_PRACTICE_MODE,
    owner,
    process.env.NEXT_PUBLIC_PREPOSITION_QA_ACCOUNTS
  )
