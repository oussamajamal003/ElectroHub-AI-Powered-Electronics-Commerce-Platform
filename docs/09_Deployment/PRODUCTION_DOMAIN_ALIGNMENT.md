# Production Domain Alignment — Task 06.3

**Source branch:** `feature/06.3-production-infrastructure`
**Source revision audited:** `6443a3c7cea6a3c25766bbe7b73eb94887cbb089`
**Decision:** repository configuration aligned; deployed configuration and release remain **NO-GO / NOT VERIFIED**.

This record describes the documented Vercel/Render topology and source behavior. A repository example is not evidence that a provider dashboard or deployed environment has the same value.

## Configuration matrix

| Variable or setting | Required production value | Consumer | Phase | Status |
|---|---|---|---|---|
| Frontend canonical origin | `https://electrohub-commerce.vercel.app` | Browser origin; backend origin checks; OAuth and WebAuthn | Runtime/provider domain | Code/template verified; Vercel assignment, DNS ownership, TLS and deployed origin unknown |
| Backend API origin | `https://electrohub-api-0ub1.onrender.com` | Vercel rewrites, direct Socket.IO, Stripe webhook destination | Runtime/provider domain | Rewrite and template verified; Render assignment/reachability unknown |
| AI service origin | `https://electrohub-ai.onrender.com` | Backend `AI_SERVICE_URL` server-to-server client | Runtime | Template/docs verified; Render assignment/reachability unknown |
| `VITE_API_BASE_URL` | Empty/unset | `resolveApiUrl`; production commerce REST uses relative `/api` paths | Build time | Code and example verified; Vercel Production build value unknown |
| `VITE_SOCKET_URL` | `https://electrohub-api-0ub1.onrender.com` | Delivery Socket.IO client; namespace `/delivery`, path `/socket.io` | Build time | Code and example verified; Vercel Production build value unknown |
| Vercel `/api` rewrites | `/api` and `/api/:path*` to matching Render API paths, before `/(.*) -> /index.html` | API, OAuth start/callback/completion, webhooks if proxied | Runtime routing config | `vercel.json` verified; deployed config unknown |
| Socket.IO route | Direct connection to API host; no Vercel rewrite | `deliverySocket.ts`; backend gateway `/socket.io` | Build time + runtime | Client path and backend origin gate verified; deployed polling/WebSocket/reconnect unknown |
| `FRONTEND_URL` | `https://electrohub-commerce.vercel.app` | Express CORS default allowlist, OAuth callback validation, generated links, WebAuthn defaults | Runtime | Validation and example verified; Render environment value unknown |
| `CORS_ALLOWED_ORIGINS` | `https://electrohub-commerce.vercel.app` only | Express credentialed CORS and Socket.IO allowed-origin checks | Runtime | Exact-origin implementation/example verified; Render environment value unknown |
| `COMMERCE_EMAIL_ORIGIN` | `https://electrohub-commerce.vercel.app` | Generated commerce email links and branding | Runtime | Consumer and example verified; Render environment value unknown; provider delivery not verified |
| `GOOGLE_REDIRECT_URI` | `https://electrohub-commerce.vercel.app/api/auth/google/callback` | Google authorization URL and backend callback validation | Runtime/provider | Backend route, validation and proxy path verified; Render value and Google Console registration unknown |
| Google authorized JavaScript origin | `https://electrohub-commerce.vercel.app` | Google Cloud Console OAuth Web client | Provider setting | Unknown; operator must confirm |
| `WEBAUTHN_ORIGIN` | `https://electrohub-commerce.vercel.app` | SimpleWebAuthn expected origin | Runtime | Validation, consumer and example verified; Render value/browser ceremony unknown |
| `WEBAUTHN_RP_ID` | `electrohub-commerce.vercel.app` (hostname only) | SimpleWebAuthn relying party ID | Runtime | Validation, consumer and example verified; Render value/browser ceremony unknown |
| Stripe webhook destination | `https://electrohub-api-0ub1.onrender.com/api/webhooks/stripe` | Express raw signed webhook router | Provider setting | Route and path verified; Stripe Dashboard endpoint and delivery unknown |
| `STRIPE_WEBHOOK_SECRET` | Endpoint-specific `whsec_…` from the configured Test Mode webhook | Backend signature verification | Runtime secret | Secure runtime consumer verified; deployed secret intentionally unknown |

