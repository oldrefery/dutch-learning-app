import {
  isIllustrationId,
  isGeneratedWordIllustrationUrl,
  readSharedIllustrationKey,
  readSharedIllustrationTarget,
  readWordIllustrationDraft,
  readWordIllustrationUrl,
  type SharedIllustrationKey,
  type SharedIllustrationRequest,
  type WordIllustrationDraft,
  type WordIllustrationRequest,
} from './word-illustration'

export type IllustrationAction =
  WordIllustrationRequest | SharedIllustrationRequest
export type IllustrationPreview = WordIllustrationDraft & {
  target?: SharedIllustrationKey
  meaning?: string
  personal?: boolean
}

export type IllustrationCard = {
  userId: string
  wordId: string
  entryId?: string
}

export interface IllustrationRecord extends SharedIllustrationKey {
  objectName: string | null
  personalVersion?: number
  personalObjectName?: string | null
  imageOverride: 'set' | 'remove' | null
}

export function illustrationForCard(
  record: IllustrationRecord | null | undefined,
  fallback: string | null,
  host: string | undefined
) {
  if (record?.personalObjectName)
    return readWordIllustrationUrl(
      { objectName: record.personalObjectName },
      host
    )
  // Keep old generated pictures until we can distinguish personal choices
  // from previously imported images. Never write the projection to words.
  if (
    !record?.objectName ||
    record.imageOverride ||
    isGeneratedWordIllustrationUrl(fallback, host)
  )
    return fallback
  return readWordIllustrationUrl(record, host)
}

function parseRecord(
  data: unknown,
  wordId: string,
  host: string | undefined
): IllustrationRecord {
  const key = readSharedIllustrationKey(data)
  if (!key || key.wordId !== wordId) throw new Error('Unexpected illustration')
  const { objectName, imageOverride } = data as IllustrationRecord
  if (objectName !== null) readWordIllustrationUrl(data, host)
  if (
    imageOverride !== null &&
    imageOverride !== 'set' &&
    imageOverride !== 'remove'
  )
    throw new Error('Unexpected image preference')
  const { personalVersion, personalObjectName } = data as IllustrationRecord
  if (personalVersion === undefined && personalObjectName === undefined)
    return { ...key, objectName, imageOverride }
  if (
    typeof personalVersion !== 'number' ||
    !Number.isSafeInteger(personalVersion) ||
    personalVersion < 1
  )
    throw new Error('Invalid personal image version')
  if (personalObjectName !== null)
    readWordIllustrationUrl({ objectName: personalObjectName }, host)
  return {
    ...key,
    objectName,
    imageOverride,
    personalVersion,
    personalObjectName,
  }
}

type CacheOptions = {
  host: () => string | undefined
  load: (userId: string, wordId: string) => Promise<unknown>
  read: (key: string) => Promise<string | null>
  save: (key: string, value: string | null) => Promise<void>
}

