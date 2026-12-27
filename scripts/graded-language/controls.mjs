import { grammar, translations } from './checks.mjs'
export const dutch = [
  ['adjective', 'Het kind slaapt in een warm bed.', 'Het kind slaapt goed.'],
  ['adjective', 'Ik koop een klein huis.', 'Ik ben tevreden met het huis.'],
  ['separable', 'Hij stond om zes uur op.', 'Ik stond op de stoep.'],
  ['separable', 'Ik weet waar het feest plaatsvond.', 'Ik wacht op de bus.'],
  ['perfect', 'De jongen is arts geworden.', 'De jongen is arts.'],
  ['past', 'De vrouw werd boos.', 'De vrouw is boos.'],
  ['agreement', 'Een kinderen slapen.', 'De kinderen slapen.'],
  [
    'compound-spelling',
    'Ik zie een kamer reservering.',
    'Ik zie een kamerreservering.',
  ],
  ['passive', 'De deur wordt geopend.', 'Het kind opent de deur.'],
  ['pluperfect', 'Hij had een fiets gekocht.', 'Hij heeft een fiets gekocht.'],
  ['subordinate', 'Ik hoor dat hij komt.', 'Ik hoor de trein.'],
  ['conditional', 'Ik zou graag dansen.', 'Ik dans graag.'],
  ['future', 'Ik zal naar huis gaan.', 'Ik ga naar huis.'],
]
const receive = [
  'received',
  'De gast wordt ontvangen.',
  'Гостя встречают.',
  'The guest is received.',
]
const letter = [
  'wait',
  'Ik wacht op een brief.',
  'Я жду письма.',
  'I am waiting for a letter.',
  { nl: 'brief', ru: 'письм*', en: 'letter' },
]
const pairs = [
  ['ru-calque', receive, 'ru', 'Гость получается.'],
  ['ru-tense', receive, 'ru', 'Гостя встретили.'],
  ['ru-tense', receive, 'ru', 'Гость был принят.'],
  ['en-tense', receive, 'en', 'The guest was received.'],
  [
    'article-in-context',
    [
      'wait',
      'We wachten op toestemming.',
      'Мы ждём разрешения.',
      'We wait for permission.',
    ],
    'en',
    'We wait for the permission.',
  ],
  ['cue-ru', letter, 'ru', 'Я жду поезда.'],
  ['cue-en', letter, 'en', 'I am waiting for a train.'],
  ['polarity-ru', letter, 'ru', 'Я не жду письма.'],
  ['polarity-en', letter, 'en', "I don't wait for a letter."],
  ['person-ru', letter, 'ru', 'Он ждёт письма.'],
  ['person-en', letter, 'en', 'He is waiting for a letter.'],
]
export function controls(features) {
  const failures = []
  for (const [code, bad, good] of dutch) {
    const check = nl =>
      grammar({ step: 'B1.1', skills: [] }, { nl }, features).includes(code)
    if (!check(bad) || check(good)) failures.push(code)
  }
  for (const [code, [goal, nl, ru, en, concept], lang, text] of pairs) {
    const check = v => translations({ goal, concept }, v)
    if (
      check({ nl, ru, en }).length ||
      !check({ nl, ru, en, [lang]: text }).includes(code)
    )
      failures.push(code)
  }
  return {
    grammarPairs: dutch.length,
    translationPairs: pairs.length,
    failures,
  }
}
