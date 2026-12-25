import { useRouter, type Href } from 'expo-router'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { TextThemed } from '@/components/Themed'
import { useState, useEffect } from 'react'
import { View } from 'react-native'
import { spellingSyncEnabled, toLocalDateKey } from '@woordenaar/domain'
import { ReviewFlowButton } from '@/components/ReviewFlow/ReviewFlowButton'
export function TeacherLink({
  collection,
  home,
}: {
  collection?: string
  home?: { owner: string; due: number }
}) {
  const router = useRouter()
  const [later, defer] = useState(false)
  const key = home ? 'woordenaar:teacher:later:' + home.owner : undefined
  useEffect(() => {
    if (!key) return
    let mounted = true
    void AsyncStorage.getItem(key)
      .then(d => {
        if (mounted && d === toLocalDateKey(new Date())) defer(true)
      })
      .catch(() => {})
    return () => {
      mounted = false
    }
  }, [key])
  if (later || !spellingSyncEnabled(process.env.EXPO_PUBLIC_SUPABASE_URL))
    return null
  return (
    <View style={{ gap: 6, marginVertical: 6 }}>
      {home && (
        <TextThemed>
          {home.due
            ? 'Before review, try recalling your words without hints.'
            : 'Try a short lesson with your own words.'}
        </TextThemed>
      )}
      <ReviewFlowButton
        label={home ? 'Study with Teacher · 5 min' : 'Study with Teacher'}
        onPress={() =>
          router.push(
            (collection
              ? { pathname: '/teacher', params: { collection } }
              : '/teacher') as Href
          )
        }
      />
      {home && (
        <ReviewFlowButton
          label="Later"
          onPress={() => {
            defer(true)
            if (key)
              void AsyncStorage.setItem(key, toLocalDateKey(new Date())).catch(
                () => {}
              )
          }}
        />
      )}
    </View>
  )
}
