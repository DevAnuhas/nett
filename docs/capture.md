# Nett Capture and merchant logos

Planned after AI questions and memory. Scope was approved on 7 December 2026 through delegated orchestration based on the 4 December Nett product decisions. [D-124](DECISIONS.md#d-124-ai-release-conditions-then-capture-and-recurring-detection)

## Bank SMS

The Capture section uses the existing device and ingest flow. Bank SMS shows the owner's setup, last successful capture, capture health and a way to send a synthetic test. The existing Shortcut stays available for web users and the native app keeps Save to Nett. Capture never requests bank credentials or changes the ledger's statement reconciliation.

Derive status in the shared server from the owner's device and ingest records. Use the existing account boundary and RLS. Publish just the health fields needed by the web and app API, including a state for a device that has never sent anything. Existing device-token and test-message paths remain the writers.

An unknown format from a known bank may contribute a redacted structure and count only after the OTP filter. The shape has four values: amount, date, both or unlabelled. The admin format read groups by day, the allowlisted bank and shape. It returns counts without device or owner identifiers. Existing policies for non-bank senders and one-time codes apply before any persistent capture metric.

`GET /v1/capture` returns the signed-in owner's Bank SMS devices and the newest successful capture and connection-test timestamps. A test alert exercises the connection without counting as a bank capture.

## Merchant logos

Store merchant identity separately from the person's transaction under the same deterministic merchant key used by memory. Start from public sources recorded by an operator. Verify the App Store seller against the merchant identity and first-party domain before taking an app icon. Copy an App Store icon only when the source carries documented permission for this use. Then try the verified website's declared icon and its favicon. Use only recorded public source URLs and their reviewed asset hosts. [Apple Search API terms](https://developer.apple.com/library/archive/documentation/AudioVideo/Conceptual/iTuneSearchAPI/)

Download bounded HTTPS responses over a checked public address, with the certificate verified against the recorded host. Re-encode supported raster images as PNG and strip their metadata. An hourly tick can claim one source due for a check. A changed image becomes a new draft until approved. The review queue holds candidate identity, public source, dimensions and disposition. The owner view keeps its usual merchant display when no asset is published.

`GET /v1/merchant-logos` matches the approved catalog against the same owner's question groups. Nett normalizes each group's first sample merchant internally and returns its public asset ID under the merchant spelling stored on that sample. Older imports join to the same logo without client normalization. Browser and iPhone read the approved PNG from `/api/merchant-logo/<id>` on Nett's web origin. The preview URL with `review=1` is operator-only.

## Owned slices and gates

1. Shared server and web publish the Bank SMS health contract and redacted-format aggregation with two-owner tests and synthetic parser fixtures. App API and native mirror the owner view.
2. Shared server implements deterministic merchant lookup, safe image validation/storage and audited review states with recorded public source metadata. Tests cover seller ambiguity, fallback ordering and invalid images. Web and native then wire the same approved assets into existing merchant surfaces.
3. Verify web and app parity, authorization, non-bank and OTP exclusions, and the journey suite before release. Later admin and support features keep the scope in [D-124](DECISIONS.md#d-124-ai-release-conditions-then-capture-and-recurring-detection).
