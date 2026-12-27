import assert from 'node:assert/strict'
import { scenes as prior } from '../graded-contexts/scenes.mjs'
import { event } from './events.mjs'

// A scenario supplies a concrete communication goal and a Dutch cue. The
// generator composes the sentences. Only the emitted text is classified.
const plan = {
  wait: [
    ['transport', 'bus', 'Commuters wait at a stop before travelling.'],
    ['clearance', 'toestemming', 'A builder needs permission before work.'],
    ['start', 'startschot', 'A runner is ready at the start of a race.'],
  ],
  think: [
    ['retirement', 'pensioen', 'A worker thinks of retirement in old age.'],
    ['condolences', 'uitvaart', 'I think of the funeral in a moment of grief.'],
    ['finance', 'hypotheek', 'We keep the mortgage in mind when planning.'],
  ],
  love: [
    ['sport', 'voetbal', 'A supporter expresses enthusiasm for a sport.'],
    ['freedom', 'vrijheid', 'A traveller values freedom in life.'],
    ['music', 'jazz', 'I express my taste in music.'],
  ],
  ring: [
    ['warning', 'brand', 'I ring the doorbell because of a fire.'],
    ['work', 'sollicitatiegesprek', 'I ring for a job interview.'],
    [
      'celebration',
      'verjaardag',
      'I ring at the door for a birthday celebration.',
    ],
  ],
  read: [
    ['law', 'vonnis', 'I read a judicial ruling in court.'],
    ['travel', 'dienstregeling', 'I read the timetable before departure.'],
    ['stage', 'podium', 'I read a poem on stage.'],
  ],
  buy: [
    ['safety', 'brandblusser', 'He bought equipment for fire safety.'],
    ['investment', 'aandeel', 'She bought a single share in a company.'],
    ['promotion', 'zendtijd', 'A company bought airtime for advertising.'],
  ],
  puppy: [
    ['swimming', 'zwemt', 'The dog is swimming in a lake.'],
    ['tracking', 'spoor', 'The dog follows a scent trail through a forest.'],
    ['guarding', 'bewaakt', 'The dog guards the entrance.'],
  ],
  login: [
    ['results', 'uitslag', 'Log in for an exam result.'],
    [
      'relocation',
      'adreswijziging',
      'Tell the resident to log in for a change of address.',
    ],
    ['reservation', 'reservering', 'Log in for your hotel reservation.'],
  ],
  see: [
    ['astronomy', 'telescoop', 'I saw the moon through a telescope.'],
    ['scoring', 'doelpunt', 'I witnessed a goal during the match.'],
    [
      'contrast',
      'verschil',
      'I saw the difference between the original and the copy.',
    ],
  ],
  satisfied: [
    ['harvest', 'oogst', 'A farmer evaluates the harvest.'],
    ['judgement', 'uitspraak', 'A lawyer is satisfied with a court decision.'],
    ['peace', 'vredesakkoord', 'A negotiator evaluates a peace agreement.'],
  ],
  when: [
    [
      'birth',
      'wereld',
      'Use ter wereld kwam for a birth and one reaction in the past.',
    ],
    ['delivery', 'postbode', 'When the postman came, the dog started barking.'],
    ['stop', 'stilstand', 'When a train came to a stop, a passenger stood up.'],
  ],
  received: [
    ['response', 'kritiek', 'A proposal meets with criticism at a meeting.'],
    ['income', 'salaris', 'A salary is received every month by bank transfer.'],
    ['sport', 'bal', 'The ball is received by a player in a match.'],
  ],
  feature: [
    [
      'economy',
      'inflatie',
      'Describe inflation as a defining feature of the economy.',
    ],
    [
      'properties',
      'elasticiteit',
      'Describe the elasticity of rubber as a material.',
    ],
    [
      'geography',
      'kustlijn',
      'Describe a coastline as a defining feature of a region.',
    ],
  ],
  move: [
    ['flooding', 'overstroming', 'She had moved away before the flood began.'],
    [
      'health',
      'operatie',
      'I had already moved when the operation took place.',
    ],
    ['vote', 'stemming', 'He had moved to the village before the vote began.'],
  ],
  idiom: [
    ['dishonesty', 'fraude', 'A case of fraud makes a director an outcast.'],
    [
      'dissent',
      'protest',
      'A student becomes an outcast because of a protest.',
    ],
    [
      'forgiveness',
      'excuses',
      'After an apology the artist is no longer the black sheep.',
    ],
  ],
  agreement: [
    ['charity', 'vrijwilliger', 'He works as a volunteer for a charity.'],
  ],
  telephone: [
    ['emergency', 'brandweer', 'I call the fire brigade because of smoke.'],
  ],
  motion: [
    [
      'charity',
      'sponsortocht',
      'I cycled for charity in a sponsored ride. No destination.',
    ],
  ],
  children: [
    ['play', 'verstoppertje', 'The children play hide and seek outside.'],
  ],
  feeling: [['health', 'misselijk', 'I feel sick on a boat.']],
}
export const scenes = prior.map(i => {
  const [family, anchor, text] =
    plan[i.goal][
      { lesson: 0, independent: 1, transfer: 2, challenge: 0 }[i.role]
    ]
  assert.equal(event(i.goal, anchor), family)
  const constraint =
    i.goal === 'puppy'
      ? ' Use hondje alone without any adjective, never kleine.'
      : ''
  const context =
    text +
    ' Include the exact standalone Dutch word ' +
    anchor +
    ' naturally.' +
    constraint
  return { ...i, wave: '7.4.2', context, family }
})
assert.equal(new Set(scenes.map(i => i.context)).size, 50)
assert.equal(new Set(scenes.map(i => i.goal + '/' + i.family)).size, 50)
