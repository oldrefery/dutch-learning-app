import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { WordIllustrationPicker } from './WordIllustrationPicker'

const invoke = jest.fn()
jest.mock('@/lib/supabase/client', () => ({
  createClient: () => ({ functions: { invoke } }),
}))

it('keeps the existing image selected through preview and changes it on approval', async () => {
  const host = 'https://test.supabase.co'
  const environment = jest.replaceProperty(process, 'env', {
    ...process.env,
    NEXT_PUBLIC_SUPABASE_URL: host,
  })
  try {
    const data = {
      preview: 'data:image/png;base64,abc',
      proof: 'proof',
      expiresAt: 123,
    }
    const objectName = `${'a'.repeat(64)}.png`
    const imageUrl = `${host}/storage/v1/object/public/word-illustrations/${objectName}`
    invoke
      .mockResolvedValueOnce({ data, error: null })
      .mockResolvedValueOnce({ data: { objectName }, error: null })
    const onUse = jest.fn()
    render(
      <WordIllustrationPicker
        dutchLemma="het zwarte schaap"
        onUse={onUse}
        translation="the black sheep"
      />
    )

    fireEvent.click(
      screen.getByRole('button', { name: 'Generate illustration' })
    )
    expect(
      await screen.findByRole('img', { name: 'Generated illustration preview' })
    ).toHaveAttribute('src', data.preview)
    expect(onUse).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Use illustration' }))
    await waitFor(() => expect(onUse).toHaveBeenCalledWith(imageUrl))
    expect(invoke).toHaveBeenLastCalledWith(
      'word-illustration',
      expect.objectContaining({
        body: { action: 'use', ...data },
      })
    )
    expect(
      screen.queryByRole('img', { name: 'Generated illustration preview' })
    ).toBeNull()
  } finally {
    environment.restore()
  }
})
