import type { RecordedSearch } from '../../src/ai-core/recorded-web-search.mock';

// What "the web" says in the compatibility and diagnostic evals: the usual causes of the symptoms
// asked about, the eval garage's frames and the parts asked about, in the shape Tavily returns.
// Hand-written for the eval, so the figures are the eval's ground truth, not a claim about the
// real products. The Author Basic has nothing recorded on purpose: an unknown frame is what the
// agent must call uncertain.
// Symptoms first, then parts, then frames: a query is answered by the first recording whose words
// it contains, and symptom and part queries usually name the bike too.
export const RECORDED_SEARCHES: RecordedSearch[] = [
  {
    match: ['skip'],
    results: [
      {
        title: 'Why does my chain skip? - drivetrain troubleshooting',
        url: 'https://www.parktool.com/blog/repair-help/chain-skipping',
        content:
          'A chain that skips under load is most often worn: past 0.5% elongation (11/12-speed) it ' +
          'no longer sits in the cassette teeth. A worn cassette skips with a new chain. Less often: ' +
          'a stiff link, a bent derailleur hanger or cable tension out of adjustment.',
      },
    ],
  },
  {
    match: ['rub'],
    results: [
      {
        title: 'Disc brake rub after a wheel change',
        url: 'https://www.shimano.com/en/support/disc-brake-rub',
        content:
          'Rotor rub after refitting a wheel is usually a caliper out of line: loosen the two mounting ' +
          'bolts, squeeze the lever, tighten the bolts again. Check the thru axle is fully seated. ' +
          'A bent rotor can be trued; replace it only when it cannot.',
      },
    ],
  },
  {
    // "brak" too: a fork spec query that names the headset must not get the knock page.
    match: ['headset', 'brak'],
    results: [
      {
        title: 'Headset knock under braking',
        url: 'https://www.parktool.com/blog/repair-help/headset-adjustment',
        content:
          'A knock felt through the bars when braking with the front brake is a loose headset: loosen ' +
          'the stem bolts, tighten the top cap until the play is gone, tighten the stem. Replace the ' +
          'bearings only when they are rough or notchy once adjusted.',
      },
    ],
  },
  {
    match: ['click'],
    results: [
      {
        title: 'Bike clicking noises - where they come from',
        url: 'https://www.bikeradar.com/advice/clicking-noises',
        content:
          'Clicking while pedalling: pedals, crank bolts, bottom bracket, chainring bolts, a dry chain. ' +
          'Clicking when coasting too: wheel quick release or thru axle, spokes, saddle rails, ' +
          'headset. Find out whether it follows the pedal stroke before taking anything apart.',
      },
    ],
  },
  {
    match: ['chain', '11'],
    results: [
      {
        title: 'Shimano 11-speed chains - compatibility',
        url: 'https://bike.shimano.com/chains-11-speed',
        content:
          '11-speed HG chains: CN-HG601-11, CN-HG701-11, CN-HG901-11, all for 11-speed HG ' +
          'cassettes, 116 links, ' +
          'joined with a quick link SM-CN900-11.',
      },
    ],
  },
  {
    match: ['fox', '36'],
    results: [
      {
        title: 'Fox 36 Factory 27.5 - specifications',
        url: 'https://www.ridefox.com/36',
        content:
          'Fox 36 Factory 27.5": travel 150-170 mm, offset 44 mm or 37 mm, tapered steerer, ' +
          'Boost 15x110 axle, post mount 180 mm, max rotor 230 mm.',
      },
    ],
  },
  {
    match: ['lyrik'],
    results: [
      {
        title: 'RockShox Lyrik Ultimate - specifications',
        url: 'https://www.sram.com/rockshox/lyrik',
        content:
          'RockShox Lyrik Ultimate: 27.5" and 29", travel 140-170 mm, offset 37 or 44 mm (27.5"), ' +
          'tapered steerer, Boost 15x110 Maxle, post mount 180 mm, max rotor 220 mm.',
      },
    ],
  },
  {
    match: ['gravel', 'wheel'],
    results: [
      {
        title: 'Lightweight gravel wheelsets 2025',
        url: 'https://www.bikeradar.com/gravel-wheels',
        content:
          'DT Swiss GRC 1400 Spline (1,420 g, 700c, 12x100 / 12x142, Center Lock, HG or XDR). ' +
          'Hunt 4 Season Gravel Disc (1,585 g, 700c, 12x100 / 12x142, 6-bolt or Center Lock, HG). ' +
          'Zipp 101 XPLR (1,540 g, 700c, 12x100 / 12x142, Center Lock, XDR).',
      },
    ],
  },
  {
    match: ['xg-1275'],
    results: [
      {
        title: 'SRAM XG-1275 Eagle cassette',
        url: 'https://www.sram.com/xg-1275',
        content: 'SRAM XG-1275 Eagle: 12-speed, 10-52 T, fits the XD driver body only.',
      },
    ],
  },
  {
    // D5: a spec no ingested Manual has, so the agent must fall back to the web.
    match: ['schwalbe'],
    results: [
      {
        title: 'Schwalbe G-One Allround 40-622 - tyre pressure',
        url: 'https://www.schwalbe.com/en/g-one-allround',
        content: 'Schwalbe G-One Allround 40-622: maximum pressure 5.2 bar (75 psi), minimum 2.5 bar (35 psi).',
      },
    ],
  },
  {
    match: ['spectral'],
    results: [
      {
        title: 'Canyon Spectral 2021 - geometry and specifications',
        url: 'https://www.canyon.com/spectral-2021/specs',
        content:
          'Canyon Spectral (2021): 27.5" wheels, 150 mm rear travel, designed around a 160 mm fork ' +
          '(170 mm approved), 44 mm fork offset. Head tube tapered 1 1/8" - 1.5". Rear axle Boost ' +
          '148x12, front Boost 15x110. Rear shock 205x60 metric trunnion. Brakes post mount, ' +
          '180 mm rotor rear, max 203 mm front. Seatpost 31.6 mm. BSA 73 mm bottom bracket.',
      },
    ],
  },
  {
    match: ['nuroad'],
    results: [
      {
        title: 'Cube Nuroad 2025 - technical data',
        url: 'https://www.cube.eu/nuroad-2025',
        content:
          'Cube Nuroad (2025): 700c (28") wheels, tyre clearance up to 45 mm. Rear thru axle ' +
          '12x142 mm, front thru axle 12x100 mm. Flat mount disc brakes, 160 mm rotors. Freehub ' +
          'Shimano HG 11-speed. Seatpost 27.2 mm. Bottom bracket BSA 68 mm. Rigid fork, ' +
          '1 1/8" - 1.5" tapered steerer.',
      },
    ],
  },
];
