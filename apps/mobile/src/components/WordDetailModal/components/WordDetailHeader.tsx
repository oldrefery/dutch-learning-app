import React from 'react'
import { TouchableOpacity } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { Colors } from '@/constants/Colors'
import { styles } from '../styles'
import { GlassHeader } from '@/components/glass/GlassHeader'

interface WordHeaderProps {
  dutchLemma: string | null
  article: string | null
  onClose: () => void
}

export default function WordHeader({ dutchLemma, onClose }: WordHeaderProps) {
  return (
    <GlassHeader
      title={dutchLemma ?? ''}
      multilineTitle
      rightSlot={
        <TouchableOpacity
          testID="modal-close-button"
          style={styles.closeButton}
          onPress={onClose}
        >
          <Ionicons name="close" size={24} color={Colors.neutral[600]} />
        </TouchableOpacity>
      }
      height={64}
    />
  )
}
