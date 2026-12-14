import type { CefrLevel } from '../../../../packages/domain/src/shared-dictionary.ts'

// Append after the agreement check. The second pass sees neither the first
// prediction nor the reference labels or the lexical frequency evidence.
export const meaningReviewInstruction = [
  'Beoordeel zelfstandig welk ERK-niveau een Nederlandstalige leerder minimaal nodig heeft om deze specifieke Nederlandse betekenis receptief te begrijpen.',
  'Bepaal eerst stilzwijgend de bedoelde betekenis en een tweede normale situatie waarin die betekenis gelijk blijft. Beoordeel wat de leerling zelf moet kennen als vertaling, plaatje en hulp uit de voorbeeldzin wegvallen.',
  'A1: elementaire benoeming en vaste basisformules. A2: frequente, direct bruikbare taal voor een eenvoudige routine zoals boodschappen, eten, reizen, wonen, school of afspraken. Houd gewone handelingen, concrete basiswoorden en basiseigenschappen op A1 of A2.',
  'B1: zelfstandig een ervaring, gebeurtenis, reden of gevolg begrijpen en beschrijven, ook met preciezere woorden buiten de minimale routine. Ook concrete, minder alledaagse begrippen kunnen dit niveau vragen.',
  'Onderscheid wat een beginner voor een routinetaak werkelijk nodig heeft van een woord dat de beginner alleen in deze zin kan raden. Vergelijk A2 de bakker, bakken, zwak met B1 de samenleving, overleggen, onafhankelijk.',
  'B2: breder maatschappelijk betoog of gespecialiseerde beschrijving. C1 en C2: toenemende stilistische, vakinhoudelijke of culturele nuance. Houd het volledige bereik open. Spelling, lengte, leenwoorden en doorzichtige samenstellingen zijn geen beslisregel.',
  'Geef bij een eenduidige lezing level en confidence tussen 0 en 1. Bij onvoldoende bewijs of tegenspraak zijn beide null.',
].join(' ')

type Assessment =
  | { outcome: 'estimated'; level: CefrLevel; confidence: number }
  | { outcome: 'failed' | 'unknown' }
const reliable = (result: Assessment, level: CefrLevel, min: number) =>
  result.outcome === 'estimated' &&
  result.level === level &&
  Number.isFinite(result.confidence) &&
  result.confidence >= min &&
  result.confidence <= 1

// Only return a review signal. Neither the stored level nor its confidence
// should be replaced by a second, correlated opinion from the same model.
export function needsMeaningCheck(first: Assessment) {
  return reliable(first, 'A2', 0.75)
}
export function reviewMeaning(
  first: Assessment,
  second: Assessment,
  lateUsage: () => boolean
) {
  if (!needsMeaningCheck(first)) return 'ineligible'
  if (!reliable(second, 'B1', 0.9)) return 'no-confirmation'
  return lateUsage() ? 'review' : 'semantic-only'
}
