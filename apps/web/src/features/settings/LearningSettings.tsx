'use client'
import { useState } from 'react'
import {
  starterScope,
  openScope,
  scopeMessages,
  profileHelp,
  acceptsLine,
  stages,
  topicKeys,
  topicNames,
  scopeKey,
  changeTopic,
  type LearningScope,
  type TopicStage,
} from '@woordenaar/domain'
import { profileEditable, useLearningProfile } from './useLearningProfile'

export function LearningSettings({ owner }: { owner: string }) {
  const { store, profile, status, revision } = useLearningProfile(owner)
  const [expanded, setExpanded] = useState(false)
  if (!store || !profileEditable) return null
  const busy = status === 'loading' || status === 'syncing'
  const save = (next: LearningScope) => void store.save(next, revision)
  const open = profile.mode === 'open'
  const language = profile.language
  const summary = open
    ? 'Все материалы'
    : scopeKey({ ...profile, language: 'ru' }) === scopeKey(starterScope)
      ? 'Пока только настоящее'
      : 'Свои темы'
  return (
    <section
      className="dw-surface grid gap-3 p-4"
      lang="ru"
      aria-label="Грамматика"
    >
      <button
        className="flex flex-wrap items-center justify-between gap-2 text-left"
        aria-expanded={expanded}
        type="button"
        onClick={() => setExpanded(!expanded)}
      >
        <span className="font-semibold">Что я уже проходил</span>
        <span className="dw-support">
          {summary} {expanded ? '−' : '+'}
        </span>
      </button>
      {expanded && (
        <>
          <p className="dw-support">{profileHelp}</p>
          {acceptsLine(profile, 'wachten-op', 'Ik wacht ___ de bus.') && (
            <p className="font-medium" lang="nl">
              Ik wacht … de bus.
            </p>
          )}
          <button
            type="button"
            className="dw-button dw-button--secondary"
            disabled={busy}
            onClick={() => save({ ...starterScope, language })}
          >
            Пока только настоящее
          </button>
          <label className="grid gap-1">
            Язык заданий и объяснений
            <select
              disabled={busy}
              className="dw-input"
              value={language}
              onChange={e =>
                save({
                  ...profile,
                  language: e.target.value === 'en' ? 'en' : 'ru',
                })
              }
            >
              <option value="ru">Русский</option>
              <option value="en">English</option>
            </select>
          </label>
          {topicKeys.map(k => (
            <label
              key={k}
              className="grid items-center gap-1 border-t border-neutral-300 py-2 sm:grid-cols-2 dark:border-neutral-700"
            >
              <span>{topicNames[k]}</span>
              <select
                disabled={busy}
                className="dw-input min-w-0"
                value={profile.topics[k]}
                onChange={e =>
                  save(
                    changeTopic(
                      profile,
                      k,
                      Number(e.target.value) as TopicStage
                    )
                  )
                }
              >
                {stages.map((s, i) => (
                  <option value={i} key={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
          ))}
          <p className="dw-support">
            В полном режиме возможны любые времена и примеры без проверки
            сложности.
          </p>
          <button
            type="button"
            disabled={busy || open}
            className="dw-button dw-button--secondary"
            onClick={() => save({ ...openScope, language })}
          >
            Разрешить все материалы
          </button>
        </>
      )}
      {scopeMessages[status] && (
        <p role="status" className="dw-support">
          {scopeMessages[status]}
        </p>
      )}
    </section>
  )
}
