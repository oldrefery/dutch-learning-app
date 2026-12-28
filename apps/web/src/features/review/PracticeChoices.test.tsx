import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { choiceKey, PracticeChoices } from './PracticeChoices'
import { PracticeHeading } from './PracticeFeedback'

test('number keys submit only the displayed options, even from the prompt', async () => {
  const user = userEvent.setup()
  const choose = jest.fn()
  const practice = (disabled: boolean) => (
    <div onKeyDown={choiceKey}>
      <PracticeHeading step="one">Ik … mijn buurman.</PracticeHeading>
      <PracticeChoices
        options={['ken', 'weet', 'kent']}
        onChoose={choose}
        disabled={disabled}
      />
      <button type="button">Hint</button>
      <input />
    </div>
  )
  const { rerender } = render(practice(false))
  const prompt = screen.getByRole('heading')
  await user.keyboard('04123')
  expect(choose.mock.calls).toEqual([['ken'], ['weet'], ['kent']])
  choose.mockClear()
  for (const flags of [
    { isComposing: true },
    { altKey: true },
    { metaKey: true },
    { shiftKey: true },
    { ctrlKey: true },
  ]) {
    fireEvent.keyDown(prompt, { key: '1', ...flags })
    fireEvent.keyDown(prompt, { key: 'ArrowRight', ...flags })
  }
  fireEvent.keyDown(prompt, { key: '1', repeat: true })
  expect(prompt).toHaveFocus()
  await user.keyboard('{ArrowRight}')
  const first = screen.getByRole('button', { name: 'ken' })
  expect(first).toHaveFocus()
  expect(fireEvent.keyDown(first, { key: 'Enter', repeat: true })).toBe(false)
  await user.keyboard('{Tab}{Tab}{Tab}2{ArrowRight}')
  expect(screen.getByRole('button', { name: 'Hint' })).toHaveFocus()
  await user.keyboard('{Tab}13{ArrowLeft}2')
  expect(screen.getByRole('textbox')).toHaveValue('123')
  rerender(practice(true))
  prompt.focus()
  await user.keyboard('1{ArrowLeft}{Enter}')
  expect(prompt).toHaveFocus()
  expect(choose).not.toHaveBeenCalled()
})
