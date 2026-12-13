import React, { useEffect, useRef, useState } from 'react'
import { Image, Pressable, StyleSheet, View } from 'react-native'
import { FunctionsHttpError } from '@supabase/supabase-js'
import {
  illustrationControls,
  finishIllustration,
  confirmIllustration,
  sharedReceipt,
  isGeneratedWordIllustrationUrl,
  type IllustrationCard,
  type IllustrationPreview,
  type IllustrationAction,
  type WordIllustrationSubject,
} from '@woordenaar/domain'
import { TextThemed } from '@/components/Themed'
import { Colors } from '@/constants/Colors'
import { supabase } from '@/lib/supabaseClient'
import { withSessionRetry } from '@/lib/supabase'

import {
  useSharedIllustration,
  illustrationCache,
} from '@/hooks/useSharedIllustration'

const PUBLISH = 'publish-shared'
async function requestIllustration(
  body: IllustrationAction,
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
      if (context.status === 409 && body.action === PUBLISH) return payload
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
  card,
  sharedOnly = false,
  currentImageUrl,
  personalChoice,
}: WordIllustrationSubject & {
  disabled?: boolean
  card?: IllustrationCard
  sharedOnly?: boolean
  personalChoice?: boolean
  currentImageUrl?: string | null
  onUse: (imageUrl: string) => Promise<boolean>
  onUsingChange?: (using: boolean) => void
}) {
  const linked = useSharedIllustration(card)
  const [draft, setDraft] = useState<IllustrationPreview | null>(null)
  const [receipt, setReceipt] = useState<ReturnType<
    typeof sharedReceipt
  > | null>(null)
  const [pending, setPending] = useState<IllustrationAction['action'] | null>(
    null
  )
  const [error, setError] = useState<string | null>(null)
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [])
  const ui = illustrationControls(
    card,
    linked,
    sharedOnly,
    draft,
    pending,
    personalChoice ||
      isGeneratedWordIllustrationUrl(
        currentImageUrl,
        process.env.EXPO_PUBLIC_SUPABASE_URL
      )
  )
  const run = async (body: IllustrationAction) => {
    if (request.current || disabled) return
    const controller = new AbortController()
    request.current = controller
    const using = body.action === 'use' || body.action === PUBLISH
    setPending(body.action)
    setError(null)
    setReceipt(null)
    if (using) onUsingChange?.(true)
    try {
      const data = await requestIllustration(body, controller.signal)
      if (controller.signal.aborted) return
      const result = await finishIllustration(
        body,
        data,
        linked,
        process.env.EXPO_PUBLIC_SUPABASE_URL,
        onUse
      )
      if (controller.signal.aborted) return
      if (result.receipt && card)
        illustrationCache.apply(card, result.receipt.record)
      setReceipt(result.receipt)
      setDraft(result.draft)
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
      if (using) onUsingChange?.(false)
    }
  }
  const blocked = Boolean(pending) || disabled
  const generate = () =>
    void run(
      linked
        ? { action: 'generate-shared', wordId: linked.wordId }
        : { action: 'generate', dutchLemma, translation }
    )
  const cancel = () => {
    setDraft(null)
    setError(null)
  }
  const notice =
    receipt &&
    receipt.record.entryId === linked?.entryId &&
    receipt.record.version === linked.version
      ? receipt
      : null
  const preview = draft?.preview ?? notice?.url
  const label = draft
    ? 'Generated illustration preview'
    : 'Current shared illustration'
  const hint = ui.stale
    ? 'The meaning changed. Cancel this preview and try again.'
    : ui.hint

  return (
    <View style={styles.container}>
      {!!hint && <TextThemed>{hint}</TextThemed>}
      {draft?.meaning && (
        <TextThemed style={styles.generateText}>{draft.meaning}</TextThemed>
      )}
      {preview && (
        <Image
          accessibilityLabel={label}
          accessible
          resizeMode="contain"
          source={{ uri: preview }}
          style={styles.preview}
        />
      )}
      {notice && (
        <TextThemed accessibilityLiveRegion="polite">
          {notice.message}
        </TextThemed>
      )}
      <View style={styles.actions}>
        {draft && !ui.stale && (
          <Pressable
            accessibilityLabel={ui.confirm}
            accessibilityRole="button"
            accessibilityState={{ disabled: blocked, busy: ui.using }}
            disabled={blocked}
            onPress={() => void run(confirmIllustration(draft))}
            style={[styles.button, styles.primary, blocked && styles.disabled]}
          >
            <TextThemed style={styles.primaryText}>
              {ui.using ? 'Applying…' : ui.confirm}
            </TextThemed>
          </Pressable>
        )}
        {!ui.waiting && !ui.unavailable && !ui.stale && (
          <Pressable
            accessibilityLabel={ui.generate}
            accessibilityRole="button"
            accessibilityState={{
              disabled: blocked,
              busy: Boolean(pending) && !ui.using,
            }}
            disabled={blocked}
            onPress={generate}
            style={[styles.button, blocked && styles.disabled]}
          >
            <TextThemed style={styles.generateText}>
              {pending && !ui.using ? 'Generating…' : ui.generate}
            </TextThemed>
          </Pressable>
        )}
        {draft && (
          <Pressable
            accessibilityRole="button"
            disabled={blocked}
            onPress={cancel}
            style={styles.button}
          >
            <TextThemed>Cancel preview</TextThemed>
          </Pressable>
        )}
        {ui.waiting && card && (
          <Pressable
            accessibilityRole="button"
            onPress={() => void illustrationCache.refresh(card)}
            style={styles.button}
          >
            <TextThemed>Retry</TextThemed>
          </Pressable>
        )}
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
    maxWidth: '100%',
    paddingVertical: 8,
    paddingHorizontal: 12,
    justifyContent: 'center',
    borderRadius: 8,
  },
  primary: { backgroundColor: Colors.primary.DEFAULT },
  primaryText: { color: Colors.background.primary, fontWeight: '600' },
  generateText: { fontWeight: '600' },
  disabled: { opacity: 0.6 },
})
