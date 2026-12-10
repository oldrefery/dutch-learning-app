import {
  exchangePractice,
  mobilePracticeDelivery,
} from '@/services/prepositionExchange'
import { useRouter } from 'expo-router'
import { ROUTES } from '@/constants/Routes'
import { useAudio } from '@/contexts/AudioContext'
import { vocabularyPracticeStorageKey } from '@/services/vocabularyPracticeMetrics'
import {
  PrepositionLesson,
  type PrepositionLessonProps,
} from './PrepositionLesson'

export function PrepositionPractice(props: PrepositionLessonProps) {
  const router = useRouter()
  const { playWord, stopAudio } = useAudio()
  return (
    <PrepositionLesson
      {...props}
      exchange={
        mobilePracticeDelivery(props.userId) === 'sync'
          ? exchangePractice
          : undefined
      }
      legacyKey={vocabularyPracticeStorageKey(props.userId)}
      onListen={text => void playWord(text)}
      stopAudio={stopAudio}
      onAdd={text =>
        router.push({
          pathname: ROUTES.TABS.ADD_WORD,
          params: { initialWord: text },
        })
      }
      onCollections={() => router.navigate(ROUTES.TABS.COLLECTIONS)}
    />
  )
}
