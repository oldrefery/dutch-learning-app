import React, { useEffect } from 'react'
import { act, fireEvent, render } from '@testing-library/react-native'
import { AppState } from 'react-native'
import { REVIEW_MODE } from '@/constants/ReviewConstants'
import { NativeReviewSession } from '../NativeReviewSession'
import { createNativeReviewPersistence } from '@/features/review/persistence'
import {
  makeSession,
  userId,
  vocabulary,
} from '@/features/review/__tests__/fixtures'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useApplicationStore } from '@/stores/useApplicationStore'
import * as starterPractice from '@/services/starterPractice'
import { useNormalizedColorScheme } from '@/hooks/useNormalizedColorScheme'
import { createNativeCorrectionTransport } from '@/features/review/correctionTransport'

jest.mock('@/features/review/correctionTransport', () => ({
  createNativeCorrectionTransport: jest.fn(),
}))

jest.mock('@/features/review/persistence', () => ({
  createNativeReviewPersistence: jest.fn(),
}))
jest.mock('react-native-worklets', () => ({ scheduleOnRN: jest.fn() }))
jest.mock('react-native-gesture-handler', () => ({
  Pressable: jest.requireActual('react-native').Pressable,
}))
jest.mock('react-native-safe-area-context', () => ({
  ...jest.requireActual('react-native-safe-area-context'),
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}))
jest.mock('@/hooks/useAudioPlayer', () => ({
  useAudioPlayer: () => ({ playAudio: jest.fn(), isPlaying: false }),
}))
jest.mock('@/hooks/useNormalizedColorScheme', () => ({
  useNormalizedColorScheme: jest.fn(() => 'light'),
}))

// Exercise the real controller/timer with the native route focus boundary simulated.
Object.assign(jest.requireMock('expo-router'), {
  useFocusEffect: (effect: () => void | (() => void)) =>
    useEffect(effect, [effect]),
})
const persist = jest.fn()
const SECOND_WORD = 'Word 2 / 3'
const EXAMPLE_TRANSLATION = /The house is big\./
const GOOD_BUTTON = 'srs-good-button'
const FULL_DETAILS = 'Full details'
const SHOW_ANSWER = 'Show Answer'
const SHEEP = 'het zwarte schaap'
const PREVIOUS_WORD = 'Previous word'
beforeEach(() => {
  jest.useFakeTimers().setSystemTime(new Date('2026-09-06T12:00:00Z'))
  AppState.currentState = 'active'
  persist.mockReset().mockResolvedValue(undefined)
  jest.mocked(createNativeCorrectionTransport).mockReset()
  jest.mocked(createNativeReviewPersistence).mockReturnValue(persist)
  useSettingsStore.setState({
    manualRecognitionByUser: {},
    reviewLanguageByUser: {},
  })
  useApplicationStore.setState({ currentUserId: userId, words: vocabulary })
})
afterEach(() => jest.useRealTimers())

it('wires production session creation through restoration and assessment correction controls', async () => {
  const apply = jest.fn(
    async (
      command: import('@/types/ReviewCorrection').ReviewCorrectionCommand
    ) => ({
      kind: 'confirmed' as const,
      result: {
        eventId: command.event_id,
        wordId: command.word_id,
        revision: command.expected_revision + 1,
        assessment: command.assessment,
      },
    })
  )
  let finishRestoration!: (value: null) => void
  const pendingRestoration = new Promise<null>(resolve => {
    finishRestoration = resolve
  })
  jest.mocked(createNativeCorrectionTransport).mockReturnValue({
    ownsSession: () => true,
    loadPending: () => pendingRestoration,
    apply,
    keepServer: jest.fn(),
  })
  const screen = await render(
    <NativeReviewSession session={makeSession()} userId={userId} />
  )
  expect(screen.getByLabelText('house')).toBeDisabled()
  await act(() => finishRestoration(null))
  await fireEvent.press(screen.getByLabelText('house'))
  await act(async () => {
    await jest.advanceTimersByTimeAsync(600)
  })
  await fireEvent.press(screen.getByLabelText(PREVIOUS_WORD))
  await fireEvent.press(screen.getByLabelText('Change to hard'))
  await act(async () => {})
  expect(screen.getByText('Recorded: hard')).toBeTruthy()
  expect(persist).toHaveBeenCalledTimes(1)
  expect(apply).toHaveBeenCalledTimes(1)
  await fireEvent.press(screen.getByLabelText('Return to current question'))
  expect(screen.getByLabelText('chair')).toBeEnabled()
})

