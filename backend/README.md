# ValyutaStat backend

Small local scraper API for the Android app.

## Run

```bash
cd backend
npm install
npm start
```

The server listens on `http://localhost:8080`.

## Endpoints

- `GET /health`
- `GET /api/rates/usd`

`/api/rates/usd` combines:

- CBU official USD rate from `https://cbu.uz/uz/arkhiv-kursov-valyut/json/USD/`
- Commercial bank buy/sell rates parsed from `https://bank.uz/uz/currency/dollar-ssha-uz-aqsh-dollari`

The response is cached in memory for 15 minutes by default. Override with `CACHE_TTL_MS`.

## Separate Yandex branch dataset

Yandex results are stored separately in `data/yandex-branches.json`; the existing `branches.json` dataset and `/api/branches` response are not merged or overwritten. The separate endpoint is `GET /api/branches/yandex`.

Set `YANDEX_PLACES_KEY` and run `npm run import:yandex-branches` to fetch the Uzbekistan dataset. The importer keeps its own 30-day cache and accepts `-- --force` to refresh early. Set `YANDEX_BANK_QUERIES` to a comma-separated list if the Yandex-approved query terms for your license require different wording. Full scheduled builds refresh this cache when it expires; add the key as the `YANDEX_PLACES_KEY` GitHub Actions secret for that to work in production.

The initial Yandex file contains only the branch captured in Arc and is marked `coverage: sample`; the API endpoint returns it only until its `expiresAt`. A countrywide import requires the Yandex API key in the environment. Search is tiled across Uzbekistan and records completeness diagnostics because the Places API returns ranked search matches, not a guaranteed complete directory.

## Free OSM ATM baseline for Tashkent

`npm run import:hdx-atms` downloads the HOT/HDX financial-services export (ODbL, from OpenStreetMap) and writes `data/osm-atms-tashkent.csv` and `.geojson`. It is a separate, small overlay — it does not overwrite the official/portal ATM list. See `OSM_ATM_DATA.md` for the schema, license terms and coverage comparison.

## Complete ATM master list

```bash
npm run import:bankx-atms                       # national portal: 10,454 ATMs, 30 banks
npm run refresh:official-atms                  # all banks; add -- --only=Kapitalbank to refresh one
npm run export:atm-master                      # data/atm-master*.csv and .geojson
npm run validate:atm-data                      # bounds, duplicates, counts, Tashkent cut
```

`atm-master.csv` is the deduplicated map list (one row per spot, `ATMsAtSpot` for multiple machines); `atm-master-raw.csv` is every source record after exact-duplicate removal. Current output: 9,926 pins countrywide (4,074 in Tashkent) and 15,392 unique raw records (6,039 in Tashkent), 31 banks. The portal importer caches pages for 24 hours (`--fresh` bypasses the cache and keeps the previous snapshot if a refresh fails). The Kapitalbank importer falls back to a local Playwright Chromium when Cloudflare blocks plain HTTP (`ATM_BROWSER_FALLBACK=0` disables it; `npx playwright install chromium` installs the browser). Details and attribution: `ATM_DATA_SOURCES.md`.
