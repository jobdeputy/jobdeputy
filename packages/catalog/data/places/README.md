# Place names

The country packs ([#378](https://github.com/jobdeputy/jobdeputy/issues/378)) read a posting's place ("Austin, TX", "Bangalore", "Greater London") against small tables in `src/classify/packs/us.ts`, `gb.ts` and `in.ts`. Nothing here is fetched at run time, in CI or in a Lambda, and no gazetteer is committed: only the tables below.

| Pack | Regions | Cities (lines) | Areas | How the cities were chosen |
|---|---|---|---|---|
| US | 50 states and DC | 199 (187 names; a name in several states has a line for each) | 28 | Chosen by hand from the GeoNames places of about 100,000 people or more (the larger and better-known; no census place that is no city a posting names, such as "Paradise" or "Spring Valley"), plus about 25 smaller towns with many tech jobs ("Mountain View", "Redmond") |
| UK | 4 nations | 86 | 68 | GeoNames places of about 100,000 people or more, less London's boroughs and districts (kept as parts of London), plus a few smaller cities postings often name ("Guildford", "Stirling", "Inverness", "Derry") |
| India | 28 states, 8 union territories | 88 | 42 | Chosen by hand from the GeoNames places of about 300,000 people or more (the larger and better-known; no entry that is a district of a bigger city or looks wrong), plus the tech towns near the big cities ("Noida", "Mohali") and the districts postings name as the place ("Whitefield", "Hinjewadi") |

**Towns beside a code of two countries (#1196).** "CA" is California and Canada's code; "AR", "CO", "DE", "ID", "IL", "IN" and "MT" are countries' codes too, and "WA" is also Western Australia. A town no pack lists says nothing sure beside one of them, unless it is in `src/classify/packs/us-towns.ts`: about 980 US towns, read only right before their own state's code ("Hawthorne, CA"), never alone and never in a title. Chosen by a script from `cities5000.zip` (read 25 December 2026): places of 10,000 people or more, less the pack's own cities and every name GeoNames also has in the other country with 5,000 people or more ("Concord, CA", "Auburn, WA"). "Ontario, CA" is left out by hand; a few towns are added by hand (Corte Madera, Edwards AFB, Sonoma and Vandenberg in California, Lewes and Rehoboth in Delaware).

The states, nations and union territories, the older names ("Bangalore", "Bombay", "Gurgaon", "Orissa"), the metro areas and the districts are written by hand from general knowledge.

**What is not guessed.** A name in two packs ("Birmingham", "Cambridge", "Salem") or in two states ("Springfield", "Portland") is resolved only as far as all its readings agree. A pack's `elsewhere` lists its names that GeoNames also has, with 50,000 people or more and at least a tenth the size of ours, in a country the packs do not cover or in a town the tables leave out ("Hyderabad" in Pakistan, "San Jose" in Costa Rica, "Reading" in Pennsylvania): such a name alone gives nothing. A name is then resolved only with a qualifier ("Hyderabad, Telangana", "Reading, UK").

## Licence and credit

### GeoNames

- **Publisher:** GeoNames (<https://www.geonames.org/>).
- **Source:** <https://download.geonames.org/export/dump/> (`cities15000.zip`: places of 15,000 people or more, read 10 December 2026; `cities5000.zip`, read 25 December 2026, for the towns beside a code; `admin1CodesASCII.txt` for the names of states and nations).
- **Licence:** [Creative Commons Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/), as the dump's `readme.txt` states.
- **Credit** (wherever places the packs resolved are shown or given out, beside the title lists' credits in `../titles/README.md`; the web app's `/credits` page shows it, checked against this file by a test):

  > Place names from [GeoNames](https://www.geonames.org/), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). JobDeputy has selected and changed them.

## What we changed

- Kept only a place's name, its state or nation, and (to decide what is ambiguous) the populations, which are not committed.
- Chose the places by population, dropped census places and districts that postings do not name, and added towns, aliases and areas by hand.
- A city's region is the pack's: a US state's postal code, a UK nation's name, an Indian state's or union territory's name.

## A new country, or more places

1. Download `cities15000.zip` to a folder outside the repo. It is data, never run.
2. List the country's places above the pack's population, and those of the same name elsewhere with 50,000 people or more (a short script outside the repo is enough).
3. Add the cities to the pack's `cities` text and the ambiguous names to its `elsewhere`, and add a test row for each name that is ambiguous both ways.
4. Raise `CLASSIFIER_VERSION` once the visit stores what the packs read (#380), so stored jobs are read again.
