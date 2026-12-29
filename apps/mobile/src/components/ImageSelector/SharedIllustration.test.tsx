import React from 'react'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { createMockWord } from '@/__tests__/helpers/factories'
import { supabase } from '@/lib/supabaseClient'
import { ReviewAnswer } from '@/components/ReviewFlow/ReviewAnswer'
import ImageSelector from './ImageSelector'

const userId = '00000000-0000-4000-8000-000000000001'
const wordId = '00000000-0000-4000-8000-000000000002'
const entryId = '00000000-0000-4000-8000-000000000003'
const revisionId = '00000000-0000-4000-8000-000000000004'
const row = {
  wordId,
  entryId,
  revisionId,
  version: 0,
  objectName: null,
  imageOverride: null,
}
const target = {
  ...row,
  dutchLemma: 'het zwarte schaap',
  translation: 'the outcast',
}
const word = createMockWord({
  user_id: userId,
  word_id: wordId,
  dutch_lemma: target.dutchLemma,
  image_url: null,
})
const mockListeners = new Set<(state: { isConnected: boolean }) => void>()
jest.mock('@react-native-community/netinfo', () => ({
  addEventListener: (listener: (state: { isConnected: boolean }) => void) => {
    mockListeners.add(listener)
    return () => mockListeners.delete(listener)
  },
}))
jest.mock('@/lib/supabaseClient', () => ({
  supabase: {
    functions: { invoke: jest.fn() },
    rpc: jest.fn(),
    auth: { getSession: jest.fn() },
  },
}))
jest.mock('@/lib/supabase', () => ({
  withSessionRetry: (run: () => Promise<unknown>) => run(),
}))
jest.mock('react-native-worklets', () => ({ scheduleOnRN: jest.fn() }))
jest.mock('react-native-gesture-handler', () => ({
  Pressable: jest.requireActual('react-native').Pressable,
}))
const invoke = jest.mocked(supabase.functions.invoke)
const rpc = jest.mocked(supabase.rpc)
const generate = 'Generate illustration'
const association = 'Овца на луне'
const confirm = 'Replace illustration for everyone'

it('uses the server meaning, preserves the preview on a lost response and refreshes the revealed answer after reconnect', async () => {
  const auth = jest.mocked(supabase.auth.getSession)
  auth.mockResolvedValue({
    data: { session: { user: { id: userId } } },
    error: null,
  } as Awaited<ReturnType<typeof auth>>)
  rpc.mockResolvedValue({ data: [row], error: null } as Awaited<
    ReturnType<typeof rpc>
  >)
  const draft = {
    preview: 'data:image/png;base64,abc',
    proof: 'a'.repeat(64),
    expiresAt: Date.now() + 60000,
    target,
  }
  const objectName = draft.proof + '.png'
  const current = { ...target, version: 1, objectName }
  const uri =
    process.env.EXPO_PUBLIC_SUPABASE_URL +
    '/storage/v1/object/public/word-illustrations/' +
    objectName
  invoke
    .mockResolvedValueOnce({ data: draft, error: null })
    .mockResolvedValueOnce({ data: draft, error: null })
    .mockRejectedValueOnce(new Error('Connection lost'))
    .mockResolvedValueOnce({
      data: { status: 'published', current },
      error: null,
    })
  const onSelect = jest.fn()
  const screen = await render(
    <>
      <ReviewAnswer
        userId={userId}
        word={word}
        playAudio={jest.fn()}
        isPlaying={false}
      />
      <ImageSelector
        visible
        sharedOnly
        word={word}
        dutchLemma="private"
        partOfSpeech="expression"
        englishTranslation="my notes"
        onClose={jest.fn()}
        onSelect={onSelect}
      />
    </>
  )
  const press = async (name: string) =>
    fireEvent.press(await screen.findByRole('button', { name }))
  expect(invoke).not.toHaveBeenCalled()
  await press(generate)
  expect(invoke).toHaveBeenCalledWith(
    'word-illustration',
    expect.objectContaining({ body: { action: 'generate-shared', wordId } })
  )
  expect(screen.getByText('het zwarte schaap · the outcast')).toBeTruthy()
  await press('Cancel preview')
  expect(invoke).toHaveBeenCalledTimes(1)
  await press(generate)
  await press(confirm)
  expect(screen.getByText('Connection lost')).toBeTruthy()
  await press(confirm)
  expect(invoke.mock.calls[3][1]?.body).toEqual(invoke.mock.calls[2][1]?.body)
  expect(invoke.mock.calls[3][1]?.body).toMatchObject({
    action: 'publish-shared',
    target: { wordId, entryId, revisionId, version: 0 },
  })
  expect(onSelect).not.toHaveBeenCalled()
  const label = 'Illustration for ' + target.dutchLemma
  expect(screen.getByLabelText(label)).toHaveProp('source', { uri })
  expect(screen.queryByLabelText(/black sheep stands apart/i)).toBeNull()
  // The previous read may still be waiting on a connection that was lost.
  let releaseRead!: () => void
  const delayed = new Promise<void>(resolve => {
    releaseRead = resolve
  })
  rpc.mockClear()
  rpc.mockReturnValueOnce(
    delayed.then(() => ({
      data: [current],
      error: null,
    })) as unknown as ReturnType<typeof rpc>
  )
  const reconnect = async () => {
    await act(async () => {
      for (const listener of mockListeners) {
        listener({ isConnected: false })
        listener({ isConnected: true })
      }
    })
  }
  await reconnect()
  expect(rpc).toHaveBeenCalledTimes(1)
  rpc.mockResolvedValue({
    data: [{ ...row, version: 2 }],
    error: null,
  } as Awaited<ReturnType<typeof rpc>>)
  await reconnect()
  expect(rpc).toHaveBeenCalledTimes(2)
  await waitFor(() => expect(screen.queryByLabelText(label)).toBeNull())
  await act(async () => releaseRead())
  expect(screen.getByLabelText(/black sheep stands apart/i)).toBeTruthy()
})

