import { useEffect, useMemo } from 'react'
import { PracticeClock } from '@woordenaar/domain'
import { studyTime } from '@/features/goals/studyTime'
import { usePracticeClock } from './usePracticeClock'
export function useStudyTime(owner: string, active: boolean) {
  const recorder = useMemo(() => studyTime(owner), [owner])
  const clock = useMemo(
    () => recorder?.clock ?? new PracticeClock(),
    [recorder]
  )
  usePracticeClock(clock)
  useEffect(() => {
    if (!active || !recorder) return
    clock.wait(false)
    clock.touch()
    return () => {
      clock.wait(true)
      void recorder.flush()
    }
  }, [clock, active, recorder])
  return active
    ? {
        onPointerDownCapture: recorder?.touch,
        onKeyDownCapture: recorder?.touch,
      }
    : {}
}
