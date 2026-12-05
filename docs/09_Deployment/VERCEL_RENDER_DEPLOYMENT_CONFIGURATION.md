# ElectroHub Vercel + Render Deployment Configuration

## Deployment topology

- Frontend: Vercel, repository root, Vite workspace build.
- API and Socket.IO: Render `electrohub-api`, Frankfurt, Free, Express and Node.js.
- AI gateway: Render `electrohub-ai`, Frankfurt, Free, Docker.
- Data: external Supabase PostgreSQL and private Storage.
- Provider mode: Stripe Test Mode only.

Production mutation, provider activation, and hosted deployment remain NO-GO until separate operator approval.

## Repository-verified Vercel settings

Use the repository root as the Vercel Root Directory.

| Setting | Value |
|---|---|
| Framework | Vite |
| Root Directory | `./` |
| Install Command | `npm ci` |
| Build Command | `npm run build --workspace=@electrohub/frontend` |
| Output Directory | `apps/frontend/dist` |
| Development Command | `npm run dev --workspace=@electrohub/frontend` |
| Node.js | 22.19.0 from `.nvmrc` |

The repository includes `vercel.json`: exact `/api` and `/api/:path*` rewrites proxy to the Render API before the SPA fallback. Commerce REST uses relative `/api/...` URLs and therefore stays same-origin through those rewrites. The rewrite preserves the full path, query, method, and request headers; Vercel forwards upstream redirects and `Set-Cookie` responses. Socket.IO is not rewritten by Vercel: configure `VITE_SOCKET_URL` to the Render API origin directly. The backend validates the exact Vercel origin for Socket.IO handshakes. Customer cookie-authentication requests and Google OAuth use the same-origin proxy so the browser's HttpOnly cookies are available to both the callback and subsequent refresh/logout requests. Run `npm run validate:vercel` locally.

## Browser environment variables

Configure these only as build-time Vite variables:

- `VITE_API_BASE_URL`: leave unset/empty in production. The same-origin `/api` paths are routed by Vercel to the backend.
- `VITE_SOCKET_URL`: `https://electrohub-api-0ub1.onrender.com`. This connection goes directly to the backend and uses namespace `/delivery`, transport path `/socket.io`, WebSocket with polling fallback, and token auth.
- `VITE_STRIPE_PUBLISHABLE_KEY`: Stripe Test Mode publishable key only.
- `VITE_IMAGE_SEARCH_ENABLED`: `false` unless the operator has separately approved public image search.

Set variables in Vercel for Production and approved Preview deployments. Development may leave API/socket variables unset to use the Vite proxy. Vite variables are public after compilation.

Never place database URLs, JWT/OTP secrets, Stripe secret/webhook credentials, Brevo keys, Supabase secret keys, AI shared secrets, or private artifact credentials in Vercel.

## Render Blueprint settings

| Service | Repository root | Runtime | Plan | Region | Health | Auto deploy |
|---|---|---|---|---|---|---|
| `electrohub-api` | `.` | Node 22.19.0 | Free | Singapore (current `render.yaml`) | `/health/ready` | Disabled |
| `electrohub-ai` | `.` | Docker | Free | Singapore (current `render.yaml`) | `/health` | Disabled |

The API build sequence in `render.yaml` installs root workspaces, generates Prisma, and builds the backend workspace. Vercel owns the frontend build. The Express server remains authoritative for `/api`, `/socket.io`, authentication, commerce, payment mutation, and Stripe webhooks.

## Split-origin runtime configuration

Set `FRONTEND_URL` to `https://electrohub-commerce.vercel.app`. Set `CORS_ALLOWED_ORIGINS` to that exact origin (and add another only for a separately approved browser frontend). It must not contain wildcard Vercel hosts, the API host, or the AI host. The credentialed Express CORS policy and Socket.IO origin checks use the configured frontend origin.

REST requests use same-origin `/api/...` through Vercel. Socket.IO uses `VITE_SOCKET_URL` directly. No Socket.IO proxy is present in `vercel.json`; do not infer WebSocket support from the REST rewrite. Browser verification against deployed Vercel/Render hosts remains required.

The exact Stripe webhook is `https://electrohub-api-0ub1.onrender.com/api/webhooks/stripe`. The Express backend owns this path. It parses raw `application/json` bytes (256 KiB limit) before JSON middleware, verifies `Stripe-Signature` with runtime `STRIPE_WEBHOOK_SECRET`, and atomically persists event identity before acknowledging; duplicate event IDs are idempotent. Configure only the required events listed in [production domain alignment](PRODUCTION_DOMAIN_ALIGNMENT.md). No Stripe Dashboard endpoint or signing secret has been verified from this repository.

