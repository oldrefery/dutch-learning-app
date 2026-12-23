'use client'
import { useMemo, type ComponentProps } from 'react'
import {
  preparePrepositionMaterial,
  scopePrepositions,
  selectSpellingMaterial,
  scopeArticles,
  permits,
} from '@woordenaar/domain'
import {
  PracticeGate,
  useLearningProfile,
} from '@/features/settings/useLearningProfile'
import { LearningSettings } from '@/features/settings/LearningSettings'
import { VocabularyPractice } from './VocabularyPractice'

export function ScopedPractice(
  props: ComponentProps<typeof VocabularyPractice>
) {
  const { scope, revision, loading, store, key } = useLearningProfile(
    props.userId,
    true
  )
  const material = useMemo(
    () =>
      props.material || scope?.mode === 'guided'
        ? scopePrepositions(
            props.material ?? preparePrepositionMaterial([]),
            scope,
            revision
          )
        : undefined,
    [props.material, scope, revision]
  )
  const spelling = useMemo(
    () => selectSpellingMaterial(props.spelling ?? [], scope),
    [props.spelling, scope]
  )
  const questions = useMemo(
    () => ({
      articles: scopeArticles(props.questions.articles, scope),
      prepositions: permits(scope, 'prepositions', ['present', 'plural'])
        ? props.questions.prepositions
        : [],
    }),
    [props.questions, scope]
  )
  if (loading) return <p role="status">Проверяем настройки…</p>
  return (
    <PracticeGate.Provider value={store}>
      <div className="my-4">
        <LearningSettings owner={props.userId} />
      </div>
      <VocabularyPractice
        {...props}
        key={key}
        questions={questions}
        material={material}
        spelling={spelling}
      />
    </PracticeGate.Provider>
  )
}
