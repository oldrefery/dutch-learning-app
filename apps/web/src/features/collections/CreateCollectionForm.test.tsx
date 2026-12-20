import Link from 'next/link'
import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { CreateCollectionForm } from './CreateCollectionForm'
import { createCollection } from './actions'

jest.mock('./actions', () => ({ createCollection: jest.fn() }))
const mockRefresh = jest.fn()
jest.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: mockRefresh }),
}))

test('keeps the name after an error and closes the panel on a successful Enter submission', async () => {
  const user = userEvent.setup()
  const save = jest.mocked(createCollection)
  save
    .mockResolvedValueOnce({ status: 'error', message: 'Name already used.' })
    .mockResolvedValueOnce({
      status: 'success',
      collectionId: 'two',
      message: 'Collection created.',
    })
  render(
    <>
      <CreateCollectionForm collectionIds={['two']} />
      <Link id="collection-two" href="/app/collections/two">
        Travel 2
      </Link>
    </>
  )
  await user.click(screen.getByText('New collection'))
  const input = screen.getByLabelText('Collection name')
  await user.type(input, 'Travel{Enter}')
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Name already used.'
  )
  expect(input).toHaveValue('Travel')
  await user.type(input, ' 2{Enter}')
  expect(await screen.findByRole('link', { name: 'Open' })).toHaveAttribute(
    'href',
    '/app/collections/two'
  )
  expect(screen.getByText('Travel 2')).toHaveFocus()
  expect(input).not.toBeVisible()
  expect(save).toHaveBeenCalledTimes(2)
  expect(save.mock.calls[1][1].get('name')).toBe('Travel 2')
  await user.click(screen.getByText('New collection'))
  expect(input).toHaveValue('')
})

test('one insert for rapid submits, then read-only recovery when the row arrives late', async () => {
  const user = userEvent.setup()
  let finish!: () => void
  const write = new Promise<void>(resolve => {
    finish = resolve
  })
  const save = jest
    .mocked(createCollection)
    .mockImplementationOnce(async () => {
      await write
      return { status: 'success', collectionId: 'two', message: 'Created.' }
    })
  const view = (ids: string[] | null) => (
    <>
      <CreateCollectionForm collectionIds={ids} />
      {ids?.includes('two') && (
        <a id="collection-two" href="/two">
          Travel
        </a>
      )}
    </>
  )
  const { rerender } = render(view([]))
  await user.click(screen.getByText('New collection'))
  const input = screen.getByLabelText('Collection name')
  await user.type(input, 'Travel')
  const form = input.closest('form')!
  act(() => {
    fireEvent.submit(form)
    fireEvent.submit(form)
  })
  expect(save).toHaveBeenCalledTimes(1)
  expect(screen.getByRole('button', { name: 'Creating…' })).toBeDisabled()
  await act(async () => finish())
  expect(input).not.toBeVisible()
  expect(screen.getByRole('status')).toHaveTextContent('Created.')
  expect(mockRefresh).toHaveBeenCalledTimes(1)
  rerender(view([]))
  expect(mockRefresh).toHaveBeenCalledTimes(1)
  await user.click(screen.getByRole('button', { name: 'Refresh list' }))
  expect(mockRefresh).toHaveBeenCalledTimes(2)
  rerender(view(null))
  expect(screen.getByRole('link', { name: 'Open' })).toHaveAttribute(
    'href',
    '/app/collections/two'
  )
  rerender(view(['two']))
  expect(screen.getByText('Travel')).toHaveFocus()
  expect(screen.queryByText('Refresh list')).toBeNull()
  expect(save).toHaveBeenCalledTimes(1)
})

test('keeps the submitted name on conflict and clears the old link on edit', async () => {
  const user = userEvent.setup()
  jest.mocked(createCollection).mockResolvedValueOnce({
    status: 'error',
    collectionId: 'one',
    message: null,
    fieldErrors: { name: 'Already exists.' },
  })
  render(<CreateCollectionForm collectionIds={['one']} />)
  await user.click(screen.getByText('New collection'))
  const input = screen.getByLabelText('Collection name')
  await user.type(input, 'Travel{Enter}')
  expect(input).toHaveValue('Travel')
  expect(
    await screen.findByRole('link', { name: 'Open existing collection' })
  ).toHaveAttribute('href', '/app/collections/one')
  await user.type(input, ' 2')
  expect(screen.queryByRole('alert')).toBeNull()
  expect(input).toHaveAttribute('aria-invalid', 'false')
})
