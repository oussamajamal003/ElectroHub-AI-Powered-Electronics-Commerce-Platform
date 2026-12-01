# Production Administrator Bootstrap

This is a one-time operator procedure for a PROD project with **zero** administrator accounts. It does not create default credentials and does not expose a public admin-registration route. It reuses the existing hashed, short-lived, single-use admin invitation flow and mandatory first-factor/MFA enrollment.

## Safety contract

- Verify the exact PROD project identity and region using the approved read-only preflight. The CLI separately pins both PostgreSQL URLs and Storage project identifiers to `yepfgjehdstlxbpespun`.
- Verify the administrator count and inspect identities using the approved safe read-only procedure. Never delete an account based on a guessed address; do not bootstrap if any ADMIN already exists.
- Do not invite `admin@electrohub.com`, `admin1@electrohub.com`, `admin2@electrohub.com`, or another DEV/test identity. The service rejects the known seed addresses.
- Obtain explicit operator authorization and record its ticket/change reference. The CLI prompts for this reference and requires typed confirmation of the PROD project and recipient.
- This approved one-time CLI release is pinned to `ousamajamal003@gmail.com`; any other recipient is rejected before database access or invitation issuance.
- Confirm `FRONTEND_URL` and `COMMERCE_EMAIL_ORIGIN` resolve to the approved public HTTPS storefront origin. The invitation link uses the existing email origin. The Task 06.3 browser-origin gate must be GO before any public sign-in or production email is enabled.
- Use the production runtime DB role only; never provide a migration, owner or service-role DB credential to this command.
- The one-hour invitation token is random, stored only as a SHA-256 digest, delivered to the explicitly entered recipient, and never printed. A bootstrap invitation cannot be accepted if any ADMIN appears after issuance. The accepting account becomes the initial Owner and must complete first-factor enrollment before sign-in.
- The bootstrap rechecks both ADMIN and Owner counts at issuance and acceptance. The invitation acceptance explicitly creates an active account, marks the mailbox verified based on single-use invitation possession, grants `isOwner` and `canManageAdmins`, then requires first-factor/MFA enrollment before any session is issued.
- `admin_invitations.isBootstrap` preserves the one-time completion marker. A second bootstrap is refused even if the initial account is later deactivated or deleted. No PROD account is created by merely building or starting the application.
- On acceptance only, the bootstrap transaction idempotently creates the fixed `ADMIN` role lookup row if absent. This is necessary on a clean production database where the development seed has not run; it does not promote or modify an existing user. Ordinary invitations do not create role rows.

## Operator steps

1. Complete the read-only PROD identity, region, administrator-count, migration and backup preflight. If any administrator exists, stop and use the existing owner-managed invitation flow.
2. Confirm the approved storefront/email HTTPS origin and browser/session release gate. Confirm the exact-SHA image/release that contains the bootstrap CLI and schema.
3. Load only the protected runtime environment and Compose interpolation file on the authorized host. Keep `ADMIN_BOOTSTRAP_ENABLED=false` in the persistent runtime template.
4. From the repository/runtime release directory, run a one-off API container with no dependencies or published ports. Example (use the host's protected, untracked Compose env file):

   ```sh
   docker compose -f infrastructure/production/compose.yaml \
     --env-file /etc/electrohub/compose.env \
     run --rm --no-deps --interactive --tty \
     -e ADMIN_BOOTSTRAP_ENABLED=true api node dist/admin-bootstrap.cli.js
   ```

   The service uses the pinned release image, the existing backend API runtime env file, and the private application network. It does not start the normal API service, publish ports, run migrations or enable payment/email/push workers.
5. Enter the approved recipient and authorization reference only at the interactive prompts. Type the exact confirmation shown. The script prints only the invitation ID, delivery state, expiry and pinned project reference. It never prints the token, full URL, recipient, DB URL or provider error.
6. Confirm delivery through the recipient mailbox without forwarding or logging the invitation URL. The recipient sets their own password, then completes the required MFA enrollment. Do not send test/bulk invitations.
7. After acceptance, verify the bootstrap audit record and Owner/MFA state using an approved read-only check. Set `ADMIN_BOOTSTRAP_ENABLED=false` again in any operator shell/environment and retain only redacted evidence. The accepted marker remains in the DB and prevents another bootstrap.

If delivery fails or the invitation expires before acceptance, the record remains auditable. A retry requires a new operator authorization reference and typed confirmation; the previous pending record is revoked before the new one is issued. Do not manually edit invitation rows or tokens.

## Status for Task 06.3

Read-only audit on 2026-12-01 explicitly targeted project `yepfgjehdstlxbpespun`; the Supabase project API independently returned that exact ref and the database host `db.yepfgjehdstlxbpespun.supabase.co`. It found one `CUSTOMER`, zero `ADMIN` users/Owners, no known DEV seed administrator email, no account for `ousamajamal003@gmail.com`, no invitation for that address, and no `ADMIN` lookup row in `roles`. The `admin_invitations`, `admin_account_security`, and `admin_audit_logs` tables exist; `admin_invitations.isBootstrap` exists and Prisma migration `20261117120000_admin_bootstrap_invitation` is applied. No invitation, email, account, role row, migration, or MFA state was created or changed in PROD.

Supabase's security advisor also reports 34 public tables with RLS enabled but no policies, plus 4 functions with mutable `search_path`. A separate read-only ACL check found 26 public tables with RLS disabled, but no `SELECT` or write table privileges for `anon` on those tables and no `SELECT` grants to `authenticated`; therefore the table-list advisory's claim of current anon exposure was not confirmed. No blanket RLS change was made; review table grants/policies and function search paths as a separate security task before changing them.

The repository bootstrap acceptance path creates the fixed `ADMIN` lookup row with an idempotent upsert only inside acceptance of the operator-authorized bootstrap invitation. It also rechecks existing Owner capabilities and explicitly creates the new account active and email-verified. These changes are committed on the current feature branch but are not in a verified production release. Production access remains unavailable until the release workflow and browser-origin gates reach GO, the safe preflight is repeated, and the approved release is deployed. The browser-origin gate remains NO-GO and the production workflow currently fails closed pending whole-release provenance approval; do not send the invitation before those blockers are resolved.
