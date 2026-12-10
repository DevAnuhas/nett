# Sign in with Apple and Google

How Apple and Google sign-in work in the iPhone app and on the web, through Supabase Auth's providers (owner decision, 10 Dec 2026). The email code and passkeys stay as they are (ARCHITECTURE §8.1, which this extends). Decisions: D-184..D-187; the server side: D-197..D-200.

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
- **Renewing the secret is a script, not a stored admin token** (D-185, D-199): `scripts/auth/apple-client-secret.ts` mints a JWT valid for 150 days (five months; Apple allows six) from the key file, sets it through the Management API with the owner's own access token, and records its expiry on the system path (`nett.key_expiries`, name `apple.web_client_secret`), where the admin panel's Keys page reads it and warns 30 and 7 days ahead. An expired secret breaks only Apple sign-in on the web; the iPhone app and revocation keep working.

  ```sh
  # SUPABASE_ACCESS_TOKEN by private prompt first (email.md "Secrets"), never on the command line
  SUPABASE_PROJECT_REF=… bun scripts/auth/apple-client-secret.ts --key <path>/AuthKey_<KEYID>.p8          # dry run: the plan
  SUPABASE_PROJECT_REF=… bun scripts/auth/apple-client-secret.ts --key <path>/AuthKey_<KEYID>.p8 --apply  # sets and records
  ```

  The key file stays outside every repository (the script refuses one inside). A dry run reads only whether the Apple provider is on and its client ids. `--apply` refuses when the provider's first client id is not the Services ID (Supabase uses the first one for the web flow, so the secret would not match), sets only `external_apple_secret`, then records the expiry through the Management API's SQL endpoint with bound values; if that fails it prints the one SQL line to run in the SQL editor. It never prints the secret, the token or what Supabase answers.

## 4. Deleting an account revokes Apple (App Store 5.1.1(v))

The server side is built (D-197..D-200); the iPhone app's code exchange (`POST /v1/auth/apple/code`) and the web callback's keeping of a token come with those slices and call `keepAppleRefreshToken`.

1. **Keep a refresh token, with its client id.**
   - iPhone: the app API exchanges the `authorizationCode` at Apple's `/auth/token` (`appleSignInPort().exchangeCode`, `packages/server/src/auth/apple.ts`) with a client secret minted per request (`sub = com.nettsavings.app`, five minutes), checks that the answer's ID token names Apple as issuer and the client id as audience, compares its `sub` with the caller's own Apple identity, and keeps the refresh token with client id `com.nettsavings.app`. Apple's `invalid_grant` there means the code expired or was used: the app asks again.
   - Web: when the callback's session carries Apple's provider refresh token, the server keeps it with client id `com.nettsavings.app.web` (issued to the Services ID). Supabase may not hand one back; then nothing is kept.
   - Both call `keepAppleRefreshToken(sql, { ownerId, clientId, refreshToken })` (`packages/server/src/auth/apple-tokens.ts`) on the system path. Only those two client ids are accepted, and a token is 1 to 1024 printable ASCII characters (an envelope at most 2000), so its deletion follow-up always fits the queue's key. One row per owner and client id; a new sign-in replaces it (revoking any one of a person's tokens ends their authorization, "the tokens and associated user authorizations" in Apple's words).
2. **Sealed before it is stored** (D-186, D-197), in `nett.apple_sign_in_tokens` (owner id, client id, envelope, created at), written and read on the system path only: RLS forced, no policies, and no privilege for the app role, so a person can neither read nor write their own row. Start over keeps it (it is part of the sign-in); deleting the account cascades it.
   - The seal (`packages/server/src/auth/apple-seal.ts`) is ECIES on Web Crypto: an ephemeral P-256 key per token, ECDH with the functions' public key, HKDF-SHA256 (salt: the ephemeral public key as an uncompressed point; info: `nett-apple-token-v1`) to an AES-256-GCM key, a random 96-bit IV, and as associated data the UTF-8 bytes of `<owner id, lowercase>\n<client id>`.
   - The envelope is versioned and names its key id: `v1.<kid>.<ephemeral public key>.<iv>.<ciphertext>`, each part base64url without padding, decoded strictly (only the canonical encoding of some bytes). Rotation adds a key pair; old private keys stay in the functions until every row sealed with them is gone or resealed.
   - The public key is committed (`packages/server/src/auth/apple-seal-public.ts`); only the Supabase functions hold the private keys. `scripts/auth/apple-seal-keygen.ts <file outside the repository>` makes a pair: it rewrites the public module and adds the private half to the kid → JWK map at that path (mode 600; it refuses a path inside any repository and an existing file others can read), keeping earlier keys.
