# Bankomatlar (ATM): rasmiy ro‘yxatlar va milliy portal — 2026-12-02

## Nega kerak

Hozirgi `data/atms.json` — bank.uz dan bir martalik scrape (2026-10-15).

- 3149 ta ATMdan 2168 tasida (69%) bankomatning o‘z manzili emas, filial yoki bosh ofis manzili turibdi. Masalan, Hamkorbankning Farg‘onadagi 36 ta ATMida "Toshkent, Alimkent ko‘chasi 5" yozilgan.
- 3149 ta ATM bor-yo‘g‘i 1790 ta nuqtaga tushadi.
- NBU, SQB, TBC, Anorbank, Trastbank, Orient Finans, Tenge, Turon, Poytaxt umuman yo‘q.
- Ilovada `Atm` modelida manzil maydoni yo‘q, pin bosilsa faqat bank nomi chiqadi.

Shuning uchun 2026-12-02 da ikki to‘liq manba birlashtirildi: 20 bankning o‘z saytlari va bankxizmatlari.uz milliy portali. bank.uz esa faqat bo‘shliqni to‘ldiradi.

## 1-manba: banklarning o‘z ro‘yxatlari — 20 bank, 7 549 ATM

Taqqoslash uchun: Uzcard o‘z saytida tarmog‘ida "16 ming+" bankomat borligini yozadi. Faqat Humo ishlaydigan ATMlar bu songa kirmagan bo‘lishi mumkin. Rasmiy umumiy son (Markaziy bank statistikasi) bu tekshiruvda olinmadi.

Hammasi serverdan oddiy `fetch` bilan ochiladi (Kapitalbank bundan mustasno: u `api.qulaykurs.uz/_fetch` relay orqali o‘qiladi, kurslar ham shu yo‘l bilan olinadi). Har bir yozuvda bankning o‘zi bergan manzil bor.

