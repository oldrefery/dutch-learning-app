import { hash } from '../graded-batch/goals.mjs'
import { canonical } from '../graded-eval/references.mjs'

// Controlled vocabulary for this bank. Keys mean the same kind of practical
// event, not the same surface object. Inflections and synonyms share a key.
// A plus requires both cues. No global embedding or inferred backstory.
const transport = 'bus tram trein metro pont veerboot taxi trolleybus sneltrein'
const clothing =
  'broek jas trui vest rok jurk shirt hemd pak schoenen schort muts pet hoed sjaal uniform mantel'
const sports =
  'tennis voetbal hockey volleybal badminton basketbal golf rugby handbal'
const property =
  'schuur hut tuinhuis huis woning blokhut bungalow loods garage schuilplaats'
const fields = {
  wait: {
    results: 'uitslag resultaat cijfers examenresultaat',
    arrival: 'gasten bezoek baasje eigenaar vrienden bezoeker',
    meal: 'soep eten maaltijd lunch bestelling pizza',
    traffic: 'groen verkeerslicht stoplicht',
    rescue: 'hulp redding ambulance hulpdienst',
    transport,
    clearance: 'toestemming goedkeuring akkoord vergunning',
    performance: 'voorstelling concert optreden',
    start: 'startschot startsein aftrap',
  },
  think: {
    person: 'jou je+verjaardag moeder vader kapitein oma zus',
    reminder: 'huissleutel sleutel boodschappen',
    memory: 'jeugd kindertijd vroeger',
    safety: 'veiligheid bescherming',
    retirement: 'pensioen pensionering',
    condolences: 'rouw verlies uitvaart begrafenis',
    finance: 'schuld schulden huur hypotheek geld lening',
  },
  love: {
    animal: 'kat hond konijn huisdier',
    sound: 'stilte regen geluid rust',
    pastime: 'lezen boeken boek',
    food: 'honing brood chocolade kaas soep',
    affection: 'jou hem jullie',
    sport: sports,
    freedom: 'vrijheid onafhankelijkheid',
    music: 'muziek jazz opera zang viool gitaar',
  },
  ring: {
    visit: 'oma opa buurman buren buurvrouw vrienden',
    delivery: 'pakket pakketpunt pakketje post pakje',
    signal: 'signaal teken code',
    rescue: 'hulp val nood',
    charity: 'collecte donatie inzameling',
    warning: 'brand rook gaslek gevaar',
    work: 'sollicitatie sollicitatiegesprek kennismakingsgesprek',
    celebration: 'feest verjaardag bruiloft',
  },
  read: {
    mail: 'brief post kaart ansichtkaart',
    instructions: 'instructies etiket handleiding gebruiksaanwijzing',
    fiction: 'verhaal roman sprookje',
    identification: 'badge naambordje naam',
    news: 'nieuws krant artikel',
    dining: 'menu menukaart',
    law: 'vonnis uitspraak arrest',
    travel: 'dienstregeling vertrektijd spoorboekje reisschema',
    stage: 'podium microfoon publiek',
  },
  buy: {
    transport: 'fiets auto scooter brommer',
    groceries: 'brood kaas melk appels boodschappen groenten',
    gift: 'bloemen boeket cadeau',
    admission: 'kaartje ticket toegangsbewijs',
    art: 'schilderij kunstwerk beeldhouwwerk',
    treatment: 'medicijn medicijnen hoestsiroop zalf',
    clothing,
    rights: 'patent octrooi auteursrechten',
    corruption: 'stemmen omgekocht',
    safety: 'brandblusser rookmelder verbanddoos',
    investment: 'aandeel aandelen obligatie obligaties',
    promotion: 'advertentie reclame zendtijd',
  },
  puppy: {
    rest: 'slaapt sliep slapen dutje',
    walk: 'wandel wandeling loopt wandelen',
    theft: 'steelt stal pikt',
    bark: 'blaft blaffen',
    treatment: 'dierenarts onderzoekt onderzocht',
    training: 'leer leert trucje',
    swimming: 'zwemt zwemmen duikt',
    tracking: 'spoor speurt snuffelt',
    guarding: 'bewaakt waakt beschermt',
  },
  login: {
    access:
      'computer account wachtwoord vingerafdruk pincode code gezichtsscan',
    payment: 'betaling betalen factuur',
    fault: 'storing onderbreking fout opnieuw',
    results: 'cijfers uitslag examenresultaten',
    relocation: 'adreswijziging adres verhuizing',
    reservation: 'afspraak reservering afspraakbevestiging boeking',
  },
  see: {
    wildlife: 'vos reiger eend hert vogel konijn zwijn',
    show: 'film voorstelling toneelstuk',
    mistake: 'fout vergissing',
    danger: 'rook vuur gevaar',
    prospect: 'kans mogelijkheid oplossing',
    reunion: 'vader moeder broer zus vriend+weer',
    astronomy: 'telescoop sterrenkijker verrekijker',
    scoring: 'doelpunt goal strafschop',
    contrast: 'verschil overeenkomst',
  },
  satisfied: {
    income: 'loon salaris inkomen',
    proposal: 'plan voorstel',
    portion: 'taart stuk portie',
    race: 'uitslag wedstrijd prestatie',
    service: 'bediening service',
    repair: 'reparatie herstel',
    harvest: 'oogst opbrengst',
    judgement: 'vonnis uitspraak',
    peace: 'akkoord vredesakkoord vredesverdrag bestand',
  },
  when: {
    arrival: 'kamer deur ambulance',
    weather: 'stormt storm regen',
    performance: 'zanger podium publiek',
    outage: 'licht+uit stroom stroomstoring',
    revelation: 'waarheid onderzoek',
    birth: 'baby geboorte wereld',
    delivery: 'postbode pakket bezorger',
    stop: 'stilstand stilstaan',
  },
  received: {
    billing: 'factuur rekening',
    message: 'radiosignaal signaal bericht melding telefoon',
    donation: 'gift donatie bijdrage',
    administration: 'verzoek aanvraag formulier',
    award: 'prijs onderscheiding medaille',
    response: 'kritiek enthousiasme reacties',
    income: 'loon salaris pensioen',
    sport: 'bal pass voorzet',
  },
  feature: {
    architecture: 'gebouw architectuur',
    writing: 'schrijfstijl boek tekst',
    weather: 'klimaat droogte',
    medical: 'ziekte koorts',
    movement: 'dans ritme',
    governance: 'besluitvormingsproces besluitvorming transparantie',
    economy: 'economie inflatie',
    properties: 'elasticiteit veerkracht',
    geography: 'landschap kustlijn heuvels',
  },
  move: {
    visit: 'kwam bezoek woonde',
    education: 'school klas',
    job: 'werk baan contract',
    housing: 'huur huurprijs',
    conflict: 'oorlog gevechten',
    flooding: 'overstroming dijk rivier',
    health: 'operatie behandeling ziekenhuis',
    vote: 'verkiezingen verkiezing stemming',
  },
  idiom: {
    outsiders: 'familie gezin team collega collega+s',
    politics: 'partij stemming',
    reputation: 'schandaal bank',
    label: 'etiket school',
    dishonesty: 'fraude bedrog diefstal',
    dissent: 'protest opstand verzet',
    forgiveness: 'vergeving excuses verzoening',
  },
  agreement: {
    employment:
      'werkt+in werkt+bij werken+in werk+bij kantoor bouw hotel bakkerij fabriek winkel bedrijf nacht',
    machine: 'motor printer computer machine apparaat koelkast',
    medicine: 'behandeling medicatie medicijn therapie pil',
    charity: 'vrijwilliger vrijwilligerswerk onbetaald',
  },
  telephone: {
    ride: 'taxi taxibedrijf',
    advice: 'advies raad kiespijn',
    celebration: 'verjaardag feliciteren bruiloft',
    relatives: 'moeder vader oma opa zus broer',
    emergency: 'brandweer politie noodnummer alarmnummer ambulance',
  },
  motion: {
    duration: 'uur minuten minuut dag dagen',
    weather: 'wind regen storm',
    commute: 'kantoor werk school',
    charity: 'goede+doel sponsortocht sponsoractie',
  },
  children: {
    school: 'klas school',
    food: 'pizza eten delen',
    chores: 'afwas helpen',
    play: 'spelen speelt verstoppertje spelletje',
  },
  feeling: {
    mood: 'blij gelukkig verdrietig',
    safety: 'veilig onveilig',
    health: 'ziek misselijk duizelig',
  },
  write: {
    letters: 'brief brieven kaart',
    press: 'journalist krant artikel',
    identity: 'naam handtekening',
  },
  open: {
    mail: 'brief post envelop',
    door: 'deur voordeur achterdeur poort',
    event: 'tentoonstelling festival congres',
  },
  wear: { clothing, duty: 'verantwoordelijkheid zorg risico' },
  find: {
    lost: 'bril sleutel telefoon portemonnee tas mobiel',
    hiring: 'redacteur medewerker personeel kandidaat',
  },
  stop: { transport, habit: 'roken drinken gokken' },
  play: {
    sport: sports,
    music: 'jazz muziek gitaar',
    involvement: 'rol invloed',
  },
  build: { property, future: 'toekomst relatie vertrouwen' },
}

