import {
  ActivityIndicator,
  StyleSheet,
  Text,
  TouchableOpacity,
} from 'react-native'
import { Colors } from '@/constants/Colors'

export function SaveWordButton({
  collection,
  busy,
  onSave,
}: {
  collection?: string
  busy: boolean
  onSave: () => void
}) {
  const title = busy
    ? 'Saving…'
    : collection
      ? 'Save to ' + collection
      : 'Select a collection above'
  return (
    <TouchableOpacity
      testID="save-word-button"
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ busy, disabled: busy || !collection }}
      disabled={busy || !collection}
      onPress={() => {
        onSave()
      }}
      style={styles.button}
    >
      {busy && <ActivityIndicator color="white" />}
      <Text numberOfLines={2} style={styles.text}>
        {title}
      </Text>
    </TouchableOpacity>
  )
}
const styles = StyleSheet.create({
  button: {
    minHeight: 48,
    paddingHorizontal: 16,
    paddingVertical: 12,
    marginVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: 12,
    backgroundColor: Colors.primary.dark,
  },
  text: {
    flexShrink: 1,
    fontSize: 16,
    fontWeight: '600',
    color: 'white',
    textAlign: 'center',
  },
})
