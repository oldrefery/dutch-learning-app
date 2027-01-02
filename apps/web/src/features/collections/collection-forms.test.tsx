import { fireEvent, render, screen } from '@testing-library/react'
import { useActionState } from 'react'
import { CreateCollectionForm } from './CreateCollectionForm'
import { DeleteCollectionForm } from './DeleteCollectionForm'
import type { CollectionFormState } from './form-state'
import { INITIAL_COLLECTION_FORM_STATE } from './form-state'
import { RenameCollectionForm } from './RenameCollectionForm'

jest.mock('react', () => {
  const actual = jest.requireActual<typeof import('react')>('react')
  return { ...actual, useActionState: jest.fn() }
})

jest.mock('./actions', () => ({
  createCollection: jest.fn(),
  deleteCollection: jest.fn(),
  renameCollection: jest.fn(),
}))

const mockUseActionState = jest.mocked(useActionState)

const mockFormState = (
  state: CollectionFormState = INITIAL_COLLECTION_FORM_STATE,
  pending = false
) => {
  mockUseActionState.mockReturnValue([state, jest.fn(), pending])
}

describe('collection forms', () => {
  beforeEach(() => mockFormState())

  test('renders the create form and reports validation errors', () => {
    mockFormState({
      status: 'error',
      message: 'Collection was not created.',
      fieldErrors: { name: 'Enter a collection name.' },
    })

    render(<CreateCollectionForm collectionIds={[]} />)
    fireEvent.click(screen.getByText('New collection'))

    expect(screen.getByLabelText('Collection name')).toHaveAttribute(
      'maxlength',
      '50'
    )
    expect(screen.getByLabelText('Collection name')).toHaveAttribute(
      'aria-invalid',
      'true'
    )
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Collection was not created.'
    )
    expect(screen.getByText('Enter a collection name.')).toBeVisible()
  })

  test('prevents a second submit while creating', () => {
    mockFormState(INITIAL_COLLECTION_FORM_STATE, true)
    render(<CreateCollectionForm collectionIds={[]} />)
    fireEvent.click(screen.getByText('New collection'))
    expect(screen.getByRole('button', { name: 'Creating…' })).toBeDisabled()
  })

  test('closes the form and focuses the created collection by ID, even on consecutive successes', () => {
    const view = () => (
      <>
        <CreateCollectionForm collectionIds={['one', 'two']} />
        <a id="collection-one" href="/one">
          One
        </a>
        <a id="collection-two" href="/two">
          Two
        </a>
      </>
    )
    const { rerender } = render(view())
    for (const id of ['one', 'two']) {
      fireEvent.click(screen.getByText('New collection'))
      expect(screen.getByLabelText('Collection name')).toBeVisible()
      mockFormState({
        status: 'success',
        collectionId: id,
        message: 'Collection created.',
      })
      rerender(view())
      expect(screen.getByLabelText('Collection name')).not.toBeVisible()
      expect(screen.getByRole('status')).toHaveTextContent(
        'Collection created.'
      )
      expect(screen.getByRole('link', { name: 'Open' })).toHaveAttribute(
        'href',
        '/app/collections/' + id
      )
      expect(document.getElementById('collection-' + id)).toHaveFocus()
    }
  })

  test('renders rename defaults, field errors, and pending state', () => {
    mockFormState(
      {
        status: 'error',
        message: 'Rename failed.',
        fieldErrors: { name: 'Name is unavailable.' },
      },
      true
    )

    render(
      <RenameCollectionForm collectionId="collection-1" currentName="Travel" />
    )

    expect(screen.getByLabelText('New collection name')).toHaveValue('Travel')
    expect(screen.getByText('Name is unavailable.')).toBeVisible()
    expect(screen.getByRole('alert')).toHaveTextContent('Rename failed.')
    expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled()
  })

  const snapshot = {
    sourceId: 'a',
    sourceName: 'Travel',
    sourceShared: true,
    ownerId: 'owner',
    wordIds: ['one', 'two'],
  }
  const targets = [
    { id: 'b', name: 'Dutch', isShared: true },
    { id: 'c', name: 'Home', isShared: false },
  ]
  test('requires explicit consent before sharing and clears it after a change', () => {
    render(<DeleteCollectionForm snapshot={snapshot} targets={targets} />)
    expect(screen.queryByText('Delete permanently')).toBeNull()
    fireEvent.click(screen.getByText('Move to an existing collection'))
    const select = screen.getByRole('combobox')
    fireEvent.change(select, { target: { value: 'b' } })
    expect(screen.getByText(/Move 2 words to “Dutch”/)).toBeDisabled()
    fireEvent.click(screen.getByRole('checkbox'))
    expect(screen.getByText(/Move 2 words to “Dutch”/)).toBeEnabled()
    fireEvent.change(select, { target: { value: 'c' } })
    expect(screen.queryByRole('checkbox')).toBeNull()
    fireEvent.change(select, { target: { value: 'b' } })
    expect(screen.getByRole('checkbox')).not.toBeChecked()
    fireEvent.click(screen.getByText('Cancel'))
    expect(screen.queryByRole('combobox')).toBeNull()
  })
  test('offers private creation even for the only collection', () => {
    render(
      <DeleteCollectionForm
        snapshot={{ ...snapshot, wordIds: ['one'] }}
        targets={[]}
      />
    )
    expect(screen.queryByText('Move to an existing collection')).toBeNull()
    fireEvent.click(screen.getByText('Move to a new collection'))
    expect(screen.getByText(/Move 1 word and/)).toBeDisabled()
    fireEvent.change(screen.getByLabelText('New private collection name'), {
      target: { value: 'School' },
    })
    expect(screen.getByText(/Move 1 word to “School”/)).toBeEnabled()
    fireEvent.click(screen.getByText('Cancel'))
    fireEvent.click(screen.getByText('Delete words too'))
    expect(screen.getByLabelText('Collection name confirmation')).toBeRequired()
    expect(screen.getByText('Delete permanently')).toBeEnabled()
  })
  test('empty collections need only confirmation and show validation errors', () => {
    mockFormState(
      {
        status: 'error',
        message: 'Deletion failed.',
        fieldErrors: { confirmation: 'The collection name does not match.' },
      },
      true
    )
    render(
      <DeleteCollectionForm
        snapshot={{ ...snapshot, wordIds: [] }}
        targets={targets}
      />
    )
    expect(
      screen.getByLabelText('Collection name confirmation')
    ).toHaveAttribute('aria-invalid', 'true')
    expect(
      screen.getByText('The collection name does not match.')
    ).toBeVisible()
    expect(screen.getByRole('alert')).toHaveTextContent('Deletion failed.')
    expect(screen.getByRole('button', { name: 'Deleting…' })).toBeDisabled()
  })
})
