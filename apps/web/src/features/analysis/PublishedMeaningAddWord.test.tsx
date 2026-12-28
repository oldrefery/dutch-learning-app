import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { PublishedMeaningAddWord } from './PublishedMeaningAddWord'
import { AddWordWorkflow } from './AddWordWorkflow'
import GlobalAddWordPage from '@/app/app/add/page'
import { analyzeWordVariant } from './analysis-client'
import { parseWordAnalysis } from './analysis-contract'
import {
  findOwnedPhrase,
  saveWordToCollection,
  findOwnedSemanticDuplicate,
  saveAnalyzedWord,
} from './actions'
import AddWordPage from '@/app/app/collections/[collectionId]/words/new/page'
import { DictionaryFollowingTransferPanel } from '@/features/sharing/DictionaryFollowingTransferPanel'
import { lookupPublishedMeanings } from './dictionary-meaning-lookup'
import { requireAuthContext } from '@/lib/auth/session'
import { hasOwnedCollection, listOwnedCollectionOptions } from './repository'
import { isDictionaryFollowingEnabled } from '@/features/dictionary/repository'
import { useWebSettings } from '@/features/settings/useWebSettings'
import {
  TRANSFER_OWNER,
  TRANSFER_OTHER,
  transferSession,
} from '@/features/sharing/__fixtures__/following-transfer'