| Bank | Manba | ATM | Qo‘shimcha maydonlar | Izoh |
|---|---|---|---|---|
| **Kapitalbank** | `kapitalbank.uz/uz/branches` → `__NUXT_DATA__` (SSR), `type = "ATM"` | 1549 | `services`: `CASH_WITHDRAWAL_HUMO_VISA_UZS`, `TOPUP_VISA_MC_USD`, `CURRENCY_EXCHANGE_ATM`, `SELF_DEPOSIT`…; `schedule.aroundClock` | Ochiq JSON API yo‘q, ma'lumot HTML ichida. Node fetch'ga Cloudflare 403 qaytaradi, shuning uchun relay kerak. 1198 ta noyob nuqta |
| **Xalq banki** | `xb.uz/api/v1/filial/client/default?filial_type=atm&lang=uz` (+ `Accept-Language: uz`, `X-Localization: uz`) | 1227 | work_hour, work_day | 665 ta noyob nuqta. Tuman ATMlarining bir qismi viloyat markazi koordinatasida (Zomin → Jizzax), 10 tasi 0/0, lekin manzillari to‘g‘ri. Oxirgi yangilanish: 2025-01 |
| **MKBank** | `mkbank.uz/uz/branches/ajax_map_search.php?q=a` (`X-Requested-With`), `section_id = 3184` | 777 | popupHtml: "To‘lov tizimi: Uzcard, Humo, МИР, Visa, UnionPay", telefon, manzil | 410 ta noyob nuqta |
| **Ipak Yuli** | `api.ipakyulibank.uz/site/get-map-content` → `atm` | 573 | visa/uzcard/exchange/cash_in/cash_out_usd | 518 ta noyob nuqta. **Bayroqlarga ishonib bo‘lmaydi**: 537 tasida visa=true, qolgan hammasida 0 |
| **Trastbank** | `trustbank.uz/uz/branches/ajax_map_search_v2.php?s[]=2985` (`X-Requested-With`) | 544 | name ("( HUMO ) … 24/7"), schedule | 425 ta noyob nuqta |
| **SQB** | `sqb.uz/local/templates/sqb/json/bankomats.json` | 526 | **payment_system (UzCard/HUMO/WAY4), has_cash_in, has_cash_out, is_24_7, landmark, location_type, model** | Eng boy manba. `updated_at` 2026-09-15; 21 ta yozuv o‘tkazib yuborilgan |
| **BRB** | `brb.uz/api/locations/atms_uz` | 407 | atmType (UZCARD/HUMO), cashOperation, currencyExchange, hours | 250 ta noyob nuqta. `cashOperation` matni tartibsiz ("Cash in / Cash out", "CashIn-CashOut", "Caash out"…), uni normallashtirish kerak |
| **NBU** | `nbu.uz/locations/parents?lang=uz` → har viloyat uchun `nbu.uz/locations/children?parent_id=…&category_id=367c3312-ab8f-4e5f-a2b3-a999c0ed617a` | 295 | excerpt: "Bankomat turi: UZCARD / HUMO", landmark | 277 ta noyob nuqta. Sahifaning o‘zida Turnstile bor, lekin bu endpointlar ochiq. Statamic `api/collections/locations/entries` ham ishlaydi |
| **Orient Finans** | `ofb.uz/api/collections/locations/entries?filter[site]=uz&limit=3000`, `location_type.title = "Bankomatlar"` | 284 | city, street, house | 182 ta noyob nuqta; `last_modified` 2026-03-12 |
| **Hamkorbank** | `hamkorbank.uz/api-next/bankomats/` | 203 | type (Humo/Uzcard), atm_type ("Naqt pul yechish, kartani to‘ldirish"), work_time, orienter, **state** | 198 ta noyob nuqta; `state` hammasida `enable` |
| **Infinbank** | `dbop.infinbank.com:9443/api/v2/atm/list/` (GET; sahifadagi `locations/js/app.*.js` shu manzilni chaqiradi) | 229 | **availableOperations** (CASH_WITHDRAWAL 229, CARD_INCREASE 51, EXCHANGE 45), **processingTypes** (UZCARD/HUMO/COBADGE), workingTime, region, city, `enabled` | 128 ta noyob nuqta. Manzil qisqa ("Mukimi ko'ch. 20B-2"), to‘liq manzil uchun region va city bilan qo‘shib yoziladi |
| **Ipoteka** | `ipotekabank.uz/about/branches/` → `data-branches='…'`, `filial_type = "TERMINAL"` | 184 | worktime ("Круглосуточно") | Importer bor, faqat filtrni kengaytirish kerak |
| **Aloqabank** | `aloqabank.uz/uz/branches/ajax_map_search.php?q=a`, `section_id = 3184` | 160 | popupHtml (Manzil) | 98 ta noyob nuqta. `3185` = KXKM (42 ta), ATM emas |
| **Tenge** | `tengebank.uz/uz/api/map_new/atm?city=&page=N` (POST `{}`) | 143 | title, address | 8 sahifa |
| **AAB** | `aab.uz/uz/contacts/branches2/` — birinchi `div.filials_list` | 120 | data-hours24, data-exchange | Importer bor |
| **Anorbank** | `anorbank.uz/api/locations.php?lang=uz`, `type = "atm"` | 112 | work_time | |
| **Agrobank** | `agrobank.uz/api/v1/?action=pos.getList…`, `type = "atm"` | 99 | title ichida "(cash in, konversiya)", workingTime | |
| **Davr** | `abbdavr-bank.uz/api/product/api/atm-branch?type=ATM` | 53 | day_and_night | |
| **Turon** | `turonbank.uz/uz/branches/ajax_map_search.php?q=a`, `section_id = 3184` | 49 | popupHtml | |
| **Poytaxt** | `poytaxtbank.uz/uz/branches/ajax_map_search.php?q=a`, `section_id = 3184` | 38 | popupHtml | |

Bitrix banklar (MKBank, Aloqabank, Turon, Poytaxt) bitta modulni ishlatadi: `ajax_map_search.php?q=a`, ATM bo‘limi `section_id = 3184`. Ularni bitta yig‘uvchi o‘qiy oladi.

## 2-manba: bankxizmatlari.uz milliy portali — 30 bank, 10 454 ATM

Manba: `https://bankxizmatlari.uz/uz/atms/` (xarita: `?view=map`). Bu banklarning umumiy xizmat ko‘rsatish portali; har bir yozuvda bank, manzil, karta tizimlari va xizmat belgilari bor.

- Ro‘yxatda **10 454** ATM; xarita payload’i (`arMapPins`) texnik cheklov tufayli 10 000 ta pin beradi. Qolgan 454 ta yozuv `/{id}/` detail sahifasidan olinadi.
- Koordinatalar tuzatiladi: portal ba’zi yozuvlarda o‘nlik nuqtasini tushirib qoldiradi (`69296709` → `69.296709`) yoki LAT/LONni almashtiradi. 454 ta yozuvning koordinatasi detail sahifasidan olindi; yana 61 ta buzuq koordinata normalizatsiya orqali tuzatildi. Natijada **10 454/10 454** yozuv O‘zbekiston chegarasidagi haqiqiy koordinataga ega.
- Maydonlar: `cards` (UZCARD/HUMO/VISA/Mastercard/UnionPay/MIR), `cashIn`, `fx`, `usd`, `h24`, `address`, `portalId`, `source`.
- Bank nomi logotip faylidan aniqlanadi; 30 bankning hammasi ma’lum, noma’lum logotip **0**.
- Litsenziya: ochiq, faktik bankomat ma’lumotlari. Har qanday nashrda `bankxizmatlari.uz` manba sifatida ko‘rsatilishi kerak.

