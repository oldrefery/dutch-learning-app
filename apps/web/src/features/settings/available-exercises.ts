'use server'
import { availableExercises, isScope } from '@woordenaar/domain'
import { listOwnedDisplayWords } from '@/features/dictionary/owned-display-repository'
import { requireAuthContext } from '@/lib/auth/session'
import { createClient } from '@/lib/supabase/server'

export async function allowedIds(owner: string, scope: unknown) {
  const { userId } = await requireAuthContext()
  if (owner !== userId || !isScope(scope)) return []
  const words = await listOwnedDisplayWords(await createClient(), userId, {
    view: 'practice',
  })
  return availableExercises(words, scope)
}
