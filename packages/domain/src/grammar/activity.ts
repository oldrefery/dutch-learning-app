// UTC range, UTC range end (exclusive), local minutes east of UTC.
// Nothing runs on a timer and no keystrokes leave the exercise.
export type PracticeSpan = [number, number, number]
const hour = 3600000,
  day = 24 * hour
export class PracticeClock {
  private last?: number
  private offset = 0
  private spans: PracticeSpan[] = []
  private visible = true
  private waiting = false
  constructor(
    private now = Date.now,
    private zone = (ms: number) => -new Date(ms).getTimezoneOffset()
  ) {}
  private reset() {
    this.last = this.visible && !this.waiting ? this.now() : undefined
    if (this.last !== undefined) this.offset = this.zone(this.last)
  }
  visibility(visible: boolean) {
    if (visible === this.visible) return
    if (!visible) this.touch()
    this.visible = visible
    this.reset()
  }
  wait(waiting: boolean) {
    if (waiting === this.waiting) return
    if (waiting) this.touch()
    this.waiting = waiting
    this.reset()
  }
  touch() {
    const a = this.last,
      z = this.offset
    this.reset()
    if (
      a === undefined ||
      this.last === undefined ||
      this.last <= a ||
      z !== this.offset
    )
      return
    const end = Math.min(this.last, a + 60000)
    const prev = this.spans.at(-1)
    if (prev && prev[1] === a && prev[2] === z && end - prev[0] <= hour)
      prev[1] = end
    else if ((!prev || prev[1] <= a) && this.spans.length < 32)
      this.spans.push([a, end, z])
  }
  take() {
    const spans = this.spans
    this.spans = []
    return spans.length ? { spans } : {}
  }
}

// Assign overlapping instants once, before grouping by local day. The earlier
// range owns an overlap, with deterministic tie breaking across devices.
export function activeMilliseconds(
  spans: readonly PracticeSpan[],
  now = Date.now()
) {
  const days: Record<string, number> = {}
  let through = 0
  for (const [a, b, z] of [...spans].sort(
    (x, y) => x[0] - y[0] || x[1] - y[1] || x[2] - y[2]
  )) {
    if (
      ![a, b, z].every(Number.isSafeInteger) ||
      a < 1767225600000 ||
      b > now + 300000 ||
      b <= a ||
      b - a > hour ||
      z < -720 ||
      z > 840 ||
      b <= through
    )
      continue
    let start = Math.max(a, through) + z * 60000
    const stop = b + z * 60000
    while (start < stop) {
      const key = new Date(start).toISOString().slice(0, 10)
      const next = Math.min(stop, (Math.floor(start / day) + 1) * day)
      days[key] = (days[key] ?? 0) + next - start
      start = next
    }
    through = b
  }
  return days
}
