# Sri Lanka PDPA: what the draft Privacy page relies on

Research for the draft `/privacy` page (D-108), 4 Dec 2026. Not legal advice: the owner and counsel decide. Read from the Acts themselves:

- **Act No. 9 of 2022:** [Personal Data Protection Act, No. 9 of 2022](https://www.parliament.lk/uploads/acts/gbills/english/6242.pdf), certified 19 March 2022. The srilankalaw.lk copy is the same text.
- **Act No. 22 of 2025:** [Personal Data Protection (Amendment) Act, No. 22 of 2025](https://www.parliament.lk/uploads/acts/gbills/english/6384.pdf), certified 30 October 2025.

The documents.gov.lk copy of the 2022 Act and the DPA's copy of the 2025 Act both answered 404 on 4 Dec 2026.

"s." below is a section of the 2022 Act as amended in 2025.

## Schedule V, item by item

Section 11 requires a controller to give data subjects "the information referred to in Schedule V", "in writing or by electronic means and in a concise, transparent, intelligible and easily accessible form". Schedule V is headed "Collection of personal data" and is attached to sections 11 and 13. Item 1 is to be given "at the time of collection".

| Item | What it asks for                                                                          | Where the page answers                                                          |
| ---- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| 1(a) | identity and contact details of the controller (and representative)                       | Who is responsible: `[Owner legal name]`, `[postal address]`, `[contact email]` |
| 1(b) | contact details of the Data Protection Officer, where applicable                          | Who is responsible: `[name and contact, if one is designated]`                  |
| 1(c) | purposes and the legal basis                                                              | Why, and on what basis                                                          |
| 1(d) | the legitimate interest, where processing relies on Schedule I item (f)                   | Why: security (activity log, rate limits)                                       |
| 1(e) | categories of personal data                                                               | What Nett keeps                                                                 |
| 1(f) | the right to withdraw consent, where processing relies on consent                         | Your rights (second bullet)                                                     |
| 1(g) | recipients or third parties                                                               | Who else handles it                                                             |
| 1(h) | any cross-border transfer the controller intends                                          | Outside Sri Lanka                                                               |
| 1(i) | retention period (s. 9), or the criteria for it                                           | How long it is kept                                                             |
| 1(j) | the rights in Part II and how to use them                                                 | Your rights                                                                     |
| 1(k) | the right to complain to the Authority                                                    | Your rights (dpa.gov.lk)                                                        |
| 1(l) | whether providing the data is required, and what happens if not                           | Why: "You must give an email address…"                                          |
| 1(m) | automated individual decision-making (s. 18), with the logic and consequences             | What Nett decides on its own                                                    |
| 4    | for data not obtained from the person: its source, and whether it was publicly accessible | Where it comes from (bank SMS and statements, through you)                      |

Items 2, 3, 5 and 6 cover further processing, data already known, timing for indirectly obtained data, and exemptions. The page relies on none of them.

## Other sections used

- **s. 2(3)(a):** the Act does not apply to "personal data processed purely for personal, domestic or household purposes by an individual". This covers the person keeping their own ledger. It probably doesn't cover Nett as the service. **Unsure:** whether Nett is the controller, or the user's processor, for third parties named in a user's ledger (payees in transfer descriptions, the people a bill is shared with).
- **Schedule I:** conditions for lawful processing. The page uses (b), "necessary for the performance of a contract to which the data subject is a party", and (f), legitimate interests. Item (h)(iv) counts network and information security as a legitimate interest. **Unsure:** whether counsel prefers consent (a) for anything, such as push alerts. The page treats alerts as part of the service the person turned on.
- **s. 9:** keep data identifiable only as long as necessary for the purpose. The basis for "kept until you delete it", plus the backup and log placeholders.
- **s. 10:** integrity and confidentiality through technical and organisational measures. Basis for "How it is protected". The page claims only what the code does. **Unsure:** encryption at rest by Supabase isn't verified in this repo, so it isn't claimed.
- **ss. 13 to 16, 18:** access, withdrawal of consent and objection, rectification and completion, erasure, review of automated decisions.
  - Erasure (s. 16) is a right in three cases: unlawful processing, withdrawn consent, or a legal requirement. In-app deletion goes further than that: anyone can delete their account at any time.
- **s. 17(1), (1A), (1B), (1C)**, as substituted and inserted by Act No. 22 of 2025, s. 4:
  - answer in writing "without undue delay and within one month";
  - extendable by up to two more months, "which shall not exceed three months" from receipt;
  - the person is told of an extension before the first month ends;
  - the person is told of the right to appeal a refusal.
  - The 2022 text said twenty-one working days; that is replaced.
- **s. 17(6)**, as substituted: requests are "free of charge". The Authority may set rules for when a fee may be charged.
- **s. 19**, as substituted: appeal to the Authority against a refusal.
- **s. 20:** a Data Protection Officer is required only in listed cases, among them processing "which results in a risk of harm … as may be determined by the Authority by way of guidelines" (amended in 2025). **Unsure:** whether Nett must designate one. The page leaves a placeholder.
- **ss. 21, 22:** a controller uses only processors with appropriate measures, bound by contract or law, and processors act only on written instructions. Basis for "They process your data only to provide it". **Not checked here:** each processor's data processing terms (Supabase, Vercel).
- **s. 23:** breach notification to the Authority, and to data subjects where the Authority's rules say so. The page says that, no more.
- **s. 26**, cross-border data flow, replaced in full by Act No. 22 of 2025, s. 10:
  - (1) A controller or processor may make cross-border data flows "only where such controller or processor, ensures compliance with the provisions of Part I, Part II and sections 20, 21, 22, 23, 24 and 25".
  - (2) It adopts instruments specified by an Authority directive under s. 33(c), to ensure binding and enforceable commitments of the recipient in the third country.
  - (3) Notwithstanding (1), it may also transfer where one of these holds:
    - (a) the person explicitly consented after being told the risks;
    - (b) the transfer is necessary for the performance of a contract between the person and the controller;
    - (c) legal claims;
    - (d) public interest;
    - (e) an emergency;
    - (f) transit;
    - (g) other prescribed conditions.
  - "Third country" now means "any territory or country other than Sri Lanka" (s. 56, as amended). The 2022 adequacy-decision route is gone.
  - The page names the transfer: India (Supabase, Vercel). It says the Act allows it under (3)(b), or under (1) with (2) safeguards. Sign-in email goes through Supabase Auth's built-in mailer, whose processing location isn't verified; a US sender (Resend) would be added before it sends.
  - **Unsure:** whether the Authority has issued the s. 33(c) directive, and which basis counsel prefers for each processor.
- **Schedule II and the "special categories" definition (s. 56):** financial data isn't a special category, but "personal data relating to a child" is, and a child is under sixteen. Hence the minimum-age placeholder.

## When the Act applies

Act No. 22 of 2025 s. 2 replaces s. 1(3): every provision except s. 1 comes "into operation on such date or dates as the Minister may appoint, by Order published in the Gazette". It also repeals s. 1(4) and (5).

**Unsure:** which Orders have been made and from when Parts I to III bind. One secondary source says 1 January 2027; it isn't verified here, and the gazette checked (2456/43) answered 404. The page is written to the amended Act as if in force.

## Not covered

- Sinhala and Tamil texts. Under s. 16 of the 2025 Act, the Sinhala text prevails over the Tamil if they conflict. Only the English was read here.
- Any rules, regulations, directives or guidelines the Authority has issued: not checked.
- Laws other than the PDPA, such as the Electronic Transactions Act, consumer protection and banking secrecy: not checked.
