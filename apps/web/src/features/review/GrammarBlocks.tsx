import { Button } from '@/components/ui/Button'
import type { MiniRound, miniView } from '@woordenaar/domain'
type Props = {
  round: MiniRound
  view: NonNullable<ReturnType<typeof miniView>['blocks']>
  blocked: boolean
  check: string
  submit: () => void
}
export function GrammarBlocks({ round, view, blocked, check, submit }: Props) {
  const order = view.selected.map(b => b.id)

  return (
    <div className="grid gap-3">
      <div aria-live="polite" className="flex flex-wrap gap-2">
        {view.selected.map(b => (
          <div
            key={b.id}
            className="flex flex-wrap items-center rounded border"
          >
            <Button
              variant="ghost"
              aria-label={view.left + ' · ' + b.label}
              disabled={blocked || !b.earlier}
              onClick={() => b.earlier && round.arrange(b.earlier)}
            >
              ←
            </Button>
            <Button
              variant="secondary"
              disabled={blocked}
              aria-label={view.remove + ' · ' + b.label}
              aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight"
              onKeyDown={event => {
                if (!event.altKey) return
                const destination =
                  event.key === 'ArrowLeft'
                    ? b.earlier
                    : event.key === 'ArrowRight'
                      ? b.later
                      : null
                if (destination) {
                  event.preventDefault()
                  round.arrange(destination)
                }
              }}
              onClick={() => round.arrange(b.remove)}
            >
              {b.label} ×
            </Button>
            <Button
              variant="ghost"
              aria-label={view.right + ' · ' + b.label}
              disabled={blocked || !b.later}
              onClick={() => b.later && round.arrange(b.later)}
            >
              →
            </Button>
          </div>
        ))}
      </div>
      <div lang="nl" className="flex flex-wrap gap-2">
        {view.bank.map(b => (
          <Button
            variant="secondary"
            key={b.id}
            disabled={blocked || b.used}
            onClick={() => round.arrange([...order, b.id])}
          >
            {b.label}
          </Button>
        ))}
      </div>
      <Button
        variant="ghost"
        disabled={blocked || !order.length}
        onClick={() => round.arrange(order.slice(0, -1))}
      >
        {view.undo}
      </Button>
      <Button disabled={blocked || !view.ready} onClick={submit}>
        {check}
      </Button>
    </div>
  )
}
