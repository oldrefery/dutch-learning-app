import {
  exactPhraseInput,
  isCyrillicSoundInput,
  isIncompleteWord,
  matchesWordVariant,
  parseWordVariantInput,
  readWordVariant,
  type WordVariant,
} from '../../../packages/domain/src/word-variant.ts'
import {
  discoverWordVariants,
  InvalidWordVariants,
  exactPhraseInstruction,
  inferredReflexiveLemma,
  isPluralOfAnalyzedNoun,
  isPhraseSpellingCorrection,
  isSingleWordSpellingCorrection,
  wordVariantInstruction,
} from './wordVariants.ts'
import {
  cachedHeadword,
  cachedMeaningChoices,
  findAutomaticAnalysis,
  phraseDisplay,
} from './analysisCache.ts'
import { analysisDispatch } from './analysisDispatch.ts'
import { hasReviewedRegularForms } from './verbRegularity.ts'
import { reviewedExamples, reviewedGlosses } from './reviewedGlosses.ts'
import { analysisPreposition } from './analysisPreposition.ts'
import { assertRussianScript } from '../_shared/russianText.ts'
// Edge Function for secure Gemini AI integration
import { CORS_HEADERS } from './constants.ts'
import { getMultipleImagesForWord } from './imageUtils.ts'
import {
  assertEnglishTranslation,
  callGeminiAPI,
  parseGeminiResponse,
  validateWordInput,
  cleanExamples,
  formatTranslations,
  parseWordInput,
  normalizeUsageNotes,
} from './geminiUtils.ts'
import {
  formatWordAnalysisPrompt,
  INTERACTIVE_PREPOSITIONS,
} from '../_shared/geminiPrompts.ts'
import {
  ANALYSIS_CEFR_PROMPT,
  createGeminiCefrEstimate,
  readAnalysisCefrEstimate,
} from './cefr.ts'
import { authorizeFullAccessRequest } from '../_shared/authorizeFullAccess.ts'
import { EDGE_QUOTA_CONFIG } from '../_shared/constants.ts'
import { consumeRequestQuotaWithServiceRole } from '../_shared/requestQuota.ts'
import {
  CURRENT_ANALYSIS_CACHE_VERSION,
  PHRASE_ANALYSIS_CACHE_VERSION,
  getCachedAnalysis,
  getCachedVariants,
  getCachedWordChoices,
  saveWordChoices,
  rememberAnalysisTarget,
  getCacheDictionaryReference,
  saveToCache,
  normalizeWord,
} from './cacheUtils.ts'

const requestClarification = () =>
  Response.json(
    {
      success: false,
      code: 'WORD_NEEDS_CLARIFICATION',
      error:
        'Could you write more of the word as it sounded, or enter the full Dutch phrase you heard?',
    },
    { status: 400, headers: CORS_HEADERS }
  )

