# Bankomatlar (ATM): banklarning o‘z manbalari — 2026-12-01 tekshiruvi

## Nega kerak

Hozirgi `data/atms.json` — bank.uz dan bir martalik scrape (2026-10-15).

- 3149 ta ATMdan 2168 tasida (69%) bankomatning o‘z manzili emas, filial yoki bosh ofis manzili turibdi. Masalan, Hamkorbankning Farg‘onadagi 36 ta ATMida "Toshkent, Alimkent ko‘chasi 5" yozilgan.
- 3149 ta ATM bor-yo‘g‘i 1790 ta nuqtaga tushadi.
- NBU, SQB, TBC, Anorbank, Trastbank, Orient Finans, Tenge, Turon, Poytaxt umuman yo‘q.
- Ilovada `Atm` modelida manzil maydoni yo‘q, pin bosilsa faqat bank nomi chiqadi.

Shuning uchun xaritadagi ATM qatlami "Bankomat" chipi ortida, standart holatda o‘chiq.

## Topilgan manbalar: 20 bank, ~7 570 ATM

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

## Topilmadi

- **TBC** — `tbcbank.uz/api/v1/locations-map-atms` bor, lekin bo‘sh qaytadi. Bankning o‘z ATMlari yo‘q; `locations-map-caps` da 12 ta xizmat nuqtasi bor.
- **Asakabank** — bank ATM ro‘yxatini e’lon qilmaydi. Saytning backendi (`back.asakabank.uz`, Django) `bank-structure/v1/companies/?page_size=500` da 24 ta yozuv beradi: 22 ta BXM, bosh ofis va **faqat 1 ta ATM** (`type=3`; `number_atms` maydoni deyarli hammasida bo‘sh). Saytning JS kodida ATM xaritasi yoki endpointi yo‘q. Backend so‘rovni brauzer User-Agent'i bilan qabul qiladi (curl'ning standart UA'siga 403, Node fetch ulanishni uzadi). Asakabank uchun hozircha yagona manba — bank.uz (142 ta, manzillar taxminiy).
- **AVO** — faqat kartomatlar (karta chiqaradi, naqd pul bermaydi).
- **Uzcard / Humo** — umumiy ATM xaritasi yo‘q: Uzcardda faqat "16 ming+" statistikasi, Humoda do‘konlar (merchant) ro‘yxatlari bor.
- **Octobank** — `jismoniy-shaxslarga/octobank-bankomatlari` sahifasi bor, lekin koordinatalari yo‘q.
- **Garant** (ulanish vaqti tugaydi), **Universal, Hayot, Apex, KDB, Ziraat, Saderat, Uzum** — ATM ro‘yxati topilmadi.

## Tavsiya etilgan reja

1. **Importer** `officialAtms.js`: yuqoridagi 20 manba, har biri `{ bank, name, address, landmark?, hours?, h24?, cards?: ["UZCARD","HUMO","VISA",…], cashIn?, usd?, fx?, lat, lng, source }` ko‘rinishiga keltiriladi. Ishlamagan importer o‘tkazib yuboriladi, oldingi ma'lumoti saqlanib qoladi.
2. **Shubhali koordinatalar**: 0/0 va O‘zbekistondan tashqaridagi nuqtalar tashlanadi. Bir nuqtada bitta bankning 3 tadan ortiq turli manzilli ATMi tursa (Xalq banki holati), ular xaritaga qo‘yilmaydi, faqat ro‘yxatda manzil bilan qoladi.
3. **bank.uz** faqat rasmiy manbasi yo‘q banklar uchun qoladi (Asakabank, Infinbank, Garant…), "manzil taxminiy" belgisi bilan. Yoki butunlay olib tashlanadi.
4. **Ilova va sayt**: `Atm` ga address, landmark, hours, cards, cashIn, usd qo‘shiladi. Pin bosilganda manzil, "Yo‘nalish" tugmasi va belgilar (Humo / Uzcard / Visa / Dollar / Pul qo‘yish / 24 soat) chiqadi. Filtr: "Visa", "Dollar beradi", "24/7".
5. **Yangilash**: `build.js full` (kuniga ikki marta), filiallar bilan birga.

## Amalga oshirildi (2026-12-01)

- `src/officialAtms.js` — 20 bank importeri (Asakabank yo‘q). Kapitalbank sahifasi GitHub'dan 403 qaytaradi: `FETCH_KEY` bo‘lsa `_fetch` relay orqali o‘qiladi. SQB kirill yozuvi lotinga o‘giriladi (`cyrToLatin`).
- `src/atmMerge.js` — rasmiy ro‘yxat asosiy manba. bank.uz nuqtasi faqat o‘sha bankning rasmiy ATMidan 300 m dan uzoqda bo‘lsa qo‘shiladi va `approx` belgisini oladi; uning 5 martadan ko‘p takrorlangan "manzil"i tashlab yuboriladi. Bir bankning 15 m ichidagi ATMlari bitta pinga birlashadi (`n`). Rasmiy nuqta ham `approx` bo‘ladi, agar manzilidagi viloyat koordinatadan uzoq bo‘lsa yoki bir nuqtada bitta bankning 3 tadan ortiq turli manzilli ATMi tursa.
- `server.js getAtms` — `DATA_DIR/official-atms.json` da saqlanadi (20 soat). Bir bankning importeri ishlamay qolsa, o‘sha bankning oldingi ro‘yxati saqlanib qoladi. `build.js full` → `api/atms.json`.
- Lokal sinov (Kapitalbanksiz): 6000 ta rasmiy ATM; shundan 347 tasi `approx`. bank.uz'ning 1100 nuqtasi rasmiy ATMlar bilan ustma-ust tushdi, 2031 tasi qo‘shimcha qo‘shildi. Natija: 5321 pin, ~940 KB.
- Ilova: `Atm` modelida manzil, mo‘ljal, ish vaqti/24 soat, karta tizimlari, pul qo‘yish, dollar, valyuta almashtirish, ATMlar soni va "joylashuv taxminiy" belgisi bor. Bularning hammasi pin oynasida ko‘rinadi.
