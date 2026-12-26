import { useEffect, useMemo, useState } from 'react'
import {
  insightLabels,
  reportPool,
  teacherReport,
  type TeacherRequest,
  type TeacherCard,
  type TeacherReport,
} from '@woordenaar/domain'
import { teacherJournal } from './prepositionExchange'
type Props = {
  request: TeacherRequest
  cards: TeacherCard[]
  choose: (focus: 'mixed' | 'fresh' | 'recall', targets?: string[]) => void
}
export function TeacherInsights({ request, cards, choose }: Props) {
  const l = insightLabels(request.scope.language)
  const [query, edit] = useState('')
  const [filter, apply] = useState({ page: 0, search: '' })
  const [result, set] = useState<{
    data: TeacherReport | null
    filter: typeof filter
    cards: TeacherCard[]
  }>()
  const pool = useMemo(() => reportPool(request, cards), [request, cards])
  useEffect(() => {
    let active = true
    teacherReport(
      request,
      pool,
      teacherJournal(request.owner),
      filter.page,
      filter.search
    ).then(
      data => {
        if (active) set({ data: data ?? null, filter, cards })
      },
      () => {
        if (active) set({ data: null, filter, cards })
      }
    )
    return () => {
      active = false
    }
  }, [request, cards, pool, filter])
  const data =
    result && result.filter === filter && result.cards === cards
      ? result.data
      : undefined
  const submit = () => apply({ page: 0, search: query })
  const clear = () => {
    edit('')
    apply({ page: 0, search: '' })
  }
  const check = () => choose('recall', data?.targets)

  const secondary = 'dw-button dw-button--secondary'
  return (
    <section className="dw-surface grid gap-4 p-5 sm:p-7" data-sentry-block="">
      <h2 className="text-xl font-semibold">{l.title}</h2>
      <p className="dw-support">{l.note}</p>
      <form
        className="flex flex-wrap gap-2"
        onSubmit={e => {
          e.preventDefault()
          submit()
        }}
      >
        <input
          type="search"
          className="dw-surface min-w-0 flex-1 p-2"
          aria-label={l.search}
          placeholder={l.search}
          maxLength={160}
          value={query}
          onChange={e => edit(e.target.value)}
        />
        <button className={secondary}>{l.submit}</button>
        {filter.search && (
          <button type="button" className={secondary} onClick={clear}>
            {l.reset}
          </button>
        )}
      </form>
      <p role="status" className="dw-support">
        {data === undefined
          ? l.loading
          : data === null
            ? l.unavailable
            : data.range
              ? l.range + ' · ' + data.range
              : filter.search.trim()
                ? l.noMatches
                : l.empty}
      </p>
      {data === null && (
        <button
          type="button"
          className={secondary}
          onClick={() => apply({ ...filter })}
        >
          {l.retry}
        </button>
      )}
      <div className="flex flex-wrap gap-2">
        {!!data?.targets.length && (
          <button
            type="button"
            className="dw-button dw-button--primary"
            onClick={check}
          >
            {l.check}
          </button>
        )}
        {data?.fresh && (
          <button
            type="button"
            className={secondary}
            onClick={() => choose('fresh')}
          >
            {l.fresh}
          </button>
        )}
        <button
          type="button"
          className={secondary}
          onClick={() => choose('mixed')}
        >
          {l.mixed}
        </button>
      </div>
      {data?.groups.map(group => (
        <section key={group.id} className="grid gap-3">
          <h3 className="dw-label">
            {group.title} · {group.items.length}
          </h3>
          {group.common && <p className="dw-support">{group.common}</p>}
          <ul className="divide-y divide-current/10">
            {group.items.map(item => (
              <li className="py-2 break-words" key={item.id}>
                <strong>{item.label}</strong>
                {!group.common && <p className="dw-support">{item.details}</p>}
              </li>
            ))}
          </ul>
        </section>
      ))}
      <div className="flex gap-2">
        {filter.page > 0 && (
          <button
            type="button"
            className={secondary}
            onClick={() => apply({ ...filter, page: filter.page - 1 })}
          >
            {l.previous}
          </button>
        )}
        {data?.next && (
          <button
            type="button"
            className={secondary}
            onClick={() => apply({ ...filter, page: filter.page + 1 })}
          >
            {l.next}
          </button>
        )}
      </div>
    </section>
  )
}