Deno.serve(async (req: Request) => {
  // Handle CORS preflight requests
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS })
  }

  const authorization = await authorizeFullAccessRequest(req)
  if (!authorization.ok) {
    return new Response(
      JSON.stringify({
        success: false,
        error: authorization.message,
        code: authorization.code,
      }),
      {
        status: authorization.status,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
      }
    )
  }

  const dispatch = analysisDispatch(authorization.userId)
  const meta: { source?: 'gemini' | 'cache'; model?: string } = {}

  try {
    const parsedBody: unknown = await req.json()
    if (typeof parsedBody !== 'object' || parsedBody === null) {
      return new Response(
        JSON.stringify({
          success: false,
          error: 'Request body must be a JSON object.',
        }),
        {
          status: 400,
          headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
        }
      )
    }

    const requestBody = parsedBody as {
      word?: unknown
      forceRefresh?: unknown
      resolveVariants?: unknown
      selectedVariant?: unknown
    }
    const { word: input } = requestBody
    const forceRefresh = requestBody.forceRefresh === true
    const cefrEnabled = Deno.env.get('CEFR_ANALYSIS_ENABLED') === 'true'

    // This function only analyzes strings - objects should use save-word endpoint
    if (typeof input !== 'string') {
      return new Response(
        JSON.stringify({
          success: false,
          error:
            'gemini-handler only analyzes strings. Use save-word endpoint for saving objects.',
        }),
        {
          status: 400,
          headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
        }
      )
    }

    const interactive = requestBody.resolveVariants === true
    const parsedVariant = parseWordVariantInput(input)
    const phonetic = isCyrillicSoundInput(parsedVariant.word)
    const resolveVariants = interactive || phonetic
    const variantInput = resolveVariants ? parsedVariant : null
    const word = variantInput?.word ?? input
    const selected = readWordVariant(requestBody.selectedVariant)
    let requested: Partial<WordVariant> = variantInput ?? {}
    const inputError =
      variantInput?.error ??
      (requestBody.selectedVariant != null &&
      (!interactive ||
        !selected ||
        !validateWordInput(selected.lemma) ||
        !matchesWordVariant(selected, requested))
        ? 'The selected variant does not match the word hint.'
        : null)
    if (!inputError && input.length <= 120 && isIncompleteWord(word))
      return requestClarification()
    if (
      inputError ||
      (resolveVariants && input.length > 120) ||
      (!phonetic && !validateWordInput(word))
    ) {
      return new Response(
        JSON.stringify({
          success: false,
          error:
            inputError ??
            'Invalid word input. Please provide a valid Dutch word.',
        }),
        {
          status: 400,
          headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
        }
      )
    }

    requested = selected ?? {
      partOfSpeech: variantInput?.partOfSpeech,
      article: variantInput?.article,
    }
    const phrase =
      !phonetic &&
      resolveVariants &&
      (!selected || selected.lemma === normalizeWord(word))
        ? exactPhraseInput(input)
        : null
    if (phrase) {
      requested = { ...requested, lemma: normalizeWord(phrase) }
    }
    const parsedInput = variantInput
      ? {
          dutch_lemma: word,
          article: variantInput.article,
          part_of_speech: variantInput.partOfSpeech,
        }
      : parseWordInput(word)
    const originalWord =
      parsedInput.article && resolveVariants
        ? `${parsedInput.article} ${word}`
        : word
    const normalizedLemma = normalizeWord(parsedInput.dutch_lemma)
    const deNounForm =
      resolveVariants &&
      requested.article === 'de' &&
      requested.partOfSpeech === 'noun' &&
      (!selected || selected.lemma === normalizedLemma)
        ? normalizedLemma
        : undefined
    const findChoices =
      phonetic ||
      (resolveVariants &&
        !selected &&
        !requested.article &&
        (!requested.partOfSpeech || requested.partOfSpeech === 'noun') &&
        !normalizedLemma.includes(' '))
    const findVariantCache = async (target: Partial<WordVariant>) => {
      const match = (
        entries: Awaited<ReturnType<typeof getCachedVariants>>,
        constraints = target
      ) =>
        entries.find(entry => {
          if (deNounForm && isPluralOfAnalyzedNoun(deNounForm, entry))
            return false
          const reflexive =
            !selected && inferredReflexiveLemma(constraints, entry)
          return matchesWordVariant(
            {
              lemma: entry.dutch_lemma,
              partOfSpeech: entry.part_of_speech,
              article:
                entry.article === 'de' || entry.article === 'het'
                  ? entry.article
                  : undefined,
            },
            reflexive ? { ...constraints, lemma: reflexive } : constraints
          )
        })
      const exact = match(
        await getCachedVariants(
          target.lemma ?? normalizedLemma,
          true,
          false,
          phrase || (phonetic && target.lemma && exactPhraseInput(target.lemma))
            ? PHRASE_ANALYSIS_CACHE_VERSION
            : CURRENT_ANALYSIS_CACHE_VERSION
        )
      )
      if (exact) return exact
      if (!phrase) {
        const aliases = await getCachedVariants(normalizedLemma, true, true)
        return (
          match(aliases) ??
          (!selected && target.lemma === normalizedLemma
            ? match(
                aliases.filter(entry =>
                  isSingleWordSpellingCorrection(word, entry)
                ),
                { ...target, lemma: undefined }
              )
            : undefined)
        )
      }
      if (selected) return undefined
      const aliases = await getCachedVariants(normalizedLemma, true, true, [
        PHRASE_ANALYSIS_CACHE_VERSION,
        CURRENT_ANALYSIS_CACHE_VERSION,
      ])
      return aliases.find(entry => isPhraseSpellingCorrection(phrase, entry))
    }

    console.log('📋 Cache lookup:', {
      originalWord: word,
      normalizedLemma,
      article: parsedInput.article,
      partOfSpeech: parsedInput.part_of_speech,
    })

    // Smart cache lookup strategy
    let cachedAnalysis = null
    let cacheStrategy = 'miss'

    if (!forceRefresh && !findChoices) {
      if (resolveVariants) {
        cachedAnalysis = await findVariantCache(requested)
        cacheStrategy = cachedAnalysis
          ? 'selected_variant_hit'
          : 'selected_variant_miss'
      } else if (parsedInput.article && parsedInput.part_of_speech) {
        // User provided article (e.g., "het haar") - exact semantic search
        cachedAnalysis = await getCachedAnalysis(
          normalizedLemma,
          parsedInput.part_of_speech,
          parsedInput.article
        )
        cacheStrategy = cachedAnalysis ? 'exact_hit' : 'exact_miss'
        console.log('🔍 Exact cache lookup:', cacheStrategy)
      } else {
        // User provided only lemma (e.g., "haar") - check for variants
        const variants = await getCachedVariants(normalizedLemma)
        console.log('🔍 Variants found:', variants.length)

        if (variants.length > 0) {
          // For now, return the most used variant
          // TODO: In future, we could return all variants and let user choose
          cachedAnalysis = variants[0]
          cacheStrategy = 'variant_hit'
        } else {
          cacheStrategy = 'variant_miss'
        }
      }
    }

    const useAnalysisQuota = async () => {
      const quota = await consumeRequestQuotaWithServiceRole(
        authorization.userId,
        'gemini-analysis',
        EDGE_QUOTA_CONFIG.GEMINI_ANALYSIS_LIMIT,
        EDGE_QUOTA_CONFIG.WINDOW_SECONDS
      )
      if (quota.ok) return null
      const headers: Record<string, string> = {
        ...CORS_HEADERS,
        'Content-Type': 'application/json',
      }
      if (quota.retryAfterSeconds)
        headers['Retry-After'] = String(quota.retryAfterSeconds)
      return new Response(
        JSON.stringify({
          success: false,
          error: quota.message,
          code: quota.code,
        }),
        { status: quota.status, headers }
      )
    }

    let rememberAutomatic = false
    if (findChoices) {
      const discovery = await getCachedWordChoices(normalizedLemma)
      let candidates = discovery?.choices ?? null
      if (candidates === null) {
        const denied = await dispatch.start(
          'discovery',
          normalizedLemma,
          useAnalysisQuota
        )
        if (denied) return denied
        try {
          candidates = await discoverWordVariants(
            word,
            phonetic,
            dispatch.received
          )
        } catch (error) {
          if (
            !(error instanceof InvalidWordVariants) ||
            phonetic ||
            forceRefresh
          )
            throw error
          const choices = await cachedMeaningChoices(normalizedLemma, requested)
          if (!choices.length) throw error
          // Even a single exact hit needs confirmation. Never persist a
          // partial list as a successful discovery.
          return Response.json(
            {
              success: true,
              choices,
              meta: { source: 'cache', cache_strategy: 'meaning_confirmation' },
            },
            { headers: CORS_HEADERS }
          )
        }
        await saveWordChoices(normalizedLemma, candidates)
      }
      const choices = candidates.filter(choice =>
        matchesWordVariant(choice, requested)
      )
      if (phonetic && (!choices.length || (!interactive && choices.length > 1)))
        return requestClarification()
      if (choices.length > 1) {
        return new Response(JSON.stringify({ success: true, choices }), {
          headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
        })
      }
      if (!candidates.length && !phonetic) {
        rememberAutomatic = !requested.partOfSpeech && !requested.article
        if (!forceRefresh) {
          cachedAnalysis = await findAutomaticAnalysis(
            normalizedLemma,
            discovery?.resolved ?? null,
            requested
          )
          cacheStrategy = cachedAnalysis ? 'automatic_hit' : 'automatic_miss'
        }
      } else if (choices.length === 1) {
        requested = choices[0]
        if (!forceRefresh) {
          cachedAnalysis = await findVariantCache(requested)
          cacheStrategy = cachedAnalysis
            ? 'selected_variant_hit'
            : 'selected_variant_miss'
        }
      }
    }

    if (cachedAnalysis) {
      meta.source = 'cache'
      // Verify CEFR against the same grammatical flag we return.
      if (
        cachedAnalysis.is_irregular &&
        hasReviewedRegularForms(cachedAnalysis)
      ) {
        cachedAnalysis = { ...cachedAnalysis, is_irregular: false }
      }
      cachedAnalysis = {
        ...cachedAnalysis,
        translations: reviewedGlosses(
          cachedAnalysis.dutch_lemma,
          cachedAnalysis.part_of_speech,
          cachedAnalysis.translations,
          cachedAnalysis.examples
        ),
        examples: reviewedExamples(
          cachedAnalysis.dutch_lemma,
          cachedAnalysis.examples
        ),
      }
      // Build result from the cache
      const result = {
        dutch_original: originalWord,
        dutch_lemma: cachedHeadword(phrase, cachedAnalysis),
        part_of_speech: cachedAnalysis.part_of_speech,
        translations: cachedAnalysis.translations,
        examples: cachedAnalysis.examples || [],
        image_url: cachedAnalysis.image_url || '',
        is_expression: cachedAnalysis.is_expression,
        is_irregular: cachedAnalysis.is_irregular,
        is_reflexive: cachedAnalysis.is_reflexive,
        is_separable: cachedAnalysis.is_separable,
        prefix_part: cachedAnalysis.prefix_part,
        root_verb: cachedAnalysis.root_verb,
        article: cachedAnalysis.article,
        register: cachedAnalysis.register,
        expression_type: cachedAnalysis.expression_type,
        tts_url: cachedAnalysis.tts_url,
        synonyms: cachedAnalysis.synonyms || [],
        antonyms: cachedAnalysis.antonyms || [],
        plural: cachedAnalysis.plural,
        conjugation: cachedAnalysis.conjugation,
        preposition: analysisPreposition(
          cachedAnalysis.dutch_lemma,
          cachedAnalysis.part_of_speech,
          cachedAnalysis.preposition
        ),
        analysis_notes: cachedAnalysis.analysis_notes || '',
        usage_notes: cachedAnalysis.usage_notes || null,
        ...(cefrEnabled
          ? {
              cefr: await readAnalysisCefrEstimate(
                cachedAnalysis.cefr_estimate,
                cachedAnalysis
              ),
            }
          : {}),
      }

      return new Response(
        JSON.stringify({
          success: true,
          data: result,
          meta: {
            source: 'cache',
            cache_strategy: cacheStrategy,
            cached_at: cachedAnalysis.created_at,
            usage_count: cachedAnalysis.usage_count,
            cache_hit: true,
            canonical_reference: getCacheDictionaryReference(cachedAnalysis),
          },
        }),
        {
          status: 200,
          headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
        }
      )
    }

    // A force refresh cannot race the same cold analysis. Distinct senses
    // of an ambiguous word, however, must remain independently selectable.
    const denied = await dispatch.start(
      'analysis',
      [
        normalizedLemma,
        requested.lemma ?? normalizedLemma,
        requested.partOfSpeech ?? parsedInput.part_of_speech ?? null,
        requested.article ?? parsedInput.article ?? null,
      ],
      useAnalysisQuota
    )
    if (denied) return denied

    const prompt =
      formatWordAnalysisPrompt(
        phonetic && requested.lemma ? requested.lemma : word
      ) +
      (phrase && !selected
        ? exactPhraseInstruction
        : wordVariantInstruction(
            {
              lemma: requested.lemma,
              article: requested.article,
              partOfSpeech: requested.partOfSpeech,
            },
            deNounForm
          )) +
      (phrase && selected
        ? '\nAnalyze the whole supplied phrase exactly as entered. Keep every word in dutch_lemma. Translate the complete utterance into natural English and Russian, preserving its person, tense, negation and mood. Do not replace it with an infinitive construction.\n'
        : '') +
      INTERACTIVE_PREPOSITIONS +
      (cefrEnabled ? ANALYSIS_CEFR_PROMPT : '')
    meta.source = 'gemini'
    const geminiResponse = await callGeminiAPI(prompt, cefrEnabled)
    dispatch.received(geminiResponse)
    if (typeof geminiResponse?.modelVersion === 'string')
      meta.model = geminiResponse.modelVersion
    const analysis = parseGeminiResponse(geminiResponse)
    // Discovery may use a bare infinitive for a reflexive verb. Accept the
    // canonical "zich" headword only for the same automatically inferred verb.
    const reflexive =
      !selected && !phrase && inferredReflexiveLemma(requested, analysis)
    if (reflexive) {
      analysis.dutch_lemma = reflexive
      requested = { ...requested, lemma: reflexive }
    }
    if (analysis.is_irregular && hasReviewedRegularForms(analysis)) {
      analysis.is_irregular = false
    }
    analysis.preposition = analysisPreposition(
      analysis.dutch_lemma || word,
      analysis.part_of_speech,
      analysis.preposition
    )
    if (deNounForm && isPluralOfAnalyzedNoun(deNounForm, analysis)) {
      analysis.dutch_lemma = deNounForm
      analysis.article = 'de'
      analysis.plural = null
    }
    const correctedPhrase = Boolean(
      phrase && !selected && isPhraseSpellingCorrection(phrase, analysis)
    )
    const correctedSingle =
      !selected &&
      !phrase &&
      requested.lemma === normalizedLemma &&
      isSingleWordSpellingCorrection(word, analysis)
    if (
      resolveVariants &&
      (typeof analysis.dutch_lemma !== 'string' ||
        !analysis.dutch_lemma.trim() ||
        !matchesWordVariant(
          {
            lemma: analysis.dutch_lemma,
            partOfSpeech: analysis.part_of_speech,
            article: analysis.article,
          },
          correctedPhrase || correctedSingle
            ? { ...requested, lemma: undefined }
            : requested
        ))
    ) {
      throw new Error(
        'Could not analyze the requested word variant. Please try again.'
      )
    }
    assertEnglishTranslation(analysis?.translations)
    assertRussianScript(analysis)

    // Clean and format data
    const cleanedExamples = reviewedExamples(
      analysis.dutch_lemma,
      cleanExamples(analysis.examples)
    )
    const formattedTranslations = reviewedGlosses(
      analysis.dutch_lemma,
      analysis.part_of_speech,
      formatTranslations(analysis.translations),
      cleanedExamples
    )
    if (!formattedTranslations.ru.some(Boolean)) {
      throw new Error(
        'The analysis did not include a Russian translation. Please try again.'
      )
    }
    const usageNotes = normalizeUsageNotes(analysis.usage_notes)

    // Get multiple image options
    const imageOptions = await getMultipleImagesForWord(
      formattedTranslations.en?.[0] || analysis.translations?.en?.[0] || word,
      analysis.part_of_speech,
      cleanedExamples
    )

    // Data already cleaned above

    // Create TTS URL
    const ttsUrl = `https://translate.google.com/translate_tts?ie=UTF-8&tl=nl&client=tw-ob&q=${encodeURIComponent(analysis.dutch_lemma)}`

    // Build final result
    const result = {
      dutch_original: originalWord,
      dutch_lemma: phraseDisplay(phrase, analysis.dutch_lemma || word),
      part_of_speech:
        analysis.part_of_speech || (analysis.is_separable ? 'verb' : null),
      translations: formattedTranslations,
      examples: cleanedExamples,
      image_url: imageOptions[0]?.url || '',
      is_expression: analysis.is_expression || false,
      is_irregular: analysis.is_irregular || false,
      is_reflexive: analysis.is_reflexive || false,
      is_separable: analysis.is_separable || false,
      prefix_part: analysis.prefix_part || null,
      root_verb: analysis.root_verb || null,
      article: analysis.article,
      register: analysis.register || null,
      expression_type: analysis.expression_type,
      tts_url: ttsUrl,
      // New fields from enhanced Gemini prompt
      synonyms: analysis.synonyms || [],
      antonyms: analysis.antonyms || [],
      plural: analysis.plural || null,
      conjugation: analysis.conjugation || null,
      preposition: analysis.preposition || null,
      analysis_notes: analysis.analysis_notes || '',
      usage_notes: usageNotes,
    }
    const cefr = cefrEnabled
      ? await createGeminiCefrEstimate(analysis.cefr, result)
      : null

    // Save the analysis under its canonical lemma for variant-aware requests.
    const cacheData = {
      ...(cefrEnabled ? { cefr_estimate: cefr } : {}),
      dutch_original: resolveVariants ? normalizedLemma : word,
      display_lemma:
        resolveVariants && exactPhraseInput(result.dutch_lemma)
          ? result.dutch_lemma
          : null,
      dutch_lemma: resolveVariants
        ? normalizeWord(result.dutch_lemma)
        : normalizedLemma,
      ...(resolveVariants
        ? {
            cache_version: (
              correctedPhrase || phonetic
                ? exactPhraseInput(result.dutch_lemma)
                : phrase
            )
              ? PHRASE_ANALYSIS_CACHE_VERSION
              : CURRENT_ANALYSIS_CACHE_VERSION,
          }
        : {}),
      part_of_speech:
        analysis.part_of_speech || (analysis.is_separable ? 'verb' : null),
      is_irregular: analysis.is_irregular || false,
      article: analysis.article,
      register: analysis.register || null,
      is_reflexive: analysis.is_reflexive || false,
      is_expression: analysis.is_expression || false,
      expression_type: analysis.expression_type,
      is_separable: analysis.is_separable || false,
      prefix_part: analysis.prefix_part,
      root_verb: analysis.root_verb,
      translations: formattedTranslations,
      examples: cleanedExamples,
      tts_url: ttsUrl,
      image_url: imageOptions[0]?.url || '',
      synonyms: analysis.synonyms || [],
      antonyms: analysis.antonyms || [],
      plural: analysis.plural,
      conjugation: analysis.conjugation,
      preposition: analysis.preposition,
      analysis_notes: analysis.analysis_notes || '',
      usage_notes: usageNotes,
    }

    console.log('💾 Saving to cache:', {
      dutch_lemma: cacheData.dutch_lemma,
      part_of_speech: cacheData.part_of_speech,
      article: cacheData.article,
    })

    try {
      await saveToCache(cacheData)
      if (rememberAutomatic)
        await rememberAnalysisTarget(normalizedLemma, cacheData)
    } catch (err) {
      console.error('❌ Cache save failed:', err)
    }

    console.log(`✅ Analysis completed for: "${word}"`)

    return new Response(
      JSON.stringify({
        success: true,
        data: { ...result, ...(cefrEnabled ? { cefr } : {}) },
        meta: {
          ...meta,
          cache_hit: false,
          force_refresh: forceRefresh || false,
          processed_at: new Date().toISOString(),
        },
      }),
      {
        status: 200,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
      }
    )
  } catch (error) {
    if (error instanceof InvalidWordVariants) {
      // A broken discovery response must never be treated as an empty list
      // (which would silently select a sense), cached, or retried at extra cost.
      return Response.json(
        {
          success: false,
          code: 'invalid_word_variants',
          error:
            'Could not load word meanings. Please try again in a few seconds.',
          meta: { source: 'gemini' },
        },
        { status: 502, headers: { ...CORS_HEADERS, 'Retry-After': '10' } }
      )
    }
    console.error(
      '❌ Gemini handler error:',
      error instanceof Error ? error.message : 'Unknown error',
      'Stack:',
      error instanceof Error ? error.stack : 'No stack trace'
    )

    return new Response(
      JSON.stringify({
        success: false,
        meta,
        error:
          error instanceof Error ? error.message : 'Unknown error occurred',
      }),
      {
        status: 500,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
      }
    )
  } finally {
    await dispatch.finish()
  }
})
