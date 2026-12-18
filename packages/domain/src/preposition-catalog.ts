// The marked slot is the only part hidden from the learner. Reserve prompts are
// authored for delayed recall and must never be served as introductory examples.
export type PrepositionTheme = 'travel' | 'work' | 'daily-life'

export interface PrepositionGoal {
  id: string
  // Each topic selects an introductory sentence with matching subject matter.
  topics: Partial<Record<PrepositionTheme, string>>
  verb?: string
  answer: string
  options: readonly string[]
  meaning: { en: string; ru: string }
  explanation: { en: string; ru: string }
  examples: ReadonlyArray<
    readonly [source: string, prompt: string, difficulty?: 'extended']
  >
  reserve: readonly string[]
  // Captures surround the one slot in a single sentence; the meaning cue disambiguates it.
  personalPattern?: RegExp
}

export const prepositionCatalog: readonly PrepositionGoal[] = [
  {
    id: 'wachten-op',
    explanation: {
      en: 'Wachten takes op before the person or thing you are waiting for.',
      ru: 'После wachten ставим op перед тем, кого или чего ждём.',
    },
    verb: 'wachten',
    topics: {
      travel: 'a1:wachten',
      work: 'dictionary:5f0723eb-0b62-54b5-b450-a18730c33e7c',
    },
    answer: 'op',
    options: ['naar', 'op', 'van'],
    meaning: {
      en: 'waiting for someone or something',
      ru: 'ждать кого-то или чего-то',
    },
    examples: [
      ['a1:wachten', 'Ik wacht ___ de bus.'],
      [
        'dictionary:92dd80ca-5e5e-5fd5-8193-c59e3091f5cc',
        'We moesten even wachten ___ de kelner.',
      ],
      [
        'dictionary:5f0723eb-0b62-54b5-b450-a18730c33e7c',
        'We wachten ___ de aankomst van de gasten.',
      ],
      [
        'dictionary:bbce41b3-64ed-59a5-9631-431e291defb8',
        'Het kind zat braaf te wachten ___ zijn moeder.',
      ],
    ],
    personalPattern:
      /^((?:[^.!?]*?\s)?(?:wacht|wachtte|wachten|wachtten)(?: nog| even)? )op( (?:de bus|de trein|mijn vriend|mijn vriendin|een antwoord|de uitslag|zijn moeder)[.!?])$/iu,
    reserve: [
      'Mijn pakket komt vandaag. We moeten thuis ___ de postbode wachten.',
      'Wij hebben een vraag gesteld. Nu wachten we ___ het antwoord.',
    ],
  },
  {
    id: 'clock-time',
    explanation: {
      en: 'Use om before a specific clock time.',
      ru: 'Перед точным временем на часах ставим om.',
    },
    topics: {
      travel: 'a1:trein',
      work: 'dictionary:98e5bc07-4222-5f58-9b8f-f00136bbd037',
      'daily-life': 'a1:eten',
    },
    answer: 'om',
    options: ['in', 'na', 'om'],
    meaning: {
      en: 'at the stated time, exactly',
      ru: 'точно в указанное время',
    },
    examples: [
      ['a1:trein', 'De trein komt ___ acht uur.'],
      ['a1:eten', 'We eten ___ zes uur.'],
      ['a1:opstaan', 'Ik sta ___ zeven uur op.'],
      [
        'dictionary:34877435-4707-5eb6-96ef-96d4d1921211',
        'Kun je me ___ acht uur van het station afhalen?',
      ],
      [
        'dictionary:936dd9a3-7c07-53c3-9083-c494b49ad3d0',
        'Mijn wekker gaat elke ochtend ___ zeven uur af.',
      ],
      [
        'dictionary:98e5bc07-4222-5f58-9b8f-f00136bbd037',
        'Ik log elke ochtend ___ acht uur in op mijn computer.',
      ],
    ],
    personalPattern:
      /^((?:[^.!?]*?\s)?)om( (?:[01]?\d|2[0-3]|een|twee|drie|vier|vijf|zes|zeven|acht|negen|tien|elf|twaalf) uur\b[^.!?]*[.!?])$/iu,
    reserve: [
      'De tandarts verwacht mij precies ___ tien uur.',
      'De winkel sluit precies ___ zes uur.',
    ],
  },
  {
    id: 'luisteren-naar',
    explanation: {
      en: 'Use luisteren naar to say who or what you are listening to.',
      ru: 'Luisteren naar указывает, кого или что слушают.',
    },
    verb: 'luisteren',
    topics: {
      'daily-life': 'a1:luisteren',
      work: 'dictionary:c6978451-49f4-5b59-a78d-b9546e22c50f',
    },
    answer: 'naar',
    options: ['voor', 'van', 'naar'],
    meaning: {
      en: 'listening to someone or something',
      ru: 'слушать кого-то или что-то',
    },
    examples: [
      ['a1:luisteren', 'Ik luister ___ de radio.'],
      [
        'dictionary:c6978451-49f4-5b59-a78d-b9546e22c50f',
        'Wees niet zo koppig en luister ___ mijn advies.',
        'extended',
      ],
      [
        'dictionary:aea99816-ff81-5881-b1ae-1440dcc198c0',
        'De stoute jongen wilde niet luisteren ___ zijn moeder.',
        'extended',
      ],
    ],
    personalPattern:
      /^((?:[^.!?]*?\s)?(?:luister|luistert|luisteren|luisterde|luisterden) )naar( (?:de|het|een|mijn|jouw|zijn|haar|onze|muziek)\b[^.!?]*[.!?])$/iu,
    reserve: [
      'De gids vertelt een verhaal. We luisteren ___ haar.',
      'Mijn collega legt iets uit. Ik luister ___ zijn uitleg.',
    ],
  },
  {
    id: 'houden-van',
    explanation: {
      en: 'Houden van means to love or like someone or something.',
      ru: 'Houden van означает «любить кого-то или что-то».',
    },
    verb: 'houden',
    topics: { 'daily-life': 'a1:houden' },
    answer: 'van',
    options: ['van', 'om', 'met'],
    meaning: { en: 'liking or loving something', ru: 'любить что-либо' },
    examples: [
      ['a1:houden', 'Wij houden ___ muziek.'],
      [
        'dictionary:7a7bfaf4-6e04-5a7c-9780-1bdd3b9a9600',
        'Niemand houdt ___ een bazige collega.',
        'extended',
      ],
      [
        'dictionary:a7dc74c8-6ac1-497c-9f75-3be5b659b113',
        'Ze houdt ___ brood dat lekker kruimig is.',
        'extended',
      ],
      [
        'dictionary:f75c9929-4aed-504c-8a20-cd997e9bad3d',
        'Niemand houdt ___ een opschepper op de werkvloer.',
        'extended',
      ],
    ],
    reserve: [
      'Mijn zoon houdt ___ tekenen.',
      'Ik kook graag. Ik houd ___ lekker eten.',
    ],
  },
  {
    id: 'denken-aan',
    explanation: {
      en: 'Use denken aan when someone or something is on your mind.',
      ru: 'Denken aan означает «думать о ком-то или о чём-то».',
    },
    verb: 'denken',
    topics: { 'daily-life': 'a1:denken' },
    answer: 'aan',
    options: ['uit', 'aan', 'bij'],
    meaning: {
      en: 'having someone or something in mind',
      ru: 'мысленно вспоминать кого-то или что-то',
    },
    examples: [
      ['a1:denken', 'Ik denk ___ mijn familie.'],
      [
        'dutch-a1-01:entry-7e71dc573d9e827c57220756',
        'Denk je vaak ___ je jeugd?',
      ],
    ],
    personalPattern:
      /^((?:[^.!?]*?\s)?(?:denk|denkt|denken|dacht|dachten)(?: vaak| weer)? )aan( (?:de|het|mijn|zijn|haar|je|vroeger)\b[^.!?]*[.!?])$/iu,
    reserve: [
      'Mijn zus is ver weg. Ik denk elke dag ___ haar.',
      'Deze foto is oud. Ik denk weer ___ vroeger.',
    ],
  },
  {
    id: 'rekenen-op',
    explanation: {
      en: 'Use rekenen op for the person or thing you count on.',
      ru: 'Rekenen op означает «рассчитывать на кого-то или что-то».',
    },
    verb: 'rekenen',
    topics: { work: 'dutch-a1-01:entry-e06fb29bfdb0ad715dbc56de' },
    answer: 'op',
    options: ['aan', 'met', 'op'],
    meaning: {
      en: 'relying on somebody or something',
      ru: 'рассчитывать на кого-то или что-то',
    },
    examples: [
      [
        'dutch-a1-01:entry-e06fb29bfdb0ad715dbc56de',
        'Je kunt ___ mijn hulp rekenen.',
      ],
    ],
    reserve: [
      'Je hebt beloofd te komen. Wij rekenen ___ jou.',
      'Mijn team rekent ___ mijn steun.',
    ],
  },
  {
    id: 'transport-met',
    explanation: {
      en: 'Use met before the means of transport you take.',
      ru: 'Met указывает, на каком транспорте едут.',
    },
    topics: { travel: 'a1:gaan' },
    answer: 'met',
    options: ['bij', 'met', 'om'],
    meaning: {
      en: 'using a means of transport',
      ru: 'ехать на указанном виде транспорта',
    },
    examples: [
      ['a1:gaan', 'We gaan ___ de trein.'],
      [
        'dictionary:f8e40372-638c-5ca2-9c51-593289d92fa4',
        'Ik forens elke dag ___ de trein tussen Utrecht en Amsterdam.',
        'extended',
      ],
      [
        'dictionary:0a4ec0e3-a7b0-5efa-a0b5-a743b89b50ba',
        'Ik pendel elke dag ___ de trein tussen Utrecht en Amsterdam.',
        'extended',
      ],
    ],
    personalPattern:
      /^((?:[^.!?]*?\s)?(?:gaan|ga|gaat|rijd|rijden|reist|reis|reizen|pendel|forens)(?: elke dag| vandaag| morgen)? )met( (?:de bus|de trein|de tram|het vliegtuig)\b[^.!?]*[.!?])$/iu,
    reserve: [
      'Mijn fiets is kapot. Ik ga vandaag ___ de bus naar school.',
      'Voor deze reis gaan wij ___ het vliegtuig.',
    ],
  },
  {
    id: 'thanks-voor',
    explanation: {
      en: 'Voor introduces the reason after bedankt or dank je wel.',
      ru: 'После bedankt или dank je wel предлог voor указывает, за что благодарят.',
    },
    topics: {
      'daily-life': 'a1:dank je wel',
      work: 'dictionary:6c2853c7-88c0-5c7b-a2e0-75162dbb647b',
    },
    answer: 'voor',
    options: ['voor', 'naar', 'bij'],
    meaning: {
      en: 'saying what you are thankful for',
      ru: 'указать, за что благодаришь',
    },
    examples: [
      ['a1:dank je wel', 'Dank je wel ___ je hulp.'],
      [
        'dictionary:6c2853c7-88c0-5c7b-a2e0-75162dbb647b',
        'Bedankt ___ je gulle aanbod, maar ik kan het niet aannemen.',
        'extended',
      ],
    ],
    personalPattern:
      /^((?:dank je wel|dank u wel|bedankt) )voor( [^.!?]+[.!?])$/iu,
    reserve: ['Bedankt ___ de mooie bloemen!', 'Dank u wel ___ uw geduld.'],
  },
  {
    id: 'zich-ontfermen-over',
    verb: 'zich ontfermen',
    topics: { 'daily-life': 'lesson:care' },
    answer: 'over',
    options: ['voor', 'over', 'om'],
    meaning: {
      en: 'taking someone or something into your care',
      ru: 'взять кого-то или что-то под свою опеку',
    },
    explanation: {
      en: 'Use zich ontfermen over for the person or thing you take care of.',
      ru: 'Zich ontfermen over iemand of iets — взять кого-то под опеку или заняться чем-то.',
    },
    examples: [
      ['lesson:care', 'De buren ontfermen zich ___ de zwerfkat.', 'extended'],
    ],
    personalPattern:
      /^((?:[^.!?]*?\s)?(?:ontferm(?:t|en|de|den)? (?:me|mij|je|jou|zich|ons|u)|(?:me|je|zich|ons|u)(?= [^.!?]+ ontferm(?:d|en|t|de|den)?\b)) )over( [^.!?]+[.!?])$/iu,
    reserve: [
      'Toen ik ziek was, ontfermde mijn zus zich ___ de kinderen.',
      'Niemand zorgt voor de tuin. Wie wil zich ___ de planten ontfermen?',
    ],
  },
  {
    id: 'zich-kenmerken-door',
    verb: 'zich kenmerken',
    topics: { work: 'lesson:teamwork' },
    answer: 'door',
    options: ['met', 'aan', 'door'],
    meaning: {
      en: 'being characterised by a distinctive quality',
      ru: 'характеризоваться отличительным признаком',
    },
    explanation: {
      en: 'Use zich kenmerken door before the feature that makes something distinctive.',
      ru: 'В конструкции zich kenmerken door предлог door вводит отличительный признак.',
    },
    examples: [
      [
        'lesson:teamwork',
        'Dit team kenmerkt zich ___ een open sfeer.',
        'extended',
      ],
    ],
    personalPattern:
      /^((?:[^.!?]*?\s)?(?:kenmerk(?:t|en|te|ten)? (?:me|mij|je|jou|zich|ons|u)|zich (?:gekenmerkt|kenmerken))(?: altijd)? )door( [^.!?]+[.!?])$/iu,
    reserve: [
      'Het klimaat hier kenmerkt zich ___ lange, droge zomers.',
      'Haar eerste romans kenmerken zich ___ korte zinnen.',
    ],
  },
]

export const prepositionThemeLabels = {
  travel: 'Travel',
  work: 'Work',
  'daily-life': 'Everyday life',
} satisfies Record<PrepositionTheme, string>

export function prepositionExpression(goalId: string): string {
  const goal = prepositionCatalog.find(item => item.id === goalId)!
  if (goal.verb) return goal.verb + ' ' + goal.answer
  if (goalId === 'transport-met') return 'met de trein'
  if (goalId === 'clock-time') return 'om acht uur'
  return 'dank je wel voor je hulp'
}
