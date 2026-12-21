import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { buildVocabularyPracticeQuestions } from '@woordenaar/domain'
import { VocabularyPractice } from './VocabularyPractice'
import { syncVocabularyPracticeMetrics } from './vocabularyPracticeMetrics'
import { createClient } from '@/lib/supabase/client'

jest.mock('@/lib/supabase/client', () => ({ createClient: jest.fn() }))

test('shows the gap, checks the saved article and records an attempt apart from review', () => {
  const userId = 'practice-owner'
  const key = `woordenaar:vocabulary-practice:${userId}`
  localStorage.removeItem(key)
  const articles = buildVocabularyPracticeQuestions(
    [
      {
        word_id: 'house',
        dutch_lemma: 'het huis',
        part_of_speech: 'noun',
        article: 'het',
        preposition: null,
        examples: null,
      },
    ],
    'articles'
  )
  try {
    render(
      <VocabularyPractice
        userId={userId}
        questions={{ articles, prepositions: [] }}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Practise de and het' }))
    expect(
      screen.getByRole('heading', { name: '[ontbrekend lidwoord] huis' })
    ).toBeVisible()
    expect(screen.queryByText('het huis')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'het' }))
    expect(screen.getByRole('status')).toHaveTextContent('Correct. het huis')
    fireEvent.click(screen.getByRole('button', { name: 'See results' }))
    expect(screen.getByRole('status')).toHaveTextContent('1 of 1 correct')
    expect(
      JSON.parse(localStorage.getItem(key) ?? '{}')[articles[0].id]
    ).toEqual(
      expect.objectContaining({
        first: expect.objectContaining({ correct: true }),
      })
    )
  } finally {
    localStorage.removeItem(key)
  }
})

test('reports paired practice counts from browser storage with a stable installation ID', async () => {
  const flag = process.env.NEXT_PUBLIC_VOCABULARY_METRICS_ENABLED
  const userId = 'metrics-owner'
  const key = `woordenaar:vocabulary-practice:${userId}`
  const installationKey = `${key}:metrics-installation`
  const rpc = jest.fn().mockResolvedValue({ data: true, error: null })
  jest
    .mocked(createClient)
    .mockReturnValue({ rpc } as unknown as ReturnType<typeof createClient>)
  process.env.NEXT_PUBLIC_VOCABULARY_METRICS_ENABLED = 'true'
  localStorage.setItem(
    key,
    JSON.stringify({
      'prepositions:local-word-id:op': {
        first: { date: '2026-11-24', correct: true },
        afterWeek: { date: '2026-12-01', correct: false },
      },
    })
  )

  try {
    await syncVocabularyPracticeMetrics(userId, key)
    const installationId = localStorage.getItem(installationKey)
    expect(installationId).toMatch(/^[a-f0-9-]{36}$/)
    await syncVocabularyPracticeMetrics(userId, key)
    const request = [
      'record_vocabulary_practice_metric',
      {
        p_user_id: userId,
        p_installation_id: installationId,
        p_platform: 'web',
        p_kind: 'prepositions',
        p_pairs: 1,
        p_first_correct: 1,
        p_week_correct: 0,
      },
    ]
    expect(rpc.mock.calls).toEqual([request, request])
  } finally {
    localStorage.removeItem(key)
    localStorage.removeItem(installationKey)
    jest.mocked(createClient).mockReset()
    if (flag === undefined)
      delete process.env.NEXT_PUBLIC_VOCABULARY_METRICS_ENABLED
    else process.env.NEXT_PUBLIC_VOCABULARY_METRICS_ENABLED = flag
  }
})

