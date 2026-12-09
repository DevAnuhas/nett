# Push to the iPhone app (APNs)

The iPhone registers its token and environment with `POST /v1/push-tokens`. Tokens are owner-scoped and bound to the sign-in that registered them. The existing notification outbox can deliver to web subscriptions and one explicitly approved iPhone development binding.

## Routine owner delivery

Enable this path in the Production web runtime with `NETT_APNS=owner-sandbox` and the exact `APNS_OUTBOX_OWNER_ID`, `APNS_OUTBOX_BINDING_ID` and `APNS_OUTBOX_SESSION_ID` confirmed for the opted-in iPhone. Set `APNS_OUTBOX_ACTIVE_FROM` to the UTC activation instant with exactly three fractional digits, such as `2026-12-09T04:00:00.123Z`. APNs accepts only alerts created from that instant. Confirm the development entitlement, notification permission and live binding before enabling. Keep the binding identifiers private. Use the existing Sandbox, Topic Specific key for `com.arnoandco.nett`.

The existing urgent trigger and five-minute sweep dispatch ordinary outbox alerts with the same one-day queue lifetime and first-success settlement. APNs uses immediate delivery. A known retry response cools down that binding for one existing outbox lease. An uncertain result stays recorded for that alert. A current dead-token response retires that exact binding. Sign-out, account deletion and token takeover revoke access to it. iOS controls on-device presentation according to notification permission.

Deploy the additive migration before the web release. Publish and verify with the delivery flag absent, then enable the single approved binding. Remove the setting and promote the unarmed deployment to stop native sending. APNs acceptance and visible delivery are separate observations.

## Sandbox canary

1. Release the session-binding migration and paired App API before the in-place app update. Verify the signed Nett entitlement is `aps-environment=development`, the owner turned on notifications on that phone, and its newly registered row is `development` for the current live sign-in.
2. In Apple Developer, use a Sandbox, Topic Specific APNs key for `com.arnoandco.nett`. Install the key in the Vercel Production settings for the linked Nett project. Supabase stores the registrations. [Apple key setup](https://developer.apple.com/help/account/keys/create-a-private-key/) · [APNs token scopes](https://developer.apple.com/documentation/usernotifications/establishing-a-token-based-connection-to-apns)
3. After the sender's own release checks pass and the owner opts in, set the three identifiers below for that registration and arm the Vercel Production deployment with `NETT_APNS=canary`.
4. Issue one authenticated `POST /api/push/dispatch?apns-canary=1` using the existing dispatch bearer. The response reports Apple acceptance, rejection, or an uncertain result from a transport failure. The audit log shows the consumed attempt and its result. The response says whether the result was recorded. Confirm lock-screen receipt on the opted-in phone and disarm the canary.

A request consumes its attempt before calling Apple. It rechecks the binding and keeps sign-out and takeover serialized during the bounded request. Concurrent requests, sign-out, a stale binding, and a lost provider response cannot trigger a repeat on that binding. The test contains fixed text and expires immediately if it cannot be delivered. A rejection preserves the registration.

| Vercel server variable   | Setting                                                                                   |
| ------------------------ | ----------------------------------------------------------------------------------------- |
| `APNS_TEAM_ID`           | The existing Apple team ID                                                                |
| `APNS_KEY_ID`            | The ID of the Sandbox, Topic Specific key                                                 |
| `APNS_PRIVATE_KEY`       | The key's PKCS#8 PEM                                                                      |
| `APNS_TOPIC`             | `com.arnoandco.nett` (the default)                                                        |
| `APNS_CANARY_OWNER_ID`   | The opted-in owner's ID                                                                   |
| `APNS_CANARY_BINDING_ID` | The exact development registration row ID                                                 |
| `APNS_CANARY_SESSION_ID` | The sign-in session ID on that registration                                               |
| `NETT_APNS`              | Leave unset until the opt-in and release checks. The exact value `canary` arms this path. |

The transport connects to Apple's sandbox over TLS and HTTP/2. The production canary completed once and its binding's attempt is consumed.
