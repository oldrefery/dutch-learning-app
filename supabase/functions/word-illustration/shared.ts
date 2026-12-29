import {
  isIllustrationId,
  readSharedIllustrationTarget,
  type SharedIllustrationKey,
  type SharedIllustrationResult,
  type SharedIllustrationTarget,
} from '../../../packages/domain/src/word-illustration.ts'

export interface SharedIllustrations {
  prepare: (
    actor: string,
    word: string
  ) => Promise<SharedIllustrationTarget | null>
  setPersonal: (
    actor: string,
    key: SharedIllustrationKey,
    name: string | null
  ) => Promise<unknown>
  publish: (
    actor: string,
    key: SharedIllustrationKey,
    name: string
  ) => Promise<SharedIllustrationResult | null>
}

type Rpc = (
  name: string,
  params: Record<string, string | number | null>
) => PromiseLike<{ data: unknown; error: unknown }>

export function sharedIllustrations(rpc: Rpc): SharedIllustrations {
  async function call(
    name: string,
    params: Record<string, string | number | null>
  ) {
    const { data, error } = await rpc(name, params)
    if (error) throw new Error('Illustration transaction failed')
    return data
  }
  function target(wordId: string, data: unknown) {
    if (!data || typeof data !== 'object' || !isIllustrationId(wordId))
      throw new Error('Invalid illustration target')
    return readSharedIllustrationTarget({ ...data, wordId })
  }
  return {
    async prepare(actor, wordId) {
      const row = await call('prepare_shared_illustration_v1', {
        p_actor: actor,
        p_word_id: wordId,
      })
      return row === null ? null : target(wordId, row)
    },
    setPersonal(actor, key, name) {
      return call('set_card_illustration_v1', {
        p_actor: actor,
        p_word_id: key.wordId,
        p_entry_id: key.entryId,
        p_revision_id: key.revisionId,
        p_expected_version: key.version,
        p_object_name: name,
      })
    },
    async publish(actor, key, name) {
      const result = await call('publish_shared_illustration_v1', {
        p_actor: actor,
        p_word_id: key.wordId,
        p_entry_id: key.entryId,
        p_revision_id: key.revisionId,
        p_expected_version: key.version,
        p_object_name: name,
      })
      if (result === null) return null
      if (
        !result ||
        typeof result !== 'object' ||
        !('status' in result) ||
        !('current' in result) ||
        (result.status !== 'published' && result.status !== 'conflict')
      )
        throw new Error('Invalid illustration receipt')
      return {
        status: result.status,
        current: target(key.wordId, result.current),
      }
    },
  }
}

export function compareTarget(
  expected: SharedIllustrationKey,
  current: SharedIllustrationTarget,
  objectName: string
): SharedIllustrationResult | null {
  if (
    expected.entryId === current.entryId &&
    expected.revisionId === current.revisionId
  ) {
    if (expected.version === current.version) return null
    if (
      expected.version + 1 === current.version &&
      current.objectName === objectName
    )
      return { status: 'published', current }
  }
  return { status: 'conflict', current }
}
