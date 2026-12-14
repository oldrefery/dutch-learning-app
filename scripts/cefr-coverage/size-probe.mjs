// Estimate incremental tokens for full-sized contexts. No generation or DB access.
import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { sample } from './sample.mjs'

const examples = [
  [
    'De appels aan de boom in de tuin zijn bijna rijp.',
    'The apples on the tree in the garden are almost ripe.',
    'Яблоки на дереве в саду почти созрели.',
  ],
  [
    'Wil je een appel meenemen voor onderweg?',
    'Would you like to take an apple for the journey?',
    'Хочешь взять с собой яблоко в дорогу?',
  ],
  [
    'Ik snijd de appel in dunne plakjes voor de taart.',
    'I cut the apple into thin slices for the pie.',
    'Я нарезаю яблоко тонкими ломтиками для пирога.',
  ],
  [
    'Op de markt kosten deze appels twee euro per kilo.',
    'These apples cost two euros a kilo at the market.',
    'На рынке эти яблоки стоят два евро за килограмм.',
  ],
  [
    'Er ligt nog een groene appel naast het brood.',
    'There is a green apple left next to the bread.',
    'Рядом с хлебом осталось зелёное яблоко.',
  ],
  [
    'Van de laatste appels maak ik vanavond appelmoes.',
    'Tonight I will make apple sauce from the last apples.',
    'Вечером я приготовлю яблочное пюре из оставшихся яблок.',
  ],
].map(([nl, en, ru]) => ({ nl, en, ru }))

assert.ok(process.env.GEMINI_API_KEY)
const base = sample[0].meaning
const probes = []
for (const count of [1, 4, 6]) {
  const meaning =
    count === 1
      ? base
      : {
          ...base,
          original: 'de appel',
          translations: { en: ['apple', 'apple fruit'], ru: ['яблоко'] },
          examples: examples.slice(0, count),
        }
  const text = JSON.stringify(meaning)
  // Same separators as jsonb::text. The fixtures have no embedded separators.
  const bytes = Buffer.byteLength(text.replace(/[:,]/g, '$& '))
  const response = await fetch(
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.6-flash:countTokens',
    {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
      headers: {
        'x-goog-api-key': process.env.GEMINI_API_KEY,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text }] }] }),
    }
  )
  assert.ok(response.ok, 'countTokens HTTP ' + response.status)
  const { totalTokens } = await response.json()
  assert.ok(Number.isSafeInteger(totalTokens) && totalTokens > 0)
  probes.push({ count, bytes, totalTokens })
}
console.log(JSON.stringify(probes, null, 2))
