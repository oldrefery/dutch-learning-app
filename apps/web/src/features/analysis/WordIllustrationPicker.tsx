'use client'

import Image from 'next/image'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/Button'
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
import { createClient } from '@/lib/supabase/client'
import { getEdgeFunctionErrorMessage } from './edge-errors'

import {
  useSharedIllustration,
  illustrationCache,
} from '../words/useSharedIllustration'

async function requestIllustration(
  body: IllustrationAction,
  signal: AbortSignal
) {
  const { data, error } = await createClient().functions.invoke<unknown>(
    'word-illustration',
    { body, signal }
  )
  if (error?.context?.status === 409 && body.action === 'publish-shared')
    return error.context.json()
  if (error) {
    throw new Error(
      await getEdgeFunctionErrorMessage(
        error,
        'Could not load the illustration. Try again.'
      )
    )
  }
  return data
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
}: WordIllustrationSubject & {
  disabled?: boolean
  card?: IllustrationCard
  sharedOnly?: boolean
  currentImageUrl?: string | null
  onUse: (imageUrl: string) => void | Promise<void>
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
    isGeneratedWordIllustrationUrl(
      currentImageUrl,
      process.env.NEXT_PUBLIC_SUPABASE_URL
    )
  )
  const run = async (body: IllustrationAction) => {
    if (request.current || disabled) return
    const controller = new AbortController()
    request.current = controller
    const using = body.action === 'use' || body.action === 'publish-shared'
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
        process.env.NEXT_PUBLIC_SUPABASE_URL,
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
  const preview = draft?.preview ?? (ui.personal ? notice?.url : null)
  const label = draft
    ? 'Generated illustration preview'
    : 'Current shared illustration'
  const hint = ui.stale
    ? 'The meaning changed. Cancel this preview and try again.'
    : ui.hint

  return (
    <div className="mt-4 flex min-w-0 flex-col items-start gap-3 [overflow-wrap:anywhere]">
      {hint && <p className="text-sm">{hint}</p>}
      {draft?.meaning && <strong>{draft.meaning}</strong>}
      {preview && (
        <Image
          alt={label}
          className="aspect-square h-auto max-w-full rounded-lg object-contain"
          height={200}
          src={preview}
          unoptimized
          width={200}
        />
      )}
      {notice && <p role="status">{notice.message}</p>}
      <div className="flex flex-wrap gap-2">
        {draft && !ui.stale && (
          <Button
            disabled={blocked}
            type="button"
            onClick={() => void run(confirmIllustration(draft))}
          >
            {ui.using ? 'Applying…' : ui.confirm}
          </Button>
        )}
        {!ui.waiting && !ui.unavailable && !ui.stale && (
          <Button
            disabled={blocked}
            type="button"
            variant="secondary"
            onClick={generate}
          >
            {pending && !ui.using ? 'Generating…' : ui.generate}
          </Button>
        )}
        {draft && (
          <Button
            disabled={blocked}
            type="button"
            variant="secondary"
            onClick={cancel}
          >
            Cancel preview
          </Button>
        )}
        {ui.waiting && card && (
          <Button
            type="button"
            variant="secondary"
            onClick={() => void illustrationCache.refresh(card)}
          >
            Retry
          </Button>
        )}
      </div>
      {error && (
        <p className="text-sm text-red-600 dark:text-red-400" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
