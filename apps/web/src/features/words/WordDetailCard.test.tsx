import { render, screen } from '@testing-library/react'
import { parseWordAnalysis } from '@/features/analysis/analysis-contract'
import { buildAnalysisPreview } from '@/features/analysis/analysis-preview'
import { createWordRow } from '@/features/dictionary/__fixtures__/cards'
import { buildWordDetail } from './word-detail'
import { WordDetailCard } from './WordDetailCard'

it.each([
  ['december', 'de', 'december'],
  ['dinsdag', 'de', 'dinsdag'],
  ['Januari', 'de', 'Januari'],
  ['maand', 'de', 'de maand'],
  ['deken', 'de', 'de deken'],
  ['huis', 'het', 'het huis'],
  ['De draad kwijt zijn', 'de', 'De draad kwijt zijn'],
])('renders the right headword for %s', (lemma, article, heading) => {
  const row = createWordRow({
    dutch_lemma: lemma,
    article,
    tts_url: '',
    image_url: null,
  })

  render(<WordDetailCard word={buildWordDetail(row)} />)

  expect(
    screen.getByRole('button', { name: `Play ${lemma}` })
  ).toHaveTextContent('Listen')
  expect(screen.getByRole('heading', { name: heading })).toBeVisible()
})

it('preserves the article already in a cached expression preview', () => {
  const analysis = parseWordAnalysis({
    dutch_original: 'het zwarte schaap',
    dutch_lemma: 'het zwarte schaap',
    part_of_speech: 'expression',
    article: 'het',
    is_expression: true,
    expression_type: 'idiom',
    translations: { en: ['the black sheep'], ru: ['белая ворона'] },
  })

  render(
    <WordDetailCard
      showProgress={false}
      word={buildAnalysisPreview(analysis)}
    />
  )

  expect(
    screen.getByRole('heading', { name: 'het zwarte schaap' })
  ).toBeVisible()
  expect(
    screen.getByRole('img', { name: /a black sheep stands apart/i })
  ).toBeVisible()
})

it('shows the mnemonic in word details and keeps the saved image accessible', () => {
  const photo = 'https://images.unsplash.com/sheep.jpg'
  const description = /a black sheep stands apart/i
  const word = buildWordDetail(
    createWordRow({ dutch_lemma: 'het zwarte schaap', image_url: photo })
  )
  const { rerender } = render(<WordDetailCard word={word} />)

  expect(screen.getByRole('img', { name: description })).toBeVisible()
  expect(
    screen.getByRole('link', { name: 'Open saved image' })
  ).toHaveAttribute('href', photo)

  rerender(<WordDetailCard showSavedImage={false} word={word} />)
  expect(screen.getByRole('img', { name: description })).toBeVisible()
  expect(screen.queryByRole('link', { name: 'Open saved image' })).toBeNull()
})
