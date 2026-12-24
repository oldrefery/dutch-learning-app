import { useEffect } from 'react'
import type { PracticeClock } from '@woordenaar/domain'
import { AppState } from 'react-native'
export function usePracticeClock(clock: PracticeClock) {
  useEffect(() => {
    const update = () => clock.visibility(AppState.currentState === 'active')
    const sub = AppState.addEventListener('change', update)
    const blur = AppState.addEventListener('blur', () =>
      clock.visibility(false)
    )
    const focus = AppState.addEventListener('focus', update)
    update()
    return () => {
      sub.remove()
      blur.remove()
      focus.remove()
      clock.visibility(false)
    }
  }, [clock])
}
