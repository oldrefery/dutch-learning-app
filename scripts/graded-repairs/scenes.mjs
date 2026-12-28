import assert from 'node:assert/strict'
import { scenes, additions as prior } from '../graded-language/scenes.mjs'
import { event } from '../graded-diversity/events.mjs'
import { hash } from '../graded-batch/goals.mjs'

// A queue of fresh situations per goal, in the order of the outstanding roles.
// Do not pass archive sentences, solution attempts or free-form review text
// back to the generator. The cues in Russian and English stay private.
const pool = {
  wait: [
    [
      'haircut',
      'kapper',
      'парикмахер*',
      'hairdresser barber',
      'A customer is waiting for the hairdresser at the salon.',
    ],
    [
      'lift',
      'lift',
      'лифт*',
      'lift elevator',
      'I wait for the elevator upstairs.',
    ],
    [
      'refund',
      'terugbetaling',
      'возврат*',
      'refund',
      'A customer waits for a refund.',
    ],
  ],
  think: [
    [
      'smell',
      'geur',
      'запах* аромат*',
      'smell scent',
      'I think of the smell of coffee every morning. Subject ik.',
    ],
    [
      'dream',
      'droom',
      'сн* сон* мечт*',
      'dream',
      'I am thinking of my dream from last night.',
    ],
    [
      'nostalgia',
      'dorp',
      'деревн* сел*',
      'village',
      'I think of my village with nostalgia.',
    ],
    [
      'pet',
      'puppy',
      'щен*',
      'puppy',
      'A child is thinking fondly of a puppy in bed.',
    ],
    [
      'taste',
      'smaak',
      'вкус*',
      'taste flavour flavor',
      'I think of the taste of honey.',
    ],
    ['angel', 'engel', 'ангел*', 'angel', 'The child imagines an angel.'],
    ['sea', 'zee', 'мор*', 'sea', 'I think longingly of the sea.'],
    ['song', 'lied', 'песн*', 'song', 'I think of a song from my school days.'],
    ['face', 'gezicht', 'лиц*', 'face', 'I think of her face with love.'],
  ],
  love: [
    [
      'colour',
      'blauw',
      'син* голуб*',
      'blue',
      'The painter really loves blue. Use blauw as a noun.',
    ],
    ['nature', 'bos', 'лес*', 'forest woods', 'A child loves the forest.'],
    ['city', 'stad', 'город*', 'city town', 'I really love my city.'],
    [
      'occupation',
      'beroep',
      'професс*',
      'profession occupation',
      'The doctor loves her profession.',
    ],
    ['fragrance', 'parfum', 'дух* парфюм*', 'perfume', 'We love perfume.'],
    [
      'company',
      'gezelschap',
      'общени* компан*',
      'company',
      'I love company at dinner.',
    ],
  ],
  ring: [
    [
      'locked',
      'slot',
      'зам* заперт*',
      'lock*',
      'I ring the bell at a gate with a lock, use a location, no purpose clause.',
    ],
    [
      'collection',
      'fiets',
      'велосипед*',
      'bike bicycle',
      'I ring the bell at the house next to the bicycle.',
    ],
    [
      'animal',
      'dierenarts',
      'ветеринар*',
      'vet*',
      'I ring the doorbell at the vet very early.',
    ],
    [
      'routine',
      'ochtend',
      'утр*',
      'morning',
      'I ring the doorbell here every morning.',
    ],
    ['dark', 'donker', 'темнот*', 'dark*', 'I ring the bell in the dark.'],
    ['number', 'nummer', 'номер*', 'number', 'I ring the bell at number ten.'],
  ],
  read: [
    [
      'stamp',
      'stempel',
      'штамп* печат*',
      'stamp',
      'I have read the date on the stamp.',
    ],
    [
      'warning',
      'waarschuwing',
      'предупрежд*',
      'warning',
      'I have read a warning on the wall.',
    ],
    [
      'diary',
      'dagboek',
      'дневник*',
      'diary journal',
      'I have read my diary again.',
    ],
  ],
  puppy: [
    [
      'digging',
      'graaft',
      'роет копа*',
      'dig*',
      'The small dog digs a hole in the garden.',
    ],
    ['eating', 'eet', 'ест куша*', 'eat*', 'The small dog eats meat.'],
    ['jump', 'springt', 'прыга*', 'jump*', 'The small dog jumps over a fence.'],
  ],
  login: [
    [
      'library',
      'bibliotheek',
      'библиотек*',
      'library',
      'Log in at the library.',
    ],
    [
      'device',
      'tablet',
      'планшет*',
      'tablet',
      'Log in on the tablet at the counter.',
    ],
    ['airport', 'luchthaven', 'аэропорт*', 'airport', 'Log in at the airport.'],
  ],
  satisfied: [
    [
      'taste',
      'smaak',
      'вкус*',
      'taste flavour flavor',
      'A cook is satisfied with the taste of the sauce.',
    ],
    [
      'location',
      'ligging',
      'располож* местополож*',
      'location position',
      'A resident is satisfied with the location of the flat. Singular subject.',
    ],
    [
      'sound',
      'geluid',
      'звук*',
      'sound',
      'A musician is satisfied with the sound of the piano.',
    ],
    [
      'photo',
      'foto',
      'фот* сним*',
      'photo* picture',
      'I am satisfied with the photo of the garden.',
    ],
    [
      'choice',
      'keuze',
      'выбор*',
      'choice',
      'A mother is satisfied with the choice of school.',
    ],
    [
      'teamwork',
      'samenwerking',
      'сотрудничеств*',
      'collaboration cooperation',
      'The director is satisfied with the cooperation.',
    ],
  ],
  when: [
    [
      'bus',
      'bus',
      'автобус*',
      'bus',
      'When the bus came yesterday the child cheered.',
    ],
    [
      'decision',
      'besluit',
      'решени*',
      'decision',
      'When the decision came yesterday the director resigned. Use nam ontslag.',
    ],
    [
      'king',
      'koning',
      'корол*',
      'king',
      'When the king came yesterday the crowd sang.',
    ],
    ['night', 'nacht', 'ноч*', 'night', 'When night came the village slept.'],
    [
      'fire',
      'brandweer',
      'пожарн*',
      'fire*',
      'When the fire brigade came yesterday the fire was already out.',
    ],
    [
      'visitor',
      'arts',
      'врач* доктор*',
      'doctor',
      'When the doctor came yesterday my father was asleep.',
    ],
    [
      'holiday',
      'kerst',
      'рождеств*',
      'christmas',
      'When Christmas came last year I was alone.',
    ],
    [
      'fog',
      'mist',
      'туман*',
      'fog mist',
      'When the fog came yesterday the ship stopped.',
    ],
    [
      'circus',
      'circus',
      'цирк*',
      'circus',
      'When the circus came last year the whole village celebrated. Omit whole.',
    ],
  ],
  received: [
    [
      'funding',
      'subsidie',
      'субсиди*',
      'subsidy grant',
      'The association receives a subsidy every month. NL and EN present passive, Russian active present.',
    ],
    [
      'key',
      'sleutel',
      'ключ*',
      'key',
      'A key is received by the manager every Friday. RU active present.',
    ],
    [
      'order',
      'bestelling',
      'заказ*',
      'order',
      'An order is received by the hotel each day. RU active present.',
    ],
  ],
  move: [
    [
      'retirement',
      'pensioen',
      'пенси*',
      'retire* pension',
      'He had already moved to Utrecht before he retired. Use met pensioen ging.',
    ],
    [
      'graduation',
      'diploma',
      'диплом*',
      'diploma degree',
      'I had already moved to Delft when I got my diploma.',
    ],
    [
      'crisis',
      'crisis',
      'кризис*',
      'crisis',
      'She had moved to Rome before the crisis began.',
    ],
    [
      'museum',
      'museum',
      'музе*',
      'museum',
      'He had already moved to Amsterdam when the museum opened.',
    ],
    [
      'accident',
      'ongeluk',
      'авари* несчаст*',
      'accident',
      'I had already moved to Paris before the accident happened.',
    ],
    [
      'festival',
      'festival',
      'фестивал*',
      'festival',
      'She had already moved to Gouda before the festival began.',
    ],
  ],
  idiom: [
    [
      'failure',
      'mislukking',
      'провал* неудач*',
      'failure',
      'He is the black sheep of the family because of a failure.',
    ],
    [
      'ban',
      'verbod',
      'запрет*',
      'ban prohibition',
      'Since the ban he is the black sheep of the club. Subject first.',
    ],
    [
      'victory',
      'zege',
      'побед*',
      'win victory',
      'He is still the black sheep of the team despite his victory. No negative.',
    ],
    [
      'rumour',
      'gerucht',
      'слух*',
      'rumour rumor',
      'Because of a rumour he is the black sheep of the class. Subject first.',
    ],
    [
      'dismissal',
      'ontslag',
      'увольнен*',
      'dismissal',
      'Since his dismissal he is the black sheep of the family. Subject first.',
    ],
    [
      'jealousy',
      'jaloezie',
      'завист* ревност*',
      'jealousy envy',
      'She is the black sheep of the family because of jealousy.',
    ],
    [
      'arrogance',
      'arrogantie',
      'высокомер*',
      'arrogance',
      'He is the black sheep of the club because of his arrogance.',
    ],
    [
      'past',
      'verleden',
      'прошл*',
      'past',
      'He is the black sheep of the community due to his past.',
    ],
    [
      'conduct',
      'gedrag',
      'поведен*',
      'behavio*',
      'He is the black sheep of the family because of his behavior.',
    ],
  ],
}
export const additions = structuredClone(prior)
for (const [goal, options] of Object.entries(pool)) {
  for (const [family, nl] of options) {
    assert(!additions[goal][family] && !event(goal, nl, additions))
    additions[goal][family] = nl
  }
}