jest.mock('@/features/dictionary/DictionaryCreationPanel', () => ({
  DictionaryCreationPanel: jest.fn(() => null),
}))
jest.mock('@/features/sharing/DictionaryFollowingTransferPanel', () => ({
  DictionaryFollowingTransferPanel: jest.fn(() => (
    <div>Retained meaning panel</div>
  )),
}))
jest.mock('./dictionary-meaning-lookup', () => ({
  lookupPublishedMeanings: jest.fn(),
}))
jest.mock('@/features/words/AudioButton', () => ({ AudioButton: () => null }))
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }) }))
jest.mock('@/features/words/actions', () => ({ moveWord: jest.fn() }))
jest.mock('./actions', () => ({
  findOwnedPhrase: jest.fn(),
  saveWordToCollection: jest.fn(),
  findOwnedSemanticDuplicate: jest.fn(),
  saveAnalyzedWord: jest.fn(),
}))
jest.mock('./analysis-client', () => ({
  analyzeWordVariant: jest.fn(),
  findWordImages: jest.fn(),
  getNextImageOffset: jest.fn(),
}))
jest.mock('@/lib/auth/session', () => ({ requireAuthContext: jest.fn() }))
jest.mock('./repository', () => ({
  hasOwnedCollection: jest.fn(),
  listOwnedCollectionOptions: jest.fn(),
}))
jest.mock('@/features/dictionary/repository', () => ({
  isDictionaryFollowingEnabled: jest.fn(),
}))
jest.mock('@/features/settings/useWebSettings', () => ({
  useWebSettings: jest.fn(),
}))
const FIND = 'Find published meanings'
const INPUT = 'Dutch word or expression'
const RETAINED = 'Retained meaning panel'
const document = transferSession().document
const collections = [{ id: TRANSFER_OTHER, name: 'Owned' }]
const props = { ownerId: TRANSFER_OWNER, collections, followingEnabled: true }
beforeEach(() => {
  jest.clearAllMocks()
  jest
    .mocked(useWebSettings)
    .mockReturnValue({ settings: { lastSelectedCollectionId: null } } as never)
  jest.mocked(lookupPublishedMeanings).mockResolvedValue(document)
  jest.mocked(isDictionaryFollowingEnabled).mockReturnValue(true)
  jest.mocked(requireAuthContext).mockResolvedValue({
    userId: TRANSFER_OWNER,
    accessLevel: 'read_only',
  } as never)
  jest.mocked(listOwnedCollectionOptions).mockResolvedValue(collections)
  jest.mocked(hasOwnedCollection).mockReturnValue(true)
})
it('mounts retained adoption without a lookup and passes the full original only after an explicit request', async () => {
  render(<PublishedMeaningAddWord {...props} />)
  expect(screen.getByText(RETAINED)).toBeInTheDocument()
  expect(lookupPublishedMeanings).not.toHaveBeenCalled()
  fireEvent.change(screen.getByLabelText(INPUT), { target: { value: 'huis' } })
  fireEvent.click(screen.getByRole('button', { name: FIND }))
  await waitFor(() =>
    expect(DictionaryFollowingTransferPanel).toHaveBeenLastCalledWith(
      expect.objectContaining({
        document,
        ownerId: TRANSFER_OWNER,
        collections,
      }),
      undefined
    )
  )
  expect(lookupPublishedMeanings).toHaveBeenCalledWith(
    TRANSFER_OWNER,
    'huis',
    true,
    expect.any(Function)
  )
})
it('keeps retained sessions and explicit retries available for empty or offline results', async () => {
  jest
    .mocked(lookupPublishedMeanings)
    .mockResolvedValueOnce({ ...document, entries: [] })
    .mockRejectedValueOnce(new Error('Offline'))
  render(<PublishedMeaningAddWord {...props} />)
  fireEvent.click(screen.getByRole('button', { name: FIND }))
  await waitFor(() =>
    expect(screen.getByRole('status')).toHaveTextContent(
      'No published meaning matches'
    )
  )
  fireEvent.click(screen.getByRole('button', { name: FIND }))
  await waitFor(() =>
    expect(screen.getByRole('alert')).toHaveTextContent('Offline')
  )
  expect(screen.getByText(RETAINED)).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: FIND }))
  await waitFor(() =>
    expect(DictionaryFollowingTransferPanel).toHaveBeenLastCalledWith(
      expect.objectContaining({ document }),
      undefined
    )
  )
})
it('refuses an old lookup after input changes and clears its candidates', async () => {
  let finish!: (value: typeof document) => void
  jest.mocked(lookupPublishedMeanings).mockImplementationOnce(
    () =>
      new Promise(resolve => {
        finish = resolve
      })
  )
  render(<PublishedMeaningAddWord {...props} />)
  fireEvent.click(screen.getByRole('button', { name: FIND }))
  fireEvent.change(screen.getByLabelText(INPUT), { target: { value: 'lopen' } })
  await act(async () => finish(document))
  expect(DictionaryFollowingTransferPanel).toHaveBeenLastCalledWith(
    expect.objectContaining({ document: undefined }),
    undefined
  )
  expect(() => jest.mocked(lookupPublishedMeanings).mock.calls[0][3]()).toThrow(
    'Word input changed'
  )
})
it('fences a pending lookup when its view unmounts', async () => {
  let finish!: (value: typeof document) => void
  jest.mocked(lookupPublishedMeanings).mockImplementationOnce(
    () =>
      new Promise(resolve => {
        finish = resolve
      })
  )
  const view = render(<PublishedMeaningAddWord {...props} />)
  fireEvent.click(screen.getByRole('button', { name: FIND }))
  view.unmount()
  await act(async () => finish(document))
  expect(() => jest.mocked(lookupPublishedMeanings).mock.calls[0][3]()).toThrow(
    'Word input changed'
  )
})
it('routes read-only adoption to shared lookup with owner remount and no legacy hooks', async () => {
  const view = render(
    await AddWordPage({
      params: Promise.resolve({ collectionId: TRANSFER_OTHER }),
    })
  )
  expect(screen.getByText('Shared vocabulary')).toBeInTheDocument()
  expect(screen.getByText(RETAINED)).toBeInTheDocument()
  expect(analyzeWordVariant).not.toHaveBeenCalled()
  fireEvent.change(screen.getByLabelText(INPUT), {
    target: { value: 'changed' },
  })
  jest.mocked(requireAuthContext).mockResolvedValue({
    userId: TRANSFER_OTHER,
    accessLevel: 'read_only',
  } as never)
  view.rerender(
    await AddWordPage({
      params: Promise.resolve({ collectionId: TRANSFER_OTHER }),
    })
  )
  expect(screen.getByLabelText(INPUT)).toHaveValue('')
  expect(lookupPublishedMeanings).not.toHaveBeenCalled()
})
it('uses the requested destination as the first owned target while preserving every collection', () => {
  render(
    <AddWordWorkflow
      collections={[{ id: TRANSFER_OWNER, name: 'Other' }, ...collections]}
      initialCollectionId={TRANSFER_OTHER}
      userId={TRANSFER_OWNER}
      followingEnabled
    />
  )
  expect(DictionaryFollowingTransferPanel).toHaveBeenLastCalledWith(
    expect.objectContaining({
      collections: [...collections, { id: TRANSFER_OWNER, name: 'Other' }],
    }),
    undefined
  )
  expect(analyzeWordVariant).not.toHaveBeenCalled()
})
it('keeps the legacy access restriction when following is OFF', async () => {
  jest.mocked(isDictionaryFollowingEnabled).mockReturnValue(false)
  render(
    await AddWordPage({
      params: Promise.resolve({ collectionId: TRANSFER_OTHER }),
    })
  )
  expect(
    screen.getByText('Full access is required to analyze and save new words.')
  ).toBeInTheDocument()
  expect(DictionaryFollowingTransferPanel).not.toHaveBeenCalled()
})

