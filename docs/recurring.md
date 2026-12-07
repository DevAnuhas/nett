# Recurring charges

Planned after [Nett Capture and merchant logos](capture.md). Scope was approved on 7 December 2026 through delegated orchestration following the 4 December Nett product decisions. [D-124](DECISIONS.md#d-124-ai-release-conditions-then-capture-and-recurring-detection)

The detector reads cleared bank and card statement purchases using the deterministic merchant key. It looks for equal amounts in one currency and five weekly, four monthly, three quarterly or three yearly payments on a stable calendar anchor. The next cycle must still be plausible. Voided entries, refunded purchases, transfers, duplicate evidence and known consumable reloads are excluded. An apparent pattern is a suggestion for the owner to confirm or dismiss.

Store the confirmed series, evidence IDs and cadence in owner-owned rows. A dismissal is remembered so the same evidence does not keep asking. Detecting a pattern or confirming it writes no ledger entry and changes no payment, amount or balance. A new observed charge remains an ordinary transaction.

The shared server owns the detector and confirmation state. Questions shows the recent statement dates. Plan shows confirmed series and labels the next date as an estimate. `GET /v1/recurring` returns `suggestions` and `confirmed`. `POST /v1/recurring/decision` takes `seriesId`, `evidenceVersion` and a `confirmed` or `dismissed` decision. The server recomputes the owner's evidence before saving the decision. A changed set of evidence returns a conflict. A separate release gate follows the Capture release.