Birlashtirishda rasmiy ro‘yxat ustun: bir bankning 30 m ichidagi ikki manba yozuvi bitta pinga tushadi, rasmiy manzil va `source` saqlanadi, portal esa karta/xizmat belgilarini to‘ldiradi. Portal qamramagan banklar (masalan yangi ATMlar) baribir ro‘yxatda qoladi.

## 3-manba: Markaziy bank reestri (cbu.uz) — 26 bank, 4 857 ATM

Manba: `https://cbu.uz/uz/credit-organizations/banks/atm/1384748` (324 sahifa, har bir ATM sahifasida koordinata). Skript: `npm run import:cbu-atms` → `data/cbu-atms.json`.

- Hammasi 2023-yil 5-oktabrda yuklangan, keyin yangilanmagan. Shuning uchun faqat bo‘shliqni to‘ldiradi: shu bankning 300 m ichida boshqa ATM bo‘lmasa qo‘shiladi.
- Eski nomdagi banklar (Qishloq qurilish bank, Savdogar, Turkiston, Ravnaq, Madad Invest) olinmaydi.
- Sayt tez so‘ralsa 503 qaytaradi: 3 oqim, har so‘rovdan keyin 1,5 s (`CBU_CONCURRENCY`, `CBU_DELAY_MS`). Sahifalar keshlanadi, qayta ishga tushirsa davom etadi.
- 2026-12-03 natija: 1 313 ta yangi ATM qo‘shildi, bank.uz’dan olinadigan taxminiy nuqtalar 999 tadan 78 taga tushdi.

## Rasmiy saytida to‘liq ro‘yxat yo‘q banklar

- **TBC** — `tbcbank.uz/api/v1/locations-map-atms` bo‘sh qaytadi. Bankning o‘z ATMlari yo‘q; `locations-map-caps` da 12 ta xizmat nuqtasi bor. Portalda ham yo‘q.
- **Asakabank** — bank o‘z ATM ro‘yxatini e’lon qilmaydi (backendda 22 BXM va 1 ATM). Portalda **169** ATM bor, shu sababli endi bank.uz’ga tayanmaydi.
- **AVO** — faqat kartomatlar (karta chiqaradi, naqd pul bermaydi); portalda 10 ta.
- **Octobank** — o‘z sahifasida koordinata yo‘q; portalda 101 ta.
- **Uzcard / Humo** — umumiy ATM xaritasi yo‘q: Uzcardda faqat "16 ming+" statistikasi, Humoda do‘konlar (merchant) ro‘yxatlari bor.
- **Garant, Universal, APEX, KDB, Ziraat, Saderat, Uzum** — o‘z saytlarida yagona ATM ro‘yxati topilmadi; portal ularni qamrab oladi.

## Tavsiya etilgan reja

1. **Importer** `officialAtms.js`: yuqoridagi 20 manba, har biri `{ bank, name, address, landmark?, hours?, h24?, cards?: ["UZCARD","HUMO","VISA",…], cashIn?, usd?, fx?, lat, lng, source }` ko‘rinishiga keltiriladi. Ishlamagan importer o‘tkazib yuboriladi, oldingi ma'lumoti saqlanib qoladi.
2. **Shubhali koordinatalar**: 0/0 va O‘zbekistondan tashqaridagi nuqtalar tashlanadi. Bir nuqtada bitta bankning 3 tadan ortiq turli manzilli ATMi tursa (Xalq banki holati), ular xaritaga qo‘yilmaydi, faqat ro‘yxatda manzil bilan qoladi.
3. **bank.uz** faqat rasmiy ro‘yxat ham, portal ham qamramagan bank yoki joy uchun qoladi, "manzil taxminiy" belgisi bilan.
4. **Ilova va sayt**: `Atm` ga address, landmark, hours, cards, cashIn, usd qo‘shiladi. Pin bosilganda manzil, "Yo‘nalish" tugmasi va belgilar (Humo / Uzcard / Visa / Dollar / Pul qo‘yish / 24 soat) chiqadi. Filtr: "Visa", "Dollar beradi", "24/7".
5. **Yangilash**: `npm run import:bankx-atms`, `npm run refresh:official-atms`, `npm run export:atm-master`, `npm run validate:atm-data`; `build.js full` natijani `api/atms.json` ga yozadi.

## Amalga oshirildi

### 2026-12-01

