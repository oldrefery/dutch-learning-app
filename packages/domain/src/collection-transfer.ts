export type CollectionOption = { id: string; name: string; isShared: boolean }
export type CollectionSnapshot = {
  ownerId: string
  sourceId: string
  sourceName: string
  sourceShared: boolean
  wordIds: string[]
}
export type CollectionChoice =
  | { mode: 'delete' }
  | { mode: 'move'; target: CollectionOption }
  | { mode: 'create'; name: string }

export function collectionRequest(
  snapshot: CollectionSnapshot,
  choice: CollectionChoice
) {
  return {
    ...snapshot,
    mode: choice.mode,
    targetId: choice.mode === 'move' ? choice.target.id : null,
    targetName:
      choice.mode === 'create'
        ? choice.name.trim()
        : choice.mode === 'move'
          ? choice.target.name
          : null,
    targetShared: choice.mode === 'move' && choice.target.isShared,
  }
}

export function collectionResult(
  request: ReturnType<typeof collectionRequest>,
  data: unknown,
  error: { message: string } | null
): { error: string } | { targetId: string | null; count: number } {
  if (error?.message === 'collection_changed')
    return {
      error:
        'The collection, its words or sharing settings changed. Refresh and choose again.',
    } as const
  if (error?.message === 'collection_duplicate')
    return {
      error:
        'That name is already in use. Choose another name or an existing collection.',
    } as const
  if (error?.message === 'collection_forbidden')
    return { error: 'Your account cannot perform this action.' } as const
  if (
    error ||
    !data ||
    typeof data !== 'object' ||
    !('count' in data) ||
    data.count !== request.wordIds.length ||
    !('targetId' in data) ||
    (request.mode === 'delete'
      ? data.targetId !== null
      : typeof data.targetId !== 'string' ||
        !data.targetId ||
        data.targetId === request.sourceId ||
        (request.mode === 'move' && data.targetId !== request.targetId))
  ) {
    return {
      error:
        'Could not confirm the result. Refresh your collections before trying again.',
    } as const
  }
  return {
    targetId: data.targetId as string | null,
    count: data.count,
  } as const
}

export const collectionWordCount = (n: number) =>
  n + (n === 1 ? ' word' : ' words')
