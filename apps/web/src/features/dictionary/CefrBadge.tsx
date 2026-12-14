import { Badge } from '@/components/ui/Badge'
import type { DictionaryCardMetadata } from './content'

export function CefrBadge({
  dictionary,
}: {
  dictionary?: DictionaryCardMetadata
}) {
  if (!dictionary) return null
  const { level, status } = dictionary.cefr
  if (level && status === 'estimated') {
    return (
      <Badge tone="accent">
        <span
          role="img"
          title="Estimated CEFR level"
          aria-label={`Estimated CEFR level ${level}`}
        >
          ≈ {level}
        </span>
      </Badge>
    )
  }
  return level && status === 'reviewed' ? (
    <Badge tone="success">{level} · reviewed</Badge>
  ) : (
    <Badge>CEFR unknown</Badge>
  )
}
