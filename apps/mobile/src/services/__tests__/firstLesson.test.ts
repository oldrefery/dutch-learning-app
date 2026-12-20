import { nextLessonReview } from '@woordenaar/domain'
import { Platform } from 'react-native'
import { supabase } from '@/lib/supabaseClient'
import {
  prepareFirstLesson,
  recordLessonStep,
  importRemainingLessonCards,
} from '../firstLesson'

jest.mock('@/lib/supabaseClient', () => ({ supabase: { rpc: jest.fn() } }))
jest.mock('@/constants/dictionaryContent', () => ({
  isDictionaryContentEnabled: () => true,
}))
const rpc = supabase.rpc as jest.Mock
const url = process.env.EXPO_PUBLIC_SUPABASE_URL
const platform = Platform.OS
const receipt = {
  collectionId: '11111111-2222-4333-8444-555555555555',
  packId: 'dutch-a1-01',
  version: '1.0.0',
  entryIds: ['1', '2', '3'],
  wordIds: ['kat', 'bos', 'klok'],
}
afterEach(() => {
  Platform.OS = platform
  process.env.EXPO_PUBLIC_SUPABASE_URL = url
  jest.resetAllMocks()
})
test.each(['ios', 'android'] as const)(
  'records %s separately and ignores telemetry outages',
  async os => {
    Platform.OS = os
    rpc
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ data: receipt })
    await recordLessonStep('owner', 'shown')
    expect(await prepareFirstLesson('owner')).toEqual(receipt)
    expect(rpc).toHaveBeenNthCalledWith(1, 'record_onboarding_step_v1', {
      p_user_id: 'owner',
      p_platform: os,
      p_step: 'shown',
    })
    expect(rpc).toHaveBeenNthCalledWith(2, 'start_first_lesson_v1', {
      p_user_id: 'owner',
      p_platform: os,
      p_day: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    })
  }
)
test('never contacts pilot', async () => {
  process.env.EXPO_PUBLIC_SUPABASE_URL =
    'https://rvxykehwxjxfqckybtdg.supabase.co'
  await recordLessonStep('owner', 'shown')
  await expect(prepareFirstLesson('owner')).rejects.toThrow('unavailable')
  expect(rpc).not.toHaveBeenCalled()
})
test('rejects mixed-owner completion receipts', async () => {
  rpc.mockResolvedValue({ data: [{ user_id: 'other', word_id: 'id' }] })
  await expect(
    importRemainingLessonCards(
      'owner',
      receipt.collectionId,
      receipt.packId,
      receipt.version,
      ['4']
    )
  ).rejects.toThrow()
})

describe('first lesson schedule', () => {
  const jan1 = '2027-01-01'
  const jan3 = '2027-01-03'
  const today = new Date(2026, 11, 31, 18)
  test.each([
    [[jan3, jan1, jan3], 'tomorrow'],
    [['2026-12-31', '2027-01-02', '2027-01-04'], 'today'],
    [['2027-01-06', '2027-01-04', '2027-01-05'], '4 January'],
  ] as const)('uses the earliest saved date in %j', (dates, label) => {
    expect(nextLessonReview(dates, today)).toContain(label)
  })
  test('does not guess when an assessment is missing', () => {
    expect(nextLessonReview([jan1, null, jan3], today)).toBeNull()
    expect(nextLessonReview([jan1], today)).toBeNull()
  })
})
