# Sources for the Shopper's Search Workers

*Research note for #417 (PRD #416). Tested with the Tavily CLI on **2026-12-11**. Samples are small
(4–11 listings per source, from two search rounds), so the stale rates below are a direction, not a measurement.*
*Everything marked **[reasoning]** is my inference, not something the test showed.*

The question: which Czech and Slovak bazaars and shops get one fixed Search Worker each, and can
Tavily find their listings (`search` with `include_domains`) and read them (`extract`)?

Short answer: **sport.bazos.cz, sport.bazos.sk, cyklobazar.cz, mtbiker.sk/.cz bazaar, sbazar.cz and
zbozi.cz.** All but Bazoš need `extract` with `extract_depth: "advanced"` to be read reliably, and
every listing has to be extracted before it is shown: up to half of what `search` returns from the
bazaars is already deleted or expired. Skip to [Recommendation](#4-recommendation) for the verdict.

---

## 1. Method

- **Discovery.** Open Tavily searches in Czech and Slovak ("bazar kol a dílů", "Fox 36 vidlice koupit
  cena", "RockShox ZEB vidlica cena e-shop", …) gave the candidate domains.
- **Search.** Per domain the same four queries with `include_domains: [domain]`, `max_results: 5`,
  `search_depth: basic`: `Fox 36 vidlice`, `RockShox ZEB`, `Shimano XT kazeta M8100`,
  `Specialized Stumpjumper kolo`. Then a second round of five queries (Lyrik, Float X, GX Eagle,
  XT brakes, DT Swiss wheels) for freshness on the bazaars.
- **Extract.** Up to 8 listing-detail URLs per source and round (duplicates counted once, so a
  bazaar has up to 11 unique listings), first `basic`, then `advanced` where basic failed or
  returned no price. Checked: price, condition, a live-listing field (views, date added)
  and a deleted/expired marker.

## 2. Results per source

"Search" = how many of the four test queries returned real listings or product pages for the part
(not categories, articles or forum threads); whether a listing is still live shows only after
extract, in "Stale in sample" (dead listings / unique listings extracted). "Condition" = where
the extracted text carries the item's condition.

### Bazaars

| Source | Sells | Search | Extract basic | Extract advanced | Condition | Stale in sample |
|---|---|---|---|---|---|---|
| **sport.bazos.cz** (`bazos.cz`) | bikes, parts | 2/4 | price + text ✓ | ✓ | free text only | **4 of 10** deleted |
| **sport.bazos.sk** (`bazos.sk`) | bikes, parts | 2/4 | price + text ✓ | ✓ | free text only | 1 of 11 deleted |
| **cyklobazar.cz** | bikes, parts (bike-only) | 2/4 | page loads, **no price** | price, date ✓ | field ("Stav") | **5 of 11** deleted or expired |
| **mtbiker.sk / mtbiker.cz** `/bazar/` | bikes, parts (bike-only) | 1/4, mixed with shop and forum | fails | price ✓ (pages ~430 kB) | free text | 0 of 2 |
| **sbazar.cz** | bikes, parts | 1/4 | fails 3/4 | price in heading ✓, 3 of 8 fail | free text | 0 of 5 readable; 3 unreadable |
| aukro.cz | auctions, mostly bikes | 1/4, mostly unrelated items | fails | ✓ | free text | 1 of 1 ended |
| nakole.cz `/bazar/` | bikes | 1/4, few listings | fails | fails | – | – |
| bazar.cyklo-kola.cz | bikes | 0/4, only list pages | ✓ (1 listing) | – | – | – |
| vinted.cz | clothes; a few bikes | 0/4 for parts | – | – | – | – |

### Shops and price comparators

| Source | Sells | Search | Extract basic | Extract advanced |
|---|---|---|---|---|
| **zbozi.cz** (comparator) | new parts and bikes from many shops | 2/4 | no price | price ✓ |
| heureka.cz (comparator) | new parts and bikes from many shops | 3/4 | **blocked** | **blocked** (179 chars) |
| koloneto.cz | parts | 2/4 (one query had no results) | no price | price ✓ |
| albie.cz | parts, bikes | 2/4 | no price | price ✓ |
| spoke.cz | parts, bikes | 2/4 | price on 1 of 3 | price, stock ✓ |
| mtbiker.sk / mtbiker.cz `/shop/` | parts, bikes | 2/4 | fails | price, stock ✓ |
| cyklonemcik.cz | parts | 2/4 | no price | **no price** |
| bikero.cz | parts | 3/4 | **blocked** | **blocked** |
| bikeporn.cz | parts, bikes | 0/4 | – | – |

Shops were not checked for freshness: a shop page shows stock ("skladem") instead of being
deleted. bike-forum.cz came up strongly in search (14 of 20 hits on topic), but every hit was a
forum thread.

### How a dead listing shows

- **Bazoš (cz and sk):** the URL still answers 200 with the listing's title, but without the
  `Vidělo: … Cena: …` table; the rest of the page is other listings. Absence of that table = gone.
  Deleted listings stay in Tavily's index for weeks: the four dead Bazoš.cz ones had IDs 3–12
  million below the newest seen.
- **cyklobazar.cz:** explicit text "Tento inzerát byl smazán…" or "…expirovaný"; the price and
  seller are still on the page, so a price alone does not prove the listing is live.
- **aukro.cz:** "Nabídka již skončila".
- **mtbiker, sbazar:** no dead listing was hit in the sample, so the marker is unknown.

### Other observations

- **sbazar.cz** printed "v Rusava" as the location on every extracted listing, whatever the real
  place. **[reasoning]** Probably a default location shown to a visitor without geolocation, so the
  location from sbazar should not be trusted.
- **mtbiker** mixes bazaar, shop, forum and member profiles on one domain. Queries worked better
  with "bazár predám" in them (8 of 8 bazaar URLs for Lyrik), and the worker has to keep only
  `/bazar/…/<id>/` URLs.
- Bazoš answers `basic` extract well; every other recommended source needs `advanced`.
- Prices come in CZK on the .cz sites and EUR on bazos.sk and mtbiker.sk; mtbiker.cz shows EUR on
  bazaar listings too.

## 3. Unusable sources

| Source | Why |
|---|---|
| heureka.cz | Extract blocked (both depths): no price, no detail. Use zbozi.cz instead. |
| bikero.cz | Extract blocked (both depths). |
| aukro.cz | Search returns mostly unrelated items (1/4) and ended auctions. |
| nakole.cz | Few bazaar listings, extract fails at both depths. |
| bazar.cyklo-kola.cz | Search finds only the home and list pages, no listing details. |
| vinted.cz | Clothing marketplace; no bike parts found. |
| bike-forum.cz | A forum, no listings (strong search hits, but threads, not offers). |
| Facebook Marketplace | Needs a login; out of scope in PRD #416. |

## 4. Recommendation

Six fixed workers, plus the open-web worker for everything else:

1. **sport.bazos.cz**: the largest Czech bazaar, bike parts well represented, and the only
   recommended source that basic extract reads fully. Highest stale rate, so every hit needs an extract and the
   `Vidělo / Cena` check.
2. **sport.bazos.sk**: the same site for Slovakia, same parser, fresher index in the sample.
3. **cyklobazar.cz**: bike-only bazaar with structured fields (wheel size, model, date added),
   which helps the fit check. Advanced extract plus the "smazán / expirovaný" check.
4. **mtbiker.sk + mtbiker.cz bazaar**: the largest SK/CZ MTB community bazaar. One worker for both
   domains, because they are one bazaar under two domains (the same listing IDs, e.g. 4564172,
   answer on both); Bazoš cz and sk are separate bazaars, so they take two workers. Its search score
   is the weakest (1/4 on the shared queries), so it earns the slot on audience, not on the test.
   Query with "bazár predám" and keep only listing URLs. Advanced extract; pages are large
   (~430 kB of raw content), so only the listing part should reach the model.
5. **sbazar.cz**: second large general Czech bazaar. Price reads from the heading; ignore its
   location; about a third of extracts fail, so it is the first one to drop if a slot is needed.
6. **zbozi.cz**: new-part prices across many Czech shops in one source, which gives the
   "fair price" anchor next to used listings. It stands in for single shops (koloneto, albie,
   spoke) and for heureka.cz, which is blocked.

## 5. What this means for the Shopper (#421)

- **Extract depth.** Advanced for all but Bazoš. **[reasoning]** At Tavily's published pricing
  (basic search 1 credit; extract 1 credit basic or 2 credits advanced per 5 URLs) a run with six
  workers, two searches each and up to five listings extracted per worker comes to roughly
  12 + (2 × 1 + 4 × 2) = 22 credits, near the top of the PRD's 10–25 estimate.
- **Liveness check per source.** A worker never returns a listing it has not extracted, and each
  source needs its own dead-listing rule (section 2).
- **Currency.** Normalise EUR from bazos.sk and mtbiker to CZK, or show both.
- **Data.** The source list goes into the table or config the PRD asks for, with per row: domain,
  `extract_depth`, a query hint ("bazár predám" for mtbiker), the listing URL pattern and the dead
  marker.

## 6. Credits used for this research

About 160 Tavily credits: ~120 basic searches and ~40 for extracts.
