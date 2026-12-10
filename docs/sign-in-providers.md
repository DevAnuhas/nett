# Sign in with Apple and Google

How Apple and Google sign-in work in the iPhone app and on the web, through Supabase Auth's providers (owner decision, 10 Dec 2026). The email code and passkeys stay as they are (ARCHITECTURE §8.1, which this extends). Decisions: D-184..D-187.

## 1. One account per person

- Supabase links identities automatically only on a verified email. Apple's email is always verified, Google's is when Google says so, and the email code proves its own. So the same real address through Apple, Google or a code is one account.
- **"Hide my email"** gives an Apple relay address (`privaterelay.appleid.com`, newer ones `private.icloud.com`). It is a different address, so it is a different account (proposed, owner to confirm: D-187). Settings shows the address an account uses. Mail to relay addresses reaches people because both senders are registered with Apple ([email.md](email.md)).
- An Apple or Google sign-in for an address with no account creates one, as the email code does today.

## 2. On the iPhone (native, no browser sheet)

| Step           | Apple                                                                                            | Google                                                                                                                |
| -------------- | ------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| Nonce          | 32 random bytes as lowercase hex (the raw nonce); its SHA-256, lowercase hex, goes to Apple      | the same: the hash to Google's SDK (`signIn(withPresenting:hint:additionalScopes:nonce:)`), the raw value to Supabase |
| Native UI      | `ASAuthorizationAppleIDProvider`, scopes email and full name, the system button                  | GoogleSignIn-iOS 10.1.0 (SPM, checked 10 Dec 2026), Google's own button and colours                                   |
| Token exchange | `POST /auth/v1/token?grant_type=id_token` with `provider: apple`, the ID token and the raw nonce | the same with `provider: google`, the ID token, the access token and the raw nonce                                    |
| Name           | Apple sends it only on the first authorization: saved at once to the user's metadata             | from the ID token                                                                                                     |
| Config         | `com.apple.developer.applesignin` entitlement                                                    | `GIDClientID` and the reversed client id as a URL scheme in Info.plist                                                |

- NettKit's `GoTrueClient` makes the exchange, as it does for the email code; the session is stored exactly as today, and every session rule that already holds (D-090, D-111, D-118) holds for it.
- Supabase's "skip nonce check" stays off for Google: every exchange carries a nonce.
- After an Apple sign-in, the app sends Apple's one-time `authorizationCode` to the app API (`POST /v1/auth/apple/code`) within its five minutes (§4). The endpoint is open without a subscription (billing.md §4) and allows 10 calls an hour per person.

## 3. On the web

- Both through Supabase's OAuth redirect with PKCE: `signInWithOAuth({ provider, options: { redirectTo: 'https://app.nettsavings.com/auth/callback?via=oauth' } })`, the code exchanged in the existing callback route with the `@supabase/ssr` server client. `via=oauth` is how the callback tells a provider's return from an email link's.
- **The callback gets its own outcomes for these providers.** Today every failure there maps to the email-link messages (`link-spent`, `link-here`). An OAuth return says what happened instead: cancelled by the person (`oauth-cancelled`, no error tone), refused by the provider (`oauth-refused`), or sign-in unreachable (`link-unavailable`, as today).
- **The installed web app shows email only** (onboarding.md §1): a redirect leaves a Home Screen web app and strands the session in Safari, the problem the email code solves (D-046).
- Apple on the web uses the Services ID `com.nettsavings.app.web` and a client secret: a JWT signed with the Sign in with Apple key, at most six months long. Supabase's Apple provider lists both client ids, the Services ID first, then `com.nettsavings.app`.
- **Renewing the secret is a script, not a stored admin token** (D-185): `scripts/auth/apple-client-secret.ts` mints a JWT valid for five months from the key file, sets it through the Management API with the owner's own access token, and records its expiry on the system path (`nett.key_expiries`), where the admin panel's Keys page reads it and warns 30 and 7 days ahead. An expired secret breaks only Apple sign-in on the web; the iPhone app and revocation keep working.

