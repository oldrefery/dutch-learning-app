import { CEFR_LEVELS } from '../../../../packages/domain/src/shared-dictionary.ts'
import type { estimateHybrid } from './hybrid.ts'

export const adjacentInstruction = [
  'Schat het ERK-niveau voor zelfstandige herkenning van deze ene Nederlandse betekenis in een nieuwe situatie. Lees de voorbeeldzin alleen om de betekenis te bepalen.',
  'Stel je voor dat de leerder het woord zonder vertaling of plaatje in een ander gesprek hoort. Kies het vroegste niveau waarop herkenning daar normaal is, niet het niveau waarop de zin te raden valt.',
  'A1 is de minimale basis. A2 omvat frequente woorden voor voorspelbare routines zoals reizen, boodschappen en een afspraak maken. Een concreet voorwerp of een herkenbaar leenwoord is niet automatisch een basiswoord.',
  'B1 omvat specifieke voorwerpen en handelingen buiten die routines, gebeurtenissen uitleggen, eenvoudige verbanden en ervaringen beschrijven. B2 vraagt preciezere onderscheidingen in vaktaal, algemene maatschappelijke teksten of genuanceerde beschrijvingen. C1 en C2 blijven mogelijk voor sterk gespecialiseerde of stilistisch subtiele betekenissen.',
  'Vergelijk A2 de liniaal, repareren, regenachtig met B1 de loodgieter, vergelijken, tijdelijk en B2 de drukkerij, beklemtonen, overbodig. Vergelijk de vereiste woordkennis, niet het thema.',
  'Geef bij een ondersteunde lezing één niveau met betrouwbaarheid van 0 tot 1. Bij conflict of te weinig informatie blijven beide null.',
].join(' ')

type Assessment = Parameters<typeof estimateHybrid>[1]
const accepted = (x: Assessment, min: number) =>
  x.outcome === 'estimated' &&
  CEFR_LEVELS.includes(x.level) &&
  Number.isFinite(x.confidence) &&
  x.confidence >= min &&
  x.confidence <= 1

// A diagnostic only. This deliberately cannot return a replacement level.
// Frequency can corroborate an adjacent signal but cannot initiate an alert.
export function screenBeginner(
  first: Assessment,
  second: Assessment,
  lateUsage: () => boolean
) {
  if (
    first.outcome !== 'estimated' ||
    !accepted(first, 0.75) ||
    !['A1', 'A2'].includes(first.level)
  )
    return 'ineligible'
  if (second.outcome !== 'estimated' || !accepted(second, 0.9))
    return 'unconfirmed'
  const gap =
    CEFR_LEVELS.indexOf(second.level) - CEFR_LEVELS.indexOf(first.level)
  if (gap >= 2) return 'review'
  if (first.level === 'A2' && second.level === 'B1')
    return lateUsage() ? 'adjacent-corroborated' : 'adjacent'
  return 'keep'
}
