import assert from 'node:assert/strict'
import { items as previous } from '../graded-batch/goals.mjs'

// Match the 7.4 strata, senses and target skills. Specify an event and purpose,
// never a completed Dutch sentence or a list of interchangeable nouns.
const situations = {
  wait: [
    'A driver at a traffic light waits for green. Use groen as a noun.',
    'A dog waits outside the school for its owner. Mention school.',
    'I am waiting for help after a fall. Mention help and the fall.',
  ],
  think: [
    'A reader thinks of her childhood during a story.',
    'We keep safety in mind during work. Use denken aan, not an opinion.',
    'I miss home and think of my mother every day. Express only the thought and frequency.',
  ],
  love: [
    'A child loves the taste of honey on bread.',
    'We love silence after work.',
    'I love you. A direct declaration of love to a person.',
  ],
  ring: [
    'I ring twice as a signal. Include the number and purpose.',
    'I ring the doorbell for help after a fall.',
    'I go door to door for charity. Show the collection purpose while ringing.',
  ],
  read: [
    'I read the name on a badge for identification.',
    'I read about an accident in the news.',
    'I read the menu before ordering. Mention only the menu and location at the table.',
  ],
  buy: [
    'She bought a ticket to access a concert.',
    'A museum bought a painting at auction.',
    'He bought medicine for his cough.',
  ],
  puppy: [
    'The little dog barks at the postman.',
    'A vet examines a little dog.',
    'I teach my little dog a trick.',
  ],
  login: [
    'Log in to report an outage. Mention the outage via a purpose noun, no infinitive.',
    'Log in again after a break in the connection. Use na and a noun.',
    'Log in with a fingerprint for identification.',
  ],
  see: [
    'I saw smoke above the roof. A warning sign.',
    'I saw an opportunity for change. Figurative perception.',
    'I saw my father again after a year. A reunion.',
  ],
  satisfied: [
    'An athlete is satisfied with the result of a race.',
    'We are satisfied with the service at a restaurant.',
    'I am satisfied with the quality of a repair.',
  ],
  when: [
    'An audience applauded once when the singer came on stage.',
    'The power went out just when I came home from work.',
    'The investigation stopped when the truth came to light.',
  ],
  received: [
    'A request is received by a municipal office through a portal.',
    'An award is received with pride by the winner.',
    'A message is received on a phone during a flight.',
  ],
  feature: [
    'Clinical description of a disease and fever as its defining symptom.',
    'Describe the defining rhythm of a dance in a study.',
    'Describe the transparency of a decision process in a report.',
  ],
  move: [
    'She had already relocated to another town before she found work.',
    'I had just moved when the rent rose.',
    'He had already moved abroad when the war began.',
  ],
  idiom: [
    'The dissident is treated as the black sheep of the party for a vote.',
    'A scandal makes a bank the black sheep of the sector.',
    'A pupil rejects the label of black sheep at school. Use a simple negation.',
  ],
  agreement: [
    'He works at night for extra pay. Mention night, no workplace or adjective.',
  ],
  telephone: ['I call the dentist about a toothache. Include the reason.'],
  motion: [
    'I cycled against the wind for training. Emphasize effort, no destination or duration.',
  ],
  children: ['The children share a pizza at home. No school setting.'],
  feeling: ['I feel safe at home. First person, reflexive pronoun.'],
}

