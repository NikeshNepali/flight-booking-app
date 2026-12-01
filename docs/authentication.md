# Authentication: OAuth sign-in and sessions

Booking a flight and finding a booking require signing in with **GitHub** or **Google**. Search and flight details stay
public. Signed-in users can also see all their bookings under **My bookings**.

## How it works

```mermaid
sequenceDiagram
  actor U as Traveller
  participant W as Web app
  participant A as API
  participant P as GitHub / Google
  participant DB as PostgreSQL

  U->>W: Continue to booking
  W->>W: route needs sign-in → /login?returnTo=/book/…/passengers
  U->>A: GET /api/auth/login/github?returnTo=…
  A->>A: state + PKCE verifier → encrypted cookie (10 min)
  A-->>U: 302 to provider (code_challenge S256, state)
  U->>P: sign in and approve
  P-->>U: 302 /api/auth/callback/github?code&state
  U->>A: callback (+ encrypted cookie)
  A->>A: decrypt cookie, check state (constant time), expiry, provider
  A->>P: exchange code + code_verifier for access token
  A->>P: fetch profile (id, name, email, avatar)
  A->>DB: upsert user + identity; insert session (hash of id, encrypted context)
  A-->>U: Set-Cookie session (HttpOnly, SameSite=Lax); 302 back to returnTo
  W->>A: POST /api/bookings (cookie sent automatically)
  A->>DB: verify session → book for this user
```

### OAuth 2.0 authorization code flow with PKCE

- **PKCE (RFC 7636, S256):** a random 256-bit `code_verifier` stays on the server. Only its SHA-256 `code_challenge`
  goes to the provider. The code exchange must present the verifier, so a stolen authorization code is useless.
- **State:** a random 256-bit value, compared in constant time on the callback. This blocks login CSRF.
- **Transaction cookie:** the state, verifier, provider and return path are stored in a short-lived (10 minutes),
  **AES-256-GCM-encrypted**, HttpOnly cookie scoped to `/api/auth/callback`. It is deleted after one use.
- **Return path:** only same-site paths (`/…`) are accepted, so the login can't be abused as an open redirect.
- **Identity matching:** users are matched by the provider's stable account id, **never by email**, so registering the
  same email at another provider can't take over an account.
- **Scopes:** GitHub `read:user user:email`, Google `openid email profile`. Provider access tokens are used once to
  read the profile and are **not stored**.

### Sessions protected with cryptography

| Piece | Protection |
|---|---|
| Session id | 256 bits from `crypto.randomBytes` |
| Cookie value | `<id>.<HMAC-SHA256 signature>`. Forged or modified cookies are rejected before any database lookup |
| Stored session | Only **SHA-256(id)** is stored. A database leak doesn't reveal usable session ids |
| Session context (provider, browser, IP) | **AES-256-GCM-encrypted**, bound to the session hash (associated data), so it can't be copied to another row |
| Keys | Derived per purpose (signing, session encryption, OAuth transaction) from `SESSION_SECRET` with **HKDF-SHA256** |
| Cookie flags | `HttpOnly`, `SameSite=Lax`, `Path=/`. Over HTTPS also `Secure` and the `__Host-` name prefix |
| Lifetime | Absolute expiry (`SESSION_TTL_HOURS`, default 7 days) and inactivity timeout (`SESSION_IDLE_HOURS`, default 3 days) |
| Sign-in | Always issues a **new** session and deletes any previous one (no session fixation) |
| Sign-out | Deletes the session on the server and clears the cookie |
| Clean-up | Expired and idle sessions are deleted when new ones are created |

### Protected endpoints and CSRF

Finding a booking needs **both** a session and the booking's private code. A booking that belongs to another account
answers exactly like an unknown code (`404`), so a leaked code alone doesn't expose a booking.

| Endpoint | Access |
|---|---|
| `POST /api/bookings` | Signed in, and same-origin |
| `GET /api/bookings/mine` | Signed in (returns only your bookings) |
| `GET /api/auth/me` | Signed in |
| `POST /api/auth/logout` | Same-origin |
| `POST /api/bookings/lookup` | Signed in, and same-origin; finds only the user's own bookings (plus legacy bookings without an owner) |
| Search, airports, offers | Public |

Cookie-authenticated `POST` requests must come from the app itself: the `Origin` (or `Referer`) header has to match the
app or an allowed frontend origin, otherwise `403 CSRF_REJECTED`. Together with `SameSite=Lax` this blocks cross-site
request forgery.

## Setup

### 1. Session secret

Generate a random secret (at least 32 characters) and put it in `backend/.env`:

```bash
openssl rand -base64 48
```

```
SESSION_SECRET=<paste the output>
```

Without `SESSION_SECRET`, sign-in is disabled: the login page explains this, and booking returns
`503 CONFIG_ERROR`. On Render, `render.yaml` generates the secret automatically (`generateValue: true`).

