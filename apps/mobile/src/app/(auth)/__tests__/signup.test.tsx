import { fireEvent, render } from '@testing-library/react-native'
import { router } from 'expo-router'
import { useSimpleAuth } from '@/contexts/SimpleAuthProvider'
import SignupScreen from '../signup'

jest.mock('@/contexts/SimpleAuthProvider')
Object.assign(jest.requireMock('expo-router'), {
  router: { push: jest.fn(), replace: jest.fn() },
  Link: ({ children }: { children: React.ReactNode }) => children,
})
jest.mock('@/components/auth/GoogleSignInButton', () => ({
  GoogleSignInButton: () => null,
}))
jest.mock('@/components/auth/AppleSignInButton', () => ({
  AppleSignInButton: () => null,
}))

test('stays on errors, offers sign-in after confirmation and clears passwords when correcting the address', async () => {
  const submitId = 'signup-button'
  const signup = jest
    .fn()
    .mockResolvedValueOnce('failed')
    .mockResolvedValueOnce('confirm-email')
  ;(useSimpleAuth as jest.Mock).mockReturnValue({
    testSignUp: signup,
    clearError: jest.fn(),
    loading: false,
  })
  const ui = await render(<SignupScreen />)
  await fireEvent.changeText(
    ui.getByTestId('signup-email-input'),
    'learner@example.com'
  )
  for (const id of ['signup-password-input', 'signup-confirm-password-input'])
    await fireEvent.changeText(ui.getByTestId(id), 'pass1234')
  await fireEvent.press(ui.getByTestId(submitId))
  expect(router.push).not.toHaveBeenCalled()
  expect(ui.queryByText('Check your email')).toBeNull()
  await fireEvent.press(ui.getByTestId(submitId))
  expect(ui.getByText('Check your email')).toBeTruthy()
  expect(ui.queryByTestId(submitId)).toBeNull()
  await fireEvent.press(ui.getByText('Change email'))
  expect(ui.getByTestId('signup-email-input').props.value).toBe(
    'learner@example.com'
  )
  expect(ui.getByTestId('signup-password-input').props.value).toBe('')
  expect(ui.getByTestId('signup-confirm-password-input').props.value).toBe('')
})