const hints = {
  think:
    'Recall a specific image with affection. Avoid duty, reminder, or deliberation.',
  ring: 'Use ik bel ... aan. Keep the two forms separated by meaningful details.',
  when: 'Single past event, Toen ... kwam, ... . Separate the two finite verbs with a comma.',
  move: 'Use was al ... verhuisd before the subordinate past event. Explicit English past perfect and Russian уже.',
  idiom:
    'Use het zwarte schaap in NL. Preserve the figurative stigma in both translations, Russian паршивая овца or изгой, English black sheep.',
  puppy:
    'Use only hondje as subject, no adjective. Check third person singular.',
  satisfied: 'Use tevreden met for a judgement where over fits too.',
}
export function nextScenes(rows, history, round) {
  const used = new Set(history.map(i => i.family + '|' + i.goal))
  return rows
    .filter(r => !r.pass && r.i.role !== 'challenge')
    .map(r => {
      const slot = r.i.slot ?? r.i.id
      const base = scenes.find(s => s.id === slot)
      const { goal } = base
      const [family, nl, ru, en, purpose] = pool[goal].find(
        ([k]) => !used.has(k + '|' + goal)
      )
      used.add(family + '|' + goal)
      const context = [
        purpose,
        'Use ' + nl + ' as a separate Dutch word.',
        hints[goal],
        'Avoid previous issues. ' + feedback(r.flags),
      ]
        .filter(Boolean)
        .join(' ')
      return {
        ...base,
        slot,
        id: slot + '-r' + round,
        wave: '7.4.4',
        family,
        context,
        concept: { nl, ru, en },
        replaces: hash(r.v),
      }
    })
}

export function feedback(flags) {
  const cues = []
  if (flags.some(f => /alternative|ambiguity|disagree|problem/.test(f)))
    cues.push(
      'Make the intended meaning specific, exclude competing completions by context.'
    )
  if (flags.some(f => /wrongKey|Distractor|contract/.test(f)))
    cues.push('Check each required form appears exactly once in order.')
  if (
    flags.some(f =>
      /natural|grammar|adjective|spelling|agreement|idiom/.test(f)
    )
  )
    cues.push('Verify finite verb, spelling, simple word order and idiom.')
  if (flags.some(f => /^(ru|en)|translation|calque/.test(f)))
    cues.push('Avoid literal calques. Preserve time, person and meaning.')
  if (flags.some(f => /near|repeat|duplicate/.test(f)))
    cues.push('Use distinctive details and sentence structure.')
  return cues.join(' ') || 'Use a concise, self-contained scene.'
}
