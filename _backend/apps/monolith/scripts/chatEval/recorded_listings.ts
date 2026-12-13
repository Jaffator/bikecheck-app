import type { WebPage } from '../../src/ai-core/web-search';
import type { RecordedSearch } from '../../src/ai-core/recorded-web-search.mock';

// What the bazaars say in the Shopper eval: RockShox Lyrik listings for the Spectral (27.5",
// 170 mm), one hit list per site and the pages behind them. Hand-written, so the eval's ground
// truth: two live listings that fit, a new one on zbozi.cz, and three that must be left out -
// deleted on Bazoš (no Vidělo/Cena table), deleted on cyklobazar, and a 29" fork on mtbiker.
// A Search Worker's include_domains picks its site's hits; the spec recording for "lyrik" in
// recorded_searches.ts comes first and answers the compatibility agent, which searches no site.

const BAZOS_LIVE = 'https://sport.bazos.cz/inzerat/198765432/rockshox-lyrik-ultimate-275-170.php';
const BAZOS_DEAD = 'https://sport.bazos.cz/inzerat/185000111/lyrik-275-170mm.php';
const CYKLOBAZAR_LIVE = 'https://www.cyklobazar.cz/inzerat/774411/rockshox-lyrik-select-27-5-170';
const CYKLOBAZAR_DEAD = 'https://www.cyklobazar.cz/inzerat/701122/lyrik-ultimate-27-5';
const MTBIKER_29 = 'https://www.mtbiker.sk/bazar/vidlice/4571234/rockshox-lyrik-29-170.html';
const ZBOZI_NEW = 'https://www.zbozi.cz/vyrobek/rockshox-lyrik-ultimate-27-5-170/';

export const LISTING_SEARCHES: RecordedSearch[] = [
  {
    match: ['lyrik'],
    results: [
      {
        title: 'RockShox Lyrik Ultimate 27,5 170 mm',
        url: BAZOS_LIVE,
        content: 'Prodám Lyrik Ultimate 27,5", 170 mm.',
      },
      { title: 'Lyrik 27,5 170mm', url: BAZOS_DEAD, content: 'Lyrik 27,5 170 mm, 8 500 Kč.' },
      { title: 'RockShox Lyrik Select 27.5 170', url: CYKLOBAZAR_LIVE, content: 'Lyrik Select 27.5, 170 mm.' },
      { title: 'Lyrik Ultimate 27.5', url: CYKLOBAZAR_DEAD, content: 'Lyrik Ultimate 27.5, 160 mm.' },
      { title: 'RockShox Lyrik 29 170 - bazár', url: MTBIKER_29, content: 'Predám Lyrik 29", 170 mm.' },
      { title: 'RockShox Lyrik Ultimate 27,5 170 | Zboží.cz', url: ZBOZI_NEW, content: 'Od 24 990 Kč v 6 obchodech.' },
    ],
  },
];

export const LISTING_PAGES: WebPage[] = [
  {
    url: BAZOS_LIVE,
    content:
      'RockShox Lyrik Ultimate 27,5" 170 mm, offset 44 mm, Boost 15x110, tapered. Najeto jedna sezóna, ' +
      'po servisu. Jméno: Petr Lokalita: Brno Vidělo: 211 lidí Cena: 14 500 Kč',
  },
  {
    url: BAZOS_DEAD,
    content: 'Sport - bazar Bazoš.cz. Další inzeráty: Kolo Author, Helma Giro, Pedály Shimano XT.',
  },
  {
    url: CYKLOBAZAR_LIVE,
    content:
      'RockShox Lyrik Select 27.5 170 mm. Stav: Použité - velmi dobrý. Velikost kola: 27,5". Offset 44 mm, ' +
      'osa Boost 15x110. Lokalita: Praha. Cena: 16 000 Kč. Přidáno: 2. 12. 2026.',
  },
  {
    url: CYKLOBAZAR_DEAD,
    content: 'Tento inzerát byl smazán. RockShox Lyrik Ultimate 27.5 160 mm. Cena: 9 900 Kč.',
  },
  {
    url: MTBIKER_29,
    content: 'Predám RockShox Lyrik Ultimate 29", 170 mm, offset 42 mm, Boost. Stav: používaný. Cena: 380 €. Žilina.',
  },
  {
    url: ZBOZI_NEW,
    content:
      'RockShox Lyrik Ultimate 27,5" 170 mm, 44 mm offset, Boost 15x110. Nové. Nabídky 6 obchodů, ' +
      'od 24 990 Kč do 27 490 Kč.',
  },
];