test('offers topics for an empty library, then restores feedback without recording a pilot attempt', async () => {
  const { preparePrepositionMaterial, prepositionSessionKey } =
    await import('@woordenaar/domain')
  const userId = 'practice-topics'
  const material = preparePrepositionMaterial([])
  const exercise = (
    <VocabularyPractice
      userId={userId}
      questions={{ articles: [], prepositions: [] }}
      material={material}
    />
  )
  const open = () =>
    fireEvent.click(
      screen.getByRole('button', { name: 'Practise prepositions' })
    )
  const first = render(exercise)
  open()
  fireEvent.click(await screen.findByRole('button', { name: 'Travel' }))
  const op = await screen.findByRole('button', { name: 'op' })
  expect(screen.queryByText(/Wachten takes op/)).toBeNull()
  fireEvent.click(op)
  expect(await screen.findByText(/Wachten takes op/)).toBeVisible()
  first.unmount()
  render(exercise)
  open()
  expect(
    await screen.findByRole('button', { name: 'Next question' })
  ).toBeVisible()
  expect(screen.getByRole('status')).toHaveTextContent(
    'Correct. Ik wacht op de bus.'
  )
  expect(
    localStorage.getItem('woordenaar:vocabulary-practice:' + userId)
  ).toBeNull()
  localStorage.removeItem(prepositionSessionKey(userId))
})

test('opens the weekly input from synced history and sends a hinted answer under the signed-in owner', async () => {
  const prior = process.env.NEXT_PUBLIC_PREPOSITION_PRACTICE_MODE
  process.env.NEXT_PUBLIC_PREPOSITION_PRACTICE_MODE = 'sync'
  const { preparePrepositionMaterial, prepositionSessionKey, toLocalDateKey } =
    await import('@woordenaar/domain')
  const owner = 'web-connected-qa'
  const day = new Date()
  day.setDate(day.getDate() - 7)
  const history = {
    'wachten-op': {
      seen: [],
      first: {
        day: toLocalDateKey(day),
        correct: true,
        material: 'personal',
        method: 'choice',
      },
    },
  }
  const material = preparePrepositionMaterial([
    {
      word_id: 'w',
      dutch_lemma: 'wachten',
      part_of_speech: 'verb',
      preposition: 'op',
      examples: [{ nl: 'Ik wacht op mijn vriend.' }],
    },
  ])
  const rpc = jest.fn(() => ({
    abortSignal: async () => ({ data: history, error: null }),
  }))
  jest
    .mocked(createClient)
    .mockReturnValue({ rpc } as unknown as ReturnType<typeof createClient>)
  try {
    render(
      <VocabularyPractice
        userId={owner}
        questions={{ articles: [], prepositions: [] }}
        material={material}
      />
    )
    fireEvent.click(
      screen.getByRole('button', { name: 'Practise prepositions' })
    )
    fireEvent.click(
      await screen.findByRole('button', { name: 'Practise my expressions · 1' })
    )
    expect(
      await screen.findByRole('textbox', { name: 'Your preposition' })
    ).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Show options' }))
    fireEvent.click(await screen.findByRole('button', { name: 'op' }))
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith(
        'sync_preposition_practice_v3',
        expect.objectContaining({
          p_user_id: owner,
          p_events: expect.arrayContaining([
            expect.objectContaining({
              kind: 'recall',
              hinted: true,
              correct: true,
            }),
          ]),
        })
      )
    )
  } finally {
    localStorage.removeItem(prepositionSessionKey(owner))
    if (prior === undefined)
      delete process.env.NEXT_PUBLIC_PREPOSITION_PRACTICE_MODE
    else process.env.NEXT_PUBLIC_PREPOSITION_PRACTICE_MODE = prior
  }
})

