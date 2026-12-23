// Reviewed as complete statements about the present. The infinitive or the
// Russian cue fixes the sense. Never derive a Dutch form from its spelling.
export type Prompt = [nl: string, ru: string, en: string]
export type PresentItem = {
  id: string
  kind: 'prep' | 'word' | 'verb'
  head: string
  gloss: string
  answer: string
  options: string[]
  why: [string, string]
  learn: Prompt
  repeat: Prompt
  reserve: Prompt
  known: string
}

export const presentBank: PresentItem[] = [
  {
    id: 'wait',
    kind: 'prep',
    head: 'wachten',
    gloss: 'ждать|ожидать|wait|wait for',
    answer: 'op',
    options: ['naar', 'op', 'van'],
    why: [
      'Ждать кого-то или чего-то — wachten op.',
      'Use wachten op for the person or thing you are waiting for.',
    ],
    learn: [
      'Ik wacht ___ de bus.',
      'Я жду автобус.',
      'I am waiting for the bus.',
    ],
    repeat: [
      'Ik wacht ___ de trein.',
      'Я жду поезд.',
      'I am waiting for the train.',
    ],
    reserve: [
      'Mijn moeder wacht ___ mij.',
      'Моя мама ждёт меня.',
      'My mother is waiting for me.',
    ],
    known: 'moeder',
  },
  {
    id: 'listen',
    kind: 'prep',
    head: 'luisteren',
    gloss: 'слушать|listen|listen to',
    answer: 'naar',
    options: ['voor', 'van', 'naar'],
    why: [
      'Когда говорим, кого или что слушаем, ставим naar.',
      'Use luisteren naar to say who or what you listen to.',
    ],
    learn: [
      'Ik luister ___ de radio.',
      'Я слушаю радио.',
      'I am listening to the radio.',
    ],
    repeat: [
      'Ik luister ___ muziek.',
      'Я слушаю музыку.',
      'I am listening to music.',
    ],
    reserve: [
      'Het kind luistert ___ de leraar.',
      'Ребёнок слушает учителя.',
      'The child listens to the teacher.',
    ],
    known: 'leraar',
  },
  {
    id: 'think',
    kind: 'prep',
    head: 'denken',
    gloss: 'думать|думать о|think|think of',
    answer: 'aan',
    options: ['op', 'aan', 'met'],
    why: [
      'Если кто-то или что-то у нас в мыслях, говорим denken aan.',
      'Use denken aan for someone or something on your mind.',
    ],
    learn: [
      'Ik denk ___ mijn familie.',
      'Я думаю о своей семье.',
      'I am thinking of my family.',
    ],
    repeat: [
      'Ik denk ___ mijn moeder.',
      'Я думаю о маме.',
      'I am thinking of my mother.',
    ],
    reserve: [
      'Zij denkt ___ haar werk.',
      'Она думает о своей работе.',
      'She is thinking of her work.',
    ],
    known: 'werk',
  },
  {
    id: 'like',
    kind: 'prep',
    head: 'houden',
    gloss: 'любить|love|like|be fond of',
    answer: 'van',
    options: ['van', 'aan', 'op'],
    why: [
      'Любить кого-то или что-то — houden van.',
      'Use houden van for someone or something you love.',
    ],
    learn: ['Ik hou ___ muziek.', 'Я люблю музыку.', 'I love music.'],
    repeat: ['Ik hou ___ koffie.', 'Я люблю кофе.', 'I love coffee.'],
    reserve: [
      'De kat houdt ___ melk.',
      'Кошка любит молоко.',
      'The cat loves milk.',
    ],
    known: 'melk',
  },
  {
    id: 'travel',
    kind: 'prep',
    head: 'trein',
    gloss: 'поезд|train',
    answer: 'met',
    options: ['met', 'op', 'naar'],
    why: [
      'Средство передвижения указываем с met.',
      'Use met for the means of transport.',
    ],
    learn: ['Ik reis ___ de trein.', 'Я езжу на поезде.', 'I travel by train.'],
    repeat: ['Ik reis ___ de bus.', 'Я езжу на автобусе.', 'I travel by bus.'],
    reserve: [
      'Mijn vader gaat ___ de auto.',
      'Мой папа едет на машине.',
      'My father goes by car.',
    ],
    known: 'auto',
  },
  {
    id: 'cat',
    kind: 'word',
    head: 'kat',
    gloss: 'кошка|кот|cat',
    answer: 'kat',
    options: ['klok', 'kat', 'bus'],
    why: [
      'Кошка — de kat. Здесь нужно только слово kat.',
      'A cat is een kat. Only the noun is missing.',
    ],
    learn: ['De ___ slaapt.', 'Кошка спит.', 'The cat is sleeping.'],
    repeat: ['Mijn ___ eet.', 'Моя кошка ест.', 'My cat is eating.'],
    reserve: [
      'Ik zie een ___ in de tuin.',
      'Я вижу кошку в саду.',
      'I see a cat in the garden.',
    ],
    known: 'tuin',
  },
  {
    id: 'forest',
    kind: 'word',
    head: 'bos',
    gloss: 'лес|forest|woods',
    answer: 'bos',
    options: ['huis', 'boek', 'bos'],
    why: [
      'Здесь лес — het bos. Артикль вписывать не нужно.',
      'Here het bos means the forest. Enter only the noun.',
    ],
    learn: ['Ik zie het ___.', 'Я вижу лес.', 'I see the forest.'],
    repeat: ['Ik loop in het ___.', 'Я гуляю в лесу.', 'I walk in the forest.'],
    reserve: [
      'De vos woont in het ___.',
      'Лиса живёт в лесу.',
      'The fox lives in the forest.',
    ],
    known: 'vos',
  },
  {
    id: 'clock',
    kind: 'word',
    head: 'klok',
    gloss: 'часы|настенные часы|clock',
    answer: 'klok',
    options: ['klok', 'kat', 'fiets'],
    why: [
      'Часы на стене или на столе — de klok.',
      'Use de klok for a wall or table clock.',
    ],
    learn: ['De ___ tikt.', 'Часы тикают.', 'The clock ticks.'],
    repeat: [
      'Ik zie de ___ aan de muur.',
      'Я вижу часы на стене.',
      'I see the clock on the wall.',
    ],
    reserve: [
      'Ik hoor de ___ in de keuken.',
      'Я слышу часы на кухне.',
      'I hear the clock in the kitchen.',
    ],
    known: 'keuken',
  },
  {
    id: 'have',
    kind: 'verb',
    head: 'hebben',
    gloss: 'иметь|have',
    answer: 'heb',
    options: ['heeft', 'hebben', 'heb'],
    why: [
      'С ik говорим heb. Здесь речь о том, что у меня есть.',
      'Use heb with ik to express possession.',
    ],
    learn: ['Ik ___ een kat.', 'У меня есть кошка.', 'I have a cat.'],
    repeat: [
      'Ik ___ een fiets.',
      'У меня есть велосипед.',
      'I have a bicycle.',
    ],
    reserve: ['Ik ___ tijd.', 'У меня есть время.', 'I have time.'],
    known: 'tijd',
  },
  {
    id: 'read',
    kind: 'verb',
    head: 'lezen',
    gloss: 'читать|read',
    answer: 'lees',
    options: ['leest', 'lees', 'lezen'],
    why: [
      'С ik форма lezen — lees. В конце пишем s.',
      'With ik, lezen becomes lees. It ends in s.',
    ],
    learn: ['Ik ___ een boek.', 'Я читаю книгу.', 'I am reading a book.'],
    repeat: [
      'Ik ___ de krant.',
      'Я читаю газету.',
      'I am reading the newspaper.',
    ],
    reserve: ['Ik ___ in bed.', 'Я читаю в постели.', 'I read in bed.'],
    known: 'bed',
  },
  {
    id: 'work',
    kind: 'verb',
    head: 'werken',
    gloss: 'работать|work',
    answer: 'werk',
    options: ['werk', 'werken', 'werkt'],
    why: [
      'С ik используем werk без окончания t.',
      'Use werk without a final t after ik.',
    ],
    learn: ['Ik ___ thuis.', 'Я работаю дома.', 'I work at home.'],
    repeat: [
      'Ik ___ in de winkel.',
      'Я работаю в магазине.',
      'I work in the shop.',
    ],
    reserve: [
      'Ik ___ met mijn vader.',
      'Я работаю с папой.',
      'I work with my father.',
    ],
    known: 'vader',
  },
  {
    id: 'live',
    kind: 'verb',
    head: 'wonen',
    gloss: 'жить|проживать|live',
    answer: 'woon',
    options: ['woont', 'woon', 'wonen'],
    why: [
      'В форме ik woon пишем две буквы o.',
      'Keep the long vowel with double o in ik woon.',
    ],
    learn: [
      'Ik ___ in Nederland.',
      'Я живу в Нидерландах.',
      'I live in the Netherlands.',
    ],
    repeat: ['Ik ___ in Utrecht.', 'Я живу в Утрехте.', 'I live in Utrecht.'],
    reserve: [
      'Ik ___ bij mijn moeder.',
      'Я живу у мамы.',
      'I live with my mother.',
    ],
    known: 'moeder',
  },
  {
    id: 'waitverb',
    kind: 'verb',
    head: 'wachten',
    gloss: 'ждать|ожидать|wait|wait for',
    answer: 'wacht',
    options: ['wacht', 'wachten', 'werk'],
    why: [
      'В форме ik wacht буква t уже входит в основу.',
      'The stem of wachten already ends in t.',
    ],
    learn: [
      'Ik ___ op de trein.',
      'Я жду поезд.',
      'I am waiting for the train.',
    ],
    repeat: [
      'Ik ___ op de bus.',
      'Я жду автобус.',
      'I am waiting for the bus.',
    ],
    reserve: [
      'Ik ___ op mijn vriend.',
      'Я жду своего друга.',
      'I am waiting for my friend.',
    ],
    known: 'vriend',
  },
]
