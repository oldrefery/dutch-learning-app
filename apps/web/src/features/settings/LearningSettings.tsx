'use client'
import { useState } from 'react'
import {
  resetTopics,
  scopeSummary,
  changeStep,
  courseHelp,
  courseFields,
  stepOptions,
  knowledgeGroups,
  changeKnowledge,
  type CourseField,
  type CourseStep,
  openScope,
  scopeMessages,
  profileHelp,
  acceptsLine,
  stages,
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
  const summary = scopeSummary(profile)
  const fields: CourseField[] = ['completed', 'current']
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
        <span lang={language} className="font-semibold">
          {language === 'ru' ? 'Что я уже проходил' : 'What I’ve studied'}
        </span>
        <span lang={language} className="dw-support">
          {summary} {expanded ? '−' : '+'}
        </span>
      </button>
      {expanded && (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            {fields.map(field => (
              <label key={field} className="grid gap-1">
                {courseFields[field]}
                <select
                  className="dw-input"
                  disabled={busy}
                  value={profile.course?.[field] ?? ''}
                  onChange={e =>
                    save(
                      changeStep(
                        profile,
                        field,
                        (e.target.value || null) as CourseStep | null
                      )
                    )
                  }
                >
                  <option value="">Не указана</option>
                  {stepOptions(profile, field).map(level => (
                    <option key={level} value={level}>
                      {level}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          <p className="dw-support">
            {courseHelp}{' '}
            {open
              ? 'Сейчас включены все материалы, включая сложные темы.'
              : profileHelp}
          </p>
          {acceptsLine(profile, 'wachten-op', 'Ik wacht ___ de bus.') && (
            <p className="font-medium" lang="nl">
              Ik wacht … de bus.
            </p>
          )}
          <button
            type="button"
            className="dw-button dw-button--secondary"
            disabled={busy}
            onClick={() => save(resetTopics(profile))}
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
          {knowledgeGroups(profile).map(({ name, topics }, i) => (
            <details
              key={name}
              open={i === 0 || name === 'Другие темы'}
              className="grid gap-2"
            >
              <summary className="cursor-pointer py-2 font-semibold">
                {name}
              </summary>
              {topics.map(({ key, label, stage }) => (
                <label
                  key={key}
                  className="grid items-center gap-1 border-t border-neutral-300 py-2 sm:grid-cols-2 dark:border-neutral-700"
                >
                  <span>{label}</span>
                  <select
                    disabled={busy}
                    className="dw-input min-w-0"
                    value={stage}
                    onChange={e =>
                      save(
                        changeKnowledge(
                          profile,
                          key,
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
            </details>
          ))}
          <p className="dw-support">
            В полном режиме возможны любые времена и примеры без проверки
            сложности.
          </p>
          <button
            type="button"
            disabled={busy || open}
            className="dw-button dw-button--secondary"
            onClick={() =>
              save({
                ...openScope,
                language,
                ...(profile.course && { course: profile.course }),
              })
            }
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
