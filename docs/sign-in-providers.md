# Sign in with Apple and Google

How Apple and Google sign-in work in the iPhone app and on the web, through Supabase Auth's providers (owner decision, 10 Dec 2026). The email code and passkeys stay as they are (ARCHITECTURE §8.1). Decisions: D-184..D-187.

## 1. One account per person

- Supabase links identities automatically only on a verified email. Apple's email is always verified, Google's is when Google says so, and the email code proves its own. So the same real address through Apple, Google or a code is one account.
- **"Hide my email"** gives an Apple relay address (`privaterelay.appleid.com`, newer ones `private.icloud.com`). That is a different address, so it is a different account. Nett accepts it as it is and shows the address the account uses in Settings. Manual linking is not offered at launch.
- An Apple or Google sign-in for an address with no account creates one, the same way the email code does today.

## 2. On the iPhone (native, no browser sheet)

| Step           | Apple                                                                                            | Google                                                                                                                |
| -------------- | ------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| Nonce          | 32 random bytes; the SHA-256 hex goes to Apple, the raw value to Supabase                        | the same: the hash to Google's SDK (`signIn(withPresenting:hint:additionalScopes:nonce:)`), the raw value to Supabase |
| Native UI      | `ASAuthorizationAppleIDProvider`, scopes email and full name, the system button                  | GoogleSignIn-iOS (SPM, 10.x), Google's own button and colours                                                         |
| Token exchange | `POST /auth/v1/token?grant_type=id_token` with `provider: apple`, the ID token and the raw nonce | the same with `provider: google`, the ID token, the access token and the raw nonce                                    |
| Name           | Apple sends it only on the first authorization: saved at once to the user's metadata             | from the ID token                                                                                                     |
| Config         | `com.apple.developer.applesignin` entitlement                                                    | `GIDClientID` and the reversed client id as a URL scheme in Info.plist                                                |

- NettKit's `GoTrueClient` makes the exchange, as it does for the email code; the session is stored exactly as today.
- Supabase's "skip nonce check" stays off for Google: every exchange carries a nonce.
- After an Apple sign-in, the app sends Apple's one-time `authorizationCode` to the app API (`POST /v1/auth/apple/code`) within its five minutes, so the server can keep the refresh token Apple's revocation needs (§4).

## 3. On the web

- Both through Supabase's OAuth redirect with PKCE: `signInWithOAuth({ provider, options: { redirectTo: 'https://app.nettsavings.com/auth/callback' } })`, the code exchanged in the existing callback route with the `@supabase/ssr` server client.
- Apple on the web needs the Services ID `com.nettsavings.app.web` and a client secret: a JWT signed with the Sign in with Apple key, at most six months long, pasted into Supabase's Apple provider.
- **Renewing it is a script, not a stored admin token:** `scripts/auth/apple-client-secret.ts` mints a JWT valid for five months from the key file and sets it through the Management API, run by the owner with his own access token. The admin panel's Keys page shows the expiry and alerts at 30 and 7 days. No Supabase management token is ever stored in a function.
- When the callback's session carries Apple's refresh token, the server keeps it (§4).

## 4. Deleting an account revokes Apple (App Store 5.1.1(v))

1. **Keep a refresh token.** Native: the app API exchanges the `authorizationCode` at Apple's `/auth/token` (client secret minted per request with `sub = com.nettsavings.app`) and keeps the refresh token. Web: the callback keeps the provider refresh token Supabase hands back, if there is one.
2. **Sealed, not just stored.** The token is sealed with the functions' public key (ECDH P-256 and AES-GCM, Web Crypto) before it is written to `nett.apple_sign_in_tokens`, on the system path only (the app role can neither read nor write it). Whoever writes it, web or function, needs only the public key; only the Supabase functions hold the private key.
3. **On deletion** the sealed token moves into `nett.deletion_followups` as `apple_token` before the auth user goes (D-180); the hourly jobs open it and call Apple's `/auth/revoke`, retrying until Apple answers.
4. **No token kept** (an old session, or an exchange that failed): the deletion still goes ahead; the admin panel counts it. The app's deletion sheet asks Apple users to confirm with Apple again first, which gives a fresh code to exchange and revoke at once.

## 5. Secrets

| Name                       | Where                           | What                                                             |
| -------------------------- | ------------------------------- | ---------------------------------------------------------------- |
| `APPLE_SIGN_IN_KEY`        | functions                       | The Sign in with Apple `.p8`, its key id and the team id         |
| `APPLE_TOKEN_SEAL_PRIVATE` | functions                       | Opens sealed Apple refresh tokens                                |
| `APPLE_TOKEN_SEAL_PUBLIC`  | web, functions                  | Seals them (public by nature)                                    |
| Google client ids          | Supabase's Google provider only | The web client first, then the iOS client; the web client secret |

## 6. What the screens show

The save step (onboarding step 6) and the sign-in screen show the set the design system specifies: Apple's system button, Google's own button, then "Continue with email". Never recoloured. The paywall and Settings are unchanged by sign-in method.