## 4. Deleting an account revokes Apple (App Store 5.1.1(v))

1. **Keep a refresh token, with its client id.**
   - iPhone: the app API exchanges the `authorizationCode` at Apple's `/auth/token` with a client secret minted per request (`sub = com.nettsavings.app`), checks that the token's `sub` is the caller's own Apple identity, and keeps the refresh token with client id `com.nettsavings.app`.
   - Web: when the callback's session carries Apple's provider refresh token, the server keeps it with client id `com.nettsavings.app.web` (issued to the Services ID). Supabase may not hand one back; then nothing is kept.
2. **Sealed before it is stored** (D-186), in `nett.apple_sign_in_tokens` (owner id, client id, envelope, created at), written and read on the system path only; the app role can do neither.
   - The seal is ECIES on Web Crypto: an ephemeral P-256 key per token, ECDH with the functions' public key, HKDF-SHA256 (salt: the ephemeral public key as an uncompressed point; info: `nett-apple-token-v1`) to an AES-256-GCM key, a random 96-bit IV, and the owner id and client id as associated data.
   - The envelope is versioned and names its key id: `v1.<kid>.<ephemeral public key>.<iv>.<ciphertext>`, each part base64url, the public key as an uncompressed point. Rotation adds a key pair; old private keys stay in the functions until every row sealed with them is gone or resealed.
   - The public key is committed to the repository; only the Supabase functions hold the private keys.
3. **On deletion** every kept token for the account moves into `nett.deletion_followups` as `apple_token` (with its client id) before the auth user goes (D-180).
4. **The hourly jobs act only on deletions that finished:** a follow-up waits until `authUserExists` says the account is gone, so a deletion that stopped half way (D-107) never revokes a live account. The same holds for RevenueCat (D-155) and Resend.
5. Each token is revoked at Apple's `/auth/revoke` with a client secret whose `sub` is that token's client id. `200`, or `invalid_grant` (already revoked or expired), ends it; any other answer retries with backoff, and after 7 days the follow-up stops and the admin panel shows it.
6. **No token kept** (an old session, or an exchange that failed): the deletion still goes ahead and the admin panel counts it. The iPhone app's deletion sheet asks an Apple user to confirm with Apple first, which yields a fresh code; the app API exchanges it and the token joins the follow-ups, revoked once the deletion has finished like any other.

## 5. Secrets and keys

| Name                        | Where                      | What                                                              |
| --------------------------- | -------------------------- | ----------------------------------------------------------------- |
| `APPLE_SIGN_IN_KEY`         | functions                  | The Sign in with Apple `.p8`, its key id and the team id          |
| `APPLE_TOKEN_SEAL_PRIVATE`  | functions                  | The private keys that open sealed Apple tokens, by key id         |
| Apple token seal public key | the repository             | `packages/server/src/auth/apple-seal-public.ts`; public by nature |
| Google client ids           | Supabase's Google provider | The web client first, then the iOS client; the web client secret  |

The Services ID's website domain and return URL (`qvyiwmqswyertmqhqugc.supabase.co`, its `/auth/v1/callback`) are listed in [domains.md](domains.md) §3 with the other sign-in settings.

## 6. What the screens show

The save step (onboarding step 6) and the sign-in screen show the set the design system specifies: Apple's system button, Google's own button, then "Continue with email". Never recoloured. The paywall and Settings are unchanged by sign-in method.

## 7. Contract additions

`POST /v1/auth/apple/code` (fixture and NettKit contract case in the same pull request); the callback's `oauth-cancelled` and `oauth-refused` outcomes; `nett.apple_sign_in_tokens`; `nett.key_expiries`; the `apple_token` follow-up; ARCHITECTURE §8.1 gains Apple and Google with the implementing pull request.