// Rules, distractors and accepted tuples are editorial inputs, never guesses
// from the generator or the blind solvers. A tuple is one indivisible answer.
const notes = {
  wait: [
    'Перед тем, кого или чего ждут, ставим op.',
    'Use op before the person or thing you are waiting for.',
  ],
  think: [
    'Когда кто-то или что-то приходит на ум, говорим denken aan.',
    'Use denken aan for someone or something you have in mind.',
  ],
  love: [
    'Любить кого-то или что-то — houden van.',
    'Use houden van to express love for someone or something.',
  ],
  ring: [
    'С ik у глагола aanbellen форма bel, а aan отделяется.',
    'With ik, aanbellen splits into bel and the particle aan.',
  ],
  read: [
    'Для ik в перфекте нужны heb и причастие gelezen.',
    'Use heb with ik and the past participle gelezen.',
  ],
  buy: [
    'В перфекте с hij или zij в единственном числе нужны heeft и gekocht.',
    'With a singular third-person subject use heeft and the participle gekocht.',
  ],
  puppy: [
    'Уменьшительная форма hond образуется с суффиксом -je.',
    'Add -je to hond to make the diminutive.',
  ],
  login: [
    'В повелительной форме inloggen разделяется на log и in.',
    'Use the stem log in the imperative and separate the particle in.',
  ],
  see: [
    'С ik в простом прошедшем времени у zien форма zag.',
    'The simple past of zien with ik is zag.',
  ],
  satisfied: [
    'Для оценки результата или качества подходят tevreden met и tevreden over.',
    'Both tevreden met and tevreden over can express satisfaction with a result or quality.',
  ],
  when: [
    'Для однократного события в прошлом подходит toen. В придаточном глагол стоит в конце.',
    'Use toen for a single past event, with the verb at the end of the subordinate clause.',
  ],
  received: [
    'В пассиве настоящего времени при подлежащем в единственном числе нужны wordt и причастие ontvangen.',
    'Use wordt with a singular subject and the participle ontvangen for a present passive.',
  ],
  feature: [
    'После kenmerkt zich признак вводится предлогом door.',
    'In kenmerkt zich door, door introduces the defining characteristic.',
  ],
  move: [
    'Переезд произошёл раньше другого события в прошлом. Для смены места жительства используем was verhuisd.',
    'For a change of residence before another past event use was verhuisd.',
  ],
  idiom: [
    'В выражении het zwarte schaap у прилагательного после het есть окончание -e.',
    'In het zwarte schaap the adjective after het takes -e.',
  ],
  agreement: [
    'С hij к основе werk добавляем -t.',
    'With hij, add -t to the stem werk.',
  ],
  telephone: [
    'С ik у глагола opbellen форма bel, а op отделяется.',
    'With ik, split opbellen into bel and op.',
  ],
  motion: [
    'Здесь важна сама езда, поэтому в перфекте с ik нужны heb и gefietst.',
    'Cycling here is an activity, so use heb and gefietst with ik.',
  ],
  children: [
    'У kind особая форма множественного числа kinderen.',
    'The irregular plural of kind is kinderen.',
  ],
  feeling: [
    'С ik у глагола zich voelen возможны me и ударное mij.',
    'With ik use me or the stressed form mij as the reflexive pronoun.',
  ],
}
const focus = {
  when: 'Start a subordinate time clause with Toen, use kwam at its end, then main clause with inversion. Single past event.',
  satisfied: 'Use tevreden met with an evaluation that also permits over.',
  telephone: 'ik, present split opbellen',
  agreement: 'hij, present',
  feeling: 'ik voel me, reflexive',
  love: 'use a finite present form of houden van for love',
  wait: 'use a finite present form of wachten op for awaiting',
  think: 'use a finite present form of denken aan for having in mind',
}
const anchors = {
  wait: 'wacht wachten',
  think: 'denk denkt denken',
  love: 'hou houd houdt houden',
  satisfied: 'tevreden',
  when: 'kwam',
  feature: 'kenmerkt',
  idiom: 'schaap',
  feeling: 'voel',
}
export const scenes = previous.map(i => {
  const goal = i.goal
  const n = { lesson: 0, independent: 1, transfer: 2, challenge: 0 }[i.role]
  const context = situations[goal][n]
  const [whyRu, whyEn] = notes[goal]
  assert(context && whyRu && whyEn && context !== i.context)
  const extra = goal === 'idiom' && n === 2 ? ['negative'] : []
  return {
    ...i,
    context,
    whyRu,
    whyEn,
    skills: [...i.skills, ...extra],
    focus: focus[goal] ?? i.focus,
    anchor: anchors[goal]?.split(' ') ?? [],
    key: goal === 'feeling' ? ['me'] : i.key,
    bad: goal === 'feeling' ? ['zich'] : i.bad,
    alternatives: { satisfied: ['over'], feeling: ['mij'] }[goal] ?? [],
  }
})
assert.equal(new Set(scenes.map(i => i.context)).size, 50)
