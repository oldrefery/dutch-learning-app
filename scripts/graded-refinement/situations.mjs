// Staggered second pass on distinctness disputes. Specify communicative
// intent, not completed exercises. No answer inference or free reordering.
const plans = {
  'boodschappen doen': [
    'helping a sick parent',
    'planning a celebration',
    'household routine',
  ],
  'afscheid nemen': [
    'a long journey',
    'an ending at school',
    'a team member leaving',
  ],
  'contant betalen': [
    'choosing how to pay a bill',
    'a broken bank card',
    'a local market purchase',
  ],
  'zin hebben in': [
    'a drink after work',
    'a possible outing',
    'a meal together',
  ],
  'rekening houden met': [
    'a tight budget',
    'a child who is sleeping',
    'rain during a trip',
  ],
  'zich zorgen maken': [
    'money trouble',
    'health of a parent',
    'an upcoming exam',
  ],
  'zich concentreren': [
    'preparing for a test',
    'following a lesson',
    'a shared task at work',
  ],
  meenemen: [
    'a present when visiting',
    'food for a trip',
    'equipment for school',
  ],
  opstaan: ['getting out of bed', 'giving someone a seat', 'a sign of respect'],
  zwaaien: ['greeting a visitor', 'being seen from far away', 'saying goodbye'],
}
const extra =
  'reis kaart bank rekening school collega examen regen geld tijd les toets taak markt cadeau trein bed plaats ontbijt vriend werk eten ouder afscheid boek familie broer moeder zus juf vader docent leerling buurman hond feest kaartje bus ochtend koffie tuin raam dag deur student bezoek verjaardag prijs dokter gezondheid wedstrijd film hand buiten vroeg laat elke samen slapen muziek huiswerk moeilijk ziek bankpas kapot taart langs brood klant contant respect'.split(
    ' '
  )
export const revised = words =>
  words
    .filter(w => Object.hasOwn(plans, w.lemma))
    .map(w => ({ ...w, situations: plans[w.lemma] }))
export const wordsFor = w => (w.situations && w.step !== 'A1.1' ? extra : [])
export const fronted = w => !!w.situations && w.step !== 'A1.1'
export function arrange(w, frame, i) {
  if (!fronted(w) || i === 0) return frame
  const [subject, finite, ...tail] = frame.split(' ')
  // One yes/no question and one fronted adjunct. Only the finite verb moves.
  return (i === 1 ? '' : '* ') + [finite, subject, ...tail].join(' ')
}