// Only mounted cards subscribe. The persisted layer contains public object
// names and versions, never a draft, proof, translation or personal image URL.
export function createIllustrationCache(options: CacheOptions) {
  const records = new Map<string, IllustrationRecord | null>()
  const listeners = new Map<string, Set<() => void>>()
  const pending = new Map<string, Promise<void>>()
  const resuming = new Set<string>()
  const keyOf = (card: IllustrationCard) =>
    ['illustration-v1', options.host(), card.userId, card.wordId].join(':')
  function notify(key: string, record: IllustrationRecord | null) {
    const current = records.get(key)
    if (
      record &&
      current?.entryId === record.entryId &&
      (current.version > record.version ||
        (current.personalVersion ?? 0) > (record.personalVersion ?? 0))
    )
      return
    records.delete(key)
    records.set(key, record)
    if (records.size > 200) {
      for (const id of records.keys()) {
        if (!listeners.has(id)) {
          records.delete(id)
          break
        }
      }
    }
    listeners.get(key)?.forEach(listener => listener())
  }

  function update(key: string, record: IllustrationRecord | null) {
    notify(key, record)
    if (records.get(key) !== record) return
    const saved =
      record?.personalObjectName ||
      (record?.objectName && !record.imageOverride)
        ? JSON.stringify(record)
        : null
    void options.save(key, saved).catch(() => {})
  }

  function get(card: IllustrationCard) {
    const row = records.get(keyOf(card))
    return row && card.entryId && row.entryId !== card.entryId ? null : row
  }

  function refresh(card: IllustrationCard) {
    const key = keyOf(card)
    if (pending.has(key)) return pending.get(key)
    if (!isIllustrationId(card.userId) || !isIllustrationId(card.wordId)) return
    if (!records.has(key)) {
      void options
        .read(key)
        .then(value => {
          if (value && !records.has(key))
            notify(
              key,
              parseRecord(JSON.parse(value), card.wordId, options.host())
            )
        })
        .catch(() => {})
    }
    const job = options
      .load(card.userId, card.wordId)
      .then(data => {
        if (pending.get(key) !== job || !Array.isArray(data) || data.length > 1)
          return
        update(
          key,
          data.length ? parseRecord(data[0], card.wordId, options.host()) : null
        )
      })
      .catch(() => {
        // A transport failure is not a rollback. Keep the last known picture.
      })
      .finally(() => {
        if (pending.get(key) === job) pending.delete(key)
      })
    pending.set(key, job)
    return job
  }

  // Reads started before a reconnect or resume can hang or return stale data.
  // All subscribers handling the same event share one fresh read.
  function revalidate(card: IllustrationCard) {
    const key = keyOf(card)
    if (resuming.has(key)) return pending.get(key)
    resuming.add(key)
    void Promise.resolve().then(() => resuming.delete(key))
    pending.delete(key)
    return refresh(card)
  }

  function subscribe(card: IllustrationCard, listener: () => void) {
    const key = keyOf(card)
    const group = listeners.get(key) ?? new Set()
    listeners.set(key, group)
    group.add(listener)
    return () => {
      group.delete(listener)
      if (!group.size) listeners.delete(key)
    }
  }

  function apply(card: IllustrationCard, current: IllustrationRecord) {
    const known = get(card)
    if (
      !known ||
      current.entryId !== known.entryId ||
      current.wordId !== known.wordId
    )
      return
    const key = keyOf(card)
    pending.delete(key)
    // Either layer can advance while a confirmation is in flight.
    const shared = current.version < known.version ? known : current
    const personal =
      (current.personalVersion ?? 0) > (known.personalVersion ?? 0)
        ? current
        : known
    update(key, {
      ...shared,
      imageOverride: known.imageOverride,
      personalVersion: personal.personalVersion,
      personalObjectName: personal.personalObjectName,
    })
  }
  return { get, refresh, revalidate, subscribe, apply }
}

export function illustrationPreview(
  data: unknown,
  linked?: IllustrationRecord | null
): IllustrationPreview {
  const draft = readWordIllustrationDraft(data)
  if (!linked) return draft
  const target = readSharedIllustrationTarget(
    (data as { target?: unknown }).target
  )
  if (target.wordId !== linked.wordId || target.entryId !== linked.entryId)
    throw new Error('The meaning changed. Open the word again.')
  return {
    ...draft,
    target: {
      wordId: target.wordId,
      entryId: target.entryId,
      revisionId: target.revisionId,
      version: target.version,
    },
    meaning: target.dutchLemma + ' · ' + target.translation,
  }
}

export function confirmIllustration(
  draft: IllustrationPreview
): IllustrationAction {
  const { preview, proof, expiresAt, target } = draft
  return target
    ? {
        action: draft.personal ? 'save-personal' : 'publish-shared',
        preview,
        proof,
        expiresAt,
        target,
      }
    : { action: 'use', preview, proof, expiresAt }
}

interface IllustrationReceipt {
  record: IllustrationRecord
  url: string | null
  message: string
}
export function sharedReceipt(
  data: unknown,
  expected: SharedIllustrationKey,
  host: string | undefined
): IllustrationReceipt {
  const { status, current } = (data ?? {}) as Record<string, unknown>
  const target = readSharedIllustrationTarget(current)
  if (
    (status !== 'published' && status !== 'conflict') ||
    target.wordId !== expected.wordId ||
    target.entryId !== expected.entryId ||
    (status === 'published' &&
      (target.version !== expected.version + 1 ||
        target.revisionId !== expected.revisionId ||
        !target.objectName))
  )
    throw new Error('The meaning changed. Open the word again.')
  const { entryId, wordId, version, revisionId, objectName } = target
  const meaning = target.dutchLemma + ' · ' + target.translation
  return {
    record: {
      entryId,
      wordId,
      version,
      revisionId,
      objectName,
      imageOverride: null,
    },
    url: objectName ? readWordIllustrationUrl(target, host) : null,
    message:
      status === 'conflict'
        ? 'This meaning has changed. Showing the current version for ' +
          meaning +
          '. Generate again to replace it.'
        : 'Illustration updated for everyone learning ' + meaning + '.',
  }
}

export function personalTarget(
  record: IllustrationRecord
): SharedIllustrationKey {
  const { wordId, entryId, revisionId, personalVersion } = record
  return { wordId, entryId, revisionId, version: personalVersion ?? 0 }
}

