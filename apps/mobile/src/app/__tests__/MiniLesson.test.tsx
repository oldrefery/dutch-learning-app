import { fireEvent, render, screen } from '@testing-library/react-native'
import { supabase } from '@/lib/supabaseClient'
import { MiniLesson } from '@/components/ReviewFlow/MiniLesson'
import AsyncStorage from '@react-native-async-storage/async-storage'
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 36, bottom: 22, left: 0, right: 0 }),
}))
jest.mock('@/utils/network', () => ({
  ...jest.requireActual('@/utils/network'),
  subscribeToNetworkChanges: () => () => {},
}))
const w = {
  word_id: 'w',
  dutch_lemma: 'wachten op',
  part_of_speech: 'verb',
  preposition: 'op',
  article: null,
  examples: [{ nl: 'Mijn moeder wacht op mij.' }],
  translations: { ru: ['ждать'], en: ['to wait for'] },
}
test('optional lesson keeps input and lets the user return without saving twice', async () => {
  const memory = new Map<string, string>()
  jest
    .mocked(AsyncStorage.getItem)
    .mockImplementation(async k => memory.get(k) ?? null)
  jest.mocked(AsyncStorage.setItem).mockImplementation(async (k, v) => {
    memory.set(k, v)
  })
  jest.mocked(supabase.rpc).mockImplementation(() => {
    throw Error('offline')
  })
  const add = jest.fn()
  await render(<MiniLesson owner="mine" word={w} add={add} />)
  const tap = async (s: string) => fireEvent.press(await screen.findByText(s))
  await tap('Потренировать это слово')
  await tap('op')
  await tap('Дальше')
  await tap('Пропустить')
  await tap('Дальше')
  const first = await screen.findByLabelText('Пропуск 1')
  expect(first).toHaveProp('returnKeyType', 'next')
  expect(screen.getByLabelText('Пропуск 2')).toHaveProp('returnKeyType', 'done')
  await fireEvent.changeText(first, 'wacht')
  await fireEvent(first, 'submitEditing')
  expect(screen.getByDisplayValue('wacht')).toBeVisible()
  expect(screen.queryByText(/Проверьте ·/)).toBeNull()
  await fireEvent.changeText(screen.getByLabelText('Пропуск 2'), 'private')
  await tap('Проверить')
  expect(await screen.findByText('Пропуск 1 верно')).toBeVisible()
  expect(screen.getByDisplayValue('private')).toBeVisible()
  await fireEvent.changeText(screen.getByLabelText('Пропуск 2'), 'op')
  await tap('Проверить')
  await tap('Дальше')
  await tap('Открыть ответ')
  await tap('Итоги')
  expect(await screen.findByText('Исправлено самостоятельно · 1')).toBeVisible()
  expect(memory.get('woordenaar:mini:v1:mine')).not.toContain('private')
  await tap('К карточке')
  expect(add).not.toHaveBeenCalled()
  await tap('Добавить ещё')
  expect(add).toHaveBeenCalledTimes(1)
})