3. **On deletion** every kept token moves into `nett.deletion_followups` as `apple_token`, subject `<owner id> <client id> <envelope>` (D-200), beside the RevenueCat customer, after the files are gone and before the auth user goes (D-180). The tokens stay in their table until the auth user's cascade removes them, so a deletion that stops half way keeps them for the next try. If they cannot be queued, the deletion stops there (step `followups`), with the account still there.
4. **The hourly jobs act only on deletions that finished:** `sign_in.apple_revocations` (`packages/server/src/auth/jobs.ts`, registered in the `jobs` function) skips a follow-up while `authUserExists` says the account is still there, so a deletion that stopped half way (D-107) never revokes a live account. The same holds for RevenueCat (D-155) and Resend.
5. Each token is opened with the functions' private keys for its owner and client id, and revoked at Apple's `/auth/revoke` with a client secret whose `sub` is that client id (`token_type_hint=refresh_token`). `200` (Apple answers it also for a token already invalid) ends it and removes the row. `invalid_grant` means a mismatched client id or an invalid token, which no retry fixes: the follow-up is given up at once, kept with the code `apple_invalid_grant`, and the admin panel shows it ([revoke-tokens](https://developer.apple.com/documentation/signinwithapplerestapi/revoke-tokens), [errorresponse](https://developer.apple.com/documentation/signinwithapplerestapi/errorresponse), read 10 Dec 2026). Any other answer, and an envelope the functions cannot open yet (a missing key can be added), retries after 1, 2, 4, 8 and 16 hours, then daily (`packages/server/src/jobs/followups.ts`, the RevenueCat rules); after 7 days the follow-up stops, kept with its last error, and the admin panel shows it (`nett.admin_sign_in_snapshot`: waiting, retrying, given up). A subject nothing could revoke (not the queue's shape, a client id that is not one of Nett's, an envelope out of shape or of an unknown version) is given up at once as `unreadable_subject`. Apple's `429` and `invalid_client`, and a Sign in with Apple key that cannot sign (`bad_key`), stop the run at the first row until the next hour (D-198).
6. **No token kept** (an old session, or an exchange that failed): the deletion still goes ahead. The iPhone app's deletion sheet asks an Apple user to confirm with Apple first, which yields a fresh code; the app API exchanges it and keeps the token before calling the deletion, which then queues it like any other. Counting deletions of Apple accounts with no kept token, for the admin panel, is not built yet: it has to be recorded when the account is deleted, since nothing is left afterwards.

## 5. Secrets and keys

| Name                        | Where                      | What                                                                                                                                     |
| --------------------------- | -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `APPLE_SIGN_IN_KEY`         | functions (`jobs`)         | The Sign in with Apple key as JSON: `{"keyId": "<10 characters>", "teamId": "<10 characters>", "privateKey": "<the .p8 as downloaded>"}` |
| `APPLE_TOKEN_SEAL_PRIVATE`  | functions (`jobs`)         | The private keys that open sealed Apple tokens: JSON `{"<kid>": <P-256 private JWK>}`, as `apple-seal-keygen.ts` writes it               |
| Apple token seal public key | the repository             | `packages/server/src/auth/apple-seal-public.ts`, kid `20261210-1ed0222b`; public by nature                                               |
| Google client ids           | Supabase's Google provider | The web client first, then the iOS client; the web client secret                                                                         |

- Both function secrets are optional: without either, `sign_in.apple_revocations` records itself as skipped (`not_configured`) and the follow-ups wait. An invalid value reads as unset, with one log line naming the variable, never its value (`supabase/functions/_shared/env-parse.ts`).
- **Deploy order: set both function secrets before any slice calls `keepAppleRefreshToken`** (the iPhone app's code exchange, the web callback). Until both are set the job skips, and every queued follow-up keeps aging; once they are set, a follow-up already older than 7 days gets one try and is given up if it fails, instead of the usual week of retries.
- Set them from their files, so no value reaches the shell history: `supabase secrets set "APPLE_TOKEN_SEAL_PRIVATE=$(cat <private key file>)"`, and likewise `APPLE_SIGN_IN_KEY` from a JSON file holding the three fields.

The Services ID's website domain and return URL (`qvyiwmqswyertmqhqugc.supabase.co`, its `/auth/v1/callback`) are listed in [domains.md](domains.md) §3 with the other sign-in settings.

## 6. What the screens show

The save step (onboarding step 6) and the sign-in screen show the set the design system specifies: Apple's system button, Google's own button, then "Continue with email". Never recoloured. The paywall and Settings are unchanged by sign-in method.

## 7. Contract additions

`POST /v1/auth/apple/code` (fixture and NettKit contract case in the same pull request); the callback's `oauth-cancelled` and `oauth-refused` outcomes; `nett.apple_sign_in_tokens`, `nett.key_expiries`, the `apple_token` follow-up and `nett.admin_sign_in_snapshot()` (built, migration `20261210150000`); ARCHITECTURE §8.1 gains Apple and Google with the implementing pull request.
