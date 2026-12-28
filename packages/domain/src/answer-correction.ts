import { answerText, matchesAnswer } from './sentence-check'

// Only offsets into the displayed solution travel to the view. Never use
// these presentation hints to decide the score or to record an attempt.
export type AnswerMark = { start: number; end: number }

function tokens(text: string) {
  return Array.from(text.matchAll(/[\p{L}\p{M}\p{N}]+/gu), m => ({
    start: m.index,
    end: m.index + m[0].length,
    value: answerText(m[0]),
  }))
}

function changedLetters(
  input: string,
  word: ReturnType<typeof tokens>[number]
) {
  const { start, end, value } = word
  let left = 0,
    right = 0
  while (left < value.length && value[left] === input[left]) left++
  while (
    right < Math.min(value.length, input.length) - left &&
    value[value.length - right - 1] === input[input.length - right - 1]
  )
    right++
  // A deletion has no letter to mark. Emphasise the corrected word.
  if (left + right >= value.length || end - start !== value.length)
    return { start, end }
  return { start: start + left, end: end - right }
}

export function answerMarks(input: string, answer: string): AnswerMark[] {
  if (!input.trim() || matchesAnswer(input, answer)) return []
  const typed = tokens(input)
  const expected = tokens(answer)
  if (expected.length === typed.length) {
    return expected.flatMap((word, i) =>
      word.value === typed[i].value
        ? []
        : [changedLetters(typed[i].value, word)]
    )
  }
  let first = 0
  while (expected[first] && expected[first].value === typed[first]?.value)
    first++
  let last = expected.length - 1,
    j = typed.length - 1
  while (
    last >= first &&
    j >= first &&
    expected[last].value === typed[j].value
  ) {
    last--
    j--
  }
  return last < first
    ? []
    : [{ start: expected[first].start, end: expected[last].end }]
}

export function gapMarks(prompt: string, sentence: string): AnswerMark[] {
  const [before, after, ...rest] = prompt.split('___')
  if (
    rest.length ||
    after === undefined ||
    !sentence.startsWith(before) ||
    !sentence.endsWith(after)
  )
    return []
  const end = sentence.length - after.length
  return end > before.length ? [{ start: before.length, end }] : []
}

export function markedParts(answer: string, marks: AnswerMark[]) {
  const parts: { text: string; marked: boolean }[] = []
  let cursor = 0
  for (const { start, end } of marks) {
    if (start > cursor)
      parts.push({ text: answer.slice(cursor, start), marked: false })
    parts.push({ text: answer.slice(start, end), marked: true })
    cursor = end
  }
  if (cursor < answer.length)
    parts.push({ text: answer.slice(cursor), marked: false })
  return parts
}
