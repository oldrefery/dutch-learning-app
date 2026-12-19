/** @jest-environment @stryker-mutator/jest-runner/jest-env/node */
import { createClient } from '@/lib/supabase/server'
import { INITIAL_AUTH_FORM_STATE } from '@/lib/auth/types'
import { login, signup } from './actions'

jest.mock('next/cache', () => ({ revalidatePath: jest.fn() }))
jest.mock('next/navigation', () => ({ redirect: jest.fn() }))
jest.mock('@/lib/supabase/server', () => ({ createClient: jest.fn() }))
jest.mock('@/lib/site-origin', () => ({
  getSiteOrigin: () => 'https://woordenaar.example',
}))

const signUp = jest.fn()
const signInWithPassword = jest.fn()
const password = '  space inside and around  '
const form = () => {
  const values = new FormData()
  values.set('email', '  Learner@example.com ')
  values.set('password', password)
  values.set('confirmPassword', password)
  values.set('next', '/share/collection')
  return values
}

beforeEach(() => {
  jest.clearAllMocks()
  jest.mocked(createClient).mockResolvedValue({
    auth: { signUp, signInWithPassword },
  } as unknown as Awaited<ReturnType<typeof createClient>>)
})

test('normalizes email only and preserves the same password for native and web sign-in', async () => {
  signUp.mockResolvedValue({ data: { session: null }, error: null })
  const result = await signup(INITIAL_AUTH_FORM_STATE, form())
  expect(result.status).toBe('success')
  expect(signUp).toHaveBeenCalledWith({
    email: 'learner@example.com',
    password,
    options: {
      emailRedirectTo:
        'https://woordenaar.example/auth/callback?flow=signup&next=%2Fshare%2Fcollection',
    },
  })
  signInWithPassword.mockResolvedValue({
    error: { message: 'Email not confirmed' },
  })
  expect((await login(INITIAL_AUTH_FORM_STATE, form())).message).toContain(
    'Confirm your email'
  )
  expect(signInWithPassword).toHaveBeenCalledWith({
    email: 'learner@example.com',
    password,
  })
})

test('rejects a password mismatch even if only whitespace differs', async () => {
  const values = form()
  values.set('confirmPassword', password.trim())
  expect(
    (await signup(INITIAL_AUTH_FORM_STATE, values)).fieldErrors?.confirmPassword
  ).toBeDefined()
  expect(signUp).not.toHaveBeenCalled()
})

test('offers a retry instead of confirmation when signup is rate limited', async () => {
  signUp.mockResolvedValue({
    data: {},
    error: { status: 429, message: 'limit' },
  })
  expect(await signup(INITIAL_AUTH_FORM_STATE, form())).toEqual({
    status: 'error',
    message: expect.stringContaining('Wait a minute'),
  })
})
