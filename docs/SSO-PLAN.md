# Single sign-on for Trackr: plan

Status: **built: phase 1 (Google and any OpenID Connect provider), phase 3 for Google groups, phase 4 (the apps) and phase 5 (SCIM, sign-in lifetime, password-guessing limits)**: see the README's Single sign-on section and `server/src/sso.js`, `directory.js`, `scim.js`. Still to do: phase 2 (Bitrix24) and Bitrix24's part of phase 3. Goal: people sign in to Trackr (web, iOS, Android, macOS, Windows) with the account they already use, Google or our Bitrix24, instead of a Trackr password. Optionally their Bitrix24 departments or Google groups become Trackr teams, so project access follows the org chart.

## Recommendation

Build one generic sign-in layer with two providers on top of it:

1. **Google** first. It speaks standard OpenID Connect (OIDC), so it's the quickest to get right, and it proves the layer.
2. **Bitrix24** second. It's OAuth 2.0 rather than full OIDC, so it needs a small adapter: who signed in comes from a REST call, not from an ID token.

The same layer later takes Microsoft Entra, Okta or Keycloak through plain OIDC settings, with no new code. SAML is left out unless a customer needs it.

## How sign-in works

```
Login page ──"Continue with Google / Bitrix24"──▶ provider's consent page
     ▲                                                     │
     │        /auth/callback/:provider?code=…&state=…  ◀───┘
     │        Trackr exchanges the code (server side, PKCE + state + nonce),
     │        reads who it is, finds or creates the Trackr user,
     └─────── creates the normal Trackr session (same token the app uses today)
```

Everything after sign-in stays as it is. The Trackr session token already covers Docs, Whiteboards (co-bord), Tests (SparkyTC) and the live co-editing sockets, so SSO needs no changes in those parts.

### Google (OIDC)

- Endpoints come from discovery: `https://accounts.google.com/.well-known/openid-configuration`.
- Scopes: `openid email profile`. Use the ID token's `sub` as the identity, plus `email` with `email_verified`.
- To restrict sign-in to the company, check that the token's `hd` claim equals the Workspace domain, or domains, set by the admin. The `hd` parameter on the request is only a UI hint, so always check the claim on the server.
- Setup for the admin: an OAuth client of type "Web application" in Google Cloud Console, with the redirect URI `https://<trackr>/auth/callback/google`.

### Bitrix24 (OAuth 2.0)

- In Bitrix24, create a **local application** (Developer resources → Other → Local application, server-side, without UI). This gives a `client_id` and `client_secret`. A local app's `client_id` is valid only on that Bitrix24 portal.
- Authorize: `https://<portal>.bitrix24.com/oauth/authorize/?client_id=…&state=…`. For self-hosted Bitrix24, use its own host instead.
- Token: `https://oauth.bitrix.info/oauth/token/?grant_type=authorization_code&client_id=…&client_secret=…&code=…`. The code lives only about 30 seconds, so exchange it at once.
- Identity: call the REST method `user.current` with the access token. Use `ID` as the subject (scoped by portal), plus `EMAIL`, `NAME`, `LAST_NAME` and `PERSONAL_PHOTO`.
- Tokens: Trackr only needs them at sign-in, plus for group sync (below). Don't keep the user's token after sign-in. If sync needs one, keep only the refresh token, encrypted, and replace it on every refresh, since each refresh returns a new pair.
- Third-party guides also show Bitrix24 acting as an OAuth/OpenID provider through a local app. Bitrix24's own OIDC endpoints aren't documented clearly enough to rely on, so plan on the OAuth adapter. If OIDC discovery works on our portal, the generic path can be used instead.
- Bitrix24's own "SSO" feature (Enterprise plan, Azure AD) is for signing *into* Bitrix24. It doesn't help here.

## Accounts

New table `identities (provider, subject, user_id, email, last_login_at)`, unique on `(provider, subject)`.

- **First sign-in:** look up the identity. If there's none, link it to the existing Trackr user with the same *verified* email; this is how current users move over. If there's no such user either, create one when the admin allows it ("just-in-time" accounts). New users get the default user type, or one chosen per provider, e.g. Bitrix24 people get "Full access" and outside Google accounts get "Stakeholder".
- **Allowed domains:** a list per provider. Anyone else is refused with a clear message.
- **Deactivated Trackr users** stay refused, even with a valid Google or Bitrix24 sign-in.
- **People page:** show how each person signs in, and let admins unlink an identity.

