import type { KeyboardEvent } from 'react'
import { Button } from '@/components/ui/Button'

// The lesson focuses the prompt on entry and after a retry. Keep shortcuts
// local to that prompt and its answers, including lessons inside a dialog.
export function choiceKey(event: KeyboardEvent<HTMLElement>) {
  const { target, key, currentTarget } = event
  if (
    event.defaultPrevented ||
    event.nativeEvent.isComposing ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    !(target instanceof HTMLElement) ||
    !target.matches('[data-practice-prompt], [data-practice-choice]')
  )
    return

  if (key === 'Enter' || key === ' ') {
    // Let the button handle a single native activation.
    if (event.repeat && target.hasAttribute('data-practice-choice'))
      event.preventDefault()
    return
  }

  const direction = key === 'ArrowRight' ? 1 : key === 'ArrowLeft' ? -1 : 0
  if (!direction && !/^[1-9]$/.test(key)) return
  const options = Array.from(
    currentTarget.querySelectorAll<HTMLButtonElement>(
      'button[data-practice-choice]'
    )
  )
  if (!options.length) return
  if (!direction) {
    const option = options[Number(key) - 1]
    if (!option || option.disabled) return
    event.preventDefault()
    if (!event.repeat) option.click()
    return
  }

  const enabled = options.filter(o => !o.disabled)
  if (!enabled.length) return
  event.preventDefault()
  const at = enabled.findIndex(o => o === target)
  const from = at < 0 && direction < 0 ? 0 : at
  enabled[(from + direction + enabled.length) % enabled.length].focus()
}

type ChoiceProps = {
  disabled?: boolean
  selected?: string | null
  onChoose: (option: string) => void
}

export function PracticeChoices({
  options,
  disabled,
  selected,
  onChoose,
}: ChoiceProps & { options: readonly string[] }) {
  return (
    <div className="flex flex-wrap gap-3">
      {options.map((option, index) => (
        <PracticeChoice
          key={option}
          option={option}
          index={index}
          selected={selected}
          disabled={disabled}
          onChoose={onChoose}
        />
      ))}
    </div>
  )
}

export function PracticeChoice({
  option,
  index,
  selected,
  disabled,
  onChoose,
}: ChoiceProps & { option: string; index: number }) {
  const key = index < 9 && !disabled ? String(index + 1) : undefined
  return (
    <Button
      data-practice-choice=""
      type="button"
      variant={selected === option ? 'primary' : 'secondary'}
      aria-pressed={selected === undefined ? undefined : selected === option}
      aria-keyshortcuts={key}
      disabled={disabled}
      lang="nl"
      onClick={() => onChoose(option)}
    >
      {key && (
        <kbd
          aria-hidden="true"
          className="hidden rounded border border-current px-1 text-xs [@media(hover:hover)]:inline"
        >
          {key}
        </kbd>
      )}
      {option}
    </Button>
  )
}
