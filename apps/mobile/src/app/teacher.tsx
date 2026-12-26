import { Stack, useLocalSearchParams, useRouter } from 'expo-router'
import { spellingSyncEnabled } from '@woordenaar/domain'
import { useLearningProfile } from '@/hooks/useLearningProfile'
import { useApplicationStore } from '@/stores/useApplicationStore'
import { TeacherLessonScreen } from '@/components/ReviewFlow/TeacherLessonScreen'
import { TextThemed, ViewThemed } from '@/components/Themed'
import { ReviewFlowButton } from '@/components/ReviewFlow/ReviewFlowButton'
import { ROUTES } from '@/constants/Routes'

export default function Teacher() {
  const owner = useApplicationStore(s => s.currentUserId)
  const localOnly = useApplicationStore(
    s => s.userAccessLevel !== 'full_access'
  )
  const profile = useLearningProfile(owner ?? '', true)
  const { collection, view } = useLocalSearchParams<{
    collection?: string
    view?: string
  }>()
  const router = useRouter()
  const words = useApplicationStore(s => s.words)
  const loading = useApplicationStore(
    s => s.wordsLoading || s.collectionsLoading
  )
  const collections = useApplicationStore(s => s.collections)
    .filter(c => c.user_id === owner)
    .map(c => ({ id: c.collection_id, name: c.name }))
  const back = () =>
    router.canGoBack() ? router.back() : router.replace(ROUTES.TABS.COLLECTIONS)
  const allowed =
    owner &&
    profile.scope &&
    spellingSyncEnabled(process.env.EXPO_PUBLIC_SUPABASE_URL) &&
    (collection === undefined || collections.some(c => c.id === collection))
  const base =
    owner && profile.scope
      ? {
          localOnly,
          owner,
          scope: profile.scope,
          revision: profile.revision,
          collection,
        }
      : undefined
  return (
    <ViewThemed style={{ flex: 1 }}>
      <Stack.Screen
        options={{
          title: 'Teacher',
          headerBackTitle: 'Back',
          headerTransparent: false,
        }}
      />
      {profile.loading || (loading && !words.length) ? (
        <TextThemed style={{ padding: 20 }}>Проверяем настройки…</TextThemed>
      ) : allowed && base ? (
        <TeacherLessonScreen
          key={profile.key + collection + localOnly + view}
          insights={view === 'insights'}
          base={base}
          cards={words}
          collections={collections}
          back={back}
        />
      ) : (
        <ReviewFlowButton label="Back to collections" onPress={back} />
      )}
    </ViewThemed>
  )
}