## Groups from the directory (phase 3)

Groups (org › team › group) now exist in Trackr, so the directory can fill them:

- **Bitrix24:** `department.get` gives the department tree. `user.get`, filtered on `UF_DEPARTMENT`, gives who is where. Map the top department to a Trackr **org** and the departments below it to **teams**. Run it nightly and on demand from System settings. This needs a token that can read the whole directory, from an admin-installed app with the `department` and `user` scopes.
- **Google Workspace:** groups come from the Admin SDK Directory API. That needs a service account with domain-wide delegation, which a Workspace super-admin must approve. Map chosen Google groups to Trackr groups.
- **Rules:** synced groups are marked "from Bitrix24" or "from Google" and are read-only in Trackr. Hand-made groups stay editable. A person who leaves a department leaves the team at the next sync, which updates project access automatically.

## Admin settings (System settings → Sign-in)

- Per provider: on/off, client ID and secret (stored encrypted at rest, never sent back to the browser), allowed domains, whether to create accounts automatically, and the user type for new people.
- **Password sign-in:** on, off, or "admins only". Off means SSO only. API tokens keep working for scripts and integrations either way. Basic auth with a password stops when passwords are off.
- **Break-glass:** at least one admin always keeps password sign-in, so a misconfigured provider can't lock everyone out. The server refuses to save settings that would.
- A **Test sign-in** button that runs the flow in a popup and shows what came back (email, name, domain) before turning it on.

## Apps (iOS, Android, macOS, Windows)

Google refuses sign-in inside embedded web views, so the apps must open the provider page in the **system browser** (or an in-app browser tab), then return to the app:

- Redirect to `https://<trackr>/auth/callback/<provider>`. That page passes a short-lived, one-time code back to the app through a deep link (`trackr://signed-in?code=…`, or universal/app links). The app swaps the code for a session.
- The desktop apps on macOS and Windows already load Trackr's page; they need the same deep-link handling.

## Security checklist

- `state`, PKCE and (for OIDC) `nonce` on every flow. Validate ID tokens: signature from JWKS, issuer, audience, expiry.
- Callback URLs are built from the configured **appUrl**, which must be HTTPS. Never build them from the request's Host header.
- Client secrets are encrypted with a server key, and redacted in logs and exports.
- Session creation is the same as today, plus a configurable maximum session age for SSO users. Signing out of Trackr doesn't sign out of Google or Bitrix24.
- Rate-limit the callback, and audit-log every sign-in, link and refusal.
- Network: a self-hosted Trackr needs outbound HTTPS to `accounts.google.com`, `oauth2.googleapis.com`, `www.googleapis.com`, `oauth.bitrix.info` and our Bitrix24 portal.

## Phases and rough effort

| Phase | What | Effort |
|---|---|---|
| 1 ✓ | Sign-in layer (OIDC client, identities table, account linking, login buttons, Sign-in settings, break-glass), Google provider, tests | done |
| 2 | Bitrix24 adapter (OAuth + `user.current`), cloud and self-hosted portals | 2–3 days |
| 3 | Directory sync: Google groups ✓ (done); Bitrix24 departments → org/teams (to do, with phase 2) | Bitrix24 part: 1–2 days |
| 4 ✓ | Apps: system-browser sign-in with deep link back (iOS, Android, macOS, Windows) | done |
| 5 ✓ | "SSO only" switch (passwords for admins only), SCIM provisioning, sign-in lifetime, limits on password guessing | done |

Each phase ships on its own. Phase 1 alone already lets people sign in with Google on the web.

## Decisions needed

1. **Bitrix24:** cloud (`*.bitrix24.com`) or self-hosted, and which portal? Who can create the local application there?
2. **Google:** which Workspace domain(s)? Should accounts outside them (for example, contractors' Gmail) be allowed?
3. **Accounts:** should signing in create a Trackr account automatically, or must an admin add people first?
4. **Passwords:** keep them alongside SSO, or switch to SSO only once everyone has moved?
5. **Groups:** should project access follow Bitrix24 departments automatically (phase 3), or stay hand-made in Trackr?
