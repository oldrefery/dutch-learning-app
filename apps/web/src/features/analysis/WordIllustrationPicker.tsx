'use client'

import Image from 'next/image'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/Button'
import {
  readWordIllustrationDraft,
  readWordIllustrationUrl,
  type WordIllustrationDraft,
  type WordIllustrationRequest,
  type WordIllustrationSubject,
} from '@woordenaar/domain'
import { createClient } from '@/lib/supabase/client'
import { getEdgeFunctionErrorMessage } from './edge-errors'

async function requestIllustration(
  body: WordIllustrationRequest,
  signal: AbortSignal
) {
  const { data, error } = await createClient().functions.invoke<unknown>(
    'word-illustration',
    { body, signal }
  )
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
}: WordIllustrationSubject & {
  disabled?: boolean
  onUse: (imageUrl: string) => void | Promise<void>
  onUsingChange?: (using: boolean) => void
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
    if (using) onUsingChange?.(true)
    try {
      const data = await requestIllustration(body, controller.signal)
      if (controller.signal.aborted) return
      if (using) {
        await onUse(
          readWordIllustrationUrl(data, process.env.NEXT_PUBLIC_SUPABASE_URL)
        )
        if (!controller.signal.aborted) setDraft(null)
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
      if (using) onUsingChange?.(false)
    }
  }

  return (
    <div className="mt-4 flex flex-col items-start gap-3">
      {draft && (
        <Image
          alt="Generated illustration preview"
          className="aspect-square h-auto max-w-full rounded-lg object-contain"
          height={200}
          src={draft.preview}
          unoptimized
          width={200}
        />
      )}
      <div className="flex flex-wrap gap-2">
        {draft && (
          <Button
            disabled={Boolean(pending) || disabled}
            onClick={() => void run({ action: 'use', ...draft })}
            type="button"
          >
            {pending === 'use' ? 'Applying…' : 'Use illustration'}
          </Button>
        )}
        <Button
          disabled={Boolean(pending) || disabled}
          onClick={() =>
            void run({ action: 'generate', dutchLemma, translation })
          }
          type="button"
          variant="secondary"
        >
          {pending === 'generate'
            ? 'Generating…'
            : draft
              ? 'Generate again'
              : 'Generate illustration'}
        </Button>
      </div>
      {error && (
        <p className="text-sm text-red-600 dark:text-red-400" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
