// Reviewed surface forms for the finite position only. Never strip suffixes.
const verbs = [
  'zien zie ziet',
  'blijven blijf blijft',
  'denken denk denkt',
  'dromen droom droomt',
  'lezen lees leest',
  'ontvangen ontvang ontvangt',
  'aaien aai aait',
  'vergeten vergeet vergeet',
  'ruiken ruik ruikt',
  'zwaaien zwaai zwaait',
  'kopen koop koopt',
  'brengen breng brengt',
  'drinken drink drinkt',
  'geven geef geeft',
  'zoeken zoek zoekt',
  'komen kom komt',
  'maken maak maakt',
  'werken werk werkt',
  'vinden vind vindt',
  'dragen draag draagt',
  'wachten wacht wacht',
  'gaan ga gaat',
  'horen hoor hoort',
  'staan sta staat',
  'wonen woon woont',
  'zitten zit zit',
  'verkopen verkoop verkoopt',
  'bellen bel belt',
  'koken kook kookt',
  'schrijven schrijf schrijft',
  'rijden rij rijdt',
  'kijken kijk kijkt',
  'helpen help helpt',
  'eten eet eet',
  'slapen slaap slaapt',
  'leren leer leert',
  'betalen betaal betaalt',
  'gebruiken gebruik gebruikt',
  'houden houd houdt',
  'wandelen wandel wandelt',
  'bezoeken bezoek bezoekt',
  'luisteren luister luistert',
  'dansen dans danst',
].map(s => s.split(' '))
export const functionWords =
  'de het een ik jij je u hij zij ze we wij jullie ben bent is zijn heb hebt heeft hebben mij me jou hem haar ons hun mijn jouw uw onze dit deze die'.split(
    ' '
  )
export const prepositions =
  'aan achter bij boven door in met naar naast om onder op over te tot uit van voor zonder na'.split(
    ' '
  )
const basic =
  'kat hond hoed bos koe potlood steen maan stoep vaas touw mond muis neus oog oor gang stad postbode klok stok emmer rok wolk speelplaats nat volwassene dorstig verdrietig tevreden smal wang verhaal duif geldautomaat gezicht meteen dienblad'.split(
    ' '
  )
const common =
  'auto boek broer dag deur fiets geld huis jas jongen kind man meisje moeder school stad stoel straat tafel vader vriend vrouw water werk winkel zus duur goed groot hier klein mooi morgen nat nieuw nu oud snel stil thuis vandaag warm bus trein markt brood appel melk thee koffie honger tijd eten klant restaurant kat hond feest film familie vakantie krant foto cadeau taart naam bakker vriendin oma opa prijs docent probleem vraag antwoord aandacht weekend dochter zoon supermarkt graag samen goedkoop lekker kaas café uur adres fout afspraak'.split(
    ' '
  )
export function vocab(first) {
  const v = first ? verbs.slice(0, 10) : verbs
  return { nouns: [...new Set(first ? basic : common)], verbs: v }
}
export const finite = new Map(
  verbs.flatMap(([root, ...forms]) => [root, ...forms].map(t => [t, root]))
)
