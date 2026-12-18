import Link from 'next/link'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { CreateCollectionForm } from './CreateCollectionForm'
import { createCollection } from './actions'

jest.mock('./actions', () => ({ createCollection: jest.fn() }))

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
      <CreateCollectionForm />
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
