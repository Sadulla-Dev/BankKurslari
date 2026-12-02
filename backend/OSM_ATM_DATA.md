# Toshkent bankomatlari: bepul HDX/OSM ma’lumotlari

## Manba va huquq

- HOT/HDX: [Financial Services of Uzbekistan](https://data.humdata.org/dataset/hotosm_uzb_financial_services), 2026-11-04 kesimi.
- To‘g‘ridan-to‘g‘ri fayl: `hotosm_uzb_financial_services_osm_geojson.zip` ichidagi `financial_services.geojson`.
- Litsenziya: **ODbL** — tijoratda ishlatish mumkin, lekin `© OpenStreetMap contributors` ko‘rsatilishi va hosil qilingan ma’lumot bazasi ODbL bo‘yicha ulashilishi shart.
- Bu ma’lumot to‘liq emas: HDXning o‘zi ham “crowd sourced, not exhaustive” deb ogohlantiradi.

## Nima qiladi

`npm run import:hdx-atms` (yoki `node scripts/import-hdx-atms.mjs`):

1. HDX GeoJSON zip’ni yuklaydi (pullik API yo‘q).
2. Faqat `amenity=atm` va `adm1_name=Tashkent city` nuqtalarini oladi (Toshkent shahri, viloyat emas).
3. Har bir nuqtaga eng yaqin rasmiy/portal ATM masofasini qo‘yadi (`data/official-atms.json` + `data/bankx-atms.json` bo‘lsa) va 200 m dan uzoqdagilarni `gapCandidate` deb belgilaydi.
4. `data/osm-atms-tashkent.csv`, `data/osm-atms-tashkent.geojson` va qo‘lda tekshirish uchun `data/osm-atms-gaps.csv` (farqli nuqtalar) yozadi. Ilovaning `/api/atms` ma’lumotlariga tegmaydi.

CSV ustunlari: `Bank Name, Address, Latitude, Longitude, Source, Osm Id, District, Nearest Official M, Gap Candidate`.
`Bank Name` — OSM `operator` / `name` / `network`; `Address` — `addr_full` (bu kesimda deyarli bo‘sh, shuning uchun `District` alohida saqlanadi).

## 2026-12-02 dagi solishtirish

| Ko‘rsatkich | Soni |
|---|---:|
| HDX dagi barcha obyektlar | 3 467 |
| O‘zbekiston bo‘yicha ATM | 1 308 |
| Toshkent shahri (bbox ichida) | 458 |
| Banklarning o‘z saytlaridan (rasmiy) | 7 549 (Toshkent bbox’ida 2 848) |
| Milliy portaldan (bankxizmatlari.uz) | 10 454 |
| Solishtirish bazasi (rasmiy + portal) | 18 003 |
| Bazadan >200 m uzoqdagi OSM ATM | 10 |
| Manzili bor OSM ATM | 0 |

Xulosa: bu loyihada banklarning o‘z manbalari va milliy portaldan olingan, manzilli va kattaroq baza bor (`ATM_DATA_SOURCES.md`). HDX faqat kichik, manzilsiz qo‘shimcha beradi — shuning uchun u alohida saqlanadi va avtomatik ravishda ilovaga qo‘shilmaydi. Kapitalbank (1 549 ATM) va portal qo‘shilgach OSM nomzodlari 42 → 26 → **10** taga tushdi. Qolgan 10 nuqta 2026-12-02 da OSM API orqali tekshirildi: hammasi haqiqiy `amenity=atm` obyekti, lekin ular yangi yoki portalda yo‘q bo‘lishi mumkin; ODbL share-alike va eskirish xavfi sabab alohida overlay sifatida qoldirildi.

## To‘liq ro‘yxat

`npm run export:atm-master` barcha manbalarni birlashtiradi va `data/` ga yozadi:

| Fayl | Nima |
|---|---|
| `atm-master.csv` / `.geojson` | 9 926 xarita pini; bir binodagi bir nechta ATM `ATMsAtSpot` bilan birlashgan |
| `atm-master-tashkent.csv` / `.geojson` | 4 074 Toshkent pini |
| `atm-master-raw.csv` | 15 392 noyob ATM yozuvi (rasmiy + portal + bank.uz to‘ldiruvchisi) |
| `atm-master-raw-tashkent.csv` | 6 039 Toshkent yozuvi |

CSV ustunlari: `Bank, Name, Address, Landmark, Latitude, Longitude, Source, Approx, Cards, CashIn, USD, FX, Open24h, ATMsAtSpot, InTashkent`.
`Approx=yes` — manzil yoki koordinata taxminiy (bank.uz to‘ldiruvchisi, boshqa viloyatni ko‘rsatgan manzil yoki `40, 64` kabi qo‘pol koordinata). `Cards` — `;` bilan ajratilgan tizimlar. `ATMsAtSpot` — shu nuqtada turgan bir bank ATMlari soni.

## Bo‘shliqlarni to‘ldirish: Overpass

HDX oylik kesim; eng yangi OSM nuqtalari uchun Overpass so‘rovi (pullik emas). Asosiy server band bo‘lishi mumkin — `https://overpass.kumi.systems/api/interpreter` yoki boshqa mirror’dan foydalaning:

```text
[out:json][timeout:60];
area["boundary"="administrative"]["name:en"="Tashkent"]["admin_level"="6"]->.a;
nwr["amenity"="atm"](area.a);
out center tags;
```

Natijani CSV/GeoJSON’ga o‘girish uchun yuqoridagi skriptning filtr qismini qayta ishlatish mumkin. `gapCandidate=true` yozuvlar xaritaga qo‘yishdan oldin qo‘lda tekshirilishi kerak: OSM’da eskirgan yoki noto‘g‘ri nuqtalar bo‘lishi mumkin. Rasmiy saytda bor, OSM’da yo‘q ATMlar esa `official-atms.json` manbasi sifatida saqlanadi va ustunlikka ega.
