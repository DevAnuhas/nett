# Planning maths

Pure, integer-minor-unit maths for ARCHITECTURE.md §5.7–5.9. The server use-cases (`packages/server/src/{accounts,planning,goals}.ts` and `packages/server/src/planning/**`) load rows, call these functions and write the results. Exported from `@nett/core` as the `planning` namespace (or import `@nett/core/planning/index.ts` directly).

## Choices where the spec is silent

Candidates for `docs/DECISIONS.md`.

- **Which payday an income belongs to.** The expected payday (clamped to short months) nearest the landing date; ties count as a late salary. The cycle ends the day before the following month's payday. A salary a few days early or late still gives a month-long cycle; every cycle is 12–46 days.
- **One cycle per payday.** No cycle opens if another started fewer than 10 days before (or at any time after) the landing date, for any salary source, so there is never more than one current cycle. When a new cycle opens, an overlapping previous cycle ends the day before it.
- **Back-filled history.** Salary found in imported history still opens a cycle (so saving rates have history), but a cycle that has already ended gets no savings proposal, question or notification.
- **Salary recognition.** The income place's own profile decides (salary or not). Income on a place without a profile (e.g. Other income) counts as salary when a salary profile's payer pattern appears in the description/merchant (longest pattern wins), else when the amount is within ±15 % of a salary profile's expected amount (closest wins, base currency only). Interest is never salary; `asset_sale` transactions are never income.
- **Savings proposal.** Fixed amounts are used as entered but never exceed the income; percentages round down to the whole major unit. No proposal without both savings accounts (usable, same currency as the income).
- **Safe to spend.** "Flooring toward zero" means truncation, also for a negative remainder. `spentPersonal`/`remaining` include today. The latest started cycle stays current while payday is late, up to one default cycle length after its end ("overdue", one day left); after that the number is provisional again. Spendable balance: spendable bank/cash/wallet places in the cycle currency minus what is owed on credit cards (a card in credit adds nothing).
- **Spending.** Expense-place lines of non-void transactions by purchase date, in the base currency. Transfers never touch expense places, except fees inside them, which are spending; `asset_sale`, `investment` and `opening_balance` kinds are excluded as a guard. Grouping by project always includes project-tagged spending. `capUsedBps` rounds down (reaches 10000 exactly at the cap) and is 0 when refunds outweigh spending.
- **Goals.** Per-unit targets and deposit shares round half-even. The saving rate averages net inflow (excluding opening balances) to the goal's funding accounts and funding holdings' accounts over the last ≤ 3 complete cycles, truncated toward zero; with no complete cycle it is the plan's savings (fixed amount, or the percentage of the latest payday, else of the largest expected salary). Projections beyond 100 years are `null` ("more than 100 years").
- **Holdings.** An MMF with no price yet is shown at cost and flagged stale. `daysToMaturity` stops at 0. Closed holdings disappear from holdings and stop counting toward goals.
