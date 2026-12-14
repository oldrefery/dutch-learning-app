import { estimateHybrid, type HybridMeaning } from './hybrid.ts'

// Second, blinded assessment of a single meaning. No grade or corpus data in the request.
export const boundaryInstruction = [
  'Schat het vroegste ERK-niveau voor zelfstandig receptief begrip van precies deze Nederlandse betekenis in een nieuwe zin. De vertaling en context bepalen alleen welke betekenis wordt bedoeld.',
  'Controleer stilzwijgend of je de betekenis ook in twee andere gewone situaties herkent zonder uitleg. Een korte zin, een leenwoord of een doorzichtige samenstelling is op zichzelf geen bewijs voor vroege verwerving.',
  'A1 en A2 blijven voor basiswoorden en dagelijkse routines. Kies B1 als de leerling dit begrip doorgaans nodig heeft om over vertrouwde ervaringen, plannen en praktische problemen te communiceren.',
  'Kies B2 voor precieze beschrijvingen buiten de vertrouwde kern, minder gangbare concrete begrippen, beoordeling van een standpunt, nuancering of een specifieke toepassing van een werkwoord. Een voorwerp hoeft niet abstract te zijn om B2 te zijn.',
  'Vergelijk B1 poëzie, voorkomen in de betekenis verhinderen, afzonderlijk met B2 compromis, worstelen met een probleem, commercieel. Gebruik deze ijkpunten voor de vereiste woordenschat, niet voor het onderwerp van de zin.',
  'C1 en C2 blijven mogelijk voor specialistische of stilistisch subtiele betekenissen. Geef een niveau en een betrouwbaarheid tussen 0 en 1, of beide null bij onzekerheid of conflict.',
].join(' ')

type Prediction = Parameters<typeof estimateHybrid>[1]
type Lookup = Parameters<typeof estimateHybrid>[2]
type Meaning = HybridMeaning & { translations: { en: string[]; ru: string[] } }

export function needsBoundaryReview(meaning: Meaning, first: Prediction) {
  return (
    first.outcome === 'estimated' &&
    first.level === 'B1' &&
    first.confidence >= 0.75 &&
    first.confidence <= 1 &&
    Number.isFinite(first.confidence) &&
    ['noun', 'verb', 'adjective'].includes(meaning.part_of_speech) &&
    /^\p{L}+$/u.test(meaning.lemma.normalize('NFC')) &&
    [meaning.translations?.en, meaning.translations?.ru].every(
      xs =>
        Array.isArray(xs) &&
        xs.length === 1 &&
        typeof xs[0] === 'string' &&
        xs[0].trim().length > 0
    )
  )
}

// Offline candidate only. Preserve both the decoded first decision and the
// confidence attached to it. A missing row is never evidence for a later level.
export function singleSense(
  meaning: Meaning,
  first: Prediction,
  second: Prediction,
  lookup: Lookup
) {
  if (first.outcome !== 'estimated' || first.level !== 'B1')
    return estimateHybrid(meaning, first, lookup)
  if (
    !Number.isFinite(first.confidence) ||
    first.confidence < 0.75 ||
    first.confidence > 1
  )
    return { level: null, reason: 'invalid-confidence' }
  const keep = (reason: string) => ({ level: 'B1' as const, reason })
  if (!needsBoundaryReview(meaning, first)) return keep('outside-scope')
  if (
    second.outcome !== 'estimated' ||
    !['B1', 'B2'].includes(second.level) ||
    !Number.isFinite(second.confidence) ||
    second.confidence < 0.75 ||
    second.confidence > 1
  )
    return keep('unconfirmed')
  const signal = lookup(meaning)
  const prior = estimateHybrid(meaning, first, () => signal)
  if (prior.reason === 'late-usage') return prior
  if (second.level !== 'B2' || second.confidence < 0.9)
    return keep('no-b2-vote')
  if (signal.status === 'missing' || signal.status === 'sparse')
    return { level: 'B2' as const, reason: 'semantic-only' }
  if (prior.reason === 'insufficient-evidence' || !signal.evidence)
    return keep('unsafe-match')
  const [a1, a2, b1, b2] = signal.evidence
  if (a1.count > 0 || a2.rate + b1.rate >= b2.rate || b2.count < 2)
    return keep('corpus-veto')
  return { level: 'B2' as const, reason: 'corroborated' }
}
