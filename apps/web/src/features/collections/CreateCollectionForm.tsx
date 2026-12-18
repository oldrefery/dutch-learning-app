'use client'

import { useActionState, useEffect, useRef, useState } from 'react'
import { Plus } from 'lucide-react'
import Link from 'next/link'
import styles from '@/app/app/collections/CollectionsPage.module.css'
import { Button } from '@/components/ui/Button'
import { Field } from '@/components/ui/Field'
import { createCollection } from './actions'
import { INITIAL_COLLECTION_FORM_STATE } from './form-state'

export function CreateCollectionForm() {
  const panel = useRef<HTMLDetailsElement>(null)
  const notice = useRef<HTMLDivElement>(null)
  const submitting = useRef(false)
  const [name, setName] = useState('')
  const [state, action, pending] = useActionState(
    async (previous: typeof INITIAL_COLLECTION_FORM_STATE, form: FormData) => {
      const result = await createCollection(previous, form)
      if (result.status === 'success') setName('')
      return result
    },
    INITIAL_COLLECTION_FORM_STATE
  )

  useEffect(() => {
    submitting.current = false
    if (state.status !== 'success' || !state.collectionId) return
    if (panel.current) panel.current.open = false
    const link = document.getElementById('collection-' + state.collectionId)
    link?.focus({ preventScroll: true })
    link?.scrollIntoView?.({ block: 'center' })
    const message = notice.current
    if (!message) return
    message.hidden = false
    const timer = window.setTimeout(() => {
      if (!message.matches(':focus-within')) message.hidden = true
    }, 6500)
    return () => window.clearTimeout(timer)
  }, [state])

  return (
    <>
      <details
        ref={panel}
        className={styles.creator}
        onToggle={event => {
          if (event.currentTarget.open && notice.current)
            notice.current.hidden = true
        }}
      >
        <summary className="dw-button dw-button--secondary">
          <Plus aria-hidden="true" size={16} />
          New collection
        </summary>
        <div className={styles.creatorPanel}>
          <form
            action={action}
            onSubmit={event => {
              if (pending || submitting.current) event.preventDefault()
              else submitting.current = true
            }}
          >
            <h2 className="text-lg font-semibold">Create a collection</h2>
            <p className="dw-support mt-1">
              Start with an empty collection, then add Dutch words to it.
            </p>
            <div className="mt-4 grid gap-3">
              <div className="flex-1">
                <label className="sr-only" htmlFor="collection-name">
                  Collection name
                </label>
                <Field
                  aria-describedby="collection-name-error"
                  aria-invalid={Boolean(state.fieldErrors?.name)}
                  id="collection-name"
                  maxLength={50}
                  name="name"
                  readOnly={pending}
                  value={name}
                  onChange={event => setName(event.target.value)}
                  placeholder="Collection name"
                  required
                  type="text"
                />
                {state.fieldErrors?.name && (
                  <p
                    className="mt-2 text-sm text-red-600 dark:text-red-400"
                    id="collection-name-error"
                  >
                    {state.fieldErrors.name}
                  </p>
                )}
              </div>
              <Button disabled={pending} type="submit">
                {pending ? 'Creating…' : 'Create'}
              </Button>
            </div>
            {state.status === 'error' && state.message && (
              <p
                className="mt-3 text-sm text-red-600 dark:text-red-400"
                role="alert"
              >
                {state.message}
              </p>
            )}
          </form>
        </div>
      </details>
      {state.status === 'success' && state.collectionId && (
        <div ref={notice} className={styles.creationNotice} role="status">
          <span>{state.message}</span>
          <Link
            className="dw-button dw-button--secondary"
            href={`/app/collections/${state.collectionId}`}
          >
            Open
          </Link>
        </div>
      )}
    </>
  )
}