export function startIllustration(
  linked: IllustrationRecord | null | undefined,
  dutchLemma: string,
  translation: string,
  input: string
): IllustrationAction {
  const description = input.trim()
  if (linked)
    return description
      ? {
          action: 'generate-personal',
          target: personalTarget(linked),
          description,
        }
      : { action: 'generate-shared', wordId: linked.wordId }
  return {
    action: 'generate',
    dutchLemma,
    translation,
    ...(description ? { description } : {}),
  }
}

export function illustrationRemaining(data: unknown) {
  const count = (data as { remaining?: unknown } | null)?.remaining
  return typeof count === 'number' && Number.isSafeInteger(count) && count >= 0
    ? count
    : null
}

export function isApplyingIllustration(
  action: IllustrationAction['action'] | null
) {
  return (
    action === 'publish-shared' ||
    action === 'use' ||
    action === 'save-personal' ||
    action === 'reset-personal'
  )
}

export function illustrationControls(
  card: IllustrationCard | undefined,
  linked: IllustrationRecord | null | undefined,
  sharedOnly: boolean,
  draft: IllustrationPreview | null,
  pending: IllustrationAction['action'] | null,
  personalDrawing: boolean,
  description: string
) {
  const waiting = card && linked === undefined
  const unavailable = !linked && (sharedOnly || !!card?.entryId)
  const using = isApplyingIllustration(pending)
  const custom = !!description.trim()
  const personal = Boolean(
    linked &&
    (linked.imageOverride || linked.personalObjectName || personalDrawing)
  )
  return {
    waiting,
    unavailable,
    using,
    personal,
    hint: waiting
      ? 'Connect to check the dictionary meaning before generating an illustration.'
      : unavailable
        ? 'Save and link this card to a published meaning before sharing.'
        : custom
          ? 'Only your card will change. Your description goes to Gemini. Avoid personal details. Anyone with the image link can view it.'
          : linked
            ? 'Preview privately. Replacing the illustration changes it for everyone learning this meaning.' +
              (personal
                ? ' Your personal image choice will stay on this card.'
                : '')
            : card
              ? 'This illustration is personal. Link the card to a dictionary meaning to share it.'
              : '',
    generate: custom
      ? draft
        ? 'Generate again for me'
        : 'Generate for me'
      : draft
        ? 'Generate again'
        : 'Generate illustration',
    confirm: custom
      ? 'Use on my card'
      : draft?.target
        ? 'Replace illustration for everyone'
        : 'Use illustration',
    stale: Boolean(
      draft?.target &&
      (draft.target.entryId !== linked?.entryId ||
        draft.target.wordId !== linked?.wordId ||
        (draft.personal &&
          (draft.target.version !== (linked?.personalVersion ?? 0) ||
            draft.target.revisionId !== linked?.revisionId)))
    ),
  }
}

export async function finishIllustration(
  body: IllustrationAction,
  data: unknown,
  linked: IllustrationRecord | null | undefined,
  host: string | undefined,
  onUse: (url: string) => void | Promise<boolean | void>
) {
  if (body.action === 'save-personal' || body.action === 'reset-personal') {
    const record = parseRecord(data, body.target.wordId, host)
    const reset = body.action === 'reset-personal'
    if (
      record.entryId !== body.target.entryId ||
      record.revisionId !== body.target.revisionId ||
      record.personalVersion !== body.target.version + 1 ||
      (reset
        ? record.personalObjectName !== null
        : !record.personalObjectName?.startsWith(body.proof + '.'))
    )
      throw new Error('Could not verify the image on your card.')
    return {
      receipt: {
        record,
        url: null,
        message: reset
          ? 'Previous image restored.'
          : 'Illustration saved on your card.',
      },
      draft: null,
    }
  }
  if (body.action === 'publish-shared')
    return { receipt: sharedReceipt(data, body.target, host), draft: null }
  if (body.action === 'use') {
    if ((await onUse(readWordIllustrationUrl(data, host))) === false)
      throw new Error('Could not save the illustration. Try again.')
    return { receipt: null, draft: null }
  }
  if (body.action === 'generate-personal') {
    if (!linked) throw new Error('Reopen the card and try again.')
    const draft = illustrationPreview(data, linked)
    if (
      draft.target?.revisionId !== body.target.revisionId ||
      draft.target.version !== body.target.version
    )
      throw new Error('Reopen the card and try again.')
    return { receipt: null, draft: { ...draft, personal: true } }
  }
  return {
    receipt: null,
    draft: illustrationPreview(
      data,
      body.action === 'generate-shared' ? linked : null
    ),
  }
}