it('opens retained shared sessions on the global add route for a read-only owner even with no local target collection', async () => {
  jest.mocked(listOwnedCollectionOptions).mockResolvedValue([])
  render(
    await GlobalAddWordPage({
      searchParams: Promise.resolve({ word: 'wachten op' }),
    })
  )
  expect(screen.getByLabelText(INPUT)).toHaveValue('wachten op')
  expect(lookupPublishedMeanings).not.toHaveBeenCalled()
  expect(screen.getByText('Shared vocabulary')).toBeInTheDocument()
  expect(screen.getByText(RETAINED)).toBeInTheDocument()
  expect(DictionaryFollowingTransferPanel).toHaveBeenLastCalledWith(
    expect.objectContaining({ collections: [], ownerId: TRANSFER_OWNER }),
    undefined
  )
  expect(analyzeWordVariant).not.toHaveBeenCalled()
})
it('honors a stored owned target on the global route without overriding an explicitly requested collection', () => {
  jest.mocked(useWebSettings).mockReturnValue({
    settings: { lastSelectedCollectionId: TRANSFER_OTHER },
  } as never)
  const rows = [{ id: TRANSFER_OWNER, name: 'Other' }, ...collections]
  const view = render(
    <AddWordWorkflow
      collections={rows}
      initialCollectionId={TRANSFER_OWNER}
      useStoredCollectionPreference
      userId={TRANSFER_OWNER}
      followingEnabled
    />
  )
  expect(DictionaryFollowingTransferPanel).toHaveBeenLastCalledWith(
    expect.objectContaining({ collections: [...collections, rows[0]] }),
    undefined
  )
  view.rerender(
    <AddWordWorkflow
      collections={rows}
      initialCollectionId={TRANSFER_OWNER}
      userId={TRANSFER_OWNER}
      followingEnabled
    />
  )
  expect(DictionaryFollowingTransferPanel).toHaveBeenLastCalledWith(
    expect.objectContaining({ collections: rows }),
    undefined
  )
})