describe.each(['light', 'dark'] as const)(
  'native review in %s theme',
  theme => {
    beforeEach(() =>
      jest.mocked(useNormalizedColorScheme).mockReturnValue(theme)
    )
    it('advances correct answers, opens history/details, and restores the exact pending question', async () => {
      const session = makeSession()
      const screen = await render(
        <NativeReviewSession session={session} userId={userId} />
      )
      await fireEvent.press(screen.getByLabelText('house'))
      await act(async () => {
        await jest.advanceTimersByTimeAsync(600)
      })
      expect(screen.getByText(SECOND_WORD)).toBeTruthy()
      await fireEvent.press(screen.getByLabelText(PREVIOUS_WORD))
      expect(screen.getByText('History 1 / 1')).toBeTruthy()
      await fireEvent.press(screen.getByLabelText(FULL_DETAILS))
      expect(screen.getByText(EXAMPLE_TRANSLATION)).toBeTruthy()
      expect(screen.queryByTestId(GOOD_BUTTON)).toBeNull()
      await fireEvent.press(screen.getByLabelText('Return to current question'))
      expect(screen.getByText(SECOND_WORD)).toBeTruthy()
      expect(screen.getByLabelText('chair')).toBeTruthy()
      expect(persist).toHaveBeenCalledTimes(1)
      expect(screen.toJSON()).toMatchSnapshot()
    })
  }
)

it('reveals the compact answer after an incorrect choice and requires Continue', async () => {
  const screen = await render(
    <NativeReviewSession session={makeSession()} userId={userId} />
  )
  await fireEvent.press(screen.getByLabelText('chair'))
  expect(screen.getByTestId('review-answer')).toBeTruthy()
  expect(screen.getByText('het woord-0')).toBeTruthy()
  expect(screen.getByText(EXAMPLE_TRANSLATION)).toBeTruthy()
  expect(persist).not.toHaveBeenCalled()
  await fireEvent.press(screen.getByLabelText('Continue'))
  await act(async () => {})
  expect(persist).toHaveBeenCalledWith(
    expect.objectContaining({ assessment: 'again' })
  )
  expect(screen.getByText(SECOND_WORD)).toBeTruthy()
})

it.each([
  {
    url: null,
    label: 'A black sheep stands apart from a group of white sheep.',
  },
  {
    url: `${process.env.EXPO_PUBLIC_SUPABASE_URL}/storage/v1/object/public/word-illustrations/${'a'.repeat(64)}.png`,
    label: 'Illustration for het zwarte schaap',
  },
])(
  'reveals one square image only after showing the answer ($label)',
  async ({ url, label }) => {
    const sheep = {
      ...vocabulary[0],
      dutch_lemma: SHEEP,
      article: 'het' as const,
      is_expression: true,
      image_url: url,
    }
    useApplicationStore.setState({ words: [sheep] })
    const screen = await render(
      <NativeReviewSession
        session={{ ...makeSession(REVIEW_MODE.MEANING_RECALL), words: [sheep] }}
        userId={userId}
      />
    )

    expect(screen.queryByLabelText(label)).toBeNull()
    await fireEvent.press(screen.getByLabelText(SHOW_ANSWER))
    const illustration = screen.getByLabelText(label)
    expect(illustration).toHaveProp('resizeMode', 'contain')
    expect(illustration).toHaveStyle({ width: 200, height: 200 })
    if (url) {
      expect(illustration).toHaveProp('source', { uri: url })
      expect(
        screen.queryByLabelText(
          'A black sheep stands apart from a group of white sheep.'
        )
      ).toBeNull()
    }
  }
)

it('retains the saved photo for vocabulary outside the mnemonic set', async () => {
  const photo = 'https://example.test/chair.jpg'
  const chair = { ...vocabulary[1], dutch_lemma: 'stoel', image_url: photo }
  useApplicationStore.setState({ words: [chair] })
  const screen = await render(
    <NativeReviewSession
      session={{ ...makeSession(REVIEW_MODE.MEANING_RECALL), words: [chair] }}
      userId={userId}
    />
  )

  await fireEvent.press(screen.getByLabelText(SHOW_ANSWER))
  const [image] = screen.container.queryAll(
    node => node.props.source?.uri === photo
  )
  expect(image).toHaveProp('resizeMode', 'cover')
})

