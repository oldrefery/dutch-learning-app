import { wordAnalysisRequest } from '../_shared/wordAnalysisRequest.ts'
import { API_CONFIG } from './constants.ts'
import type {
  WordUsageContrast,
  WordUsageExample,
  WordUsageNotes,
} from './types.ts'

// Helper function to call Gemini API
export async function callGeminiAPI(
  prompt: string,
  includeCefr: boolean,
  candidateSchema?: Record<string, unknown>
): Promise<any> {
  const apiKey = Deno.env.get('GEMINI_API_KEY')!

  if (!apiKey) {
    throw new Error('GEMINI_API_KEY environment variable is required')
  }

  const request: RequestInit = {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
    body: JSON.stringify(
      candidateSchema
        ? {
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: {
              thinkingConfig: { thinkingLevel: 'low' },
              maxOutputTokens: 2048,
              responseMimeType: 'application/json',
              responseJsonSchema: candidateSchema,
            },
          }
        : wordAnalysisRequest(prompt, includeCefr)
    ),
  }
  let response = await fetch(API_CONFIG.GEMINI_API_URL, request)

  // Keep the retry inside this invocation so it shares the learner's quota charge.
  if (response.status === 503 && !response.headers.has('Retry-After')) {
    await response.body?.cancel().catch(() => undefined)
    await new Promise(resolve => setTimeout(resolve, 750 + Math.random() * 250))
    response = await fetch(API_CONFIG.GEMINI_API_URL, request)
  }

  if (!response.ok) {
    const errorText = await response.text()
    throw new Error(
      `Gemini API error: ${response.status} ${response.statusText} - ${errorText}`
    )
  }

  return await response.json()
}

// Helper function to parse Gemini response
export function parseGeminiResponse(response: any): any {
  try {
    const parts = response?.candidates?.[0]?.content?.parts
    const content = Array.isArray(parts)
      ? parts
          .filter(
            part => part?.thought !== true && typeof part?.text === 'string'
          )
          .map(part => part.text)
          .join('')
      : ''
    if (!content) {
      return { content: 'No content available' }
    }

    // Try to parse as JSON
    const jsonMatch = content.match(/{[\s\S]*}/)
    if (jsonMatch) {
      return JSON.parse(jsonMatch[0])
    }

    // Fallback: return raw content
    return { content }
  } catch (error) {
    console.error('Error parsing Gemini response:', error)
    return { content: response }
  }
}

// Helper function to validate word input
export function validateWordInput(word: string): boolean {
  if (!word || typeof word !== 'string') {
    return false
  }

  const trimmedWord = word.trim()
  if (trimmedWord.length === 0) {
    return false
  }

  // Check for valid Dutch characters, including punctuation for interjections
  const dutchPattern =
    /^[a-zA-ZàáâãäåæçèéêëìíîïðñòóôõöøùúûüýþÿÀÁÂÃÄÅÆÇÈÉÊËÌÍÎÏÐÑÒÓÔÕÖØÙÚÛÜÝÞß\s\-'!?.,;:()]+$/
  return dutchPattern.test(trimmedWord)
}

// Helper function to clean examples
export function cleanExamples(
  examples: any[]
): { nl: string; en: string; ru?: string }[] {
  if (!Array.isArray(examples)) {
    return []
  }

  return examples
    .filter(ex => ex && typeof ex === 'object' && ex.nl && ex.en)
    .map(ex => ({
      nl: ex.nl.trim(),
      en: ex.en.trim(),
      ru: ex.ru ? ex.ru.trim() : undefined,
    }))
    .slice(0, 6) // Limit to 6 examples
}

export function hasEnglishTranslation(translations: unknown): boolean {
  if (
    !translations ||
    typeof translations !== 'object' ||
    !('en' in translations)
  )
    return false
  return (
    Array.isArray(translations.en) &&
    translations.en.some(
      text => typeof text === 'string' && text.trim().length > 0
    )
  )
}

export function assertEnglishTranslation(translations: unknown): void {
  if (!hasEnglishTranslation(translations)) {
    throw new Error(
      'The analysis did not include an English translation. Please try again.'
    )
  }
}

// Helper function to format translations
export function formatTranslations(translations: any): {
  en: string[]
  ru: string[]
} {
  if (!translations || typeof translations !== 'object') {
    return { en: [], ru: [] }
  }

  const en = Array.isArray(translations.en) ? translations.en : []
  const ru = Array.isArray(translations.ru) ? translations.ru : []

  return {
    en: en
      .filter((t: any) => t && typeof t === 'string')
      .map((t: string) => t.trim()),
    ru: ru
      .filter((t: any) => t && typeof t === 'string')
      .map((t: string) => t.trim()),
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const normalizeRequiredText = (
  value: unknown,
  maxLength: number
): string | null => {
  if (typeof value !== 'string') return null
  const normalized = value.trim()
  if (!normalized) return null
  return normalized.slice(0, maxLength)
}

function normalizeUsageExample(value: unknown): WordUsageExample | undefined {
  if (!isRecord(value)) return undefined

  const nl = normalizeRequiredText(value.nl, 280)
  const en = normalizeRequiredText(value.en, 280)
  if (!nl || !en) return undefined

  const ru = normalizeRequiredText(value.ru, 280)
  return ru ? { nl, en, ru } : { nl, en }
}

function normalizeUsageContrast(value: unknown): WordUsageContrast | null {
  if (!isRecord(value)) return null

  const term = normalizeRequiredText(value.term, 80)
  const distinction = normalizeRequiredText(value.distinction, 320)
  if (!term || !distinction) return null

  const example = normalizeUsageExample(value.example)
  return example ? { term, distinction, example } : { term, distinction }
}

export function normalizeUsageNotes(value: unknown): WordUsageNotes | null {
  if (!isRecord(value)) return null

  const summary = normalizeRequiredText(value.summary, 420)
  if (!summary) return null

  const contrasts = Array.isArray(value.contrasts)
    ? value.contrasts
        .map(normalizeUsageContrast)
        .filter((contrast): contrast is WordUsageContrast => contrast !== null)
        .slice(0, 3)
    : []

  return { summary, contrasts }
}

// Helper function to parse input word and detect article/lemma
export function parseWordInput(input: string): {
  dutch_lemma: string
  article?: string
  part_of_speech?: string
} {
  // Normalize: trim, remove periods, replace multiple spaces with single space
  const normalized = input
    .trim()
    .toLowerCase()
    .replace(/\./g, '')
    .replace(/\s+/g, ' ')

  // Check for definite articles (de/het)
  if (normalized.startsWith('de ')) {
    return {
      dutch_lemma: normalized.substring(3).trim(),
      article: 'de',
      part_of_speech: 'noun',
    }
  }

  if (normalized.startsWith('het ')) {
    return {
      dutch_lemma: normalized.substring(4).trim(),
      article: 'het',
      part_of_speech: 'noun',
    }
  }

  // No article detected - just return the lemma
  return {
    dutch_lemma: normalized,
  }
}