it('offers Analyze and Add a list to full-access users, previews the published word and saves only on confirmation', async () => {
  delete process.env.NEXT_PUBLIC_DICTIONARY_FOLLOWING_IMPORTS_ENABLED
  jest.mocked(requireAuthContext).mockResolvedValue({
    userId: TRANSFER_OWNER,
    accessLevel: 'full_access',
  } as never)
  const candidate = document.entries[0]
  jest
    .mocked(lookupPublishedMeanings)
    .mockResolvedValue({ ...document, entries: [candidate] })
  jest
    .mocked(saveWordToCollection)
    .mockResolvedValue({ success: true, wordId: TRANSFER_OTHER })
  render(await GlobalAddWordPage({}))
  expect(screen.getByRole('link', { name: 'Add a list' })).toHaveAttribute(
    'href',
    '/app/batch-capture'
  )
  fireEvent.change(screen.getByLabelText(INPUT), {
    target: { value: 'huis (het)' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Analyze' }))
  const save = await screen.findByRole('button', { name: 'Save personal copy' })
  expect(analyzeWordVariant).not.toHaveBeenCalled()
  expect(saveWordToCollection).not.toHaveBeenCalled()
  fireEvent.click(save)
  await waitFor(() =>
    expect(saveWordToCollection).toHaveBeenCalledWith(
      TRANSFER_OWNER,
      TRANSFER_OTHER,
      JSON.stringify(candidate.content)
    )
  )
})

it('lets full-access users choose a verb or adjective before opening a full analysis', async () => {
  const adjective = {
    lemma: 'overleden',
    partOfSpeech: 'adjective',
    translations: { en: 'deceased', ru: 'покойный' },
  }
  const verb = {
    lemma: 'overlijden',
    partOfSpeech: 'verb',
    translations: { en: 'to pass away', ru: 'скончаться' },
  }
  let fail!: (e: Error) => void
  const analyze = jest.mocked(analyzeWordVariant)
  analyze
    .mockResolvedValueOnce({ kind: 'choices', choices: [adjective, verb] })
    .mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          fail = reject
        })
    )
    .mockRejectedValueOnce(new Error('Try again'))
  render(
    <AddWordWorkflow
      userId={TRANSFER_OWNER}
      initialCollectionId={TRANSFER_OTHER}
      collections={collections}
      canAnalyze
    />
  )
  fireEvent.change(screen.getByLabelText(INPUT), {
    target: { value: 'overleden' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Analyze' }))

  const select = await screen.findByRole('button', {
    name: /overleden · adjective · deceased/,
  })
  expect(
    screen.getByRole('button', { name: /overlijden · verb · to pass away/ })
  ).toBeVisible()
  expect(saveWordToCollection).not.toHaveBeenCalled()
  fireEvent.click(select)
  expect(screen.queryByText('Choose a meaning')).toBeNull()
  expect(screen.queryByText(/to pass away/)).toBeNull()
  expect(screen.getByRole('status')).toHaveTextContent(/Analyzing… .*deceased/)
  expect(analyze).toHaveBeenCalledTimes(2)
  await act(async () => fail(new Error('Connection lost')))
  await screen.findByRole('alert')
  expect(screen.queryByText('Choose a meaning')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Try again')
  fireEvent.click(screen.getByRole('button', { name: 'Change meaning' }))
  expect(analyze).toHaveBeenLastCalledWith(
    TRANSFER_OWNER,
    'overleden',
    false,
    adjective
  )
  expect(
    screen.getByRole('button', { name: /overleden · adjective · deceased/ })
  ).toBeEnabled()
})

it('offers to move the existing exact phrase before looking up published meanings or calling AI', async () => {
  jest.mocked(findOwnedPhrase).mockResolvedValueOnce({
    wordId: 'phrase-id',
    collectionId: TRANSFER_OWNER,
    collectionName: 'Lesson 1',
  })
  render(
    <AddWordWorkflow
      userId={TRANSFER_OWNER}
      collections={collections}
      initialCollectionId={TRANSFER_OTHER}
      canAnalyze
      followingEnabled
    />
  )
  fireEvent.change(screen.getByLabelText(INPUT), {
    target: { value: 'Ik  heb er zin in' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Analyze' }))
  expect(
    await screen.findByRole('button', { name: 'Move to selected collection' })
  ).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Open card' })).toHaveAttribute(
    'href',
    `/app/collections/${TRANSFER_OWNER}/words/phrase-id`
  )
  expect(findOwnedPhrase).toHaveBeenCalledWith(
    TRANSFER_OWNER,
    'Ik heb er zin in'
  )
  expect(lookupPublishedMeanings).not.toHaveBeenCalled()
  expect(analyzeWordVariant).not.toHaveBeenCalled()
})
it('opens an exact published phrase without resolving an infinitive first', async () => {
  jest.mocked(findOwnedPhrase).mockResolvedValueOnce(null)
  jest
    .mocked(lookupPublishedMeanings)
    .mockResolvedValueOnce({ ...document, entries: [document.entries[0]] })
  render(
    <AddWordWorkflow
      userId={TRANSFER_OWNER}
      collections={collections}
      initialCollectionId={TRANSFER_OTHER}
      canAnalyze
      followingEnabled
    />
  )
  fireEvent.change(screen.getByLabelText(INPUT), {
    target: { value: 'Ik heb er zin in' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Analyze' }))
  expect(await screen.findByText('Published meaning')).toBeInTheDocument()
  expect(lookupPublishedMeanings).toHaveBeenCalledWith(
    TRANSFER_OWNER,
    'Ik heb er zin in',
    true,
    expect.any(Function),
    true
  )
  expect(analyzeWordVariant).not.toHaveBeenCalled()
})

it('ignores a late choice response after entering another word', async () => {
  let finish!: () => void
  const analyze = jest.mocked(analyzeWordVariant)
  const choices = [
    {
      lemma: 'overleden',
      partOfSpeech: 'adjective',
      translations: { en: 'deceased', ru: 'покойный' },
    },
    {
      lemma: 'overlijden',
      partOfSpeech: 'verb',
      translations: { en: 'to pass away', ru: 'скончаться' },
    },
  ]
  analyze
    .mockResolvedValueOnce({ kind: 'choices', choices })
    .mockImplementationOnce(
      () =>
        new Promise(resolve => {
          finish = () => resolve({ kind: 'choices', choices })
        })
    )
  render(
    <AddWordWorkflow
      userId={TRANSFER_OWNER}
      initialCollectionId={TRANSFER_OTHER}
      collections={collections}
      canAnalyze
    />
  )
  const field = screen.getByLabelText(INPUT)
  fireEvent.change(field, { target: { value: 'overleden' } })
  fireEvent.click(screen.getByRole('button', { name: 'Analyze' }))
  fireEvent.click(await screen.findByRole('button', { name: /deceased/ }))
  fireEvent.change(field, { target: { value: 'huis' } })
  await act(async () => finish())
  expect(field).toHaveValue('huis')
  expect(screen.queryByText('Choose a meaning')).toBeNull()
  expect(screen.queryByText(/deceased/)).toBeNull()
})

it('keeps the input after discovery fails and asks for confirmation on a cached retry', async () => {
  const choice = {
    lemma: 'schuchterheid',
    partOfSpeech: 'noun',
    article: 'de' as const,
    translations: { en: 'shyness', ru: 'застенчивость' },
  }
  const analyze = jest.mocked(analyzeWordVariant)
  analyze
    .mockRejectedValueOnce(new Error('Could not load word meanings.'))
    .mockResolvedValueOnce({ kind: 'choices', choices: [choice] })
    .mockRejectedValueOnce(new Error('Connection lost'))
  render(
    <AddWordWorkflow
      userId={TRANSFER_OWNER}
      initialCollectionId={TRANSFER_OTHER}
      collections={collections}
      canAnalyze
    />
  )
  fireEvent.change(screen.getByLabelText(INPUT), {
    target: { value: choice.lemma },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Analyze' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Could not load word meanings.'
  )
  expect(screen.getByLabelText(INPUT)).toHaveValue(choice.lemma)
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
  await screen.findByRole('heading', { name: 'Is this the meaning you want?' })
  expect(analyze).toHaveBeenCalledTimes(2)
  expect(saveWordToCollection).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: /shyness/ }))
  await screen.findByRole('alert')
  expect(analyze).toHaveBeenLastCalledWith(
    TRANSFER_OWNER,
    choice.lemma,
    false,
    choice
  )
})

it('reports real pending work and puts a single save action between translations and examples', async () => {
  jest
    .mocked(saveAnalyzedWord)
    .mockResolvedValueOnce({ status: 'idle', message: null })
  const update = jest.fn()
  jest.mocked(useWebSettings).mockReturnValue({ settings: {}, update } as never)
  let finish!: () => void, checked!: () => void
  jest.mocked(analyzeWordVariant).mockImplementationOnce(
    () =>
      new Promise(resolve => {
        finish = () =>
          resolve({
            kind: 'analysis',
            metadata: {
              cacheHit: true,
              forceRefresh: false,
              source: 'cache',
              usageCount: 1,
            },
            analysis: parseWordAnalysis({
              dutch_lemma: 'huis',
              translations: { en: ['house'], ru: ['дом'] },
              examples: [{ nl: 'Het huis is groot.', en: 'The house is big.' }],
            }),
          })
      })
  )
  jest.mocked(findOwnedSemanticDuplicate).mockImplementationOnce(
    () =>
      new Promise(resolve => {
        checked = () => resolve(null)
      })
  )
  render(
    <AddWordWorkflow
      userId={TRANSFER_OWNER}
      initialCollectionId={TRANSFER_OTHER}
      initialWord="huis"
      collections={[...collections, { id: TRANSFER_OWNER, name: 'Other' }]}
      canAnalyze
    />
  )
  fireEvent.click(screen.getByRole('button', { name: 'Analyze' }))
  expect(await screen.findByRole('status')).toHaveTextContent('Analyzing…')
  expect(screen.queryByText(/Checked for duplicates|58%/)).toBeNull()
  await act(async () => finish())
  expect(screen.getByRole('status')).toHaveTextContent(
    'Checking for duplicates…'
  )
  const save = screen.getByRole('button', { name: 'Save word' })
  expect(save).toBeDisabled()
  await act(async () => checked())
  expect(save).toBeEnabled()
  expect(screen.queryByText(/Checking for duplicates/)).toBeNull()
  expect(
    screen.getByText('дом').compareDocumentPosition(save) &
      Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy()
  expect(
    save.compareDocumentPosition(screen.getByText('Het huis is groot.')) &
      Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy()
  const target = screen.getByRole('combobox', { name: 'Save to collection' })
  fireEvent.change(target, { target: { value: TRANSFER_OWNER } })
  fireEvent.click(save)
  await waitFor(() => expect(saveAnalyzedWord).toHaveBeenCalledTimes(1))
  expect(
    jest.mocked(saveAnalyzedWord).mock.calls[0][1].get('collectionId')
  ).toBe(TRANSFER_OWNER)
})