“Code/template verified” confirms only source and safe example files. No environment file containing credentials was read for this audit, and no Vercel, Render, Google Cloud, or Stripe dashboard state was changed or independently inspected.

## API, Socket.IO, and CORS behavior

- Frontend commerce API calls use relative `/api` paths when `VITE_API_BASE_URL` is empty. The two Vercel API rewrites precede the SPA fallback and target only the backend API.
- Vercel rewrites do not include `/socket.io`. The production frontend bundle must set `VITE_SOCKET_URL` to the Render API origin. The socket uses namespace `/delivery`, path `/socket.io`, WebSocket plus polling fallback, and in-memory bearer token authentication.
- Express CORS uses the frontend origin and configured exact origins with credentials. The gateway separately checks request `Origin` on polling and WebSocket; WebSocket upgrade without Origin is rejected. Do not add API/AI hostnames as browser origins.
- The current tests cover credentialed preflight, unlisted-origin rejection, and live Socket.IO polling/WebSocket origin rejection. They do not prove the deployed Vercel-to-Render behavior.

## Stripe webhook

**Exact endpoint:** `https://electrohub-api-0ub1.onrender.com/api/webhooks/stripe`
**Method:** `POST`
**Body:** `application/json`, exact raw bytes, maximum 256 KiB
**Authentication:** Stripe signature only; no customer JWT or browser-origin requirement.

`app.ts` mounts the Stripe router after general CORS middleware but before JSON parsing and user routes. CORS does not authenticate or block provider requests without an `Origin`; signature verification occurs before database mutation. A valid event and its payment work wake-up are atomically recorded by event ID. A confirmed duplicate is acknowledged without a second wake-up; invalid signatures return 400, environment/binding mismatches fail, and durable acceptance failures return retryable 503 responses.

Subscribe the Stripe **Test Mode** endpoint to exactly these event types handled by the webhook router:

- `payment_intent.amount_capturable_updated`
- `payment_intent.succeeded`
- `payment_intent.payment_failed`
- `payment_intent.processing`
- `payment_intent.canceled`
- `refund.created`
- `refund.updated`
- `refund.failed`
- `charge.refunded`

The route acknowledges other correctly signed event types as ignored, so they are not needed for this integration. The connected Stripe Test Mode account was selected as authorized, and its read-only endpoint list contained zero webhook endpoints. No endpoint or signing secret was created. The deployed backend secret and database isolation are unverified; adding an endpoint that delivers to a shared or unclassified runtime could cause payment writes to be rejected or reach non-disposable data. Test Mode dashboard configuration and delivery remain **NOT VERIFIED**.

## OAuth and WebAuthn

The registered backend callback is `/api/auth/google/callback`, mounted under `/api`; the corresponding Vercel path is covered by `/api/:path*`. Google start and completion are also under `/api/auth/google`; the callback redirects to the frontend completion route `/api/auth/google/complete`. The backend requires its configured callback origin to equal `FRONTEND_URL`, requires the exact callback path, and uses a short-lived HttpOnly transaction cookie with state, PKCE verifier, and nonce. Production callback flow remains unverified in a deployed browser. Google Cloud Console must contain the exact authorized redirect URI and frontend origin above.

WebAuthn validates an exact HTTPS origin and hostname-only RP ID. The configured RP ID matches the canonical Vercel hostname; do not include `https://`, a port, or a path. Real registration/authentication from the deployed origin is unverified.

## Required operator verification

1. In Vercel, confirm the Production domain is the canonical frontend origin, `VITE_API_BASE_URL` is unset/empty, and `VITE_SOCKET_URL` is the Render API origin; inspect the effective `vercel.json` rewrites.
2. In Render, confirm the API and AI hostnames, the runtime values in this matrix, and that the API remains the owner of `/api` and `/socket.io`. Keep `AI_SERVICE_URL` server-side and separate from frontend API/socket values.
3. In Google Cloud Console, verify the OAuth Web client authorized origin and exact redirect URI. Confirm OAuth consent/publishing eligibility separately.
4. After a disposable backend database and Test Mode credentials are independently verified, configure the Test Mode endpoint and nine listed events, then securely set its endpoint-specific `STRIPE_WEBHOOK_SECRET` in that isolated runtime. Confirm a signed delivery, duplicate delivery, and retry before considering the webhook verified. Do not point test events at shared production data.
5. Run the approved browser matrix against deployed-like origins for login/refresh/logout, OAuth callback/completion, WebAuthn ceremonies, Socket.IO polling/WebSocket/reconnect, and deep links.

