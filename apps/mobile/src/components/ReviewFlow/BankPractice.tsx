import { useEffect, useState } from 'react'
import {
  scopeKey,
  type LearningScope,
  type ExerciseCatalog,
} from '@woordenaar/domain'
import { useBeforePractice } from '@/hooks/useLearningProfile'
import { exerciseCatalog } from '@/services/prepositionExchange'
import { Lesson } from './MiniLesson'
import { reviewFlowStyles as styles } from './styles'
import { ReviewFlowButton as Button } from './ReviewFlowButton'
import { ScrollView } from 'react-native'

type Deck = Awaited<ReturnType<ExerciseCatalog['lesson']>>
export function useBankPractice(
  owner: string,
  scope: LearningScope | undefined,
  mode: 'mistakes' | 'prepositions',
  enabled: boolean,
  library?: import('@woordenaar/domain').GrammarLibrary
) {
  const before = useBeforePractice()
  const key = scope && enabled ? owner + scopeKey(scope) + mode : ''
  const [available, setAvailable] = useState('')
  const [opened, setOpened] = useState<{ key: string; deck: Deck }>()
  const [busy, setBusy] = useState(false)
  const filter = {
    [mode]: true,
    thematic: true,
    cards: library?.flatMap(c => c.pins ?? []),
  }
  const deck = opened?.key === key ? opened.deck : undefined
  useEffect(() => {
    if (!scope || !key || deck) return
    let alive = true
    const client = exerciseCatalog(owner, scope.language)
    void client?.deck(scope, { [mode]: true, thematic: true }).then(items => {
      if (alive) setAvailable(items.length ? key : '')
    })
    return () => {
      alive = false
    }
  }, [key, mode, deck, owner, scope])
  if (!scope || !key) return {}
  const back = () => {
    setAvailable('')
    setOpened(undefined)
  }
  if (deck) {
    const lesson = (
      <Lesson
        owner={owner}
        scope={scope}
        word={deck.word}
        recorder={deck.recorder}
        catalog={[]}
        before={run => deck.guard(run, before, back)}
        back={back}
        route={mode === 'mistakes' ? 'mistakes' : 'normal'}
        measure={mode === 'prepositions' ? 'theme' : 'grammar'}
      />
    )
    return {
      lesson: (
        <ScrollView
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
          automaticallyAdjustKeyboardInsets
          contentInsetAdjustmentBehavior="automatic"
        >
          {lesson}
        </ScrollView>
      ),
    }
  }
  if (available !== key) return {}
  const start = async () => {
    setBusy(true)
    try {
      const fresh = await exerciseCatalog(owner, scope.language)?.lesson(
        scope,
        filter
      )
      if (!fresh) return back()
      await before(() => setOpened({ key, deck: fresh }))
    } finally {
      setBusy(false)
    }
  }
  const ru = scope.language === 'ru'
  const label =
    mode === 'mistakes'
      ? ru
        ? 'Разобрать ошибки в новых фразах'
        : 'Practise mistakes in new sentences'
      : ru
        ? 'Предлоги в тематических примерах'
        : 'Prepositions in topic examples'
  return {
    button: (
      <Button disabled={busy} label={label} onPress={() => void start()} />
    ),
  }
}
