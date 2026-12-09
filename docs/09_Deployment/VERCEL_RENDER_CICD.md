# Vercel + Render CI/CD and Production Verification

## 1. Architecture Overview

- **Frontend:** `https://electrohub-commerce.vercel.app` (Vercel, configured via `vercel.json`)
- **Backend API:** `https://electrohub-api-0ub1.onrender.com` (Render, configured via `render.yaml`)
- **API Integration:** Vercel rewrites `/api` and `/api/:path*` to `https://electrohub-api-0ub1.onrender.com/api/:path*`

## 2. Two-Stage Verification Pipeline

### Production Release (`.github/workflows/release-vercel-render.yml`)

Every push to `develop` starts the production release workflow; feature branches and pull request events do not. The workflow also retains a manual `workflow_dispatch` path for controlled exceptions. Both paths validate the exact run SHA and reject a candidate when it is no longer the remote `develop` tip.

The release compares the last successful production release SHA with the candidate and validates the complete unreleased changed-file set, including commits skipped when an older candidate is superseded. Application source, tests, and documentation do not require allowlist edits. Changes to workflows, release tooling, deployment configuration, container infrastructure, or security policy require two approvals on the current heads of the merged PRs in that change range; all releases wait for successful quality and security checks on the exact source SHA.

Runs share a non-cancelling concurrency group. A fresh remote `develop` check runs immediately before each provider deployment, so queued or superseded candidates stop before changing Vercel or Render. The workflow keeps the existing prebuilt Vercel output, digest-pinned GHCR image, release manifest, GitHub attestations, signer/source/digest verification, protected production environment, and post-deployment identity/health checks. A push does not authorize database migrations; those remain separate workflows.

Automatic release runs derive the manifest authorization reference from the merged PR number. This identifies the reviewed change; it does not replace required GitHub reviews or successful CI.

### Stage A — Pre-Deployment CI (`.github/workflows/ci.yml`)

Runs on pushes to `develop`, `main`, `feature/**`, `fix/**`, `chore/**`, `task/**` and pull requests to `develop`, `main`. Does **not** depend on Vercel or Render uptime or production credentials.

- **Frontend:** `npm ci`, lint, typecheck, unit tests, production build, JS budget (`scripts/frontend-budget.mjs`), and deployment config validation (`scripts/verify-ci-config.mjs` for `vercel.json`, `render.yaml`, and `delivery-push-sw.js`).
- **Backend:** `npm ci`, Prisma generate, lint, typecheck, unit/integration tests, production build.
- **Security & Policy:** `npm run audit:ci` (`.github/workflows/security.yml`), workflow migration-safety policy (`.github/scripts/check-workflow-policy.cjs`).

### Stage B — Post-Deployment Production Verification (`.github/workflows/verify-production.yml`)

Runs after deployment (`deployment_status` with `state == 'success'`) or manually via `workflow_dispatch`. Executes `scripts/verify-production.mjs` with retry/backoff for Render free-tier cold starts.

Checks performed:
- **Render:** `GET /health` (liveness), `GET /health/ready` (PostgreSQL connectivity), `GET /api/products` (JSON contract).
- **Vercel:** `GET /` (HTML shell), `GET /products` (SPA routing), `GET /api/products` (Vercel `/api` rewrite to Render), `GET /delivery-push-sw.js` (service worker asset).
- **Cross-Service & Push:** `OPTIONS /api/products` CORS check for `https://electrohub-commerce.vercel.app`, `GET /api/auth/customer/push` unauthenticated auth gate (`401`), and optional authenticated customer VAPID readiness check (never using admin credentials or sending test notifications).

## 3. Required GitHub Secrets (Names Only)

| Secret Name | Purpose | Required |
|---|---|---|
| `CUSTOMER_SMOKE_EMAIL` | Normal customer account email for authenticated push VAPID readiness check | Optional |
| `CUSTOMER_SMOKE_PASSWORD` | Normal customer account password for authenticated push VAPID readiness check | Optional |

## 4. Interpreting Status

- **CI Green:** Code, tests, builds, and config are valid. Does **not** prove production is healthy.
- **Deployment Green:** Vercel/Render finished deploying. Does **not** prove production endpoints or DB are healthy.
- **Production Verification Green:** Live Vercel, Render, `/api` rewrite, DB readiness, CORS, and push configuration are verified.

## 5. Troubleshooting

- **Render 502/503/504:** Free-tier cold start or DB connection issue; `verify-production.mjs` retries up to 5 times with backoff. Persistent 503 on `/health/ready` indicates `DATABASE_URL`/`DIRECT_URL` or Supabase connectivity failure.
- **Vercel `/api/products` fails while Render `/api/products` passes:** Check `vercel.json` rewrites and Vercel deployment status.
- **CORS failure:** Verify `CORS_ALLOWED_ORIGINS` and `FRONTEND_URL` in Render include `https://electrohub-commerce.vercel.app`.