// These fixtures exercise pre-profile sessions and have no profile endpoint.
jest.mock('@/hooks/useLearningProfile', () => ({
  ...jest.requireActual('@/hooks/useLearningProfile'),
  profileEditable: false,
  useLearningProfile: () => ({
    loading: false,
    store: null,
    profile: jest.requireActual('@woordenaar/domain').openScope,
  }),
}))

it('can save a custom drawing to a following card and switch back without publishing', async () => {
  jest.mocked(supabase.auth.getSession).mockResolvedValue({
    data: { session: { user: { id: userId } } },
    error: null,
  } as Awaited<ReturnType<typeof supabase.auth.getSession>>)
  const own = { ...row, wordId: '00000000-0000-4000-8000-000000000033' }
  const key = { wordId: own.wordId, entryId, revisionId, version: 0 }
  const personalWord = { ...word, word_id: own.wordId }
  rpc.mockResolvedValue({ data: [own], error: null } as Awaited<
    ReturnType<typeof rpc>
  >)
  const proof = 'a'.repeat(64)
  const draft = {
    preview: 'data:image/png;base64,abc',
    proof,
    expiresAt: Date.now() + 60000,
    target: { ...target, ...key },
    remaining: 3,
  }
  invoke
    .mockReset()
    .mockResolvedValueOnce({ data: draft, error: null })
    .mockResolvedValueOnce({
      data: { ...own, personalVersion: 1, personalObjectName: proof + '.png' },
      error: null,
    })
    .mockResolvedValueOnce({
      data: { ...own, personalVersion: 2, personalObjectName: null },
      error: null,
    })
  const onSelect = jest.fn()
  const view = await render(
    <>
      <ReviewAnswer
        userId={userId}
        word={personalWord}
        playAudio={jest.fn()}
        isPlaying={false}
      />
      <ImageSelector
        visible
        sharedOnly
        word={personalWord}
        currentImageUrl="https://example.test/old.png"
        dutchLemma="private"
        partOfSpeech="expression"
        englishTranslation="my notes"
        onClose={jest.fn()}
        onSelect={onSelect}
      />
    </>
  )
  const press = async (name: string) =>
    fireEvent.press(await view.findByRole('button', { name }))
  await fireEvent.changeText(
    await view.findByLabelText('Your association (optional)'),
    association
  )
  await press('Generate for me')
  expect(invoke.mock.calls[0][1]?.body).toEqual({
    action: 'generate-personal',
    target: key,
    description: association,
  })
  expect(await view.findByText(/3 of 30/)).toBeTruthy()
  expect(view.queryByText(confirm)).toBeNull()
  expect(view.getByLabelText('Current card image')).toHaveProp('source', {
    uri: 'https://example.test/old.png',
  })
  expect(view.getByLabelText('Generated illustration preview')).toBeTruthy()
  await press('Use on my card')
  expect(invoke.mock.calls[1][1]?.body).toEqual({
    action: 'save-personal',
    target: key,
    preview: draft.preview,
    proof,
    expiresAt: draft.expiresAt,
  })
  expect(
    view.getByLabelText('Illustration for ' + target.dutchLemma)
  ).toHaveProp('source', {
    uri:
      process.env.EXPO_PUBLIC_SUPABASE_URL +
      '/storage/v1/object/public/word-illustrations/' +
      proof +
      '.png',
  })
  await press('Edit previous description')
  expect(view.getByLabelText('Your association (optional)')).toHaveProp(
    'value',
    association
  )
  await press('Restore previous image')
  expect(await view.findByText('Previous image restored.')).toBeTruthy()
  expect(onSelect).not.toHaveBeenCalled()
})
