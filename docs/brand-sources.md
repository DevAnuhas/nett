# Brand sources

Where each logo in `apps/web/public/institutions/` came from: banks, card networks and wallets, one catalog for the web and the iPhone app (D-050, D-130). Nothing is hotlinked: both apps ship their own copies (the iPhone's are copied from here by `apps/ios/scripts/copy-logos.ts`).

**Where a mark comes from, in this order (D-130):**

1. **The company's App Store icon, from its verified seller:** the seller on the listing is the company itself or its own group. The icon must show the company's own mark. A product brand's art (an app with its own name and look), a wordmark where a symbol exists, or extra text and art is refused.
2. **Otherwise its own SVG or `apple-touch-icon`,** from the company's own domain.
3. **Otherwise a monogram,** with the reason recorded below.

No third-party logo sites, no AI-generated or redrawn marks, and no wordmark where a mark exists. Never crop, pad, recolour or redraw a mark.

**How a logo gets in:**

1. Download it into its own fresh temp directory. Downloads are untrusted.
2. Run `bun scripts/logos/import.ts <code> <file>`.
   - **SVGs** are optimised with svgo 4.0.0 (`scripts/logos/svgo.config.mjs`), then refused if anything can run, load or embed (`apps/web/src/lib/institutions/svg-safety.ts`).
   - **Rasters** must be square and at least 180 px, or they are refused. They are stored as PNGs at their own side, capped at 256 px: the iPhone draws a 32 pt tile at 3× (96 px). Only the picture chunks are kept (the converter carries the source's EXIF and XMP over), then the file is refused if anything else is in it (`apps/web/src/lib/institutions/png-safety.ts`).
   - `assets.test.ts` checks every committed file again.
3. Record the source below: the URL, the date, and the App Store seller or the domain.
4. Logos render only through `<img>` (the web) or the bundled asset catalog (the iPhone), on the one tile (`packages/core/src/institution-tile.ts`), never inline.

## Logos

Retrieved on 9 Dec 2026. Rasters are stored square at 256 px, or at their own side when smaller (180 px at least).

- **boc**, Bank of Ceylon: `boc.png`. Own domain (boc.lk): https://www.boc.lk/assets/images/favicons/apple-icon-180x180.png. Not the App Store: all 11 of its apps in the Sri Lanka store use product art (for example the B-App “B”, a passbook, the “BOC Flex” wordmark).
- **bochina**, Bank of China: `bochina.png`. App Store icon of “Bank of China” by Bank of China Limited (https://apps.apple.com/lk/app/bank-of-china/id1115667877): https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/f6/8e/a4/f68ea4d3-826d-f659-d903-c4c1e3197641/AppIcon-0-0-1x_U007emarketing-0-6-0-0-sRGB-GLES2_U002c0-85-220.png/1024x1024bb.png
- **cargills**, Cargills Bank: `cargills.png`. Own domain (cargillsbank.com): https://www.cargillsbank.com/wp-content/uploads/2025/04/cb-fav.png. Not the App Store: its one app's icon is the “DIGI” product wordmark.
- **citi**, Citibank: `citi.png`. App Store icon of “CitiDirect” by Citibank, N.A. (https://apps.apple.com/lk/app/citidirect/id1306057136): https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/9c/f6/a4/9cf6a4c5-4aec-ccbb-ad12-d9f780cc17a4/AppIcon-0-0-1x_U007emarketing-0-11-0-85-220.png/1024x1024bb.png
- **combank**, Commercial Bank of Ceylon: `combank.png`. App Store icon of “ComBank” by Commercial Bank of Ceylon PLC (https://apps.apple.com/lk/app/combank/id1453803011): https://is1-ssl.mzstatic.com/image/thumb/Purple116/v4/f5/bf/0f/f5bf0f2c-0ee6-09c1-7945-007b257e26c6/AppIcon-0-0-1x_U007emarketing-0-0-0-10-0-0-sRGB-0-0-0-GLES2_U002c0-512MB-85-220-0-0.png/1024x1024bb.png
- **deutsche**, Deutsche Bank: `deutsche.png`. App Store icon of “Deutsche Bank” by Deutsche Bank AG (https://apps.apple.com/lk/app/deutsche-bank/id1040475847): https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/f5/9d/4b/f59d4bcf-cc77-627d-b703-ab54c8a71474/AppIcon-0-0-1x_U007emarketing-0-8-0-85-220.png/1024x1024bb.png
- **habib**, Habib Bank: `habib.png`. App Store icon of “HBL Mobile” by HABIB BANK LIMITED (https://apps.apple.com/lk/app/hbl-mobile/id1123585628): https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/59/33/4b/59334bae-6748-6bb9-3303-bde5b9ba2431/AppIcon-0-0-1x_U007emarketing-0-11-0-85-220.png/1024x1024bb.png
- **hnb**, Hatton National Bank: `hnb.png`. App Store icon of “HNB Digital Banking” by Hatton National Bank PLC (https://apps.apple.com/lk/app/hnb-digital-banking/id1511404923): https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/bd/d0/cb/bdd0cbf4-8daf-7504-06f0-682a8c2dfa5c/AppIcon-0-0-1x_U007emarketing-0-7-0-85-220.png/1024x1024bb.png
- **hsbc**, HSBC: `hsbc.png`. Own domain (hsbc.com (HSBC Holdings plc)): https://www.hsbc.com/apple-touch-icon.png. Not the App Store: HSBC's app icons add a region or product name (“UK”, “US”, “HSBCnet”) or set the hexagon on product art (the “HSBC Research” long-shadow tile).
- **indianbank**, Indian Bank: `indianbank.png`. App Store icon of “IndSMART IndianBank Mobile App” by Indian Bank (https://apps.apple.com/lk/app/indsmart-indianbank-mobile-app/id6479515872): https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/e3/34/ec/e334ec1a-f0e3-230c-d606-ea538a5b823d/AppIcon-0-0-1x_U007emarketing-0-11-0-85-220.png/1024x1024bb.png
- **mcb**, MCB Bank: `mcb.png`. Own domain of MCB Bank Limited, the licence holder (mcb.com.pk): https://www.mcb.com.pk/assets/images/favicon/apple-touch-icon.png (180 px). Not the App Store: its icon carries the “Bank for Life” tagline, and its “MCB Live” app is a product wordmark. Not mcb.com.lk: every icon it links is the same tagline lockup (`mcb_logo.svg`).
- **ndb**, National Development Bank: `ndb.png`. Own domain (ndbbank.com): https://www.ndbbank.com/images/favicon.png. Not the App Store: both its apps (“NDB Neos”, “Neos Biz”) use the “neos” product brand.
- **nsb**, National Savings Bank: `nsb.png`. Own domain (nsb.lk): https://www.nsb.lk/wp-content/themes/nsb/apple-touch-icon-180x180.png. Not the App Store: its app icon is the “NSB Pay” product wordmark.
- **ntb**, Nations Trust Bank: `ntb.png`. App Store icon of “Nations Direct” by Nations Trust Bank PLC (https://apps.apple.com/lk/app/nations-direct/id1200369339): https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/ab/af/75/abaf75e3-50d8-2384-77d7-6cde7e3726be/AppIcon-prod-0-0-1x_U007emarketing-0-8-0-85-220.png/1024x1024bb.png
- **peoples**, People's Bank: `peoples.png`. Own domain (peoplesbank.lk): https://www.peoplesbank.lk/roastoth/2022/03/cropped-PB-Logo-Emblem-1-270x270.png. Not the App Store: its apps are products (“People's Pay”, “Wave”, “Wyn”).
- **publicbank**, Public Bank Berhad: `publicbank.svg`. Own domain (publicbank.com.lk): https://www.publicbank.com.lk/media/yv5jkgpu/icon-pbe-logo-only.svg. Not the App Store: its icons add text (“MyPB”, “PB QR”, the name set under the emblem) or anniversary art; the domain publishes the emblem alone.
- **sampath**, Sampath Bank: `sampath.png`. App Store icon of “Sampath Vishwa Retail” by Sampath Bank PLC (https://apps.apple.com/lk/app/sampath-vishwa-retail/id6478132816): https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/31/96/6c/31966c9d-26c1-73a4-9fa6-f67412cd935b/AppIcon-0-0-1x_U007emarketing-0-8-0-85-220.png/1024x1024bb.png
- **seylan**, Seylan Bank: `seylan.png`. App Store icon of “SEYLAN Mobile Banking App” by Seylan Bank Plc (https://apps.apple.com/lk/app/seylan-mobile-banking-app/id1061045338): https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/67/89/73/678973a9-79e3-3459-586d-88056c178c13/AppIcon-0-0-1x_U007emarketing-0-3-0-85-220.png/1024x1024bb.png
- **scb**, Standard Chartered: `scb.svg`. Own domain (sc.com/lk): https://www.sc.com/lk/content/themes/standard-chartered-non-retail/assets/src/images/svg/standard-chartered-logo-icon.svg. Not the App Store: its icons add a region or product name (“SG”, “Straight2Bank”).
- **genie**, Dialog Pay: `genie.png`. App Store icon of “Dialog Pay App” by Dialog Axiata PLC (https://apps.apple.com/lk/app/dialog-pay-app/id1475091324): https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/02/7d/98/027d9830-79ea-b3e3-230c-024ce51d53cc/AppIcon-0-0-1x_U007emarketing-0-6-85-220.png/1024x1024bb.png
- **frimi**, FriMi: `frimi.png`. App Store icon of “FriMi” by Nations Trust Bank PLC (https://apps.apple.com/lk/app/frimi/id1179695147): https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/b0/16/a8/b016a86a-f743-a5ef-e396-65a5db60bdb1/AppIcon-prod-0-0-1x_U007emarketing-0-11-0-85-220.png/1024x1024bb.png
- **paypal**, PayPal: `paypal.png`. App Store icon of “PayPal - Send, Manage, Pay” by PayPal, Inc. (https://apps.apple.com/lk/app/paypal-send-manage-pay/id283646709): https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/2e/29/14/2e2914a1-2f28-a62d-4583-09cfc55feaf7/AppIcon-0-0-1x_U007ephone-0-1-0-0-85-220.png/1024x1024bb.png
- **amex**, American Express: `amex.png`. App Store icon of “Amex” by American Express (https://apps.apple.com/us/app/amex/id362348516): https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/34/ae/e3/34aee3d5-fffe-31da-94ea-25b32171fe9d/AppIcon-0-0-1x_U007epad-0-1-0-85-220.png/1024x1024bb.png
- **mastercard**, Mastercard: `mastercard.png`. App Store icon of “Mastercard Global Events” by Mastercard International Incorporated (https://apps.apple.com/lk/app/mastercard-global-events/id1304688529): https://is1-ssl.mzstatic.com/image/thumb/Purple126/v4/67/a0/a4/67a0a41a-f4ab-64e0-aa07-0d8ae01afe1a/AppIcon-1x_U007emarketing-0-7-0-85-220.png/1024x1024bb.png
- **visa**, Visa: `visa.png`. App Store icon of “Visa Digital Emergency Card” by Visa Inc. (https://apps.apple.com/lk/app/visa-digital-emergency-card/id1634850190): https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/e6/0e/87/e60e875c-ae2c-65c9-d9ef-05df14b0ee7c/AppIcon-0-0-1x_U007emarketing-0-5-0-85-220.png/1024x1024bb.png

## Monograms

Each of these shows its monogram (`packages/core/src/institution-tile.ts`), because neither its App Store listing nor its own domain has a square mark that is at least 180 px or an SVG (checked on 9 Dec 2026):

- **amana**, Amana Bank: No square mark: the site links no icons (favicon.ico is 16 px, /apple-touch-icon.png 404); its logo is a wide wordmark JPEG. App Store icons are text or product art.
- **dfcc**, DFCC Bank: No square mark: favicon 16 px, /apple-touch-icon.png 404; the site's DFCC-Logo.jpg is a 500x500 canvas holding the wide lockup with tagline ('DFCC BANK Keep Growing'), sample_icon.svg is not the mark. App Store icons are product brands.
- **hdfc**, HDFC Bank of Sri Lanka: No square mark: favicon.png is 32 px; logo2.svg is the wide 'HDFC BANK' lockup (viewBox 174x58), a wordmark with a small house mark. The App Store 'HDFC Bank' apps are India's HDFC Bank Ltd, a different company.
- **iob**, Indian Overseas Bank: iob.in answers 404 to automated requests (/, /Home.aspx, /apple-touch-icon.png). Every App Store icon alters the mark or adds text.
- **pabc**, Pan Asia Bank: pabcbank.com answers 307 from Sucuri/Cloudproxy (bot challenge); Nett does not get around it. App Store: product wordmark only.
- **psb**, Pradeshiya Sanwardhana Bank: Its only icon (wp-content/uploads/2018/02/icon.png) is 100x100: below 180 px. App Store: product icon.
- **sdb**, Sanasa Development Bank: favicon.png is 100x100 (below 180 px); /apple-touch-icon.png serves an HTML page. App Store: product brands.
- **sbi**, State Bank of India: No square mark: sl.statebank has favicon.ico and sbi_logo.png (219x75 lockup); apple-touch-icon 404 on sl.statebank, sbi.co.in and onlinesbi.sbi. App Store icons are product brands.
- **smib**, State Mortgage & Investment Bank: favicon.png 100x100 (below 180 px), logo.png a 520x130 lockup, /apple-touch-icon.png 500. No App Store app.
- **unionb**, Union Bank: unionb.com serves an Incapsula bot challenge (no icon links; /apple-touch-icon.png 404); Nett does not get around it. App Store: product wordmark.
- **unionpay**, UnionPay: Only a 16 px favicon.png; apple-touch-icon and -precomposed 404. App Store 'UnionPay APP' is the Cloud QuickPass product (Chinese text).

## Licensed banks (CBSL check)

The bank list was checked again on 9 Dec 2026 against the Central Bank of Sri Lanka's lists, both "as at 1st December 2026": 24 licensed commercial banks and 6 licensed specialised banks. Leaving out Sri Lanka Savings Bank (D-050), they are the catalog's 29 banks; nothing was added, removed or renamed.

- **Licensed commercial banks:** https://www.cbsl.gov.lk/en/authorized-financial-institutions/licensed-commercial-banks
- **Licensed specialised banks:** https://www.cbsl.gov.lk/en/authorized-financial-institutions/licensed-specialised-banks

What was added and why is in D-050; the card networks and this list's rules are in D-130.