// Strong evidence can specialize a generic activity, e.g. a phone call to
// a relative specifically to congratulate them. Omit the less specific cue.
const generic = {
  agreement: 'employment',
  telephone: 'relatives',
  motion: 'duration',
  idiom: 'outsiders',
}
export const rulesHash = hash({ fields, generic })
export function event(goal, line, additions = {}) {
  if (typeof line !== 'string' || !Object.hasOwn(fields, goal)) return null
  const words = new Set(canonical(line).split(' '))
  const hits = Object.entries({ ...fields[goal], ...additions[goal] })
    .filter(([, terms]) =>
      terms.split(' ').some(term => term.split('+').every(w => words.has(w)))
    )
    .map(([key]) => key)
  const specific =
    hits.length > 1 ? hits.filter(k => k !== generic[goal]) : hits
  return specific.length === 1 ? specific[0] : null
}

// Compare against *every* prior member. A known collision wins even when
// another reference is vague. Never infer novelty from absence of a match.
export function compare(goal, earlier, line, additions) {
  const key = event(goal, line, additions)
  const history = earlier.map(s => event(goal, s, additions))
  const nearest = key ? history.indexOf(key) : -1
  const label =
    nearest >= 0
      ? 'repeat'
      : !key || !history.length || history.includes(null)
        ? 'unsure'
        : 'distinct'
  return { key, nearest, label }
}