it('offers only Again or Skip after an early full-card peek', async () => {
  const screen = await render(
    <NativeReviewSession session={makeSession()} userId={userId} />
  )
  await fireEvent.press(screen.getByLabelText(FULL_DETAILS))
  expect(screen.queryByTestId(GOOD_BUTTON)).toBeNull()
  expect(screen.getByTestId('srs-again-button')).toBeTruthy()
  await fireEvent.press(screen.getByLabelText('Skip without rating'))
  expect(screen.getByText('0 reviewed · 1 skipped')).toBeTruthy()
  expect(persist).not.toHaveBeenCalled()
})

it('shows manual ratings when opted in and retains history after completion', async () => {
  useSettingsStore.setState({ manualRecognitionByUser: { [userId]: true } })
  const session = { ...makeSession(), words: vocabulary.slice(0, 1) }
  const screen = await render(
    <NativeReviewSession session={session} userId={userId} />
  )
  await fireEvent.press(screen.getByLabelText('house'))
  expect(persist).not.toHaveBeenCalled()
  await fireEvent.press(screen.getByTestId('srs-easy-button'))
  await act(async () => {})
  expect(screen.getByText('Session Complete!')).toBeTruthy()
  await fireEvent.press(screen.getByLabelText(PREVIOUS_WORD))
  expect(screen.getByText('Recorded: easy')).toBeTruthy()
  expect(persist).toHaveBeenCalledTimes(1)
})

it('keeps a session across a route remount without recording another answer', async () => {
  const session = makeSession()
  const first = await render(
    <NativeReviewSession session={session} userId={userId} />
  )
  await fireEvent.press(first.getByLabelText('house'))
  await act(async () => {
    await jest.advanceTimersByTimeAsync(600)
  })
  await first.unmount()
  const second = await render(
    <NativeReviewSession session={session} userId={userId} />
  )
  expect(second.getByText(SECOND_WORD)).toBeTruthy()
  expect(persist).toHaveBeenCalledTimes(1)
})

it('reveals recall by tapping the card without treating it as an assisted peek', async () => {
  const screen = await render(
    <NativeReviewSession
      session={makeSession(REVIEW_MODE.MEANING_RECALL)}
      userId={userId}
    />
  )
  await fireEvent.press(screen.getByLabelText('Reveal meaning'))
  expect(screen.getByText(EXAMPLE_TRANSLATION)).toBeTruthy()
  await fireEvent.press(screen.getByTestId(GOOD_BUTTON))
  await act(async () => {})
  expect(persist).toHaveBeenCalledWith(
    expect.objectContaining({
      assessment: 'good',
      reviewMode: REVIEW_MODE.MEANING_RECALL,
      answeredCorrectly: null,
    })
  )
})

it('keeps both translations available when switching languages and opening details', async () => {
  const russianExample = 'Он белая ворона.'
  const word = {
    ...vocabulary[0],
    dutch_lemma: SHEEP,
    translations: { en: ['the black sheep', 'outcast'], ru: ['белая ворона'] },
    examples: [
      {
        nl: 'Hij is het zwarte schaap.',
        en: 'He is the black sheep.',
        ru: russianExample,
      },
      { nl: 'Zij is anders.', en: 'She is different.' },
    ],
    cefr_level: 'B1' as const,
    cefr_status: 'estimated' as const,
  }
  useSettingsStore.setState({ reviewLanguageByUser: { another: 'en' } })
  const screen = await render(
    <NativeReviewSession
      session={{
        ...makeSession(REVIEW_MODE.MEANING_RECALL),
        words: [word, vocabulary[1]],
      }}
      userId={userId}
    />
  )
  await fireEvent.press(screen.getByLabelText(SHOW_ANSWER))
  expect(screen.getByText(SHEEP)).toBeTruthy()
  expect(screen.getByLabelText('B1, estimated')).toBeTruthy()
  expect(screen.queryByText(word.translations.ru[0])).toBeNull()
  expect(screen.queryByText(word.examples[1].nl)).toBeNull()
  await fireEvent.press(screen.getByLabelText('Show Russian'))
  expect(screen.getByText(russianExample)).toBeTruthy()
  await fireEvent.press(screen.getByLabelText('Use Russian first'))
  expect(useSettingsStore.getState().reviewLanguageByUser).toEqual({
    another: 'en',
    [userId]: 'ru',
  })
  expect(screen.getByText(word.translations.en[0])).toBeTruthy()
  await fireEvent.press(screen.getByLabelText('Hide English'))
  expect(screen.getByText(word.translations.ru[0])).toBeTruthy()
  expect(screen.queryByText(word.translations.en[0])).toBeNull()
  await fireEvent.press(screen.getByLabelText(FULL_DETAILS))
  expect(screen.getByText(word.examples[1].nl)).toBeTruthy()
  await fireEvent.press(screen.getByLabelText('Back to answer'))
  expect(screen.getByText(russianExample)).toBeTruthy()
  expect(persist).not.toHaveBeenCalled()
  await fireEvent.press(screen.getByTestId(GOOD_BUTTON))
  await fireEvent.press(screen.getByLabelText(SHOW_ANSWER))
  expect(screen.getByText('chair')).toBeTruthy()
  expect(screen.queryByLabelText('Show Russian')).toBeNull()
  expect(persist).toHaveBeenCalledTimes(1)
})

