import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import {
  presentMaterial,
  openScope,
  starterScope,
  changeTopic,
  preparePrepositionMaterial,
  prepareSpellingMaterial,
  buildVocabularyPracticeQuestions,
  type LearningScope,
} from '@woordenaar/domain'
import { ScopedPractice } from './ScopedPractice'

const mockRpc = jest.fn()
jest.mock('@/lib/supabase/client', () => ({
  createClient: () => ({ rpc: mockRpc }),
}))
const words = [
  {
    word_id: 'wait',
    article: null,
    dutch_lemma: 'wachten',
    part_of_speech: 'verb',
    preposition: 'op',
    translations: { ru: ['ждать'], en: ['wait'] },
    examples: [{ nl: 'We moesten even wachten op de kelner.' }],
  },
]
const props = {
  userId: 'profile-web',
  present: presentMaterial(words),
  material: preparePrepositionMaterial(words),
  spelling: prepareSpellingMaterial(words),
  questions: {
    articles: buildVocabularyPracticeQuestions(words, 'articles'),
    prepositions: [],
  },
}
test('strict default, explicit edits and a remote restriction before the next exercise', async () => {
  localStorage.clear()
  let profile: LearningScope | null = null
  let revision = 0
  mockRpc.mockImplementation((name, args) => {
    if (name !== 'learning_scope_v2') throw Error('offline')
    return {
      abortSignal: async () => {
        if (args.p_profile) {
          profile = args.p_profile
          revision++
        }
        return {
          data: { owner: props.userId, revision, profile, conflict: false },
          error: null,
        }
      },
    }
  })
  render(<ScopedPractice {...props} />)
  fireEvent.click(
    await screen.findByRole('button', { name: 'Настоящее время' })
  )
  fireEvent.click(await screen.findByRole('button', { name: 'van' }))
  expect(await screen.findByText(/Попробуйте ещё раз/)).toBeVisible()
  expect(screen.queryByText('Ik wacht op de bus.')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'op' }))
  expect(await screen.findByText('Вы исправили ответ')).toBeVisible()
  fireEvent.click(screen.getByText('Дальше'))
  fireEvent.change(await screen.findByRole('textbox'), {
    target: { value: 'heb' },
  })
  fireEvent.click(screen.getByText('Проверить'))
  expect(await screen.findByText('Ik heb een kat.')).toBeVisible()
  fireEvent.click(screen.getByText('К выбору заданий'))
  const preps = /Practise prepositions/i
  fireEvent.click(await screen.findByRole('button', { name: preps }))
  fireEvent.click(await screen.findByText(/Practise my expressions/))
  expect(await screen.findByText(/Ik wacht … de bus/)).toBeVisible()
  expect(screen.queryByText(/moesten/)).toBeNull()
  expect(screen.getByText('ждать кого-то или чего-то')).toBeVisible()
  fireEvent.click(screen.getByText('Choose another practice'))
  fireEvent.click(screen.getByText('Что я уже проходил'))
  for (const [name, value] of [
    ['Последняя завершённая ступень', 'A1.1'],
    ['Сейчас изучаю', 'A1.2'],
  ]) {
    fireEvent.change(screen.getByLabelText(name), { target: { value } })
    await waitFor(() => expect(screen.getByLabelText(name)).toBeEnabled())
    expect(screen.getByLabelText(name)).toHaveValue(value)
  }
  const course = { completed: 'A1.1', current: 'A1.2', skills: {} } as const
  expect(profile).toEqual({ ...starterScope, course })
  fireEvent.change(screen.getByLabelText('Предлоги'), {
    target: { value: '0' },
  })
  await waitFor(() =>
    expect(screen.getByRole('button', { name: preps })).toBeDisabled()
  )
  await waitFor(() =>
    expect(profile).toEqual(
      changeTopic({ ...starterScope, course }, 'prepositions', 0)
    )
  )
  fireEvent.click(screen.getByText('Разрешить все материалы'))
  await waitFor(() => expect(profile).toEqual({ ...openScope, course }))
  await waitFor(() =>
    expect(screen.getByRole('button', { name: preps })).toBeEnabled()
  )
  profile = changeTopic(starterScope, 'prepositions', 0)
  revision++
  fireEvent.click(screen.getByRole('button', { name: preps }))
  await waitFor(() =>
    expect(screen.getByRole('button', { name: preps })).toBeDisabled()
  )
  expect(screen.queryByText(/moesten/)).toBeNull()
})
test('unavailable database never enables unrestricted access', async () => {
  mockRpc.mockImplementation(() => {
    throw Error('offline')
  })
  render(<ScopedPractice {...props} userId="offline-web" />)
  expect(await screen.findByText(/Нет подтверждения сервера/)).toBeVisible()
  fireEvent.click(screen.getByText('Что я уже проходил'))
  fireEvent.click(screen.getByText('Разрешить все материалы'))
  expect(await screen.findByText(/Нет подтверждения сервера/)).toBeVisible()
  expect(screen.getAllByText('Пока только настоящее').length).toBeGreaterThan(0)
})
