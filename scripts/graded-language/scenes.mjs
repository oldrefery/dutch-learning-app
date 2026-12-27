import assert from 'node:assert/strict'
import { scenes as prior } from '../graded-diversity/scenes.mjs'
import { event } from '../graded-diversity/events.mjs'

// A content anchor in each language, never a prescribed translation.
// Prefixes (marked *) are limited to inflected forms of the same concept.
const plan = {
  wait: [
    [
      'business',
      'opening',
      'открыти*',
      'open*',
      'A customer awaits the opening of a shop.',
    ],
    [
      'weather',
      'zon',
      'солн*',
      'sun*',
      'A photographer waits for the sun at dawn.',
    ],
    ['mail', 'brief', 'письм*', 'letter', 'I await a letter from home.'],
  ],
  think: [
    [
      'vacation',
      'vakantie',
      'отпуск* каникул*',
      'holiday* vacation*',
      'A clerk is daydreaming about vacation.',
    ],
    [
      'care',
      'gezondheid',
      'здоров*',
      'health',
      'I think of my health at breakfast.',
    ],
    [
      'environment',
      'milieu',
      'сред* эколог* природ*',
      'environment nature',
      'We keep the environment in mind.',
    ],
  ],
  love: [
    ['season', 'winter', 'зим*', 'winter', 'A skier loves winter.'],
    ['art', 'kunst', 'искусств*', 'art', 'We love art at the museum.'],
    [
      'puzzles',
      'schaken',
      'шахмат*',
      'chess',
      'I love playing chess after dinner. Use a nominalized activity.',
    ],
  ],
  ring: [
    ['key', 'sleutel', 'ключ*', 'key', 'I ring the bell without my key.'],
    [
      'inspection',
      'controle',
      'провер* осмотр*',
      'check* inspection',
      'I ring the bell for an inspection.',
    ],
    [
      'lesson',
      'pianoles',
      'фортепиан* пианино роял*',
      'piano',
      'I ring the bell for my piano lesson.',
    ],
  ],
  read: [
    [
      'science',
      'onderzoek',
      'исследован*',
      'research study',
      'I read about research in a journal.',
    ],
    [
      'price',
      'prijs',
      'цен* стоимость',
      'price cost',
      'I read the price on a sign.',
    ],
    [
      'history',
      'geschiedenis',
      'истори*',
      'history',
      'I read about the history of the city.',
    ],
  ],
  buy: [
    ['mail', 'postzegel', 'марк*', 'stamp', 'She bought a stamp for a letter.'],
    [
      'gardening',
      'plant',
      'растени* цвет*',
      'plant',
      'He bought a plant for the garden.',
    ],
    [
      'housing',
      'appartement',
      'квартир*',
      'apartment flat',
      'She bought an apartment in town.',
    ],
  ],
  puppy: [
    [
      'drinking',
      'drinkt',
      'пь*',
      'drink*',
      'The little dog drinks water from a bowl. Use only hondje.',
    ],
    [
      'chasing',
      'vlinder',
      'бабоч*',
      'butterfly',
      'The little dog runs after a butterfly. No adjective or separable verb.',
    ],
    [
      'injury',
      'pijn',
      'бол*',
      'pain hurt* sore',
      'The dog has pain in its paw. Use hondje without klein.',
    ],
  ],
  login: [
    [
      'education',
      'cursus',
      'курс*',
      'course class',
      'Log in for an online course. Omit online.',
    ],
    [
      'mail',
      'mailbox',
      'почт* ящик*',
      'mail* inbox email',
      'Log in to your mailbox to read mail. Mention only the mailbox, no second verb.',
    ],
    [
      'medical',
      'patiëntenportaal',
      'пациент* медицинск*',
      'patient* health*',
      'Log in to the patient portal. Use the complete compound.',
    ],
  ],
  see: [
    [
      'reflection',
      'spiegel',
      'зеркал*',
      'mirror',
      'I saw a face in the mirror.',
    ],
    [
      'tracks',
      'voetafdruk',
      'след* отпечат*',
      'footprint* print*',
      'I saw a footprint in the sand.',
    ],
    [
      'rainbow',
      'regenboog',
      'радуг*',
      'rainbow',
      'I saw a rainbow after the rain.',
    ],
  ],
  satisfied: [
    [
      'exam',
      'cijfer',
      'оценк* балл* отметк*',
      'grade mark score',
      'A student is satisfied with a grade for maths.',
    ],
    [
      'design',
      'ontwerp',
      'дизайн* проект* эскиз*',
      'design plan sketch',
      'An architect is satisfied with the design of a bridge.',
    ],
    [
      'progress',
      'vooruitgang',
      'прогресс* успех* продвижени*',
      'progress improvement',
      'A teacher is satisfied with progress in class.',
    ],
  ],
  when: [
    [
      'spring',
      'lente',
      'весн*',
      'spring',
      'When spring came the snow melted. No separable verbs.',
    ],
    [
      'rescue',
      'hulp',
      'помощ*',
      'help assistance',
      'When help came the man relaxed. No separable verbs.',
    ],
    [
      'news',
      'nieuws',
      'новост* извести* вест*',
      'news',
      'When the news came everyone smiled. No separable verbs.',
    ],
  ],
  received: [
    [
      'delivery',
      'pakket',
      'посыл* отправлен*',
      'parcel package',
      'A parcel is received by reception every morning.',
    ],
    [
      'transfer',
      'betaling',
      'оплат* платёж* платеж*',
      'payment',
      'A payment is received by the seller today.',
    ],
    [
      'correspondence',
      'brief',
      'письм*',
      'letter',
      'A letter is received at the office every Monday.',
    ],
  ],
  feature: [
    [
      'flavour',
      'aroma',
      'аромат* запах*',
      'aroma scent smell',
      'Describe coffee by its aroma. No adjectives.',
    ],
    [
      'law',
      'wet',
      'закон*',
      'law legislation act',
      'Describe the clarity of a law. No adjectives.',
    ],
    [
      'portrait',
      'portret',
      'портрет*',
      'portrait',
      'Describe the contrast in a portrait as a defining feature. No adjectives.',
    ],
  ],
  move: [
    [
      'marriage',
      'trouwde',
      'женил* замуж брак* свадьб*',
      'married wed*',
      'He had moved to town before he married.',
    ],
    [
      'winter',
      'winter',
      'зим*',
      'winter',
      'I had moved by the time winter began.',
    ],
    [
      'child',
      'dochter',
      'доч*',
      'daughter',
      'She had moved away when her daughter called. Use belde, no particle.',
    ],
  ],
  idiom: [
    [
      'debts',
      'schuld',
      'долг*',
      'debt*',
      'An uncle is an outcast due to a single financial debt. Use present.',
    ],
    [
      'refusal',
      'weigering',
      'отказ*',
      'refusal refus*',
      'The athlete is an outcast due to his refusal. Use present.',
    ],
    [
      'return',
      'terugkeer',
      'возвращ*',
      'return*',
      'He is no longer an outcast since his return. Subject first.',
    ],
  ],
  agreement: [
    ['home', 'thuis', 'дом*', 'home', 'He works from home on Fridays.'],
  ],
  telephone: [
    [
      'repair',
      'loodgieter',
      'сантехни* водопроводчик*',
      'plumber',
      'I call the plumber about a leak.',
    ],
  ],
  motion: [
    [
      'training',
      'training',
      'тренир*',
      'training practice',
      'I cycled as part of training. No destination.',
    ],
  ],
  children: [
    [
      'music',
      'zingen',
      'поют петь',
      'sing*',
      'The children sing a song together.',
    ],
  ],
  feeling: [
    [
      'confidence',
      'zeker',
      'уверен*',
      'confident sure',
      'I feel confident on stage. Use zeker, no adjective modifier.',
    ],
  ],
}
export const additions = Object.fromEntries(
  Object.entries(plan).map(([goal, rows]) => [
    goal,
    Object.fromEntries(rows.map(([family, nl]) => [family, nl])),
  ])
)
export const scenes = prior.map(i => {
  const [family, nl, ru, en, purpose] =
    plan[i.goal][
      { lesson: 0, independent: 1, transfer: 2, challenge: 0 }[i.role]
    ]
  const extra =
    i.goal === 'received'
      ? ' For NL use present passive. RU natural active or impersonal present, never получается. EN present passive.'
      : ''
  const context =
    purpose +
    ' Use ' +
    nl +
    ' as a separate Dutch word. No undeclared adjectives, split verbs, past tenses or extra actions.' +
    extra
  assert.equal(event(i.goal, nl, additions), family)
  return { ...i, context, family, wave: '7.4.3', concept: { nl, ru, en } }
})
assert.equal(new Set(scenes.map(i => i.goal + '/' + i.family)).size, 50)