it('falls back to Russian on a production card without English or examples', async () => {
  const word = {
    ...vocabulary[0],
    translations: { en: ['  '], ru: ['дом'] },
    examples: null,
  }
  const screen = await render(
    <NativeReviewSession
      session={{ ...makeSession('dutch-production'), words: [word] }}
      userId={userId}
    />
  )
  await fireEvent.press(screen.getByLabelText(SHOW_ANSWER))
  expect(screen.getByText('дом')).toBeTruthy()
  expect(screen.queryByLabelText('Show English')).toBeNull()
  expect(screen.getByTestId(GOOD_BUTTON)).toBeEnabled()
})

function makeFirstLesson() {
  const session = makeSession('meaning-recall')
  session.config = {
    mode: 'meaning-recall',
    scope: 'starter-practice',
    wordIds: session.words.map(w => w.word_id),
  }
  return session
}

it.each([false, true])(
  'syncs on early exit only if rated (rated=%s)',
  async rated => {
    const flush = jest
      .spyOn(starterPractice, 'flushFirstLesson')
      .mockResolvedValue()
    try {
      const session = makeFirstLesson()
      const screen = await render(
        <NativeReviewSession session={session} userId={userId} />
      )
      await fireEvent.press(screen.getByLabelText(SHOW_ANSWER))
      if (rated) await fireEvent.press(screen.getByTestId(GOOD_BUTTON))
      expect(flush).not.toHaveBeenCalled()
      await fireEvent.press(screen.getByLabelText('Finish session'))
      expect(flush).toHaveBeenCalledTimes(rated ? 1 : 0)
    } finally {
      flush.mockRestore()
    }
  }
)

it('shows the next saved review day only after all three starter answers', async () => {
  const session = makeFirstLesson()
  persist.mockImplementation(async ({ wordId }: { wordId: string }) => {
    useApplicationStore.setState(state => ({
      words: state.words.map(word =>
        word.word_id === wordId
          ? {
              ...word,
              last_reviewed_at: new Date().toISOString(),
              next_review_date: '2026-09-07',
            }
          : word
      ),
    }))
  })
  const screen = await render(
    <NativeReviewSession session={session} userId={userId} />
  )
  for (let i = 0; i < 3; i++) {
    expect(screen.queryByText(/Come back tomorrow/)).toBeNull()
    await fireEvent.press(screen.getByLabelText(SHOW_ANSWER))
    await fireEvent.press(screen.getByTestId(GOOD_BUTTON))
  }
  expect(persist).toHaveBeenCalledTimes(3)
  expect(screen.getByText(/Come back tomorrow/)).toBeTruthy()
})

// These fixtures exercise pre-profile sessions and have no profile endpoint.
jest.mock('@/hooks/useLearningProfile', () => ({
  ...jest.requireActual('@/hooks/useLearningProfile'),
  profileEditable: false,
  useLearningProfile: () => ({
    loading: false,
    store: null,
    profile: jest.requireActual('@woordenaar/domain').openScope,
  }),
}))