test('checks a whole phrase with a hidden answer and allows a second round without saving the text', async () => {
  const key = 'woordenaar:vocabulary-practice:spelling-owner'
  render(
    <VocabularyPractice
      userId="spelling-owner"
      spelling={[
        {
          wordId: 'sheep',
          answer: 'het zwarte schaap',
          prompt: 'белая ворона',
          context: 'Hij is … van de familie.',
          level: 'B1',
          topics: ['all', 'phrases'],
        },
      ]}
      questions={{ articles: [], prepositions: [] }}
    />
  )
  const click = (name: string) =>
    fireEvent.click(screen.getByRole('button', { name }))
  click('Practise spelling')
  click('Expressions and fixed prepositions · 1')
  expect(screen.queryByText('het zwarte schaap')).toBeNull()
  const field = () => screen.getByRole('textbox', { name: 'Your Dutch answer' })
  expect(field()).toHaveAttribute('spellcheck', 'false')
  fireEvent.change(field(), { target: { value: 'het zwarte schap' } })
  click('Check answer')
  expect(screen.getByRole('status')).toHaveTextContent('Missing “a”.')
  click('See results')
  click('Practise mistakes · 1')
  expect(field()).toHaveValue('')
  fireEvent.change(field(), { target: { value: 'het zwarte schaap' } })
  click('Check answer')
  expect(screen.getByRole('status')).toHaveTextContent('Correct.')
  click('See results')
  expect(screen.getByText('1 of 1 correct')).toBeVisible()
  expect(localStorage.getItem(key)).toBeNull()
  click('Choose a topic')
  await screen.findByRole('button', { name: 'My mistakes · 1' })
  click('Choose another practice')
  click('Practise spelling')
  await screen.findByRole('button', { name: 'My mistakes · 1' })
  click('My mistakes · 1')
  expect(screen.getByText('0 of 1 recovered · 0 due')).toBeVisible()
  expect(screen.getByText('het zwarte schaap')).toBeVisible()
  const raw = localStorage.getItem('woordenaar:spelling:v1:spelling-owner')
  expect(raw).not.toContain('het zwarte')
  expect(JSON.parse(raw!).rows).toEqual([
    { word_id: 'sheep', day: expect.any(String), correct: false },
  ])
  click('Practise early · 1')
  expect(screen.queryByText('het zwarte schaap')).toBeNull()
  click('Choose a topic')
  click('Choose another practice')
  expect(
    screen.getByRole('button', { name: 'Practise spelling' })
  ).toHaveFocus()
})

test('offers a due spelling card from a second device without exposing the answer', async () => {
  const prior = process.env.NEXT_PUBLIC_SUPABASE_URL
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://127.0.0.1:54321'
  const { toLocalDateKey, spellingHistoryKey } =
    await import('@woordenaar/domain')
  const yesterday = new Date()
  yesterday.setDate(yesterday.getDate() - 1)
  const owner = 'spelling-connected'
  const day = toLocalDateKey(yesterday)
  const rpc = jest.fn((_name: string, args: { p_events: unknown[] }) => ({
    abortSignal: async () => ({
      data: args.p_events.length
        ? args.p_events
        : [{ word_id: 'card', day, correct: false }],
      error: null,
    }),
  }))
  jest
    .mocked(createClient)
    .mockReturnValue({ rpc } as unknown as ReturnType<typeof createClient>)
  try {
    render(
      <VocabularyPractice
        userId={owner}
        spelling={[
          {
            wordId: 'card',
            answer: 'de zeestraat',
            prompt: 'strait',
            topics: ['all'],
            context: null,
            level: null,
          },
        ]}
        questions={{ articles: [], prepositions: [] }}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Practise spelling' }))
    fireEvent.click(
      await screen.findByRole('button', { name: 'Practise due · 1' })
    )
    expect(screen.queryByText('de zeestraat')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Show answer' }))
    await waitFor(() =>
      expect(rpc).toHaveBeenLastCalledWith('sync_spelling_practice_v1', {
        p_user_id: owner,
        p_events: [
          { word_id: 'card', day: toLocalDateKey(new Date()), correct: false },
        ],
      })
    )
  } finally {
    localStorage.removeItem(spellingHistoryKey(owner))
    if (prior === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL
    else process.env.NEXT_PUBLIC_SUPABASE_URL = prior
  }
})
