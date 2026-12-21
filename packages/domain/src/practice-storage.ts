export interface Storage {
  exclusive?: (key: string, work: () => Promise<void>) => Promise<void>
  read: (key: string) => Promise<string | null>
  write: (key: string, value: string) => Promise<void>
}
const pending = new Map<string, Promise<void>>()

// Serialize compare-and-save even when the previous screen is unmounting.
export async function serialize(key: string, work: () => Promise<void>) {
  const next = (pending.get(key) ?? Promise.resolve())
    .catch(() => {})
    .then(work)
  pending.set(key, next)
  try {
    await next
  } finally {
    if (pending.get(key) === next) pending.delete(key)
  }
}