The current `render.yaml` places both services in Singapore; an earlier deployment note said Frankfurt. The blueprint is repository evidence only, so verify the deployed service region in Render. Its email enqueue/dispatch defaults are now disabled to match the production example and fail-closed release policy.

Do not infer production readiness from this source alignment. The current release-readiness report remains **NO-GO** for provenance, canonical-host/DNS/TLS/provider proof, browser compatibility, and release branch composition.

## Verification snapshot — 2026-12-02

- Source branch and HEAD remain `feature/06.3-production-infrastructure` / `6443a3c7cea6a3c25766bbe7b73eb94887cbb089`; current domain and lockfile edits are uncommitted.
- Frontend checkout/API tests: **347/347 passed**; frontend OAuth tests: **17/17 passed**. Backend network-free payment/config tests: **163/163 passed**; backend Google callback/WebAuthn tests: **8/8 passed**, including the new direct callback-controller tests. The payment processor guard test passed when rerun alone (**1/1**).
- A broader backend run completed with **326 passed, 41 failed**. Forty failures were caused by the sandbox rejecting test HTTP/WebSocket loopback binds (`EACCES`); one payment guard assertion did not reproduce in the isolated rerun. An elevated rerun was not executed because the desktop approval service hit its usage limit.
- `npm run validate:render`, `npm run validate:vercel`, `npm run typecheck`, `npm run lint`, `npm run build`, `npm run audit:ci`, and `git diff --check` passed. Lint emitted five existing React Fast Refresh warnings. Raw `npm run audit` could not reach `registry.npmjs.org` (`ENOTFOUND`), so the registry audit is not verified. The initial managed-browser request to Vercel `/api/products` timed out; a later read-only HTTPS request returned **200 JSON**. The deployed HTML and both JavaScript assets returned 200; the published bundle contains a Test Mode Stripe publishable key and no Live Mode key. Socket.IO behavior was not exercised. The Render dashboard page remained inaccessible in the managed browser; no runtime variable values were inspected.
- The repository’s isolated PostgreSQL state and PostgreSQL 18 binaries exist, but the harness expects PostgreSQL 17. Its read-only identity check was blocked by OS sandbox `EACCES` on loopback. Docker is unavailable and WSL returned `Wsl/ERROR_ACCESS_DENIED`. No local database writes were attempted. The normal local application database target also did not classify as disposable.
- Stripe Test Mode endpoint list: **zero endpoints** in the selected “New business” account. No webhook, secret, payment, or runtime setting was changed.
- Follow-up read-only HTTPS probes on 2026-12-02: Render `/health` returned **200 healthy**; `/health/ready` returned **200 ready** with the database connected; `/api/health/payments` returned **200 ok** with no overdue/incident work and `recoveryRunner.phase=external_unverified`. The Render health response identifies the runtime as `production`. Vercel `/api/products` returned **200 JSON**, confirming the deployed same-origin rewrite reaches the backend. A deliberately invalid-signature, unauthenticated webhook probe returned **503 PAYMENT_MUTATIONS_DISABLED** before any event processing. This confirms payment mutations are fail-closed in the deployed runtime; it does not verify `STRIPE_WEBHOOK_SECRET` presence or a valid signature.
- GitHub workflow-run lookup returned no runs; the prior readiness record’s 22/23 status result is for the commit before these uncommitted changes. No current-working-tree CI, Render dashboard environment values, browser compatibility matrix, signed Test Mode delivery, or end-to-end Test Mode checkout is verified. Checkout and valid webhook delivery were intentionally not attempted because the target runtime reports `production`, database isolation is unverified, and payment mutations are disabled.

The current checkout remains **NO-GO / NOT COMPLETE** until the isolated Test Mode runtime, exact endpoint secret, signed delivery, full checkout cases, provider/runtime domains, and existing release provenance/origin gates are verified.
