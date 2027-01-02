import React from 'react'
import { fireEvent, render, waitFor } from '@testing-library/react-native'
import { DeleteCollectionSheet } from '../glass/modals/DeleteCollectionSheet'

jest.mock('../glass/modals/GlassModalCenter', () => ({
  GlassModalCenter: ({ children }: { children: React.ReactNode }) => children,
}))
const snapshot = {
  ownerId: 'me',
  sourceId: 'from',
  sourceName: 'Travel',
  sourceShared: true,
  wordIds: ['one', 'two'],
}
const target = { id: 'to', name: 'Dutch', isShared: true }
const onConfirm = jest.fn(async () => undefined)
const props = { onConfirm, onClose: jest.fn() }
beforeEach(() => jest.clearAllMocks())
it('navigates back without submitting and requires consent before sharing', async () => {
  const ui = await render(
    <DeleteCollectionSheet
      {...props}
      selection={{ snapshot, canMove: true, targets: [target] }}
    />
  )
  await fireEvent.press(ui.getByText('Delete words too'))
  await fireEvent.press(ui.getByText('Back'))
  expect(onConfirm).not.toHaveBeenCalled()
  await fireEvent.press(ui.getByText('Move to an existing collection'))
  await fireEvent.press(ui.getByText('Dutch (shared)'))
  expect(ui.getByText(/Move 2 words to/)).toBeDisabled()
  await fireEvent.press(ui.getByRole('checkbox'))
  await fireEvent.press(ui.getByText(/Move 2 words to/))
  await waitFor(() =>
    expect(onConfirm).toHaveBeenCalledWith({ mode: 'move', target })
  )
})
it('offers a new destination with no other collection', async () => {
  const ui = await render(
    <DeleteCollectionSheet
      {...props}
      selection={{
        snapshot: { ...snapshot, wordIds: ['one'] },
        canMove: true,
        targets: [],
      }}
    />
  )
  expect(ui.queryByText('Move to an existing collection')).toBeNull()
  await fireEvent.press(ui.getByText('Move to a new collection'))
  expect(ui.getByText(/Move 1 word/)).toBeDisabled()
  await fireEvent.changeText(
    ui.getByLabelText('New private collection name'),
    'School'
  )
  await fireEvent.press(ui.getByText(/Move 1 word to/))
  await waitFor(() =>
    expect(onConfirm).toHaveBeenCalledWith({ mode: 'create', name: 'School' })
  )
})
it('requires a separate destructive action for nonempty collections', async () => {
  const ui = await render(
    <DeleteCollectionSheet
      {...props}
      selection={{ snapshot, canMove: true, targets: [target] }}
    />
  )
  await fireEvent.press(ui.getByText('Delete words too'))
  expect(onConfirm).not.toHaveBeenCalled()
  await fireEvent.press(ui.getByText('Delete collection and 2 words'))
  await waitFor(() =>
    expect(onConfirm).toHaveBeenCalledWith({ mode: 'delete' })
  )
})
it('keeps the empty collection confirmation simple', async () => {
  const ui = await render(
    <DeleteCollectionSheet
      {...props}
      selection={{
        snapshot: { ...snapshot, wordIds: [] },
        canMove: true,
        targets: [],
      }}
    />
  )
  expect(ui.getByText('Delete')).toBeEnabled()
  expect(ui.queryByText('Move to a new collection')).toBeNull()
})
