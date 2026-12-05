# Brand sources

Where each institution logo in `apps/web/public/institutions/` came from. Every file was taken from the institution's own website or press kit, or, where neither has a usable mark, from its own App Store listing (the app icon, with the seller checked). Nothing is hotlinked: the app serves its own copies.

**How a logo gets in (D-050):**

1. Download it into its own fresh temp directory. Downloads are untrusted.
2. Run `bun scripts/logos/import.ts <code> <file>`.
   - **SVGs** are optimised with svgo 4.0.0 (`scripts/logos/svgo.config.mjs`), then refused if anything can run, load or embed (`apps/web/src/lib/institutions/svg-safety.ts`). `assets.test.ts` checks every committed file again.
   - **Rasters** become PNGs at most 80 px on the longest side: 2× the 40 px tile. Only the picture chunks are kept (the converter carries the source's EXIF and XMP over), then the file is refused if anything else is in it (`apps/web/src/lib/institutions/png-safety.ts`). `assets.test.ts` checks every committed PNG again.
3. Logos render only through `<img>` on a white plate, never inline.

**Choosing the mark:**

- Use the brand's square mark when the site publishes one: an emblem, a symbol or an app icon. Otherwise use a compact lockup that still reads at 40 px.
- Use a monogram tile when neither exists, when the only file is too small to stay sharp, or when the site refuses automated downloads. Never use a blurry logo.
- Never crop, recolour or redraw a mark.

## Logos

Retrieved on 3 Dec 2026 unless the row says otherwise.

| Code       | Institution                      | File           | Source                                                                                                                                                                                                                                                                                           |
| ---------- | -------------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| boc        | Bank of Ceylon                   | boc.png        | https://www.boc.lk/assets/images/favicons/apple-icon-180x180.png                                                                                                                                                                                                                                 |
| cargills   | Cargills Bank                    | cargills.png   | https://www.cargillsbank.com/wp-content/uploads/2025/04/cb-fav.png                                                                                                                                                                                                                               |
| citi       | Citibank                         | citi.png       | https://www.citigroup.com/rcs/citigpa/storage/public/citi-logo-rgb.jpg                                                                                                                                                                                                                           |
| combank    | Commercial Bank of Ceylon        | combank.svg    | https://www.combank.lk/assets/images/combank-fav.svg                                                                                                                                                                                                                                             |
| deutsche   | Deutsche Bank                    | deutsche.png   | https://prod2.master.dwebcms.db.com/application/themes/default/favicon/apple-touch-icon.png (linked from https://www.db.com/sri-lanka/)                                                                                                                                                          |
| frimi      | FriMi                            | frimi.png      | https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/b0/16/a8/b016a86a-f743-a5ef-e396-65a5db60bdb1/AppIcon-prod-0-0-1x_U007emarketing-0-11-0-85-220.png/512x512bb.jpg (the App Store icon of "FriMi" by Nations Trust Bank PLC, apps.apple.com/lk/app/frimi/id1179695147; retrieved 5 Dec 2026) |
| genie      | Dialog Genie                     | genie.png      | https://www.genie.lk/wp-content/uploads/2021/03/genie.png                                                                                                                                                                                                                                        |
| hdfc       | HDFC Bank of Sri Lanka           | hdfc.svg       | https://www.hdfc.lk/assets/images/navigation/logo2.svg                                                                                                                                                                                                                                           |
| hnb        | Hatton National Bank             | hnb.png        | https://www.hnb.lk/logo192.png                                                                                                                                                                                                                                                                   |
| hsbc       | HSBC                             | hsbc.png       | https://www.hsbc.com/apple-touch-icon.png                                                                                                                                                                                                                                                        |
| mcb        | MCB Bank                         | mcb.svg        | https://mcb.com.lk/wp-content/uploads/2023/08/mcb_logo.svg                                                                                                                                                                                                                                       |
| ndb        | National Development Bank        | ndb.png        | https://www.ndbbank.com/images/favicon.png                                                                                                                                                                                                                                                       |
| nsb        | National Savings Bank            | nsb.png        | https://www.nsb.lk/wp-content/themes/nsb/apple-touch-icon-144x144.png                                                                                                                                                                                                                            |
| ntb        | Nations Trust Bank               | ntb.png        | https://www.nationstrust.com/assets/images/fav/apple-touch-icon.png                                                                                                                                                                                                                              |
| paypal     | PayPal                           | paypal.png     | https://newsroom.paypal-corp.com/image/PP_Logo_MR_black.png (PayPal newsroom, media resources)                                                                                                                                                                                                   |
| peoples    | People's Bank                    | peoples.png    | https://www.peoplesbank.lk/roastoth/2022/03/cropped-PB-Logo-Emblem-1-180x180.png                                                                                                                                                                                                                 |
| psb        | Pradeshiya Sanwardhana Bank      | psb.png        | https://www.rdb.lk/wp-content/uploads/2018/02/icon.png (the bank's site as CBSL lists it)                                                                                                                                                                                                        |
| publicbank | Public Bank Berhad               | publicbank.svg | https://www.publicbank.com.lk/media/yv5jkgpu/icon-pbe-logo-only.svg                                                                                                                                                                                                                              |
| sampath    | Sampath Bank                     | sampath.png    | https://www.sampath.lk/favicon2x.png                                                                                                                                                                                                                                                             |
| sbi        | State Bank of India              | sbi.png        | https://sl.statebank/o/sbi-fo-theme/images/sbi_logo.png                                                                                                                                                                                                                                          |
| scb        | Standard Chartered               | scb.svg        | https://www.sc.com/lk/content/themes/standard-chartered-non-retail/assets/src/images/svg/standard-chartered-logo-icon.svg                                                                                                                                                                        |
| sdb        | Sanasa Development Bank          | sdb.png        | https://www.sdb.lk/templates/assets/images/favicon.png                                                                                                                                                                                                                                           |
| seylan     | Seylan Bank                      | seylan.png     | https://www.seylan.lk/images/web/icons/logo-2025.png                                                                                                                                                                                                                                             |
| smib       | State Mortgage & Investment Bank | smib.png       | https://www.smib.lk/website/assets/images/favicon.png                                                                                                                                                                                                                                            |

## Monogram tiles

Each of these shows its short code on a tile, because no clean mark could be taken from the institution's own site:

| Code       | Institution          | Why no logo                                                                                                                                        |
| ---------- | -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| amana      | Amana Bank           | Only a wide wordmark (https://www.amanabank.lk/images/site-specific/home-page-revamp-2023/amana-logo-new-purple.jpg) that cannot be read at 40 px. |
| bochina    | Bank of China        | Only a 101 × 29 px lockup (https://www.bankofchina.com/images/boc2013_ovs_ft_logo.png): too small to stay sharp.                                   |
| dfcc       | DFCC Bank            | Only a wide lockup (DFCC-LogoStack.png on properties.dfcc.lk) and a 16 px favicon.                                                                 |
| habib      | Habib Bank           | https://www.hbl.com/ refused automated downloads (redirect loop).                                                                                  |
| indianbank | Indian Bank          | Only a wide bilingual lockup and a 32 px icon on https://www.indianbank.in/.                                                                       |
| iob        | Indian Overseas Bank | https://www.iob.in/ returned 404 to automated downloads.                                                                                           |
| pabc       | Pan Asia Bank        | https://www.pabcbank.com/ serves a JavaScript bot challenge; Nett does not get around it.                                                          |
| unionb     | Union Bank           | https://www.unionb.com/ serves a bot challenge (Incapsula); Nett does not get around it.                                                           |

## Licensed banks (CBSL check)

The bank list was checked on 3 Dec 2026 against the Central Bank of Sri Lanka's lists, both "as at 1st December 2026":

- **Licensed commercial banks:** https://www.cbsl.gov.lk/en/authorized-financial-institutions/licensed-commercial-banks
- **Licensed specialised banks:** https://www.cbsl.gov.lk/en/authorized-financial-institutions/licensed-specialised-banks

What was added and why is in D-050.
