'use client'

import { useActionState, useState } from 'react'
import {
  collectionWordCount,
  type CollectionSnapshot,
  type CollectionOption,
  type CollectionChoice,
} from '@woordenaar/domain'
import { deleteCollection } from './actions'
import { INITIAL_COLLECTION_FORM_STATE } from './form-state'

const field =
  'mt-1 block w-full min-w-0 rounded-xl border border-neutral-300 bg-white px-3 py-3 dark:border-neutral-700 dark:bg-neutral-900'
const button =
  'rounded-xl border px-4 py-3 text-sm font-medium disabled:opacity-50'

export function DeleteCollectionForm({
  snapshot,
  targets,
}: {
  snapshot: CollectionSnapshot
  targets: CollectionOption[]
}) {
  const count = snapshot.wordIds.length
  const words = collectionWordCount(count)
  const [mode, choose] = useState<CollectionChoice['mode'] | null>(
    count ? null : 'delete'
  )
  const [targetId, select] = useState('')
  const [name, rename] = useState('')
  const [share, acknowledge] = useState(false)
  const target = targets.find(c => c.id === targetId)
  const [state, action, pending] = useActionState(
    deleteCollection.bind(null, snapshot, targets),
    INITIAL_COLLECTION_FORM_STATE
  )
  const destination = mode === 'create' ? name.trim() : target?.name
  const cancel = () => {
    choose(null)
    select('')
    rename('')
    acknowledge(false)
  }
  return (
    <form
      action={action}
      className="min-w-0 rounded-2xl border border-neutral-200 bg-white p-5 text-sm dark:border-neutral-700 dark:bg-neutral-900"
    >
      <h2 className="text-base font-semibold">Delete collection</h2>
      <p className="mt-2 break-words">
        <strong>{snapshot.sourceName}</strong> · {words}
      </p>
      {snapshot.sourceShared && (
        <p className="mt-2">
          The shared link to this collection will stop working.
        </p>
      )}
      <fieldset disabled={pending} className="mt-3 min-w-0 space-y-3">
        {!mode && (
          <>
            <legend className="mb-1">What should happen to the words?</legend>
            <p className="text-neutral-600 dark:text-neutral-400">
              Move them to keep your notes, progress and review dates.
            </p>
            <div className="flex flex-wrap gap-2">
              {targets.length > 0 && (
                <button
                  className={button}
                  type="button"
                  onClick={() => choose('move')}
                >
                  Move to an existing collection
                </button>
              )}
              <button
                className={button}
                type="button"
                onClick={() => choose('create')}
              >
                Move to a new collection
              </button>
              <button
                className={button + ' text-red-700 dark:text-red-400'}
                type="button"
                onClick={() => choose('delete')}
              >
                Delete words too
              </button>
            </div>
          </>
        )}
        {mode && <input type="hidden" name="mode" value={mode} />}
        {mode === 'move' && (
          <>
            <label className="block">
              Destination collection
              <select
                className={field}
                name="target"
                required
                value={targetId}
                onChange={e => {
                  select(e.target.value)
                  acknowledge(false)
                }}
              >
                <option value="">Choose a collection</option>
                {targets.map(t => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                    {t.isShared ? ' (shared)' : ''}
                  </option>
                ))}
              </select>
            </label>
            {target?.isShared && (
              <label className="flex items-start gap-2">
                <input
                  className="mt-1"
                  type="checkbox"
                  required
                  name="share"
                  value={target.id}
                  checked={share}
                  onChange={e => acknowledge(e.target.checked)}
                />
                I understand that anyone with the destination link can see these
                words.
              </label>
            )}
          </>
        )}
        {mode === 'create' && (
          <label className="block">
            New private collection name
            <input
              required
              className={field}
              name="name"
              maxLength={50}
              value={name}
              onChange={e => rename(e.target.value)}
            />
          </label>
        )}
        {mode === 'delete' && (
          <>
            <p className="text-red-700 dark:text-red-400">
              {count
                ? 'The collection and ' + words + ' will be deleted.'
                : 'This empty collection will be deleted.'}{' '}
              This cannot be undone.
            </p>
            <label className="block">
              Enter <strong>{snapshot.sourceName}</strong> to confirm.
              <input
                aria-label="Collection name confirmation"
                aria-invalid={Boolean(state.fieldErrors?.confirmation)}
                aria-describedby={
                  state.fieldErrors?.confirmation
                    ? 'confirmation-error'
                    : undefined
                }
                autoComplete="off"
                className={field}
                name="confirmation"
                required
              />
            </label>
            {state.fieldErrors?.confirmation && (
              <p
                id="confirmation-error"
                className="text-red-700 dark:text-red-400"
              >
                {state.fieldErrors.confirmation}
              </p>
            )}
          </>
        )}
        {mode && (
          <div className="flex flex-wrap gap-2">
            {mode === 'delete' ? (
              <button
                className={button + ' bg-red-700 text-white'}
                type="submit"
                disabled={pending}
              >
                {pending ? 'Deleting…' : 'Delete permanently'}
              </button>
            ) : (
              <button
                type="submit"
                className={
                  button + ' bg-blue-700 text-white [overflow-wrap:anywhere]'
                }
                disabled={
                  pending ||
                  !destination ||
                  (mode === 'move' && target?.isShared && !share)
                }
              >
                {pending
                  ? 'Moving…'
                  : 'Move ' +
                    words +
                    (destination ? ' to “' + destination + '”' : '') +
                    ' and delete collection'}
              </button>
            )}
            {count > 0 && (
              <button type="button" className={button} onClick={cancel}>
                Cancel
              </button>
            )}
          </div>
        )}
        {mode && state.message && (
          <p role="alert" className="text-red-700 dark:text-red-400">
            {state.message}
          </p>
        )}
      </fieldset>
    </form>
  )
}
