import { fireEvent, render } from '@testing-library/react-native'
import { Pressable, Text } from 'react-native'
import { GlassHeader } from '../GlassHeader'

it('lets a long card title wrap while keeping its action accessible', async () => {
  const onClose = jest.fn()
  const title =
    'Wie niet waagt, die niet wint en blijft altijd op dezelfde plek'
  const view = await render(
    <GlassHeader
      title={title}
      multilineTitle
      renderBackground={false}
      rightSlot={
        <Pressable accessibilityRole="button" onPress={onClose}>
          <Text>Close</Text>
        </Pressable>
      }
    />
  )

  expect(view.getByText(title)).toBeVisible()
  expect(view.getByText(title).props.numberOfLines).toBeUndefined()
  await fireEvent.press(view.getByRole('button', { name: 'Close' }))
  expect(onClose).toHaveBeenCalledTimes(1)
})
