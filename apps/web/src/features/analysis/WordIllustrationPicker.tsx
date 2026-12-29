'use client'

import Image from 'next/image'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/Button'
import {
  illustrationControls,
  startIllustration,
  personalTarget,
  illustrationRemaining,
  isApplyingIllustration,
  MAX_ILLUSTRATION_DESCRIPTION,
  ILLUSTRATION_LIMIT,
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

  const [description, setDescription] = useState('')
  const [remaining, setRemaining] = useState<number | null>(null)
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
    ),
    description
  )
  const run = async (body: IllustrationAction) => {
    if (request.current || disabled) return
    const controller = new AbortController()
    request.current = controller
    const using = isApplyingIllustration(body.action)
    setRemaining(previous => (using ? previous : null))
    setPending(body.action)
    setError(null)
    setReceipt(null)
    if (using) onUsingChange?.(true)
    try {
      const data = await requestIllustration(body, controller.signal)
      if (controller.signal.aborted) return
      setRemaining(previous => illustrationRemaining(data) ?? previous)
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
      if (using) setDescription('')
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
    void run(startIllustration(linked, dutchLemma, translation, description))
  const quotaText =
    remaining === null
      ? `${ILLUSTRATION_LIMIT} generation attempts per 24 hours, including retries.`
      : `${remaining} of ${ILLUSTRATION_LIMIT} generation attempts left in this 24-hour period.`
  const edit = (value: string) => {
    if (request.current) return
    setDescription(value)
    setDraft(null)
    setReceipt(null)
    setError(null)
  }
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
      {!ui.waiting && !ui.unavailable && (
        <label className="flex w-full flex-col gap-1 text-sm font-medium">
          Your association (optional)
          <textarea
            className="w-full rounded-lg border border-neutral-400 bg-transparent p-3 text-base dark:border-neutral-600"
            autoComplete="off"
            disabled={blocked}
            maxLength={MAX_ILLUSTRATION_DESCRIPTION}
            placeholder="What would you like to see in the picture?"
            rows={2}
            value={description}
            onChange={e => edit(e.target.value)}
          />
        </label>
      )}
      {hint && <p className="text-sm">{hint}</p>}
      {!ui.waiting && !ui.unavailable && (
        <p
          className="text-sm text-neutral-600 dark:text-neutral-400"
          aria-live="polite"
        >
          {quotaText}
        </p>
      )}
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
        {linked?.personalObjectName && !draft && (
          <Button
            type="button"
            variant="secondary"
            disabled={blocked}
            onClick={() =>
              void run({
                action: 'reset-personal',
                target: personalTarget(linked),
              })
            }
          >
            Restore previous image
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
