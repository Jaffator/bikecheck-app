# Chat eval

Co unit testy chatu neumí: jestli **model** sáhne po správném toolu, odmítne nesmysl a nevymyslí
si číslo. Pouští se ručně, není součástí `npm test` — stojí tokeny a model není deterministický.

```bash
npm run chat:eval             # celá sada
npm run chat:eval -- A5 D9    # jen tyhle položky
npm run chat:eval:seed        # jen nasypat garáž, bez ptaní modelu
```

Vyžaduje běžící dev DB a Redis a nasazený katalog (`npm run db:devseed`) — bez něj seed spadne
a řekne, co v katalogu chybí. Dál `OPENAI_API_KEY` a `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY`,
`LANGFUSE_BASE_URL` (dev projekt v Langfuse Cloud, EU).

## Jak to funguje

- **`fixture.ts`** — garáž a všechna očekávaná čísla na jednom místě. Datumy jsou offsety ode
  dneška, takže „za posledních 12 měsíců" znamená pořád totéž.
- **`seed_eval.ts`** — smaže všechno, co patří `eval@bikecheck.local`, a nasype fixture znovu.
  Vlastní uživatel drží tvoje data stranou a mazání vlákna zároveň nuluje denní token budget.
- **`questions.ts`** — sada otázek. Jedna položka = jeden až n turnů; kontroluje se poslední
  odpověď. Zdroj pravdy o tom, co se testuje.
- **`run.ts`** — Langfuse experiment: otázky synchronizuje do datasetu `bikecheck-chat`
  (`questions.ts` zůstává zdroj pravdy), zvedne Nest kontext a volá `AiChatService.ask()` napřímo,
  bez HTTP, guardu a throttlu. Před každou položkou smaže vlákno. Běží 3× jako 3 dataset runy, položka
  prochází při 2 ze 3. Experiment se jmenuje podle modelu garage agenta (`garage-gpt-6-luna-…`).

Výstup: zeleno/červeno v konzoli, celé odpovědi, tooly s **argumenty** a trace agentů v Langfuse
experimentu — bez argumentů se „zavolal tool" a „zavolal ho s filtrem, na který se nikdo neptal"
čtou stejně. Modely se porovnávají jako dva experimenty nad stejným datasetem.

## Kontroly

Tvrdě v kódu, žádný druhý model: podřetězec, který v odpovědi **být musí**, který v ní **být
nesmí**, a tooly, které se **měly** zavolat. Porovnává se na normalizovaném textu — bez
diakritiky, malými písmeny, mezery uvnitř čísel pryč. Kde je správných tvarů víc (`1` i `jeden`,
procenta i zbývající kilometry), nese kontrola seznam a stačí jeden z nich.

Runner navíc před první otázkou ověří přes `ServiceTrackingService`, že fixture pořád čte jako
132 % / 45 % — jinak by rozbitá fixture vypadala jako chat, který si vymýšlí.

## Když něco spadne

Nejdřív otevři experiment v Langfuse a přečti, co chat opravdu napsal. Zkušenost z prvního běhu je, že
většina červených jsou příliš přísná očekávání — chat řekl „jeden report" místo „1", nebo napsal
opotřebení v kilometrech místo v procentech. Skutečné chyby chatu vypadají jinak: popře fakt,
který v datech je, nebo si vymyslí argument toolu.

## Compatibility eval

```bash
npm run chat:eval:compatibility                 # routing i agent
npm run chat:eval:compatibility -- routing      # jen routing
npm run chat:eval:compatibility -- agent C1 C4  # jen agent, jen tyhle položky
```

- **`compatibility_items.ts`** — routing položky (kterému agentovi orchestrátor otázku dal, čte se
  z `agent_runs`) a položky compatibility agenta (`standards_checked`, `confidence`, odpověď, tooly).
- **`recorded_searches.ts`** — „web" pro eval: web-search port nahrazený `RecordedWebSearch`, žádné
  Tavily kredity. Ručně psané ve tvaru Tavily výsledků; Author Basic nemá nic schválně (musí říct
  „nejisté").
- Agent se volá přes společný vstup `compatibilityAgent(deps).invoke(input)`, bez orchestrátoru.
- Terra vs Luna: přepni `AGENT_MODELS.compatibility` v `ai.config.ts` a porovnej experimenty
  `compatibility-<model>` v Langfuse.

## Diagnostic eval

```bash
npm run chat:eval:diagnostic                  # routing, agent i scénář
npm run chat:eval:diagnostic -- agent D1 D3   # jen agent, jen tyhle položky
npm run chat:eval:diagnostic -- scenario      # jen end-to-end scénář
```

- **`diagnostic_items.ts`** — routing položky se symptomy, položky diagnostic agenta (příčina,
  doplňující otázka, díl ano/ne) a scénář symptom → díl přes celý chat.
- Scénář E1: přeskakující řetěz na Nuroadu → diagnostic (řetěz na 132 %) → compatibility
  (11rychlostní HG řetěz) na nahraném hledání z `recorded_searches.ts`.
- Sdílené věci (aplikace, datasety, experiment, routing) jsou v **`eval_harness.ts`**.
- Terra vs Luna: přepni `AGENT_MODELS.diagnostic` v `ai.config.ts` a porovnej experimenty
  `diagnostic-<model>` v Langfuse.

## Shopper eval

```bash
npm run chat:eval:shopper   # end-to-end scénář S1
```

- Scénář S1: „Sedí mi na Spectral Lyrik 170 mm?" → compatibility → pauza `search_bazaars` →
  resume `search` → 7 Search Workerů paralelně → Shopper. Eval uživatel dostane na běh Pro (key) a po
  něm ho zase ztratí.
- **`recorded_listings.ts`** — nahrané výsledky bazarů a stránky inzerátů (`extract`): dva živé
  inzeráty, nový díl na zbozi.cz, a tři které nesmí projít (smazaný na Bazoši, smazaný na
  cyklobazaru, 29" vidlice na mtbikeru).
- `askChat` v harnessu na pauzu odpovídá `decline`, takže ostatní evaly končí jako dřív.
