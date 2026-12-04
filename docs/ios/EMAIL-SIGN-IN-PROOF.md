# Email sign-in: the GoTrue proof (4 Dec 2026)

Before building "one send, both links" (`docs/ios/ARCHITECTURE.md` §3.2, I-012), the iOS builder
checked on the shared local Supabase stack that GoTrue verifies an OTP the app asks for **with a
PKCE challenge and `redirect_to=nett://auth/callback`** in both ways the branded email offers: the
6-digit code and the link's token hash. Both work. Nothing was configured, restarted or reset.

## Setup

- Stack: `supabase_*_nett` containers, GoTrue **v2.199.0**, API through Kong on `127.0.0.1:54321`,
  Mailpit on `127.0.0.1:54324`. The publishable key from Kong's config; the secret key only to delete
  the synthetic users afterwards (Admin API, local stack only).
- Addresses: synthetic `ios-proof-<8 hex>@example.test`, one new and reused for (a) and (b1), one new
  for (b2). Both users were deleted afterwards (`DELETE /auth/v1/admin/users/<id>` → 200, none left).
- The running stack's email is **link-only** (subject "Your sign-in link"), like production's
  default template today. The code is not in it, so the proof recovered it from the link's token by
  trying all 10⁶ codes against GoTrue's hash; that also proves the derivation below.
- The running stack's allow-list does not include `nett://auth/callback`, so the email's
  `redirect_to` fell back to the Site URL (`http://localhost:3000`). That changes where the link
  sends the browser, not what `/verify` accepts. **Production must keep `nett://auth/callback` in
  its Redirect URLs** (SETUP Part 4 step 1), or the branded template will never see it as
  `{{ .RedirectTo }}` and will not add `via=app`.

## Requests and responses

Secrets redacted: the code, the token hash, tokens and ids. Headers on every call: `apikey`,
`Content-Type: application/json;charset=UTF-8`, `X-Supabase-Api-Version: 2024-01-01`.

**The send** (the same for every case below):

```
POST /auth/v1/otp?redirect_to=nett%3A%2F%2Fauth%2Fcallback
{"email":"ios-proof-…@example.test","create_user":true,
 "code_challenge":"<S256 of a fresh 43-char verifier>","code_challenge_method":"s256"}
-> 200 {}
```

The email's link: `http://127.0.0.1:54321/auth/v1/verify?token=pkce_<56 hex>&type=magiclink&redirect_to=http://localhost:3000`
(the same `type=magiclink` for a new and an existing address: signups are auto-confirmed locally).

**(a) The 6-digit code** (new address):

```
POST /auth/v1/verify {"type":"email","email":"ios-proof-…@example.test","token":"000000"}   (wrong)
-> 403 {"code":"otp_expired","message":"Token has expired or is invalid"}

POST /auth/v1/verify {"type":"email","email":"ios-proof-…@example.test","token":"<6-digit code>"}
-> 200 {"access_token":"…","token_type":"bearer","expires_in":…,"expires_at":…,"refresh_token":"…",
        "user":{"id":"…","aud":"authenticated","role":"authenticated","email":"ios-proof-…@example.test",
        "email_confirmed_at":"…","app_metadata":{"provider":"email","providers":["email"]},…}}

POST /auth/v1/verify (the same code again)
-> 403 {"code":"otp_expired","message":"Token has expired or is invalid"}
```

**(b1) The token hash, fresh OTP, existing address:**

```
POST /auth/v1/verify {"type":"email","token_hash":"pkce_<56 hex>"}
-> 200 {"access_token":"…", …, "user":{"email":"ios-proof-…@example.test", …}}

POST /auth/v1/verify (the same hash again)
-> 403 {"code":"otp_expired","message":"Email link is invalid or has expired"}
```

**(b2) The token hash, fresh OTP, new address**, with a control first:

```
POST /auth/v1/verify {"type":"email","token_hash":"<56 hex, without pkce_>"}
-> 403 {"code":"otp_expired","message":"Email link is invalid or has expired"}

POST /auth/v1/verify {"type":"email","token_hash":"pkce_<56 hex>"}
-> 200 {"access_token":"…", …, "user":{"email":"ios-proof-…@example.test", …}}

POST /auth/v1/verify {"type":"recovery","token_hash":"pkce_<56 hex>"}   (the used hash, another type)
-> 403 {"code":"otp_expired","message":"Email link is invalid or has expired"}
```

## Results

| Case                                                   | Result                  |
| ------------------------------------------------------ | ----------------------- |
| (a) `verify { type: email, email, token }` after PKCE  | **200, a session**      |
| (b1) `verify { type: email, token_hash }`, existing    | **200, a session**      |
| (b2) `verify { type: email, token_hash }`, new address | **200, a session**      |
| The same code or hash a second time                    | 403 `otp_expired`       |
| The hash without its `pkce_` prefix                    | 403 `otp_expired`       |

## What it means

- **GoTrue's token hash for a PKCE request is `pkce_` + hex(SHA-224(email + code))** (the address
  as GoTrue holds it, then the 6 digits; only lower-case addresses were tried). The link's `token=` and the template's `{{ .TokenHash }}`
  are that value. The app takes `token_hash` from the link and sends it **unchanged**; it never
  builds or strips it (the unprefixed hash is refused). The template must put `{{ .TokenHash }}`
  in the link as it is.
- `POST /verify` answers with a session whether or not the request carried a PKCE challenge; the
  flow state the challenge made is simply never exchanged when the code or the hash signs in.
- A first sign-in here got the magic-link email because signups are auto-confirmed locally. If the
  hosted project confirms sign-ups, a first sign-in gets the "Confirm signup" template instead:
  that template needs the same code and `/auth/confirm?…&type=email[&via=app]` link, and
  `type: "email"` verifies both (GoTrue checks the confirmation and the recovery token for it).
- Error shapes recorded here are the ones the NettKit tests replay (`SignInServiceTests`,
  `SignInModelTests`, `GoTrueClientTests`): a refused code is `403 otp_expired` "Token has expired
  or is invalid", a refused hash `403 otp_expired` "Email link is invalid or has expired", the send
  `200 {}`.

The throwaway Bun script that ran this stayed outside the repo.
