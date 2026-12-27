// Reuse the exact five original probe inputs. No evaluation answers or reserved text.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { draft } from './review.mjs'
import { paradigms } from './forms.mjs'
const model = 'gemini-3.6-flash'
const hash = x => createHash('sha256').update(JSON.stringify(x)).digest('hex')
const targets = [
  ['agreement', 'hij', 'bakery'],
  ['telephone', 'ik', 'taxi'],
  ['motion', 'activity', 'exercise for two hours'],
  ['children', 'plural', 'classroom'],
  ['feeling', 'hij', 'feeling happy'],
]
const outputLimit = 256
const bank = draft()
const requests = targets.map(([goal, code, scene]) => {
  const entry = bank.find(e => e.id === goal)
  const { pin, edition, tasks } = entry
  assert(!tasks.some(t => t.scene === scene))
  const form = paradigms[pin.lemma][code]
  const key = hash([pin.entry_id, pin.revision_id, goal, scene])
  const text =
    'Write one original Dutch sentence with literal natural Russian and English translations. 4-9 simple words. No subordinate clause or inversion. Use only one verb group. Use exactly the listed Dutch form parts in order, splitting a separable verb or perfect around its complement. For pronouns include the corresponding verb. ' +
    JSON.stringify({
      lemma: pin.lemma,
      sense: pin.gloss.en,
      form,
      subject: ['ik', 'hij'].includes(code)
        ? code
        : code === 'activity'
          ? 'ik'
          : undefined,
      scene,
    })
  assert(form && edition)
  return {
    metadata: { key },
    request: {
      contents: [{ role: 'user', parts: [{ text }] }],
      generationConfig: {
        candidateCount: 1,
        maxOutputTokens: outputLimit,
        thinkingConfig: { thinkingLevel: 'minimal' },
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'OBJECT',
          required: ['nl', 'ru', 'en'],
          properties: {
            nl: { type: 'STRING' },
            ru: { type: 'STRING' },
            en: { type: 'STRING' },
          },
        },
      },
    },
  }
})
export { model, hash, targets, outputLimit, bank, requests }
