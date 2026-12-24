import { Pressable } from 'react-native'
import { TextThemed } from '@/components/Themed'
import { Colors } from '@/constants/Colors'
import { useNormalizedColorScheme } from '@/hooks/useNormalizedColorScheme'
import { reviewFlowStyles as styles } from './styles'

export function ReviewFlowButton({
  label,
  onPress,
  disabled = false,
  testID,
  expanded,
  hint,
  actions,
  onAction,
}: {
  label: string
  onPress: () => void
  disabled?: boolean
  testID?: string
  expanded?: boolean
  hint?: string
  actions?: { name: string; label: string }[]
  onAction?: (action: string) => void
}) {
  const theme = Colors[useNormalizedColorScheme()]
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityActions={actions}
      onAccessibilityAction={
        onAction
          ? e => {
              if (!disabled) onAction(e.nativeEvent.actionName)
            }
          : undefined
      }
      accessibilityState={{ disabled, expanded }}
      style={({ pressed }) => [
        styles.button,
        {
          borderColor: theme.border,
          backgroundColor: theme.backgroundSecondary,
          opacity: disabled ? 0.5 : pressed ? 0.75 : 1,
        },
      ]}
    >
      <TextThemed style={styles.label}>{label}</TextThemed>
    </Pressable>
  )
}