Changing the secret signs everyone out, because existing session cookies no longer verify.

### 2. App URL

`APP_URL` is where browsers open the app. OAuth callbacks go to `APP_URL/api/auth/callback/<provider>`:

| Setup | `APP_URL` |
|---|---|
| Local development (`npm run dev:*`) | `http://localhost:5173` (Vite forwards `/api` to the backend) |
| Local Docker (`docker compose up`) | `http://localhost:8080` (set by `docker-compose.yml`) |
| Render | leave empty: the Render URL (`RENDER_EXTERNAL_URL`) is used |
| Custom domain | `https://your-domain.example` |

For local development keep `VITE_API_BASE_URL=/api` in `frontend/.env`, so the API and its cookie are on the same
origin as the app.

### 3. OAuth apps (at least one)

**GitHub** — <https://github.com/settings/developers> → **OAuth Apps → New OAuth App**

| Field | Value |
|---|---|
| Homepage URL | your `APP_URL` |
| Authorization callback URL | `APP_URL/api/auth/callback/github`, e.g. `http://localhost:5173/api/auth/callback/github` |

Copy the **Client ID**, generate a **client secret**, and set `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET`. A GitHub
OAuth app allows one callback URL, so create one app per environment (local, Docker, Render).

**Google** — <https://console.cloud.google.com/apis/credentials>

1. Configure the **OAuth consent screen** (External, app name, support email; scopes `openid`, `email`, `profile`).
2. **Create credentials → OAuth client ID → Web application**.
3. **Authorized redirect URIs:** add each `APP_URL/api/auth/callback/google` (local, Docker and Render can share one client).
4. Set `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`.

While the consent screen is in "Testing" mode, only the test users you add can sign in.

Restart the backend after changing these values. `/api/health` shows `auth.enabled` and the configured providers.

## API

| Method | Path | Result |
|---|---|---|
| GET | `/api/auth/providers` | `{ enabled, providers: [{ id, name }] }` |
| GET | `/api/auth/login/:provider?returnTo=/path` | `302` to the provider (sets the encrypted transaction cookie) |
| GET | `/api/auth/callback/:provider` | `302` to `APP_URL + returnTo` with a session cookie, or to `/login?error=…` |
| GET | `/api/auth/me` | `{ user, session: { provider, createdAt, expiresAt } }` or `401 AUTH_REQUIRED` |
| POST | `/api/auth/logout` | `{ signedOut: true }` |

Login page error codes: `denied` (cancelled at the provider), `expired` (state or transaction invalid or expired),
`failed` (token or profile request failed), `unknown_provider`, `not_configured`.

Sign-in endpoints are rate limited (30 requests per 15 minutes per IP).

## Database

| Table | Contents |
|---|---|
| `users` | id, email, email_verified, name, avatar_url |
| `user_identities` | provider + provider_user_id (unique) → user |
| `sessions` | id_hash (SHA-256, primary key), user_id, encrypted context, created/last-seen/expiry times |
| `bookings.user_id` | the user who booked (nullable; `SET NULL` if the user is deleted) |

Deleting a user deletes their identities and sessions (`CASCADE`) and keeps their bookings with `user_id = NULL`.

## Frontend

- **`/login`** shows a button per configured provider and explains errors. Already signed-in users are sent straight
  back.
- The **passenger and checkout pages**, **Find my booking** and **My bookings** need sign-in. The router sends signed-out visitors to
  `/login?returnTo=…` and back afterwards.
- The **header** shows **Sign in**, or the user's avatar/name (linking to **My bookings**) and **Sign out**.
- The passenger form suggests the signed-in user's email as the contact email.
- If the session expires during checkout, the page says so and links to sign in again.
- A private booking link (`/booking/lookup#code=…`) opened while signed out keeps its code in this tab
  (`sessionStorage`) during sign-in, so the code never appears in sign-in URLs or server logs; the lookup runs
  automatically afterwards.
- The session cookie is `HttpOnly`, so JavaScript never reads it. The app asks `/api/auth/me` who is signed in.

## Testing

- `backend/tests/unit/auth.crypto.test.ts`: HKDF, HMAC signing, AES-GCM (tampering, wrong key or context), PKCE.
- `backend/tests/unit/session.service.test.ts`: signed ids, hashed storage, encrypted context, expiry, idle timeout,
  revocation.
- `backend/tests/unit/oauth.service.test.ts`: authorization URL, PKCE, state checks, token exchange, GitHub/Google
  profiles.
- `backend/tests/unit/auth.routes.test.ts`: the full redirect flow with a fake provider, cookies and their flags,
  session fixation, CSRF, protected bookings, disabled sign-in.
- `backend/tests/integration/auth.test.ts`: users, identities and sessions in PostgreSQL, cascades, protected API.
- `frontend/tests/integration/auth.test.ts`: auth state, route guard, login page, My bookings, header, expired
  session at checkout.
