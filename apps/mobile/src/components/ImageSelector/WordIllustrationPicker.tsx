import React, { useEffect, useRef, useState } from 'react'
import { Image, Pressable, StyleSheet, View } from 'react-native'
import { FunctionsHttpError } from '@supabase/supabase-js'
import {
  readWordIllustrationDraft,
  readWordIllustrationUrl,
  type WordIllustrationDraft,
  type WordIllustrationRequest,
  type WordIllustrationSubject,
} from '@woordenaar/domain'
import { TextThemed } from '@/components/Themed'
import { Colors } from '@/constants/Colors'
import { supabase } from '@/lib/supabaseClient'
import { withSessionRetry } from '@/lib/supabase'

async function requestIllustration(
  body: WordIllustrationRequest,
  signal: AbortSignal
) {
  const result = await withSessionRetry(async () => {
    const response = await supabase.functions.invoke<unknown>(
      'word-illustration',
      {
        body,
        signal,
      }
    )
    if (!response.error) return response.data
    if (response.error instanceof FunctionsHttpError) {
      const context: Response = response.error.context
      if (context.status === 401) throw new Error('Invalid JWT')
      const payload = await context.json().catch(() => null)
      if (typeof payload?.error === 'string') throw new Error(payload.error)
    }
    throw new Error('Could not load the illustration. Try again.')
  }, 'word-illustration')
  if (!result)
    throw new Error('Could not load the illustration. Sign in again and retry.')
  return result
}

export function WordIllustrationPicker({
  dutchLemma,
  translation,
  disabled,
  onUse,
  onUsingChange,
}: WordIllustrationSubject & {
  disabled?: boolean
  onUse: (imageUrl: string) => Promise<boolean>
  onUsingChange: (using: boolean) => void
}) {
  const [draft, setDraft] = useState<WordIllustrationDraft | null>(null)
  const [pending, setPending] = useState<
    WordIllustrationRequest['action'] | null
  >(null)
  const [error, setError] = useState<string | null>(null)
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [])

  const run = async (body: WordIllustrationRequest) => {
    if (request.current || disabled) return
    const controller = new AbortController()
    request.current = controller
    const using = body.action === 'use'
    setPending(body.action)
    setError(null)
    if (using) onUsingChange(true)
    try {
      const data = await requestIllustration(body, controller.signal)
      if (controller.signal.aborted) return
      if (using) {
        const url = readWordIllustrationUrl(
          data,
          process.env.EXPO_PUBLIC_SUPABASE_URL
        )
        if (!(await onUse(url)))
          throw new Error('Could not save the illustration. Try again.')
      } else {
        setDraft(readWordIllustrationDraft(data))
      }
    } catch (error) {
      if (!controller.signal.aborted)
        setError(
          error instanceof Error
            ? error.message
            : 'Could not use the illustration. Try again.'
        )
    } finally {
      request.current = null
      if (!controller.signal.aborted) setPending(null)
      if (using) onUsingChange(false)
    }
  }

  const blocked = Boolean(pending) || disabled
  const generateLabel = draft ? 'Generate again' : 'Generate illustration'
  return (
    <View style={styles.container}>
      {draft && (
        <Image
          accessibilityLabel="Generated illustration preview"
          accessible
          resizeMode="contain"
          source={{ uri: draft.preview }}
          style={styles.preview}
        />
      )}
      <View style={styles.actions}>
        {draft && (
          <Pressable
            accessibilityLabel="Use illustration"
            accessibilityRole="button"
            accessibilityState={{ disabled: blocked, busy: pending === 'use' }}
            disabled={blocked}
            onPress={() => void run({ action: 'use', ...draft })}
            style={[styles.button, styles.primary, blocked && styles.disabled]}
          >
            <TextThemed style={styles.primaryText}>
              {pending === 'use' ? 'Applying…' : 'Use illustration'}
            </TextThemed>
          </Pressable>
        )}
        <Pressable
          accessibilityLabel={generateLabel}
          accessibilityRole="button"
          accessibilityState={{
            disabled: blocked,
            busy: pending === 'generate',
          }}
          disabled={blocked}
          onPress={() =>
            void run({ action: 'generate', dutchLemma, translation })
          }
          style={[styles.button, blocked && styles.disabled]}
        >
          <TextThemed style={styles.generateText}>
            {pending === 'generate' ? 'Generating…' : generateLabel}
          </TextThemed>
        </Pressable>
      </View>
      {error && <TextThemed accessibilityRole="alert">{error}</TextThemed>}
    </View>
  )
}

const styles = StyleSheet.create({
  container: { gap: 12, marginBottom: 16, paddingHorizontal: 16 },
  preview: {
    alignSelf: 'center',
    width: 200,
    height: 200,
    maxWidth: '100%',
    borderRadius: 8,
  },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  button: {
    minHeight: 44,
    paddingHorizontal: 12,
    justifyContent: 'center',
    borderRadius: 8,
  },
  primary: { backgroundColor: Colors.primary.DEFAULT },
  primaryText: { color: Colors.background.primary, fontWeight: '600' },
  generateText: { fontWeight: '600' },
  disabled: { opacity: 0.6 },
})
