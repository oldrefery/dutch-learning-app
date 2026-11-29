import { useMemo, useRef, useState, useTransition } from 'react'
import { createSharedCollectionTarget } from './actions'
import type { SharedTargetCollection } from './repository'

export function useSharedCollectionTarget(
  collections: SharedTargetCollection[],
  shareToken?: string
) {
  const [created, setCreated] = useState<SharedTargetCollection>()
  const [target, setTarget] = useState(collections[0]?.id ?? '')
  const [error, setError] = useState<string>()
  const [creating, startTransition] = useTransition()
  const inFlight = useRef(false)
  const destinations = useMemo(
    () =>
      created && !collections.some(collection => collection.id === created.id)
        ? [...collections, created]
        : collections,
    [collections, created]
  )

  const createTarget = () => {
    if (!shareToken || inFlight.current) return
    inFlight.current = true
    setError(undefined)
    startTransition(async () => {
      try {
        const collection = await createSharedCollectionTarget(shareToken)
        setCreated(collection)
        setTarget(collection.id)
      } catch {
        setError('Could not create the collection. Try again.')
      } finally {
        inFlight.current = false
      }
    })
  }

  return { destinations, target, setTarget, createTarget, creating, error }
}
