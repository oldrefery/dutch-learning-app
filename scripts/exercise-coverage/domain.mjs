// Run with the repository's Node version. Resolve the same extensionless
// TypeScript imports used by the app without building or changing the client.
import { registerHooks } from 'node:module'
import { existsSync } from 'node:fs'

registerHooks({
  resolve(name, context, next) {
    if (
      name.startsWith('.') &&
      context.parentURL?.includes('/packages/domain/src/')
    ) {
      const file = new URL(name + '.ts', context.parentURL)
      if (existsSync(file)) return next(file.href, context)
    }
    return next(name, context)
  },
})
const domain = path => import('../../packages/domain/src/' + path + '.ts')
export const { published } = await domain('grammar/release')
export const { grammarPractice, seenTransfers, grammarTransfer } =
  await domain('grammar/bank')
export const { starterScope, openScope } = await domain('learning-scope')
export const { curriculum, changeStep, changeKnowledge } =
  await domain('curriculum')
export const { presentBank } = await domain('present-bank')
export const { eligiblePresentItem, presentMaterial } =
  await domain('present-practice')
export const { prepositionCatalog } = await domain('preposition-catalog')
export const { acceptsLine } = await domain('scope-material')
export const { TeacherJournal } = await domain('teacher/practice')
export const { TeacherStore } = await domain('teacher/store')
export const { planTeacherLesson } = await domain('teacher/lesson')
export const { miniDeck } = await domain('mini-lesson')
export const { preparePrepositionMaterial } = await domain(
  'preposition-practice'
)
