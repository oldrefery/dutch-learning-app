import { useEffect } from 'react'
import type { PracticeClock } from '@woordenaar/domain'

export function usePracticeClock(clock: PracticeClock) {
  useEffect(() => {
    const update = () => clock.visibility(!document.hidden)
    document.addEventListener('visibilitychange', update)
    update()
    return () => {
      document.removeEventListener('visibilitychange', update)
      clock.visibility(false)
    }
  }, [clock])
}
