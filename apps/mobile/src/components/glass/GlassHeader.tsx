import React from 'react'
import { View, StyleSheet, useColorScheme } from 'react-native'
import { Pressable } from 'react-native-gesture-handler'
import { PlatformBlurView } from '@/components/PlatformBlurView'
import { Colors } from '@/constants/Colors'
import { TextThemed } from '@/components/Themed'
import { GlassHeaderDefaults } from '@/constants/GlassConstants'
import { usePreferReducedTransparency } from '@/hooks/usePreferReducedTransparency'

export type GlassHeaderProps = {
  title?: string
  multilineTitle?: boolean
  leftSlot?: React.ReactNode
  rightSlot?: React.ReactNode
  roundedTop?: boolean
  withHairline?: boolean
  height?: number
  renderBackground?: boolean
  onPress?: () => void
}

export const GlassHeader: React.FC<GlassHeaderProps> = ({
  title,
  multilineTitle = false,
  leftSlot,
  rightSlot,
  roundedTop = true,
  withHairline = true,
  height = GlassHeaderDefaults.height,
  renderBackground = true,
  onPress,
}) => {
  const colorScheme = useColorScheme()
  const isDarkMode = colorScheme === 'dark'
  const reduceTransparency = usePreferReducedTransparency()

  const intensity = isDarkMode
    ? GlassHeaderDefaults.intensityDark
    : GlassHeaderDefaults.intensityLight
  const fallbackColor = isDarkMode
    ? Colors.transparent.white05
    : Colors.transparent.white50

  const wrapperStyle = [
    styles.wrapper,
    multilineTitle ? { minHeight: height } : [styles.overlay, { height }],
    {
      borderTopLeftRadius: roundedTop ? 16 : 0,
      borderTopRightRadius: roundedTop ? 16 : 0,
    },
  ]

  const headerContent = (
    <>
      {renderBackground &&
        (reduceTransparency ? (
          <View
            style={{
              ...StyleSheet.absoluteFill,
              backgroundColor: fallbackColor,
            }}
          />
        ) : (
          <PlatformBlurView
            tint={GlassHeaderDefaults.tint}
            intensity={intensity}
            fallbackColor={fallbackColor}
            style={StyleSheet.absoluteFill}
            blurMethod={'dimezisBlurView'}
          />
        ))}
      {withHairline && (
        <View
          style={{
            position: 'absolute',
            bottom: 0,
            left: 0,
            right: 0,
            height: 1,
            backgroundColor: isDarkMode
              ? Colors.transparent.hairlineDark
              : Colors.transparent.hairlineLight,
          }}
        />
      )}
      <View
        style={[
          styles.content,
          multilineTitle ? styles.expandingContent : styles.fixedContent,
        ]}
      >
        <View style={styles.side}>{leftSlot}</View>
        <View style={styles.center}>
          {title ? (
            <TextThemed
              style={[styles.title, multilineTitle && styles.multilineTitle]}
              numberOfLines={multilineTitle ? undefined : 1}
            >
              {title}
            </TextThemed>
          ) : null}
        </View>
        <View style={[styles.side, { alignItems: 'flex-end' }]}>
          {rightSlot}
        </View>
      </View>
    </>
  )

  if (onPress) {
    return (
      <Pressable onPress={onPress} cancelable={false} style={wrapperStyle}>
        {headerContent}
      </Pressable>
    )
  }

  return <View style={wrapperStyle}>{headerContent}</View>
}

const styles = StyleSheet.create({
  wrapper: {
    zIndex: 10,
    overflow: 'hidden',
  },
  overlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
  },
  content: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
  },
  expandingContent: {
    flexGrow: 1,
    paddingVertical: 8,
  },
  fixedContent: {
    flex: 1,
  },
  side: {
    width: 64,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: 18,
    fontWeight: '600',
  },
  multilineTitle: {
    width: '100%',
    textAlign: 'center',
  },
})

export default GlassHeader
