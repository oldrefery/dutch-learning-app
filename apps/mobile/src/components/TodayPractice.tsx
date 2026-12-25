import { useAvailableExercises } from '@/hooks/useAvailableExercises'
import { useCallback, useState } from 'react'
import { AppState, View } from 'react-native'
import { useFocusEffect, useRouter } from 'expo-router'
import {
  noSkills,
  readTodaySkills,
  todayPlan,
  type DailyTarget,
  type PlanPosition,
  type TodaySkills,
} from '@woordenaar/domain'
import { skillHistory, spellingHistory } from '@/services/prepositionExchange'
import { ROUTES } from '@/constants/Routes'
import { useApplicationStore } from '@/stores/useApplicationStore'
import { TextThemed } from './Themed'
import { ReviewFlowButton } from './ReviewFlow/ReviewFlowButton'
import { QuickReviewButton } from './QuickReviewButton'

interface Props {
  owner: string
  day: string
  target: DailyTarget
  count: number
  due: number
  quietWeek?: boolean
  minutes?: number | null
  grammarToday?: boolean
  position: PlanPosition
}

export function TodayPractice({
  owner,
  day,
  target,
  count,
  due,
  position,
  quietWeek,
  minutes,
  grammarToday,
}: Props) {
  const router = useRouter()
  const existing = useApplicationStore(state => !!state.reviewSession)
  const allowed = useAvailableExercises(owner)
  const [snapshot, saveSkills] = useState<{
    allowed?: ReadonlySet<string>
    value: TodaySkills
  }>()
  const skills = snapshot?.allowed === allowed ? snapshot?.value : undefined
  const [revision, retry] = useState(0)
  useFocusEffect(
    useCallback(() => {
      if (position !== 'home') return
      let active = true
      let sequence = revision
      function refresh() {
        const id = ++sequence
        const setSkills = (value: TodaySkills) => saveSkills({ allowed, value })
        void readTodaySkills(
          spellingHistory(owner),
          skillHistory(owner),
          day,
          allowed
        )
          .then(value => {
            if (active && id === sequence) setSkills(value)
          })
          .catch(() => {
            if (active && id === sequence)
              setSkills({ ...noSkills, incomplete: true })
          })
      }
      refresh()
      const subscription = AppState.addEventListener('change', s => {
        if (s === 'active') refresh()
      })
      return () => {
        active = false
        subscription.remove()
      }
    }, [day, owner, position, revision, allowed])
  )
  const review = () =>
    position === 'home'
      ? router.navigate(ROUTES.TABS.REVIEW)
      : router.replace(ROUTES.TABS.REVIEW)
  if (existing) return <QuickReviewButton onReview={review} />
  if (position === 'home' && !skills)
    return <TextThemed>Preparing today’s practice…</TextThemed>
  const plan = todayPlan(
    count,
    target,
    due,
    skills ?? noSkills,
    position,
    quietWeek,
    minutes,
    grammarToday
  )
  const done = plan.next === 'done'
  const start = () => {
    if (useApplicationStore.getState().currentUserId !== owner) return
    if (plan.next === 'grammar')
      router.push({
        pathname: ROUTES.VOCABULARY_PRACTICE,
        params: { grammar: '1' },
      })
    else if (done) router.push(ROUTES.VOCABULARY_PRACTICE)
    else
      router.push({
        pathname: ROUTES.VOCABULARY_PRACTICE,
        params: { today: '1' },
      })
  }
  return (
    <View style={{ gap: 6, marginVertical: 6 }}>
      <TextThemed style={{ fontWeight: '600' }}>
        {position === 'home' ? "Today's practice" : 'Up next'}
        {!done && ' · ~' + plan.minutes + ' min'}
      </TextThemed>
      <TextThemed>
        {done ? plan.message : plan.steps.join('   ·   ')}
      </TextThemed>
      {quietWeek && !minutes && due > 5 && (
        <TextThemed>
          Ease back in with 5 review cards. Your goal stays the same.
        </TextThemed>
      )}
      {plan.incomplete && (
        <ReviewFlowButton
          label="Retry loading mistakes"
          onPress={() => retry(n => n + 1)}
        />
      )}
      {plan.next === 'review' ? (
        <QuickReviewButton onReview={review} today={plan} />
      ) : (
        <ReviewFlowButton
          label={done ? 'Choose an exercise' : plan.label}
          onPress={start}
        />
      )}
      {position === 'home' && (
        <ReviewFlowButton
          label="I have 5 minutes"
          onPress={() => {
            if (useApplicationStore.getState().currentUserId === owner)
              router.push({
                pathname: ROUTES.VOCABULARY_PRACTICE,
                params: { adaptive: '1' },
              })
          }}
        />
      )}
    </View>
  )
}
