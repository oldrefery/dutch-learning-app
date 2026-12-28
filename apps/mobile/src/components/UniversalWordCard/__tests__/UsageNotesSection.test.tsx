import React from 'react'
import { fireEvent, render } from '@testing-library/react-native'
import type { Text as NativeText } from 'react-native'
import { createMockWord } from '@/__tests__/helpers/factories'
import { useNormalizedColorScheme } from '@/hooks/useNormalizedColorScheme'
import { UniversalWordCard, WordCardPresets } from '../UniversalWordCard'

jest.mock('react-native-worklets', () => ({
  scheduleOnRN: jest.fn(),
}))
jest.mock('react-native-gesture-handler', () => ({
  Pressable: jest.requireActual('react-native').Pressable,
}))

jest.mock('@/components/glass/buttons/GlassIconButton', () => ({
  GlassIconButton: () => null,
}))

jest.mock('@/components/CopyButton', () => ({
  CopyButton: () => null,
}))

jest.mock('@/components/SelectableText', () => ({
  SelectableText: ({
    children,
    ...props
  }: React.PropsWithChildren<Record<string, unknown>>) => {
    const mockReact = jest.requireActual<typeof import('react')>('react')
    const { Text: MockText } = jest.requireActual<{ Text: typeof NativeText }>(
      'react-native'
    )
    return mockReact.createElement(MockText, props, children)
  },
}))

jest.mock('@/hooks/useNormalizedColorScheme', () => ({
  useNormalizedColorScheme: jest.fn(() => 'light'),
}))

const mockUseNormalizedColorScheme =
  useNormalizedColorScheme as jest.MockedFunction<
    typeof useNormalizedColorScheme
  >

const usageNotes = {
  summary:
    'Woning is common in formal descriptions of housing; huis is more conversational.',
  contrasts: [
    {
      term: 'huis',
      distinction: 'The everyday word for a house or home.',
      example: {
        nl: 'We wonen in een klein huis.',
        en: 'We live in a small house.',
        ru: 'Мы живём в маленьком доме.',
      },
    },
    {
      term: 'thuis',
      distinction: 'Describes being at home, not the physical dwelling.',
    },
  ],
}

const word = createMockWord({ usage_notes: usageNotes })

describe.each(['light', 'dark'] as const)(
  '%s Usage & Nuance rendering',
  theme => {
    beforeEach(() => {
      mockUseNormalizedColorScheme.mockReturnValue(theme)
    })

    it.each([
      ['review', WordCardPresets.review.config],
      ['Word Detail', WordCardPresets.modal.config],
    ])('renders structured guidance in %s', async (_surface, config) => {
      const result = await render(
        <UniversalWordCard word={word} config={config} />
      )

      expect(result.getByTestId('usage-nuance-section')).toBeTruthy()
      expect(result.getByText('AI-generated guidance')).toBeTruthy()
      expect(result.getByText(usageNotes.summary)).toBeTruthy()
      expect(result.getByText('huis')).toBeTruthy()
      expect(result.getByText('🇷🇺 Мы живём в маленьком доме.')).toBeTruthy()
      expect(result.toJSON()).toMatchSnapshot()
    })
  }
)

it('hides the section for legacy words without usage notes', async () => {
  const result = await render(
    <UniversalWordCard
      word={createMockWord({ usage_notes: null })}
      config={WordCardPresets.modal.config}
    />
  )

  expect(result.queryByTestId('usage-nuance-section')).toBeNull()
})

it('shows only the active image in the analysis preview and lets the user change it', async () => {
  const photo = 'https://example.test/house.jpg'
  const onChangeImage = jest.fn()
  const result = await render(
    <UniversalWordCard
      word={createMockWord({ image_url: photo })}
      config={WordCardPresets.analysis.config}
      onChangeImage={onChangeImage}
    />
  )

  expect(result.queryByLabelText(/a brick house/i)).toBeNull()
  expect(
    result.container.queryAll(node => node.props.source?.uri === photo)
  ).toHaveLength(1)
  await fireEvent.press(result.getByLabelText('Change image'))
  expect(onChangeImage).toHaveBeenCalledTimes(1)

  await result.rerender(
    <UniversalWordCard
      word={createMockWord({ image_url: null })}
      config={WordCardPresets.analysis.config}
      onChangeImage={onChangeImage}
    />
  )
  expect(result.getByLabelText(/a brick house/i)).toHaveProp(
    'resizeMode',
    'contain'
  )
  expect(result.getByLabelText('Change image')).toBeTruthy()
})

it('renders a long summary and no contrast cards', async () => {
  const summary = 'Use this form in context. '.repeat(12).trim()
  const result = await render(
    <UniversalWordCard
      word={createMockWord({
        usage_notes: { summary, contrasts: [] },
      })}
      config={WordCardPresets.review.config}
    />
  )

  expect(result.getByText(summary)).toBeTruthy()
  expect(result.queryByText('huis')).toBeNull()
})

it('omits a missing Russian example translation', async () => {
  const result = await render(
    <UniversalWordCard
      word={createMockWord({
        usage_notes: {
          summary: 'A concise summary.',
          contrasts: [
            {
              term: 'gebouw',
              distinction: 'A general word for a building.',
              example: {
                nl: 'Dat gebouw is nieuw.',
                en: 'That building is new.',
              },
            },
          ],
        },
      })}
      config={WordCardPresets.modal.config}
    />
  )

  expect(result.getByText('🇬🇧 That building is new.')).toBeTruthy()
  expect(result.queryByText(/🇷🇺/)).toBeNull()
})

it.each(['zich ontfermen', 'zich ontfermen over'])(
  'shows one full heading and an explicit learning tip for %s',
  async lemma => {
    const v = await render(
      <UniversalWordCard
        word={createMockWord({
          dutch_lemma: lemma,
          article: null,
          part_of_speech: 'verb',
          preposition: 'over',
        })}
        config={WordCardPresets.analysis.config}
      />
    )
    expect(v.getByRole('header', { name: 'zich ontfermen over' })).toBeVisible()
    expect(
      v.getByText(/^(Учите вместе с|Learn together with) over$/)
    ).toBeVisible()
  }
)