## OAuth

`GOOGLE_REDIRECT_URI` is the frontend callback path, which Vercel proxies to the Render API:

`https://electrohub-commerce.vercel.app/api/auth/google/callback`

Set `FRONTEND_URL=https://electrohub-commerce.vercel.app` and register that exact callback URI in the Google OAuth Web application's Authorized redirect URIs. The production callback, transaction cookie, and completion route all use the Vercel origin; start, callback, linking, and customer refresh/logout must pass through the proxy to preserve cookie scope. Google client credentials remain backend-only. The repository cannot verify the Google Cloud Console registration.

## Backend environment inventory

Runtime: `NODE_ENV`, `ELECTROHUB_ENV_FILES`, `DB_RUNTIME_URL_SOURCE`, `FRONTEND_URL`, `CORS_ALLOWED_ORIGINS`, `COMMERCE_EMAIL_ORIGIN`.

Database: `DATABASE_URL`, `DIRECT_URL`, optionally `DB_SSL_CA_CERT_PATH`.

Security: `JWT_SECRET`, `JWT_REFRESH_SECRET`, `OTP_HASH_SECRET`.

Google: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`.

Stripe: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `PAYMENT_SHARED_MUTATIONS_APPROVED=false` until independently approved.

Email: `BREVO_API_KEY`, `BREVO_SENDER_EMAIL`, `BREVO_SENDER_NAME`; the Render Blueprint defaults enqueue, dispatch, and send mode to disabled.

Storage: `SUPABASE_URL`, `SUPABASE_PROJECT_REF`, `SUPABASE_SECRET_KEY`, `PRODUCT_MEDIA_BUCKET`.

AI: `AI_SERVICE_URL`, `AI_SERVICE_API_KEY`, `AI_SERVICE_ENVIRONMENT`, `AI_SERVICE_TIMEOUT_MS`. Generate a separate strong value and configure the same secret on both services.

WebAuthn: set `WEBAUTHN_RP_ID=electrohub-commerce.vercel.app`, `WEBAUTHN_ORIGIN=https://electrohub-commerce.vercel.app`, and `WEBAUTHN_RP_NAME=ElectroHub`. The RP ID is the frontend hostname (a valid domain suffix of the exact HTTPS origin); registration and authentication share this configuration.

Frontend build settings belong to the Vercel project, not the Render API service: `VITE_API_BASE_URL` (empty), `VITE_SOCKET_URL` (Render API origin), `VITE_STRIPE_PUBLISHABLE_KEY`, and `VITE_IMAGE_SEARCH_ENABLED=false` unless image search is separately approved.

## AI environment

The AI service keeps its existing Docker isolation and private artifact installer. Required release variables remain unset until separately approved: private download URL, release ID, production release SHA-256, archive SHA-256, and host trust pin. The restricted vector role, cache directory, and mounted read-only model paths remain separate deployment decisions.

Do not publish production artifacts or activate production inference as part of repository preparation.

## Operator dashboard sequence

1. Create or confirm the Vercel project at repository root and run `npm ci` plus the verified workspace build command.
2. Add only browser-safe Vite variables for Production and approved Preview environments.
3. Obtain the approved Vercel and Render hostnames.
4. Confirm the exact Supabase production project and least-privilege database/storage identities.
5. Generate and enter unique JWT, refresh, OTP, and AI shared secrets only in provider secret managers.
6. Configure Google OAuth with `https://electrohub-commerce.vercel.app/api/auth/google/callback` and verify the callback reaches Render through the Vercel rewrite.
7. Configure a Stripe Test Mode hosted webhook endpoint and enter the endpoint-specific webhook secret.
8. Keep Brevo dispatch, payment mutations, AI activation, migrations, and auto-deploy disabled until separately authorized.

## Remaining blockers

- The repository configuration now matches the supplied Vercel and Render hostnames, but active Vercel/Render dashboard settings are not accessible from this checkout.
- Supabase production project identity and backup/recovery state are not authenticated.
- Production database URLs and secrets do not exist in repository evidence.
- Stripe hosted webhook identity is not configured.
- Google OAuth provider callback registration is not verifiable from this checkout.
- AI production release metadata and trust pin are not approved.
- Hosted Render memory, cold-start, CPU, and 512 MB feasibility are not measured.
- Docker image smoke test was not available locally.

Repository work is not hosted deployment approval.