- `src/officialAtms.js` — 20 bank importeri (Asakabank yo‘q). Kapitalbank sahifasi GitHub'dan 403 qaytaradi: `FETCH_KEY` bo‘lsa `_fetch` relay orqali o‘qiladi. SQB kirill yozuvi lotinga o‘giriladi (`cyrToLatin`).
- `src/atmMerge.js` — rasmiy ro‘yxat asosiy manba. bank.uz nuqtasi faqat o‘sha bankning rasmiy ATMidan 300 m dan uzoqda bo‘lsa qo‘shiladi va `approx` belgisini oladi; uning 5 martadan ko‘p takrorlangan "manzil"i tashlab yuboriladi. Bir bankning 15 m ichidagi ATMlari bitta pinga birlashadi (`n`). Rasmiy nuqta ham `approx` bo‘ladi, agar manzilidagi viloyat koordinatadan uzoq bo‘lsa yoki bir nuqtada bitta bankning 3 tadan ortiq turli manzilli ATMi tursa.
- `server.js getAtms` — `DATA_DIR/official-atms.json` da saqlanadi (20 soat). Bir bankning importeri ishlamay qolsa, o‘sha bankning oldingi ro‘yxati saqlanib qoladi. `build.js full` → `api/atms.json`.
- Ilova: `Atm` modelida manzil, mo‘ljal, ish vaqti/24 soat, karta tizimlari, pul qo‘yish, dollar, valyuta almashtirish, ATMlar soni va "joylashuv taxminiy" belgisi bor. Bularning hammasi pin oynasida ko‘rinadi.

### 2026-12-02 — Kapitalbank, milliy portal va to‘liq ro‘yxat

- **Kapitalbank teshigi yopildi.** Cloudflare 403 berganda `getWithBrowser()` lokal Playwright Chromium bilan sahifani render qiladi; o‘chirish uchun `ATM_BROWSER_FALLBACK=0`. Natija: **1 549 ATM**, hammasida manzil, 486 tasida pul qo‘yish va valyuta almashtirish. `npx playwright install chromium` kerak bo‘lishi mumkin; `PLAYWRIGHT_CHROMIUM_EXECUTABLE` bilan yo‘lni ko‘rsatish ham mumkin.
- `npm run refresh:official-atms -- --only=Kapitalbank` — faqat shu bankni yangilaydi, qolganlarini diskdan saqlaydi. `--only` siz barcha 20 bank yangilanadi.
- Rasmiy baza: **7 549 ATM / 20 bank**; 7 547 tasida manzil, 389 tasi `approx`. Toshkent bbox'ida 2 848 ATM.
- **Milliy portal qo‘shildi:** `npm run import:bankx-atms` → `data/bankx-atms.json`, **10 454 ATM / 30 bank**, 10 454 tasida koordinata. 700+ sahifa 24 soatlik kesh bilan yuklanadi; `--fresh` keshni chetlab o‘tadi, tarmoq uzilsa oldingi to‘liq snapshot saqlanadi.
- `src/atmMerge.js` endi uch manbani birlashtiradi: rasmiy ro‘yxat + portal + bank.uz to‘ldiruvchisi. Bir bankning 30 m ichidagi ikki manba yozuvi bitta pinga tushadi; rasmiy manzil ustun, portal karta/xizmat belgilarini beradi. 15 m ichidagi bir manba yozuvlari ham bitta pinga tushadi (`n`). `40, 64` kabi qo‘pol koordinatalar o‘chirilmaydi, lekin `approx` deb belgilanadi.
- `npm run export:atm-master` — `data/atm-master*.csv|geojson` yozadi:
  - **9 926 pin** (bir binodagi bir nechta ATM `n` bilan birlashgan), shundan **4 074 Toshkent**da;
  - **15 392 noyob ATM yozuvi** (rasmiy + portal + bank.uz to‘ldiruvchisi), shundan **6 039 Toshkent**da;
  - 9 483 pinda manzil bor, 974 pin `approx` (manzil boshqa viloyatni ko‘rsatgan, bir nuqtada 3+ manzil yoki koordinata 4 kasrdan qo‘pol);
  - 31 bank, jami `ATMsAtSpot` yig‘indisi 18 973 ta mashina.
- `npm run validate:atm-data` — fayllar, koordinata chegaralari, takrorlar va Toshkent kesimini tekshiradi. Hozirgi holat: **OK**.
- `server.js getAtms` va `build.js full` endi `data/bankx-atms.json` ni ham o‘qiydi; `/api/atms` javobi shu birlashgan ro‘yxat.
- TBC’ning o‘z ATMi yo‘q. HDX/OSM’dagi **10** nomzod alohida qatlamda qoldi (`OSM_ATM_DATA.md`), avtomatik qo‘shilmaydi: ODbL share-alike va eskirgan nuqtalar xavfi bor.
