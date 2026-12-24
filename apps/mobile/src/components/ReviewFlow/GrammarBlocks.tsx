import { View } from 'react-native'
import { ReviewFlowButton as Button } from './ReviewFlowButton'
import { reviewFlowStyles as styles } from './styles'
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
    <>
      <View style={styles.row}>
        {view.selected.map(b => (
          <Button
            key={b.id}
            label={b.label + ' ×'}
            hint={view.remove}
            disabled={blocked}
            actions={[
              ...(b.earlier ? [{ name: 'decrement', label: view.left }] : []),
              ...(b.later ? [{ name: 'increment', label: view.right }] : []),
            ]}
            onAction={action => {
              const target = action === 'decrement' ? b.earlier : b.later
              if (target) round.arrange(target)
            }}
            onPress={() => round.arrange(b.remove)}
          />
        ))}
      </View>
      <View style={styles.row}>
        {view.bank.map(b => (
          <Button
            key={b.id}
            label={b.label}
            disabled={blocked || b.used}
            onPress={() => round.arrange([...order, b.id])}
          />
        ))}
      </View>
      <Button
        label={view.undo}
        disabled={blocked || !order.length}
        onPress={() => round.arrange(order.slice(0, -1))}
      />
      <Button
        label={check}
        disabled={blocked || !view.ready}
        onPress={submit}
      />
    </>
  )
}
