import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MiniLesson } from './MiniLesson'
const mockRpc = jest.fn()
jest.mock('@/lib/supabase/client', () => ({
  createClient: () => ({ rpc: mockRpc }),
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
test('only starts on request, preserves both values and returns to the same card offline', async () => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function () {
    this.dispatchEvent(new Event('close'))
  }
  mockRpc.mockImplementation(() => {
    throw Error('offline')
  })
  render(<MiniLesson owner="mine" word={w} collection="books" />)
  expect(mockRpc).not.toHaveBeenCalled()
  expect(screen.getByText('Добавить ещё')).toHaveAttribute(
    'href',
    '/app/collections/books/words/new'
  )
  const click = async (text: string) =>
    fireEvent.click(await screen.findByText(text))
  await click('Потренировать это слово')
  await click('op')
  await click('Дальше')
  await click('Открыть ответ')
  await click('Дальше')
  const change = (n: number, v: string) =>
    fireEvent.change(screen.getByLabelText('Пропуск ' + n, { exact: false }), {
      target: { value: v },
    })
  await screen.findByText(
    'В первом пропуске — форма для ik, во втором — предлог'
  )
  change(1, 'wacht')
  change(2, 'private')
  await click('Проверить')
  expect(await screen.findByText('Пропуск 1 верно')).toBeVisible()
  expect(screen.getByDisplayValue('private')).toBeVisible()
  change(2, 'op')
  await click('Проверить')
  await click('Дальше')
  await click('Пропустить')
  await click('Итоги')
  expect(await screen.findByText('Исправлено самостоятельно · 1')).toBeVisible()
  expect(localStorage.getItem('woordenaar:mini:v1:mine')).not.toContain(
    'private'
  )
  await click('К карточке')
  await waitFor(() => expect(screen.queryByText('Урок завершён')).toBeNull())
})
