# Deploy contract

Everything the pipeline reads, by name, per environment. Plans 01-10 (GitHub + Vercel) and 01-11
(Supabase + GCP) create exactly what is listed here — nothing more, nothing less. If a name is not in
this file, no workflow reads it.

Pipeline files: `.github/workflows/ci.yml`, `deploy-api.yml` (production), `deploy-hml.yml`
(homolog), `e2e-full.yml` (manual full e2e), `.github/actions/*` (the shared composite steps),
`apps/web/vercel.json`, `scripts/vercel-ignore.sh` (the Vercel Ignored Build Step, tested
by `scripts/vercel-ignore.test.sh`), `apps/api/Dockerfile`, `scripts/check-static-routes.sh`
(build-output gate, Phase 2). Which workflow runs when, and how the e2e is selected:
`docs/deploy/ci.md`.

## Decisions (2026-10-02)

An isolated homolog (hml) environment now sits next to production (quick 261002-f4y). These
decisions supersede the 2026-09-28 bullet "Production only, no staging"; the rest of
Decisions (2026-09-28) stands.

- **Full isolation per vendor.** Nothing is shared with production:
  - GCP: a separate project `rede-social-hml` (tentative id), region `southamerica-east1`, its own
    Artifact Registry repository `rede-social`, its own service accounts `rede-social-deploy`
    (Actions) and `rede-social-runtime` (Cloud Run), and its own Workload Identity pool `github`
    with provider `repo`, restricted to `refs/heads/homolog`.
  - Vercel: a separate project `rede-social-hml` (team `n1-tecnologia`, Root Directory `apps/web`,
    functions region `gru1`, Production Branch `homolog`) with `DEPLOY_ENV=homolog` on every
    environment. `scripts/vercel-ignore.sh` makes each Vercel project build only its own branch.
  - Supabase: a separate project, ref `<hml-supabase-ref>` (not known yet).
- **Branch flow.** A push to `homolog` deploys hml automatically through `deploy-hml.yml`, with NO
  reviewer (GitHub environment `homolog`). `master` stays production, unchanged, behind the
  `production` environment's required reviewer.
- **CI gates hml like production.** `deploy-hml.yml` calls the same `ci.yml` as `checks`, and its
  deploy job needs it, exactly as `deploy-api.yml` does (quick 261007-kbq). This supersedes the earlier
  "No CI gate on hml" statement: the e2e inside `checks` now runs only the specs a change can affect,
  so it finishes in time (`docs/deploy/ci.md`).
- **Vendors.** Mux: a separate environment "HML". VAPID: a new key pair, never production's.
  Resend: its own API key on the same verified domain, `n1marketingdigital.com.br`.
- **Secret names.** Secret Manager names in the hml GCP project end in `-hml` and mirror the
  production list exactly (see "GCP Secret Manager secrets — `homolog`").
- **Cost.** hml `api` runs `--min-instances=0` (a cold start is acceptable; the deep health check
  retries); `worker` keeps `--min-instances=1 --no-cpu-throttling` because pg-boss needs it warm.
- **`[remotes.homolog]` in `supabase/config.toml`** lands once the hml ref is known. Until then the
  `deploy-hml.yml` preflight refuses every run: without that block `supabase config push` would push
  the LOCAL `[auth]` values (localhost `site_url`, local hook URI) to the hml project.
- **Seed.** A demo seed on hml is allowed, but only by hand (see "hml provisioning runbook"), never
  from a workflow. Production's never-seed rule is unchanged.
- **Homolog is isolated for Phase 09.2 (2026-10-23, plan 16, assumption A-16-2).** The shared-with-
  production mode described below is now refused: `deploy-hml.yml` fails its preflight on
  `HML_SUPABASE=shared-with-production`, because a production-mode process refuses the fake project
  provider and a shared homolog would have to run the migration fan-out and the tenant moves against
  production data. Homolog must be `HML_SUPABASE=isolated`, on its own Supabase project, before Phase
  09.2 is released, and it is where every move is rehearsed first ("Phase 09.2 release"). Its
  Secret Manager list gains `platform-master-keys-hml`, `migration-database-url-hml` and
  `resend-smtp-pass-hml`.

### Temporary: hml shares production's Supabase, Mux and Resend (2026-10-02)

**Historical since 2026-10-23.** Phase 09.2 refuses this mode (see "Homolog is isolated for Phase 09.2"
above); the text is kept for the switch to isolated, which is the only supported direction. Nothing
below describes a mode a Phase 09.2 deploy accepts.

Until Igor provisions them, hml runs with `HML_SUPABASE=shared-with-production` (GitHub environment
variable on `homolog`): the hml `api` reads and writes the **production database** — anything
created on `rede-social-hml.vercel.app` is real production data. `deploy-hml.yml` then skips
migrations, the `api_user` password and `config push` (only `deploy-api.yml`, behind the reviewer,
changes production) and does **not** deploy the hml `worker` (production's worker alone consumes the
single pg-boss queue; jobs the hml `api` enqueues run there). The `-hml` secrets hold copies of the
`-prod` values, VAPID included (push subscriptions live in the shared database); the hml VAPID pair
generated on 2026-10-02 is kept as version 1 of `vapid-*-hml` for the switch. Mux webhooks keep
pointing at the production `api`, which updates the shared rows. Production's Supabase Auth
`site_url`/redirects stay production's, so e-mail confirmation/recovery links open production.
Code on `homolog` must not need a migration production has not applied yet.

**Switch to isolated:** create the hml Supabase project, add `[remotes.homolog]`, set the
`homolog` GitHub secrets, add new versions of every `-hml` secret (disable the copied VAPID version
to fall back to version 1), the hml Mux environment/webhook, then set `HML_SUPABASE=isolated`.

## Decisions (2026-09-28)

These deviate from the Phase 01.1 roadmap text (two Supabase projects, staging on every pull
request, the old `main` default branch) and supersede the staging parts of D-11/D-15; the roadmap
itself is not edited here.

- *Superseded by Decisions (2026-10-02): homolog (hml) is an isolated environment.*
  **Production only, no staging.** No staging Supabase project, no `api-staging`/`worker-staging`
  Cloud Run services, no `staging` GitHub environment. Pull requests run `ci.yml` only (its own
  throwaway local Supabase stack) and get a Vercel Preview from the Git integration;
  `deploy-api.yml` has no pull_request trigger and no staging job; `keepalive-staging.yml` was
  removed.
- **Production branch is `master`** (the Vercel Git integration tracks it); `ci.yml` no longer
  triggers on pushes (`deploy-api.yml` runs it as `checks`) and the production job checks
  `refs/heads/master`.
- **`PLATFORM_HOST` = `rede-social-woad.vercel.app`** (no custom domain yet). The hosted auth
  `site_url` and the single explicit redirect entry
  `https://rede-social-woad.vercel.app/auth/confirm**` live in `supabase/config.toml`
  `[remotes.production.auth]` (WR-09), and `otp_expiry = 86400` in
  `[remotes.production.auth.email]`.
- **E-mail via Resend (2026-09-29).** Sender domain `n1marketingdigital.com.br` is verified in
  Resend (São Paulo region), so `MAIL_DOMAIN=n1marketingdigital.com.br` and mail leaves as
  `"{tenant}" <no-reply@n1marketingdigital.com.br>`. `api` and `worker` run `MAIL_TRANSPORT=resend`
  with `RESEND_API_KEY` (Secret Manager `resend-api-key-prod`) and `SEND_EMAIL_HOOK_SECRETS`
  (`send-email-hook-secrets-prod`, same value as the GitHub environment secret). The hosted Send
  Email Hook (`[remotes.production.auth.hook.send_email]`) calls
  `https://api-253040968821.southamerica-east1.run.app/v1/hooks/auth/send-email`. Every Supabase CLI
  step in `deploy-api.yml` exports `SEND_EMAIL_HOOK_SECRETS`, because the CLI validates the hook
  block on every command. `docs/deploy/auth-mail.md` applies to production only.
- **Video via Mux (2026-09-29).** `VIDEO_PROVIDER=mux` on `api` and `worker`, using the Mux
  environment `N1-TECH` (the same one the local stack uses); its webhook now points at
  `https://api-253040968821.southamerica-east1.run.app/v1/webhooks/mux`, so local real-video testing
  no longer receives webhooks. The five `mux-*-prod` secrets were copied from the local values.
- **Production gate.** One required reviewer on the GitHub environment `production`. The
  repository is public (owner `n1-tecnologia`), so protected environments are available and the
  `workflow_dispatch` fallback is not needed.
- **Identifiers** (not secrets):
  - Supabase: project `rede-social`, ref `qjjhtduxquvlfppybpqq`, region `sa-east-1`, pooler
    `aws-0-sa-east-1`.
  - GCP: project `api-dere-social` (number `253040968821`), region `southamerica-east1`; service
    accounts `rede-social-deploy` (Actions) / `rede-social-runtime` (Cloud Run); Workload Identity
    pool `github` with provider `repo`.
  - Vercel: project `prj_oPNJ2NKXw4j2RkAN4gtC8vbmqyZa` (team `n1-tecnologia`, Root Directory
    `apps/web`, functions region `gru1`).
- **One-time bootstrap from the developer machine (2026-09-28).** The first
  `supabase db push --include-roles`, the `api_user` login password, and the super_admin created
  directly (Auth user + `platform_admins` row, no tenants). This is the single recorded exception to
  "Migrations never run from a developer machine"; every later migration goes through
  `deploy-api.yml`. `seed-prod.yml` was removed for the same reason: `pnpm db:seed` creates the demo
  tenants, and production must only ever hold the super_admin.
- **First Cloud Run deploy (2026-09-28).** Billing account `cobrancas-tech` is linked. `api` serves
  at `https://api-253040968821.southamerica-east1.run.app` (the Vercel `API_URL`), `worker` is
  private. The first image was built with Cloud Build from a `git archive` of HEAD (tracked files
  only) on the default machine — `E2_HIGHCPU_8` has no quota in `southamerica-east1` on a new
  project — and deployed with `gcloud run deploy`; later images come from `deploy-api.yml`.
- **`api` is public through `--no-invoker-iam-check`, not `--allow-unauthenticated`.** The
  `n1marketingdigital.com.br` organization enforces `iam.allowedPolicyMemberDomains` (Domain
  restricted sharing), which refuses an `allUsers` invoker binding.
- **`PLATFORM_HOST` is also set on `api` and `worker`** (`env_vars` in `deploy-api.yml`) so a tenant
  attach of the platform host is refused (D-34).
- **The worker's `worker-database-url-prod` ends in `?sslmode=require&uselibpqcompat=true`.**
  node-postgres (pg-boss) treats a bare `sslmode=require` as `verify-full` and fails on Supabase's
  chain with `SELF_SIGNED_CERT_IN_CHAIN`; `uselibpqcompat=true` restores libpq semantics (encrypted,
  no CA check). `api-database-url-prod` (postgres.js) keeps `?sslmode=require`.

## Documents

- `docs/deploy/auth-mail.md` — branded auth e-mails: Send Email Hook secrets, Resend, rotation,
  failure modes (02-06).
- `.planning/phases/09.2-banco-por-tenant-projeto-supabase-dedicado-por-tenant/09.2-HOSTED-PROOFS.md` —
  the ledger of the hosted proofs H1 to H8 of Phase 09.2 that only a person with the hosted accounts can
  run; every row ships `pending` (see "Phase 09.2 release").
- `## Custom domains (TENANT-07, D-34)` (this file) — provider / allow-list variables and the
  deferred hosted proof (02-09).
- `## Phase 2 verification` (this file) — the local exit gate `pnpm verify`, the smoke, the manual
  checks and the hosted proofs deferred to the Phase 01.1 runbook (02-16).
- `packages/core/db/README.md` — connection URL shapes (pooler ports, `api_user`, session-mode
  fallback).

## Environments (D-11, D-15)

| | Local | Homolog | Production |
|---|---|---|---|
| Trigger | `supabase start` + `pnpm dev` | push to `homolog`, automatic, no reviewer (`deploy-hml.yml`) | push to `master` (after the `production` approval) |
| Web | `localhost:3000` | Vercel `rede-social-hml` **Production** (`rede-social-hml.vercel.app`) | Vercel **Production** (`rede-social-woad.vercel.app`) |
| API | `localhost:8787` | Cloud Run `api` in `rede-social-hml` (`https://api-221367067304.southamerica-east1.run.app`) | Cloud Run `api` |
| Worker | same process (`ROLE=worker`) | Cloud Run `worker` in `rede-social-hml` | Cloud Run `worker` |
| Database | Supabase CLI stack | Supabase `<hml-supabase-ref>` | Supabase `rede-social` (`qjjhtduxquvlfppybpqq`) |
| Seed | `pnpm db:seed` | demo seed allowed, by hand only ("hml provisioning runbook"), never in a workflow | none: super_admin only, created once by hand (Decisions 2026-09-28), never `pnpm db:seed` |
| GCP region | — | `southamerica-east1` | `southamerica-east1` |
| Supabase region | — | `<hml-supabase-region>` | `sa-east-1` |

Pull requests run `ci.yml` only and get a Vercel Preview from the PRODUCTION Vercel project; the hml
Vercel project skips every ref except `homolog` (`scripts/vercel-ignore.sh`). A change reaches hml by
being pushed or merged into `homolog`, and production by being merged into `master`
(Decisions 2026-10-02).

One Artifact Registry repository `rede-social` per GCP project (`api-dere-social` and
`rede-social-hml`), both in `southamerica-east1`; the image is
`southamerica-east1-docker.pkg.dev/<GCP_PROJECT_ID>/rede-social/api:<sha>` and serves both Cloud Run
services (`ROLE=api` / `ROLE=worker`, D-18).

## GitHub repository variables (not secret)

| Name | Example | Read by |
|---|---|---|
| `WIF_PROVIDER` | `projects/123/locations/global/workloadIdentityPools/github/providers/repo` | `deploy-api.yml` (`google-github-actions/auth@v3`) |
| `DEPLOY_SA` | `rede-social-deploy@<project>.iam.gserviceaccount.com` | `deploy-api.yml` (the identity Actions impersonates) |
| `RUNTIME_SA` | `rede-social-runtime@<project>.iam.gserviceaccount.com` | `deploy-api.yml` — passed as `--service-account=` on **every** `deploy-cloudrun@v3` step. This is the account Cloud Run *runs as*; it holds `roles/secretmanager.secretAccessor`, so without it the mounted Secret Manager values are unreadable and the service crashes on boot. Created in 01-11. |
| `GCP_PROJECT_ID` | `rede-social-471200` | `deploy-api.yml` (image reference) |

These repository-level values are production's. The GitHub environment `homolog` defines the same
four names (see "GitHub environment variables (not secret) — `homolog`"), and an environment-level
value wins for every job that declares `environment: homolog` — both `deploy-hml.yml` jobs. If one is
missing on `homolog`, GitHub silently falls back to the production value: the `deploy-hml.yml`
preflight refuses that run, and the Workload Identity condition refuses production credentials to
the `homolog` ref regardless (see "Workload Identity branch restriction (isolation guard)").

## GitHub environment variables (not secret) — `production`

No workflow read any from 2026-09-28 until Phase 09.2: the seed steps that read `PLATFORM_HOST`,
`TENANT_DEMO_HOST` and `TENANT_LAB_HOST` were removed with the staging job and the production seed
workflow. The web app and the API read `PLATFORM_HOST` from their own runtime env (the Vercel and
Cloud Run tables below).

Phase 09.2 (plan 16) adds one, read by the release preflight (`scripts/check-release-env.sh`) and
passed to the API, the worker and the migrate Job:

| Name | Value | Read by |
|---|---|---|
| `SUPABASE_ORG_SLUG` | the slug of the Supabase organisation that owns the tenant projects (the platform token must reach it; the Management API client is pinned to it) | `deploy-api.yml` — `env_vars` on `api`, `worker` and the `migrate` Job, and the preflight |

## GitHub environment secrets — `production`

Environment-scoped to `production`, so a job that does not declare `environment: production` cannot
read them, and fork pull requests get none (`ci.yml` uses `pull_request`, never
`pull_request_target`).

| Name | Used for |
|---|---|
| `SUPABASE_ACCESS_TOKEN` | `supabase link` / `db push` / `config push` |
| `SUPABASE_PROJECT_ID` | project ref of `rede-social` (`qjjhtduxquvlfppybpqq`) |
| `SUPABASE_DB_PASSWORD` | `supabase db push` (the project's `postgres` password) |
| `SUPABASE_SESSION_POOLER_URL` | `psql` URL (session pooler, port 5432) for the `alter role` step |
| `API_DB_PASSWORD` | password set on `api_user` after `db push --include-roles`; the same value is inside the `api-database-url-prod` Secret Manager secret |
| `RESEND_SMTP_PASS` | the "Require the auth SMTP password" step and the two Supabase CLI steps of `deploy-api.yml`; the password of `[remotes.production.auth.email.smtp]`, a Resend API key with sending access on `n1marketingdigital.com.br`, separate from `resend-api-key-prod`; it only unlocks `email_sent`, mail still leaves through the Send Email Hook; see `docs/deploy/auth-mail.md` (quick 261022-fku) |
| `SEND_EMAIL_HOOK_SECRETS` | every Supabase CLI step (the CLI validates `[auth.hook.send_email]` on every command); same value as the Secret Manager secret `send-email-hook-secrets-prod` |

`SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `DATABASE_URL`, `SEED_PASSWORD`, `SUPER_ADMIN_EMAIL` and
`SUPER_ADMIN_PASSWORD` were read only by the removed seed steps; the super_admin was created by hand
(Decisions 2026-09-28).

## GitHub environment variables (not secret) — `homolog`

Defined on the GitHub environment `homolog`; they override the repository-level (production)
variables of the same names for both `deploy-hml.yml` jobs. The preflight refuses an empty value and
any value that resolves to production.

| Name | Value | Read by |
|---|---|---|
| `WIF_PROVIDER` | `projects/221367067304/locations/global/workloadIdentityPools/github/providers/repo` | `deploy-hml.yml` (`google-github-actions/auth@v3`, both jobs) |
| `DEPLOY_SA` | `rede-social-deploy@rede-social-hml.iam.gserviceaccount.com` | `deploy-hml.yml` (the identity Actions impersonates) |
| `RUNTIME_SA` | `rede-social-runtime@rede-social-hml.iam.gserviceaccount.com` | `deploy-hml.yml` — `--service-account=` on both `deploy-cloudrun@v3` steps (reads the `-hml` Secret Manager secrets) |
| `GCP_PROJECT_ID` | `rede-social-hml` | `deploy-hml.yml` (image reference) |
| `PLATFORM_HOST` | `rede-social-hml.vercel.app` — the same value as the hml Vercel `PLATFORM_HOST` | `deploy-hml.yml` — `env_vars` on `api` and `worker`, so a tenant attach of the platform host is refused (D-34) |
| `VERCEL_PROJECT_ID` | `prj_Z7qixvkp31z7r0j329MGMQTY5gev` (Vercel project `rede-social-hml`) | `deploy-hml.yml` — `env_vars` on `api` and `worker` with `DOMAIN_PROVIDER=vercel`: a tenant domain added on the hml panel is attached to the hml Vercel project. The preflight refuses production's project id |
| `VERCEL_TEAM_ID` | `team_Nf4Qex49TkN0pmqTt4iuKNGU` (team `n1-tecnologia`) | `deploy-hml.yml` — `env_vars` on `api` and `worker` |
| `SUPABASE_PROJECT_REF` | the Supabase project hml logs in against: `qjjhtduxquvlfppybpqq` while `HML_SUPABASE=shared-with-production`, the hml ref once isolated (the preflight enforces it) | `deploy-hml.yml` — `env_vars` on `api` and `worker` with `AUTH_ALLOW_LIST=supabase`: verifying a domain on the hml panel adds `https://<host>/auth/confirm**` to that project's redirect allow-list, so the first admin's invite link is not refused (`redirect_host_not_tenant`) |
| `WEB_URL` | `https://rede-social-hml.vercel.app` | `deploy-hml.yml` — the `homolog` environment URL, and a preflight check |
| `API_PUBLIC_URL` | the hml API's public origin (the Cloud Run URL of the hml `api`, `https://…run.app`) | `deploy-hml.yml` — `env_vars` on `api`, so the webhook URL the Pagamentos screen shows is not an internal host (09.1-09). The preflight refuses an empty value and production's origin |
| `SUPABASE_ORG_SLUG` | the Supabase organisation that owns the hml tenant projects (09.2-16) | `deploy-hml.yml` — `env_vars` on `api`, `worker` and the `migrate-hml` Job, and `scripts/check-release-env.sh --env hml` |
| `HML_SUPABASE` | `isolated` (the only accepted value for Phase 09.2) | `deploy-hml.yml` preflight: `shared-with-production` fails the run |

Environment settings: **no required reviewer** (Decisions 2026-10-02), and **Deployment branches and
tags** limited to the `homolog` branch — a third guard, so no other ref can run a job on this
environment or read its secrets.

## GitHub environment secrets — `homolog`

The same names `deploy-hml.yml` reads, environment-scoped to `homolog`. Never reuse a production
value for any of them.

| Name | Used for |
|---|---|
| `SUPABASE_ACCESS_TOKEN` | `supabase link` / `db push` / `config push` on the hml project. Use a dedicated token, revocable without touching production |
| `SUPABASE_PROJECT_ID` | the hml ref `<hml-supabase-ref>`; must equal `[remotes.homolog].project_id` in `supabase/config.toml` (the preflight checks it, without printing it) |
| `SUPABASE_DB_PASSWORD` | `supabase db push` (the hml project's `postgres` password) |
| `SUPABASE_SESSION_POOLER_URL` | `psql` URL (hml session pooler, port 5432) for the `alter role` step |
| `API_DB_PASSWORD` | password set on the hml `api_user`; the same value is inside `api-database-url-hml` and `worker-database-url-hml` |
| `SEND_EMAIL_HOOK_SECRETS` | every Supabase CLI step; same value as the Secret Manager secret `send-email-hook-secrets-hml` |

## GCP Secret Manager secrets (mounted into Cloud Run)

Readable by `RUNTIME_SA` only. Names are referenced literally in `deploy-api.yml`.

| Secret | Mounted as | Service |
|---|---|---|
| `api-database-url-prod` | `DATABASE_URL` | `api`, `worker` |
| `worker-database-url-prod` | `BOSS_DATABASE_URL` | `worker` |
| `supabase-service-key-prod` | `SUPABASE_SERVICE_KEY` | both production services |
| `supabase-url-prod` | `SUPABASE_URL` | both production services |
| `vercel-token-prod` | `VERCEL_TOKEN` | `api`, `worker` (custom domains, D-34; `deploy-api.yml` mounts it, and it must exist before the push that deploys it — see "Custom domains") |
| `supabase-pat-prod` | `SUPABASE_PAT` | `api`, `worker` (auth allow-list, D-34; `deploy-api.yml` mounts it, and it must exist before the push that deploys it — see "Custom domains") |
| `mux-token-id-prod` | `MUX_TOKEN_ID` | `api`, `worker` (video, D-43 — see below) |
| `mux-token-secret-prod` | `MUX_TOKEN_SECRET` | `api`, `worker` |
| `mux-signing-key-id-prod` | `MUX_SIGNING_KEY_ID` | `api`, `worker` (signed playback, D-44) |
| `mux-signing-key-private-prod` | `MUX_SIGNING_KEY_PRIVATE` | `api`, `worker` (base64 PEM) |
| `mux-webhook-secret-prod` | `MUX_WEBHOOK_SECRET` | `api` (the webhook's only authentication) |
| `vapid-public-key-prod` | `VAPID_PUBLIC_KEY` | `api`, `worker` (Web Push, NOTIF-03 — see "Phase 7 release"; the same value is Vercel's `NEXT_PUBLIC_VAPID_PUBLIC_KEY`) |
| `vapid-private-key-prod` | `VAPID_PRIVATE_KEY` | `api`, `worker` (signs every push; never leaves Secret Manager) |
| `vapid-subject-prod` | `VAPID_SUBJECT` | `api`, `worker` (a `mailto:` contact, never `localhost`) |
| `payments-secret-key-prod` | `PAYMENTS_SECRET_KEY` | `api`, `worker` (seals each tenant's gateway webhook token, AES-256-GCM; 32 random bytes in base64 — see "Phase 09.1 release"; must exist before the push that deploys it) |
| `platform-master-keys-prod` | `PLATFORM_MASTER_KEYS` | `api`, `worker`, `migrate` Job (the keyring that seals every project's credentials; JSON `{"<id>":"<base64 of 32 bytes>"}` — see "Phase 09.2 release", "The master keyring"; must exist before the push) |
| `migration-database-url-prod` | `MIGRATION_DATABASE_URL` | `worker`, `migrate` Job (the central project's `postgres` role through the session pooler: DDL for the central set and for project 0; never the API) |
| `resend-smtp-pass-prod` | `PROJECT_AUTH_SMTP_PASS` | `api`, `worker`, `migrate` Job (the SMTP password written into every new tenant project's Auth configuration; the same Resend key kind as the GitHub secret `RESEND_SMTP_PASS`) |

`supabase-pat-prod` (`SUPABASE_PAT`) is now also the platform token of the Management API client
(`PROJECT_PROVIDER=supabase`) and is mounted on the `migrate` Job as well; its scopes must cover the
list in "Phase 09.2 release", "Human gates" (hosted proof H1 decides).

`DATABASE_URL` is always the **`api_user`** connection through the Supavisor **transaction** pooler
(port 6543); `BOSS_DATABASE_URL` is the same role through the **session** pooler (port 5432) because
pg-boss holds long-lived listeners. Never the `postgres` role, never the service-role key, for tenant
traffic. See `packages/core/db/README.md` for the URL shapes and the session-mode fallback.

## GCP Secret Manager secrets — `homolog`

In the hml GCP project (rede-social-hml), readable by the hml `RUNTIME_SA` only. Create every one of
them before the first push to `homolog`: a missing secret fails the deploy. The names are exactly the
ones `deploy-hml.yml` mounts — the production list with `-prod` replaced by `-hml`.

| Secret | Mounted as | Service | Source |
|---|---|---|---|
| `api-database-url-hml` | `DATABASE_URL` | `api`, `worker` | hml Supabase, `api_user` through the transaction pooler (port 6543), `?sslmode=require` |
| `worker-database-url-hml` | `BOSS_DATABASE_URL` | `worker` | hml Supabase, `api_user` through the session pooler (port 5432), ending in `?sslmode=require&uselibpqcompat=true` like production |
| `supabase-service-key-hml` | `SUPABASE_SERVICE_KEY` | `api`, `worker` | hml Supabase project |
| `supabase-url-hml` | `SUPABASE_URL` | `api`, `worker` | hml Supabase project |
| `mux-token-id-hml` | `MUX_TOKEN_ID` | `api`, `worker` | Mux environment HML |
| `mux-token-secret-hml` | `MUX_TOKEN_SECRET` | `api`, `worker` | Mux environment HML |
| `mux-signing-key-id-hml` | `MUX_SIGNING_KEY_ID` | `api`, `worker` | Mux environment HML |
| `mux-signing-key-private-hml` | `MUX_SIGNING_KEY_PRIVATE` | `api`, `worker` | Mux environment HML (base64 PEM) |
| `mux-webhook-secret-hml` | `MUX_WEBHOOK_SECRET` | `api`, `worker` | Mux environment HML, the webhook endpoint's signing secret |
| `vapid-public-key-hml` | `VAPID_PUBLIC_KEY` | `api`, `worker` | the new hml VAPID pair; its public half is also the hml Vercel `NEXT_PUBLIC_VAPID_PUBLIC_KEY` |
| `vapid-private-key-hml` | `VAPID_PRIVATE_KEY` | `api`, `worker` | the new hml VAPID pair (never production's) |
| `vapid-subject-hml` | `VAPID_SUBJECT` | `api`, `worker` | a `mailto:` contact |
| `resend-api-key-hml` | `RESEND_API_KEY` | `api`, `worker` | the Resend hml API key (domain `n1marketingdigital.com.br`) |
| `send-email-hook-secrets-hml` | `SEND_EMAIL_HOOK_SECRETS` | `api`, `worker` | a new hook secret; the same value as the `homolog` GitHub environment secret |
| `vercel-token-hml` | `VERCEL_TOKEN` | `api`, `worker` | a Vercel token scoped to team `n1-tecnologia` (the domain adapter's `POST/GET/DELETE /v*/projects/{VERCEL_PROJECT_ID}/domains` calls) |
| `supabase-pat-hml` | `SUPABASE_PAT` | `api`, `worker` | a Supabase personal access token with access to the project in `SUPABASE_PROJECT_REF` (only `GET`/`PATCH /v1/projects/{ref}/config/auth`, `uri_allow_list` only) |
| `payments-secret-key-hml` | `PAYMENTS_SECRET_KEY` | `api`, `worker` | 32 random bytes in base64. **While hml shares production's database it holds the SAME value as `payments-secret-key-prod`** (a sealed webhook token written by one environment must open in the other); a new value only once hml is isolated |
| `platform-master-keys-hml` | `PLATFORM_MASTER_KEYS` | `api`, `worker`, `migrate-hml` Job | its OWN keyring, never production's (a keyring opens every project's credentials of its environment) |
| `migration-database-url-hml` | `MIGRATION_DATABASE_URL` | `worker`, `migrate-hml` Job | the hml central project's `postgres` role through the session pooler |
| `resend-smtp-pass-hml` | `PROJECT_AUTH_SMTP_PASS` | `api`, `worker`, `migrate-hml` Job | a Resend key with sending access on `n1marketingdigital.com.br` |

## Vercel environment variables (web)

Root Directory `apps/web`; Build Command `turbo build`; Ignored Build Step
`bash ../../scripts/vercel-ignore.sh` (committed as `apps/web/vercel.json`): on this production
project it skips ref `homolog` and otherwise runs `npx turbo-ignore` (no `--fallback` since 2026-10-02) as
before. `DEPLOY_ENV` stays unset on the production project.

| Variable | Preview | Production |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | not provisioned (no staging project) | production project URL |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | not provisioned (no staging project) | production publishable key |
| `API_URL` | not provisioned (no staging project) | `api` Cloud Run URL |
| `PLATFORM_HOST` | *(unset — every Preview host is a generic host, D-21)* | `rede-social-woad.vercel.app` |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY` | *(unset — every push surface reads "unsupported")* | the PUBLIC half of the production VAPID pair, the same value as `vapid-public-key-prod` (Phase 7 release, step 3). Inlined at build time, so set it BEFORE the push that ships Phase 7 |
| `CSP_MODE` | *(unset — the default `report-only`)* | `report-only` when Phase 8 ships; `enforce` only after the 08-12 real-device pass shows zero violations (see the CSP section below). Server-only and read per request, so a change needs a redeploy but no rebuild of anything else |

**E2E-only build flag.** The build flag `NEXT_PUBLIC_E2E_LOOPBACK_ORIGINS` is turned on only by
`apps/web/playwright.pwa.config.ts`, for the production-build PWA e2e, so that build may talk to the
local Supabase stack over http loopback (T-09.2-84 otherwise keeps production on https and the hosted
host). It is inlined at build time. It must never be set on Vercel, neither on the production project
nor on `homolog`, and not in any deploy workflow or tracked env example. `pnpm guard:workflows` fails
when it appears in `deploy-api.yml`, `deploy-hml.yml` or a Vercel config, or when a `.env.example` or
this file gives it a value.

No `SITE_URL` anywhere: every absolute URL, including the password-recovery `redirect_to`, is derived
from the request origin (D-22). Only publishable keys ever reach Vercel — the service key lives in
Secret Manager only.

**Password-recovery origin (WR-09).** `apps/web/app/(auth)/esqueci-senha/actions.ts` builds the
`redirect_to` from `X-Forwarded-Host`/`Host`, but honours it only when `proxy.ts` classified the host
as a registered tenant domain or as `PLATFORM_HOST` (plus `localhost`/`*.localhost` outside
production). Any other host — a `*.vercel.app` preview alias included — sends no e-mail (the browser
still gets the constant answer). The hosted project's `[auth] additional_redirect_urls` is the second,
independent guard and must therefore be an **explicit per-domain list**
(`https://comunidade.cliente.com.br/auth/confirm**`, `https://app.seusistema.com/auth/confirm**`, …),
never a wildcard host such as `https://**`. Since 02-09 (D-34) the per-domain
`https://<host>/auth/confirm**` entries are **added by the API when a custom domain verifies and
removed when it is detached** (`AUTH_ALLOW_LIST=supabase`, Management API `PATCH …/config/auth`
`uri_allow_list`, one entry per host, never a wildcard); the platform host entry
(`https://rede-social-woad.vercel.app/auth/confirm**`) lives in `config.toml` under
`[remotes.production.auth]`. The list must still be **reviewed after every `supabase config push`**:
a push re-applies `[auth] additional_redirect_urls` from `config.toml` and can drop the runtime
entries.
The worker reconciles every verified host's entry at boot (`reconcileAuthAllowList`, quick
261012-s0v), so a deploy (config push → new worker revision) self-heals the list; `"Verificar agora"`
remains the manual path for a single host, and a push that is NOT followed by a worker deploy still
needs it (or a worker restart).

**Sign-up confirmation link (quick 261012-s0v).** The Send Email Hook re-homes a `site_url`-fallback
`signup` link (a hostless `redirect_to` for an identity with exactly one membership) onto that
tenant's VERIFIED primary host as `/auth/confirm?next=/inicio`, and `apps/web/proxy.ts` forwards a
stray `/?token_hash=…&type=…` link to `/auth/confirm`, so a missing allow-list entry no longer strands
a new member — it only costs the branded-host guarantee until the entry is back.

## Vercel project — `homolog`

Project `rede-social-hml`, team `n1-tecnologia`, the same Git repository, Root Directory `apps/web`,
Build Command `turbo build`, functions region `gru1`, **Production Branch `homolog`**. It uses the same
committed `apps/web/vercel.json`, so the Ignored Build Step is `bash ../../scripts/vercel-ignore.sh`.

| Variable | Environments | Value |
|---|---|---|
| `DEPLOY_ENV` | Production **and** Preview **and** Development | `homolog`. Preview matters: every other branch arrives on this project as a Preview, and this is how the script skips it |
| `NEXT_PUBLIC_SUPABASE_URL` | Production | the hml Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Production | the hml project's publishable key |
| `API_URL` | Production | `https://api-221367067304.southamerica-east1.run.app` (the hml `api` Cloud Run URL) |
| `PLATFORM_HOST` | Production | `rede-social-hml.vercel.app` (same value as the `homolog` GitHub variable) |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY` | Production | the PUBLIC half of the hml VAPID pair (same value as `vapid-public-key-hml`), set before the first build |

`scripts/vercel-ignore.sh` (exit 0 = skip, "build check" = run `npx turbo-ignore`, which compares against the last deployment and builds when there is none
and pass its exit code through):

| `DEPLOY_ENV` | ref `homolog` | any other ref (or none) |
|---|---|---|
| `homolog` | build check | skip |
| `production` | skip | build check |
| unset or empty | skip — except with `VERCEL_ENV=production`: a warning, then build check (the belt: only the project whose Production Branch is `homolog` can produce that combination) | build check (production previews and CLI deploys as before) |
| anything else | skip, with an error naming the value (fails closed) | skip, with an error naming the value |

**Preview guard (2026-10-06):** before any "build check" of a Preview (`VERCEL_ENV=preview`), the
script also requires the variables `apps/web/lib/env.ts` validates at build time (`API_URL`,
`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`). A Preview missing any of them
could only fail that validation, so it is skipped and the log names the missing variables (never a
value). This is what a feature branch meets on the hml project while `DEPLOY_ENV` is missing from its
Preview environment: a **Canceled** preview instead of a failed one. Production builds never go
through the guard. Setting `DEPLOY_ENV=homolog` on Preview, as the table above asks, still makes the
hml project skip every other branch before the guard is reached.

Every run prints one `vercel-ignore: DEPLOY_ENV=… ref=… VERCEL_ENV=… -> build check|skip` line in
the build log; check it on the first deploy. Skipped builds show as **Canceled** in the dashboard and
still count toward the deployment quota.

## Workload Identity branch restriction (isolation guard)

The real isolation guard is each Workload Identity provider's attribute condition, not the YAML:

- production: project `api-dere-social`, pool `github`, provider `repo`, condition
  `assertion.repository == 'n1-tecnologia/rede-social' && assertion.ref == 'refs/heads/master'`;
- hml: project `rede-social-hml`, pool `github`, provider `repo`, condition
  `assertion.repository == 'n1-tecnologia/rede-social' && assertion.ref == 'refs/heads/homolog'`.

Why it holds: a run on `homolog` that falls back to the production variables still presents
`ref=refs/heads/homolog` in its OIDC token, so the production provider refuses it whatever the
workflow says. The `deploy-hml.yml` preflight and the `homolog` environment's branch policy are
earlier, softer guards.

Read a condition with
`gcloud iam workload-identity-pools providers describe repo --workload-identity-pool=github --location=global --project=<project> --format='value(attributeCondition)'`
and set it with
`gcloud iam workload-identity-pools providers update-oidc repo --workload-identity-pool=github --location=global --project=<project> --attribute-condition="<condition>"`.

Recorded 2026-10-02: the production provider was created (2026-09-28) with only
`assertion.repository=='n1-tecnologia/rede-social'` — no branch restriction. The hml provider was
created with the `refs/heads/homolog` condition on 2026-10-02, and production was tightened to
`refs/heads/master` the same day (applied by hand; auto mode refuses production IaC changes).

## hml provisioning runbook

Run in order; every `<hml-...>` value is unknown until its step. No step here is automated.

- [x] **GCP project.** Create `rede-social-hml` (done 2026-10-02, number `221367067304`), link the billing account
  `cobrancas-tech`, and record its project number as `221367067304`.
- [x] **APIs.** Enable Cloud Run, Artifact Registry, Secret Manager, IAM Service Account Credentials
  and Security Token Service (STS) on `rede-social-hml`.
- [x] **Artifact Registry.** Create the Docker repository `rede-social` in `southamerica-east1`.
- [x] **Service accounts.** `rede-social-deploy` with `roles/run.admin`,
  `roles/artifactregistry.writer`, and `roles/iam.serviceAccountUser` on the runtime SA;
  `rede-social-runtime` with `roles/secretmanager.secretAccessor`.
- [x] **Workload Identity.** Pool `github`, OIDC provider `repo` (issuer
  `https://token.actions.githubusercontent.com`) with the `refs/heads/homolog` condition from
  "Workload Identity branch restriction (isolation guard)", and a `roles/iam.workloadIdentityUser`
  binding for the repository principal on `rede-social-deploy`. Then read the production provider's
  condition, record it in that section, and make sure it is restricted to `refs/heads/master`.
- [ ] **Supabase project.** Create the hml project; record its ref (`<hml-supabase-ref>`), region
  (`<hml-supabase-region>`) and pooler host. Check the organisation's Free-plan allowance of active
  projects first. Use the same auth signing-key setup as production (asymmetric ES256 keys).
- [ ] **Realtime.** Turn public access off on the hml project (`private_only`), as in
  "Phase 7 release", step 4.
- [ ] **Data API.** After the first isolated deploy-hml.yml run (migrations, then config push), check that Exposed schemas on the hml project lists only data_api_closed and Extra search path only extensions, then run the curl proof of "Data API exposure (quick 261009-8fz)" against the hml URL. The [remotes.homolog] table must not carry an api table that lists public.
- [ ] **`[remotes.homolog]` in `supabase/config.toml`**, in its own commit once the ref is known:
  `project_id = "<hml-supabase-ref>"`; `[remotes.homolog.auth]` with
  `site_url = "https://rede-social-hml.vercel.app"` and one explicit
  `additional_redirect_urls = ["https://rede-social-hml.vercel.app/auth/confirm**"]` entry;
  `[remotes.homolog.auth.email]` `otp_expiry = 86400`; `[remotes.homolog.auth.hook.send_email]`
  `enabled = true`,
  `uri = "https://api-221367067304.southamerica-east1.run.app/v1/hooks/auth/send-email"`
  (the Cloud Run URL is derivable from the project number) and
  `secrets = "env(SEND_EMAIL_HOOK_SECRETS)"`; and, if hml stays on the Free plan, the same
  `[remotes.homolog.auth.email.template.recovery]` pin production uses. The `deploy-hml.yml` preflight
  blocks every deploy until this block exists with the hml ref.
- [ ] **Mux.** Environment "HML": an access token pair, a signing key (store the private key
  base64-encoded), a webhook to `https://api-221367067304.southamerica-east1.run.app/v1/webhooks/mux` subscribed to `video.asset.ready`,
  `video.asset.errored` and `video.upload.errored`, and the default playback policy `signed`.
- [ ] **VAPID.** Generate a new pair with `npx web-push generate-vapid-keys`; never reuse
  production's.
- [ ] **Resend.** Create an hml API key on the verified domain `n1marketingdigital.com.br`.
- [x] **Secret Manager.** (created empty 2026-10-02; values still to add) Create the 14 secrets of "GCP Secret Manager secrets — `homolog`" in
  `rede-social-hml`.
- [x] **GitHub environment `homolog`.** (2026-10-02: variables + branch policy; secrets pending) Its variables and secrets (the two `homolog` sections above),
  Deployment branches limited to `homolog`, no required reviewer.
- [ ] **Branch.** Create `homolog` from `master` and push it.
- [ ] **Vercel project.** Create `rede-social-hml` with the settings and variables of
  "Vercel project — `homolog`", including `DEPLOY_ENV=homolog` on all three environments.
- [ ] **First deploy checks.** `deploy-hml.yml` is green, deep health check included; the hml Vercel
  build log shows `vercel-ignore: DEPLOY_ENV=homolog ref=homolog`; the production Vercel project's
  deployment for the same push shows `skip`. If the hml log shows `DEPLOY_ENV=unset`, the belt still
  builds `homolog`, but fix the variable's environments.
- [ ] **Optional demo seed / super_admin (by hand).** From a clean checkout, export only hml values:
  `DATABASE_URL` (the `api-database-url-hml` value), `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`,
  `SEED_PASSWORD`, `SUPER_ADMIN_EMAIL`, `SUPER_ADMIN_PASSWORD`, `PLATFORM_HOST=rede-social-hml.vercel.app`,
  `TENANT_DEMO_HOST` / `TENANT_LAB_HOST` (distinct from `PLATFORM_HOST`); then run `pnpm db:seed`.
  Variables in the environment win over `apps/api/.env.local`. Check the target ref first, and
  never run it with a production value.
- [ ] **Phase 09.2 prerequisites (2026-10-23).** Create `platform-master-keys-hml`,
  `migration-database-url-hml` and `resend-smtp-pass-hml` in `rede-social-hml` and let the hml runtime
  service account read them; define the GitHub environment variables `SUPABASE_ORG_SLUG` and
  `HML_SUPABASE=isolated` on `homolog`; let the hml deploy service account create and execute Cloud Run
  jobs (`roles/run.admin` already covers it) and, for a real preflight instead of a warning, list secret
  versions (`roles/secretmanager.viewer`). Hosted proof H5 starts here.
- [ ] **Placeholders.** Replace every `<hml-...>` placeholder in this file with the real value, and
  date the change.

## Custom domains (TENANT-07, D-34)

A tenant's host is attached from the platform panel; the API registers it with the hosting
provider through an env-selected adapter, stores it **unverified** with the DNS records the customer
must create, and the `kernel.domain-verify` pg-boss job (in the **worker** service) re-checks it
every ~10 minutes for up to 7 days. Only a verified host resolves (D-36); the verified transition
adds the host to the Supabase Auth redirect allow-list and sends the pending first-admin invite.
Locally and in CI both adapters are the fail-safe **local** implementations (`fake` / `local`,
the kernel env defaults) — nothing here is needed to develop or test. Locally and in CI the flow
runs against `DOMAIN_PROVIDER=fake` (`apps/web/e2e/phase2-smoke.spec.ts`,
`platform-domains.spec.ts`); aliases 308 to the primary (D-35) and only verified hosts resolve
(D-36). The real-provider proof is the runbook item "Attach a real customer domain end-to-end"
below (Phase 01.1).

Variables read by the **`api` and `worker`** Cloud Run services (both run the same image; the
worker runs the poller, the API answers "Verificar agora"):

| Variable | staging (not provisioned) | production | Source |
|---|---|---|---|
| `DOMAIN_PROVIDER` | `fake` (Preview deployments carry no customer domains) | `vercel` | `deploy-api.yml` `env_vars` on both services |
| `VERCEL_TOKEN` | — | Secret Manager `vercel-token-prod` | Vercel → Team Settings → Tokens (team-scoped token); `deploy-api.yml` mounts it on both services |
| `VERCEL_PROJECT_ID` | — | `prj_oPNJ2NKXw4j2RkAN4gtC8vbmqyZa` (production project of `apps/web`, NOT the hml project) | `deploy-api.yml` `env_vars` on both services |
| `VERCEL_TEAM_ID` | — | `team_Nf4Qex49TkN0pmqTt4iuKNGU` (team `n1-tecnologia`) | `deploy-api.yml` `env_vars` on both services |
| `AUTH_ALLOW_LIST` | `local` | `supabase` | `deploy-api.yml` `env_vars` on both services |
| `SUPABASE_PAT` | — | Secret Manager `supabase-pat-prod` | Supabase → Account → Access Tokens: a **dedicated** token with `auth:write` — not the CI `SUPABASE_ACCESS_TOKEN`; `deploy-api.yml` mounts it on both services |
| `SUPABASE_PROJECT_REF` | — | `qjjhtduxquvlfppybpqq` (project `rede-social`) | same value as the GitHub secret `SUPABASE_PROJECT_ID`; `deploy-api.yml` `env_vars` on both services |
| `PLATFORM_HOST` | staging platform host | `rede-social-woad.vercel.app` | now also read by the API so an attach of the platform host is refused (`400 { host: "platform_host" }`) |

`assertProductionEnv()` (kernel `env.ts`) refuses `DOMAIN_PROVIDER=vercel` / `AUTH_ALLOW_LIST=supabase`
without their credentials at boot, so a half-configured revision fails its startup probe instead of
failing the first attach. The adapters call only the documented project-level endpoints (add / status
/ config / verify / detach) — the platform never writes the customer's DNS, buys a domain or deletes
one at the Vercel account level (`.planning/phases/02-…/COVERAGE.md`).

**Production wiring (quick 261021-eks, 2026-10-21).** `deploy-api.yml` sets the five variables above and
mounts the two secrets on both `api` and `worker`. The ids are literals, like `PLATFORM_HOST` and
`API_PUBLIC_URL`, whereas `deploy-hml.yml` reads them from the `homolog` GitHub environment variables and
its preflight refuses production's Vercel project id. Before this change the workflow set none of them,
so production ran the `fake` adapter (the kernel default): a domain added in the production panel showed
`CNAME -> fake.rede-social-dns.test` and "Verificar agora" verified it with no real DNS and nothing
attached to Vercel. Any domain row created while production was on `fake` holds fake records: remove it in
the platform panel (Remover) and add it again after the deploy.

Prerequisites BEFORE the push: both secrets exist in `api-dere-social` and the runtime service account has
`roles/secretmanager.secretAccessor` on them (developer-run, neither prints a secret value):
`gcloud secrets describe vercel-token-prod --project=api-dere-social` (and the same for `supabase-pat-prod`),
then `gcloud secrets add-iam-policy-binding vercel-token-prod --member=serviceAccount:<RUNTIME_SA> --role=roles/secretmanager.secretAccessor --project=api-dere-social`
(and the same for `supabase-pat-prod`). The Supabase PAT must be a dedicated token with access to the
project in `SUPABASE_PROJECT_REF`, not the CI `SUPABASE_ACCESS_TOKEN`. Why: `assertProductionEnv()`
refuses to boot without them and Cloud Run fails a revision whose secret is missing; in `deploy-api.yml`
that failure lands after the migrations and the auth configuration are applied (the older revision keeps
serving, the worker is not deployed). `deploy-cloudrun` merges `env_vars` and `secrets` into the live
service by default, so values set by hand survive, and the worker now reconciles the per-domain auth
allow-list entries through the Management API at every boot. A push that touches `deploy-api.yml`
triggers `Deploy API`, so the `production` environment's reviewer approval must wait until the secrets
are confirmed.

## Video (MEDIA-03, D-43/D-44)

Video is reached through the `VideoProvider` seam (`packages/core/server/media/video/`), which has
two implementations selected by `VIDEO_PROVIDER`. **`fake` is the default everywhere and the only
thing that has ever run**: it mints its direct-upload target in the private `media` bucket and
simulates transcoding with a deferred `kernel.media-provider-event` job, so no automated run — local,
CI or a Preview deployment — can ingest into a real Mux account and accumulate stored minutes. The
documented cheaper alternative (Cloudflare Stream) would be a new file next to `mux.ts`, not a
rewrite.

Variables read by the **`api` and `worker`** Cloud Run services (both run the same image; the API
answers the webhook and mints upload targets, the worker applies the events):

| Variable | staging (not provisioned) | production | Source |
|---|---|---|---|
| `VIDEO_PROVIDER` | `fake` | `mux` (only after the runbook item below) | plain env |
| `MUX_TOKEN_ID` | — | Secret Manager `mux-token-id-prod` | Mux → Settings → Access Tokens (Video read+write) |
| `MUX_TOKEN_SECRET` | — | Secret Manager `mux-token-secret-prod` | shown ONCE at token creation |
| `MUX_SIGNING_KEY_ID` | — | Secret Manager `mux-signing-key-id-prod` | Mux → Settings → Signing Keys |
| `MUX_SIGNING_KEY_PRIVATE` | — | Secret Manager `mux-signing-key-private-prod` | the signing key's private key, **base64-encoded** |
| `MUX_WEBHOOK_SECRET` | — | Secret Manager `mux-webhook-secret-prod` | Mux → Settings → Webhooks → the endpoint's signing secret |

`assertProductionEnv()` (kernel `env.ts`) refuses `VIDEO_PROVIDER=mux` without **all five** at boot,
so a half-configured revision fails its startup probe instead of handing out upload URLs it can
never confirm. `FAKE_VIDEO_WEBHOOK_SECRET` is a local-stack-only override for the fake's own HMAC and
belongs in no hosted environment. Only publishable keys ever reach Vercel — nothing about Mux does.

`POST /v1/webhooks/mux` is **unauthenticated by design**: the provider's HMAC signature over the raw
body is its authentication (5-minute tolerance, timing-safe compare). Do not put an IAM or IAP guard
in front of it; do rotate `MUX_WEBHOOK_SECRET` together with the endpoint in the Mux dashboard.

**Phase 01.1 runbook — provision Mux (NOT DONE; no Mux account exists yet).** Until every step below
has run, `VIDEO_PROVIDER` stays `fake`, every automated proof runs against the fake, and **the real
transcode and the real-device HLS playback are known-blocked UAT lines** — the honest analogue of
Phase 2's four blocked items. Steps:

1. Create the Mux account and confirm the published pay-as-you-go rates still match the Phase 3
   cost model (`video_quality: 'basic'` ⇒ free encoding; the first 100,000 delivery minutes per
   month free; storage ≈ USD 0.0028/min/month at 1080p). Assumption A6 — a Brazilian account with no
   negotiated contract — is verified HERE, at account creation.
2. Settings → Access Tokens → create an **API access token pair** with Mux Video read+write. Store
   the id and the secret as `mux-token-id-prod` / `mux-token-secret-prod`.
3. Settings → Signing Keys → create a **signing key**. Store the key id as
   `mux-signing-key-id-prod` and the private key **base64-encoded** as
   `mux-signing-key-private-prod` (`base64 -i private.pem`).
4. Settings → Webhooks → create an endpoint pointing at `https://<api host>/v1/webhooks/mux`,
   subscribed to `video.asset.ready`, `video.asset.errored` and `video.upload.errored`. Copy its
   signing secret into `mux-webhook-secret-prod`.
5. Confirm the environment's **default playback policy is `signed`** (D-44). Every asset is created
   with `playback_policies: ['signed']` regardless, but a public default is a trap for anything
   created outside this codebase.
6. Set `VIDEO_PROVIDER=mux` on `api` and `worker` and redeploy. A missing secret fails the startup
   probe rather than the first upload.
7. Close the two blocked UAT lines: (a) an `admin_tenant` uploads a real phone-recorded video and it
   reaches `ready` with a playback id; (b) it plays on a real iOS Safari and a real Android Chrome.
   Record the outcome here, including whether Mux's `test: true` assets (which this codebase sets
   outside production) behaved as documented — watermarked, 10 seconds, deleted after 24 h.

## Phase 3 runtime state (media & member profiles, 03-01 … 03-08)

Phase 3 creates state **outside git**. Everything below is applied by `supabase db push`, so a
hosted deploy must **run `supabase db push` BEFORE the `api`/`worker` revision is rolled out** — the
bucket row, the two extensions and the profile backfill all come from migrations, and an API that
boots first answers `POST /v1/media/uploads` with a 500 against a bucket that does not exist yet.

**1. Stored data (new tables).**

| Table | Migration | Notes |
|---|---|---|
| `media_assets` | `20260921182418_media_assets.sql` | every upload of every kind; one tenant-wide `select` policy carrying `deleted_at is null`, every write through the admin lane |
| `member_profiles` | `20260921190226_member_profiles.sql` | one row per membership; created going forward by the `member_profiles_from_membership` trigger and **backfilled for existing memberships by `20260921190227_member_profiles_search.sql`**. The backfill is `on conflict (membership_id) do nothing`, so re-applying it is harmless |
| `media_provider_events` | `20260922020438_media_provider_events.sql` | the webhook replay defence, keyed by the PROVIDER's event id. No `tenant_id`, RLS with **zero policies** — admin lane only |

**2. Live service configuration (not in the database schema).**

- **The private `media` Storage bucket.** Local comes from `[storage.buckets.media]` in
  `supabase/config.toml`; hosted comes from `supabase/migrations/20260921182426_media_bucket.sql`
  (widened for the fake provider's two video mimes by `20260922020621_media_bucket_video.sql`).
  **The two must agree**: the API's 413 threshold and its accepted mime list are pinned to the
  bucket's own `file_size_limit` (50 MiB) and `allowed_mime_types` (exactly the `MEDIA_LIMITS` union
  in `@rede-social/contracts/media`), and `supabase/tests/070-media-bucket.sql` pins that set so neither a
  widening nor a narrowing passes silently. `supabase config push` does **not** create buckets.
- **The `unaccent` and `pg_trgm` extensions**, created into schema `extensions` by
  `20260921190227_member_profiles_search.sql` together with the `app.imm_unaccent(text)` IMMUTABLE
  wrapper and the GIN trigram index behind the directory's accent-insensitive search. Without them
  `GET /v1/members?q=…` cannot be planned at all.

**3. Secrets.** The five Mux entries plus the `VIDEO_PROVIDER` selector — see
[Video (MEDIA-03)](#video-media-03-d-43d-44) above. `VIDEO_PROVIDER` defaults to `fake` and
`assertProductionEnv()` refuses a `mux` selection missing any of the five at boot, so a
half-configured revision fails its startup probe instead of handing out upload URLs it cannot
confirm.

**4. OS-registered state: none.** Phase 3 introduces **no scheduler, no cron and no new service**.
Its three background jobs — `kernel.media-derive-variants` (03-01),
`kernel.media-provider-event` (03-06) and `kernel.media-sweep-orphans` (03-08) — all run in the
existing `ROLE=worker` Cloud Run service. The sweeper paces itself with a deferred `startAfter`
re-arm under a constant `singletonKey`, the `kernel.domain-verify` pattern; `boss.schedule()` stays
unused. The worker arms it once at start, and every run queues the next one an hour later, so
restarting the worker is the only operational action it ever needs.

### Phase 3's known-blocked verifications (Phase 01.1)

Two checks could not be closed in Phase 3 and are recorded as **blocked, not passed** — the honest
analogue of Phase 2's four blocked items ("UAT partial — 9/13 passed, 4 blocked on Phase 01.1").
`apps/web/e2e/phase3-smoke.spec.ts` annotates both in its own run output as well.

| # | Blocked verification | Why it cannot be closed here | How to close it |
|---|---|---|---|
| 1 | **Real-device HLS playback** | Playwright bundles Chromium, which cannot stand in for iOS Safari's HLS stack — the same class of finding as 02-11's standalone-install check. The local fake also mints non-JWT thumbnail tokens, so `@mux/mux-player` never derives a poster and only the no-poster branch is ever exercised (broken-windows 14). | After step 6 of the Mux runbook: as `admin_tenant`, upload a phone-recorded HEVC video, confirm the "Processando" placeholder, then confirm playback **with a thumbnail** on a real iPhone (Safari) and a real Android device (Chrome). |
| 2 | **A real Mux transcode** | No Mux account and no GCP Secret Manager exist yet (Phase 01.1 is deferred to the end of the milestone), so every automated proof in Phase 3 runs against `VIDEO_PROVIDER=fake`. The Mux adapter is written and typed but has never run against a real account (broken-windows 12). | Run the seven-step Mux runbook above, set `VIDEO_PROVIDER=mux`, and upload one real video end to end: `video.asset.ready` must land on `POST /v1/webhooks/mux` and flip the row to `ready` with a `playback_id`. |

**Video vendor pricing — the STATE blocker "[Phase 3]: Video vendor pricing is LOW confidence" is
CLOSED by published figures** (RESEARCH R-01): Mux encoding is free at `video_quality: 'basic'`, the
first **100,000** delivery minutes per month are free, and storage is about USD **0.0028**/min/month
at 1080p — so a 300-minute pilot library costs roughly **USD 1/month**, against **Cloudflare
Stream's USD 5/month floor** (USD 5 per 1,000 minutes stored). Mux is therefore the pilot choice and
Cloudflare Stream stays the documented alternative behind the same seam. Assumption **A6** flags
these as *published* rates for a Brazilian account with no negotiated contract: **re-verify them in
the dashboard at account creation** (step 1 of the runbook).

## Supabase hosted auth settings (Phase 2)

**Email OTP Expiration = 86400** (24 h) on the hosted project — Dashboard → Authentication →
Emails, or `[remotes.production.auth.email] otp_expiry = 86400`, committed in `supabase/config.toml`
on 2026-09-28 and applied by the next `supabase config push` — so a first `admin_tenant` can open
the invite link within a day of the domain verifying (02-10). The local stack keeps `otp_expiry = 3600` (`[auth.email]`), which the
e2e suite never approaches. The Send Email Hook values (secret, transport, rotation) live in
`docs/deploy/auth-mail.md`.

## Data API exposure (quick 261009-8fz)

**Why.** The API is the only data client. The browser talks to Supabase only for Auth (through the
Next.js BFF) and for read-only Realtime Broadcast, and neither uses the Data API (PostgREST
`/rest/v1` and the `/graphql/v1` route). Yet a member holds both halves of a Data API call:
`GET /api/realtime/token` gives page JavaScript the raw access token, and the publishable key ships
in the bundle. `authenticated` keeps its DML grants on `public`, because the API runs its queries as
that role, so an exposed `public` lets a member's own token reach every RLS policy without the
API's rules (CR-01 of the 08.2 review). Locally the exposure was latent: the member token carries no
top-level `tenant_id`, so only the member's own `users` row was readable. Production's claims were
not observed. A future claim hook would turn it into a write path, which is why the surface is
closed rather than patched table by table.

**What changed in the repo.** The migration `20261009111139_data_api_closed_schema.sql` creates
`data_api_closed` with no objects and no grants (no USAGE grant was needed: PostgREST boots and
refuses cleanly without one). The `[api]` block of `supabase/config.toml` now reads
`schemas = ["data_api_closed"]` and `extra_search_path = ["extensions"]`. The regression test
`apps/api/tests/integration/data-api-not-exposed.test.ts` runs in `pnpm test:integration`, and
therefore in CI; it pins the `[api]` block, the absence of `public` in any `[remotes.*.api]` table,
the empty grant-less schema, and a refusal for every method, profile, RPC and GraphQL call. Two
config-only variants were rejected after probing:

- `schemas = []`: PostgREST treats an empty list as unset and falls back to serving `public`.
- `enabled = false`: Kong keeps its `/rest/v1` and `/graphql/v1` routes and proxies them to a
  missing upstream; on networks with a wildcard DNS search domain the request leaves the machine
  and hangs.

**How the deploy carries it, and the order.** In `deploy-api.yml`, the step "Migrations (roles
included)" (`supabase db push --include-roles`) runs before "Push auth configuration"
(`supabase config push`), in the same job; a failed migration stops the job before config push.
config push also applies the `[api]` block, because there is no `[remotes.production.api]`
override, so the next production deploy creates the schema first and then sets Exposed schemas to
`data_api_closed` and the extra search path to `extensions`. The migration must be applied before
the config push, the normal migration-then-API order. Measured locally with the schema missing,
PostgREST fails closed: every `/rest/v1` call (default profile or `Accept-Profile: public`) answers
503 `PGRST002` "Could not query the database for the schema cache. Retrying." in about 10 ms, and
nothing in `public` is served. Once the schema exists it recovers on its own at the next retry (the
retry backoff reached 32 s locally), with no restart. Never add a `[remotes.<env>.api]` table that
lists `public`; the regression test fails on it. That config push applies `[api]` on this plan
cannot be observed without a hosted call, which is why step 2 below checks the dashboard after the
deploy. `deploy-hml.yml` skips both steps while `HML_SUPABASE=shared-with-production`; in isolated
mode it runs them in the same order.

**Steps for the developer, by hand.** No workflow and no agent performs them.

1. **Before the next production deploy**, run the curl proof (step 3) against production and record
   the answers here. They are expected to show `public` still exposed: 401 with code `42501`, or 200
   with an empty array.
2. **After the next `deploy-api.yml` run succeeds**, open the dashboard for project `rede-social`
   (ref `qjjhtduxquvlfppybpqq`) → Project Settings → Data API (or Integrations → Data API →
   Settings). Check that Exposed schemas lists only `data_api_closed` and Extra search path lists
   only `extensions`. If `public` or `graphql_public` is still listed, config push did not carry
   `[api]`: set the same values by hand (the schema exists after the migration step) and record
   here that config push did not apply them.
3. **Curl proof with the publishable key only.** It is the value the browser already has; use no
   service key and no member token, and `limit=0` reads no data. Export `SUPABASE_URL` and
   `SUPABASE_PUBLISHABLE_KEY` with the target project's values in your shell (never pasted inline),
   then run:

   ```bash
   curl -sS -i "$SUPABASE_URL/rest/v1/communities?select=id&limit=0" \
     -H "apikey: $SUPABASE_PUBLISHABLE_KEY"
   curl -sS -i "$SUPABASE_URL/rest/v1/communities?select=id&limit=0" \
     -H "apikey: $SUPABASE_PUBLISHABLE_KEY" -H "Accept-Profile: public"
   curl -sS -i -X POST "$SUPABASE_URL/graphql/v1" \
     -H "apikey: $SUPABASE_PUBLISHABLE_KEY" -H 'content-type: application/json' \
     -d '{"query":"{ __typename }"}'
   ```

   Expected after the change (the shapes pinned locally): the first answers 404 `PGRST205`
   "Could not find the table 'data_api_closed.communities' in the schema cache"; the second and the
   third answer 406 `PGRST106` ("Invalid schema: public" / "Invalid schema: graphql_public") with
   the hint "Only the following schemas are exposed: data_api_closed". A 503 `PGRST002` means the
   schema is missing (the migration did not run). Record the observed hosted status and body here,
   with the date.
4. **Smoke on a tenant host:** log in and see the bell or the support chat update live. Realtime and
   Auth do not use the Data API.
5. **hml.** While `HML_SUPABASE=shared-with-production`, steps 1-4 already cover hml (same
   project). When hml becomes isolated, follow the "Data API" item of the hml provisioning runbook.

**Rollback.** Restore the previous `[api]` values in `supabase/config.toml`
(`schemas = ["public", "graphql_public"]`, `extra_search_path = ["public", "extensions"]`) and
deploy; config push re-applies them. Changing only the dashboard is undone by the next deploy. The
empty schema can stay, since it is harmless; migrations are forward-only, so never edit the applied
one. Nothing in the app depends on the Data API.

## Storage buckets

The private `media` bucket (03-01) accepts `image/jpeg`, `image/png`, `image/webp`,
`application/pdf`, `video/mp4` and `video/quicktime` — exactly the union of `MEDIA_LIMITS` in
`@rede-social/contracts/media`, pinned as a set by `supabase/tests/070-media-bucket.sql`. The two video
entries exist for `VIDEO_PROVIDER=fake`, which stores its bytes there; with `VIDEO_PROVIDER=mux` the
vendor owns the object and nothing mints a Storage URL for a video at all. The bucket stays PRIVATE,
caps files at 50 MiB and carries zero `storage.objects` policies.

**08.3 release (D-410, COURSE-07).** The hosted `media` bucket's allow-list is widened by
`supabase/migrations/20261013214735_media_bucket_office.sql` to the four office document mimes of
`ATTACHMENT_MIMES` (`application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`,
`application/vnd.ms-excel`, `application/vnd.openxmlformats-officedocument.presentationml.presentation`,
`application/vnd.ms-powerpoint`) so lesson materials — and, with them, the feed's attachments — may
be spreadsheets and slide decks as well as PDFs and images. The migration ships with the 08.3
release, is expand-only (an `update storage.buckets set allowed_mime_types`, nothing removed) and a
no-op for every existing object; the local list in `supabase/config.toml` matches it value for value
and `070-media-bucket.sql` pins the eleven-value set. The 50 MiB per-file cap is unchanged — it is
now also `MEDIA_LIMITS.file.attachment.maxBytes` (was 25 MiB for PDFs). As for every 08.2/08.3
migration, apply it before the API that accepts the new mimes.

`[storage.buckets.branding]` in `supabase/config.toml` applies to the **local stack only**
(`supabase start`). Hosted projects get the public `branding` bucket (2 MiB cap, image MIME
allow-list) from `supabase/migrations/20260917021738_branding_bucket.sql`, applied by
`supabase db push` like every other migration — there is no dashboard step, and `supabase config
push` does **not** create buckets (02-13). Object keys are `<tenant_id>/branding/…`; the derived
icon set lives under `<tenant_id>/branding/icons/<iconVersion>/`.

## Phase 2 verification

**Local exit gate — `pnpm verify` (~15–20 min, one shot).** Runs, in this order, exactly what CI
runs (`.github/workflows/ci.yml`, called as `checks` by `deploy-api.yml` and `deploy-hml.yml`, D-12;
see `docs/deploy/ci.md`). `pnpm verify` runs the whole e2e locally; CI runs only the affected specs:

1. `pnpm lint` — Biome on every package + `scripts/check-ui-literals.sh` (no hex literal, legacy
   brand class or pt-BR literal in TSX; catalog files valid — UI-03, PWA-03);
2. `pnpm turbo typecheck build test` — TypeScript, `next build`, unit suites;
3. `pnpm check:static-routes` — the build-output gate (below);
4. `pnpm boundaries` / `pnpm boundaries:negative` / `pnpm guard:lanes`;
5. `pnpm supabase test db` — pgTAP (RLS, tenant isolation);
6. `pnpm test:integration` — the API integration suite (needs the running API on :8787 or starts
   its own listener);
7. `pnpm spike:supavisor`;
8. `pnpm e2e` — Playwright against the dev servers on `mobile-chromium` (iPhone 14),
   `pixel-chromium` (Pixel 7; only `branding.spec.ts` and `phase2-smoke.spec.ts`) and
   `desktop-chromium`;
9. `pnpm --filter @rede-social/web e2e:pwa` — 02-11's suite against a **production build** on :3100
   (manifest per tenant, service worker, offline fallback, `display-mode` mirror).

**Smoke only — `pnpm verify:smoke` (~10 min).** `branding.spec.ts` (criterion 1 on the seed
tenants), `phase2-smoke.spec.ts` (criteria 2 and 4 on a panel-provisioned throwaway tenant:
create → attach + verify → invite mail → served brand → Marca rebrand through the worker → member
shell → alias 308 → suspend/reactivate → module toggle → branded recovery mail), `invite.spec.ts`,
`recovery.spec.ts`, then the `@tracer` half of the PWA suite. Use it after a change that touches
branding, the panel, the proxy or the mail path; `pnpm verify` before a phase seals or a PR opens.
Never filter Playwright through `pnpm e2e -- <spec>` — pnpm forwards the `--` and Playwright then
runs the whole suite; the scripts call `pnpm --filter @rede-social/web exec playwright test <spec>`.

**Prerequisites.** `pnpm supabase start` (pinned CLI, Docker), `pnpm db:reset`,
`bash scripts/local-env.sh --write` (writes `apps/api/.env.local` and `apps/web/.env.local` with
`MAIL_TRANSPORT=local`, `DOMAIN_PROVIDER=fake`, `AUTH_ALLOW_LIST=local`), `pnpm db:seed` (also
derives the seed tenants' icon sets), Chromium via
`pnpm --filter @rede-social/web exec playwright install chromium`. The smoke spawns its own
`ROLE=worker` on :8790 for icon derivation and stops it afterwards; a running one is reused. Mail
is read from Mailpit (`http://127.0.0.1:54324`). Expect ~60 s waits inside the smoke: the web
host cache (`apps/web/lib/tenant-host.ts`, 60 s TTL) is what a brand or status change has to
outlive before the served HTML follows; the spec polls and annotates the observed delay.

**Build-output gate — `scripts/check-static-routes.sh`** (`pnpm check:static-routes`, after
`pnpm --filter @rede-social/web build`). Reads `apps/web/.next/prerender-manifest.json` and
`app-path-routes-manifest.json`: every authenticated or host-branded route (`(app)/`, `(auth)/`,
`(platform)/`, `/m/[slug]/manifest.webmanifest`, `/~offline`) must be dynamic; the only static
output allowed is Next's `/_*` internals and `/serwist/*` (02-11 prerenders the service-worker
script). Exit 2 = no build output (never a pass by absence); exit 1 = offenders printed. A failure
means a layout or page stopped reading a request-time API (`cookies()` / `headers()`) or gained a
static export — restore the per-request read; never add the path to the allow-list. A required key
that disappears (`route moved or renamed — update REQUIRED_KEYS`) is also a failure.

**Manual checks (not automatable).**

| Check | Requirement | Why manual | Steps |
|---|---|---|---|
| App installs and runs in standalone mode on a real iOS Safari and a real Android Chrome device | PWA-01 | Playwright cannot install a PWA and the bundled Chromium ignores `display-mode` emulation (`pwa.spec.ts` skips that half with an annotation); installability needs an HTTPS origin, i.e. the hosted environment from Phase 01.1 | Open the tenant host on the device over HTTPS → "Adicionar à Tela de Início" (iOS: Compartilhar → Adicionar à Tela de Início; Android Chrome: install prompt) → launch → no browser chrome, the tenant's icon and name; `document.documentElement.dataset.displayMode === 'standalone'` |
| Design approval of the prototype-less screens | UI-04 (D-33) | Human design review | Recorded in `.planning/sketches/001-phase-02-designed-screens/README.md` (`approved: true`, provisional, 2026-09-16); the designer's follow-up review stays open |

**Hosted proofs deferred to the Phase 01.1 runbook.**

- Custom domain end-to-end with `DOMAIN_PROVIDER=vercel` + `AUTH_ALLOW_LIST=supabase` — the
  runbook item "Attach a real customer domain end-to-end" under `## Runbook`.
- Send Email Hook against Resend with `MAIL_TRANSPORT=resend` — `docs/deploy/auth-mail.md`
  ("Hosted values — Phase 01.1 runbook items").
- `scripts/check-static-routes.sh` against a Vercel build (`vercel build` locally, then
  `NEXT_DIR=apps/web/.next bash scripts/check-static-routes.sh`, or the deployment's `.next`) —
  CI proves the identical `next build` on the runner; the Vercel parity run is the hosted step.
- *Not runnable as written while production-only (no staging, no seed tenants in production —
  Decisions 2026-09-28).* Staging smoke on the platform-owned seed hosts (D-24: `TENANT_DEMO_HOST` / `TENANT_LAB_HOST`) with
  `PLAYWRIGHT_BASE_URL=https://<TENANT_DEMO_HOST>` (+ `PLAYWRIGHT_API_URL` for the by-host reads):
  `branding.spec.ts`'s remote-capable tests are the ones without `isRemote` skips.
- `otp_expiry = 86400` on the hosted project — now committed as `[remotes.production.auth.email]`
  in `supabase/config.toml`; it lands with the next `supabase config push` (section above).

## Phase 7 release (notifications, Web Push, chat)

**Every step below is run by the developer, in this order, by hand.** Nothing in the repository
runs them, and no plan has run them: production is live, so the secrets, the Realtime toggle, the
push, the reminder backfill and the device run are user actions (plan 07-11). The commands never
print a secret; do not paste a key into a terminal that records history, a chat or an issue.

What ships: 11 migrations (`20260930123126_notifications.sql` … `20260930190229_chat_functions.sql`,
applied by `supabase db push` in `deploy-api.yml`), the `notifications` and `chat` modules, the
`notifications.fanout` / `notifications.push-send` / `events.reminder` / `notifications.prune`
worker jobs, and the web's bell, Notificações, Configurações push row, soft-ask card and Suporte
screens. Both modules are per-tenant flags: a tenant sees nothing until the platform panel turns
`notifications` / `chat` on for it.

1. **Generate the production VAPID pair, once, on your own machine.**
   `npx web-push generate-vapid-keys` prints a public and a private key (base64url). The private key
   goes ONLY into Secret Manager (step 2); it is never committed, never put on Vercel and never
   shared. Keep the pair: **rotating it invalidates every stored subscription** (a one-way door).
   After a rotation, a device whose permission is still granted re-subscribes on its next open
   (07-07's key-mismatch resync); every other device has to be turned on again by its member.
2. **Create the three secrets in Secret Manager BEFORE pushing** (project `api-dere-social`). A
   secret that `deploy-api.yml` references but that does not exist fails the deploy loudly, which is
   why this comes first.

   | Secret | Value |
   |---|---|
   | `vapid-public-key-prod` | the public key from step 1 |
   | `vapid-private-key-prod` | the private key from step 1 |
   | `vapid-subject-prod` | a `mailto:` contact (for example `mailto:suporte@n1marketingdigital.com.br`). Never `localhost`: Apple rejects it (`BadJwtToken`), and `assertProductionEnv()` refuses to boot with one |

   Create each with `printf '%s' '<value>' | gcloud secrets create <name> --data-file=- --project=api-dere-social`
   (or Security → Secret Manager → Create secret in the console, which keeps the value out of the
   shell history). Then confirm `RUNTIME_SA` (`rede-social-runtime@…`) can read them: it holds
   `roles/secretmanager.secretAccessor`; if that grant is per secret rather than project-wide, add it
   to each of the three with
   `gcloud secrets add-iam-policy-binding <name> --member=serviceAccount:<RUNTIME_SA> --role=roles/secretmanager.secretAccessor --project=api-dere-social`.
   `deploy-api.yml` mounts them as `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` on
   **both** `api` and `worker`, with `PUSH_TRANSPORT=webpush` on both (the worker sends; the API only
   enqueues, but its subscription-endpoint rule refuses the local fake push host only under
   `webpush`, and it boots the same `assertProductionEnv()`).
3. **Set `NEXT_PUBLIC_VAPID_PUBLIC_KEY` on Vercel, Production only**, to the same value as
   `vapid-public-key-prod` (Project → Settings → Environment Variables). It is inlined at build time,
   so it must exist before the build that ships Phase 7. Leave Preview unset (every push surface then
   reads "unsupported"). The private key never reaches Vercel.
4. **Turn Realtime public access off** (`private_only`). Dashboard → project `rede-social` →
   Realtime → Settings → disable "Allow public access"; or, with your own Supabase access token in
   the environment (never pasted inline),
   `curl -X PATCH "https://api.supabase.com/v1/projects/qjjhtduxquvlfppybpqq/config/realtime" -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" -H "Content-Type: application/json" -d '{"private_only": true}'`.
   Every channel the app joins and every signal the database publishes is already private (07-01,
   07-03); this closes the door on a public join of the same topic (T-07-73). There is no
   `config.toml` key for it, so it is a dashboard/Management API setting that `supabase config push`
   does not touch.
5. **Confirm the hosted access-token expiry is at most 3600 s** (Dashboard → Authentication →
   Sessions / JWT settings: "Access token expiry"). `supabase config push` in the deploy re-applies
   `[auth] jwt_expiry = 3600` from `config.toml`, so re-check it after step 7. It bounds how long a
   member blocked in the database keeps an already-open Realtime socket (signals are ids only and
   every read goes through the API, which refuses a blocked member at once; T-07-74, accepted).
6. **Check that the reshaped tables are empty in production** (read-only, Dashboard → SQL editor):
   `select (select count(*) from public.notifications) as notifications, (select count(*) from public.chat_messages) as chat_messages;`
   Both must be `0`. `20260930123126_notifications.sql` adds `dedupe_key`, `subject_type` and
   `subject_id` as `NOT NULL`, and `20260930190151_chat.sql` adds `chat_messages.author_side
   NOT NULL`, all without a default: they apply cleanly only to the empty tables no earlier release
   ever wrote. A non-zero count means stop and ask before pushing.
7. **Push `master` and deploy the API and worker BEFORE the web serves the new build.** The bootstrap
   contract gained `counters.conversationsBadge` (07-08). Since the 07 code review (A-WR-07) the web
   reads it with a default (`count`), so a web build that goes live before the API revision no
   longer breaks the signed-in pages the way the 06-01 precedent did (`deferred-items.md`); until the
   API catches up, a member's chat slot shows a count instead of the dot, and the new `/suporte` and
   `/notificacoes` routes answer their error states. A push to `master` starts BOTH pipelines at
   once, and the API one waits for `checks` (~20 min) and the `production` approval, so the Vercel
   build normally finishes first. Holding the web back is still the clean order:
   1. before pushing, in Vercel → Project → Settings → Environments → Production, turn off the
      automatic assignment of the production domains to new production deployments (Vercel's
      staged production deployments), so the push builds the web but `rede-social-woad.vercel.app`
      keeps serving the current deployment;
   2. push `master`; approve the `production` environment in GitHub Actions once `checks` and
      `build` are green; `deploy-api.yml` runs `supabase db push` (the 11 migrations), deploys
      `api`, then `worker`, then its deep health check;
   3. when the workflow is green, promote that SHA's production deployment in Vercel (Deployments →
      the deployment → Promote), then turn the automatic domain assignment back on.

   This promotes a **production** build of the same `master` SHA, built with the Production
   variables, not a Preview (see "Production is never a promoted preview" under the Production
   gate). If the web did go live first, roll it back (Vercel → Instant Rollback to the previous
   production deployment) until the API revision is serving, then promote the new one.
8. **Optional: arm the reminders of events created before this release** (07-05). Events created or
   edited after the deploy arm their own 24 h and 1 h `events.reminder` jobs; older upcoming events
   have none until this runs. From a clean checkout, with ONLY the production `DATABASE_URL` (the
   `api-database-url-prod` value: the `api_user` connection through the transaction pooler)
   exported in the shell for the duration of the command, and never printed:
   ```bash
   DATABASE_URL="$(gcloud secrets versions access latest --secret=api-database-url-prod --project=api-dere-social)" \
     pnpm exec tsx scripts/arm-event-reminders.ts --dry-run   # plans only: { projects, events, armed, skipped, failedProjects }
   DATABASE_URL="$(gcloud secrets versions access latest --secret=api-database-url-prod --project=api-dere-social)" \
     pnpm exec tsx scripts/arm-event-reminders.ts             # arms; re-running arms nothing new
   ```
   The script loads `apps/api/.env.local` for the other kernel variables, but a variable already in
   the environment wins, so the production `DATABASE_URL` above is the one it uses. **Since Phase 09.2**
   it makes one pass per ready project of the registry (an event's reminder jobs must land in the
   database where that tenant lives), prints ONE summary line, and reports a project it could not reach
   in `failedProjects` while the others still run. With every tenant on project 0 (before the moves)
   nothing else changes; once a tenant lives on its own project the command also needs that project's
   sealed credentials, so run it only where `PLATFORM_MASTER_KEYS` is available. Run it only after
   the worker from step 7 is live (it creates the `events.reminder` queue itself if the worker has
   not yet). A window already in the past is skipped, never sent late.
9. **Staff for support.** Production has no `support_tenant` user: a tenant's `admin_tenant` holds
   `chat.support` and answers from the same Suporte slot (D-223) until Phase 8's role management can
   create a `support_tenant` membership.
10. **Run the real-device test plan**, [`docs/phase-07-device-test-plan.md`](phase-07-device-test-plan.md),
    against production (a real iPhone on iOS 16.4+, a real iPad and a real Android phone), and
    record every row in the Phase 7 UAT. Until a row has run on a device it stays
    `blocked — not run`; no automated run counts for it.

### Realtime quota (Free plan)

Supabase **Free** allows **200 concurrent Realtime connections**, **100 messages/s** and **2 M
messages/month** (each broadcast counts one message sent plus one per receiving client), with no
overage billing. Sizing for a 300-member pilot with about 40 app windows open at the peak (07-RESEARCH
Pattern 4): one tenant-wide signal per publication (never one per member), personal signals for
personal notifications, and conversation + support-inbox + user signals per chat message come to
**about 600 messages a day** (about 18 k a month), **under 1 % of the quota**, with connections
around 40 of 200.

The connection hygiene is already built (07-03): **one Realtime client per window** (every channel is
multiplexed on it), **disconnected after 60 s hidden** and reconnected on refocus, with the counters
and the open thread refetched through the API on every re-join (D-240), so a dropped signal is never
a wrong number.

**Upgrade trigger:** more than about **150 simultaneous foreground windows**, or any observed
`too_many_connections` / `tenant_events` error in the Realtime logs (Dashboard → Logs → Realtime),
means moving the project to **Pro** (V2-PLAT-06: 500 connections, 500 messages/s).

## Connection budget (Pro)

Quick task 261006-fs9 sized this section for one shared database (the ~10,000-user launch, 3 tenants).
**Phase 09.2 restates it per project (D-543, D-546):** every tenant project has its own pooler, its own
Postgres and its own limits, so the budget is one calculation for a tenant project and one for the
central project, and the single global ceiling is gone. Cloud Run multiplies every pooled client by the
instance count, and Supavisor refuses clients past its per-compute limit, so the `--max-instances` flags
in `deploy-api.yml` / `deploy-hml.yml`, `DATABASE_POOL_MAX` and `PROJECT_POOL_MAX` are sized together
from this section. Every figure below was recomputed on 2026-10-23 from the values the code ships with;
none is copied from the earlier text.

**Assumption, per project:** Supabase **Pro**. On **Small** compute a project allows **400 Supavisor
(pooler) clients** and **90 Postgres connections**; **Micro** (Pro's default compute, so what a freshly
created tenant project starts on) is 200 / 60; Medium is 600 / 120. Source:
<https://supabase.com/docs/guides/platform/compute-and-disk>, re-read 2026-10-23 (the figures are the
ones read on 2026-10-06). Re-check them whenever a compute changes. A tenant project is checked against
both Micro and Small below; the **central project must stay on Small** (its table needs more than 200).

### The values the code ships with

| Setting | Value | Where it lives |
|---------|-------|----------------|
| `DATABASE_POOL_MAX` (project 0 and the platform lane, transaction pooler 6543) | 5 on `api` (default), 10 on `worker` | `packages/core/server/env.ts`, `worker` deploy env |
| `PROJECT_POOL_MAX` (one tenant project, per process, transaction pooler) | 3 | `packages/core/server/env.ts` |
| `PROJECT_POOL_CACHE_MAX` (tenant pools one process keeps open; project 0 is never counted) | 24 | same |
| `PROJECT_POOL_IDLE_S` (an idle pooled socket closes after) | 20 s (a pool also recycles a socket at 30 min) | same, `packages/core/db/project-pools.ts` |
| pg-boss polling instance (one per supervised project, session pooler 5432) | `max: 2` | `apps/api/src/worker.ts` |
| pg-boss sender (`enqueueInTx`, one per project and queue scope, lazy, kept) | `max: 1` | `packages/core/server/jobs/boss.ts` |
| `SUPERVISOR_MAX_PROJECTS` (projects one worker instance supervises, project 0 included) | 40 | `apps/api/src/env.ts` |
| DDL connection (the Job, the move tool, a bootstrap: one per project at a time) | `max: 1` | `packages/core/server/projects/ddl.ts` |
| `--max-instances` | `api` 20, `worker` 1 (hml: `api` 2, `worker` 1) | `deploy-api.yml`, `deploy-hml.yml` |

### Per-process pooler clients

**One tenant project**, as seen from one process. A process holds a pool for a tenant project only while it
serves that tenant, and an idle pool gives its sockets back after 20 s, so these are ceilings, not typical
values.

| Process | Pooled clients (up to `PROJECT_POOL_MAX`) | Sender (`enqueueInTx`, `max: 1`) | pg-boss polling instance (session pooler, `max: 2`) | Pooler clients (`Pa`, `Pw`) |
|---------|------|------|------|------|
| `api` instance | 3 | 1 | — | **4** |
| `worker` instance | 3 | 1 | 2 | **6** |

The worker's 2 session-mode clients also each hold a real Postgres backend for their lifetime.

**The central project** serves the platform lane AND project 0 as a tenant (until the last move), through
the one `DATABASE_POOL_MAX` pool, and holds the platform's own queue schema.

| Process | App pool (`DATABASE_POOL_MAX`) | Senders (project 0 tenant scope and platform scope, `max: 1` each) | pg-boss polling instances (session pooler: the platform instance and project 0's tenant instance, `max: 2` each) | Pooler clients (`Ca`, `Cw`) |
|---------|------|------|------|------|
| `api` instance | 5 | up to 2 | — | **7** |
| `worker` instance | 10 | up to 2 | 4 | **16** |

(The previous table counted 6 and 13: one API-side pg-boss, and a worker with one polling instance. The
platform queue scope of plan 09 adds a second sender and a second polling instance.)

### Formula

```
2 x (A x Pa + W x Pw) + R  <=  L          a tenant project:      Pa = 4, Pw = 6
2 x (A x Ca + W x Cw) + Rc <=  L          the central project:   Ca = 7, Cw = 16
```

- `A` = api `--max-instances`, `W` = worker `--max-instances`.
- `R` = the reserve of a tenant project, **20**: the migrate Job's DDL connection (1, plus 1 when the
  worker's `platform.migration-retry` job runs the fan-out at the same moment), a bootstrap or a move
  (1 to 2 more: the target's DDL connection and the source's read-only one), a credential check (1) and
  Studio, the SQL editor, `psql` and `pg_dump` (about 15).
- `Rc` = the reserve of the central project, **40** (**20** on Micro): everything in `R`, plus the CI's
  `supabase db push` and the `api_user` password step, `psql`, and the `spike:supavisor` run.
- `L` = the compute's pooler-client limit.
- The factor 2 covers a rollout where the old and the new revision are both alive (postgres.js keeps idle
  connections until the instance stops).
- The earlier `H` term (the hml api pointing at production's database) is gone: homolog is isolated and
  `deploy-hml.yml` refuses the shared mode, so hml has its own budget (last two rows).

| | A | W | R | L | Rollout peak | Steady state |
|---|---|---|---|---|---|---|
| **A tenant project, Small** | 20 | 1 | 20 | 400 | 2 x (20 x 4 + 1 x 6) + 20 = **192 ≤ 400** | 80 + 6 = 86 |
| A tenant project, Micro (Pro's default) | 20 | 1 | 20 | 200 | **192 ≤ 200** (8 to spare) | 86 |
| **The central project, Small** | 20 | 1 | 40 | 400 | 2 x (20 x 7 + 1 x 16) + 40 = **352 ≤ 400** | 140 + 16 = 156 |
| The central project, fallback Micro | 10 | 1 | 20 | 200 | 2 x (10 x 7 + 1 x 16) + 20 = **192 ≤ 200** | 70 + 16 = 86 |
| hml, a tenant project | 2 | 1 | 20 | 200 | 2 x (2 x 4 + 1 x 6) + 20 = **48 ≤ 200** | 14 |
| hml, the central project | 2 | 1 | 20 | 200 | 2 x (2 x 7 + 1 x 16) + 20 = **80 ≤ 200** | 30 |

The arithmetic holds with the current values, so **neither deploy workflow changes** for the budget. The
tenant-project rows assume every one of the 20 api instances is serving that one tenant at the same time;
the real figure is far lower, because an instance opens a pool only for the tenants it serves. On Micro the
central row fails with `A` = 20: lower `A` to 10 in `deploy-api.yml` before moving the central project to
Micro (the fallback row).

**Postgres connections** (90 on Small, 60 on Micro) are a different limit from pooler clients. Check, per
project, that the pooler's server-side **Pool Size** (Dashboard → Database → Settings → Connection
pooling) plus the worker's session clients (2 per instance) plus Supabase's own services (Auth, Storage,
Realtime, PostgREST) stay under it.

### The two overlaps this budget is written for (P59)

1. **A deploy with the old and the new revision alive.** This is the factor 2: it multiplies the `A` and `W`
   terms, in both tables.
2. **The fan-out Job running while traffic is served.** The Job runs after the project-0 migrations and
   before the new API and worker deploy, while the old revisions still serve. It opens ONE DDL connection
   per project (`max: 1`, four projects at a time by default), so a project sees one, and the worker's
   retry job or a `ROLE=move` execution can add a second. That is why the Job is part of `R` (and not of
   the doubled term), and why `R` allows two DDL connections on a project.

A credential replacement (`PUT …/database/credentials`, `pnpm platform:reissue-credentials`) bumps the
project's `credential_version`; each process opens a new pool and drains the old one after its in-flight
work, so for a moment a project holds up to 2 x `PROJECT_POOL_MAX` per process. That is not in `R`: on a
tenant project on Micro (192 of 200) do not replace credentials during a deploy.

### The pool cache and the worker's supervision

- A process keeps at most `PROJECT_POOL_CACHE_MAX` (24) tenant pools, each at most `PROJECT_POOL_MAX` (3)
  sockets, so a process holds **at most 72 pooled sockets to tenant projects** (project 0 is outside the
  cache). The least recently used IDLE pool is closed past the cap; a pool with work in flight is never
  closed, so the cache runs over capacity only while every pool is busy.
- A worker instance supervises at most `SUPERVISOR_MAX_PROJECTS` (40) projects, project 0 included, so 39
  tenant projects. At the cap its sockets are: project 0, **16** (app pool 10, 4 polling, 2 senders); each
  tenant project, 2 session + 1 sender = **3** (117 for 39); pooled sockets, at most the cache's 72. That is
  **205 sockets per worker instance**, spread over 40 poolers, each of which sees only its own 6.
- Past 24 active tenant projects a process starts closing and reopening idle pools. Nothing breaks (a
  reopen is one connect), but set `PROJECT_POOL_CACHE_MAX` to at least the number of tenant projects on
  the worker (and the API) before that point and recompute: with 39 pools cached, the worker holds
  16 + 39 x (2 + 1 + 3) = **250 sockets**.
- Handler concurrency multiplies by the number of supervised projects: every project's instance runs its own
  `localConcurrency`, so `notifications.push-send` can have 4 handlers per project. At the cap that is 156
  push handlers and, at 16 sends each, up to 2,496 outbound HTTPS requests in the worst case if every
  tenant pushes at once. That is memory, CPU and sockets of the one worker instance, not database load;
  recompute (and consider `W` > 1) when several large tenants push together.

### Worker pool fit (re-counted 2026-10-23 for Phase 09.2)

The worker runs `notifications.push-send` with pg-boss `localConcurrency: 4`
(`PUSH_SEND_JOB_CONCURRENCY`, declared on the job definition) and every other queue at 1; each push
job sends 16 subscriptions at a time (`PUSH_SEND_PARALLELISM`), so at most 64 outbound HTTPS requests
per project instance.

- A push-send job holds **at most one app-pool connection at any moment**: its read lane, then per
  distinct recipient a flags-cache-miss lane (only on a miss; the per-tenant 30 s cache has no
  in-flight de-duplication, so 4 concurrent jobs of one tenant may each miss once) released before
  that recipient's counters lane opens, then its report lane. The single-job case in
  `packages/modules/notifications/tests/push-send-job.test.ts` asserts max open lanes = 1.
- **No handler holds one connection while acquiring a second**, and with the platform lane that now holds
  across pools too: the fan-out and the event sink read the flags before their lane; `enqueueInTx` inside a
  lane writes through that lane's own connection (its sender is a separate socket); the media, domain,
  branding and invite jobs run their transactions one after another, and the invite scheduling is three
  transactions that never nest (`packages/core/tests/invites-lanes.test.ts` asserts a lane depth of 1); the
  mirror push to a tenant project runs after the central transaction has committed.
- **Count for ONE tenant project's pool** (`PROJECT_POOL_MAX` = 3, per worker instance): the 13 tenant-scope
  queues (payment event, icon derive, daily dispatch, variant derive, orphan sweep, provider event,
  dashboard snapshot, lessons batch, live reminder, feed unfurl, event reminder, notification fan-out, and
  push-send) give 12 single handlers plus push-send's 4 = **16 holders**, plus the health check of that
  project (1) = 17, against a pool of 3. Nothing holds-and-waits, so the surplus handlers wait briefly
  inside postgres.js for a free socket; that is a short wait, never starvation or deadlock. What it costs is
  push throughput: at most 3 of the 4 push jobs of one tenant can be in a database phase at once. If the
  logs show push-send waiting, set `PROJECT_POOL_MAX=5` on the **worker only**: `Pw` becomes 5 + 1 + 2 = 8
  and a tenant project on Micro reads 2 x (80 + 8) + 20 = **196 ≤ 200**; every further step costs 2 on that
  row and 7 reaches 200 of 200, so stop at 5 or 6.
- **Count for project 0's pool** (`DATABASE_POOL_MAX` = 10 on the worker): the 16 tenant holders of project
  0 plus the 6 platform-scope queues (domain verify, invite send, mirror reconcile, project bootstrap,
  project health, migration retry) = up to **22 holders against a pool of 10**, plus the supervisor's
  registry read every 60 s (the previous count was 18, re-counted 2026-10-21 for Phase 09.1-07 and
  2026-10-19 for Phase 08.7). The pool covers every push job plus the fan-out with 5 to spare; in the
  theoretical instant where every queue is in a database phase, up to 12 handlers wait briefly. Same
  argument: short wait, no starvation.
- Each pg-boss polling instance stays **max 2**: pg-boss never holds a connection across a handler,
  LISTEN/NOTIFY is off, and the pollers' fetches (every 2 s) and completes are single short queries.

**Throughput:** 20 api instances × Cloud Run's default concurrency 80 = 1,600 concurrent requests (20 is the regional CPU quota cap, 2026-10-07).
The real database ceiling is each project's pooler server-side **Pool Size** (see above), which this budget
does not change.

**Push fan-out:** a tenant-wide push to 10,000 subscribers is about 100 `notifications.push-send`
jobs (100 users each). Per job, about 1 s of sequential badge counts plus about 1 s of sends at 16 in
flight; with 4 jobs per project instance at once (pg-boss polls every 2 s) a tenant-wide push takes
roughly **one to two minutes** on a pool that lets all four run their database phase (project 0's pool of
10); on a tenant project's pool of 3 the database phases queue, which is what `PROJECT_POOL_MAX=5` on the
worker undoes.

**Recompute** whenever `DATABASE_POOL_MAX`, `PROJECT_POOL_MAX`, `PROJECT_POOL_CACHE_MAX`,
`PROJECT_POOL_IDLE_S`, `SUPERVISOR_MAX_PROJECTS`, a job's `concurrency`, the number of queue scopes or
queues, a compute size, the number of services on a database, or hml's Supabase mode changes; edit both
workflows and this section together.

## Phase 8 release (moderation, tenant admin panel, CSP)

> Phase 08.1's release 1 ships in the same push as this release; read "Phase 08.1 release
> (multi-tenant identity)" below before step 1.

**Every step below is run by the developer, in this order, by hand** (plan 08-12, D-345). No plan
has run any of them: production is live, auto mode blocks Claude from applying production
migrations, and the devices and accounts are the developer's. No command here prints a secret; do
not paste a key or token into a terminal that records history, a chat or an issue.

What ships:
- 3 migrations: `20261002121805_moderation_log.sql` (the `moderation_log` table, its two policies,
  and the nullable `feed_comments.deleted_by_user_id`), `20261002123245_moderation_log_immutable.sql`
  (revokes update, delete and truncate; the immutability triggers) and
  `20261002123247_feed_comments_orphan_replies.sql` (a one-off, idempotent soft delete of the
  replies left under roots that were deleted the pre-Phase-8 way). Any earlier migration production
  has not applied yet goes with them; step 1 lists them.
- The `/v1/admin` routes (Moderação, Membros, Marca, Regras), the moderator removal on feed and story
  comments, the block that reaches an open app, the click-to-play YouTube and Vimeo players, and the
  nonce CSP with its `CSP_MODE` switch.
- No new API or worker environment variable or secret. The web gains `CSP_MODE` (server-only).

**Why this order inverts Phase 7's API-first rule.** The web parses every API answer with STRICT
response schemas, which refuse unknown keys. The Phase 8 API adds `removal` to every comment and
`embedUrl` to link previews. An OLD web would therefore refuse a NEW API's comment and feed answers.
The NEW web declares both fields `.optional()`, so it reads the OLD API's answers unchanged. The new
admin rows also hide without the new permissions, which only the new API grants. Phase 7 was the
opposite case (an added bootstrap field the old web lacked). So, for Phase 8: migrations first, then
the web, then the API and worker. Every migration is expand-only, so the running API ignores them.

**hml shares this database** ("Temporary: hml shares production's Supabase, Mux and Resend"). Phase 8
must not reach the `homolog` branch before step 1 has run, and pushing it there at all is the
developer's call.

1. **Push `master`, then apply the migrations with the brew Supabase CLI.**
   - Before pushing, confirm no commit carries a Claude trailer:
     `git log origin/master..HEAD --format=%B | grep -i anthropic` must print nothing.
   - Push `master`. This starts two things at once:
     - the Vercel production build of the web (step 2: set `CSP_MODE` BEFORE this push);
     - `Deploy API`, whose `checks` job is `ci.yml` (step 7; the push starts no separate `CI` run).
       Let its `build` job finish, because it pushes
       `southamerica-east1-docker.pkg.dev/api-dere-social/rede-social/api:<sha>` for step 3. Do not
       approve the `production` environment while its `checks` job has not finished green; cancel
       the run once the image exists if you deploy by hand (step 3).
   - Pre-push check that the pending migrations are expand-only. With the global (brew) CLI linked
     to `qjjhtduxquvlfppybpqq`, `supabase migration list --linked` lists the migrations production
     lacks. Each pending file must hold no `drop table`, `drop column`, `rename`, `set not null` or
     column type change:
     `grep -inE 'drop (table|column)|rename|set not null|alter column .* type' supabase/migrations/<pending>.sql`
     must print nothing for each pending file. The three Phase 8 files pass this check.
   - Apply them as in Phase 7, with the brew CLI (the repo-pinned binary hangs on the macOS keychain
     prompt). Export `SUPABASE_ACCESS_TOKEN` (from `supabase-pat-prod`) and a `SEND_EMAIL_HOOK_SECRETS`
     value (the CLI validates the hook block on every command) in the shell only, then run
     `supabase db push --linked --include-roles`. This is the same exception to "Migrations never
     run from a developer machine" that Phase 7 used, because `deploy-api.yml`'s `checks` have never
     finished inside their limit. If a `Deploy API` run ever passes `checks`, its production job does
     the same push instead.
   - Afterwards, `supabase migration list --linked` shows the three Phase 8 migrations applied.
2. **The web on Vercel, FIRST, with `CSP_MODE=report-only`.** Before the push in step 1, run
   `vercel env add CSP_MODE production` with the value `report-only` (unset means the same). The
   push then builds and serves the new web. If the Ignored Build Step cancels the build, force it
   from a scratch directory linked to the project after `vercel switch n1-tecnologia`:
   `vercel api -X POST /v13/deployments --input <json with gitSource ref master>` (the Phase 7
   path). Check `https://rede-social-woad.vercel.app/entrar`: the response carries
   `Content-Security-Policy-Report-Only`, and an existing tenant's feed and comments still render
   against the OLD API.
3. **The API and the worker on Cloud Run**, with the image from step 1's `build` job:
   ```bash
   export CLOUDSDK_ACTIVE_CONFIG_NAME=rede-social
   IMAGE=southamerica-east1-docker.pkg.dev/api-dere-social/rede-social/api:<sha>
   gcloud run deploy api    --image "$IMAGE" --region=southamerica-east1 --project=api-dere-social \
     --max-instances=20
   gcloud run deploy worker --image "$IMAGE" --region=southamerica-east1 --project=api-dere-social \
     --max-instances=1 --update-env-vars=DATABASE_POOL_MAX=10
   curl -fsS https://api-253040968821.southamerica-east1.run.app/v1/health?deep=1
   ```
   `gcloud run deploy` keeps each service's current env vars, secrets and flags, except what the
   command names. Phase 8 adds none. Quick 261006-fs9 adds the `--max-instances` caps and the
   worker's `DATABASE_POOL_MAX=10`, sized for the Supabase Pro **Small** compute (see "Connection
   budget (Pro)"): switch the project to Pro + Small BEFORE this step, or on Micro use
   `--max-instances=10` for `api`. `--update-env-vars` merges and never drops the existing vars
   (never `--set-env-vars` here). With these the commands match `deploy-api.yml`'s production job. A
   deploy closes Mux's
   pooled webhook connections, and Mux retries 10-15 min later (Phase 7 note). Then, on an existing
   tenant, an admin's Configurações shows the Administração group with Marca, Membros, Regras da
   comunidade and Moderação.
4. **The `qa` tenant** (D-345), from the platform panel as the super_admin:
   - `/plataforma/novo`: slug `qa`, a display name such as "QA Rede Social", the brand colours and a
     logo. Modules on: `feed`, `communities`, `stories`, `events`, `notifications`, `chat` (and
     `reels` for the Reels rows). It is a tenant of its own, separate from socializando,
     igor-alves-teste and reine, and never holds real members' data.
   - Accounts: the first admin through the panel's invite (a mailbox you control). Then a member
     (sign up on the qa host, or invite). Then a second member promoted to "Suporte" from Membros
     (checklist row A9).
   - Domain: a verified custom domain needs a DNS name from you (RESEARCH A8). Attach it from
     Domínios as in "Attach a real customer domain end-to-end" under Runbook. Without one, the
     checklist marks the host-dependent rows blocked with that reason.
   - Lifecycle: it stays active until the 08.1 exit gate's real-device smoke closes the MVP. Then
     suspend it with the platform panel's status toggle (reversible). Never hard-delete it.
   - **Post-release smoke on qa** (minutes, before the full checklist): as the qa admin, remove one
     member comment (it appears in Moderação) and block then unblock the second member (the member's
     open app lands on "Acesso suspenso").
5. **Run [`docs/phase-08-device-checklist.md`](phase-08-device-checklist.md)** on a real iPhone and
   a real Android phone against production on the `qa` tenant. Record every row you run in that file
   and in the Phase 8 UAT (`/gsd-verify-work 8`). A row you did not run on a real device stays
   `blocked — not run`.
6. **The flip to `CSP_MODE=enforce`**, only when the checklist's section D read shows **zero**
   `csp.violation` lines from the app in the Vercel logs (filter below in "Content Security Policy
   (Phase 8)", step 2). Then set it (`vercel env rm CSP_MODE production`, then
   `vercel env add CSP_MODE production` with value `enforce`) and redeploy the web. Repeat the
   smallest smoke on one phone (checklist D3). **Rollback:** set `CSP_MODE=report-only` again and
   redeploy. No code, no migration.
7. **One CI run that finishes.** The `checks` of the `Deploy API` run that the step 1 push started on
   `master` (jobs `static`, `db`, `plan`, `e2e` (the affected specs, or four shards when the change is
   shared or unmapped), `e2e-pwa`) must reach a conclusion inside its limits. Record its URL, its conclusion and each job's duration in `08-GATE.md`. If it does not
   finish, the gate row stays open with what timed out (D-348).

**Rollback.** The API first, then the web, because an old web cannot read the new API (see above):
`gcloud run services update-traffic api --to-revisions=<previous>=100 --region=southamerica-east1`
(and the same for `worker`), then Vercel → Instant Rollback to the previous production deployment.
The migrations stay: they are expand-only, and the old code ignores the new table and column. The
orphan-reply repair is a one-way soft delete by design; the rows stay in the table.

## Phase 08.1 release (multi-tenant identity)

**Every step below is run by the developer, by hand.** No plan has run any of them: production is
live, auto mode blocks Claude from touching production, and the checks need the developer's
dashboard and accounts. No command here prints a secret.

08.1 ships in **two releases, in two separate pushes** (D-318, expand then contract), because
`deploy-api.yml` (and the by-hand path below) applies migrations BEFORE the new Cloud Run revision
serves (RESEARCH Pitfall 1). Dropping something the running API still reads in the same push breaks
every request until the new revision is up.

**How it combines with Phase 8.** Phase 8 has not been released yet (08-12 is paused at its go-live
checkpoint), and the developer chose to ship 08.1 first, so **release 1 goes out together with
Phase 8's code**, in ONE push of `master`, following the "Phase 8 release" steps and their order
(migrations, then the web with `CSP_MODE=report-only`, then the API and the worker). The additions
for 08.1 are marked in the steps below. Release 2 is a later push of its own.

### Release 1 (expand) = the commits of 08.1-01 through 08.1-07

What `supabase db push` applies, all expand-only:
- `20261006195908_multi_tenant_identity.sql`: `DROP INDEX memberships_one_tenant_per_user_v1` (an
  identity may now hold one membership per tenant, V2-PLAT-07). It is an index, not a column: the
  "Phase 8 release" step 1 grep (`drop (table|column)|rename|set not null|alter column .* type`)
  prints nothing for it.
- `20261006195913_multi_tenant_identity_lookups.sql`: `app.membership_in_tenant(uuid, uuid)` and
  `app.memberships_of_user(uuid)`, SECURITY DEFINER, executable by `api_user` only.
- `20261006215630_identity_has_password.sql`: `app.identity_has_password(uuid)`, executable by
  `api_user` and `service_role` only.

**Why the API revision still serving during the push keeps working.** Nothing it reads changes:
`app.membership_for_user`, `public.users.name` and both profile triggers are untouched by release 1.
The index only backed the old code's race guard; in the few minutes before the new API serves, an
old-API sign-up race could at worst create a second membership, which the new API reads correctly.

1. **Migrations, with Phase 8's.** Production lacks Phase 8's three migrations
   (`20261002121805_moderation_log`, `20261002123245_moderation_log_immutable`,
   `20261002123247_feed_comments_orphan_replies`), and they are OLDER than migrations production has
   already applied, so a plain `supabase db push` refuses them. Run the "Phase 8 release" step 1
   checks, then add `--include-all` to its push:
   `supabase db push --linked --include-roles --include-all`. Before pushing,
   `supabase migration list --linked` must list exactly the 3 Phase 8 files and the 3 files above as
   pending; anything else means stop and ask. Afterwards it shows all six applied. (`deploy-api.yml`
   runs `supabase db push --include-roles` without `--include-all`, so the workflow would refuse
   these files too; the by-hand push is the path for this release.)
2. **The web.** Vercel builds it from the same push, and it may go live before the API approval
   (Phase 8 wants it first anyway): it tolerates the old API. `/participar` maps the old API's 404 on
   `GET /v1/join/state` to today's host-mismatch screen, and the community picker
   (`/escolher-comunidade`) exists only on generic hosts (localhost, Vercel Preview), never on a
   tenant or the platform host.
3. **The API, then the worker**, exactly as "Phase 8 release" step 3. No new environment variable
   or secret in 08.1.
4. **Check release 1 is serving:**
   `curl -s -o /dev/null -w '%{http_code}' https://api-253040968821.southamerica-east1.run.app/v1/join/state`
   prints `401` (the route exists and asks for a Bearer). `404` means the release-1 revision is not
   serving: stop, release 2 must not be pushed.
5. **hml shares this database** (`HML_SUPABASE=shared-with-production`, so `deploy-hml.yml` skips
   migrations). Push release 1 to `homolog` only after step 1 has run, and never push release 2
   there before production has it.

**Release-1 gate (local).** `pnpm verify` (with `TURBO_CACHE=local:r VIDEO_PROVIDER=fake`) is green
on the release-1 code, including the shared-identity suite of 08.1-07 (pgTAP
`160-shared-identity.sql`, the `shared identity (08.1)` cases in `isolation.test.ts`, `realtime
shared identity (08.1)` and push case 10). The suite runs again in 08.1-08 on the final schema.

### Before release 2 (read-only production checks)

Run both, and record the results in the 08.1-08 SUMMARY:
1. `curl -s -o /dev/null -w '%{http_code}' https://api-253040968821.southamerica-east1.run.app/v1/join/state`
   prints `401`. `404` means production does not run release 1: stop.
2. In the Supabase SQL editor of project `rede-social` (read-only):
   ```sql
   select count(*) from public.member_profiles mp
     join public.users u on u.id = mp.user_id
    where mp.display_name = '' and u.name <> '';
   ```
   Record the number. The contract migration fills exactly these names from `users.name` before
   it drops the column (RESEARCH A5), so after release 2 the same query cannot run (the column is
   gone) and `select count(*) from public.member_profiles where display_name = ''` shows how many
   stayed empty because `users.name` was empty too.

### Release 2 (contract) = the commits of 08.1-08 only, in their own push

After both checks above passed, push the 08.1-08 commits and nothing else. They apply the fill of
empty profile names, the re-pointed profile triggers, `drop function app.membership_for_user` and
`alter table users drop column name`, then deploy the API and the worker that no longer read either.
**Never push release 1 and release 2 together** (RESEARCH Pitfall 1: the migrations run before the
API, so the old revision would lose `users.name` and `app.membership_for_user` mid-request). If
08.1-08 is already committed locally when release 1 ships, push release 1 by SHA
(`git push origin <last 08.1-07 commit>:master`), never the whole branch.

### Rollback limit

- **Release 1:** the "Phase 8 release" rollback applies (API first, then the web). The expand
  migrations stay; an older API revision ignores the new functions. An identity that already holds
  two memberships is resolved by the old `app.membership_for_user` (oldest membership), so on its
  second tenant's host it gets the old host-mismatch answer until the API rolls forward again.
- **Release 2:** `gcloud run services update-traffic api --to-revisions=<revision>=100 …` (and the
  same for `worker`) may only target a release-1 revision or a later one. A pre-08.1 revision reads
  `users.name` and calls `app.membership_for_user`, both gone, and would fail every request. The
  contract migrations are never rolled back.

### Manual UAT (hosted)

Run against production on a tenant host after release 1 (the `qa` tenant of "Phase 8 release" step 4
works), and record each line in the 08.1 UAT (`/gsd-verify-work 08.1`); a line not run stays
`blocked — not run`:
- A password recovery started on a tenant host arrives in THAT tenant's brand through Resend, even
  for someone who is not a member there yet, and the link opens that host (D-315, D-317).
- An existing-identity invite (a person who already belongs to another community, invited as a new
  community's first admin) arrives tokenless, in the new community's brand, pointing at its
  `/entrar` (D-314).
- A password reset on one community signs the person out of the other communities' origins at their
  next token refresh (within the access-token TTL, at most 1 h). Expected: the password is shared
  (RESEARCH Pitfall 4, D-312).

## Phase 08.2 release (Loja and paid access to communities)

**Every step below is run by the developer, by hand, in this order.** No plan has run any of them:
production is live, and auto mode blocks Claude from touching it. No command here prints a secret.

### What ships

- **Seven migrations, all expand-only:**
  - `20261008171502_community_gate_seam.sql`: the kernel's community gate,
    `app.community_locked_ids()` and its siblings, created as stubs that return the empty set.
  - `20261008171520_feed_community_sample.sql`: `app.feed_sample_post_ids`, the newest post of each
    locked community (the sample a non-holder sees).
  - `20261008171623_store.sql`: the four store tables (`store_products`,
    `store_product_communities`, `store_orders`, `store_entitlements`) with RLS, the RESTRICTIVE
    `feed_posts_community_gate` policy, and `tenant_modules_key_chk` widened to accept `store`. The
    CHECK is dropped and re-added with one more allowed value, so no existing row can fail it. No
    `tenant_modules` row is inserted.
  - `20261008171645_store_functions.sql`: the store bodies of the gate functions, the SECURITY
    DEFINER purchase, and the member-lane write privileges revoked on both ledgers.
  - `20261008174609_feed_gate_lookups.sql`: the feed's two definer lookups over rows the caller's
    lane cannot see (is this post locked, is this media asset hidden). Each answers one fact, never
    content.
  - `20261008175334_feed_community_gate_policies.sql`: the RESTRICTIVE policies on `feed_comments`
    and `feed_likes` (story comments untouched) and one index on `feed_post_media`.
  - `20261008190514_store_grants.sql`: the SECURITY DEFINER grant and revoke, the admin's two
    writes on the entitlement ledger.

  None holds a `drop table`, `drop column`, `rename`, `set not null` or column type change, so the
  "Phase 8 release" step 1 grep prints nothing for any of them.
- **The API:** the twelve `/v1/store` routes (products list, detail and lock preview; create, edit
  and archive; purchase; community access for the list and the page; buyers, grant and revoke), the
  feed and stories reads behind the gate, and the notification fan-out that skips non-holders.
- **The web:** the Loja screens (`/loja`, the product page and its purchase pop-up, the product
  form, Compradores), the "Exclusiva" tags and the locked community page. No new environment
  variable or secret on Vercel, Cloud Run or GitHub.

### Order: migrations, then the API, then the web

1. **Migrations first** (RESEARCH Pitfall 11). The new API calls functions only these migrations
   create, so an API that goes live before them answers 500 on every feed read. The command is
   `supabase db push --linked --include-roles --include-all`. `--include-all` is needed while
   production still lacks Phase 8's three migrations, which are older than files it has already
   applied. Before pushing, `supabase migration list --linked` must list as pending only the seven
   files above, plus any earlier release's files that have not shipped yet. Anything else means stop
   and ask. The push belongs to `deploy-api.yml`. That workflow runs `supabase db push
   --include-roles` without `--include-all`, and its `checks` job has never finished inside its time
   limit. Until both are fixed, use the by-hand exception of "Phase 8 release" step 1, with the brew
   CLI and the token exported in the shell only. Never use any other developer-machine push.
   **Why the running API keeps working.** Every gate function returns the empty set for a tenant
   whose `store` row is missing or off, and production has no `store` row anywhere. So the restrictive
   feed policies restrict nothing, and the revision still serving reads exactly what it read before.
2. **The API, then the worker**, as in "Phase 8 release" step 3. The new revision emits two new
   optional contract keys, `access` on a post and `lockedCount` on a community feed page, and only
   for a locked community. With `store` off nothing is locked, so the web still serving keeps
   parsing every answer (RESEARCH Pitfall 10).
3. **The web last.** Vercel builds it from the same push. Without `store` in the bootstrap's
   modules, the Loja slot, the settings row and every store read stay absent.
4. **Check the API is serving:**
   `curl -s -o /dev/null -w '%{http_code}' https://api-253040968821.southamerica-east1.run.app/v1/store/products`
   prints `401` (the route exists and asks for a Bearer). `404` means the 08.2 revision is not
   serving.

### Turning it on

`store` ships **OFF for every tenant**: no migration and no seed of production writes a row. A
`super_admin` turns it on per tenant from Plataforma → the tenant → Módulos. The flag cache gives
each API instance up to 30 s to see the change (RESEARCH Pitfall 8). The SQL gate reads
`tenant_modules` live, so content follows the switch at once while the Loja routes may answer a
few more seconds the old way. Turning it off again hides the Loja and unlocks every community. The
products, orders and entitlements stay and come back if the module is turned on again.

### 08.1-08 and this release

08.2 reads neither object that 08.1-08 drops: `app.membership_for_user` and `public.users.name`.
It uses `memberships`, `member_profiles.display_name`, `app.user_id()` and `app.tenant_id()`. The
two releases touch disjoint objects, so they ship in either order. Each still follows its own steps.

### No payment step

There is no payment gateway in this release. A purchase writes a `paid` order with provider `none`
and the product row's amount, and the entitlement at once. Nothing is charged. Until the gateway
phase, a tenant that turns `store` on is selling at no cost, which suits free products and access an
admin grants by hand.

### Rollback limit

Roll back the API first, then the web, as in "Phase 8 release". The migrations stay. An older API
revision never calls the store functions, and an older web never sees the optional keys. If a
tenant already had `store` on, turn it off before rolling the API back: the old revision has no
Loja routes, and the restrictive policies would keep locking communities that its screens cannot
explain.

### Manual UAT (hosted)

Run on a tenant host after the release, with `store` turned on for a test tenant only. Record each
line in the 08.2 UAT (`/gsd-verify-work 08.2`); a line that is not run stays `blocked — not run`:
- On a real phone, the locked community page and the purchase pop-up (VALIDATION "Manual-Only").
- A member buys a product and the community opens. The admin revokes the purchase and it locks
  again on the member's next request.

## Phase 08.3 release (Cursos)

**Every step below is run by the developer, by hand, in this order.** No plan has run any of them:
production is live, and auto mode blocks Claude from touching it. No command here prints a secret.
The school is admin-first: this release ships the tenant admin's catalogue (courses, modules,
lessons, materials, categories, tracks, lives) and the whole data model; no member sees any of it
until the member phase, and no tenant has it until a `super_admin` turns `courses` on.

### What ships

- **Six migrations, all expand-only, all no-ops while `courses` is off** (COURSE-15, P62):
  - `20261013205445_course_gate_seam.sql`: the kernel's course and live gate —
    `app.course_locked_ids()`, `app.course_locked_ids_for(uuid)`, `app.live_locked_ids()` and
    `app.live_locked_ids_for(uuid)` — created as SECURITY DEFINER stubs that return the empty set
    (the `community_gate_seam` shape of 08.2).
  - `20261013205511_courses.sql` (generated): the eleven tables (`courses`, `course_categories`,
    `course_modules`, `course_lessons`, `course_lesson_materials`, `course_products`,
    `course_lesson_progress`, `course_tracks`, `course_track_courses`, `course_lives`,
    `course_live_products`) with their RLS — tenant-read / admin-write, `courses` published-or-admin,
    the RESTRICTIVE `course_lessons_course_gate`, the own-or-admin progress ledger — and the two
    widened CHECKs: `tenant_modules_key_chk` accepts `courses`, `media_assets_purpose_chk` accepts
    `lesson`. Each CHECK is dropped and re-added with one more allowed value, so no existing row can
    fail it. No `tenant_modules` row is inserted.
  - `20261013205559_courses_functions.sql`: the two hand-written foreign keys of the product link
    tables to `store_products` (the courses package never imports the store's schema), and `delete`
    / `truncate` on `course_lesson_progress` revoked from `authenticated` (the ledger cannot be
    emptied from any tenant lane).
  - `20261013205601_store_course_gate.sql`: the store's bodies of the four gate functions
    (`create or replace`, same signatures). A body answers the empty set unless the tenant has BOTH
    `store` and `courses` enabled, so link rows stay inert with either module off.
  - `20261013214735_media_bucket_office.sql`: the private `media` bucket's allow-list widened to
    the eleven-value contract union (the four office document mimes join the images, the PDF and the
    two video mimes). Documented under "Storage buckets" above (plan 03's note); nothing is removed
    and no existing object is touched.
  - `20261014144554_courses_live_gate.sql` (08.3 code review WR-01): one RESTRICTIVE select
    policy, `course_lives_live_gate`, on `course_lives`. It mirrors `course_lessons_course_gate`: the
    `admin_tenant` claim reads every live, and a lane that `app.live_locked_ids()` locks out reads no
    row of that live, so a locked live's `external_url` (the paid room link) no longer reaches a
    member lane. It only adds a policy; with `store` or `courses` off the gate function answers the
    empty set, so it is a no-op there.

  The "Phase 8 release" step 1 grep (`drop (table|column)|rename|set not null|alter column .* type`)
  prints no STATEMENT for any of the six; its one hit is the comment line in `*_courses.sql` that
  states the file is expand-only. The two `DROP CONSTRAINT` statements are the CHECK re-additions
  described above, not column or table drops.
- **The API and the worker:** the thirty-two `/v1/courses` routes (categories, catalogue, course
  create / edit / status, modules and lessons with their whole-order reorders, materials as one set
  and the ten-minute signed open, tracks, lives, the lessons picker), every one behind
  `requireModule('courses')` and `courses.manage` (an `admin_tenant`-only permission by
  construction); the `lesson` media purpose on `POST /v1/media/uploads` (4 GiB / 4 h, its own 200 h
  tenant ceiling beside the feed's 3 h one, charged in minutes); the duration-sized playback
  credential (`max(2 h, duration + 30 min)`, capped at 12 h) on `GET /v1/media/{id}/playback`;
  `inspectFile` at `complete` (PDF, ZIP and OLE signatures, the sharp decode for image attachments);
  the attachment limit widened to 50 MiB and the eight `ATTACHMENT_MIMES`; and the ready-event job's
  per-purpose duration cap (a lesson over four hours is `rejected` and its provider asset deleted).
  The worker image is the same build as the API (`ROLE=worker`), so it ships in the same step.
- **The web:** the `/cursos` segment (the hub with its Cursos | Trilhas | Lives tabs, the course,
  module, lesson, track and live forms, the course page with the curriculum editor, the category
  manager) and the "Cursos" row in Configurações → Administração, both gated on the module AND
  `courses.manage`. No new environment variable or secret on Vercel, Cloud Run or GitHub.

### Order: migrations, then the API and the worker, then the web

1. **Migrations first.** The new API calls functions and tables only these migrations create: a new
   API live before them would answer 500 — but only on the `/v1/courses` routes, which no member
   reaches and no admin reaches while `courses` is off for every tenant (every route is
   `requireModule`'d, 404 `MODULE_DISABLED`). Every other route of the new API reads what it read
   before. The command is `supabase db push --linked --include-roles --include-all`. Before pushing,
   `supabase migration list --linked` must list as pending only the six files above, plus any
   earlier release's files that have not shipped yet (08.2's seven, the quick tasks' two, if they are
   still pending). Anything else means stop and ask. The push belongs to `deploy-api.yml`. That
   workflow runs `supabase db push --include-roles` without `--include-all`, and its `checks` job has
   never finished inside its time limit ("Phase 8 release", "Phase 08.2 release"). Until both are
   fixed, use the by-hand exception of "Phase 8 release" step 1, with the brew CLI and the token
   exported in the shell only. Never use any other developer-machine push.
   **Why the running API keeps working.** The old revision never calls the four new functions and
   never reads the eleven tables; the two widened CHECKs only accept more; the gate bodies return
   the empty set for every tenant, because production has no `courses` row anywhere. So the
   restrictive lesson policy restricts nothing anyone can read, and the revision still serving
   answers exactly what it answered before.
2. **The API, then the worker**, as in "Phase 8 release" step 3. One contract note (RESEARCH
   Pitfall 12): the strict `mediaAssetSchema.purpose` enum gains `lesson`, so an OLD web would refuse
   a `lesson` asset in a media answer — but only an admin of a tenant with `courses` on can create
   one, and only through the NEW web's lesson form, which ships in step 3. Until then no `lesson`
   asset exists, and the old web keeps parsing every answer it receives. The media library screen
   lists videos of every purpose; it reads them through the new web once step 3 is live.
3. **The web last.** Vercel builds it from the same push. Without `courses` in the bootstrap's
   modules, the Configurações row, the `/cursos` segment and every courses read stay absent (the
   layout and the page both answer the kernel not-found).
4. **Check the API is serving:**
   `curl -s -o /dev/null -w '%{http_code}' https://api-253040968821.southamerica-east1.run.app/v1/courses`
   prints `401` (the route exists and asks for a Bearer before the module check). `404` means the
   08.3 revision is not serving.

### Turning it on

`courses` ships **OFF for every tenant**: no migration and no seed of production writes a row
(`REAL_TENANT_DEFAULT_MODULES` is unchanged; a NEW tenant gets its `courses` row off like `store`).
A `super_admin` turns it on per tenant from Plataforma → the tenant → Módulos. The flag cache gives
each API instance up to 30 s to see the change (RESEARCH Pitfall 8); the SQL gate reads
`tenant_modules` live. With the module on, the tenant's `admin_tenant` sees the "Cursos" row in
Configurações and the `/cursos` hub; members see nothing new in this release (the member school is
the next phase). A course linked to store products locks only while the tenant ALSO has `store` on
(D-405): with the store off every course is open to every member of the member phase. Turning
`courses` off again hides the hub and the row; the catalogue stays and comes back with the switch.

### Rollback limit

Roll back the API first, then the web, as in "Phase 8 release". The migrations stay. An older API
revision never calls the course functions or reads the eleven tables, and an older web never sees a
`/cursos` route. If a tenant already had `courses` on, turn it off before rolling the API back: the
old revision has no `/v1/courses` routes, so the new web's hub would answer the error card on every
read, and the old web (once rolled back too) would refuse a `lesson` asset in a media answer.

### Manual UAT (hosted)

Run on a tenant host after the release, with `courses` turned on for a test tenant only. Record each
line in the 08.3 UAT (`/gsd-verify-work 08.3`); a line that is not run stays `blocked — not run`.
Local runs use `VIDEO_PROVIDER=fake`, so these are the real-provider and real-device checks the
VALIDATION marks "Manual-Only":
- On a real phone, a lesson video longer than five minutes uploaded through the lesson form reaches
  `ready` on Mux; the form shows the asset's duration, the curriculum row shows the Mux poster, and
  the course page's publish zone enables once it is ready; the player plays the signed HLS stream.
- On a real phone, a material (a PDF and a spreadsheet) uploaded to a lesson opens through the
  ten-minute signed URL in the phone's own viewer.
- The admin surfaces (`/cursos` hub, the course form, the curriculum editor, the lesson form, the
  track and live forms) on a 320 px and a 390 px phone, in light and dark, under the tenant's brand.

## Phase 08.4 release (course and live links in the product form)

**Every step below is run by the developer, by hand, in this order.** No plan has run any of them:
production is live, and auto mode blocks Claude from touching it. No command here prints a secret.
This release moves the course and live links from the course and live forms to the product form
(D-418): the store owns them, as it owns the community links, and the course and live forms show
them read-only ("Liberado pelos produtos: X, Y" / "Liberada pelos produtos: X, Y"). It ships
together with the Phase 08.3 release above, which has never reached production either.

### What ships

- **Three migrations, applied in timestamp order, the last one a DROP:**
  - `20261014201933_store_course_links.sql` (generated, create-only): the store tables
    `store_product_courses` and `store_product_lives`, with RLS (tenant read, `admin_tenant` write,
    the `store_product_communities` policies) and their indexes.
  - `20261014201954_store_course_links_functions.sql` (hand-written): the hand foreign keys to
    `courses(id)` and `course_lives(id)`, `truncate` revoked from `authenticated`, the copy of every
    08.3 link row (`course_products`, `course_live_products`) into the store tables with its
    `created_at`, a guard that raises (and aborts the file) on any difference between the two link
    sets, and only then the four gate bodies (`app.course_locked_ids*`, `app.live_locked_ids*`)
    re-pointed at the store tables with the same signatures and the same rule.
  - `20261014204035_drop_course_product_links.sql` (generated, drop-only): drops `course_products`
    and `course_live_products` with their policies and their two foreign keys to `store_products`.
    After it, the 08.3 section's "eleven tables" are nine; the links live only in the store.
- **The API:** `courseIds` / `liveIds` on `POST` / `PATCH /v1/store/products` (the product's set is
  replaced as `communityIds` is; a link to an archived course or a cancelled live is kept), the
  manager-only `courses` / `lives` in the product detail, and the course and live routes refusing
  any product key (strict `400`). Their `products` (and the lessons' `hasProducts`) now read the
  store tables.
- **The web:** the product form's "Cursos liberados" and "Lives liberadas" blocks (only while
  `courses` is on and the viewer holds `courses.manage`), and the read-only line on the course and
  live edit forms (only while `store` is on). No member surface changes: a member's product page
  never names a linked course or live. No new environment variable or secret.

### Order: migrations, then the API, then the web

1. **Run the rehearsal locally first:** `bash scripts/rehearse-course-links-migration.sh` must print
   `rehearsal: PASS`. It resets the local stack to the last 08.3 migration, loads an edge fixture
   (four tenants, archived and cancelled targets, `store` off in one tenant and `courses` off in
   another), applies the three files above in order and asserts that every link survives with its
   `created_at` and that every gate answer, per tenant, user and claim, is unchanged. It restores the
   seeded local database when it ends. Do not push if it fails.
2. **Migrations first, 08.3's and 08.4's together.** `supabase migration list --linked` must list as
   pending exactly the 08.3 release's six files and these three, plus any earlier release's files
   that have not shipped yet (production is known to lag: "Phase 8 release", "Phase 08.2 release").
   Anything else means stop and ask. Then `supabase db push --linked --include-roles --include-all`,
   by hand, with the brew CLI and the token exported in the shell only (the exception of "Phase 8
   release" step 1; `deploy-api.yml` pushes without `--include-all` and its `checks` job has never
   finished inside its time limit). Never use any other developer-machine push.
   **Why the running API keeps working.** The revision serving during the push is older than 08.3:
   it never reads a course table or calls a gate function, so neither the copy nor the drop touches
   anything it reads.
3. **The API**, as in "Phase 8 release" step 3; the worker is the same image and ships with it.
4. **The web last.** Vercel builds it from the same push. The new blocks and lines appear only for a
   tenant whose `courses` (and, for the read-only line, `store`) module is on.

### The two DROP TABLE lines

The "Phase 8 release" step 1 grep (`drop (table|column)|rename|set not null|alter column .* type`)
finds exactly two statements in this release, both in `*_drop_course_product_links.sql`:
`DROP TABLE "course_live_products" CASCADE;` and `DROP TABLE "course_products" CASCADE;`. Its other
hits are comment lines (one in that file and one in `*_store_course_links_functions.sql`) explaining
why the drop is a separate, later file. The two drops are safe:

- **No deployed database ever had those tables.** They were created by the 08.3 migrations, which
  ship in this same push; 08.3 never reached production, so no production row exists in them.
- **The copy is guarded anyway.** `*_store_course_links_functions.sql` copies every row first and
  raises on any difference before it re-points the gate bodies, and the drop runs only after that
  file succeeded (timestamp order). A failed guard aborts the push before anything is dropped.
- **The rehearsal proves the chain** (step 1 above, run locally before the push): every link and
  every gate answer survives files 1 to 3.

### Rollback limit

Roll back the web and the API only to an 08.4 revision, or to one older than 08.3. **Never to an 08.3
revision:** after the drop, an 08.3 API would read and write `course_products` /
`course_live_products`, which no longer exist, so every course and live route that touches a link
would fail. If an 08.4 revision misbehaves, roll forward with a fix instead. A revision older than
08.3 never reads a course table (as in the 08.3 section's rollback note: turn `courses` off for any
tenant that has it on before rolling that far back). The migrations stay; undoing the drop would be a
new migration that recreates the two tables and copies the rows back.

### Manual UAT (hosted)

Run on a tenant host after the release, on a test tenant with `courses` and `store` turned on. Record
each line in the 08.4 UAT (`/gsd-verify-work 08.4`); a line that is not run stays `blocked — not
run`.
- As the tenant admin, link a course and a live to a product from the product form ("Escolher
  cursos", "Escolher lives", save), on a phone and on a desktop; reopening the form lists both.
- The course edit form and the live form show "Liberado pelos produtos: {product}" / "Liberada pelos
  produtos: {product}" read-only, the product name linking to its page in the Loja; neither form
  offers a product picker.
- A member who does not hold the product is locked out of the course's non-free lessons and does not
  see the live's link; after a grant or a purchase they get both. There is no member course screen
  yet (the member school is the next phase), so until it ships this line stays `blocked — not run`;
  the gate itself is proven locally by pgTAP `190-courses.sql` and the rehearsal.
- With `courses` turned off for the tenant, the two blocks disappear from the product form (allow
  30 s for the flag cache) and a product save leaves the links in place.

## Phase 08.5 release (member side of the school)

**Every step below is run by the developer, by hand, in this order.** No plan has run any of them:
production is live, and auto mode blocks Claude from touching it. No command here prints a secret.
This release opens the school to members: the Cursos tab, the member catalogue, the course page, the
lesson player with its progress, the lock pages, the lives agenda and the live page, the admin's
"Ver como aluno" and the per-lesson sequence switch, and the store's side (what a product unlocks,
"Compra concluída" for courses and lives, the return to a locked course or live). It ships together
with the Phase 08.3 and Phase 08.4 releases above, which have never reached production either.

### What ships

- **Seven migrations, all expand-only, applied in timestamp order** (COURSE-27):
  - `20261015194744_course_asset_gate_seam.sql` (hand-written, kernel): the second kernel asset seam,
    `app.course_asset_hidden(uuid)`, created as a SECURITY DEFINER stub that answers `false` (no
    asset hidden), EXECUTE to `authenticated` only. It sits beside the feed's
    `app.media_asset_hidden` and never re-creates it.
  - `20261015194814_courses_member_columns.sql` (generated): `course_lessons.requires_previous
    boolean default false not null` ("Exige concluir a aula anterior", D-428) and the index
    `course_lesson_materials_tenant_asset_idx` the asset gate reads. Every existing lesson takes the
    default, so no lesson becomes sequence-locked by the migration.
  - `20261015194825_courses_member_functions.sql` (hand-written): the eight member functions, all
    `language sql stable security definer set search_path = ''`, pinned to `app.tenant_id()`, EXECUTE
    to `authenticated` only: the one lock evaluator `app.course_lesson_states`, the one access answer
    `app.course_lesson_access` (course door and live door), the titles-only `app.course_outline`,
    `app.course_lesson_content`, `app.course_lesson_material_list`, `app.course_live_cards` (never the
    room link or the replay id), `app.course_catalogue_stats` and, last, the courses body of
    `app.course_asset_hidden` (`create or replace`, same signature).
  - `20261015195954_courses_progress_open_lesson.sql` (generated): `ALTER POLICY` on
    `course_lesson_progress_insert_own` and `_update_own`. Their `with check` now also requires a
    lesson the caller may open (`app.course_lesson_access(lesson_id) is null`) and refuses the
    `admin_tenant` claim. It sorts after the functions file, which creates the function it calls.
  - `20261016110155_courses_material_soft_delete.sql` (generated, quick 261016-aqc, 08.5 review
    WR-01): the nullable `course_lesson_materials.deleted_at`. Detaching a material now stamps it
    instead of removing the row, so the asset stays governed by the course asset gate; a re-attach
    revives the same row. No existing row changes.
  - `20261016110251_courses_asset_gate_fail_closed.sql` (hand-written, quick 261016-aqc, 08.5 review
    WR-01 and WR-03): `create or replace`, same signatures and hardening, of
    `app.course_lesson_access` (a lesson the evaluator does not return answers `missing`, never
    open), `app.course_lesson_material_list` (live material rows only) and `app.course_asset_hidden`
    (any material row of the tenant, under any lesson, live or detached, keeps its asset governed).
    It sorts after the column file, whose column its bodies read.
  - `20261016133848_courses_asset_gate_admin_only.sql` (hand-written, quick 261016-eg6, 08.5 review
    IN-01 / T-08.5-10): `create or replace` of `app.course_asset_hidden`, same signature and
    hardening. Only the `admin_tenant` claim bypasses it now; `support_tenant` takes the access
    answer, so support is served every lesson asset of a published course and refused a draft
    course's lesson video and materials (D-426).

  The "Phase 8 release" step 1 grep (`drop (table|column)|rename|set not null|alter column .* type`)
  prints nothing for these seven files. The restrictive `course_lessons_course_gate` and
  `course_lives_live_gate` policies are not touched.
- **The API and the worker** (same image, `ROLE=worker`):
  - the seven member routes under `/v1/courses/learn/*`, behind `requireAuth` and
    `requireModule('courses')` only (no permission; the database decides): the catalogue
    `GET /learn/courses`, the course page `GET /learn/courses/{courseId}`, the lesson
    `GET /learn/lessons/{lessonId}`, the progress write `PUT /learn/lessons/{lessonId}/progress`
    (`admin_tenant` answers 204 and writes nothing), the member material URL
    `GET /learn/lessons/{lessonId}/materials/{materialId}/url`, the agenda `GET /learn/lives` and the
    live page `GET /learn/lives/{liveId}` (the room link only inside `[start − 15 min, end)` on the
    server clock). Every answer is `Cache-Control: no-store`.
  - the four store access reads `GET /v1/store/course-access`, `GET /v1/store/live-access`,
    `GET /v1/store/courses/{courseId}/access` and `GET /v1/store/lives/{liveId}/access` (STORE-23).
  - the product detail's `unlockedCourses` / `unlockedLives` for every caller and the purchase
    answer's `courses` / `lives` (D-425, STORE-06 / STORE-07 amended), `[]` while `courses` is off.
  - `requiresPrevious` on the lesson create, edit and views, with the first lesson of a course and a
    free lesson never storing it.
  - the media gate: `playbackTokens` asks `media_asset_hidden OR course_asset_hidden`, and
    `serveVariant('original')` asks `course_asset_hidden`, so a lesson video or material is the bare
    404 by remembered id for a member who cannot open a lesson holding it (closes T-08.3-05 and
    T-08.3-08).
  - the bootstrap's nav entry for `courses` (the Cursos tab) and Reels' `yieldsTabTo: ['courses']`.
- **The web:** the Cursos tab in the BottomNav with Reels moved to the leftmost TopBar slot, only on
  tenants with `courses` on; `/cursos` split by role (the hub for `courses.manage`, the member
  catalogue with its Cursos | Lives tabs for everyone else); the course page with its curriculum and
  buy section; the lesson player (resume, 15-second progress writes, the page-hide beacon through the
  new same-origin `POST /api/courses/progress`, "Marcar como concluída") and the two lock pages; the
  live page; "Ver como aluno" (`?ver=aluno`) with its preview banner; the lesson form's sequence
  switch; the product page's "Libera o acesso a" list of communities, courses and lives, the
  generalised "Compra concluída", and the return to a locked course or live (`?curso=` / `?live=`).
- **No new environment variable or secret** on Vercel, Cloud Run or GitHub.
- **No notification, push or e-mail** about courses, lessons or lives (PR-6): the notifications
  module is unchanged by this phase.

### Order: migrations, then the API and the worker, then the web

1. **Migrations first, 08.3's, 08.4's and 08.5's together.** Production still lacks Phase 8's
   migrations ("Phase 8 release"), and every release from 08.2 on is still pending, so the chain is
   cumulative. `supabase migration list --linked` must list as pending only the earlier releases'
   files that have not shipped yet (08.2's, 08.3's six, 08.4's three) and these six. Anything else
   means stop and ask. Run the 08.4 rehearsal first (`bash scripts/rehearse-course-links-migration.sh`
   must print `rehearsal: PASS`). Then run `supabase db push --linked --include-roles --include-all`,
   by hand, with the brew CLI and the token exported in the shell only. This is the exception of
   "Phase 8 release" step 1: `deploy-api.yml` pushes without `--include-all`, and its `checks` job has
   never finished inside its time limit. Never use any other developer-machine push.
   **Why the running API keeps working** (EP-46). All six files are expand-only:
   - the new columns have a default or are nullable (`course_lesson_materials.deleted_at`);
   - the index and the eight functions are new (the WR-01/WR-03 file only re-creates three of
     them in place, same signatures);
   - the asset seam's stub answers `false`;
   - the policy change only narrows the progress writes, which no older API makes.

   An 08.4 API (or the older revision production really serves) never calls a new function. Its
   lesson inserts take the column's default.
   **Why the API must not go first.** The new media service calls `app.course_asset_hidden` on EVERY
   playback credential and EVERY `/original`, for every tenant, whether `courses` is on or not. An
   08.5 API in front of a database without that function would fail every video playback and every
   attachment download (T-08.5-35). The 08.3 release's "only `/v1/courses` breaks" does not hold here.
2. **The API, then the worker**, as in "Phase 8 release" step 3.
3. **The web last.** Vercel builds it from the same push.
   **The window between steps 2 and 3.** The store's product detail and purchase answer are strict
   on both sides: the 08.5 API always sends `unlockedCourses` / `unlockedLives` and `courses` /
   `lives`, which an older web refuses, and the 08.5 web requires them. In practice the 08.2 store
   ships in this same push, so no production tenant has a store to break yet. If the store has
   already shipped by the time this release goes out, its product page and purchase dialog fail for
   tenants with `store` on until the web is live. Close the window by releasing the web right after
   the API. The bootstrap is not strict (it strips unknown keys), so an older web shell keeps working:
   with `courses` on it would draw Cursos beside Reels, and no production tenant has `courses` on.
4. **Check the API is serving:**
   `curl -s -o /dev/null -w '%{http_code}' https://api-253040968821.southamerica-east1.run.app/v1/courses/learn/courses`
   prints `401` (the route exists and asks for a Bearer before the module check). `404` means the
   08.5 revision is not serving.

### Turning it on

Nothing new: `courses` is still OFF for every tenant until a `super_admin` turns it on ("Phase 08.3
release", Turning it on). With it on, members get the Cursos tab and the whole school at once.
Without `store`, every published course and live is open to every member (D-405). With `store` on, a
course or live linked to a product is locked for whoever does not hold that product. Lessons marked
"Aula aberta" stay open, and staff are never locked.

### Smoke checks (member, on the homolog host once it serves this release)

Use a test tenant with `courses` and `store` on, one published course linked to a product with an
"Aula aberta" lesson and two paid lessons (the second with "Exige concluir a aula anterior"), and a live
linked to a product. Sign in as a member who does not hold the product:
- `/cursos` opens on the Cursos tab and Reels sits in the TopBar. The course card reads "Exclusivo".
- The course page lists every module and lesson title, with a padlock on the paid lessons, and offers
  the buy action and "Assistir à aula aberta".
- The free lesson plays, and "Marcar como concluída" completes it.
- A paid lesson opens the lock page, not the player. Its video id, replayed through
  `GET /v1/media/{id}/playback` with the member's token, answers 404.
- The live page shows the room link only from 15 minutes before the start until the end.
- After a purchase (or an admin grant), the first paid lesson plays. Completing it unlocks the
  second; before that, the second reads "Aula ainda bloqueada".

Remember that hml shares production's database ("Temporary: hml shares production's Supabase, Mux
and Resend"): this release must not reach the `homolog` branch before step 1 has run.

### Rollback limit

Roll back the web first, then the API, to an 08.4 revision (never to an 08.3 one, see "Phase 08.4
release", Rollback limit). The migrations stay. An 08.4 API never calls the member functions or the
asset seam, and the column default and the narrower progress policy change nothing it does. If a
tenant had `courses` on, members lose the school with the web rollback; their progress rows stay
and come back with the roll forward.

### Manual UAT (hosted)

Record each line in the 08.5 UAT (`/gsd-verify-work 08.5`). A line that is not run stays
`blocked — not run`. These are the VALIDATION "Manual-Only" rows:
- With the real Mux provider, a lesson resumes at the saved position after a reload, and watching
  past 90% completes it and unlocks the next lesson.
- On a real phone, the live page's join link appears inside the window and opens the room in a new
  tab.
- The member screens (catalogue, course page, player, lock pages, live page, product page) on a
  320 px and a 390 px phone, in light and dark, under the tenant's brand.

## Phase 08.6 release (member area)

**Every step below is run by the developer, by hand, in this order.** No plan has run any of them:
production is live, and auto mode blocks Claude from touching it. No command here prints a secret.
This release turns the member's school into an area: the Cursos tab opens Início (the hero, "Meus
cursos", "Sua trilha", the next live with its reminder, "Novas aulas da semana", "Explore por
categoria" and the study streak), and `/cursos` gets five chips (Início | Cursos | Trilhas | Lives |
Progresso). Members can turn on a live's reminder, and the school's publications reach the bell and
Web Push as six new notification kinds. The admin can reactivate a cancelled live. It ships together
with the Phase 08.3, 08.4 and 08.5 releases above, which have never reached production either.

### What ships

- **Six migrations, all expand-only, applied in timestamp order** (COURSE-52; the order
  `ls supabase/migrations` prints):
  1. `20261016171034_courses_member_area_functions.sql` (hand-written): `app.course_member_lessons()`
     (one row per live lesson of every published course of the caller's tenant, through the 08.5
     evaluator, with the caller's own completion, titles only) and `app.course_member_streak()`
     (consecutive local dates with a completion in `tenants.timezone`, anchored on today or
     yesterday; 0 for the `admin_tenant` claim).
  2. `20261016171547_courses_member_area.sql` (generated, create-only): the own-row table
     `course_live_reminders` (one row per membership and live), its index and three policies (select
     and delete own; insert own, refusing the `admin_tenant` claim and a locked live). No update
     policy.
  3. `20261016181946_courses_live_reminder_functions.sql` (hand-written):
     `app.course_live_reminder_user_ids(uuid, boolean)`, the opted-in live memberships of the caller's
     tenant (with or without the access re-check).
  4. `20261016184619_courses_live_notice_functions.sql` (hand-written): `app.course_notice_user_ids()`
     (every live member and support membership, the shop-window audience) and
     `app.live_replay_audience_user_ids(uuid)` (those who open the live door or the course door).
  5. `20261016190702_courses_notice_columns.sql` (generated): the nullable
     `course_lessons.announced_at` and `courses.published_notified_at`.
  6. `20261016190717_courses_course_notice_functions.sql` (hand-written): the idempotent backfill
     `announced_at = created_at` (so the first lessons batch never announces the back catalogue),
     `app.course_audience_user_ids(uuid)` (members and support for whom the course is open) and
     `app.course_lessons_claim_batch(uuid)` (the announcement watermark claim). It sorts after file 5,
     whose column it backfills and reads.

  Every function is `security definer set search_path = ''`, pinned to `app.tenant_id()`, EXECUTE to
  `authenticated` only. The "Phase 8 release" step 1 grep
  (`drop (table|column)|rename|set not null|alter column .* type`) prints nothing for these six
  files. `published_notified_at` stays NULL for existing courses, and a course that is already
  published makes no transition, so the deploy itself sends no notice.
- **The API and the worker** (same image, `ROLE=worker`):
  - the member reads `GET /v1/courses/learn/overview` (Início), `GET /v1/courses/learn/tracks`
    (Trilhas) and `GET /v1/courses/learn/progress` (Meu progresso), behind `requireAuth` and
    `requireModule('courses')` only, `Cache-Control: no-store`. The streak and every number are
    computed on the server, never accepted from the client;
  - the reminder `GET|PUT|DELETE /v1/courses/learn/lives/{liveId}/reminder` (`403 live_locked` for a
    locked live, `409 reminder_closed` for a cancelled or started live; the admin preview answers 204
    and writes nothing);
  - the admin routes `POST /v1/courses/lives/{liveId}/reactivate` (`courses.manage`; `409
    live_not_reactivatable` when the live is not cancelled or its start has passed) and
    `GET /v1/courses/lives/{liveId}/reactivation` (`{ reactivatable }`, decided by the database
    clock);
  - **two new pg-boss queues, worked by the worker**: `courses.live_reminder` (one deferred job per
    live and start, fired 15 minutes before the start, re-checked at fire time) and
    `courses.lessons_batch` (one deferred job per course, 30 minutes after the first new lesson of a
    published course, one grouped notice per batch);
  - **six notification kinds**, delivered in-app and by Web Push through the Phase 7 fan-out (which
    the worker also runs), each with its audience:

    | Kind | When | Who receives it |
    |---|---|---|
    | `courses.course_published` | a course goes `draft → published` (once per 24 h) | every member and support agent, with or without access (shop window); the admin who published is excluded |
    | `courses.lessons_added` | lessons added to a published course, grouped per 30-minute batch | members and support agents for whom the course is open |
    | `courses.live_scheduled` | a live is created with its start ahead, or reactivated ("Live reativada") | every member and support agent (shop window); the admin is excluded |
    | `courses.live_reminder` | 15 minutes before a live's start | members who turned the reminder on and can still open the live |
    | `courses.live_cancelled` | the first cancel of a live | members who turned the reminder on |
    | `courses.replay_available` | a replay lesson is set on a live that ended | those who can open the live or the replay lesson's course |

    Unpublishing or archiving a course retracts its course and lessons notices (keep-and-mark, the
    bell shows "Este conteúdo foi removido."). No notice names the streak.
- **The web:** the five-tab member area (Início, Cursos, Trilhas, Lives, Progresso; bare `/cursos`
  now means Início and the catalogue is `?aba=cursos`); the reminder toggle ("Ativar lembrete" /
  "Lembrete ativado") on Início's next-live card and on the live page before its window, disabled in
  "Ver como aluno"; the six bell rows with their glyphs and deep links; "Reativar live" in the
  cancelled state of the admin live form; the cancel dialog now says who is notified.
- **No new environment variable or secret** on Vercel, Cloud Run or GitHub. Web Push uses the Phase 7
  VAPID keys.

### Order: migrations, then the API and the worker together, then the web

1. **Migrations first, cumulative.** Production still lacks Phase 8's migrations ("Phase 8
   release"), and every release from 08.2 on is still pending. `supabase migration list --linked`
   must list as pending only the earlier releases' files that have not shipped yet (Phase 8's,
   08.2's, 08.3's six, 08.4's three, 08.5's seven) and these six. Anything else means stop and ask.
   Run the 08.4 rehearsal first (`bash scripts/rehearse-course-links-migration.sh` must print
   `rehearsal: PASS`). Then run `supabase db push --linked --include-roles --include-all`, by hand,
   with the brew CLI and the token exported in the shell only (the exception of "Phase 8 release"
   step 1: `deploy-api.yml` pushes without `--include-all`). Never use any other developer-machine
   push.
   **Why the running API keeps working.** All six files are expand-only: one new table, two nullable
   columns, seven new functions and a backfill of a column no older API reads. An 08.5 API (or the
   older revision production really serves) never calls a new function or touches the new table.
   **Why the API must not go first.** An 08.6 API in front of a database without these files fails
   Início (`app.course_member_lessons`), the reminder routes (`course_live_reminders`), every course
   publish and lesson create (`published_notified_at`, `announced_at`), and every live create,
   cancel and replay notice.
2. **The API and the worker together**, as in "Phase 8 release" step 3. The worker must ship in the
   same step: it works `courses.live_reminder` and `courses.lessons_batch`. The API creates the queues
   lazily and arms the jobs, but until the 08.6 worker serves, no reminder fires and no lessons batch
   runs (the jobs wait; a reminder that wakes more than 10 minutes late skips itself as `late`).
3. **The web last.** Vercel builds it from the same push.
   **The window between steps 2 and 3.** The older web keeps working against the 08.6 API: no read it
   makes changed shape. The six new kinds render as the bell's generic row (its
   `genericNotificationRenderer`) until the web ships. Close the window by releasing the web right after the API.
4. **Check the API is serving:**
   `curl -s -o /dev/null -w '%{http_code}' https://api-253040968821.southamerica-east1.run.app/v1/courses/learn/overview`
   prints `401` (the route exists and asks for a Bearer before the module check). `404` means the
   08.6 revision is not serving.

### Turning it on

Nothing new: `courses` is still OFF for every tenant until a `super_admin` turns it on ("Phase 08.3
release", Turning it on). The notices also need the tenant's `notifications` module on (Phase 7);
push reaches only devices where the member enabled it.

### Smoke checks (member, on the homolog host once it serves this release)

Use a test tenant with `courses`, `store` and `notifications` on, one published course and a live
whose start is about an hour ahead. Sign in as a member:
- `/cursos` lands on Início (the five chips, the hero, "Bem-vindo de volta."); `?aba=cursos` is the
  catalogue.
- Turning on the live's reminder shows "Lembrete ativado"; the database holds one waiting
  `courses.live_reminder` job for the live
  (`select count(*) from pgboss.job where name = 'courses.live_reminder' and state = 'created'`).
- As the admin, publishing a draft course writes one `courses.course_published` notification per
  member and support agent, none for the admin
  (`select count(*) from notifications where kind = 'courses.course_published'`), and the member's
  bell shows "Novo curso: …".
- As the admin, cancel the live, then reactivate it from its form ("Reativar live"): the member gets
  "Live cancelada", then "Live reativada".

Remember that hml shares production's database ("Temporary: hml shares production's Supabase, Mux
and Resend"): this release must not reach the `homolog` branch before step 1 has run.

**Deferred to homolog (real device).** Phones cannot reach `*.localhost`, so real Web Push was never
checked locally. On homolog after the deploy: install the PWA on a phone, enable push, turn on the
reminder of a live starting in about 20 minutes and publish a course; both pushes arrive and open the
right `/cursos/...` page. Record it in the 08.6 UAT; until it is run it stays `blocked — not run`.

### Rollback limit

Roll back the web first, then the API and the worker, to an 08.5 revision (never to an 08.3 one, see
"Phase 08.4 release", Rollback limit). The migrations stay: an 08.5 API never reads the new table,
columns or functions. **Never keep the 08.6 web in front of an 08.5 API:** bare `/cursos` links now
mean Início, which reads `GET /v1/courses/learn/overview`, a route an 08.5 API does not have. Waiting
reminder and lessons-batch jobs left in the queue are harmless to an 08.5 worker, which does not work
those queues; they simply wait. Opt-ins stay; after the roll forward a reminder whose fire time
passed more than 10 minutes earlier skips itself as `late`, and the next opt-in or start change arms
a fresh one.

### Manual UAT (hosted)

Record each line in the 08.6 UAT (`/gsd-verify-work 08.6`). A line that is not run stays
`blocked — not run`. These are the VALIDATION "Manual-Only" rows:
- The live reminder and the new-content Web Push arrive on a real phone with the installed PWA, and
  open the right page (above).
- Início, Trilhas and Progresso on a 320 px and a 390 px phone, in light and dark, under the tenant's
  brand, match the UI-SPEC and sketch 011.

## Phase 08.7 release (real profile data)

**Every step below is run by the developer, by hand, in this order.** No plan has run any of them:
production is live, and auto mode blocks Claude from touching it. No command here prints a secret.
This release replaces the sample numbers of `/perfil` with the tenant's own: the admin's owner panel
(Visão geral, Membros, Conteúdo, Eventos, Financeiro, Atendimento) and the member's "Sua atividade"
read a snapshot the worker builds once a day per tenant, after the tenant's local midnight (D-464).
Every number the app cannot measure yet reads "Em breve" (D-455..D-458), and no runtime path draws a
fixture value any more (D-459). It ships together with the Phase 08.3, 08.4, 08.5 and 08.6 releases
above, which have never reached production either.

### What ships

- **Eleven migrations, all expand-only, applied in timestamp order** (INSIGHT-19, EP-64; the order
  `ls supabase/migrations` prints):
  1. `20261018215328_dashboard_snapshots.sql` (generated): the tables `dashboard_snapshots` (one row
     per tenant and local day, readable by the tenant's `admin_tenant` only) and
     `dashboard_member_snapshots` (one row per membership, latest build only, readable by the member
     and the tenant's `admin_tenant`), their indexes and their two select policies. No write policy,
     and the lane roles lose the insert/update/delete/truncate grants.
  2. `20261018215342_dashboard_functions.sql` (hand-written): `app.dashboard_build_snapshot(date)`
     (the builder; it runs only for the zero user of the system lane and refuses a day that is not
     complete yet) and `app.dashboard_area_overview(date)`.
  3. `20261018222400_feed_dashboard_indexes.sql` (generated): `feed_comments_tenant_created_idx` and
     `feed_likes_tenant_created_idx`.
  4. `20261018222405_dashboard_members_functions.sql` (hand-written):
     `app.dashboard_member_actions(date, date)` (the counted-action stream),
     `app.dashboard_member_rows(date)` and `app.dashboard_area_members(date)`.
  5. `20261018225848_dashboard_activity_functions.sql` (hand-written):
     `app.dashboard_member_activity(date)` (the member's own "Sua atividade" numbers).
  6. `20261019003131_dashboard_content_functions.sql` (hand-written): `app.dashboard_area_content(date)`.
  7. `20261019014815_dashboard_events_functions.sql` (hand-written): `app.dashboard_area_events(date)`.
  8. `20261019022113_store_dashboard_indexes.sql` (generated): `store_orders_tenant_paid_idx`.
  9. `20261019022117_dashboard_finance_functions.sql` (hand-written): `app.dashboard_area_finance(date)`.
  10. `20261019032741_dashboard_support_functions.sql` (hand-written): `app.dashboard_area_support(date)`.
  11. `20261019035403_dashboard_overview_functions.sql` (hand-written): the final builder (payload
      version 8), the final `app.dashboard_area_overview(date)` and `app.dashboard_snapshots_prune(int)`
      (the retention sweep: tenant rows older than 8 days before their tenant's local today, at most
      500 per call, executable by `service_role` only).
  12. `20261019111408_dashboard_build_no_rewind.sql` (hand-written, code review WR-01): the builder
      (still payload version 8, so nothing rebuilds) answers false and writes nothing for a day older
      than the tenant's newest snapshot, so a late job never rewinds the latest-only member rows.
  13. `20261019111612_dashboard_prune_keep_newest.sql` (hand-written, code review WR-02): the
      retention sweep never deletes a tenant's newest snapshot, and skips a tenant whose timezone is
      not a known zone instead of aborting the cross-tenant sweep.

  Every `app.dashboard_*` function but the prune is `security definer set search_path = ''` and
  pinned to `app.tenant_id()`. The area and member functions are executable by no role; the builder
  is executable by `authenticated` but refuses every caller but the zero user of the worker's system
  lane (T-08.7-03), so a request can never trigger a build. The "Phase 8 release" step 1 grep
  (`drop (table|column)|rename|set not null|alter column .* type`) prints nothing for these thirteen
  files. The three indexes are plain `create index` on `feed_comments`, `feed_likes` and
  `store_orders`: at the pilot's size each takes well under a second, during which writes to that
  table wait. The snapshot payloads hold ids and numbers only: no name, caption, comment text or
  message text is ever stored (PR-1); labels are joined live when the panel reads.
- **The API and the worker** (same image, `ROLE=worker`):
  - the owner reads under `/v1/dashboard/owner/*`: `overview`, `members`, `members/bands/{band}`,
    `members/{membershipId}`, `members/{membershipId}/lists/{list}`, `content`,
    `content/interactions`, `content/unanswered`, `content/items/{itemId}`,
    `content/items/{itemId}/people/{who}`, `events`, `finance`, `finance/products/{productId}`,
    `finance/buyers/{list}` and `support`. Every one is `GET`, behind `requireAuth`, the area's
    `requireModule` (`events`, `store`, `chat`) and `requireRole('admin_tenant')` (D-462: a member or
    a `support_tenant` gets 403, an id of another tenant a bare 404), `Cache-Control: no-store`. Every
    group under 5 people or orders leaves the server as "menos de 5" with no number (the floor);
  - the member read `GET /v1/dashboard/activity` (`requireRole('member')`, no user-id parameter: the
    caller's own row only, D-463);
  - **two new pg-boss queues, worked by the worker**: `kernel.daily-tenant-dispatch` (the kernel's
    once-a-day-per-tenant dispatcher: every hour it enqueues each active tenant's local yesterday,
    then re-arms itself) and `dashboard.snapshot-build` (one build per tenant and day, concurrency 1,
    a 120 s statement timeout, skipped when that day is already built at the current payload version);
  - **the sweep function `dashboard_snapshots_prune`**, run by the kernel's hourly sweeper
    (`kernel.media-sweep-orphans`) in the admin lane.
- **The web:** both panels on real data with the freshness line ("Números até ontem · atualizados
  hoje às …"), the preparing card until a snapshot exists, "Em breve" on every unmeasured card or
  line, "menos de 5" under the floor, and the areas gated by the tenant's modules (Eventos needs
  `events`, Financeiro `store`, Atendimento `chat`; a hidden `?area=` renders Visão geral, D-460).
  "Ver todos", "Responder" and the member and post links open the screens that exist; "Enviar push" to
  a group and "Recuperar quem está em risco" stay disabled with the "Em breve" pill (D-461).
- **No new environment variable or secret** on Vercel, Cloud Run or GitHub.

### Order: migrations, then the API and the worker together, then the web

1. **Migrations first, cumulative.** Production still lacks Phase 8's migrations ("Phase 8
   release"), and every release from 08.2 on is still pending. `supabase migration list --linked`
   must list as pending only the earlier releases' files that have not shipped yet (Phase 8's,
   08.2's, 08.3's six, 08.4's three, 08.5's seven, 08.6's six) and these eleven. Anything else means
   stop and ask. Run the 08.4 rehearsal first (`bash scripts/rehearse-course-links-migration.sh` must
   print `rehearsal: PASS`). Then run `supabase db push --linked --include-roles --include-all`, by
   hand, with the brew CLI and the token exported in the shell only (the exception of "Phase 8
   release" step 1: `deploy-api.yml` pushes without `--include-all`). Never use any other
   developer-machine push.
   **Why the running API keeps working.** All eleven files are expand-only: two new tables, three new
   indexes and new functions. An 08.6 API (or the older revision production really serves) never
   reads the new tables or calls a new function.
   **Why the API and the worker must not go first.** An 08.7 API in front of a database without
   these files answers every `/v1/dashboard/*` read with an error (`dashboard_snapshots` does not
   exist), and an 08.7 worker's first dispatch fails every build (`app.dashboard_build_snapshot`).
2. **The API and the worker together**, as in "Phase 8 release" step 3. The worker must ship in the
   same step: it works `kernel.daily-tenant-dispatch` and `dashboard.snapshot-build`, and **its first
   boot dispatches every active tenant at once** (a separate boot singleton), so every tenant's
   snapshot for yesterday is built within minutes, one tenant after another. Until a tenant's snapshot
   exists its panels show the preparing card ("Seus números estão sendo preparados" for the admin,
   "Sua atividade está sendo preparada" for the member), never a sample. The hourly re-arm then keeps
   the cadence: each tenant is rebuilt once after its local midnight.
3. **The web last.** Vercel builds it from the same push.
   **The window between steps 2 and 3.** The older web keeps drawing the sample panels; it calls none
   of the new routes. Close the window by releasing the web right after the API.
4. **Check the API is serving:**
   `curl -s -o /dev/null -w '%{http_code}' https://api-253040968821.southamerica-east1.run.app/v1/dashboard/owner/overview`
   prints `401` (the route exists and asks for a Bearer). `404` means the 08.7 revision is not
   serving.
5. **Check the first builds ran** (a few minutes after the worker revision serves, read-only, in the
   SQL editor): `select count(*), max(built_at) from dashboard_snapshots` counts one row per active
   tenant, and `select state, count(*) from pgboss.job where name = 'dashboard.snapshot-build' group
   by state` shows `completed` rows and no `failed` ones.

### Turning it on

Nothing to turn on: the panels are not a tenant module. The owner panel stays visible to
`admin_tenant` only and "Sua atividade" to `member` only, as before. Each area follows the tenant's
existing module flags (D-460).

### Smoke checks (on the homolog host once it serves this release)

- As a tenant's admin, `/perfil` → Visão geral shows "Números até ontem · atualizados hoje às …"
  after the first build, with real counts (the members card equals the tenant's active members).
- As a member, "Sua atividade" shows the member's own numbers with the same freshness line, and "Em
  breve" on the usage block (D-457).
- On a tenant with `store` and `chat` off, the admin sees four areas (Visão geral, Membros, Conteúdo,
  Eventos; the local lab tenant `rede-lab` is set up this way), and `?area=financeiro` renders Visão
  geral.
- `GET /v1/dashboard/owner/overview` with a member's session answers `403`.

Remember that hml shares production's database ("Temporary: hml shares production's Supabase, Mux
and Resend"): this release must not reach the `homolog` branch before step 1 has run.

### Connection budget

Two more queues on the worker, each at concurrency 1: the worker now works 14 queues
(`notifications.push-send` at 4, the other 13 at 1), so the theoretical worst case is 17 handlers in
a database phase against `DATABASE_POOL_MAX=10` (up to 7 wait briefly inside postgres.js; nothing
holds-and-waits), and 17 pg-boss pollers on the same `max: 2` session pool. The per-instance pooler
clients (6 per api, 13 per worker) and the formula in "Connection budget (Pro)" do not change. The
nightly build holds one connection for at most 120 s per tenant, one tenant at a time. *(Historical:
Phase 09.2 restated those counts per project, 4 and 6 for a tenant project and 7 and 16 for the central
one, in "Connection budget (Pro)".)*

### Rollback limit

Roll back the web first, then the API and the worker, to an 08.6 revision. The migrations stay: an
08.6 API never reads the snapshot tables or calls a `dashboard_*` function, and the snapshot rows are
harmless (the prune stops with the 08.7 worker; they stay until the next roll forward prunes them).
**Never keep the 08.7 web in front of an 08.6 API:** every panel would read a route the older API
does not have and show its error card. Dispatch and build jobs left in the queue are harmless to an
08.6 worker, which does not work those queues; after the roll forward the boot dispatch rebuilds
every tenant.

### Manual UAT (hosted)

Record each line in the 08.7 UAT (`/gsd-verify-work 08.7`). A line that is not run stays
`blocked — not run`. These are the VALIDATION "Manual-Only" rows:
- The panels read correctly with "Em breve", the preparing card and the freshness line on a real
  tenant after one nightly build, as a member and as an admin, against the UI-SPEC.
- The privacy policy item of the "Production gate (D-12)" go-live list (D-462).

## Phase 09 release (Rede social)

**Every step below is run by the developer, by hand, in this order.** No plan has run any of them:
production is live, and auto mode blocks Claude from touching it. No command here prints a secret.
This release adds the toggleable **Rede social** module (key `social`, off for every tenant until the
`super_admin` turns it on): members follow each other, publish their own feed posts that only their
followers read in the new Explorar tab, and talk to nobody they do not follow. Início stays the
organization's voice. Turning `social` off hides all of it again without deleting a row (D-483).

### What ships

- **Fourteen migrations, all expand-only, applied in timestamp order** (SOCIAL-10, EP-29; the order
  `ls supabase/migrations` prints, all after `20261019152008_email_allowlist_hooks.sql`; items 11 to 14
  are the gap round of 2026-10-20):
  1. `20261019202758_social_module_key.sql` (generated): `tenant_modules_key_chk` re-created one value
     wider (`social` last). No backfill row: the module is off for every existing tenant.
  2. `20261019204645_social_gate_seam.sql` (hand-written): the kernel declares `app.social_enabled()`
     and `app.social_visible_author_ids()` as stubs, so the policy of the next file can resolve them.
  3. `20261019204728_social_follows.sql` (generated): the table `social_follows` (one row per
     follower, followee and tenant) with own-row RLS: a member reads only the rows they are a party
     to, inserts only their own follow of a live member of the same tenant, deletes only their own.
  4. `20261019204737_social_functions.sql` (hand-written): the bodies of the two seam functions and
     `app.social_counts(membership)` (the two public counts, two integers and nothing else).
  5. `20261019211658_feed_social_visibility.sql` (generated): `feed_posts.visibility` (`tenant` by
     default, so every existing post stays the organization's voice) and `feed_posts.deleted_by_user_id`,
     their checks, and the two restrictive policies `feed_posts_social_gate` (a member post is read
     only while `social` is on, only by its author, the author's live followers, the tenant admin and
     the system lanes) and `feed_posts_social_insert_gate`. Comments and likes inherit the gate.
  6. `20261019214205_feed_social_indexes.sql` (generated): three partial indexes on `feed_posts`
     (`feed_posts_tenant_followers_created_idx`, `feed_posts_tenant_org_created_idx`,
     `feed_posts_tenant_org_nocommunity_created_idx`), the ones the measured plan of
     `09-03-SPIKE.md` chose. Plain `create index`: writes to `feed_posts` wait for the build, well
     under a second at the pilot's size.
  7. `20261019220306_feed_social_locked.sql` (hand-written): `app.feed_social_locked_author` and
     `app.feed_social_locked_comment`, the two security-definer lookups behind "Siga para ver". Each
     answers one fact and pins the caller's tenant.
  8. `20261019221240_feed_social_media_gate.sql` (hand-written): `app.media_asset_hidden` re-created
     (same signature) so a video carried only by posts the caller cannot see mints no playback token.
  9. `20261019223247_media_duration_cap.sql` (generated): `media_assets.duration_cap_seconds`, one
     nullable column and its check.
  10. `20261019225153_moderation_post_removed.sql` (generated): the two `moderation_log` checks
      re-created one value wider (`post_removed`, `feed_post`).
  11. `20261020123217_social_audience_revocation.sql` (hand-written): `app.media_asset_hidden`
      re-created again (same signature) so a followers-only video whose post was removed, by the
      moderator or by its author, stays closed instead of becoming playable by anyone who knows its id.
  12. `20261020123622_feed_social_member_write_gate.sql` (generated): five restrictive policies on the
      member lane: no hard delete of a post or a comment it did not write
      (`feed_posts_member_delete_gate`, `feed_comments_member_delete_gate`) and no insert, update or
      delete of the media rows of a post it did not write (`feed_post_media_member_insert_gate`,
      `feed_post_media_member_update_gate`, `feed_post_media_member_delete_gate`).
  13. `20261020123631_feed_member_update_guard.sql` (hand-written): the BEFORE UPDATE trigger
      `feed_posts_member_update_guard` on `feed_posts`: on a post it did not write a member may move only
      `like_count` and `comment_count`, and no member may change a post's author, audience, community or
      tenant. It is a guard and not a policy because the counter triggers run with the invoker's rights,
      and an UPDATE policy would silently filter those counter updates to zero rows instead of refusing
      the forbidden ones.
  14. `20261020123859_social_can_read_for.sql` (hand-written): `app.social_can_read_for(user, author)`,
      the explicit-user read test the notifications worker uses so a reply notice reaches only someone
      who may still read the thread. It answers about another user only to the system lane, so it is
      not a way to ask who follows whom.

  The "Phase 8 release" step 1 grep (`drop (table|column)|rename|set not null|alter column .* type`)
  prints nothing for these fourteen files; it was re-run over files 11 to 14 for this release and
  printed nothing. The only `DROP` statements are the three `DROP CONSTRAINT` lines of files 1 and 10,
  each followed by the same constraint re-added wider (files 11 to 14 contain no `DROP` statement; the
  word appears only in comments); the audit log's immutability triggers fire on rows, never on DDL, and
  are untouched.
- **The API and the worker** (same image, `ROLE=worker`). New routes, every one behind `requireAuth`
  and `requireModule('feed')`:
  - `GET /v1/feed?scope=explorar` (following-only, chronological, never ranked; 403 for a support
    user, 404 `MODULE_DISABLED` while the tenant lacks `social`) and the Reels "Todos" mix
    (`GET /v1/feed?media=video`: the organization's videos plus those of the people the caller
    follows). Início and the community lanes never list a member post;
  - `GET /v1/feed/posts/{postId}` answers 403 `follow_required` (with the author, and only the
    author) to a member who does not follow the post's author; likes, comments, replies and threads
    on a post the caller cannot read answer 403 `follow_required` without the author;
  - the six `/v1/social` routes (follow, unfollow, batch state, the caller's own followers and
    following lists, a member's public counts), behind `requireModule('social')` and the
    `social.participate` permission (role `member` only);
  - `GET /v1/members` (the directory) is open to a member while `social` is on; it still hides blocked
    members;
  - `GET` and `PUT /v1/platform/tenants/{id}/modules/social/settings` (the `super_admin`'s member
    media limits);
  - `DELETE /v1/feed/posts/{postId}` by a holder of `moderation.manage` removes a member's post,
    writes the `post_removed` row to the moderation log in the same transaction and tells nobody;
  - **one new notification kind**, `feed.post_commented`: the author of a member post gets one in-app
    row and one push for a first-level comment by someone else (D-477). It rides the existing
    `notifications.push-send` queue. **No new queue, no new job.** Publishing a member post and
    following someone notify nobody (D-476);
  - **behavior changes of the gap round (2026-10-20), no new route:** a reply notice no longer reaches
    a recipient who lost access to a followers-only thread (unfollowed, blocked author, `social` off);
    every member upload, whatever its purpose, draws from half of the byte ceiling, and a pending
    member video holds its snapshotted duration cap in the member minutes share until it is ready,
    rejected, failed or retired; a member video the provider cannot measure ends `failed`
    (`transcode_failed`); an accepted member photo is judged at complete by the size declared at start.
- **The web:** the Início | Explorar chip row and "Encontrar pessoas", the member composer (photos and
  video within the tenant's limits, no PDF, no community), the "Siga para ver" screen, the Seguir
  button and the counts on a member profile, the private Seguidores and Seguindo lists, the moderator's
  "Remover publicação", the Rede social row of the platform panel with its confirmation and its
  "Configurar limites" sheet.
- **No new environment variable or secret** on Vercel, Cloud Run or GitHub.

### Order: migrations, then the API and the worker together, then the web

1. **Migrations first, cumulative.** `supabase migration list --linked` must list as pending only the
   files of earlier releases that have not shipped yet and these fourteen. Anything else means stop and ask.
   Then run `supabase db push --linked --include-roles --include-all`, by hand, with the brew CLI and
   the token exported in the shell only (the exception of "Phase 8 release" step 1: `deploy-api.yml`
   pushes without `--include-all`). Never use any other developer-machine push, and never run
   `pnpm db:seed` against a hosted project: the seed turns `social` on for the local `rede-lab` and
   that is a local fixture, not a production default.
   **Why the running API keeps working.** All fourteen files are expand-only: one table, three nullable
   or defaulted columns, three indexes, new functions (one of them re-created twice), two constraints
   re-created wider, five restrictive policies and one trigger. An older API ignores the new columns,
   the table and the functions, and the default `visibility = 'tenant'` makes every post it writes the
   organization's voice, which the insert policy accepts. The five policies and the trigger bind the
   `member` role only (they pass every other lane at once), and the trigger lets the like and comment
   counters move, so the staff and system lanes an older API writes through, and the counters it
   moves, are unaffected.
   **Why the API and the worker must not go first.** A Phase 9 API in front of a database without
   these files answers the feed with an error (`feed_posts.visibility` does not exist) and fails every
   `/v1/social` read.
2. **The API and the worker together**, as in "Phase 8 release" step 3. The worker must ship in the
   same step: it sends the push of the comment notice. Until the Phase 9 worker serves, the in-app row
   exists and the push waits in the queue.
3. **The web last.** Vercel builds it from the same push.
   **The window between steps 2 and 3.** The older web keeps working against the Phase 9 API: no read
   it makes changed shape, and no tenant has `social` on yet. Close the window by releasing the web
   right after the API.
4. **Check the API is serving:**
   `curl -s -o /dev/null -w '%{http_code}' https://api-253040968821.southamerica-east1.run.app/v1/social/me/following`
   prints `401` (the route exists and asks for a Bearer). `404` means the Phase 9 revision is not
   serving.

### Turning it on

Nothing is on after the deploy: `social` is off for every tenant. To turn it on for one tenant:

1. **Read the "Ativar a Rede social" item of "Production gate (D-12)" first** and settle it with the
   tenant (terms of use, community rules and privacy policy for third-party content). The platform
   confirmation quotes that item by name.
2. In the platform panel, open the tenant's Módulos tab, switch Rede social on and confirm. It needs
   Feed on (the switch is locked and says so otherwise).
3. Open "Configurar limites" and set the member media limits (photos per post and size, whether video
   is allowed and its seconds and size). The defaults apply until you do, and a change counts for new
   uploads only.

The tenant's flags sit in a 30 s cache per API instance, so the first members to reload may wait that
long. A member does not need to sign in again.

### Smoke checks (on the homolog host once it serves this release)

- On a tenant with `social` on, a member publishes a photo from Explorar; a follower reads it in
  Explorar and not in Início; a member who does not follow the author opens the link and sees only the
  author and "Seguir"; after Seguir the same link shows the post.
- The tenant's admin sees the post in Explorar and removes it through the menu; the follower no longer
  sees it, and the link is the standard "Publicação não encontrada" screen.
- `GET /v1/feed?scope=explorar` with a `support_tenant` session answers `403`.
- On a tenant with `social` off, the chip row is absent, `?aba=explorar` reads as Início and a member
  post's link is the standard not-found screen.

### Connection budget

No new queue and no new job: the worker still works the queues of "Connection budget (Pro)" (the
comment notice reuses `notifications.push-send`). The new reads are single statements on the request's
transaction; the feed-query budget tests pin Explorar and Reels "Todos" at one statement each.

### Rollback limit

**Turn `social` off for every tenant that has it on before rolling the API back.** The restrictive
policy hides every member post at the database while `social` is off, so even an older API that
knows nothing of `visibility` never lists one; without that step an older API would list a follower's
member post as an ordinary Início post. Then roll back the web first, then the API and the worker.
The migrations stay: the older API ignores the new columns, the table and the functions, and the member-lane
policies and the guard bind role `member` only, so an older API, which writes through the staff and system
lanes, is unaffected by them. Posts, follows and log rows already written are kept and come back when
`social` is turned on again.
**Never keep the Phase 9 web in front of an older API:** the chip row, the composer and the follow
buttons would call routes the older API does not have.

### Manual UAT (hosted)

Record each line in the Phase 09 UAT (`/gsd-verify-work 09`). A line that is not run stays
`blocked — not run`. These are the VALIDATION "Manual-Only" rows:
- The designed screens (chip row, empty states, "Siga para ver", counts block, lists, member composer,
  platform row and sheet) on a real phone, light and dark, under a tenant brand, and the designer's
  review of sketch 012.
- The installed PWA on iPhone and Android: the composer, Explorar, "Siga para ver" and Reels opened
  from Explorar.
- The hosted push test: a first-level comment on a member post reaches its author as a banner and as a
  bell row, once.
- A member uploads a video longer than the tenant's cap and the asset ends `rejected` (the local runs
  use the fake provider).
- The "Ativar a Rede social" go-live item below, settled with the user before any tenant is enabled.

## Phase 09.1 release (access by payment gateway)

**No step below is performed by an automated run, and every command is a command for the developer to
run by hand, in this order.** No plan has run any of them: production is live, and an agent run of this
phase may not enable a production Auth hook, push a migration or an auth configuration to a hosted
project, deploy a service or create a cloud secret (PR-8). The repository only makes the human steps
safe: `scripts/guard-auth-hooks.sh` checks the hook blocks, `docs/deploy/payments-hooks-lockout.sql`
proves who the hooks would refuse, and the two deploy workflows carry the new env and secret. No command
here prints a secret; do not paste a key into a terminal that records history, a chat or an issue.

This release adds the toggleable **Pagamentos** module (key `payments`, off for every tenant until the
`super_admin` turns it on): a tenant admin connects a payment gateway with a webhook token, registers the
access products and the store products that map to the gateway's products, and may turn on a **gate** so
that only people with an active access (paid, or released by hand) may use the community. A cancelled,
late, refunded or charged-back subscription cuts the member's access at the next request, without
touching their membership, profile or content; a renewal returns them.

### What ships

- **Twelve migrations, all expand-only, applied in timestamp order** (the order `ls supabase/migrations`
  prints, all after `20261020123859_social_can_read_for.sql`):
  1. `20261020225247_access_grants.sql` (generated): `public.access_grants`, the per-tenant, per-e-mail
     access record (source `manual` or `gateway`), row-level security on with zero policies. It also
     re-creates `tenant_modules_key_chk` one value wider (`payments` last, no row inserted: the module is
     off for every existing tenant).
  2. `20261020225255_access_gate_functions.sql` (hand-written): `app.access_gate_on`,
     `app.access_effective`, `app.access_state`, `app.membership_access_cut`, `app.access_cut_user_ids` and
     the `_gated` twins of the two 08.1 membership lookups. The old lookups are untouched, so the revision
     still serving during the push keeps working.
  3. `20261020230436_memberships_user_idx.sql` (generated): `memberships_user_idx` on `(user_id)`, the
     index the coarse token hook uses.
  4. `20261020230440_access_hooks.sql` (hand-written): the bodies of the two Auth hook functions replaced
     with `create or replace` **under the same names** (`hook_custom_access_token_allowlist`,
     `hook_before_user_created_allowlist`), ACLs repeated. The production hooks stay `enabled = false`.
  5. `20261020230441_access_allowlist_migrate.sql` (hand-written): `public.migrate_email_allowlist_to_access_grants()`
     and its single call. It copies the rows of the retiring global `email_allowlist` once, as manual
     accesses per tenant (a `liberado` row becomes an active release in each tenant where the e-mail has a
     live membership, a `bloqueado` row a manual block there; rows with no membership are counted and
     dropped). The table is left in place and nothing reads it afterwards.
  6. `20261020234833_payments_tables.sql` (generated): `payment_integrations` (the webhook token, stored
     only AES-256-GCM sealed), `payment_products` (the gateway-product to tenant/kind/target map) and
     `payment_events` (the inbox and replay memory, no payload column).
  7. `20261020234844_payments_functions.sql` (hand-written): `app.payments_gateway_mode()`,
     `app.payments_checkout_url(uuid)`, `app.payment_events_prune(int)` (180 days, `service_role` only) and
     the foreign key from `access_grants` to `payment_products`.
  8. `20261021001032_store_gateway_orders.sql` (generated) and
  9. `20261021001035_store_gateway_functions.sql` (hand-written): the store side. `store_orders.provider`
     is re-created as a lower-case format check (`none` or `^[a-z][a-z0-9_]{1,30}$`, wider than before), one live order per
     gateway reference, `app.store_gateway_purchase` / `app.store_gateway_revoke` (`service_role` only),
     `payment_products_target_fk`, and `app.store_purchase` now refuses a non-holder of a tenant that has a
     gateway (the simulated free unlock is closed in the database for such a tenant).
  10. `20261021004250_payment_events_recurring.sql` (generated): `payment_events.recurring boolean not null
      default false`. **The new API records it on every event, so this file must be applied before the new
      API revision serves.**
  11. `20261021012916_dashboard_exclude_cut.sql` (hand-written): four dashboard member-population functions
      re-created (same signatures, same owner-only ACL) so a cut member leaves the active-member figures at
      the next nightly build.
  12. `20261021020907_push_devices_cut_members.sql` (hand-written): `app.push_subscriptions_delete_dead`
      re-created (same signature) so a cut member's push devices count as dead.

  The "Phase 8 release" step 1 grep (`drop (table|column)|rename|set not null|alter column .* type`) prints
  nothing for these twelve files (re-run for this release; run it again before the push). The only `DROP`
  statements are two `DROP CONSTRAINT` lines, files 1 and 8, each followed by the same constraint re-added
  wider.
- **The API and the worker** (same image, `ROLE=worker`). The public webhook `POST /v1/webhooks/{provider}/{integrationId}`
  (HMAC over the received bytes against the sealed token, recorded once, queued once; 256 KiB cap); the
  module `@rede-social/module-payments` mounted at `/v1/payments` (ten admin routes, plus the Acessos and
  Eventos lists), all behind `requireAuth`, `requireModule('payments')` and the admin-only
  `payments.manage`; `GET /v1/me/subscription` (reachable while the member is cut); `requireAuth` answers
  `403 SUBSCRIPTION_PENDING` for a cut member and `403 MEMBERSHIP_BLOCKED` for a manual block of a gated
  tenant; sign-up and join ask the tenant's own gate (`403 EMAIL_NOT_ALLOWED` only when the tenant's gate is
  on and the e-mail has no active access). **One new worker queue, `kernel.payment-event`** (the apply job,
  payload `{ eventId }` only); the sweep function `payment_events_prune` rides the existing prune job. The
  kernel code is `packages/core/server/payments/`; the one real adapter is `kiwify` (the `fake` adapter is
  registered for local and test use only).
- **The web:** `/configuracoes/pagamentos` (tabs Configuração, Acessos, Eventos), the cut screen
  `/assinatura-pendente`, the no-access notice on sign-up, login and Participar, the **Assinatura pendente**
  pill and filter on Membros, the Pagamento block of the Loja product form, the gateway checkout link on the
  product page, the "Compra confirmada" bell row and push, and the Pagamentos row of the platform Módulos
  page. Both new authenticated routes are under the build-output gate (`scripts/check-static-routes.sh`).
- **New secret and env on the API and the worker:** the secret `payments-secret-key-prod` mounted as
  `PAYMENTS_SECRET_KEY`, and `PAYMENTS_PROVIDERS=kiwify`. On the API only, `API_PUBLIC_URL` (its public
  origin, so the webhook URL shown to admins is not an internal Cloud Run host). `PAYMENTS_SECRET_KEY_ID`
  defaults to `1`; set it only when the key is rotated. `assertProductionEnv` refuses to boot when
  `PAYMENTS_PROVIDERS` lists a real gateway and `PAYMENTS_SECRET_KEY` is missing or does not decode from
  base64 to exactly 32 bytes. The hosted `PAYMENTS_PROVIDERS` names only the real gateway, never `fake`:
  its signature is a plain HMAC anyone could forge.

### Order: migrations, then the API and the worker, then the web

1. **Create the secret first** (project `api-dere-social`). A secret that `deploy-api.yml` references but
   that does not exist fails the deploy loudly, which is why this comes before the push that triggers it.
   Generate 32 random bytes in base64 and store them without echoing the value:
   `openssl rand -base64 32 | gcloud secrets create payments-secret-key-prod --data-file=- --project=api-dere-social`
   Then give the runtime service account access, as for the VAPID secrets:
   `gcloud secrets add-iam-policy-binding payments-secret-key-prod --member=serviceAccount:<RUNTIME_SA> --role=roles/secretmanager.secretAccessor --project=api-dere-social`
   **Do not rotate this key casually:** every stored webhook token is sealed with it, and a rotation needs
   a re-seal (a new `PAYMENTS_SECRET_KEY_ID`); losing it means every tenant must paste its token again.
   The same push also mounts `vercel-token-prod` and `supabase-pat-prod` (quick 261021-eks, see "Custom
   domains"), so confirm both exist and are readable by the runtime service account before it, for the
   same reason.
   **Homolog.** Create `payments-secret-key-hml` in `rede-social-hml` before the next push to `homolog`
   (the deploy mounts it on both services). **While hml shares production's database
   (`HML_SUPABASE=shared-with-production`) its secret holds the SAME value as production's**, because a
   webhook token sealed by one environment must open in the other. Copy it without printing it:
   `gcloud secrets versions access latest --secret=payments-secret-key-prod --project=api-dere-social | gcloud secrets create payments-secret-key-hml --data-file=- --project=rede-social-hml`
   Also define the GitHub environment variable `API_PUBLIC_URL` on `homolog` (the hml API's public
   origin); the hml preflight refuses an empty value and production's origin. Once hml is isolated its key
   may differ, because the databases differ.
2. **Migrations first, cumulative.** `supabase migration list --linked` must list as pending only the
   files of earlier releases that have not shipped yet and these twelve. Anything else means stop and ask.
   Check the old list before the push so you know what file 5 of the list above will copy:
   `select count(*) from public.email_allowlist;`
   `deploy-api.yml` pushes the database (`supabase db push --include-roles`) before it pushes the auth
   configuration and before it deploys any service. If the list shows older pending files, use the
   by-hand exception of "Phase 8 release" step 1 (`--include-all`, brew CLI, token in the shell only).
   **Why the new API must not go first.** It calls `app.access_state` and the `_gated` lookups on every
   request and inserts `payment_events.recurring` on every delivery, so an API in front of a database
   without these files answers 500. Only file 10 is strictly ordered before the API (the others are
   `create or replace` with identical signatures or new objects the older API never calls), but the
   pipeline applies all twelve first, which satisfies every ordering.
   **Why the running API keeps working during the push.** Everything is additive: new tables, new functions,
   two re-created function bodies with identical signatures, one constraint widened, one column with a
   default. The older revision ignores all of it. The hook functions are replaced even though the
   production hooks stay disabled, which changes nothing for a login.
3. **The API and the worker together**, as in "Phase 8 release" step 3. The worker must ship in the same
   step: it consumes `kernel.payment-event` and the push of the "Compra confirmada" notice. Until it
   serves, a recorded delivery waits in state `received` and is applied when it does. The new revision
   emits only optional contract keys (`subscriptionPending`, a purchase block on the product, a join state),
   so the web still serving keeps parsing every answer.
4. **The web last.** Vercel builds it from the same push. Release it right after the API.
5. **Check the API is serving:**
   `curl -s -o /dev/null -w '%{http_code}' https://api-253040968821.southamerica-east1.run.app/v1/me/subscription`
   prints `401` (the route exists and asks for a Bearer). `404` means the Phase 09.1 revision is not
   serving. Then confirm the variables landed:
   `gcloud run services describe api --region=southamerica-east1 --project=api-dere-social --format='value(spec.template.spec.containers[0].env)'`
   shows `PAYMENTS_PROVIDERS` and `API_PUBLIC_URL` and no secret value.

### Webhook registration

Per tenant, after the `super_admin` has switched the module on and the tenant admin opens
Configurações → Pagamentos:

1. The Integração card shows the **webhook URL**: `<API origin>/v1/webhooks/<provider>/<integration id>`
   (for example `https://api-253040968821.southamerica-east1.run.app/v1/webhooks/kiwify/<id>`). The id is
   derived from the tenant and the provider, so the URL is known before any token exists and never
   changes. It is not a secret; the signature is the authentication.
2. In the gateway's vendor panel create a webhook with that URL for all products and select **all ten
   triggers**: `compra_aprovada`, `compra_reembolsada`, `chargeback`, `subscription_late`,
   `subscription_canceled`, `subscription_renewed`, `compra_recusada`, `boleto_gerado`, `pix_gerado`,
   `carrinho_abandonado`.
3. Paste the **token** the vendor panel shows into the Pagamentos screen and save. It is write-only: it is
   stored sealed, never shown again, and replaced by saving a new one (the old one stops verifying at
   once).
4. Use the vendor's **"Testar Webhook"** once. The delivery must show up in the Eventos tab as an event
   whose product is unknown (the test deliveries carry product ids no tenant has mapped), never as a
   rejection. A delivery the vendor panel reports as failed (HTTP 403) means the token or the URL is
   wrong; HTTP 404 means a wrong integration id.
5. Register the access product(s) and map the store products (Produtos de acesso; the Pagamento block of
   the product form), with the gateway's product id exactly as the vendor shows it. Only then turn the
   gate on (see "Enabling the production Auth hooks" for the login side).

The adapter was written from the vendor's public documentation and synthetic data. No real delivery has
been observed yet: `packages/core/tests/fixtures/payments/kiwify/CAPTURE.md` is the runbook (plan 09.1-20)
that replaces the fixtures with redacted real captures and settles which signature variant is real and what a
mid-period cancel sends. **Do not turn the gate on for a tenant that charges real money before that capture
is done.**

### Switches and defaults

- The `payments` module is **off for every tenant** after the deploy: no migration writes a `tenant_modules`
  row. A `super_admin` turns it on per tenant from Plataforma → the tenant → Módulos (the row notes when the
  Loja is off, and turning it off asks for a confirmation that names the tenant).
- The **gate is off by default** (`settings.gate` absent). Nothing changes for any member of any tenant
  until a tenant admin connects a gateway, registers an access product and turns the gate on in
  Pagamentos (it refuses with `gate_requires_setup` before an integration and a product exist; the switch
  offers to release the members who already exist as manual accesses, so turning it on cuts nobody
  unintentionally).
- The **store keeps its simulated purchase** for a tenant with no gateway integration. The moment a tenant
  connects a gateway, `app.store_purchase` refuses a non-holder in the database and the product page shows
  the gateway checkout link (or a disabled "Indisponível" button when the product has none).
- Staff (`admin_tenant`, `support_tenant`) and platform admins are never cut. A manual block outranks a cut.
  A cut changes no post, comment, like, profile, progress or membership row and writes no moderation-log row.

### Enabling the production Auth hooks (human only)

The two access hooks are shipped `enabled = false` in `[remotes.production.auth.hook.*]` and **no agent
run of this phase changes that value**. The sign-up and join checks (WR-01) no longer depend on them. The
hooks add one thing: GoTrue itself refuses a token to an account that has no door open, which also closes
GoTrue's own creation paths (`inviteUserByEmail`, `generateLink`, OAuth) for an e-mail with no active access.

**WR-01 is closed by construction.** The gate is off per tenant by default, and the coarse token hook
admits any person with a live membership in an ungated tenant (assumption A-P1), so enabling the production
hooks locks out nobody while every tenant is ungated. The report below proves it on real data. The sign-up
and join pre-checks no longer read the retired global list: an ungated tenant admits any e-mail again, which
re-opens sign-up that the empty global list of quick 261018-owq had closed.

**WR-02 is closed by the guard.** A `[remotes.<name>]` table inherits the base hook blocks (enabled locally),
so a hosted environment without its own two explicit blocks would turn the hooks on at the next
`supabase config push`. `scripts/guard-auth-hooks.sh` (run as `pnpm guard:hooks` in the CI `static` job and as
a step before `config push` in both deploy workflows) fails with the remote and the hook named when a remote
lacks `[remotes.<name>.auth.hook.before_user_created]` or `[remotes.<name>.auth.hook.custom_access_token]`,
when one has no explicit `enabled = true|false` or no `uri = "pg-functions://postgres/<schema>/<function>"`,
and when any enabled hook points at a function no migration defines (GoTrue would answer 500 on every login
of every community, and the identity is shared across them). Table names match exactly (`remotes.prod` never
satisfies `remotes.production`). It reads files and enables nothing.

Preconditions, then the six steps:

- The twelve Phase 09.1 migrations are in production and the API and the worker serve this release (the
  hook functions of file 4 are the ones GoTrue will call).
- `pnpm guard:hooks` is green locally.

1. **Confirm the migrations are in production.** In the SQL editor of the hosted project:
   `select to_regprocedure('app.access_gate_on(uuid)') is not null as gate, to_regprocedure('public.hook_custom_access_token_allowlist(jsonb)') is not null as hook;`
   must return `true | true`, and `select count(*) from supabase_migrations.schema_migrations where version >= '20261020225247';`
   must return 12 (more when later releases are in).
2. **Run the lockout report** `docs/deploy/payments-hooks-lockout.sql` in the same SQL editor. It is one
   read-only SELECT that calls the real token hook once per account. **An empty `locked_out` list is the go
   signal**; every row that is listed must be someone you intend to refuse. The e-mails in it are internal:
   do not paste the result into a ticket.
3. **Review the `gate_on` rows.** Those are the only tenants where the hook can refuse a member at all.
4. **Flip both values in one commit**, by hand: in `supabase/config.toml` change `enabled = false` to
   `enabled = true` in `[remotes.production.auth.hook.before_user_created]` and
   `[remotes.production.auth.hook.custom_access_token]`. Order rule: the migrations that create the functions
   are pushed before any hook is enabled, and the enable is its own commit, never bundled with code.
5. **Let the deploy do it.** Merging that commit to `master` runs `deploy-api.yml` (reviewer approval): the
   guard step, then `supabase config push`. Alternatively, with your own token in the shell:
   `supabase config push --project-ref qjjhtduxquvlfppybpqq --yes`.
6. **Smoke**, with the hooks on: (a) the `super_admin` logs in; (b) a member of an ungated tenant logs in;
   (c) a member of a gated tenant with no access is refused at sign-in with the login notice, and one with
   access logs in; (d) a throwaway sign-up on an ungated tenant works and on a gated tenant with no access
   shows "Seu acesso ainda não foi liberado."

**Rollback.** Set both values back to `false` and push (or switch the hooks off in Dashboard →
Authentication → Hooks). It applies at the next token refresh (about 1 h or less).

**The limit the user accepted on 2026-10-20 (assumption A-P26).** With the hooks on, a member who is cut in
their ONLY tenant meets the login notice after the access token lapses (the token hook refuses the refresh),
not the "Assinatura pendente" screen; a member who is cut in one tenant but has active access in another keeps
the session, because the identity is shared. With the hooks off (today's production) the cut member lands on
the cut screen at their next request. Adding one disjunct "any live membership" to the token hook reverses it.

### Rollback limit

Roll back the web first, then the API and the worker, as in "Phase 8 release". The migrations stay and are
expand-only. The old `email_allowlist` table is left in place and no code reads it; dropping it belongs to a
later contract release. The widened `store_orders.provider` check stays. **Turn the gate off for every tenant
that has it on before rolling the API back:** an older revision does not know the gate (it asks the 08.1
lookups, which do not read it), so while the gate is on it would admit the cut members again, and the store
stays closed in the database for a tenant with a gateway. Rolling the API back also removes the webhook
route: a tenant with a gateway integration then receives no events (the vendor retries and reports failures
in its own panel) until the revision returns, and the events already recorded wait in `received`.

### Manual UAT (hosted)

Record each line in the Phase 09.1 UAT (`/gsd-verify-work 09.1`); a line that is not run stays
`blocked — not run`. Each depends on a deployed environment, and the first four on the real captures of plan
09.1-20:
- The real delivery of each of the ten triggers reaches the Eventos tab with the right state and no
  rejection, and "Testar Webhook" lands as an unknown product.
- The cut and the return of a real subscriber: a real cancel (and a late payment) cuts the member at their
  next request, a renewal returns them, with no notification to the admin and no change to the member's
  content.
- A real store purchase unlocks the community for the buyer at the amount paid, and a real refund locks it.
- The "Compra confirmada" notice on a real device: one bell row and one push, opening `/loja/<id>`.
- The designed screens (Pagamentos tabs, the cut screen, the no-access notice, the Membros pill) on a real
  phone, light and dark, under a tenant brand, and the designer's review of sketch 013.
- The hooks enabled on production per the six steps above, with the smoke list.

## Phase 09.2 release (database per tenant)

**No step below was performed by an automated run, and every command here is for the developer to run by
hand, in this order.** Production is live and an agent run of this phase may not create a cloud secret,
push, deploy, run a migration against a hosted project or move a tenant. The repository only makes the
human steps safe: two workflow guards (`pnpm guard:workflows`), a release preflight, a read-only probe and
the move tool's `--dry-run`. No command here prints a secret; do not paste a key, a password, a token or a
connection string into a terminal that records history, a chat or an issue. The proofs only a person with
the hosted accounts can run are in the ledger
`.planning/phases/09.2-banco-por-tenant-projeto-supabase-dedicado-por-tenant/09.2-HOSTED-PROOFS.md`
(H1 to H8); it ships with every row `pending`, and a row becomes `passed` only with the evidence you paste.

Phase 09.2 changes where a tenant's data lives. Before it, every tenant shares one Supabase project (the
"central" project, also called project 0). After it, each production tenant has its own Supabase **Pro**
project (its own Postgres, Auth, Storage and Realtime, D-543), and the central project becomes the control
plane that holds platform data only: the registry of projects, the mirror of each tenant, the sealed
credentials, the domains and the platform's own queue. Until the last tenant has been moved, project 0 is
both at once.

### What ships

- **Two migration sets (D-547).** The **tenant set**, `supabase/migrations` (147 files, one new:
  `20261023012832_tenant_invites_created_by_nullable.sql`), is applied to project 0 by `supabase db push` as
  before and to every other tenant project by the migrate Job. The **central set**,
  `supabase/central/migrations` (8 files), is applied ONLY to the central project, by the Job, with its own
  ledger `supabase_migrations.central_migrations`; the Supabase CLI cannot see it. The central set holds:
  `platform_registry` and its `_hardening` (projects, the tenant-to-project binding, the bootstrap steps,
  health, schema state), `pgboss_platform_schema` (the platform's own queue, schema `pgboss_platform`),
  `tenant_projects_pending_invite`, `platform_route_indexes` and its `_backfill` (where a webhook or a
  provider event with no host finds its tenant), and `tenant_moves` with its `_hardening`.
- **The registry and the mirror (D-537, D-539).** Each tenant is bound to a project; the project's database
  URLs, service key and hook secret are stored sealed under the platform master key; the central project
  keeps a mirror of each tenant (name, brand, status, modules, primary host, project coordinates) so the host
  answer and the panel list survive a tenant project being down or paused. A reconcile job heals drift.
- **Routing (D-538).** A request, a job, a webhook and a script reach the tenant's own project through the
  registry: `withTenantTx` resolves the project from the tenant id, the admin lane requires a tenant or a
  project, and a separate platform lane opens the central project. A tenant whose project is unbound or
  unreachable is answered `503` and never served from project 0.
- **The bootstrap (D-541, D-542).** "Novo tenant" asks for the project ref of an empty Pro project; the
  platform token creates the rest through eight recorded, resumable steps ("Creating a tenant on its own
  project" below).
- **The fan-out (D-544, D-545).** The image carries both sets and a manifest. The Cloud Run Job `migrate`
  (same image digest as the services, `ROLE=migrate`) applies the central set and then the tenant set to
  every ready project, one project failing never blocks the others, and a tenant whose project is behind the
  image's requirement is answered with the branded "em atualização" screen until it catches up; a worker job
  (`platform.migration-retry`, every 300 s) retries by itself.
- **Queues and the worker (D-546).** Every tenant project has its own `pgboss` schema, the platform has
  `pgboss_platform`, and the worker supervises one polling instance per ready project plus one for the
  platform (budget in "Connection budget (Pro)").
- **The move (D-534, D-535, D-536).** `ROLE=move` / `pnpm platform:move-tenant` moves one tenant from
  project 0 to its own project; `pnpm platform:central-clean` proves the central project holds nothing of
  a tenant that left.
- **The web.** The by-host answer gained the statuses `preparing`, `updating` and `unavailable` and the
  tenant's own project address and publishable key; the proxy, the server client, the Content Security
  Policy (exact origins, no wildcard), the Realtime client and the resumable upload all use the host's
  project; two new public screens (`/comunidade-em-preparacao`, `/comunidade-em-atualizacao`) beside
  the existing `/comunidade-indisponivel`; in the platform panel, the project ref field with its pre-check, the Banco tab
  of a tenant and the Banco column and filter of the list.
- **The pipeline.** Both deploy workflows run Authenticate, Release preflight, Migrations (project 0),
  Push auth configuration, Deploy the migrate job, Run the migrate job (`--wait`), Deploy the API, Deploy the
  worker, in that order, on one image reference (the order is enforced by `scripts/check-workflows.sh`).
  The CI `db` job applies the central set and runs two-database cases (`docs/deploy/ci.md`).

**New variables and secrets** (the names; `deploy-api.yml` and `deploy-hml.yml` carry them):

| Name | Where | Value |
|---|---|---|
| `PROJECT_PROVIDER` | `api`, `worker`, `migrate` Job | `supabase`. There is no default: unset resolves to the network-free fake, which a production process refuses (an explicit `fake` fails the boot) |
| `SUPABASE_ORG_SLUG` | `api`, `worker`, `migrate` Job | GitHub environment variable `SUPABASE_ORG_SLUG` of `production` / `homolog` |
| `SUPABASE_PAT` | `api`, `worker`, `migrate` Job | the existing secret `supabase-pat-prod`, now also the Management API token (scopes in "Human gates", G1) |
| `PLATFORM_MASTER_KEYS`, `PLATFORM_MASTER_KEY_ID` | `api`, `worker`, `migrate` Job | secret `platform-master-keys-prod`; the id defaults to `1` |
| `MIGRATION_DATABASE_URL` | `worker`, `migrate` Job | secret `migration-database-url-prod`: the central project's `postgres` session URL |
| `PROJECT_AUTH_SMTP_PASS` | `api`, `worker`, `migrate` Job | secret `resend-smtp-pass-prod` |
| `API_PUBLIC_URL` | `api`, `worker`, `migrate` Job | the API's public origin (required when the provider is `supabase`) |
| `MAIL_DOMAIN`, `SUPABASE_PROJECT_REF` | `migrate` Job (already on the services) | the sender domain and project 0's own ref |
| `PROJECT_POOL_MAX`, `PROJECT_POOL_CACHE_MAX`, `PROJECT_POOL_IDLE_S`, `SUPERVISOR_MAX_PROJECTS` | optional | 3, 24, 20 and 40 by default; recompute "Connection budget (Pro)" before changing one |
| `MOVE_QUIESCE_MS`, `MOVE_REGISTRY_WAIT_MS` | optional, move only | 65,000 and 20,000 by default; raise, never lower, on a real tenant |

On Vercel nothing is new: `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` stay
required on the web, because they are the platform, the generic hosts and project 0's fallback; every other
project's address and key come from the API at request time. **A tenant project's address must be
`https://<ref>.supabase.co` in production**; any other shape makes that tenant show as unavailable.

The image also needs `supabase/roles.sql` (the `roles` step reads it); the Dockerfile copies it with both
migration sets and the manifest to `/app/migrations` (`MIGRATIONS_DIR`), and a production boot without the
manifest stops with `migrations manifest empty`.

**What each process reads.** The bootstrap's `auth` step (in the worker, and in the Job when it runs a move)
reads `API_PUBLIC_URL`, `PROJECT_AUTH_SMTP_PASS`, `MAIL_DOMAIN` and `PLATFORM_HOST`; without the SMTP password
the step fails with `auth_config_failed`. A project that is not the central one needs its sealed session
address (`database_url_session_sealed`) for the worker to poll its queue; the bootstrap seals it, and a
project without one is backed off by the supervisor and logged as `worker.supervisor.backoff`. The worker
boots without `PROJECT_PROVIDER` (it resolves the provider only when a step needs it), but every
production process refuses an explicit `fake`, and the API and the worker need `PROJECT_PROVIDER=supabase`
with the token, the organisation slug and the keyring before any revision that imports the provider runs.
**The central set must be applied before the new API or worker revision runs** (it holds the registry that
every request reads, `pgboss_platform` for the worker's boot, and the route indexes that every gateway
delivery reads first; an API without them answers 500 and the gateway retries): that is why the Job
sits between the migrations and the services and why a failed Job stops the deploy.

### Human gates

| Gate | Needed before | What it needs |
|---|---|---|
| **G1** | the probe (H1), any hosted bootstrap | An **empty** Pro project in the platform's Supabase organisation, and a platform token that reaches that organisation with these scopes: API keys read, API key secrets read, Database read and write, Auth write, Storage and Realtime configuration, and Project read. Store the token as a new version of `supabase-pat-prod` and set the GitHub environment variable `SUPABASE_ORG_SLUG` on `production` and `homolog`. Whether the token reveals secrets, and which key kind the registry should store, is decided by the probe (H1); if it cannot reveal them, the panel asks for the three manual fields (D-541) |
| **G2** | release 1 | In Secret Manager (project `api-dere-social`, and `rede-social-hml` for homolog): `platform-master-keys-prod`, `migration-database-url-prod` and `resend-smtp-pass-prod` (`-hml` for homolog), each readable by the runtime service account (`roles/secretmanager.secretAccessor`); the deploy service account allowed to create and execute Cloud Run jobs (`roles/run.admin` covers it) and, so the preflight is a real check and not a warning, to list secret versions (`roles/secretmanager.viewer`) |
| **G3** | the designed screens | The sketch 014 approval, recorded as provisional by plan 01 in `.planning/sketches/014-phase-09.2-designed-screens/README.md`; the designer's final review is yours, on a real phone, under a tenant brand, in light and dark |
| **G4** | each release push | The `production` GitHub environment's required reviewer approves the run (D-12), once per release |
| **G5** | recorded | "Migrar todos" is a Cloud Run **Job**, not a tagged revision: answered by Igor on 2026-10-23 (A-16-1 in `09.2-ASSUMPTIONS.md`). The cost accepted: not literally "inside the new revision" of D-544 |
| **G6** | each production move | The order and the window of each move, and each `--confirm-delete`. Recommended: the two homolog seed tenants first, then production tenants from the smallest to the largest, each in its own off-peak window |

The token creates and configures projects and never deletes, pauses or restores one: the client reaches
only a closed list of operations and is pinned to `SUPABASE_ORG_SLUG` (a project of another organisation is
refused). It is rate limited to 100 requests a minute by the client itself.

### Order of the release and the operations

The release has three stages. Between them are the data operations, which are not pushes.

1. **Before any push.**
   - Phases 09 and 09.1 are not pushed or deployed yet (project state, 2026-10-21, A-25-3): the first push
     of 09.2 carries them. Their release sections apply to the same push (their migrations, the payments
     secret, the `API_PUBLIC_URL` variable), and so does "Before the pilot go-live".
   - Confirm in the Dashboard (Billing) that the central project is on **Pro with Small compute**: the
     budget needs it, and the host answer of every tenant depends on it.
   - Create the three secrets of G2 and the variable `SUPABASE_ORG_SLUG` **before the push**. A production
     boot refuses the fake provider, and a secret that a workflow references but that does not exist fails
     the deploy after the migrations and the auth configuration have been applied. Run the preflight by
     hand (it reads names only and prints no value):
     `SUPABASE_ORG_SLUG=<slug> GCP_PROJECT_ID=api-dere-social bash scripts/check-release-env.sh --env prod`
     must exit 0. The same step runs in the workflow, first, and lists every missing item at once.
   - `pnpm guard:workflows` is green locally.
2. **Release 1 = the phase's code, through the workflow rewrite, in ONE push.** It is behaviour-identical for
   every existing tenant, because every tenant is bound to project 0 (the project flagged default). There is
   no earlier split: only the migrate Job applies the central set, and a production boot needs the secrets
   above, so the code, the sets and the workflow go together. The pipeline then does, in this order:
   Authenticate; Release preflight; Migrations (roles included), i.e. `supabase db push --include-roles` on
   project 0; the `api_user` password; the auth hook guard; `supabase config push`; Deploy the migrate job;
   Run the migrate job (`gcloud run jobs execute migrate --wait`); Deploy the API; Deploy the worker.
   - **Homolog first.** Make homolog isolated (G2 for `-hml`, `HML_SUPABASE=isolated`, the "hml provisioning
     runbook" items), push the same code to `homolog`, and run the checks below there. The push to `master`
     comes after that.
   - **The web before the API takes traffic.** The web parses the by-host answer strictly, and the API emits
     the new statuses and fields as soon as a tenant lives on a hosted project. Vercel builds the web from
     the same push, so approve the `production` environment only after the Vercel production deployment of
     the same SHA is **Ready**. If the API ever went first, roll the web back to a build that reads the new
     contract only after the API is serving, never the other way.
   - **The Job gates the deploy.** A non-zero execution fails the step, so no new API or worker revision
     exists (the old revisions keep serving). Exit codes: `0` every ready project is current or has only
     warnings; `1` the central set failed, or `--strict` saw a tenant failure (the workflow never passes
     `--strict`); `2` a usage error. A single tenant project that fails is a warning: the others still
     migrate, the tenant shows as "atrasado" and the worker's retry job heals it.
3. **The data operations (no push).** Create each tenant's own project, bootstrap it, and move the existing
   tenants one at a time, homolog first ("Moving an existing tenant"). Nothing here changes the code.
4. **Release 2 = the contract, only after the last production tenant has moved** ("The contract release").

**Check release 1 (production, read-only).**
- The workflow's "Run the migrate job" step summary shows exit code `0`; the Cloud Run Job's execution log
  (Cloud Run > Jobs > migrate > Executions) has one JSON line for the central set, one per project and a
  summary, with no connection string.
- In the SQL editor of the central project:
  ```sql
  select ref, is_central, is_default, credential_source, state from platform.projects;
  -- one row: is_central and is_default true, credential_source 'env', state 'ready', and a ref that is no
  -- longer the placeholder 'project-0' (the fan-out and the worker boot align it with the environment)
  select count(*) from supabase_migrations.central_migrations;           -- 8
  select count(*) from public.tenants t
   where not exists (select 1 from platform.tenant_projects tp where tp.tenant_id = t.id); -- 0
  select p.ref, s.status, s.applied_count, s.required_count
    from platform.project_schema_state s join platform.projects p on p.id = s.project_id; -- 'current', equal counts
  ```
- A tenant host and the platform host load, and a login works. The panel list shows the Banco column with
  "Pronto" (or "Não verificado" for up to five minutes, until the health job's first sweep).
- The deploy needs no `PROJECT_POOL_*` change; if any was set, recompute "Connection budget (Pro)".

### Creating a tenant on its own project

**What you do.**
1. In the Supabase Dashboard, in the platform organisation, create a new project on the **Pro** plan (region
   São Paulo, like the central project, is the natural choice). **Configure nothing else**: no tables, no
   buckets, no Auth or Data API settings. The project must be empty. The database password you type at
   creation is replaced by the bootstrap.
2. Copy the project ref (20 lower-case letters, the segment after `/project/` in the dashboard address).
3. Plataforma, Novo tenant: fill the name, slug and first admin e-mail, and paste the ref into **Projeto
   Supabase**. Continuar runs the pre-check and answers one of: ready; not found; paused; not empty (it
   already has a migration, a `public` table or a bucket other than the two the tenant set creates); in use
   (production refuses a second tenant on a project, and so does homolog, because it runs with
   `NODE_ENV=production`: one empty project per tenant, even on homolog); invalid; or "could not check now".
   If the token cannot reveal the project's keys, the panel then asks for the `postgres` password, the
   service key and the publishable key (write-only fields, kept sealed and never shown again).
4. Confirm. The dialog shows "Etapa n de 8" and the tenant list shows the tenant as **Em preparação**; the
   tenant's host answers the "em preparação" screen and accepts no login until every step passes. After 60
   seconds you may continue in the background.

**What the system does** (the platform job `platform.project-bootstrap`, eight idempotent steps, each
recorded; a retry never repeats a finished step):

| # | Step | What it does |
|---|---|---|
| 1 | `verify` | Reads the project through the token and waits until it is healthy (up to 10 minutes), keeps or obtains its keys, generates and sets a `postgres` password once and stores the DDL address. On the first run it refuses a project that already holds data |
| 2 | `roles` | Creates `api_user` without `BYPASSRLS` (from `supabase/roles.sql`) with a generated password and seals the transaction-pooler and session-pooler addresses |
| 3 | `schema` | Applies the tenant set with the runner, then closes the Data API (schema `data_api_closed`), then proves the `platform` schema is absent |
| 4 | `auth` | One Auth configuration, pinned to `supabase/config.toml`: the project's own Send Email Hook address and secret, SMTP, redirects, JWT and password settings, the ES256 signing key. **Both access hooks are set but disabled** (production's state today) |
| 5 | `buckets` | The `branding` and `media` buckets exist; the project-wide file size limit |
| 6 | `realtime` | Private channels only; the topic policy is present |
| 7 | `tenant` | Copies the tenant row and its modules from the central project into the project |
| 8 | `invite` | Creates the first admin's invite with no creator (sent when the primary domain is verified, D-30) |

**What you see when a step fails.** The step shows one catalog sentence and "Código `<code>`"; the code is
one of: `unreachable` (the project or the Management API did not answer: paused, still starting, timeout),
`access_denied` (the token or the organisation is refused: check G1), `not_empty` (the project already holds
data: use another empty project, do not retry), `migration_failed` (the tenant set failed in the project: read
the step's log line, which holds a code and never a statement), `auth_config_failed` (the Auth configuration
was refused, or `PROJECT_AUTH_SMTP_PASS` is missing), `storage_failed`, `realtime_failed`, `tenant_failed`,
`invite_failed`, `unknown`. **Tentar de novo** resumes at the step that failed (a double click is harmless:
the second answer is a conflict). After the eighth step the Banco tab shows "Preparação concluída em
`<data>`" and, within five minutes, **Pronto**.

**Checks on a new project (hosted proof H2).** Run the three curl checks of "Data API exposure" against
the new project's address and publishable key: `/rest/v1/` answers `PGRST205`, and the other two `PGRST106`.
The tenant set creates every table with row-level security on, but the Data API is closed per project by
step 3, not by the dashboard.

**Enabling the access hooks in a tenant project.** This release ships no tool for it: a tenant project is
created with both hooks disabled, which is production's state today, and enabling one is a separate decision
(open item). Do not copy the project-0 steps of "Enabling the production Auth hooks" to a tenant project.

### The master keyring

- **Format.** `PLATFORM_MASTER_KEYS` is one JSON object that maps a whole-number key id (1 to 32767) to the
  base64 of exactly 32 random bytes, for example `{"1":"<base64>"}`; any id in it opens a value sealed
  under it, and `PLATFORM_MASTER_KEY_ID` (default `1`) names the id that seals. Every sealed value carries
  its id and is bound to its row and column, so a value copied into another row does not open.
- **Create it** before the first push, without echoing it:
  `printf '{"1":"%s"}' "$(openssl rand -base64 32)" | gcloud secrets create platform-master-keys-prod --data-file=- --project=api-dere-social`
  then `gcloud secrets add-iam-policy-binding platform-master-keys-prod --member=serviceAccount:<RUNTIME_SA> --role=roles/secretmanager.secretAccessor --project=api-dere-social`.
  For homolog use its own keyring in `platform-master-keys-hml`, never production's.
- **The blast radius, in plain words.** One keyring seals every project's credentials (assumption A-03-2:
  two key classes were considered and not built). Whoever holds the keyring **and** can read the central
  `platform.projects` table can open the database password, the service key and the hook secret of every
  tenant. The keyring lives only in Secret Manager and in the environment of the API, the worker and the
  Job, never in Vercel and never on disk except for one of the commands below, and the registry tables are
  reachable by the `service_role` lane only. If every version of the secret is destroyed, no stored
  credential opens and every tenant on its own project answers unavailable until each one is re-derived
  with the break-glass command below. Never disable or destroy a secret version before the rotation below
  has finished.
- **Rotate** (the keyring leaked, or on a schedule): (1) add the new key next to the old one as a NEW
  VERSION of the secret (`{"1":"<old>","2":"<new>"}`) and redeploy so the three processes read it; (2) set
  `PLATFORM_MASTER_KEY_ID=2` on `api`, `worker` and the Job and redeploy (the deploy merges values set by
  hand, check with `gcloud run services describe api` and `gcloud run jobs describe migrate`); (3) run
  `pnpm platform:reseal --dry-run`, then `pnpm platform:reseal`, from a trusted shell with the production
  `DATABASE_URL` and the new `PLATFORM_MASTER_KEYS` and `PLATFORM_MASTER_KEY_ID` exported for the command
  only, as step 8 of the "Phase 7 release" exports its `DATABASE_URL`; it re-seals row by row, keeps
  `credential_version` (pools stay valid), is resumable and prints ids and numbers only; (4) when it reports
  `resealed: 0` and `failed: 0`, drop the old key in a further version. A row it cannot open is left
  untouched and the command exits 1.
- **Break-glass: `pnpm platform:reissue-credentials -- --ref <ref>`.** For the day the keyring is lost and the
  sealed columns can no longer be opened. It needs the platform token only: set a NEW keyring first
  (`PLATFORM_MASTER_KEYS`, `PLATFORM_MASTER_KEY_ID`), export `PROJECT_PROVIDER=supabase`, `SUPABASE_PAT`,
  `SUPABASE_ORG_SLUG` and the production `DATABASE_URL` for the command only, and run it once per project:
  it re-derives the project's keys, sets a new `postgres` password, re-creates the `api_user` password,
  writes a new hook secret into the project's Auth configuration, re-seals every column and bumps
  `credential_version`. Then restart the API and the worker. Exit `0` reissued, `1` failed or refused (the
  project is busy: a bootstrap step is running, or another replacement holds it; try again in a minute), `2`
  usage. It never reads a stored credential.
- **Replace one credential** (a rotated key, a typo): the Banco tab's "Substituir credenciais" tries each
  value against the project first and changes nothing unless every value works.

### Moving an existing tenant

A move copies a tenant's rows (by `tenant_id`), its Auth accounts (same user ids, password hashes
preserved) and its Storage objects into a project bootstrapped exactly like a new tenant's, then repoints the
registry. The tenant is suspended while it is copied, so its members see "temporariamente indisponível",
and their sessions end (each project signs with its own keys): everybody signs in again with the password
they had. A person who held a membership in two tenants ends up with an independent account in each. The
old rows stay until you confirm the deletion; that is the rollback window.

**Production runs the move inside GCP**, as an execution of the `migrate` Job with `ROLE=move` and the move
flags as arguments, because the sealed credentials never leave it. The Job carries what the move's
bootstrap needs (`MAIL_DOMAIN`, `PROJECT_AUTH_SMTP_PASS`, the keyring, the token, the central address).

```bash
gcloud run jobs execute migrate --project api-dere-social --region southamerica-east1 --wait \
  --update-env-vars=ROLE=move \
  --args=node,dist/main.js,--tenant,<slug>,--to,<ref>,--dry-run
```

The image sets `CMD ["node", "dist/main.js"]` and no entrypoint, so `--args` replaces the whole command
line and must start with `node,dist/main.js`; the overrides apply to that one execution and leave the Job as
the workflow deployed it. **The override syntax is unproven**: before the first use run
`gcloud run jobs execute --help` and confirm `--args` and `--update-env-vars`, and run the form above with
`--dry-run` on homolog (`migrate-hml`, project `rede-social-hml`) first. A usage mistake exits `2` and writes
nothing. An execution is killed at the Job's one-hour task timeout; the move row keeps its state, its
15-minute lease expires, and `--resume` continues from the recorded state. On the local stack the same
modes run as `pnpm platform:move-tenant -- --tenant <slug> --to <ref> [mode]` (fake provider, `rede_tenant_b`).

**The modes**, one at a time (exit `0` ok, `1` a refusal, `2` usage; every line is ids, counts and fixed
codes, never a row, an e-mail or a key):

| Mode | What it does |
|---|---|
| `--dry-run` | The plan, writing nothing at all |
| (none) | Registers and bootstraps the target, suspends the tenant, waits for the caches, copies, verifies, repoints, waits for the registry, reactivates |
| `--status` | The move and its audit trail (read only) |
| `--resume` | Continues from the recorded state (a crash, the timeout); a side effect already logged is not repeated |
| `--rollback [--accept-loss]` | See "Rollback limit" below |
| `--recopy` | Wipes the target only, keeps the accounts, and copies again (fixes a failed verification); refused after the flip |
| `--confirm-delete --confirm-slug <slug>` | The only command that deletes from the source |

**The runbook, in this order, for each tenant:**

1. **Rehearse on homolog.** Move `rede-demo` and `rede-lab` there first, each to its own empty hml project
   (one project per tenant, even on homolog). Do not touch a production tenant before both rehearsals ended
   `done` and you signed in with an old password on each.
2. **Create the target**: an empty Pro project (G1). The move registers and bootstraps it itself, with the
   same eight steps as a new tenant, so do not create the tenant in the panel.
3. **Plan**: run `--dry-run` for the tenant and read the plan. Choose an off-peak window and tell the
   tenant's owner that members will be signed out and see the unavailable screen for the length of the
   copy.
4. **Move**: run without `--dry-run`. The waits default to 65 s (the web's 60 s host cache plus 5) and 20 s
   (the registry's 15 s cache plus 5), which is why a move takes minutes even for a small tenant; raise
   `MOVE_QUIESCE_MS` / `MOVE_REGISTRY_WAIT_MS` if those cache durations ever grow, never lower them. While a move is open every platform change to that tenant answers
   `409 TENANT_MOVING`, and the panel shows "Em mudança" and blocks "Reativar tenant".
5. **Check the result** with `--status` (state `done`), then: the by-host answer
   (`curl -s "https://api-253040968821.southamerica-east1.run.app/v1/public/tenants/by-host?host=<tenant host>"`)
   reads `active` with the new project's address; a sign-in with the **old password**; one image and one
   file open; the panel's Banco tab reads Pronto; and the central project's rows for the tenant still exist
   (they are the rollback window). Record the result in the hosted-proofs ledger (H6).
6. **Wait.** Keep the old rows until the owner has used the community and you are sure. There is no time
   limit, and nothing ages them out.
7. **Delete the source rows** only when you are sure, with the slug typed again:
   `--tenant <slug> --confirm-delete --confirm-slug <slug>`. It prints its plan first (per table), then
   empties the tenant's tables in the source, removes its files, and deletes only the accounts nobody else
   uses. It is the one irreversible step: after it a rollback is refused. It needs state `done` and a
   target that still holds the tenant.
8. **After the LAST production tenant** has been deleted from the source, from a trusted shell with the
   central session URL exported for the command only (it reads `apps/api/.env.local` for the other kernel
   variables, which a variable already in the environment overrides; it reads only through
   `MIGRATION_DATABASE_URL`):
   ```bash
   MIGRATION_DATABASE_URL="$(gcloud secrets versions access latest --secret=migration-database-url-prod --project=api-dere-social)" \
     pnpm platform:central-clean -- --strict-empty
   ```
   It must exit `0`: it lists, as counts, the rows of moved tenants, foreign accounts and files still in
   the central project, and with `--strict-empty` it also fails while any table outside the mirror and the
   platform tables holds a row. Only then clear the default-project flag, by hand, in the SQL editor of the
   central project:
   ```sql
   update platform.projects set is_default = false where is_default;
   select count(*) from platform.projects where is_default;   -- 0
   ```
   Until you do, a tenant inserted without an explicit binding is bound to project 0 instead of failing;
   after it, such an insert fails at commit and the panel's creation with a ref is the only way in (the
   flag can be set again with `update platform.projects set is_default = true where is_central`).

**Rollback limit.** Before the registry flip, `--rollback` restores the tenant's status and leaves the
target alone. After the flip it first suspends the tenant, waits for the caches and counts the rows written
in the target since the flip; with any, it refuses (`writes_since_cutover`) unless you pass `--accept-loss`,
and then it repoints to project 0 in one transaction and puts the branding origin and the queue back. A
second rollback does nothing, and after `--confirm-delete` it is refused. A known gap: a rollback from state
`done` holds the tenant by suspending it, but the move is already closed then, so for those seconds a
platform admin could reactivate it (recorded in `.planning/WINDOWS.md`). Do not run a rollback while someone
is working in the panel.

### Orphan routes

A webhook or provider event that carries no host finds its tenant through three central tables:
`platform.payment_integration_routes` (by integration id), `platform.payment_product_routes` (by provider
and external product id) and `platform.video_asset_routes` (by asset id). The route rows name tenants, not
projects, so a move changes none of them. They can outlive their tenant row: a compensation that did not
finish (threat T-09.2-49), a gateway product removed from a tenant's mapping, and every video asset the
orphan sweeper purges (the sweeper removes the asset and not its route; the rows hold ids only). An orphan
route is harmless (it points at a tenant that finds nothing) but it grows, and it can make an id look used.

**There is no cleanup command yet; this is an open item, not a done one.** Until it exists, run this by hand,
read-only first, for one tenant at a time, and never for a tenant with an open move or whose project the
panel shows as unreachable (an empty answer from an unreachable project would look like "everything is an
orphan"):

1. In the SQL editor of the **central** project, list what is routed (replace `<tenant uuid>`):
   ```sql
   select integration_id from platform.payment_integration_routes where tenant_id = '<tenant uuid>' order by 1;
   select provider, external_product_id from platform.payment_product_routes where tenant_id = '<tenant uuid>' order by 1, 2;
   select asset_id from platform.video_asset_routes where tenant_id = '<tenant uuid>' and created_at < now() - interval '1 hour' order by 1;
   ```
2. In the SQL editor of **that tenant's project**, list what exists:
   ```sql
   select id from public.payment_integrations where tenant_id = '<tenant uuid>' order by 1;
   select provider, external_product_id from public.payment_products where tenant_id = '<tenant uuid>' order by 1, 2;
   select id from public.media_assets where tenant_id = '<tenant uuid>' order by 1;
   ```
3. A route whose key is absent from the matching list is an orphan. Write the ids down (do not paste them
   anywhere public). The one-hour margin on video routes keeps a route whose asset is still being created.
4. Delete only those ids, in a transaction you can read before committing, for example
   `begin; delete from platform.video_asset_routes where asset_id in ('<id>', '<id>') returning asset_id; commit;`
   (use `rollback` instead of `commit` to look first), and the matching statement for the two payment tables.
   A route that is NOT in the tenant's list but belongs to an integration the tenant is about to create
   again is recreated by the next save; deleting a live route is the only way this can hurt, which is why
   step 3 compares before step 4 deletes.

### The contract release

The Phase 08.1 shared-identity flows stay in production **until the last tenant has been moved**: while two
tenants share project 0, a person with a membership in each depends on "Participar de [B]", the community
picker, the existing-identity invite, the shared-password notice and the choice header. Removing them is
**release 2** and ships in **two pushes**, because migrations run before the new revision serves:

1. **Push A**: the API and the web that stop using the SQL lookups and that no longer carry those flows (Phase 09.2
   plans 26 and 27: the server side, then the web side), with no migration.
2. **Push B**, alone, after push A is serving in production: the one tenant-set migration that drops the
   three obsolete lookup functions (`app.identity_has_password`, `app.memberships_of_user`,
   `app.membership_in_tenant(uuid, uuid)`). It is one-way: a revision older than push A would fail every
   request.

**Neither push is allowed while** `pnpm platform:central-clean -- --strict-empty` lists any account or row of
a moved tenant, or while any tenant still shares project 0 with another tenant's people. The gate is written
down in the hosted-proofs ledger: its front matter reads `contract_gate: closed` and only you set it to
`open`, after the production check above passed and every production tenant has moved and been confirmed.
An agent never edits that line.

### Rollback limit

- **Release 1.** Roll the web back first, then the API and the worker, as in "Phase 8 release". The expand
  migrations stay: the tenant set only gains a nullable column, and the central set is new schema that an
  older revision ignores. **Once any tenant lives on its own project, the API and the worker may only be
  rolled back to a 09.2 revision or later**: an older revision knows only the central project and would
  serve that tenant from its old rows, or from none. A failed Job leaves the old revisions serving and the
  deploy stopped; fix the cause and re-run the workflow, or run
  `gcloud run jobs execute migrate --project api-dere-social --region southamerica-east1 --wait` yourself
  (it is idempotent: a project that is current applies nothing).
- **A move** is undone by `--rollback` as above, before `--confirm-delete`. After it, only a second move
  back would restore the data, and it would start from the target.
- **The keyring** has no rollback: see "The master keyring".
- **Release 2** is never rolled back past push A's revision, and push B's migration is never rolled back.

### Commands at a glance

| Command | What it does | Where it runs |
|---|---|---|
| `pnpm db:central` | Applies the central set to the local stack (`pnpm db:reset` already runs it) | local, CI |
| `bash scripts/db-two-databases.sh [--reset [--bare]] [--assert-no-platform]` (`pnpm db:two`) | Creates, resets or checks the local second database `rede_tenant_b`; `--bare` leaves it empty like a new project | local only |
| `pnpm db:migrate-all [-- --dry-run --tenant <slug> --project <ref> --concurrency <n> --strict --central-only]` | The fan-out; in production it is the Job (`ROLE=migrate`) | local, the Job |
| `pnpm platform:probe -- --ref <ref> [--exercise-keys]` (or `-- --fake`) | Read-only probe of the Management API for one project; prints shapes and booleans only | your shell, hosted proof H1 |
| `pnpm platform:reseal [--dry-run]` | Re-seals the registry under the current master key | trusted shell |
| `pnpm platform:reissue-credentials -- --ref <ref>` | Break-glass: re-derives a project's credentials from the platform token | trusted shell |
| `pnpm platform:move-tenant -- --tenant <slug> ...` | The move (modes above); in production the Job with `ROLE=move` | local (fake), the Job |
| `pnpm platform:central-clean [-- --strict-empty]` | Counts what of a moved tenant is still in the central project | trusted shell |
| `pnpm guard:workflows` | Checks the order, the lists and the concurrency of both deploy workflows, and the preflight's self-test | local, CI `static` job |

**The local gate.** Outside production the "em atualização" gate derives its requirement from the files
in the repository: if you apply a new tenant migration (for example with `supabase migration up`) without
running `pnpm db:migrate-all`, the tenants of any project that already has a schema-state row answer
`updating` until you do. `pnpm db:reset` clears the rows, and the integration suites clear project 0's row on
exit.

### Manual UAT (hosted)

Record each line in the Phase 09.2 UAT (`/gsd-verify-work 09.2`) and in the ledger; a line that is not run
stays `blocked — not run`. Every line depends on a hosted environment, so none counts without your evidence:

- The platform token reaches the organisation, reveals (or does not reveal) the keys, and the registry's key
  kind is chosen (H1).
- One real bootstrap of an empty Pro project from the local stack, the three curl checks of "Data API
  exposure", Auth hooks disabled, the project's own Send Email Hook reaching the API (H2).
- A second real project end to end: sign-in with the tenant's own Auth, a chat on a private Realtime
  channel, a file above 6 MB through resumable upload, an image URL, a push (H3).
- A token of project A refused on the host of project B with real keys (H4).
- The Cloud Run Job on homolog, then production: the deploy account's rights, the secrets, the one-hour
  timeout, the exit codes, `deploy-cloudrun@v3` accepting the job inputs, and the PostgreSQL 17 client
  installing on the runner (H5).
- A real move, including a sign-in with the old password and a Storage object fetched, and the cache expiry
  across Cloud Run instances during a cutover (H6).
- The PWA installed on a phone against homolog after a move (H7).
- A Kiwify test delivery and a Mux test asset for a tenant on its own project (H8).
- Not proved by any automated run and owed to the browser spec and your walk: the 320 px width checks with
  the real Manrope font and the pale and dark brands on the new screens (sketch finding F-6), and the
  designer's review of sketch 014 on a real phone.
- Open items you may want to decide: a command for the orphan routes (above), a tool to enable the access
  hooks in a tenant project (above), and a column in the move report for the rows copied per table.

## Phase 09.3 release (corrections of the FRONT.pdf)

**Every step below is run by the developer, by hand, in this order.** No plan has run any of them:
production is live, and auto mode blocks Claude from touching it. No command here prints a secret.
Phase 09.3 ships ON TOP of Phase 09.2 (its five migrations were generated after the last 09.2 file) and
carries the five backend corrections of the client's FRONT.pdf (items 3 and 11 to 14 of
`docs/pendencias-backend.md`). It supersedes the numbers 30 and 15 of the "Event schedule" section
below, which keeps its history untouched.

### What ships

- **Five migrations, applied in timestamp order, all additive** (two CHECKs re-added wider, one function
  replaced, one function added and replaced, one policy; none rewrites a row):
  - `20261026203621_event_schedule_limit.sql`: the CHECK `events_schedule_chk` from 30 to 200 moments.
  - `20261026205650_story_highlight_title_limit.sql`: the CHECK `story_highlights_title_chk` from 15 to
    50 characters (the trim rule stays).
  - `20261026211152_dashboard_activity_keeps_deleted_events.sql`: `create or replace` of
    `app.dashboard_member_activity(date)`; the member's "Sua atividade" attendance keeps counting a
    deleted event (a cancelled one still does not count).
  - `20261026213756_community_soft_delete_gate.sql`: the new `app.community_deleted_ids()` and the
    replaced `app.feed_locked_post_community(uuid)`, so a deleted community's post answers 404 and never
    `403 community_locked`.
  - `20261026213816_feed_posts_deleted_community_gate.sql`: the RESTRICTIVE select policy
    `feed_posts_deleted_community_gate` on `feed_posts`, the structural backstop that hides a deleted
    community's posts (and, through them, its comments and likes) from every tenant lane.
- **The API:** `DELETE /v1/events/{eventId}` (silent soft delete of any event of the tenant; answers and
  check-ins are kept) and `DELETE /v1/communities/{communityId}` (archived only; `409` with `not_archived`,
  or `unlock_active` with up to five product names and the total while an active Loja product still unlocks
  the community); the upload kind `icon_art` and the branding field `iconOwnArt`; the caps 200 moments and
  50 characters read from the contracts (`EVENT_SCHEDULE_MAX_ITEMS`, `STORY_HIGHLIGHT_MAX_TITLE`).
- **The worker:** `deriveIconSet` fills the whole `maskable512` square when the source is a marked own icon
  with no transparent pixel; every other source keeps the 80% margin over the primary colour.
- **The web:** the two live "Excluir" controls (event: the form and the cancelled notice; community: the
  archived page and form) with their confirmations and the Loja refusal dialog, and the limits read from the
  contracts (the form and the highlight sheets follow by themselves; a long highlight name is one line with
  an ellipsis under its circle and wraps in the opened viewer).
- **No environment variable, secret, cron, job or data step is added.** There is nothing to seed.

### Order: migrations on every tenant project, then the API and the worker together, then the web

1. **Local checks first.** `bash scripts/db-two-databases.sh --reset` (`pnpm db:two`) applies the whole
   tenant set, the five files above included, to an empty local second database, as a new project would
   get it; its ledger holds one row per file. `pnpm db:migrate-all -- --dry-run` lists what is pending per
   project without applying anything. The "local gate" note of the Phase 09.2 section applies.
2. **The five migrations reach EVERY tenant project through the ledgered `migrateAll`** (the Phase 09.2
   Cloud Run Job, D-544: databases before API and worker). The runner serialises per database with an
   advisory lock and is idempotent: a project that is current applies nothing, so a re-run is safe. There
   is no data step, nothing to seed and nothing to convert: the files only widen two CHECKs and add two
   functions and one policy.
3. **The API and the worker TOGETHER**, one image. The worker holds the icon rule, and a revision of the
   API or of the worker that does not know `iconOwnArt` drops the marker on its next colour save, so the
   two must not ship apart, and the worker must not ship alone or last.
4. **The web LAST**, because its forms accept more the moment the constants change (200 moments, 50
   characters) and its delete buttons need the two routes.

These four steps are consecutive; nothing else belongs between them. **Why this order (D-561).** The two
limit migrations only widen a CHECK, so an old API on the new database keeps working: it still caps at 30
and 15 itself, and the new functions and the policy are additive. While a new database still serves the
previous API revision nothing breaks; that revision simply keeps the old caps and has no delete routes.
Releasing the API and the worker together means no revision pair derives icons with a stale marker rule.

### The client notice (Android icon)

For the client, in plain words:

- The new icon rule is NOT applied to the tenants that already exist. Nothing is re-derived, marked or
  cropped at the deploy (D-564): a tenant that already has an own icon keeps today's margin until its admin
  opens the app icon editor ("Personalizar ícone" or "Editar ícone", in Marca) and saves it again.
- An installed Android app shows the new icon only when Chrome refreshes the installed app, which can take a
  day or more; reinstalling the app forces it.
- An icon with transparency, or derived from the logo, keeps the margin on purpose.

### Rollback limit

- **Migrations are never rolled back** (forward-only). The two CHECKs cannot go back to 30 and 15 over rows
  that already pass the new caps without a data decision first about what happens to the moments and the
  characters past the old cap (D-558, D-559). Roll forward with a fix instead.
- **Rolling the WEB back to a pre-09.3 revision** brings back an old editor whose `normaliseEventSchedule`
  slices a schedule at 30 moments and whose highlight field clips a name at 15 characters. Saving an event
  with more than 30 moments, or renaming a highlight longer than 15, from the old web LOSES data until the
  web is forward again: do not edit such events or highlights meanwhile.
- **Rolling the API back** removes the two delete routes (the new web's delete controls then fail with their
  error toast), brings the old caps back at the contract (events and highlights over the cap still read
  fine, they just cannot be re-saved) and drops `iconOwnArt` on the next colour save. Roll the API and the
  worker back together, and roll the web back first.

### Smoke checks

Read-only SQL on a tenant project, after the Job:

```sql
select conname, pg_get_constraintdef(oid) from pg_constraint
 where conname in ('events_schedule_chk', 'story_highlights_title_chk');
-- two rows: the first contains jsonb_array_length(schedule) <= 200, the second char_length(title) >= 1
-- and char_length(title) <= 50 (Postgres prints between 1 and 50 that way)
select policyname, permissive from pg_policies
 where tablename = 'feed_posts' and policyname = 'feed_posts_deleted_community_gate';
-- one row, RESTRICTIVE
select proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'app' and proname in ('community_deleted_ids', 'feed_locked_post_community');
-- two rows
```

And the central check of the Phase 09.2 section: the Job's step summary shows exit code `0` and every
project `current`.

### Known side effects

- The policy also hides a deleted community's posts from the owner dashboard's post lists, while the
  dashboard's snapshot counts keep counting them (accepted, T-09.3-36).
- A media file of a hidden post is still fetchable by its unguessable id; without the post it cannot be
  discovered (accepted, T-09.3-35).
- Items 1, 2, 4, 5, 6 and 8 of `docs/pendencias-backend.md` stay open (D-565). The `iconOwnArt` field is
  where the saved choices of item 4 can live later.

### Manual UAT (hosted)

Record each line in the Phase 09.3 UAT (`/gsd-verify-work 09.3`); a line that is not run stays `blocked —
not run`. Every line depends on a hosted environment or a real phone, so none counts without your evidence:

- After the client re-saves the icon in Marca, the installed Android app shows the art filling the whole
  circle once Chrome refreshes it.
- As a tenant admin, delete an archived community with no products on a phone: the list is the landing, its
  publications are gone from Início, Reels and the old post link (not found).
- The refusal on a community linked to an active product: the dialog names the products and "Ver produtos"
  opens the Loja. Record the way out as an owner decision for a later phase: the Loja keeps links to archived
  communities and the product form cannot list them, so for a community archived while an active product
  links it the way out is to reactivate the community, remove it from the product in the product form,
  archive it again and delete it. The approved copy "Tire a comunidade dele primeiro" does not say
  "reactivate first".
- Delete an event from its form and from the cancelled notice: the member's old link opens the not-found
  screen and no push or bell notification arrives.
- A schedule with more than 30 moments saves and renders, and a 50-character highlight name saves and shows
  cut with an ellipsis under its circle, checked at 320px on a real phone.
- The PWA installed on a phone against homolog still starts after the release.

## Phase 09.4 release (customer-owned Supabase project)

**Every step below is run by the developer, by hand, in this order.** No plan has run any of them:
production is live, and auto mode blocks Claude from touching it. No command here prints a secret, and a
customer's token is typed only at a hidden prompt or in a write-only panel field: never in a command line, an
environment variable, a file, a message or an issue. Phase 09.4 ships ON TOP of Phase 09.2 and 09.3. The
proofs only a person with a second Supabase organisation can run are in the ledger
`.planning/phases/09.4-projeto-do-tenant-no-supabase-do-cliente/09.4-HOSTED-PROOFS.md` (P1 to P8); it ships
with every row `pending`, and a row becomes `passed` only with the evidence you paste and your own date.

Phase 09.4 lets a tenant's Supabase project live in the CUSTOMER's Supabase account instead of the
platform's. The platform reaches that one project with a token the customer creates, limited to that single
project, which is stored sealed and is never shown again. Three journeys exist (D-566): a **new tenant**
created on a customer project (the "Novo tenant" wizard), an **existing tenant moved** to a customer project
(`platform:move-tenant`), and the **owner change** of a project Supabase itself transferred to the customer's
account (`platform:set-owner`). The way back, customer project to platform project, is the existing move with
a platform target.

### What ships

- **Two central migrations, both additive** (they are in the central set, `supabase/central/migrations`,
  applied only to the central project; the tenant set is untouched):
  - `20261027171040_project_owner_token.sql`: on `platform.projects` the columns `owner` (default
    `platform`), `org_slug`, `mgmt_token_sealed` and `mgmt_token_expires_at` with their CHECKs; on
    `platform.project_health` the columns `token_check` and `token_checked_at`; and the new table
    `platform.project_token_events`.
  - `20261027171238_project_token_events_hardening.sql`: the audit table is append-only (an update or a
    delete raises), has RLS on with no policy, and only `service_role` holds privileges. It has no column
    that can hold a token, a prefix, a hash or a length.
  Every existing row satisfies the defaults, so an API of the previous revision keeps working on the new
  database. No data is rewritten.
- **The API and the worker:** the token is validated at registration (prefix, listing check, project read,
  organisation pin) and again on a replacement; the health job checks the token as its own axis (`valid`,
  `expiring`, `expired`, `invalid`, `noPermission`, `orgMismatch`) that never takes a tenant offline;
  `PUT /v1/platform/tenants/{id}/database/token` replaces a token; after a replacement the system checks the
  project and re-adds the project's verified domains to its allow-list. **The re-seal now covers a sixth
  column** (`mgmt_token_sealed`): `pnpm platform:reseal` seals it under the new master key like the other
  five.
- **The web:** "Novo tenant" asks "Onde fica o projeto?" (Projeto da plataforma or Projeto do cliente); the
  Banco screen shows Dono, Organização and, for a customer project, the "Token de acesso" card with
  "Substituir token" and the helper "Como criar o token".
- **Three operator commands** (all run from your own terminal, from the repository root):
  `pnpm platform:probe --scoped --ref <ref>`, `pnpm platform:set-owner --tenant <slug> [--expires
  YYYY-MM-DD] [--dry-run]` (and `--register --ref <ref>`), and the existing `pnpm platform:move-tenant`,
  which gained `--owner customer [--expires YYYY-MM-DD]`.
- **No environment variable, secret, cron or job is added.** There is nothing to seed. The platform token
  (`SUPABASE_PAT`) keeps working for platform projects exactly as before.

### Order: central migration, then the API and the worker together, then the web

1. **Local checks first.** `bash scripts/db-two-databases.sh --reset` (`pnpm db:two`) rebuilds the local
   second database, and the pgTAP file `supabase/tests/216-project-owner-token.sql` (run through `pnpm
   supabase test db`) proves the columns, the CHECKs, the append-only audit table and the exposure. The
   "local gate" note of the Phase 09.2 section applies.
2. **The central migration through the central runner.** Locally `pnpm db:central` (`pnpm db:reset` already
   runs it); in production the deploy's central step, which is the `migrate` Job of the Phase 09.2 section,
   in the same pipeline order. The runner is idempotent: a project that is current applies nothing.
3. **The API and the worker TOGETHER**, one image, as in the Phase 09.2 pipeline. The worker holds the
   per-project health sweep and the allow-list reconcile that read the new columns.
4. **The web LAST**, because its screens read fields the new API returns (`owner`, the organisation, the
   token state).

These steps are consecutive. **Why this order.** The migration only adds columns with defaults and a new
table, so the previous API on the new database keeps working; the previous web on the new API simply does
not show the new screens.

### What a customer token needs

The customer creates ONE token in their own Supabase account and gives it to you; you type it at a hidden
prompt (commands) or in a write-only field (panel). It cannot be amended after creation, so a wrong list
means a new token.

- **Limited to ONE project**, the customer's, not to the whole account or organisation. A scoped token
  starts with `sbp_fc`; a legacy full-access token (it shows a Legacy badge in the dashboard) does not, and
  is refused.
- **The thirteen permissions (D-569)**, with these levels: **Project Settings** (Read-write), **API Keys**
  (Read-write), **API Key Secrets** (Read), **Connection Pooling** (Read), **Database** (Read), **Database
  Config** (Read-write), **Migrations** (Read), **Storage** (Read), **Storage Config** (Read-write), **Auth
  Config** (Read-write), **Auth Signing Keys** (Read-write), **Data API Config** (Read-write) and **Realtime
  Config** (Read-write). One list serves creating, maintaining and the break-glass reissue; there is no
  separate maintenance token. Because it includes API Key Secrets, a customer project never needs the
  manual-access fallback.
- **An expiry of at most one year.** The Supabase API does not let the platform read when a token expires,
  so the date is TYPED by the operator ("Vence em", or `--expires`) and the Banco card walks through
  Vencendo (inside 30 days) and Vencido from it. Without a typed date the card says "Sem data de vencimento
  informada".
- **Security note: Project Settings (Read-write) also unlocks pausing and deleting THAT ONE project.** A
  leaked sealed token could therefore pause or delete the customer's project (and nothing else: it is
  limited to one project). Mitigations: the token is sealed under the platform master key, write-only in the
  panel and never returned or logged, and the platform's Management API adapter has no pause or delete
  method (the code path does not exist). This is accepted, not removed.
- **The plan (Free or Pro) is NOT read.** A token limited to one project cannot read the plan (billing is
  organisation-level), so the Banco card says "Plano: Não informado" and nothing blocks. **Keeping a
  customer project on Pro is the operator's responsibility** (D-543, D-572); a Free project pauses after a
  week of inactivity and has Realtime and storage limits that break a tenant.
- **If the person who created the token loses access to the customer's account, the token stops working**
  (Supabase gives "token revoked" and "creator lost access" the same answer, both shown as Inválido).

The same list, in short pt-BR, is the sentence of the "Como criar o token" helper (step 3): "Marque as
permissões: Project Settings (leitura e escrita), API Keys (leitura e escrita), API Key Secrets (leitura),
Connection Pooling (leitura), Database (leitura), Database Config (leitura e escrita), Migrations (leitura),
Storage (leitura), Storage Config (leitura e escrita), Auth Config (leitura e escrita), Auth Signing Keys
(leitura e escrita), Data API Config (leitura e escrita), Realtime Config (leitura e escrita)." It was written
from the one probe run of 2026-10-27 (21 of 21 operations allowed with these thirteen), while the ledger row
P1 is still `pending`; read that sentence in the "Novo tenant" helper and in the Banco card before the first
customer.

### The commands

All three ask for the token at a **hidden prompt**: nothing shows while you type or paste, which is correct.
Each refuses a pipe or a here-string (exit 2, before any request) and has no token flag. They print one JSON
line or object with codes, ids and counts, never a token, a prefix, a length, an organisation or a project
ref.

**Try every command first with a FAKE token** under `PROJECT_PROVIDER=fake` (a made-up string starting with
`sbp_fc`, in a terminal): the fake provider accepts only the fake tokens it was told about, so the usual
answer is `{"kind":"refused","code":"token_invalid"}`, which proves the prompt, the parser and the exit
codes without a request to Supabase. `platform:probe --scoped` has no fake mode: it sends the token to the
real Management API, so its first run is the real one.

- **`pnpm platform:probe --scoped --ref <ref>`.** Read-only probe of the 21 operations the platform uses
  plus the project listing and the organisation read, against ONE project with a throwaway token. Prints one
  JSON object: per operation `allowed` or `denied`, the HTTP status and, for a denial, the missing
  permission identifiers; the listing counts; the organisation read status; the response header names.
  Writes are sent as invalid requests that validation answers (a `2xx` on a write row shows
  `unexpectedSuccess: true`: stop and tell the team). It changes nothing in the project. Exit 0 printed, 2
  usage or no terminal, 130 aborted. This is the hosted proof P1.
- **`pnpm platform:set-owner --tenant <slug> [--expires YYYY-MM-DD] [--dry-run]`.** For a project Supabase
  transferred to the customer's account (the tenant was created on a platform project; the dashboard
  transfer is yours to do first). It validates the token against that project (reachable, scoped, the
  organisation read), seals it, stores `owner = customer` and the organisation pin, bumps
  `credential_version`, writes an audit row, and copies nothing. Run on a project that is already the
  customer's, the same command re-pins: it reads the organisation again and stores the new one (the only way
  to accept a legitimate organisation change). `--dry-run` validates exactly as the real run (it still asks
  for the token) and writes nothing. Exit 0 done, 1 refused with a closed code (for example
  `token_invalid`, `token_forbidden`, `token_account_wide`, `project_central`, `tenant_moving`), 2 usage or
  no terminal, 130 aborted. Only platform to customer exists: a project still in the customer's account is
  unreachable with the platform token, so there is no flag for the other direction.
- **`pnpm platform:set-owner --register --ref <ref> [--expires YYYY-MM-DD]`.** Registers a customer project
  the registry does not know yet, as a move target (no tenant bound, nothing moved). A ref already
  registered is refused as `already_registered` before the prompt.
- **`pnpm platform:move-tenant -- --tenant <slug> --to <ref> --owner customer [--expires YYYY-MM-DD]`.**
  The existing move, now able to target a customer project. The hidden prompt appears ONLY for a ref the
  registry does not know. **From the Cloud Run Job (`ROLE=move`, no terminal) the customer project must be
  registered first** with `pnpm platform:set-owner --register --ref <ref>` from a laptop; otherwise the Job
  answers `register_first` and stops before reading or writing anything. A registered customer target is
  moved by the Job without asking for anything: it reads the sealed token.
- **The way back** is a plain move to a platform project, with no `--owner`: `pnpm platform:move-tenant --
  --tenant <slug> --to <platform ref>`. The platform project must already be in the platform's Supabase
  organisation (the platform token cannot reach a project still in the customer's account). The move
  makes no call on the customer's account and leaves the customer project's registry row untouched.

**The sequence for a customer target.** (1) The customer creates the token as above. (2) From a laptop,
`pnpm platform:set-owner --register --ref <ref>` and type the token at the prompt. (3) `pnpm
platform:move-tenant -- --tenant <slug> --to <ref> --owner customer` (the same command, or the Job with
`ROLE=move`). (4) Open the tenant's Banco screen and press "Verificar agora".

### Advisories

- **The listing check of D-570 (b): what one real run showed.** At registration, replacement and owner
  change the platform lists the account's projects and refuses a token that lists any project other than
  the target (`token_account_wide`); the `sbp_fc` prefix check is the other refusal, and both must pass. On
  2026-10-27 the real probe (P1, run A, token limited to the scratch project with the thirteen permissions)
  answered the listing with `200`, one project in total and none other than the target: the listing check
  works with the thirteen permissions, a scoped token sees only its own project. **This rests on ONE run.**
  Runs B and C were not run, and what an organisation-wide or legacy token answers has not been observed
  (that is P3). Only P3 proves the refusal itself; do not rely on the listing check more than the ledger
  records.
- **No fourteenth permission.** The token holds the thirteen and nothing account-wide; adding Projects
  (account-wide) is not planned (decided by Igor after P1).
- **Organisation read.** The organisation endpoint answered `403` to the scoped token, so the organisation
  slug is learned from the project's own response at registration and pinned per project; every later call
  compares it (`org_mismatch`, the card says "Organização diferente").
- **Replacing a token is not free.** Every replacement (the panel's "Substituir token", `platform:set-owner`
  on a customer project) bumps `credential_version`, which recycles that project's database pools, admin
  clients and job senders, and triggers a health check and an allow-list reconcile. Replace a token when it
  expired, was revoked or is close to it, **never in a loop**.
- **The expiry date is typed, not read.** If the typed date is wrong the card is wrong.
- **What a dead token does NOT do (D-574).** Members sign in and use every screen, Storage, Realtime, the
  schema migration fan-out and the worker's queues keep working: they use the sealed database access and the
  Management API is not involved. What degrades: the paused-or-not fact, allow-list writes (new domains),
  the break-glass reissue, registering a move target and a bootstrap step that calls the Management API. The
  tenant is never suspended, never marked "Atrasado" and never shown a token message.
- **A token state change leaves one structured log line** (`project.token.state_changed`: project id, from,
  to; never the token), so a Cloud Logging alert can be built on it. Nothing e-mails or pushes the operator
  yet.

### Rollback limit

- **Migrations are never rolled back** (forward-only). Both are expand-only, and the previous API ignores
  the new columns.
- **Rolling the API (and the worker) back after a customer project exists** is NOT harmless: the old revision
  does not know the customer owner, so it would reach that project with the PLATFORM token and fail its
  Management API calls (`access_denied` or the organisation pin). That degrades health, new-domain
  allow-list writes and the reissue for that tenant. **Members are unaffected**, because they use the sealed
  database access (D-574). Before any customer project exists, rollback is safe. Roll the web back first,
  then the API and the worker together.
- **A move** is undone by `--rollback` as in the Phase 09.2 section; a customer project that was registered
  keeps its registry row.

### Smoke checks

On homolog, once it serves this release (read-only unless said):

- The central ledger holds the two new files: `select count(*) from
  supabase_migrations.central_migrations;` grew by two, and
  `select owner, count(*) from platform.projects group by owner;` shows `platform` for every existing
  project.
- The Banco of a PLATFORM tenant shows the new row **Dono: Plataforma** and nothing else new (no token card).
- The Banco of a customer tenant shows Dono (Cliente), Organização and the "Token de acesso" card; "Verificar
  agora" refreshes BOTH pills (the project's and the token's).
- Revoking the token in the customer's Supabase turns the token pill to Inválido on the next check, while a
  member of that tenant still signs in.
- `pnpm platform:set-owner --tenant <slug> --dry-run` under `PROJECT_PROVIDER=fake` answers a refusal and
  exit 1 (proves the command and the hidden prompt without a real token).

### Manual UAT (hosted)

Record each line in the ledger (P1 to P8, never `passed` unless you write it yourself); a line that is not
run stays `pending`:

- **P1** the scoped probe on the scratch project (CTK-06, CTK-07): the permission list and what a scoped
  token answers.
- **P2** "Novo tenant" with "Projeto do cliente" creates a tenant on the customer project; Banco shows Dono,
  Organização and the token card; a platform tenant looks the same as before.
- **P3** the wizard's refusal of a legacy token ("Este token vale para a conta inteira..."), of a made-up
  string that starts with `sbp_fc` ("O Supabase não aceitou este token...") and, with run B's token, what
  the listing check does. A made-up string WITHOUT the `sbp_fc` prefix gets the account-wide sentence
  too (the prefix check runs first, before any request is made).
- **P4** "Substituir token" accepts a good token, refuses one of another project, and the allow-list
  reconcile still succeeds.
- **P5** a revoked token shows Inválido after "Verificar agora" while a member still signs in; the typed
  expiry walks the card through Vencendo and Vencido.
- **P6** `platform:set-owner --tenant <slug>` after a real dashboard transfer; run again to re-pin.
- **P7** `platform:set-owner --register --ref <ref>`, then `platform:move-tenant --owner customer`, and the
  way back.
- **P8** (optional) the organisation transfer between your two organisations and the re-pin.

Hosted proofs are the only thing this phase leaves open: while any row is `pending` the phase closes
`human_needed`.

## Phase 12 release (tenant profile form)

**Every step below is run by the developer, by hand, in this order.** No plan has run any of them: nothing
of Phase 12 has been pushed, deployed or applied to a hosted project, and auto mode blocks Claude from
touching production. No command here prints a secret. Phase 12 ships ON TOP of Phase 09.4. The proofs only
the owner can run (a real phone, one hosted tenant project, the file opened in Excel and Google Sheets, a
large export through Cloud Run) are in the ledger
`.planning/phases/12-formulario-de-perfil-do-tenant/12-MANUAL-PROOFS.md` (M1 to M9); it ships with every row
`pending`, and a row becomes `passed` only with the evidence you paste and your own date.

Phase 12 gives a tenant an optional **profile form**: the admin builds up to 30 questions of 13 types, marks
some as required, and every member answers them. A member who owes a required answer is held at the "Complete
seu perfil" screen until she answers; the answers show on the member's own profile ("Minhas respostas"),
publicly on the profile when the admin made a question public, and in full to the staff.

### What ships

- **Four tenant migrations, applied in timestamp order, all expand-only** (new tables, one new nullable
  column, one CHECK widened, new functions; no row is rewritten, no tenant is backfilled):
  - `20261029230924_profile_form_module_key.sql`: `tenant_modules_key_chk` widened to end in `profile_form`.
  - `20261029232606_profile_form_tables.sql`: the tables `profile_form_questions` and `profile_form_answers`
    with their RLS policies, the nullable column `member_profiles.profile_form_notice_dismissed_at`, and
    `moderation_log_action_chk` widened by `profile_form_exported`.
  - `20261029233037_profile_form_functions.sql`: `app.profile_form_missing`, `app.profile_form_missing_self`,
    the twin lookups `app.membership_in_tenant_gate` and `app.memberships_of_user_gate`, and the guard
    trigger `profile_form_questions_guard` (a question with answers keeps its type, its answered options and
    its privacy).
  - `20261029234918_profile_form_lock_active.sql`: `app.profile_form_lock_active()`, the lock a member's save
    takes on the active questions.
- **The API:** the gate (`403 PROFILE_FORM_PENDING`, the last guard of the chain; the bootstrap and the form's
  own routes are never refused by it), the member routes `GET /v1/me/profile-form`,
  `PUT /v1/me/profile-form/answers` and `POST /v1/me/profile-form/dismiss-notice`, the `profileForm` block of
  `GET /v1/me/bootstrap`, the admin routes under `/v1/profile_form` (`/questions`, `/order`, `/archived`,
  `/summary`, `/impact`, `/export`), and `GET /v1/members/{membershipId}/profile-answers`. The gate calls the
  `_gate` twins and the member's save calls `app.profile_form_lock_active()`.
- **The web:** `/completar-perfil` (the completion screen, three modes), `/configuracoes/formulario-de-perfil`
  (the builder, its archived tab, the editor sheet, the export and the preview), "Minhas respostas" and the
  new-questions notice on `/perfil`, the answer blocks on `/membros/{id}`, the platform Módulos row, the
  Moderação line for an export, and the **web relay `/api/profile-form/export`** that streams the CSV from the
  API to the browser.
- **The worker is not involved.** No job, cron, queue or schedule is added.
- **No environment variable, secret or GitHub variable is added.** There is nothing to seed.
- **The module is OFF for every tenant, new and existing.** A tenant gets it only when the `super_admin`
  turns it on in the platform's Módulos tab for that tenant. Until then the gate answers nothing, the
  bootstrap carries no `profileForm` block, and the builder is the not-found page. **No tenant is
  backfilled** and no question exists anywhere until an admin writes one.

### Order: migrations on every tenant project, then the API and the worker together, then the web

1. **Local checks first.** `pnpm db:reset && pnpm db:seed` rebuilds the local stack; `bash
   scripts/db-two-databases.sh --reset` (`pnpm db:two`) applies the whole tenant set, the four files above
   included, to an empty local second database. `pnpm db:migrate-all -- --dry-run` lists what is pending per
   project without applying anything. The integration case "Phase 12 (PFORM-25)" of
   `apps/api/tests/integration/migrate-all.test.ts` proves, on the local second database, that the fan-out
   applies the three files, that the ledger lists them and that a second run applies nothing. The "local gate"
   note of the Phase 09.2 section applies.
2. **The migrations reach EVERY tenant project through the ledgered `migrateAll`** (the Phase 09.2 Cloud Run
   Job, D-544: databases before API and worker). The runner serialises per database with an advisory lock and
   is idempotent: a project that is current applies nothing, so a re-run is safe. A project whose applied
   schema is behind the image is held out as `updating` until it is current (the existing schema gate).
   `20261029232606`, `20261029233037` and `20261029234918` **must be applied everywhere before the API that
   calls the `_gate` lookups and `app.profile_form_lock_active()` serves**; the module-key file is the
   fourth of the set and goes with them.
3. **The API and the worker TOGETHER**, one image, as in the Phase 09.2 pipeline. The worker does not use the
   form, but one image keeps the two revisions equal.
4. **The web LAST**, because its screens read fields and routes the new API returns, and the module can only
   be switched on once the web that shows the form is live.
5. **Only then, per tenant, the `super_admin` turns "Formulário de perfil" on** in the platform Módulos tab.
   Turning it off asks for a confirmation in a danger dialog; it keeps every question and answer and releases
   every member at once (D-589).

These steps are consecutive; nothing else belongs between them. **Why this order (T-12-40).** The migrations
only add, so the previous API revision keeps working on the new database: it knows no `profile_form` module and
never calls the new functions. The reverse is the dangerous one: the new API against a project that has not
received the migrations calls functions that do not exist, and the schema gate holds that project out as
`updating` instead of letting a member meet an error. Turning the module on before the web is live would hold
members at a route that does not exist yet.

### The old lookup pair stays one release

`app.membership_in_tenant_gated` and `app.memberships_of_user_gated` are NOT touched by Phase 12, so the API
revision still serving while the fan-out runs keeps working. The new revision calls the `_gate` twins.
**Deferred follow-up (planner decision (d)):** a later cleanup migration drops the old `_gated` pair. Schedule
it one release after the API that calls the `_gate` twins is live on every project (the 08.1-05
`membership_for_user` precedent). It is NOT part of this release and no plan of Phase 12 writes it.

### Rollback limit

- **Migrations are never rolled back** (forward-only). Roll forward with a fix instead.
- **An older API revision against the new schema is harmless.** It does not know the module, the gate or the
  routes, so nothing is gated and nothing breaks; a form that was already in use simply stops being asked.
  Rolling the API back therefore releases every held member, with her answers kept in the table.
- **The new API against an old schema is held out `updating`.** Do not release the API before the
  migrations reach every project.
- **Rolling the web back** removes the screens; with the module still on, members who owe an answer are sent
  by the API to a route the old web does not have. Turn the module off for the tenant first.
- **The quickest release of every member** is the module switch (off) in the platform Módulos tab; archiving
  the last required question also releases them. Neither deletes an answer.

### The export and the 32 MiB body cap (assumption A2)

The CSV is a streamed response (the API pages the admin lane and writes as it goes; the web relay passes the
body through untouched, with `no-store`). The Cloud Run cap of 32 MiB applies to HTTP/1 **request and response
bodies of non-streamed responses**; **assumption A2** is that a streamed (chunked) response is not subject to
it. Sizes expected are a few MB. This is not proven on a hosted API: it is manual proof **M4** of the ledger
(export a tenant with thousands of members through the hosted API and record the size and the outcome). If it
fails, the mitigation is paging the export or a signed download, as a later change. The file is `;`
separated, starts with a UTF-8 byte-order mark and writes numbers with a decimal comma (assumption A1); whether
Excel and Google Sheets open it cleanly with accents is **M3**. Every export writes a row in the Moderação
history ("{name} exportou as respostas do formulário de perfil"), and the file holds personal data: the
confirmation dialog says so.

### Smoke checks

Read-only SQL on a tenant project, after the Job:

```sql
select to_regclass('public.profile_form_questions'), to_regclass('public.profile_form_answers');
-- both non-null
select proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'app' and proname in ('profile_form_missing', 'profile_form_missing_self',
   'membership_in_tenant_gate', 'memberships_of_user_gate', 'profile_form_question_guard',
   'profile_form_lock_active');
-- six rows
select tgname from pg_trigger where tgname = 'profile_form_questions_guard' and not tgisinternal;
-- one row
select version from supabase_migrations.schema_migrations
 where version in ('20261029230924', '20261029232606', '20261029233037', '20261029234918') order by version;
-- four rows
select count(*) from public.tenant_modules where module_key = 'profile_form';
-- 0 before any tenant is switched on: nothing is backfilled
```

And the central check of the Phase 09.2 section: the Job's step summary shows exit code `0` and every project
`current`.

### Manual proofs (hosted)

The ledger lists them (M1 to M9). In short: the member path on a real phone after the homolog deploy, the
migrations on one hosted tenant project, the CSV opened in Excel and Google Sheets with accents, a large
export streamed through Cloud Run, your confirmation of the export's row set (active and blocked members) and
of the Moderação wording, this release order itself, the browser specs that were written but not yet run
(they need more than 10 GiB of free disk), and the pt-BR copy that was not in the approved design.

## Phase 12.1 release (steps and conditional questions)

**Every step below is run by the developer, by hand, in this order.** No plan has run any of them: nothing of
Phase 12.1 has been pushed, deployed or applied to a hosted project, and no agent touches production. No
command here prints a secret. Phase 12.1 ships ON TOP of the Phase 12 release above (the profile form) and is
inert until a tenant's admin adds a second step or a condition. The proofs only the owner can run (a real
phone, one hosted tenant project, the browser run that needs more than 10 GiB of disk, the first client's real
question list) are in the ledger
`.planning/phases/12.1-perguntas-condicionais-e-etapas-no-formulario-de-perfil/12.1-MANUAL-PROOFS.md` (M1 to
M7); it ships with every row `pending`, and a row becomes `passed` only with the evidence you paste and your
own date.

Phase 12.1 lets the admin split the profile form into **steps** (up to 10) and make a question **conditional**
(shown only when an earlier choice or Sim ou não question has one of the chosen answers). A member answers one
step at a time with "Avançar" and "Concluir"; a step whose questions are all hidden is skipped; the edit from
"Minhas respostas" is one scroll with the step titles as headings; a change that would close an answered
question asks first and then deletes that answer in the same save.

### What ships

- **Three tenant migrations, applied in timestamp order, all expand-only** (a new table, new columns that
  start nullable, new functions; nothing dropped, no answer rewritten, no existing function removed):
  - `20261105194320_profile_form_steps.sql` (generated): the table `profile_form_steps` with its RLS
    policies, CHECKs and unique `(tenant_id, id)`; on `profile_form_questions` the columns `step_id` (added
    NULLABLE here), `condition_question_id` and `condition_values`, two composite tenant-scoped foreign keys
    (NO ACTION), the condition CHECK and two indexes.
  - `20261105195400_profile_form_steps_backfill.sql` (custom): first the BEFORE INSERT trigger
    `profile_form_questions_default_step` (a question inserted without a step, by the previous API revision,
    goes into the tenant's first step and the step is created when there is none), then the backfill (one
    default step per tenant that already has questions and none yet, every question pointed at it, archived
    ones included, a tenant with no question gets no step), then `SET NOT NULL` on `step_id`, last. The
    default step is titled **"Informações gerais"**, the literal you confirmed in the checkpoint of plan 06;
    after release it is an ordinary step the admin can rename. A re-run is a no-op.
  - `20261105195403_profile_form_steps_functions.sql` (custom): `app.profile_form_answer_tokens`,
    `app.profile_form_purge_closed`, `app.profile_form_lock_active_v2` (a NEW function: the old one keeps
    its row type), and `create or replace` of `app.profile_form_missing` and `app.profile_form_question_guard`
    with the same signatures (the gate now ignores a conditional question whose opener does not open it; the
    guard raises PF006 and PF007).
- **The API:** the steps routes `POST /v1/profile_form/steps`, `PATCH` and `DELETE /v1/profile_form/steps/{id}`;
  `stepId` and `condition` on the question create and edit; `PUT /v1/profile_form/order` takes the layout body
  `{ steps: [{ id, questionIds }] }`; the member form (`GET /v1/me/profile-form`) carries the steps and each
  question's condition, and `PUT /v1/me/profile-form/answers` takes an optional `stepId`, validates by the
  visibility the SQL uses and deletes the answers that stopped applying in the same transaction.
- **The web:** the member stepper on `/completar-perfil`, the reveal in place, the erase dialog, the one-scroll
  edit and the omitted rows of "Minhas respostas", "Não se aplica" on the staff answers, and in the builder the
  step wells, the step sheet, the condition editor, the markers and refusals, and the stepper in the preview.
- **What does NOT ship:** no worker job, no cron, no queue; **no environment variable, secret or GitHub
  variable** is added; nothing is seeded. **The module stays OFF per tenant** exactly as Phase 12 left it: this
  release does not switch anything on.

### Order: migrations on every tenant project, then the API and the worker together from a REBUILT image, then the web

1. **Local checks first.** `pnpm db:migrate-all -- --dry-run` lists what is pending per project and writes
   nothing; the three files above must be the pending ones on a project that already has Phase 12.
   `bash scripts/db-two-databases.sh --reset` (`pnpm db:two`) applies the whole tenant set to an empty local
   second database. The case "Phase 12.1 (PFORM-40)" of `apps/api/tests/integration/migrate-all.test.ts`
   proves on the local second database that the three files fan out onto a project that already holds Phase 12
   rows, give every existing question a step, leave every answer untouched, and that a second run applies
   nothing.
2. **Rehearse the backfill on a copy or on the homolog project BEFORE production** (ledger row M2). The
   backfill writes data into every project that has questions; it is idempotent, but a rehearsal on a project
   that holds real Phase 12 rows is the only proof the local stack cannot give (T-12.1-14).
3. **The three migrations reach EVERY tenant project through the ledgered `migrateAll`** (the Phase 09.2 Cloud
   Run Job, D-544: databases before API and worker). They apply in the order of their names; the runner is
   serialised per database and idempotent, so a re-run is safe.
4. **Rebuild the API image.** The image bakes the migrations manifest (built by
   `scripts/build-migrations-manifest.mjs`; the Dockerfile copies it with both migration sets to
   `/app/migrations`); an image built before these three files does not know them, and a production boot without
   the manifest stops with `migrations manifest empty`.
5. **The API and the worker TOGETHER**, from that rebuilt image, as in the Phase 09.2 pipeline. The worker does
   not use the form, but one image keeps the two revisions equal.
6. **The web LAST**, because its screens read fields and routes the new API returns.

These steps are consecutive; nothing else belongs between them. **Why this order (T-12.1-18).** The migrations
only add, so the previous API revision keeps working against the new database. The reverse is the dangerous
one: the new API calls `app.profile_form_lock_active_v2`, `app.profile_form_purge_closed` and reads the
`step_id`, `condition_question_id` and `condition_values` columns, none of which exists before the migrations,
so applying the API first would call functions that do not exist yet and fail the first member save; the
schema gate holds such a project out as `updating` instead of letting a member meet the error.

### What keeps the previous API revision working during the fan-out

- `step_id` is added nullable, backfilled, and only then made NOT NULL, in that file order.
- The BEFORE INSERT trigger gives a question inserted without a step the tenant's first step.
- `app.profile_form_lock_active()` is **kept**; the new API calls the `_v2` twin.
- The two replaced functions keep their signatures and their short-circuits.

### Deferred cleanups (each a later release, none written by Phase 12.1)

- **Drop `app.profile_form_lock_active()`**: a cleanup migration, scheduled one release after the API that
  calls `_v2` is live on every project (the same precedent as the `_gated` pair of the Phase 12 section).
- **Remove the legacy `{ ids }` body of `PUT /v1/profile_form/order`**: accepted for one release, and only
  while the tenant has exactly one step; a follow-up removes it once no web older than this release can be
  installed.

### Rollback limit

- **Migrations are never rolled back** (forward-only; there is no down migration). Roll forward with a fix.
- **The previous API revision against the new schema keeps working** for forms without conditions: it knows
  no step and no condition, its inserts get the default step from the trigger, and the gate (SQL) already
  applies the condition. Once an admin has authored a conditional question the previous revision knows nothing
  about it and would ask it of every member, so turn the module off for that tenant before rolling the API back.
- **The new API against an old schema is held out `updating`.** Do not release the API before the migrations
  reach every project.
- **Rolling the web back** removes the stepper, the builder's wells and the condition editor; the stored steps
  and conditions stay. Turn the module off for a tenant that uses them first.
- **The quickest release of every member** is still the module switch (off) in the platform Módulos tab.

### Smoke checks

Read-only SQL on a tenant project, after the Job:

```sql
select to_regclass('public.profile_form_steps');
-- non-null
select is_nullable from information_schema.columns
 where table_schema = 'public' and table_name = 'profile_form_questions' and column_name = 'step_id';
-- NO
select count(*) from public.profile_form_questions where step_id is null;
-- 0
select proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'app' and proname in ('profile_form_answer_tokens', 'profile_form_purge_closed',
   'profile_form_lock_active_v2', 'profile_form_default_step', 'profile_form_lock_active');
-- five rows: the old lock function is still there
select tgname from pg_trigger where tgname = 'profile_form_questions_default_step' and not tgisinternal;
-- one row
select version from supabase_migrations.schema_migrations
 where version in ('20261105194320', '20261105195400', '20261105195403') order by version;
-- three rows
select count(*) from public.profile_form_steps;
-- the number of tenants on this project that held questions before the release
```

And the central check of the Phase 09.2 section: the Job's step summary shows exit code `0` and every project
`current`.

### Notes for the reader of this release

- **The first client's question list is not in the repository** and is never invented in code, tests or notes:
  the clinic example in the browser spec is the team's own wording. Loading the real list in a staging tenant
  is ledger row M5.
- **The design approval was recorded provisionally** (sketch 018: you answered "Faz você: grave a aprovação" in
  chat on 2026-11-05 and the orchestrator wrote the approval keys, commit `54cb4351`). Ledger row M4 asks you to
  confirm the researcher defaults the review left open (PU-1 to PU-16 as the sketch README records them), the
  copy that is not in the approved design and finding F-9 of the sketch (the sentence that refuses to move an
  opener repeats `{dependent}` and is slightly wrong in substance; a rewrite was suggested in the plan 17
  summary).
- **Behaviours that differ from the plan text**, so the verifier is not surprised: deleting an opener clears
  the condition of its ARCHIVED dependents (a reactivated dependent comes back unconditional); the layout
  writer uses `rows from (...) with ordinality` because the plan's `jsonb_to_recordset ... with ordinality`
  form is rejected by Postgres, and it does not lock every active row on each write; the copy-on-move test
  cannot assert that a copied opener's id differs from the source id (the move engine keeps primary keys) and
  asserts the opener exists in the target instead; the move-copy table pin went from 52 to 55.

### Manual proofs (hosted)

The ledger lists them (M1 to M7): the stepper and the builder on a real phone against a hosted tenant project,
the three migrations and the backfill on one hosted project that holds Phase 12 rows, the Playwright spec run
under the free-space watchdog, your confirmation of the sketch defaults and of the copy, the first client's real
question list in a staging tenant, this release order itself, and the later cleanup.

## Phase 12.2 release (conditional branches)

**Every step below is run by the developer, by hand, in this order.** No plan has run any of them: nothing of
Phase 12.2 has been pushed, deployed or applied to a hosted project, and no agent touches production. No
command here prints a secret. Phase 12.2 ships ON TOP of the Phase 12 and 12.1 releases above (the profile form,
its steps and its per-question conditions) and is inert until a tenant's admin creates a branch. The proofs only
the owner can run (a real phone, one hosted tenant project, a real tenant move, the browser run that needs more
than 10 GiB of disk, the reading of the design defaults) are in the ledger
`.planning/phases/12.2-ramos-condicionais-no-formulario-de-perfil-varias-perguntas/12.2-MANUAL-PROOFS.md` (M1 to
M8); it ships with every row `pending`, and a row becomes `passed` only with the evidence you paste and your own
date.

Phase 12.2 replaces the 12.1 condition of a single question by **branches**: a branch is a group of questions
that one or more answers of an opener question open, to three levels deep (a question inside a branch can
itself open another branch). The member sees the visible questions of a branch appear and leave as one block;
closing a branch closes everything below it; the erase dialog lists, flat and in form order, the questions
whose answers stop applying. The admin builder shows the blocks indented in the Lista, draws the same form as a
read-only tree in the Fluxo, creates and edits a branch in its own sheet, and undoes or archives it.

### What ships

- **Two tenant migrations, applied in timestamp order, both expand-only** (a new table, a new nullable column,
  new functions, replaced functions that keep their signatures; nothing dropped, no answer rewritten):
  - `20261106174037_profile_form_branches.sql` (generated): the table `profile_form_branches` (the opener, the
    opening values 1 to 20, an optional name of 1 to 60 characters, a revision, an archive instant) with its
    CHECKs, indexes and row policies, and on `profile_form_questions` the nullable column `branch_id` with a
    partial index. The two composite keys that tie the two tables together are NOT here (see the next file).
  - `20261106180523_profile_form_branches_functions.sql` (custom, applied by the runner as ONE file in one
    transaction), in this order: the pair of composite keys, DEFERRABLE INITIALLY IMMEDIATE, between branches and
    questions (the tenant move copies the two tables as one group); `app.profile_form_lock_active_v3` and
    `app.profile_form_lock_branches` (new); `create or replace` of the gate `app.profile_form_missing` and the
    purge `app.profile_form_purge_closed`, same signatures, with a chain of three levels; the lossless conversion
    of any 12.1 per-question condition into a branch (one branch per distinct opener and set of values, the
    question pointed at it, every answer untouched, a no-op on a project with no stored condition, idempotent);
    `create or replace` of the question guard `app.profile_form_question_guard` (the opener rule re-aimed at
    branches); the branch guard; the tree guard (**PF008**: a chain deeper than three levels or a cycle;
    **PF009**: a question shown on the profile under an opener that is not shown, WR-06); and last the legacy
    guard (**PF010**), which refuses a write of the retired 12.1 condition pair.
- **The API:** `POST /v1/profile_form/branches`, `PATCH /v1/profile_form/branches/{id}`, and
  `POST /v1/profile_form/branches/{id}/undo`, `/archive` and `/reactivate`; `branchId` on the question create and
  edit; the admin list and the archived read carry `branches`; the member form carries `branches` and each
  question's `branchId`; the impact read learns `undo_branch` and `reactivate_branch`. The 12.1 `condition` key
  is gone from every body and answer (a body that sends it is a generic 400).
- **The web:** the Lista with its blocks, strips and footers, the "Ramo" select and the "Ramos desta pergunta"
  block of the question sheet, the branch sheet, the Fluxo and the Lista | Fluxo selector, the grouped refusals,
  the Arquivadas groups, the preview, the member block under one rail and the erase dialog.
- **What does NOT ship:** no worker job, no cron, no queue; **no environment variable, secret or GitHub
  variable** is added; nothing is seeded. **The module stays OFF per tenant** exactly as Phase 12 left it: this
  release does not switch anything on.

### Read-only check on EVERY hosted project (run before anything else)

Run these four queries on each hosted tenant project, **including the one that holds several tenants** (the
shared project), in the Supabase SQL editor or with `psql` and a read-only role. They only read. They tell you
whether the module is on anywhere, whether a 12.1 condition is stored, who built a form, and whether the
privacy leak WR-06 already exists in stored data. Paste the shapes and counts in ledger row M2.

```sql
-- A. is the module on anywhere on this project?
select tenant_id, enabled from public.tenant_modules where module_key = 'profile_form';
-- B. any stored condition (active or archived)?
select count(*) as legacy_conditions from public.profile_form_questions where condition_question_id is not null;
-- C. any question at all (the form was ever built)?
select tenant_id, count(*) as questions, count(*) filter (where archived_at is null) as active
  from public.profile_form_questions group by tenant_id;
-- D. WR-06 pre-existing leak (only matters if B is above 0): a public dependent of a non-public opener
select count(*) from public.profile_form_questions d
  join public.profile_form_questions o on o.tenant_id = d.tenant_id and o.id = d.condition_question_id
 where d.show_on_profile and d.archived_at is null and not o.show_on_profile;
```

Expected: A shows `enabled = false` or no row, B is `0`. The release is correct either way (the conversion keeps
a tenant with stored conditions behaving the same and leaves a tenant with none untouched); the check decides
two things: whether the **cleanup** release below may ship, and whether the release needs a quiet window
(the module on somewhere).

### Order: migrations on every tenant project, then the API and the worker together from a REBUILT image, then the web

1. **Local checks first.** `pnpm db:migrate-all -- --dry-run` lists what is pending per project and writes
   nothing; the two files above must be the pending ones on a project that already has Phase 12.1.
   `bash scripts/db-two-databases.sh --reset` (`pnpm db:two`) applies the whole tenant set to an empty local
   second database. The case "Phase 12.2 (PFORM-55)" of `apps/api/tests/integration/migrate-all.test.ts` proves
   on the local second database that the two files fan out onto a project that already holds 12.1 rows with
   per-question conditions, convert every one into a branch, keep the legacy columns and every answer, keep the
   previous API revision working, and that a second run applies nothing.
2. **Rehearse the conversion on a copy or on the homolog project BEFORE production** (ledger row M3). The
   conversion writes data into every project that stored a condition; it is idempotent, but a rehearsal on a
   project that holds real 12.1 rows is the only proof the local stack cannot give (T-12.2-18).
3. **The two migrations reach EVERY tenant project through the ledgered `migrateAll`** (the Phase 09.2 Cloud Run
   Job, D-544: databases before API and worker). They apply in the order of their names; the runner is
   serialised per database and idempotent, so a re-run is safe.
4. **Rebuild the API image.** The image bakes the migrations manifest (built by
   `scripts/build-migrations-manifest.mjs`; the Dockerfile copies it with both migration sets to
   `/app/migrations`); an image built before these two files does not know them, and a production boot without
   the manifest stops with `migrations manifest empty`.
5. **The API and the worker TOGETHER**, from that rebuilt image, as in the Phase 09.2 pipeline. The worker does
   not use the form, but one image keeps the two revisions equal.
6. **The web LAST**, because its screens read fields and routes the new API returns.

These steps are consecutive; nothing else belongs between them. **Why this order (T-12.2-18).** The migrations
only add or replace with unchanged signatures, so the previous API revision keeps working against the new
database. The reverse is the dangerous one: the new API calls `app.profile_form_lock_active_v3` and
`app.profile_form_lock_branches` and reads the `branch_id` column and the `profile_form_branches` table, none of
which exists before the migrations, so applying the API first would call functions that do not exist yet and fail
the first member save; the schema gate holds such a project out as `updating` instead of letting a member meet the
error. The tenant move needs the fix of plan 12 (`copy-rows.ts`, `delete-source.ts`, `rollback.ts`): it is proved
on the local stack only and reaches production with the API of this release (ledger row M4).

### What keeps the previous API revision working during the fan-out

- `app.profile_form_lock_active_v2()` is **kept**; the new API calls the `_v3` twin.
- The replaced gate, purge and question guard keep their signatures and their short-circuits (module off, not a
  live member).
- The legacy columns `condition_question_id` and `condition_values`, with their key, CHECK and partial index, are
  **kept** and not nulled after the conversion; they are no longer read by the gate.
- **PF010 is loud on purpose.** A previous API revision that writes a condition during the fan-out is refused
  with a visible error instead of being silently ignored by the new gate. A form without conditions is not
  affected.

### Deferred cleanups (one release after the API of this release is live on every project; none written by Phase 12.2)

The read-only check above (query B equal to `0` on every project, or the conversion run everywhere) decides when:

- **Drop the legacy `condition_question_id` and `condition_values` columns** with their composite key, the pair
  CHECK and the partial index.
- **Drop `app.profile_form_lock_active_v2()`** (and the 12.1 leftover `app.profile_form_lock_active()`).
- **Remove the `SELF_REF_ORDER` entry** of `profile_form_questions` in the move engine (the deferrable pair is
  copied as one group now).
- **Drop PF010 together with the columns** (its guard function and trigger go with the columns it protects).
- **Remove the legacy `{ ids }` body of `PUT /v1/profile_form/order`** that 12.1 left for one release.

### Rollback limit

- **Migrations are never rolled back** (forward-only; there is no down migration). Roll forward with a fix.
- **The previous API revision against the new schema keeps working** for forms without conditions and without
  branches: it knows no branch, its reads of the legacy columns still answer, and the gate (SQL) is the same
  function with the same signature. Once an admin has authored a branch, the previous revision knows nothing about
  it and would ask the branch's questions of every member, so turn the module off for that tenant before rolling
  the API back.
- **The new API against an old schema is held out `updating`.** Do not release the API before the migrations reach
  every project.
- **Rolling the web back** removes the blocks, the branch sheet and the Fluxo; the stored branches stay. Turn the
  module off for a tenant that uses them first.
- **The quickest release of every member** is still the module switch (off) in the platform Módulos tab.

### Smoke checks

Read-only SQL on a tenant project, after the Job:

```sql
select to_regclass('public.profile_form_branches');
-- non-null
select column_name from information_schema.columns
 where table_schema = 'public' and table_name = 'profile_form_questions' and column_name = 'branch_id';
-- one row
select proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'app' and proname in ('profile_form_lock_active_v3', 'profile_form_lock_branches',
   'profile_form_branch_guard', 'profile_form_tree_guard', 'profile_form_legacy_condition_guard',
   'profile_form_lock_active_v2');
-- six rows: the v2 lock function is still there
select tgname from pg_trigger where not tgisinternal and tgname in ('profile_form_branches_guard',
   'profile_form_branches_tree_guard', 'profile_form_questions_tree_guard',
   'profile_form_questions_legacy_condition_guard');
-- four rows
select conname from pg_constraint
 where conname in ('profile_form_branches_opener_fk', 'profile_form_questions_branch_fk');
-- two rows
select version from supabase_migrations.schema_migrations
 where version in ('20261106174037', '20261106180523') order by version;
-- two rows
select count(*) from public.profile_form_questions where condition_question_id is not null and branch_id is null;
-- 0: every stored condition was converted
```

And the central check of the Phase 09.2 section: the Job's step summary shows exit code `0` and every project
`current`.

### Notes for the reader of this release

- **The first client's question list is not in the repository** and is never invented in code, tests or notes:
  the clinic example in the browser spec and in the seeds is the team's own wording.
- **The design approval was recorded provisionally** (sketch 019: you answered "aprovado, pode atualizar ai" in
  chat on 2026-11-06 and the orchestrator wrote the approval keys on your instruction, `approval_kind:
  provisional`). Ledger row M6 asks you to turn it into a reading: the researcher defaults PU-1 to PU-12, the
  findings F-A, F-B and F-C of the sketch, and the copy the UI-SPEC does not give (the plans mapped it onto
  sentences already approved; each plan summary lists where).
- **Behaviours that differ from the plan text**, so the verifier is not surprised: "Desfazer ramo" counts only
  the questions directly in the branch (a required question of a nested branch that opens only through a stale
  answer is not counted); a control character other than NUL and a lone surrogate is accepted in a branch name
  like in every other text of the form; the branch-name field's `maxLength` of 60 counts UTF-16 units while the
  counter and the server count code points (60 emoji cannot be typed on a phone); the move-engine fix of plan 12
  corrected a defect that was latent since Phase 09.2 (a deferrable group with user triggers); the 12.1 columns
  stay readable by the previous API during the window.

### Manual proofs (hosted)

The ledger lists them (M1 to M8): the builder, the Fluxo and the member block on a real phone against a hosted
tenant project and the real-browser look at what only jsdom covered; the read-only check on every hosted project;
the two migrations and the conversion on one hosted project that holds 12.1 rows; a real tenant move of a
depth-3 form; the Playwright spec run under the free-space watchdog; your reading of the design and the open
product calls; this release order itself; and the later cleanup.

## Phase 12.3 release (the November front's backend)

**Every step below is run by the developer, by hand, in this order.** No plan has run any of them: nothing of
Phase 12.3 has been pushed, deployed or applied to a hosted project, and no agent touches homolog or production.
No command here prints a secret. Phase 12.3 ships ON TOP of the Phase 12, 12.1 and 12.2 releases above. The proofs
only the owner can run (a real phone, the homolog deploy, every hosted project, the browser runs that need more
disk than the build machine had, the reading of the defaults the planner took) are in the ledger
`.planning/phases/12.3-pendencias-de-backend-do-front-de-novembro/12.3-MANUAL-PROOFS.md`; it ships with every row
`pending`, and a row becomes `passed` only with the evidence you paste and your own date.

Phase 12.3 turns the ten items of Part 1 of the team's November document (the member area, the store and the
app menu) from per-device cookies and browser-only previews into things the backend keeps, in four blocks, each
with its own release notes below:

| Block | Items | What the backend keeps | Migration |
|-------|-------|------------------------|-----------|
| A | 1.1 | the three track texts (subtitle, "Para quem é", description) on the member read | none |
| B | 1.2 to 1.5 | the second cover of a track, a course, a module (the "Topo") and of an event (the vertical poster) | one file |
| C | 1.6 to 1.9 | the Início's "Destaque da loja", the storefront's "Em destaque", the store's own categories and each product's category | three files |
| D | 1.10 | the phone menu the admin arranged, returned by the bootstrap | none |

### Read-only check on EVERY hosted project (run before anything else)

Run these three queries on each hosted tenant project, **including the one that holds several tenants**, in the
Supabase SQL editor or with `psql` and a read-only role. They only read. Paste the shapes and counts in the
ledger; never a project reference or a tenant name.

```sql
-- A. Is any of this release already on the project? (expected before the release: two nulls)
select to_regclass('public.store_categories'), to_regclass('public.store_front');
-- B. How many products will the one-time load of Block C classify, per tenant?
select tenant_id, count(*) as products from public.store_products group by tenant_id;
-- C. Which of this release's versions are already recorded?
select version from supabase_migrations.schema_migrations
 where version in ('20261109185807', '20261109190836', '20261109190954', '20261109191045') order by version;
-- expected before the release: no row
```

The release is correct whatever these show; they tell you how long the load will take (B) and whether a project is
already ahead (A and C). A project with no product (the central project, a store never used) is left to the lazy
seed and gets no row from the load.

### The web releases ONCE, after Block D's API is in production

The web of this branch carries the team's whole front and every rewiring of the four blocks. It reads routes and
fields the new API returns, and it parses the answers with strict contracts. So:

- **A web build that calls a route the API does not have yet must never reach production** (D-696). Block A, B, C
  and D each release their migrations, API and worker alone and early; the web goes out **once**, after the API
  of block D is live on every project (D-699).
- **If the web is released per block instead, that conflicts with D-695** (the cookies are ignored and nothing is
  imported, so a web ahead of its API would lose what the admin set) **and the decision must be reopened first.**
- **Every new answer key is optional** in the contracts, so a web that does not know a key keeps working and the
  bootstrap strips what it does not know. This is what lets the API go first.
- **What the old web does against the new API during the window** (the web is the previous release for as long as
  you keep it): it never reads the new keys; it sends no category on a product create (the server applies the name
  guess, see Block C); it saves an event without the poster key (the poster is cleared, see Block B); it never
  calls the phone-menu route (the menu is simply not used).

### The five cookies are ignored; the old choices are NOT migrated (D-695)

Once the API answers, the web ignores the five per-device cookies of the provisional front: the Início's
featured product (`rede_home_promo`), the store setup with its featured list and categories (`rede_store_setup`),
the product categories (`rede_store_cats`), the phone menu (`rede_nav_layout`) and its older bar-order cookie
(`rede_nav_order`). The code that read and wrote them is deleted. **Their values are not imported anywhere:** a
school's admin who had arranged the featured product, the featured list, the order of the categories or the phone
menu in a browser must set them again, once, in the screens that now save to the server (they apply to every
member from then on). Nothing in this release promises that an old per-device choice carries over; tell each
school's admin before the web is released (ledger row M16).

### Order, common to the four blocks: migrations on every tenant project, then the API and the worker together from a REBUILT image, then (once, last) the web

1. **Local checks first.** `pnpm db:migrate-all -- --dry-run` lists what is pending per project and writes
   nothing; the four migration files below must be the pending ones on a project that already has Phase 12.2.
   `bash scripts/db-two-databases.sh --reset` (`pnpm db:two`) applies the whole tenant set to an empty local
   second database.
2. **The migrations reach EVERY tenant project through the ledgered `migrateAll`** (the Phase 09.2 Cloud Run Job,
   D-544: databases before API and worker), in the order of their timestamps: the covers file first, then the
   three store files (`20261109185807_second_covers.sql`, `20261109190836_store_categories.sql`,
   `20261109190954_store_categories_functions.sql`, `20261109191045_store_categories_backfill.sql`). Blocks A and
   D add no migration. The runner is serialised per database and idempotent, so a re-run is safe.
3. **Rebuild the API image.** The image bakes the migrations manifest (built by
   `scripts/build-migrations-manifest.mjs`); an image built before these files does not know them, and a
   production boot without the manifest stops with `migrations manifest empty`.
4. **The API and the worker TOGETHER**, from that rebuilt image, as in the Phase 09.2 pipeline. The worker does
   not use any of this, but one image keeps the two revisions equal.
5. **The web LAST and ONCE**, after block D's API is live everywhere.

These steps are consecutive; nothing else belongs between them. An **interrupted fan-out on one project is
re-run safely**: the covers file is plain column additions, and the store load is idempotent (the marker row is
claimed in one statement and every update is guarded by "category still empty"), so running the Job again on the
project that stopped half-way finishes it and changes nothing on the others. **Why this order.** The migrations
only add (columns, tables, functions) and the previous API revision never selects the new columns and tables, so
it keeps working against the new database; the reverse is the dangerous one: the new API reads the new columns and
calls the new functions, so applying it before the migrations would fail the first read, and the schema gate holds
such a project out as `updating`.

### Block A: the track texts (no migration)

**What ships.** `GET /v1/courses/learn/tracks` (the member read of tracks) returns each active track's `subtitle`,
`audience` ("Para quem é") and `description` from the columns `course_tracks` already had, as strings that are empty
when the admin left them empty (the web treats an empty string as absent). The contract keys were already
optional, so nothing in a schema changed. The web drops the admin-only local preview that fetched the texts from
the management read.

**Order.** API and worker only (rebuilt image, no migration). The web with the rest, once.

**What keeps the previous API revision working.** There is nothing to keep: the previous API returns no texts and
the web reads an absent key as empty.

**Rollback limit.** Roll the API back freely; the texts keep showing as empty until it is forward again.

**Smoke checks.** A member of a tenant with a track that has a subtitle, an audience and a description opens the
tracks tab (or calls `GET /v1/courses/learn/tracks`): the three texts are there; an archived track and another
tenant's track are not.

### Block B: the second covers (one migration)

**What ships.** One expand-only migration, `20261109185807_second_covers.sql` (generated): five optional uuid
columns, each with a plain foreign key to `media_assets` (`on delete no action`) and nothing else: no default, no
NOT NULL, no backfill, no index. They are `course_tracks.top_cover_asset_id`, `courses.top_cover_asset_id`,
`course_modules.cover_asset_id`, `course_modules.top_cover_asset_id` and `events.poster_asset_id`.

- **The API.** Create and edit of a track, a course and a module accept the Topo (`topCoverAssetId`, and for a
  module also `coverAssetId`); create and edit of an event accept `posterAssetId`. A new image id goes through the
  same checker as the card cover: it must be a ready image of the `cover` purpose of the same tenant. The reads
  return the new keys (optional; `null` when empty); the events list returns the poster and its width ladder
  (`posterVariantWidths`). The member's course read returns each module's two images through **one extra
  statement** in the same read transaction (the lesson read is untouched).
- **The refusals.** For courses, tracks and modules every miss of an image id (wrong purpose or kind, not ready,
  unknown, another tenant's) is **one `400` with `details.courses` = `cover_invalid` or `top_cover_invalid`**; it
  is not a bare `404` (the shared checker answers one code on purpose, so the answer never tells a foreign id from
  an unknown one; this differs from the plan's prose, decided in the plan 04 summary). For events a foreign,
  unknown or retired poster id is a bare `404` and a wrong purpose, kind or status is `400` with `details.event` =
  `poster_invalid` (singular `event`, like the existing cover refusals).
- **The fallbacks are the web's, never the API's** (D-69: a missing cover takes the brand gradient). A track or
  course Topo falls back to its card cover; a module card falls back to the course's cover; a module Topo falls
  back to its own card cover, then the course's; the events list draws the poster, else the horizontal cover.
- **The web.** The forms send the second image: on create both ids are always sent, on an edit of a track, course
  or module **an image id is sent only when it changed** (`null` for a removal), which is the forms' existing
  patch rule and differs from the plan's prose ("both on every save"); the event form always re-sends
  `posterAssetId`.

**Order.** The migration on every tenant project, then the API and the worker (rebuilt image), then the web once.

**What keeps the previous API revision working.** It never selects the five columns, so it keeps working against
the new schema and leaves them untouched (an event saved through the previous API keeps its poster).

**An older web saving an event without the poster key CLEARS the stored poster.** The event `PUT` is a whole
replacement: against the new API an absent `posterAssetId` means "no poster", exactly as an absent `coverAssetId`
means "no cover". This is acceptable only because the web ships last and the new web always re-sends the poster
it read; it is the reason a web older than this branch must not edit events after the API of this block is live
(NOVF-11: the poster is cleared across the window, nothing else is).

**Rollback limit.** The migration is never rolled back (forward-only). The previous API against the new schema
works; the stored second covers stay in the columns and are simply not shown. Rolling the web back removes the
second blocks of the forms.

**Smoke checks.** On a tenant project after the Job:

```sql
select table_name, column_name from information_schema.columns
 where table_schema = 'public' and (table_name, column_name) in (
   ('course_tracks', 'top_cover_asset_id'), ('courses', 'top_cover_asset_id'),
   ('course_modules', 'cover_asset_id'), ('course_modules', 'top_cover_asset_id'),
   ('events', 'poster_asset_id'));
-- five rows
select version from supabase_migrations.schema_migrations where version = '20261109185807';
-- one row
```

And through the app, as an admin: a course saved with a Topo shows it on the member's course page; a module saved
with its two images shows them on the module card and page; an event saved with a poster shows it on the events
list and keeps it after a rename.

### Block C: the store (three migration files, one one-time load)

**What ships.** Three migration files, applied in this order, all expand-only:

- `20261109190836_store_categories.sql` (generated): the table `store_categories` (a slug, a name of 1 to 30
  characters, an icon, a position, `unique (tenant_id, slug)` and `unique (tenant_id, lower(name))`, RLS with
  writes for `admin_tenant` only), the table `store_front` (one row per tenant: the Início's promo product, the
  featured list of at most 5, and the marker `categories_seeded_at`, RLS) and the optional
  `store_products.category_id` (`on delete set null`: deleting a category leaves its products with none).
- `20261109190954_store_categories_functions.sql` (custom): `revoke truncate` on the two new tables;
  `app.store_guess_category(text)`, the web's name rule ported to SQL; `app.store_seed_categories_for(uuid)`, the
  owner-only seam that claims the once-only marker and writes the eight built-in categories (cursos, livros,
  materiais, roupas, perfumes, equipamentos, servicos, outros); `app.store_seed_categories()`, the tenant-pinned
  lazy seed granted to `authenticated`; and `app.store_categories_initial_load()`, owner-only.
- `20261109191045_store_categories_backfill.sql` (custom): the one call of the initial load.

**The API.** `GET /v1/store/front` (categories, the featured list, the promo product, readable by every member of
a tenant with the store on), `PUT /v1/store/front/promo`, `PUT /v1/store/front/featured` and
`PUT /v1/store/categories` (the whole list replaced in one call, atomic under a row lock), all three writes behind
`store.product.manage`; product create and edit accept `category` (the category's slug; `null` is "Sem
categoria"), and the product card and page return it. The limits are the server's, exported through the store
contract: at most 20 categories, a name of at most 30 characters (counted in code points, unique ignoring case), one
of 20 icons; at most 5 featured products. A category's identity in the contract is its **slug**, set at creation
and unchanged by a rename, so a `?categoria=` link keeps working; the eight built-ins keep their own slugs.

**The one-time initial load (D-692, costly).** It is run by the **third file** in **every** project, driven by the
products that physically exist in that project and never by `tenant_modules` rows (the central project holds
mirrors of tenants that live elsewhere and must keep no store row). For every tenant that has at least one product
in the project and no marker, it writes the eight built-in categories and puts each of its uncategorised products
in the category its name suggests, **with the same rule the web used** (a name that matches nothing goes to
"Outros"), and **it does not touch `updated_at`**. A tenant with no product gets nothing from the load: its
categories are seeded by the first read or write of its store (the lazy seed, once per store, by the marker). The
seeding runs once per store and never again, so an admin who deleted a category or all of them is not re-seeded.
The load prints one notice per project (`store categories: N store(s) seeded, M product(s) categorized by name`);
keep the numbers for ledger row M12.

**The emergency undo query (the owner's, never run by an agent).** The load is the one costly, hard-to-reverse step
of the phase. If it must be undone, undo **only** what it wrote and nothing an admin chose afterwards: the
products with a category whose `updated_at` is not after the tenant's marker, i.e. rows never edited since the
load.

```sql
update public.store_products p
   set category_id = null
  from public.store_front f
 where f.tenant_id = p.tenant_id
   and f.categories_seeded_at is not null
   and p.category_id is not null
   and p.updated_at <= f.categories_seeded_at;
```

Count first with `select count(*)` and the same `from` and `where`. A product an admin edited after the load has
a later `updated_at` and is not touched, so a category the admin chose is not erased; a product the admin edited
for any other reason (a price) after the load keeps the loaded category, which is the safe side. The categories
and the marker rows themselves stay (an admin may already use them). Run it per project, and try it on the
homolog project first.

**Products created through the previous API between the load and the new API.** The load categorises what exists
when the Job runs. A product the previous API creates after that (a window of minutes if the API follows the Job at
once) has no category, and the new web does not guess any (D-693). The new API covers the window that matters: a
create with **no `category` key** (an older web) gets the server's name guess, an explicit `null` is "Sem
categoria", so D-693 holds across the web's window. For the rare product left without a category by the old API,
the admin picks one in the product form; the read-only count is
`select count(*) from public.store_products where category_id is null` per project.

**Order.** The three files in timestamp order (after the covers file), on every project; then the API and the
worker; then the web once. The Job must reach every project **before** the API.

**What keeps the previous API revision working.** It never reads the two tables, the column or the functions, so it
keeps serving products, orders and access exactly as before; a product it creates simply has no category until
the new API is live. The tenant move engine derives its tables from the catalogue: the two new tables are copied
with a tenant (its test pins the table count at 58); `store_front` and `store_categories` carry only the tenant's
own rows.

**Rollback limit.** Migrations are never rolled back (forward-only). The previous API against the new schema
works. The one costly step is the load: its undo is the owner's query above, per project, and it is meaningful
only until admins start editing products. Rolling the web back brings the cookies' provisional screens back
(and none of the saved choices show in them).

**Smoke checks.** On a tenant project after the Job (read-only):

```sql
select to_regclass('public.store_categories'), to_regclass('public.store_front');
-- both non-null
select proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'app' and proname in ('store_guess_category', 'store_seed_categories_for',
   'store_seed_categories', 'store_categories_initial_load');
-- four rows
select version from supabase_migrations.schema_migrations
 where version in ('20261109190836', '20261109190954', '20261109191045') order by version;
-- three rows
select tenant_id, count(*) from public.store_categories group by tenant_id;
-- eight for every tenant that had products, before any admin edit
select count(*) from public.store_products p
  join public.store_front f on f.tenant_id = p.tenant_id
 where p.category_id is null and f.categories_seeded_at is not null;
-- 0 right after the load
select count(*) from public.store_products p
  join public.store_front f on f.tenant_id = p.tenant_id
 where p.updated_at > f.categories_seeded_at;
-- 0 right after the load: no product's updated_at moved because of it
```

Through the app, as a member of a tenant with the store on: the storefront answers `GET /v1/store/front` with the
eight categories and each existing product sits in the shelf its name suggests (the storefront is the same as the
day before); as the admin, saving the featured list or the categories is seen by another member on the next load.

### Block D: the phone menu (no migration)

**What ships.** The tenant keeps the menu its admin arranged in its brand: a new optional key `phoneMenu`
(`{ bar, top, hidden }`, three lists of keys) in `tenants.branding`, absent meaning "the shell's own menu", added
with no backfill. `PUT /v1/admin/branding/phone-menu` (saves) and `DELETE /v1/admin/branding/phone-menu` (clears:
"Restaurar o padrão") for a caller holding `tenant.manage`. The server validates the rules the web applied: the
bar holds 2 to 6 items, the top at most 2 own items, Início only in the bar and required there, Perfil never at
the top, no key in two lists, each key `^[a-z0-9][a-z0-9-]{0,31}$`, at most 16 keys per list. A rule refusal is
`400` with `details.phoneMenu` one of `bar_too_small`, `bar_too_large`, `top_too_large`, `key_repeated`,
`home_not_in_bar`, `profile_at_top`; 17 keys in one list is a plain `400` from the body schema; the server does not
reject an unknown key (a key with no item, a module off, is ignored by the shell). The bootstrap returns it inside
the tenant's branding (`branding.phoneMenu`, optional). **It is an authenticated fact and never enters the public
by-host answer.** One menu per school, the same for every role, phone only; the desktop menu does not change.
Saving a logo, colours or the app icon keeps the menu (the three branding writers that rebuild the brand now carry
it).

**Order.** API and worker (rebuilt image), no migration. The web once.

**What keeps the previous API revision working.** Until the web is released nobody calls the route, and the
previous API has no menu. **Three keeps-the-menu guarantees hold on the new API:** a logo upload, a colour change
and an icon removal do not drop a saved menu; clearing removes only that key; a corrupt stored value reads as "the
shell's own menu".

**The phone-menu save fails until block D's API is in production.** The web of this branch can show the editor
only after the API answers the route; a web released earlier would answer its save with the generic failure
sentence (this is one more reason the web ships last).

**Rollback limit.** Rolling the API back to a revision **older than this block** is not harmless: the previous
branding writers (logo upload, colours, icon removal) rebuild the brand from its resolved shape and would drop the
`phoneMenu` key on the next save, silently erasing the menu. So after an admin has saved a menu, do not roll the
API back past this block without telling that school's admin; the stored value is in `tenants.branding` and can be
re-saved from the editor.

**Smoke checks.** As an admin of a test tenant: save a menu in Configurações, Menu do app; the bootstrap of a
**member of the same tenant** carries `branding.phoneMenu` and their phone chrome follows it on the next load; the
public by-host answer of the same tenant does **not** carry it; "Restaurar o padrão" removes it; saving a logo
afterwards keeps a saved menu.

### Notes for the reader of this release

- **The behaviours that differ from the plan text**, so the verifier is not surprised: a foreign or unknown image
  id on a course, track or module is a `400` by name, not a bare `404` (above); an edit sends the changed image ids
  only (above); `top_cover_invalid` is a new `COURSE_ISSUES` code the web maps to its own sentence; the category
  order of the front is `position, slug`; the whole-list categories save folds names itself (NFC, code points) and
  refuses a name over 30 characters with `category_name_too_long`.
- **Slug history gap (categories save).** "A slug the tenant ever held is never minted again" is enforced inside
  one save (a new row never reuses a slug deleted in the same save) but not across saves: there is no slug-history
  table (a new table would have been an architectural change), so a slug deleted in an earlier save can be minted
  again by a later one. Products lose their category on delete, so no product keeps a stale slug; only an old
  bookmarked `?categoria=` link could land on a different category.
- **A known name-rule divergence.** `unaccent` also folds letters NFD does not decompose, so a name such as
  "Łed" is classified `equipamentos` by the SQL load and `outros` by the old web; the shared corpus of 68 names
  proves the two rules agree everywhere else and pins this one case.
- **The web-build lesson of the wave 6 gate.** A client component must import the client-safe contracts subpath
  (for example `@rede-social/contracts/branding`), never the package index: the index pulls `node:fs` into the
  client bundle and only `next build` catches it. The static-routes check (`check:static-routes`) therefore also
  needs a **fresh** build; run `next build` before it and before releasing the web.
- **A bisect caveat.** The commit `fdbec456` (the phone menu's read path) does not type-check alone: it deletes
  what the editor still imported and the next commit, `9f06e218`, restores it. Do not bisect to it.
- **Provisional states removed by the web.** The four store and menu cookies and the older bar-order cookie, and
  the admin-only local preview of the track texts. The "Continue de onde parou" 40% example shown to the admin stays
  as a layout aid (the API stores no admin progress).
- **Not done here, by decision.** Selling physical goods (shipping, stock, sizes) needs checkout and the payment
  gateway: its own phase. A menu per role or per language: not needed while one menu per school is enough.
- **The e2e debt the web release must clear first.** `store.spec.ts` still asserts a list named "Produtos de
  {tenant}" (around lines 229, 430 and 583) that the storefront redesign no longer draws, and its `createProduct`
  fixture inserts products with no category, which on the API-driven storefront sit in no shelf; the web plans of
  this phase could not run Playwright (disk, no server). An end-to-end pass on a running stack is needed before the
  web ships (ledger row M14).

### Manual proofs (hosted)

The ledger lists them (M1 to M16): the phone menu, the covers, the storefront and the Início's featured product on a
real phone; the visual backstops at 320 and 390 px; the homolog deploy and its smoke checks; the read-only check on
every hosted project; each block's production steps in order and then the web once; the hosted check of the
categories and of the untouched `updated_at`; the Playwright specs that could not run; your reading of the
planner's answers OQ-1 to OQ-6 and the defaults PU-1 to PU-7; and telling each school's admin to set their choices
again.

## Phase 10 release (member stories and member communities)

**Every step below is run by the developer, by hand, in this order.** No plan has run any of them: nothing of
Phase 10 has been pushed, deployed or applied to a hosted project, and no agent touches homolog or production. No
command here prints a secret. Phase 10 ships ON TOP of the Phase 9 release ("Phase 09 release (Rede social)") and of
the per-tenant project releases above (09.2, 09.4): it adds nothing a tenant sees until the `super_admin` turns
`social` on for it, and a tenant that already has `social` on gains the member story and the member community the
moment this release is serving. The proofs only the owner can run (a real phone on a hosted host, the live switch
on a per-tenant project, the review items the phase hands over) are in
`.planning/phases/10-rede-social-member-stories-and-communities/10-MANUAL-PROOFS.md` once plan 15 has written it;
a row becomes `passed` only with the evidence you paste and your own date.

### What ships

- **Nine migrations, all expand-only, applied in timestamp order** (MPUB-07, EP-53; the order `ls
  supabase/migrations` prints, all after `20261110163941_profile_form_professional_id_guard.sql`). Each applies on
  an EMPTY tenant project (no row is required by any of them: defaults backfill) and on an existing one:
  1. `20261111143858_member_communities_functions.sql` (hand-written): `app.member_community_hidden_ids()` and the
     Escopo seam `app.community_action_allowed(uuid, text)` (a constant-false stub). It sorts BEFORE the next file
     on purpose (EP-54): the policies of the next file resolve the function when they are created.
  2. `20261111143948_member_communities.sql` (generated): `communities.kind` (`organization` by default, so every
     existing community stays the organization's), the member position check, the creator index and the four
     restrictive policies of the member lane.
  3. `20261111144148_feed_community_audience.sql` (generated): `feed_posts.visibility` accepts `community`, the
     insert gate of the creator, the select branch with no `social` term, and the hidden-creator gate.
  4. `20261111144205_feed_member_update_allowlist.sql` (hand-written): the member update guard on `feed_posts`
     rewritten from a deny-list to an allow-list (closes the Phase 9 advisory).
  5. `20261111145716_member_stories.sql` (generated): `stories.visibility` (`tenant` by default), the insert gate and
     `stories_audience_gate` (organization stories pass for everyone; a member story passes for its author, its
     live followers and the moderator while `social` is on, and for everyone who reads a community whose highlight
     holds it, with `social` on or off).
  6. `20261111150352_story_media_gate.sql` (hand-written): `app.media_asset_hidden` closes the video of a followers-only
     member story to a caller outside its audience.
  7. `20261111151218_moderation_member_content.sql` (hand-written): `moderation_log` accepts the actions
     `story_removed`, `community_archived`, `community_removed` and the subject types `story` and `community`.
  8. `20261111163020_member_stories_authors.sql` (generated): ONE partial index, `stories_tenant_author_expires_idx`,
     for the Explorar authors read. Safe to apply ahead of any code.
  9. `20261112182228_member_content_write_gates.sql` (generated policies plus a hand-written guard and definer, quick
     261112-kuk, closes MPUB-04): the database refuses what the API already refused. Seven restrictive policies
     (`stories_member_delete_gate`, three on `story_highlights`, three on `story_highlight_items`), the
     `stories_member_update_guard` trigger (a member changes a story only by its counters and by the soft delete of
     its own story), the staff branch of `feed_posts_social_insert_gate` limited to no community or an organization
     community, and `app.media_asset_hidden` closing the video of a post in a hidden member community. Tightening
     only, no table, column or row changes; safe to apply ahead of any code.

### The order, and its ONE exception

1. **Migrations first, through the ledgered fan-out** ("databases before API and worker", the Phase 09.2 Cloud Run
   Job, D-544): the Job applies the nine versions to every ready tenant project. Locally, `pnpm db:two` applies the
   whole tenant set to an empty second database and `pnpm db:migrate-all -- --dry-run` lists what is pending per
   project without applying anything; before the release, run both. The runner serialises per database with an
   advisory lock and records each version once, so a second run applies nothing (EP-55).
2. **The WEB deploys BEFORE the API for ONE change, the story wire (A7).** From this release the API sends
   `authorUserId` as `null` for everyone but the author of a story, and sends the new `author` key on a member
   story. The previous web parses the story strictly: its `authorUserId` is required (a `null` fails it) and it
   refuses the unknown `author` key, so it would fail every story page the new API serves. The new web already
   parses an API that predates both (`author` defaults to null, `authorUserId` accepts a uuid or null), so the web
   first is safe. This is the only place in the release where the web does not go last.
3. **API and worker together**, with the web already live. They carry the member rules; the worker needs no new
   job and no new queue.
4. **Nothing else of the web waits**: after step 2 the rest of the web of this phase is live too; there is no
   second web deploy.

**Known window (communities).** The communities read answers three new required keys (`kind`, `createdBy`,
`viewer` with its `actions`) and `memberQuota`. The previous web fails its strict parse of that answer, and the new
web fails the OLD API's answer the other way round. So for the Comunidades screens the web and the API must land
together: do steps 2 and 3 in one sitting, and expect the Comunidades tab of a tenant that has the module on to
error between the two (minutes, not hours). If you want no window, the one-line change is to make the three keys
optional in the web's contract; it was not made here. The platform panel's social sheet is the same shape: an
older web falls back to the default limits (cosmetic) until the new web is serving.

**Rollback.** Redeploy the previous API and worker revision, then the previous web. The migrations stay (they are
expand-only: an older API ignores the new columns, the new policies bind role `member`, and an older API writes
through the staff and system lanes). Turn `social` off for every tenant that has it on BEFORE rolling the API back:
member communities, member stories and their rows are kept and come back when `social` is on again. Never keep the
Phase 10 web in front of an older API (the member entries would call routes the older API does not have).

### Turning it on

Nothing new is switched on by the deploy. A tenant that already has `social` on keeps it; a tenant that does not,
follows the "Ativar a Rede social" item of "Production gate (D-12)" (now with its Phase 10 paragraph: the limit, the
moderation path, the legal wording that covers communities, the dashboard counts decision).

### Open items for the developer (recorded, not decided here)

- **A creator can reactivate a community a moderator archived (UI-SPEC OQ-3).** The data records no actor for an
  archive, so the owner's "reativar" works on a community the tenant admin archived. The moderator's remedy is to
  delete it (a delete is not undone by the creator). Closing it needs an actor column: a later phase.
- **With `social` off the moderator cannot read or delete a LOOSE member story** (pgTAP 231 section 3 against D-718,
  pinned by `apps/api/tests/integration/social-module.test.ts` case 3): the authors routes answer `404 MODULE_DISABLED`
  for everyone, the moderator included, and the audience gate keeps a member story that no highlight holds closed to
  every lane, so `DELETE /v1/stories/{id}` of such a story is the bare `404`. A story held by a community highlight
  stays reachable (the highlight branch has no `social` term), and the moderator's archive and removal of member
  COMMUNITIES and their posts keep working with `social` off, each with its log row. Decide whether a moderator must
  be able to take a loose member story down with `social` off; the gate was not changed.
- **The member byte share (Phase 9 advisory) now also carries story and cover uploads.** A member story and a member
  community's cover are uploads of role `member`, so they draw from the same half of the tenant's media ceiling
  until the 24 h sweeper retires an abandoned one. Nothing else changes in the rule.
- **Photo variants of a member story stay an id capability (accepted residual, the Phase 9 assumption A6).** The width
  variants and the original of a story photo are served by id to anyone in the tenant who holds the id; the story,
  highlight and authors reads are gated, so the id only reaches the audience.
- **The member story video cap (A9).** The cap is the smaller of the member's video seconds and 60. Reading "same as
  a post" literally needs a one-line change in `memberVideoDurationCap` (`packages/core/server/media/member-policy.ts`).
- **The owner dashboard's counts of member stories and communities** (Phase 9 Open Question 3): decide BEFORE `social`
  is enabled on a real tenant; see the "Ativar a Rede social" item.
- **The legal wording (D-478) for third-party content now also covers communities**: the tenant operator's to settle.

### Smoke checks (on the homolog host once it serves this release)

- On a tenant with `social` and the communities module on, a member creates a community, posts in it, and another
  member reads the community and the post; the post is in no Início, Explorar or Reels "Todos".
- A member publishes a story; a follower sees the author in the Explorar row and a stranger gets "Story não
  encontrado"; the story saved in a highlight of the member's own community is readable by every member after its 24
  hours.
- The tenant admin archives a member community and deletes a member story; each writes a moderation log row.
- Turn `social` off: every member write answers 403, the community, its posts and its highlights stay readable, and
  turning it on restores everything with no row changed.

## Phase 10.1 release (paid events through the payment gateway)

**Every step below is run by the developer, by hand, in this order.** No plan has run any of them: nothing of
Phase 10.1 has been pushed, deployed or applied to a hosted project, and no agent touches homolog or production.
No command here prints a secret. Phase 10.1 ships ON TOP of the Phase 09.1 release (access by payment gateway),
of the per-tenant project releases (09.2, 09.4) and of the Phase 10 and 12.x releases above. The proofs only the
owner can run (the first real sale and its real refund, a real phone at 320 and 390 px, the homolog deploy, every
production step, the sketch 021 approval record, the full `pnpm verify`, the planner assumptions to confirm) are in
the ledger `.planning/phases/10.1-*/10.1-MANUAL-PROOFS.md`; it ships
with every row `pending`, and a row becomes `passed` only with the evidence you paste and your own date.

**This release does not, by itself, make any tenant sell a ticket.** A tenant sells tickets only when its
`payments` module is on, a gateway is connected in Pagamentos, and an administrator links a gateway product to an
event in the event form. Until that last step an event behaves exactly as before (see "Per-tenant effect" below).

### What ships

- **Eleven migrations, all expand-only, applied in timestamp order** (TICK-22; the order `ls supabase/migrations`
  prints, all after `20261112182228_member_content_write_gates.sql`). Each applies on an EMPTY tenant project and on
  an existing one: defaults backfill and no row is required by any of them.
  1. `20261113001315_event_tickets.sql` (generated): the third mapping kind `event` with its own `event_id` column on
     `payment_products`, the origin and order columns of `event_attendances` (`origin` defaults to `rsvp`, so every
     existing row and every write of the previous revision keeps its meaning), `refunded_at`, the reference price column
     of `events`, the widened outcome list of `payment_events`, and the indexes.
  2. `20261113001325_event_tickets_fk.sql` (hand-written): the composite foreign key
     `payment_products (tenant_id, event_id) -> events (tenant_id, id)` on delete cascade, inside a catalogue guard.
  3. `20261113003640_event_ticket_member_lane.sql` (generated): the two member attendance policies pinned to origin
     `rsvp` with no order columns.
  4. `20261113003644_event_ticket_guard.sql` (hand-written): `app.event_ticket_mapped` and the attendance guard
     refusing a member's own `going` in an event that has a mapping (`payment_required`).
  5. `20261113003918_event_ticket_guard_exceptions.sql` (hand-written): the final guard body, with the paid path's
     exceptions (past the start, past the capacity, never past the end, never on a cancelled event).
  6. `20261113004658_event_ticket_doors.sql` (hand-written): `app.events_enter` and `app.events_check_in` answer
     `ticket_required` to a member with no presence in a paid event; holders and free events keep their outcomes.
  7. `20261113005835_event_gateway_grant_revoke.sql` (hand-written): the gateway pair that confirms a presence on an
     approved purchase and frees or flags it on a refund.
  8. `20261113010200_event_courtesy_definers.sql` (hand-written): the administrator's courtesy grant and removal,
     the sales lock, the reset and the holders read.
  9. `20261113010607_event_ticket_reads.sql` (hand-written): four tenant-pinned reads (`event_is_paid`,
     `event_checkout_url`, `event_ticket_admin`, `event_title_for`).
  10. `20261113141716_event_ticket_bookkeeping_lock.sql` (hand-written): the attendance guard refuses a member's change
     of the origin or order columns of the member's own row, constraint `event_attendances_bookkeeping_locked` (gap
     CR-01, TICK-06). It replaces the function that item 5 created, so it applies after item 9.
  11. `20261113144645_event_gateway_grant_replay_first.sql` (hand-written): the gateway grant answers an order that
     already holds a presence as already confirmed in every state of the event, marker `WR-03 replay first` (gap
     WR-03, TICK-09). It replaces the function that item 7 created, so it applies after item 10.
- **The web.** The event form's Ingresso section, the Pago tag, the Comprar ingresso zone and the Presença
  confirmada block with its live swap, the two closed doors, the bell row, Participantes with its origin marks and
  Liberar presença, and the ticket rows of Pagamentos. The web reads every new key of the API as optional.
- **The API and the worker.** Three mapping routes (`/v1/payments/event-products/{eventId}`), the courtesy routes,
  the paid facts on the event payload, and the apply job that turns an approved purchase into a presence and a
  refund into its removal. No new queue and no new job name.

### Read-only check on EVERY hosted project (run before anything else)

Run these on each hosted tenant project, **including the one that holds several tenants**, in the Supabase SQL
editor or with `psql` and a read-only role. They only read. Paste the shapes and counts in the ledger; never a
project reference or a tenant name.

```sql
-- A. Is any of this release already on the project? (expected before the release: no row)
select column_name from information_schema.columns
 where table_schema = 'public' and table_name = 'event_attendances'
   and column_name in ('origin', 'order_ref', 'refunded_at');
-- B. Which of this release's versions are already recorded? (expected before the release: no row)
select version from supabase_migrations.schema_migrations
 where version in ('20261113001315', '20261113001325', '20261113003640', '20261113003644', '20261113003918',
                   '20261113004658', '20261113005835', '20261113010200', '20261113010607', '20261113141716',
                   '20261113144645') order by version;
-- C. Which tenants have the payments module on (the only ones that can link a product to an event)?
select tenant_id, enabled from public.tenant_modules where module_key = 'payments';
```

Then, from the repository, the two local checks that need no project:

- `pnpm db:migrate-all -- --dry-run` lists the pending versions per project and writes nothing; on a project that
  already has the Phase 12.3 release the eleven files above are the pending ones.
- The expand-only grep over the eleven files prints nothing:
  `grep -inE 'drop (table|column)|rename|set not null|alter column .* type' supabase/migrations/*_event_ticket*.sql
  supabase/migrations/*_event_gateway*.sql supabase/migrations/*_event_courtesy*.sql`.
  **The documented exception** is not matched by that pattern and is not a drop of data: the generated file
  `20261113001315_event_tickets.sql` drops and re-adds two CHECK constraints in the same file
  (`payment_products_kind_chk` and `payment_events_outcome_chk`) to WIDEN a closed list (kind `event`; the ticket
  outcomes). A widened list accepts everything the old one accepted.

### Order

1. Migrations on every tenant database first, through the ledgered fan-out (the Phase 09.2 Cloud Run Job `migrateAll`, D-544: databases before the services); the eleven files apply in the order of their names, the runner is serialised per database and idempotent, so a re-run is safe. Locally, `bash scripts/db-two-databases.sh --reset` (`pnpm db:two`) applies the whole tenant set to an empty second local database.
2. Web second, once every project is current.
3. API and worker last and together, from a REBUILT image (the image bakes the migrations manifest built by `scripts/build-migrations-manifest.mjs`; an image built before these files does not know them, and a production boot without the manifest stops with `migrations manifest empty`).

**Why this order.** The web reads every new key as optional, so an old API is fine behind a new web (nothing in it
asks for a paid fact the old API does not send), while the new API reads the migrated columns and calls the new
definers, so it must never run before the migrations reach a project: the schema gate holds such a project out as
`updating` instead of letting a member meet the error. The web is therefore never ahead of the migrations either:
its form calls the mapping routes, which exist only in the new API, so an administrator cannot link a product until
the API step is done.

### What keeps the previous API revision working during the fan-out

- **An event with no mapping behaves as before.** Every new branch of the attendance guard, of Entrar and of the
  check-in is gated on the mapping existing (`app.event_ticket_mapped`); a free event, which is every event until an
  administrator links a product, takes the old path byte for byte.
- **Old code writes the default origin.** The previous API inserts attendances without the new columns, so they take
  `origin = 'rsvp'` and no order columns, which is exactly what the pinned member policies accept.
- **The old code never selects the new columns, tables or functions**, so it keeps working against the new database.
- **The two function replacements of the gap round are safe during the fan-out.** Items 10 and 11 replace functions
  with unchanged signatures and change no table, column, grant or API contract. The previous API revision never
  writes the guarded columns as a member and reaches the grant only through the apply job's unchanged call, so it
  keeps working against the new database. The one visible difference: a re-sent approval of an order already
  confirmed settles as no effect instead of "evento encerrado" once the event is over.
- **The closed outcome list is widened, never narrowed.** An older reader of `payment_events` keeps reading every row
  written before the first ticket sells (see the rollback limit below for the rows after it).

### Per-tenant effect

Nothing changes for a tenant until an administrator links a product to an event **and** the tenant has the
`payments` module on **and** a gateway is connected. After that, and only for the linked event: the member sees the
Pago tag and one Comprar ingresso link instead of Vou, an approved purchase for the member's e-mail confirms the
presence by itself, and a refund removes it. Turning the `payments` module off later does NOT reopen the free Vou:
the mapping stays, the event stays paid, and members see "Venda indisponível" until the module is back (D-746). A
tenant without the module sees no ticket anywhere.

### Rollback limit

- **Migrations are never rolled back** (forward-only; there is no down migration). Roll forward with a fix.
- **Before the first ticket sells,** redeploy the previous API and worker revision, then the previous web. Unlink any
  event an administrator linked first (the mapping delete is refused once a ticket is sold, `ticket_locked`).
- **After the first ticket sells, do not roll the API back.** A delivery row then carries one of the new outcomes
  (`ticket_granted`, `ticket_granted_over_limit`, `ticket_revoked`, `ticket_kept`, `event_ended`, `event_cancelled`)
  and an older API would fail its strict outcome list when it reads that row (Eventos recentes would error), and it
  would not know that a paid event has no free Vou. Roll forward with a fix instead.
- **The new API against an old schema is held out `updating`.** Do not release the API before the migrations reach
  every project.

### Smoke checks (on the homolog host once it serves this release)

Read-only SQL on a tenant project, after the Job:

```sql
select column_name from information_schema.columns
 where table_schema = 'public' and table_name = 'event_attendances' and column_name in ('origin', 'order_ref', 'refunded_at');
-- three rows
select proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'app' and proname in ('event_ticket_mapped', 'event_gateway_grant', 'event_gateway_revoke',
   'event_courtesy_grant', 'event_courtesy_remove', 'event_is_paid', 'event_checkout_url', 'event_ticket_admin');
-- eight rows
select count(*) from public.event_attendances where origin <> 'rsvp';
-- 0 on a project where no ticket was ever sold
```

And two more read-only queries, which only read, to prove that the two gap-round replacements (items 10 and 11)
reached the project (ledger row P20):

```sql
select pg_get_functiondef('app.event_attendance_guard()'::regprocedure) like '%event_attendances_bookkeeping_locked%';
-- t
select pg_get_functiondef('app.event_gateway_grant(uuid,uuid,uuid,text,text,boolean)'::regprocedure) like '%WR-03 replay first%';
-- t
```

And in the app, on a test event of a tenant with the payments module on and a gateway connected:

- Link a product to a new test event in the event form (Cobrar ingresso: product id, https link, reference price).
- Read the event as a member: the Pago tag, one Comprar ingresso link to the stored address, no Vou.
- One delivery (a test purchase of the real gateway, or the fake adapter on a local stack only) for that member's
  e-mail: the open page becomes Presença confirmada by itself, the bell shows the row, Participantes marks Pago.
- Refund it in the gateway panel: the presence leaves the list.

### Open items for the developer (recorded, not decided here)

- **The real gateway's signature scheme is still two accepted candidates (adapter note A-P17, risk T-10.1-R3).** A
  ticket is now worth money to a forger. Unchanged by this phase; for the security review.
- **The first real sale and its real refund are unproven** (the product id format and the refund's order id have
  only been seen in the gateway's test deliveries). Ledger row TICK-24.
- **`putStoreMapping` has a latent compensation race** noticed during the phase; worth a quick task.
- **Three review findings remain open advisories for the developer to decide** (ledger row P21): WR-02 (a gateway
  product can stay bound to a deleted event when the release after the delete fails), WR-04 (a failed second write on
  creating a paid event leaves it published with the free Vou open until the product is linked; the accepted order of
  D-744) and IN-01 (the tenant-wide select policy lets a member lane that can run direct SQL read other members'
  origin and order references; the Data API is closed; it needs a quick task or an accepted-risk record beside
  D-206).

### Manual proofs (hosted)

See the ledger named at the top. A row becomes `passed` only with the evidence you paste and your own date.

## Phase 10.2 release (opening of the event sale)

**Every step below is run by the developer, by hand, in this order.** No plan has run any of them: nothing of
Phase 10.2 has been pushed, deployed or applied to a hosted project, and no agent touches homolog or production.
No command here prints a secret. Phase 10.2 ships ON TOP of the Phase 10.1 release (paid events through the payment
gateway) and of every release above it. The proofs only the owner can run (the first real early purchase, the real
phone with a wrong device clock, the screen-reader reading of the counter, the held-out visual checks at 320 px, the
homolog deploy, every production step, the sketch 022 approval record, the full `pnpm verify`, the planner
assumptions to confirm) are in the ledger `.planning/phases/10.2-*/10.2-MANUAL-PROOFS.md`; it ships with every row
`pending`, and a row becomes `passed` only with the evidence you paste and your own date.

**This release does not, by itself, change any event.** Nothing changes for any event until an administrator types a
registration opening date on a PAID event (see "Per-tenant effect" below). An event with no date is open from the
first second, exactly as before this release.

### What ships

- **Three migrations, all expand-only, applied in timestamp order** (the order `ls supabase/migrations` prints, all
  after `20261113144645_event_gateway_grant_replay_first.sql`). Each applies on an EMPTY tenant project and on an
  existing one: both new columns are nullable with no default, so no row is required by any of them.
  1. `20261113230004_event_opening.sql` (generated): `events.registration_opens_at` (nullable, check
     `events_registration_opens_chk`: null, or strictly before `starts_at`) and `event_attendances.ticket_confirmed_at`
     (nullable, check `event_attendances_ticket_confirmed_chk`: only origin `ticket`). Two ADD COLUMN and two ADD
     CONSTRAINT, nothing else.
  2. `20261113230509_event_opening_reads.sql` (hand-written): `app.event_checkout_url(uuid)` now also reads the database
     clock, so the purchase link is null until the opening; the new `app.event_sale_ready(uuid)` tells a closed sale
     from one that has not opened; the trigger `events_opening_guard` (function `app.event_opening_guard()`) refuses a
     change of the date once a paid presence exists (`opening_locked`); `app.event_ticket_reset(uuid)` also clears the
     date when the ticket is turned off.
  3. `20261113231417_event_opening_grant.sql` (hand-written): `app.event_gateway_grant` stamps
     `ticket_confirmed_at` on every write path and still never checks the opening (an early payment confirms the
     presence), `app.event_attendance_guard()` keeps that column out of the member lane, and the new
     `app.event_ticket_before_opening(uuid, uuid, text, text)` (service role only) answers the Eventos recentes mark.
- **The web.** The opening field of the event form, the Em breve tag and short note on the card, the hero and
  `Meus eventos`, the Em breve zone with the live count (seeded from the server, so a wrong device clock changes
  nothing) and its by-itself swap to Comprar ingresso, the holder's live count to the event, and the Antes da
  abertura marks on Participantes and Eventos recentes. The web reads every new key of the API as optional.
- **The API and the worker.** The optional `registrationOpens` key on the event write, the codes
  `opening_after_start` (400) and `opening_locked` (409), the optional `registrationOpensAt`, `serverNow`,
  `saleReady` and `beforeOpening` keys on the reads, and the early-payment flag on the Pagamentos list. No new route,
  table, queue or job name.

### Read-only check on EVERY hosted project (run before anything else)

Run these on each hosted tenant project, **including the one that holds several tenants**, in the Supabase SQL
editor or with `psql` and a read-only role. They only read. Paste the shapes and counts in the ledger; never a
project reference or a tenant name.

```sql
-- A. Is any of this release already on the project? (expected before the release: no row)
select table_name, column_name from information_schema.columns
 where table_schema = 'public'
   and ((table_name = 'events' and column_name = 'registration_opens_at')
     or (table_name = 'event_attendances' and column_name = 'ticket_confirmed_at'));
-- B. Which of this release's versions are already recorded? (expected before the release: no row)
select version from supabase_migrations.schema_migrations
 where version in ('20261113230004', '20261113230509', '20261113231417') order by version;
```

Then, from the repository, the two local checks that need no project:

- `pnpm db:migrate-all -- --dry-run` lists the pending versions per project and writes nothing; on a project that
  already has the Phase 10.1 release the three files above are the pending ones.
- The expand-only grep over the three files prints nothing:
  `grep -inE 'drop (table|column)|rename|set not null|alter column .* type' supabase/migrations/*_event_opening.sql
  supabase/migrations/*_event_opening_reads.sql supabase/migrations/*_event_opening_grant.sql`.

### Order

1. Migrations on every tenant database first, through the ledgered fan-out (the Phase 09.2 Cloud Run Job `migrateAll`, D-544: databases before the services); the three files apply in the order of their names, the runner is serialised per database and idempotent, so a re-run is safe and reports nothing pending. Locally, `bash scripts/db-two-databases.sh --reset` (`pnpm db:two`) applies the whole tenant set to an empty second local database.
2. Web second, once every project is current.
3. API and worker last and together, from a REBUILT image (the image bakes the migrations manifest built by `scripts/build-migrations-manifest.mjs`; an image built before these files does not know them, and a production boot without the manifest stops with `migrations manifest empty`).

**Why this order.** The web reads every new key as optional, so an old API is fine behind a new web (nothing in it
asks for an opening fact the old API does not send), while the new API reads the migrated columns and calls the
redefined definers, so it must never run before the migrations reach a project: the schema gate holds such a project
out as `updating` instead of letting a member meet the error.

**The gap between the web step and the API step.** The form sends the opening key only when the administrator typed
or cleared a date, so between the two steps an unchanged save, a save with no date, and every event that has no
opening keep saving as before. Only a save that CARRIES a date answers a generic error (the previous API's strict
input refuses the unknown key), and nothing is stored by it. The API step follows in the same sitting; do not leave
the web ahead of the API for longer than that, and do not tell an administrator to set a date before the API step is
done.

### What keeps the previous API revision working during the fan-out

- **An event with no opening behaves as before.** `app.event_checkout_url` answers exactly as it did for a null
  `registration_opens_at` (the stored `https:` link while the gateway mode is on, null otherwise), and no event has an
  opening until an administrator sets one, which only the new API can write.
- **Every redefined function keeps its name, signature and grants.** `app.event_checkout_url(uuid)`,
  `app.event_ticket_reset(uuid)`, `app.event_gateway_grant(uuid, uuid, uuid, text, text, boolean)` and
  `app.event_attendance_guard()` are `create or replace` with the same arguments, return types and grants; the three
  additions (`app.event_sale_ready`, `app.event_opening_guard`, `app.event_ticket_before_opening`) are never called by
  the previous revision. The previous apply job reaches the grant through its unchanged call, so an approved purchase
  still confirms a presence; the 10.1 integration files that call these by those names (`events-tickets`,
  `payments-apply-tickets`, `payments-apply`) run UNCHANGED against the migrated database in this phase's gate (ledger,
  "Phase exit gate").
- **The old code never selects the new columns**, and the member lane still writes the same attendance columns, so it
  keeps working against the new database.
- **The new columns are optional and the new keys are optional**, so an older reader of an event payload, strict
  schemas included, only ever meets keys it already knows until an opening is set.

### Per-tenant effect

Nothing changes for any event, in any tenant, until an administrator sets a date on a PAID event. After that, and only
for that event: members see the Em breve tag, the count and the exact opening instead of Comprar ingresso, the server
hands the purchase link out only from the opening instant, and a payment that arrives early still confirms the
presence and is marked Antes da abertura for the administrator. The date cannot change once a ticket is sold and turning
the ticket off clears it. A tenant with the `payments` module off, or a gateway not connected, still sees Venda
indisponível before anything else.

### Rollback limit

- **Migrations are never rolled back** (forward-only; there is no down migration, and these three are expand-only).
  Roll forward with a fix.
- **Before any administrator sets a date,** redeploy the previous API and worker revision, then the previous web.
- **After a date is set, do not roll the API back.** An older API rejects the new input key (a strict input) and does
  not know the two codes `opening_after_start` and `opening_locked`, so an administrator could not read why a save
  failed, and the stored date would sit unseen.
- **An older web against the new API shows Venda indisponível for a sale that has not opened:** it knows no opening,
  and the purchase link is null until the opening, so it draws the closed sale it already draws for a null link.
  Roll the web forward, not back, once a date is set.
- **The new API against an old schema is held out `updating`.** Do not release the API before the migrations reach
  every project.

### Smoke checks (on the homolog host once it serves this release)

Read-only SQL on a tenant project, after the Job:

```sql
select table_name, column_name from information_schema.columns
 where table_schema = 'public'
   and ((table_name = 'events' and column_name = 'registration_opens_at')
     or (table_name = 'event_attendances' and column_name = 'ticket_confirmed_at'));
-- two rows
select proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'app' and proname in ('event_sale_ready', 'event_opening_guard', 'event_ticket_before_opening');
-- three rows
select tgname from pg_trigger where tgname = 'events_opening_guard' and not tgisinternal;
-- one row
select pg_get_functiondef('app.event_gateway_grant(uuid,uuid,uuid,text,text,boolean)'::regprocedure) like '%ticket_confirmed_at%';
-- t
select count(*) from public.events where registration_opens_at is not null;
-- 0 on a project where no administrator has set a date yet
```

And in the app, on a test event of a tenant with the payments module on and a gateway connected:

- Set a date a few minutes ahead on a test paid event (Cobrar ingresso on, product id, link, price, then Abertura das
  inscrições). Read it as a member: the Em breve tag, the count, the exact opening, and no Comprar ingresso.
- Keep the page open and watch the swap: at the opening instant the zone becomes the Comprar ingresso link by itself,
  with no reload, whatever the phone's clock says.
- On a second test event with a date still ahead, make a test purchase with the member's e-mail before the opening: the
  open page becomes Presença confirmada by itself, Participantes marks Pago and Antes da abertura, and Pagamentos,
  Eventos recentes shows the same mark.
- Try to change the date of that event in the form: it shows the date read-only with the sold line.
- On a third event with no sale, turn Cobrar ingresso off and save: the date is cleared and the member sees a free event.

### Note for Phase 13

Plan 13-18 (the purchase switch of the native app) does NOT cover the Comprar ingresso zone or the Em breve zone of an
event: its `files_modified` lists no events file, only the Loja, the locked community and lesson screens, the social
locked post and the sign-up access notices. Whether store policy reaches the admission to a paid event is the
developer's decision to take in Phase 13. Nothing native is built in Phase 10.2.

### Open items for the developer (recorded, not decided here)

- **The re-seed guard of the countdown hook is per instance.** A tab hidden for more than 60 s asks the server for one
  fresh seed per mounted countdown when it comes back: twice on the event page (the blocks and the hidden status),
  once per card on the gallery and the profile rail. It is bounded (one return, one round), never per tick, and the
  shipped visibility refresh already exists beside it. A shared guard would collapse it to one refresh per return and
  needs a change in `useCountdownClock`.
- **At the start, a fresh render of Meus eventos shows `É hoje!` for a paid holder** where the sketch says `Acontecendo
  agora` (the holder branch covers the hours before the start only). The live count hands over at zero while the page
  is open. To decide together with A-UI-15.
- **Two local-database residues unrelated to the phase** (not release items): four story-data cases of the integration
  suite fail on the developer's local database because every local story is older than 24 hours (`feed-query-budget`
  story tables, `isolation` b3 and b8, the 10-10 stories sweep), and pgTAP `154-moderation-log` test 65 fails on
  orphan rows left by earlier integration runs. A fresh seed clears them; no agent runs one.

### Manual proofs (hosted)

See the ledger named at the top. A row becomes `passed` only with the evidence you paste and your own date.

## Phase 12.4 release (support cases)

**Every step below is run by the developer, by hand, in this order.** No plan has run any of them: nothing of
Phase 12.4 has been pushed, deployed or applied to a hosted project, and no agent touches homolog or production.
No command here prints a secret. Phase 12.4 ships ON TOP of the Phase 10.2 release (opening of the event sale) and of
every release above it. The proofs only the owner can run (the first real phone walk of a case, the read-only counts
on a hosted project, the 7-day close on homolog, the held-out visual rows, the screen-reader walk, the sketch 023
approval record, the planner assumptions to confirm) are in the ledger
`.planning/phases/12.4-*/12.4-MANUAL-PROOFS.md`; it ships with every row `pending`, and a row becomes `passed` only
with the evidence you paste and your own date.

**This release changes nothing for a member who never wrote to support.** A member who never opened a support
conversation sees no case, no number and no new screen they did not already have; the direct and group conversations
of the module are never touched (every case column stays null for them). What changes is told in "Per-tenant effect"
below, and it changes on the day of the release for every member who HAS a support conversation.

### What ships

- **Twelve migrations, applied in timestamp order** (the order `ls supabase/migrations` prints, all after
  `20261113231417_event_opening_grant.sql` and its 10.2 siblings). The first ten are expand-only apart from the one
  allowed statement of the activation; the last two are `create or replace` of one function each (the dashboard's
  second builder and the support action definer). Each applies on an EMPTY tenant project and on an existing one.
  1. `20261117082348_chat_cases.sql` (generated): the seven nullable case columns of `chat_conversations`
     (`case_number`, `state`, `owner_user_id`, `category`, `priority`, `resolved_at`, `closed_at`), the tables
     `chat_case_counters` (one row per tenant) and `chat_case_events` (the append-only history), the legacy-safe CHECKs
     (a null state is valid, so a legacy row passes), the unique number per tenant, the open-inbox, member-cases and
     resolved-sweep indexes, the events policy and the insert policy of a born-open case. No NOT NULL, no default.
  2. `20261117082355_chat_cases_functions.sql` (hand-written): the BEFORE INSERT trigger that fills `state = open`,
     `priority = normal`, `category = other` on a support row that left them null (so every writer that only knows the
     old columns keeps working) and the AFTER INSERT trigger that takes the number from the tenant's counter. Only a
     `support` row is touched.
  3. `20261117082657_chat_cases_constraints.sql` (hand-written): the privileges. `chat_case_events` is append-only for
     every lane (UPDATE, DELETE and TRUNCATE revoked) and `chat_case_counters` has no policy and no lane privilege (a
     lane gets 42501, never "zero rows").
  4. `20261117084153_chat_cases_transitions.sql` (hand-written): the REPLACED message trigger function (the same name,
     signature and binding; it also moves the case: a member's reply reopens a resolved case, a staff reply takes an
     unowned open one, a message to a closed case is refused with SQLSTATE CS004) and `app.chat_cases_backfill()`.
  5. `20261117084235_chat_cases_activate.sql` (hand-written, **the one-way step**): ONE `do` block (one statement, so one
     transaction under the ledgered runner AND under the local CLI, which does not wrap a file in a transaction):
     `lock table chat_conversations in share row exclusive mode`, the backfill, the `state` is-not-null CHECK for a
     support row (added not valid, then validated), the new unique index
     `chat_conversations_one_active_case_per_member` and the DROP of `chat_conversations_one_support_per_member`.
  6. `20261117085644_chat_cases_actions.sql` (hand-written): the signal helper `app.chat_case_signal` and the first
     version of `app.chat_case_act` (the take branch only).
  7. `20261117085928_chat_cases_actions_matrix.sql` (hand-written): `app.chat_case_act` redefined whole with every
     action (take, assign, resolve, close, reopen) and the transition table; the twelfth file (item 12) holds the final
     definition.
  8. `20261117090105_chat_cases_edit.sql` (hand-written): `app.chat_case_edit`, the category, subject and priority
     edit, one history row per changed field.
  9. `20261117090857_chat_cases_sweep.sql` (hand-written): `app.chat_cases_auto_close(batch)`, executable by the service
     role only. It rides the kernel's EXISTING hourly sweeper through the chat manifest's `sweepFunctions`: no new queue
     and no new job name.
  10. `20261117092714_dashboard_cases.sql` (hand-written, expand-only): the owner's Atendimento builder per case
      (`app.dashboard_area_support`, with the new `bySubject` key) and the snapshot builder at version 9.
  11. `20261117092952_dashboard_cases_first_response.sql` (hand-written, expand-only): the first response per case; it
      redefines `app.dashboard_area_support` whole and holds its final definition.
  12. `20261117161348_chat_cases_assign_expected_owner.sql` (hand-written, expand-only, WR-04): `app.chat_case_act`
      redefined whole; the assign branch now refuses, under the row lock and before the assignee check, an in-progress
      case whose owner is not the expected one (or none was sent) with CS002 (the route answers 409 `case_stale`), so a
      second admin's concurrent assignment no longer overwrites the first. One `create or replace`, same signature and
      grants; it holds the FINAL definition of the function and opens no failing window: no web earlier than this
      phase has an assign control, and this phase's `AssignSheet` sends the owner it opened on.
- **The web.** The case opener (category and subject on the first message), the case bar and the polite region, `Meus
  chamados` and the bell row of a resolved case, the team's inbox (tabs, owner, priority and awaiting filters, kept in
  the URL), the staff bar with its dialogs and sheets (take, assign, resolve, close, reopen, edit, details), and the
  owner's Atendimento area per case with the `Atendimentos por assunto` card. The web reads every new key of the API as
  optional.
- **The API and the worker.** The case routes and the staff actions, the optional `category` and `subject` keys of the
  member's first message, the optional `case` key on every existing read, the new permission `chat.support.assign`
  (held by `admin_tenant` only), the resolved notice (bell row plus push) and the sweep registered on the hourly
  sweeper. No new table beyond the two above, no new queue, no new job name.

### Read-only check on EVERY hosted project (run before anything else)

Run these on each hosted tenant project, **including the one that holds several tenants**, in the Supabase SQL editor
or with `psql` and a read-only role. They only read. Paste the shapes and counts in the ledger; never a project
reference, a tenant name or a member's e-mail.

```sql
-- A. Is any of this release already on the project? (expected before the release: no row)
select table_name, column_name from information_schema.columns
 where table_schema = 'public'
   and ((table_name = 'chat_conversations'
         and column_name in ('case_number', 'state', 'owner_user_id', 'category', 'priority', 'resolved_at', 'closed_at'))
     or table_name in ('chat_case_counters', 'chat_case_events'));
-- B. Which of this release's versions are already recorded? (expected before the release: no row)
select version from supabase_migrations.schema_migrations
 where version in ('20261117082348', '20261117082355', '20261117082657', '20261117084153', '20261117084235',
                   '20261117085644', '20261117085928', '20261117090105', '20261117090857', '20261117092714',
                   '20261117092952', '20261117161348')
 order by version;
-- C. How big is the table the activation locks? (judge that the lock lasts seconds)
select (select count(*) from public.chat_conversations) as conversations,
       (select count(*) from public.chat_conversations where kind = 'support') as support_conversations,
       (select count(*) from public.chat_messages) as messages;
```

Then, from the repository, the two local checks that need no project:

- `pnpm db:migrate-all -- --dry-run` lists the pending versions per project and writes nothing; on a project that
  already has the Phase 10.2 release the twelve files above are the pending ones.
- The expand-only grep over the phase's files prints nothing except the one allowed statement:
  `grep -inE 'drop (table|column)|rename|set not null|alter column .* type' supabase/migrations/*_chat_cases*.sql
  supabase/migrations/*_dashboard_cases*.sql`. The one destructive statement of the phase is
  `drop index chat_conversations_one_support_per_member` inside the activation (D-802: the old index guaranteed one
  conversation per member, which is exactly what the phase gives up); a `drop index` is not matched by the pattern above,
  so the grep prints nothing at all, and the drop is the line to read by hand in `20261117084235_chat_cases_activate.sql`.

### Order

1. **Migrations** on every tenant database first, through the ledgered fan-out (the Phase 09.2 Cloud Run Job `migrateAll`, databases before the services); the twelve files apply in the order of their names, the runner is serialised per database and idempotent, so a re-run is safe and reports nothing pending. Locally, `bash scripts/db-two-databases.sh --reset` (`pnpm db:two`) applies the whole tenant set to an empty second local database.
2. **Web** second, once every project is current, and in the SAME sitting as step 3.
3. **API and worker** last and together, from a REBUILT image (the image bakes the migrations manifest built by `scripts/build-migrations-manifest.mjs`; an image built before these files does not know them, and a production boot without the manifest stops with `migrations manifest empty`).

**The whole set runs in one sitting.** The three steps follow each other without a pause for the night or for another
task: the failing window below lasts from the activation migration until step 3 is serving, and every minute spent
between them is a minute in which no member can send a message to support.

**Why this order.** The web reads every new KEY of the API as optional, so a previous API behind the new web still
answers every READ; the new API reads the migrated columns and calls the redefined definers, so it must never run
before the migrations reach a project: the schema gate holds such a project out as `updating` instead of letting a
member meet the error.

**The one forbidden adjacency, and the one allowed window, are different things.**

- **Forbidden:** the API (or the worker) before the migrations reached a project. The project is held out `updating`
  instead of letting a member meet the error, until it is current.
- **Allowed, for ONE sitting:** the web ahead of the API, and only because READS tolerate it (every new response key is
  optional). Do not read steps 1 to 3 as interchangeable and do not leave the web ahead of the API beyond the sitting
  (next section).

### What the previous API revision does against the migrated database, and what the new web does against the previous API

The failing windows, in order:

- **Window 1, from `20261117082348_chat_cases.sql` to the activation (seconds to a few minutes per project, benign).**
  The previous API keeps serving every route. A support conversation it inserts after the functions file is born open
  and numbered by the new triggers; the one visible effect is that such a row may take a number BEFORE the backfill
  numbers the older conversations of its tenant (a cosmetic ordering of one row, planner assumption A-12.4-WINDOW,
  recorded in the ledger). Nothing is refused: the case CHECKs are written so a legacy row with a null state passes.
- **Window 2, from the activation migration until the new API serves (the failing window).** Every member message
  through the previous API revision fails with **SQLSTATE 42P10**, because its `on conflict (tenant_id,
  created_by_user_id) where kind = 'support'` text no longer matches any index once the old one is dropped; the member
  sees the send error and nothing is stored. A staff reply to a migrated **Fechado** case fails with the case-closed
  refusal (SQLSTATE CS004, a 500 for the previous code). The share-row-exclusive lock of the activation itself holds
  concurrent writers of `chat_conversations` for seconds, never reads.
- **What keeps working in window 2:** every read; the previous inbox listing (it also lists the closed cases); staff
  replies to Aberto, Em atendimento and Resolvido cases; the direct and group conversations; every other module. The
  owner's Atendimento shows "preparing" if the version 9 snapshot is built by the hourly dispatcher before the API
  deploy (the previous API's strict payload parse refuses the new key), for minutes and for the owner only.
- **The new web against the PREVIOUS API.** Between the web step and the API step the new web's first message sends
  `category` and `subject`, which the previous API's strict body refuses; its staff actions and inbox filters call
  routes and query keys the previous API does not have; and member sends already fail with 42P10 once the activation
  ran. So the web step and the API step MUST be run in one sitting (as the Phase 10.2 notes require), and the new web
  never stays ahead of the API beyond it. Only READS tolerate the gap.
- **Two runs of `db:migrate-all` must never overlap.** The fan-out runs the projects one at a time, each file in its
  own transaction; a second run started while the first holds the activation's lock only waits, but two runs at once
  are never the plan.

### Per-tenant effect

- **The first-day effect (D-814).** The backfill turns every ANSWERED conversation into a **Fechado** case and every
  conversation whose last message is the member's and unread into an **Aberto** one; none is Em atendimento or
  Resolvido right after the migration. So on release day a member who had a conversation opens `/suporte` to the
  opener (the first-message screen) and finds their history under `Meus chamados`, and their next message opens case
  N+1 even if the talk was alive an hour before. A tenant whose members were all answered ends with every migrated case
  Fechado and none Aberto: that is expected, not a defect.
- **Every migrated case is category Outro**, so the owner's `Atendimentos por assunto` card is dominated by Outro until
  new cases arrive.
- **The number is a lower bound of the tenant's volume.** A member sees only their own case number; it reveals a lower
  bound of how many cases the tenant has had (accepted, A12 of the research; recorded in the ledger).
- **A project with no support conversation** (and a tenant with the chat module off) is untouched: the activation is a
  no-op that still swaps the index, and the read-only counts print 0, which is correct.
- **The team** gets the inbox tabs, the owner and priority filters and the case bar; only `admin_tenant` holds the new
  `chat.support.assign` permission (assign to a colleague). A team member who was answering a member keeps answering.

### Rollback limit

- **Migrations are never rolled back** (forward-only; there is no down migration). Roll forward with a fix.
- **The previous API revision cannot serve once a member has two cases or any case is resolved or closed under the new
  code**: its member send fails with 42P10 from the activation on, and a staff reply to a Fechado case fails. The
  rollback limit is roll-forward: fix and redeploy the new API, never the previous one.
- **An older web against the new API** shows the thread without the opener, the case bar and `Meus chamados`; it still
  reads and sends, because every new key of the API is optional, but the team loses the inbox tabs, the filters and
  the case actions. Roll the web forward, not back.
- **The new API against an old schema is held out `updating`.** Do not release the API before the migrations reach
  every project.

### After the migration: read-only counts (every project)

```sql
-- D. Per-state counts, in this order: open, in_progress, resolved, closed.
--    Right after the migration in_progress and resolved are 0 on every project.
select state, count(*) from public.chat_conversations where kind = 'support'
 group by state
 order by array_position(array['open', 'in_progress', 'resolved', 'closed'], state);
-- E. Numbers are 1..N per tenant: max(case_number) equals the count of support conversations. Paste the pair per tenant as
--    "tenant 1, tenant 2" (never the tenant id). One off in either direction is a defect.
select max(case_number) as max_number, count(*) as cases
  from public.chat_conversations where kind = 'support' group by tenant_id;
-- F. The same, summarised: expected 0 rows.
select count(*) from (select 1 from public.chat_conversations where kind = 'support'
 group by tenant_id having max(case_number) <> count(*)) t;
```

### Smoke checks (on the homolog host once it serves this release)

Read-only SQL on a tenant project, after the Job:

```sql
select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'app' and proname in ('chat_case_act', 'chat_case_edit', 'chat_case_signal', 'chat_cases_auto_close',
   'chat_cases_backfill', 'chat_conversations_before_insert', 'chat_conversations_after_insert');
-- 7
select indexname from pg_indexes where indexname in ('chat_conversations_one_active_case_per_member',
   'chat_conversations_one_support_per_member');
-- one row: the new index only
select count(*) from public.chat_conversations where kind = 'support' and (state is null or case_number is null);
-- 0
```

And in the app, on a homolog tenant with the chat module on, one member account and one admin account:

- As the member, open `/suporte` with no open case: the opener with the category and the subject. Send the first message:
  the case bar shows `Chamado #N` and the thread opens.
- As the team, find the case in the inbox, Em aberto: take it (Em atendimento), reply, resolve it. As the member, see the
  bell row of the resolved case and the push on the phone.
- As the member, reply to the resolved case: it reopens (Aberto). The team closes it. As the member, send again: the
  opener appears and the message opens the NEXT number.
- As the owner, open Atendimento: the queue counts cases, and `Atendimentos por assunto` lists the five categories (the
  migrated ones under Outro).
- The 7-day close is observed on homolog only, with `resolved_at` set back by hand (ledger row): the sweep is hourly, so
  a case set back by 7 days and a minute closes within the hour, and one set back by exactly 7 days closes on the next run.

### Manual proofs (hosted)

See the ledger named at the top. A row becomes `passed` only with the evidence you paste and your own date.

## Phase 12.5 release (voice messages)

**Every step below is run by the developer, by hand, in this order.** No plan has run any of them: nothing of
Phase 12.5 has been pushed, deployed or applied to a hosted project, and no agent touches homolog or production.
No command here prints a secret. Phase 12.5 ships ON TOP of the Phase 12.4 release (support cases) and of every
release above it: in the same sitting as the 12.4 release or after it, never before it (the voice routes and the
case transitions read the case columns of 12.4). The proofs only the owner can run (the phone walks on an iPhone,
an Android phone and Firefox, the call during a recording, the seek after the link's hour, the installed app's
service worker, the screen-reader walk, the held-out visual rows, the sketch 024 approval record, the planner
assumptions to confirm, every hosted release step and the first-day checks, the image measurement on Cloud Run, the
first CI run of the new apt step, the run of the end-to-end spec and the full `pnpm verify`) are in the ledger
`.planning/phases/12.5-*/12.5-MANUAL-PROOFS.md`; it ships with every row `pending`, and a row becomes `passed` only
with the evidence you paste and your own date.

**This release changes nothing for a member who never records.** No existing message, route, case or screen changes
for a member or a team member who only types. What changes is told in "Per-tenant effect" below; the one visible
change on the day of the release, for every tenant with the `chat` module on, is the microphone where a disabled
send button was.

### What ships

- **Seven migrations, applied in timestamp order** (the order `ls supabase/migrations` prints, all after
  `20261117161348_chat_cases_assign_expected_owner.sql`). All seven are expand-only: this phase has no allowed
  destructive statement (see the grep below). Each applies on an EMPTY tenant project and on an existing one. The one
  step that cannot be undone is item 3 (D-865).
  1. `20261117214322_media_audio_kind.sql` (generated, then reshaped by hand): the CHECKs `media_assets_kind_chk` and
     `media_assets_purpose_chk` widened by one value each (`audio` and `voice`, appended after every value they
     accepted before), each swap one `alter table` statement (drop plus add NOT VALID) followed by `validate
     constraint`. Every existing row already satisfies the wider lists.
  2. `20261117214440_media_bucket_audio.sql` (hand-written, idempotent, guarded with `to_regclass`): the private
     `media` bucket's mime allow-list goes from ten to thirteen (the ten it held plus `audio/webm`, `audio/mp4` and
     `audio/ogg`); `public` stays false and no `storage.objects` policy is added.
  3. `20261117220919_chat_voice_messages.sql` (generated, with the safe swaps added by hand, **the one-way step**,
     D-865): `chat_messages.body` becomes nullable, the row gains `media_asset_id` (a foreign key to `media_assets`,
     added NOT VALID then validated) and `voice_seconds` (`smallint`), the CHECK `chat_messages_body_chk` keeps its name
     and reads "null or 1 to 2000", the new CHECK `chat_messages_content_chk` requires exactly one of a text row or a
     recording row of 1 to 300 seconds, the partial unique index `chat_messages_tenant_media_asset_uq` makes a repeated
     send of the same take collide, and the policy `chat_messages_insert` is replaced in ONE statement (the shipped
     author and side predicates plus the clause that accepts only the author's own `ready`, undeleted `audio`/`voice`
     asset whose duration equals `voice_seconds`). No UPDATE or DELETE policy or grant is added. Once applied to a tenant
     database it stays: the column, the CHECK, the index and the policy are what a recording rests on.
  4. `20261117223744_chat_asset_gate_seam.sql` (hand-written, kernel): the stub `app.chat_asset_hidden(uuid)` (answers
     false) and the definer `app.voice_asset_retired(uuid)`, both with an empty `search_path`, EXECUTE revoked from
     PUBLIC and granted to `authenticated`. It sorts before the chat body of the gate on purpose.
  5. `20261117223747_chat_voice_gate.sql` (hand-written, chat): the invoker body of `app.chat_asset_hidden` through
     `create or replace` (D-867): a recording opens for its uploader and for whoever can read a message that references
     it through the chat policies, and for nobody once it is retired.
  6. `20261117230510_chat_voice_orphans_sweep.sql` (hand-written): `app.chat_voice_orphans_sweep(int)`, a definer
     executable by `service_role` only, that soft-deletes a voice take older than 24 hours that no message references,
     within its own tenant. It rides the kernel's EXISTING hourly sweeper through the chat manifest's `sweepFunctions`:
     no new queue and no new job name.
  7. `20261117230638_chat_voice_account_deletion.sql` (hand-written): `app.account_anonymise(uuid)` REPLACED by the
     body of `20261105152916_reports_blocks_functions.sql` character for character plus one statement after the avatar
     step (the member's `voice` assets in the locked row's tenant are soft-deleted). It is a security-relevant function
     of the account-deletion path: read the diff by hand (the command is in "Read-only check" below) before you apply it
     to a hosted project.
- **The API and the worker, from a REBUILT image.** The one image (`apps/api/Dockerfile`, roles `api`, `worker` and
  `migrate`) now contains **ffmpeg and ffprobe** (Debian 12 package `7:5.1.9-0+deb12u1` on `node:24-slim`, installed
  in the runner stage before `USER node`). The worker normalizes every recording to one mono AAC `audio/mp4` file with
  it. The image grew by 158,376,788 bytes (about 151 MiB; 204,116,377 bytes without, 362,493,165 with); a local
  start-up proxy (container creation to the exit at environment validation, five runs each) read a median of 1.169 s
  without and 1.235 s with, and **the real Cloud Run cold start of the rebuilt revision was not measured** (the API
  needs a live database to boot; ledger row). The image also bakes the migrations manifest built by
  `scripts/build-migrations-manifest.mjs`, so the API step is a REBUILD, never a redeploy of the old image: an image
  built before these files does not know them, and a production boot without the manifest stops with `migrations
  manifest empty`. Both deploy workflows (`deploy-api.yml`, `deploy-hml.yml`) already build this Dockerfile, so a normal
  deploy carries ffmpeg with no workflow edit. The shared CI action also installs ffmpeg (its first run on a GitHub
  runner is a ledger row).
- **The API and worker code.** The `audio` media kind and the `voice` purpose, the two voice routes
  (`POST /v1/chat/support/voice-messages` for the member, `POST /v1/chat/conversations/{id}/voice-messages` for the
  team), the read gate on `GET /v1/media/{id}/original`, the refusal of `DELETE /v1/media/{id}` for a recording, the
  exclusion of recordings from the admin media library, the optional voice keys on the message and preview reads, the
  push words, the orphan sweep on the hourly sweeper and the recording step of the account deletion. No new table, no
  new permission, no new queue, no new job name.
- **The web.** The microphone in the shared composer, the recorder, the player in the bubble, the pending and failed
  bubbles, the previews on the inbox row and on `Meus chamados`, the member-side blocked sentence, the microphone text
  of the native shell, and the service worker rule that leaves audio and video requests to the browser (so a Range
  request reaches the network untouched on Safari). The web reads every new key of the API as optional.

### Read-only check on EVERY hosted project (run before anything else)

Run these on each hosted tenant project, **including the one that holds several tenants**, in the Supabase SQL editor
or with `psql` and a read-only role. They only read. Paste the shapes and counts in the ledger; never a project
reference, a tenant name or a member's e-mail.

```sql
-- A. Is any of this release already on the project? (expected before the release: no row)
select column_name from information_schema.columns
 where table_schema = 'public' and table_name = 'chat_messages'
   and column_name in ('media_asset_id', 'voice_seconds');
-- B. Which of this release's versions are already recorded? (expected before the release: no row)
select version from supabase_migrations.schema_migrations
 where version in ('20261117214322', '20261117214440', '20261117220919', '20261117223744',
                   '20261117223747', '20261117230510', '20261117230638')
 order by version;
-- C. How big are the two tables the release widens? (the swaps are quick, but read the size)
select (select count(*) from public.chat_messages) as messages,
       (select count(*) from public.media_assets) as media_assets;
-- D. Does the bucket still hold the ten old mimes? (expected before the release: 10, f for the audio test)
select cardinality(allowed_mime_types) as mimes,
       allowed_mime_types @> array['audio/webm', 'audio/mp4', 'audio/ogg'] as has_audio,
       public
  from storage.buckets where id = 'media';
```

Then, from the repository, the local checks that need no project:

- `pnpm db:migrate-all -- --dry-run` lists the pending versions per project and writes nothing; on a project that
  already has the Phase 12.4 release the seven files above are the pending ones.
- The expand-only grep over the phase's files prints NOTHING (this phase has no allowed destructive statement):
  `grep -inE 'drop (table|column)|rename|set not null|alter column .* type' supabase/migrations/*_media_audio_kind.sql
  supabase/migrations/*_media_bucket_audio.sql supabase/migrations/*_chat_asset_gate_seam.sql
  supabase/migrations/*_chat_voice*.sql`. The statement that makes `body` nullable is `alter column ... drop not null`
  (a widening: every existing row already satisfies it), which the pattern does not match, and the swaps of the
  CHECKs and of the policy are single `alter` statements that replace a rule by a wider one.
- The body diff of the replaced account function prints only added lines (a `<` line is a defect):
  `diff <(awk '/function app.account_anonymise/{f=1} f&&/^\$\$;/{print; exit} f' supabase/migrations/20261105152916_reports_blocks_functions.sql) <(awk '/function app.account_anonymise/{f=1} f&&/^\$\$;/{print; exit} f' supabase/migrations/20261117230638_chat_voice_account_deletion.sql)`.

### Order

1. **Migrations** on every tenant database first, through the ledgered fan-out (the Phase 09.2 Cloud Run Job `migrateAll`, databases before the services); the seven files apply in the order of their names, the runner is serialised per database and idempotent, so a re-run is safe and reports nothing pending. **The whole set runs in one sitting through `pnpm db:migrate-all`, one project at a time, and never two runs at once.**
2. **API and worker** second and together, from the REBUILT image that contains ffmpeg, once every project is current.
3. **Web** last, in the SAME sitting as step 2.

**Why this order (it differs from 12.4).** The API and the worker read the migrated columns and the kernel serves audio
before any client can send one, so they must come after the migrations and must carry ffmpeg; the web sends voice only
after that. The web must NOT precede the API: a voice send would reach routes and a media kind the previous API does
not have. The previous web against the migrated database and the new API is unaffected, because no recording exists
until the new web sends one and every new key of the API is optional.

**The check of the worker comes first.** Before the web step, confirm that the new worker revision is the rebuilt
image (`ffmpeg -version` answers in it, or the build log of the deploy prints the ffmpeg and ffprobe versions): the
worker is the role that runs ffmpeg, and an API revision with ffmpeg beside a worker without it still leaves every
upload `processing`.

### What each window does

- **Window 1: the web ahead of the API (benign only inside one sitting).** The new web's first voice upload is
  refused by the previous API (the `audio` kind is not in its contract), and a voice send meets routes the previous API
  does not have. So the web step and the API step run in ONE sitting and the web never stays ahead beyond it. What
  keeps working: every read, because every new key of the API is optional; every text send; every other module.
- **Window 2: an API or worker revision built WITHOUT ffmpeg (an image that was not rebuilt).** The upload is
  accepted, the file is checked and the asset stays `processing`; the derive job runs, cannot start ffmpeg, retries and
  ends `failed` with no recording ever becoming `ready`. The web gives up waiting after about 20 seconds and the member's bubble shows the retriable failure line, with a retry that cannot succeed until the worker is fixed. The
  API and worker step MUST deploy the rebuilt image, and the worker is checked first (above). What keeps working:
  every text message and every read.
- **Window 3: the API before the migrations (held out, as for every phase).** The new code reads the new columns and
  calls the new functions; a project the migrations have not reached is held out `updating` by the schema gate
  instead of letting a member meet the error. Do not release the API before the migrations reach every project.
- **Window 4: the previous web against the migrated database and the new API.** Unaffected. No voice row exists until
  the new web sends one, and the previous web's strict parser is never handed one in this order.
- **Window 5: this phase before the 12.4 release.** Never. The voice routes reuse the case flow, the case
  columns and the transition trigger of 12.4; ship in the same sitting as 12.4 or after it.
- **Two runs of `db:migrate-all` must never overlap.** The fan-out runs the projects one at a time, each file in its
  own transaction; two runs at once are never the plan.

### Per-tenant effect

- **The first-day effect (D-868 and the rest).** Nothing changes for a member who never records. With the `chat`
  module on, **every support composer shows the microphone where a disabled send button was**, for members and for the
  team alike, on the day of the release. A tenant with `chat` off sees nothing.
- **Recordings count in the tenant's storage quota and in the member's half share**, through the existing media byte
  sums, with no separate budget. An AAC take of five minutes is about 2 to 3 MB.
- **A deleted or anonymised member's recordings read "Mensagem de voz apagada" from then on.** The account deletion
  soft-deletes the member's voice assets in the same step as the avatar; the message stays in the thread with no
  player; the hourly sweeper purges the file and, for a recording a message references, keeps a tombstone row (status
  `failed`, reason `purged_referenced`, `deleted_at` set) so the message keeps reading "apagada". It is a system
  action: nobody has a delete button for a sent recording.
- **The orphan sweep starts on the first hourly run.** Every voice take older than 24 hours that no message references
  is soft-deleted and then purged by the hourly sweeper; a take recorded and not sent leaves the quota after a day.
- **The account-deletion function's body changed by one statement** (item 7 above). Read the diff before you apply it.
- **The team's and the member's pushes** read "Mensagem de voz · m:ss" where a text preview goes; a recording that is
  already gone when the push is built sends no push.
- **The bytes of a recording are private to its conversation.** Only its uploader and the people who can read the
  message open `GET /v1/media/{id}/original`; anyone else, in the tenant or outside it, gets the same bare 404 as a
  miss. The signed link lives one hour, so a copied link works until it expires (the accepted residual T-12.5-29).

### Rollback limit

- **Migrations are never rolled back** (forward-only; there is no down migration, and D-865 is one-way once applied to
  a tenant database). Roll forward with a fix.
- **Rolling the WEB back to the previous revision after a voice message exists** makes every thread that holds one
  unreadable by that web until it is rolled forward: its strict message parser refuses the new `voice` key. Roll the web
  forward, not back.
- **Rolling the API or the worker back to a revision without ffmpeg** leaves every new upload `processing`, then
  `failed`. Roll forward with a rebuilt image, never back to one built before this phase.
- **The new API against an old schema is held out `updating`.** Do not release the API before the migrations reach
  every project.

### After the migration: read-only checks (every project)

```sql
-- E. The bucket now holds thirteen mimes, the audio ones included, and is still private.
--    Expected: 13, t, f.
select cardinality(allowed_mime_types) as mimes,
       allowed_mime_types @> array['audio/webm', 'audio/mp4', 'audio/ogg'] as has_audio,
       public
  from storage.buckets where id = 'media';
-- F. The four CHECKs exist and are validated. Expected: four rows, all t.
select conname, convalidated from pg_constraint
 where conname in ('media_assets_kind_chk', 'media_assets_purpose_chk', 'chat_messages_body_chk', 'chat_messages_content_chk')
 order by conname;
-- G. The insert policy was replaced (the asset clause is in it) and the unique index exists. Expected: t, 1.
select (select with_check ilike '%voice%' from pg_policies
         where schemaname = 'public' and tablename = 'chat_messages' and policyname = 'chat_messages_insert') as policy_replaced,
       (select count(*) from pg_indexes where indexname = 'chat_messages_tenant_media_asset_uq') as unique_index;
-- H. The three functions exist with the right grants. Expected, in this order:
--    chat_asset_hidden        authenticated t, anon f, service_role f
--    chat_voice_orphans_sweep authenticated f, anon f, service_role t
--    voice_asset_retired      authenticated t, anon f, service_role f
select p.proname,
       has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
       has_function_privilege('anon', p.oid, 'execute') as anon,
       has_function_privilege('service_role', p.oid, 'execute') as service_role
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'app' and p.proname in ('chat_asset_hidden', 'voice_asset_retired', 'chat_voice_orphans_sweep')
 order by p.proname;
-- I. The replaced account function names the voice purpose. Expected: t.
select p.prosrc ilike '%''voice''%' as names_voice
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'app' and p.proname = 'account_anonymise';
-- J. No message row breaks the content rule (it is a validated CHECK, so 0 is the only answer). Expected: 0, 0.
select count(*) filter (where body is null and media_asset_id is null) as neither,
       count(*) filter (where body is not null and media_asset_id is not null) as both
  from public.chat_messages;
```

### Smoke checks (on the homolog host once it serves this release)

In the app, on a homolog tenant with the `chat` module on, one member account and one support or admin account, on a
phone and on a desktop browser (the first real-device walks are ledger rows):

- As the member, open `/suporte`: the microphone shows where the send button was. Tap it, allow the microphone,
  speak for a few seconds, tap send. The bubble shows at once with "Enviando", then settles with the length; the case
  opens (or the existing one takes the message).
- As the team, find the case in the inbox: the row reads the microphone glyph and "Mensagem de voz · m:ss", and the
  phone got the push "Mensagem de voz · m:ss". Open the thread and play the recording: it starts on the first tap. Drag
  the bar and play again from there (a Range request).
- As the team, reply with a recording: the member's bubble and the member's push read the same words.
- Try the media id as another member of the same tenant (the bare 404) and as the uploader (302).
- Delete a throwaway member and see "Mensagem de voz apagada" in the thread, with no player.
- Record a take and do not send it; after 24 hours and the next hourly run the take is gone from the quota (ledger row).

### Manual proofs (hosted)

See the ledger named at the top. A row becomes `passed` only with the evidence you paste and your own date.

## Phase 11 release (direct messages, block effects and reports)

**Every step below is run by the developer, by hand, in this order.** No plan has run any of them: nothing of
Phase 11 has been pushed, deployed or applied to a hosted project, and no agent touches homolog or production. No
command here prints a secret. Phase 11 ships ON TOP of the Phase 13 report and block slice (the report queue, the
member block and their three actions) and of every release above it, including 12.5 (voice messages): the direct
voice route reuses the 12.5 recording machinery. The proofs only the owner can run (two real phones with a push on
each, the banner per conversation and its suppression in the foreground, voice heard by the two participants only, the
blocked member's strip on a device, the report of every subject and the `Nova denúncia` push, the screen-reader walks,
the held-out visual rows, the two Playwright runs, the sketch 025 approval kind and the defaults, every hosted release
step and the first-day checks, and the full `pnpm verify`) are in the ledger
`.planning/phases/11-rede-social-direct-messages-member-blocking-and-reports/11-MANUAL-PROOFS.md`; it ships with every
row `pending`, and a row becomes `passed` only with the evidence you paste and your own date.

**A tenant without the `social` module sees no change in conversations or follows.** What every tenant does get, on
the day of the release and gated by nothing (D-616, intentional), is the report and block slice's entries in the
browser and the new `Membros bloqueados` and `Denúncias` rows. What changes with `social` and `chat` on is told in
"Per-tenant effect" below.

### What ships

- **Thirteen migrations, applied in timestamp order** (the order `ls supabase/migrations` prints, all after
  `20261117230638_chat_voice_account_deletion.sql`). All thirteen are expand-only: this phase has no allowed
  destructive statement (see the grep below). Each applies on an EMPTY tenant project and on an existing one. The one
  step that cannot be undone is item 9 (D-730).
  1. `20261119155818_direct_pair_gates.sql` (hand-written): the helper definers `app.pair_open_in`,
     `app.members_blocked_between`, `app.social_pair_open` (system user only) and `app.direct_pair_readable`.
  2. `20261119155903_direct_pairs.sql` (generated): `chat_conversations.direct_low_user_id` and
     `direct_high_user_id` (nullable), two CHECKs and the partial unique index `chat_conversations_direct_pair_uq`, so a
     pair has one conversation.
  3. `20261119155914_direct_open.sql` (hand-written): `app.direct_conversation_open(uuid)`, the only creator of a
     direct conversation (SQLSTATE `DM001` on a refusal).
  4. `20261119160110_direct_policies.sql` (generated): `chat_conversations_insert` narrowed to support rows (a member
     lane can no longer create a direct) and `chat_conversations_select` gains the readable-pair term.
  5. `20261119162341_direct_triggers.sql` (hand-written): `app.chat_messages_before_insert` and
     `app.chat_messages_after_insert` REPLACED, so a send to a closed pair is refused under the conversation row lock
     and the recipient gets the `chat.unread` signal. It is a security-relevant function: read the diff by hand (the
     command is in "Read-only check" below) before you apply it to a hosted project.
  6. `20261119162800_direct_notice.sql` (hand-written): `app.direct_message_notice(uuid)`, a definer that only the
     system user (the worker) can run.
  7. `20261119173204_block_effects.sql` (hand-written): `app.member_block_create` REPLACED: it takes the pair
     conversation row lock, writes the block and deletes the follows between the pair in both directions, in one
     transaction.
  8. `20261119173313_follow_block_policy.sql` (generated): the follow insert policy refuses a follow across a block,
     in both directions.
  9. `20261119194425_report_subjects.sql` (generated, **the one-way step**, D-730): the report subject CHECK is
     widened by four values appended after the two it held (`story`, `story_comment`, `community`, `direct_message`),
     and `content_reports` gains the nullable `media_asset_id` and `voice_seconds`, two CHECKs and a partial index.
     Once applied to a tenant database it stays.
  10. `20261119194436_report_subjects_functions.sql` (hand-written): `app.content_report_create` REPLACED with the four
      new branches, each snapshotting exactly one item.
  11. `20261119194821_chat_support_conversation_gate.sql` (hand-written): `app.chat_conversation_is_support(uuid)`.
  12. `20261119194838_direct_participants_policy.sql` (generated): `chat_participants_select` narrowed so the staff
      read the participant rows of support conversations only. This is the staff-participants policy fix of plan 11-09
      (who talks to whom in a direct is no longer readable by staff); the policy calls the definer of item 11 directly.
  13. `20261119195211_report_voice_gate.sql` (hand-written): `app.chat_asset_hidden` REPLACED with the report clause,
      so the administrator plays a reported recording only through its report.
- **The API and the worker (one image, deployed together).** The direct routes (open, send, voice, list, detail),
  the member block and unblock by membership id, the reported-subject routes and the resolve dispatcher, the follow
  notice (`social.followed`), the `report.created` source, and the direct push branch with a literal title (`titleText`
  on the push hint, a STRICT schema widened in the worker by plan 04). No new queue and no new job name.
- **The web.** Conversas (the list, the thread with its five composer states, the entry points on the profile and on
  the `/membros` row), the menus and sheets to report and block on every subject, `Membros bloqueados`, the
  `Denúncias` queue with six subjects, and the two bell rows (`começou a te seguir` and `Nova denúncia`).
- **Facts the notes below rely on.** The API emits no signal on a block or an unblock (a thread open on another device
  learns on the next message signal, subscribe or refocus). The header of an open thread keeps the removed member's old
  name until the next navigation. `unreadCount` is capped at 100 in the strict contract and the screen shows `99+`.
  Staff never get `Bloquear {name}` (A-11-ROLE): the rider and the screen enforce it, the database function
  `app.member_block_create` does not. The banner is not shown while the app is visible, by the global service-worker
  rule (assumption A5, two phones needed).

### Read-only check on EVERY hosted project (run before anything else)

Run these on each hosted tenant project, **including the one that holds several tenants**, in the Supabase SQL editor
or with `psql` and a read-only role. They only read. Paste the shapes and counts in the ledger; never a project
reference, a tenant name or a member's e-mail.

```sql
-- A. Is any of this release already on the project? (expected before the release: no row)
select column_name from information_schema.columns
 where (table_schema = 'public' and table_name = 'chat_conversations'
        and column_name in ('direct_low_user_id', 'direct_high_user_id'))
    or (table_schema = 'public' and table_name = 'content_reports'
        and column_name in ('media_asset_id', 'voice_seconds'));
-- B. Which of this release's versions are already recorded? (expected before the release: no row)
select version from supabase_migrations.schema_migrations
 where version in ('20261119155818', '20261119155903', '20261119155914', '20261119160110', '20261119162341',
                   '20261119162800', '20261119173204', '20261119173313', '20261119194425', '20261119194436',
                   '20261119194821', '20261119194838', '20261119195211')
 order by version;
-- C. Is the wider subject CHECK still absent? (expected before the release: f, the list does not name 'story')
select (select pg_get_constraintdef(oid) ilike '%direct_message%' from pg_constraint
         where conname = 'content_reports_subject_type_chk') as wider_check_live;
-- D. How big are the tables the release touches?
select (select count(*) from public.chat_conversations) as conversations,
       (select count(*) from public.chat_messages) as messages,
       (select count(*) from public.content_reports) as reports;
```

Then, from the repository, the local checks that need no project:

- `pnpm db:migrate-all -- --dry-run` lists the pending versions per project and writes nothing; on a project that has
  the 12.5 release the thirteen files above are the pending ones.
- The expand-only grep over the phase's files prints NOTHING (this phase has no allowed destructive statement):
  `grep -inE 'drop (table|column)|rename|set not null|alter column .* type' supabase/migrations/*_direct_pair_gates.sql
  supabase/migrations/*_direct_pairs.sql supabase/migrations/*_direct_open.sql supabase/migrations/*_direct_policies.sql
  supabase/migrations/*_direct_triggers.sql supabase/migrations/*_direct_notice.sql supabase/migrations/*_block_effects.sql
  supabase/migrations/*_follow_block_policy.sql supabase/migrations/*_report_subjects.sql
  supabase/migrations/*_report_subjects_functions.sql supabase/migrations/*_chat_support_conversation_gate.sql
  supabase/migrations/*_direct_participants_policy.sql supabase/migrations/*_report_voice_gate.sql`. The widening of the
  subject CHECK drops and adds a constraint (not a column), which the pattern does not match.
- The replaced `app.chat_messages_before_insert` and `app.chat_asset_hidden` bodies, and the replaced
  `app.account_anonymise` of 12.5 (untouched here), differ from their previous newest version only by added lines; a `<`
  line is a defect. For the before-insert trigger, diff the body of `20261119162341_direct_triggers.sql` against the
  newest earlier file that defines it (`grep -l 'function app.chat_messages_before_insert' supabase/migrations/*.sql`).

### Order

1. **Migrations** on every tenant database first, through the ledgered fan-out (the Phase 09.2 Cloud Run Job `migrateAll`, databases before the services); the thirteen files apply in the order of their names, the runner is serialised per database and idempotent, so a re-run is safe and reports nothing pending. **The whole set runs in one sitting through `pnpm db:migrate-all`, one project at a time, and never two runs at once.**
2. **Web** second, once every project is current.
3. **API and worker** last and together, from the same image build, in the same sitting as step 2.

**Why this order inverts the API-first rule (it is the Phase 8 and 12.4 rule).** The new web tolerates both APIs: it
reads every new key as optional and composes nothing the old API lacks (the entries appear only when the API composes
`chat.direct`). An OLD web refuses the NEW API's optional keys, because its strict parsers (the member social read,
the story, comment and community riders, the report list) reject a key they do not know. So the web goes before the
API. The API and the worker go together because the push hint schema is strict: an API that enqueues `titleText` for a
worker that does not yet have the widening of plan 04 fails the job.

### What each window does

- **Window 1: the API before the migrations (held out, as for every phase).** The new code reads the pair columns and
  calls the new functions; a project the migrations have not reached is held out `updating` by the schema gate instead
  of letting a member meet the error. What keeps working: nothing of the new surface, and the previous behavior of every
  other module. Do not release the API before the migrations reach every project.
- **Window 2: the web ahead of the API, inside one sitting.** No screen reaches a missing route, because
  `chat.direct` is composed by the API: until the new API answers, the new entries do not appear. What keeps working:
  every screen the previous web had.
- **Window 3: the API ahead of the worker (the strict push schema).** The API enqueues a push hint with `titleText`;
  a worker without the widening rejects it and the job fails (retries, then ends failed). What keeps working: every
  send and every read; only the push of a direct message is lost until the worker catches up. Deploy the two together.
- **Window 4: an OLD web against the NEW API (never).** Its strict parsers refuse the optional keys of the member
  social read, the story, comment and community riders and the report list. This is why the web goes first.
- **Window 5: the report subject CHECK widening live before the API can write a new subject.** The migration order
  guarantees it: item 9 is applied to every project before any API revision that can write `story`, `story_comment`,
  `community` or `direct_message`. What keeps working: the two subjects that existed.
- **Window 6: the follow-notice and report-notice kinds written before the web renders them.** The bell shows the
  generic row until the web ships. What keeps working: the bell, its badge and the push.
- **Window 7: a follow undone before the worker runs.** The follow bell row is still created once for the pair; it is
  never retracted by design (A-UI-16).
- **Two runs of `db:migrate-all` must never overlap.** The fan-out runs the projects one at a time, each file in its
  own transaction.

### Per-tenant effect

- **With `social` off nothing changes for conversations or follows.** No Conversas, no `Enviar mensagem`, no block
  clearing follows.
- **The first-day effect for EVERY tenant (D-616, intentional, not gated by `social`).** The report and block slice's
  entries appear in the browser (the menus and sheets to report content), and the settings show the new
  `Membros bloqueados` and `Denúncias` rows. A tenant that did not use the Phase 13 slice sees them on the day of the
  release.
- **With `social` and `chat` on:** a member's bubble opens Conversas; the profile and the `/membros` row offer
  `Enviar mensagem`; a block clears the two follows; a voice message works in a direct chat through the 12.5 machinery.
  A push per conversation needs the `notifications` module.
- **Staff never get `Bloquear {name}` (A-11-ROLE)**; they can report. A message report keeps only the message: the
  administrator reads no chat row, and hears a reported recording only through its report.
- **The `Nova denúncia` bell row and push** go to the live holders of `moderation.manage`, never naming the subject.

### Rollback limit

- **Migrations are never rolled back** (forward-only; there is no down migration, and D-730 is one-way once applied to
  a tenant database). Roll forward with a fix.
- **Rolling the WEB back to the previous revision after a report of a new subject or a direct conversation exists**
  makes the screens that read them fail on that web's strict parsers (the report list refuses a subject it does not
  know) until it is rolled forward. Roll the web forward, not back.
- **Rolling the API back below this phase while the worker stays** is safe for sends; rolling the worker back below
  plan 04 while the API stays makes every direct push fail (window 3). Move them together.
- **The new API against an old schema is held out `updating`.** Do not release the API before the migrations reach
  every project.

### After the migration: read-only checks (every project)

```sql
-- E. The pair columns and the unique index exist. Expected: 2, 1.
select (select count(*) from information_schema.columns
         where table_schema = 'public' and table_name = 'chat_conversations'
           and column_name in ('direct_low_user_id', 'direct_high_user_id')) as pair_columns,
       (select count(*) from pg_indexes where indexname = 'chat_conversations_direct_pair_uq') as pair_index;
-- F. The subject CHECK is wider and the voice CHECKs exist. Expected: t, 2.
select (select pg_get_constraintdef(oid) ilike '%direct_message%' from pg_constraint
         where conname = 'content_reports_subject_type_chk') as wider_check,
       (select count(*) from pg_constraint
         where conname in ('content_reports_voice_pair_chk', 'content_reports_voice_subject_chk')) as voice_checks;
-- G. The functions exist with the right grants. Read the grants against the migration text; the notice definer is
--    executable by the system user only and the open function by authenticated.
select p.proname,
       has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
       has_function_privilege('anon', p.oid, 'execute') as anon,
       has_function_privilege('service_role', p.oid, 'execute') as service_role
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'app'
   and p.proname in ('direct_conversation_open', 'direct_message_notice', 'members_blocked_between',
                     'direct_pair_readable', 'social_pair_open', 'pair_open_in', 'chat_conversation_is_support')
 order by p.proname;
-- H. The follow policy and the participants policy were replaced. Expected: two rows.
select policyname from pg_policies
 where (tablename = 'social_follows' and policyname = 'social_follows_insert_member')
    or (tablename = 'chat_participants' and policyname = 'chat_participants_select');
-- I. No direct conversation breaks the pair rule (a validated CHECK, so 0 is the only answer). Expected: 0.
select count(*) from public.chat_conversations
 where kind = 'direct' and (direct_low_user_id is null or direct_high_user_id is null);
```

### Smoke checks (on the homolog host once it serves this release)

In the app, on a homolog tenant with `social`, `chat` and `notifications` on, two member accounts, one administrator
and one support account, on a phone and on a desktop browser (the first real-device walks are ledger rows):

- As member A, open a member's profile and tap `Enviar mensagem`; send a text and then a voice message. Member B sees
  the badge on the bubble (`99+` past a hundred), the row in Conversas, and gets one push titled with A's name.
- As B, block A from a message menu: the block clears the two follows, A's composer closes with the neutral strip on
  the next read, and unblocking reopens it.
- Report a post, a comment, a story, a story comment, a community and a direct message as a member: the
  administrator's `Denúncias` queue shows the six subjects, the reported voice message plays only through its report,
  and the `Nova denúncia` bell row appears (and the push on a phone).
- A staff account sees `Denunciar` but never `Bloquear {name}`.

### Manual proofs (hosted)

See the ledger named at the top. A row becomes `passed` only with the evidence you paste and your own date.

## Phase 11.1 release (buyer permissions per product)

**Every step below is run by the developer, by hand, in this order.** No plan has run any of them: nothing of
Phase 11.1 has been pushed, deployed or applied to a hosted project, and no agent touches homolog or production. No
command here prints a secret. Phase 11.1 ships ON TOP of the Phase 11 release (direct messages, block effects and
reports) and of every release above it. It is **expand-only**: nine migrations that only add columns, replace
functions and replace or add row policies (see the grep below), and every new key the API answers is optional and
is emitted only at a non-default value. The proofs only the owner can run (the administrator's product form and the
open switch on a real phone at 320 and 390 px, a buyer's post and a story saved into an open highlight on the
tenant's own domain, a refund through the real gateway while a buyer's screen is open, the VoiceOver and TalkBack
walks, the held-out visual rows, the two Playwright runs, the sketch 026 approval kind and the defaults, every hosted
release step and the first-day checks, and the full `pnpm verify`) are in the ledger
`.planning/phases/11.1-permissoes-do-comprador-por-produto-numa-comunidade/11.1-MANUAL-PROOFS.md`; it ships with every
row `pending`, and a row becomes `passed` only with the evidence you paste and your own date.

**No tenant sees any change on the day of the release.** Every existing link between a product and a community
carries the defaults (like, comment and share on; post and story off), no highlight is open to buyers, and a control
changes for a buyer only after an administrator edits a product's ticks with the new web. A tenant with no products,
links or highlights sees no change and its read-only checks print zero rows.

### What ships

- **Nine migrations, applied in timestamp order** (the order `ls supabase/migrations | grep buyer_permissions`
  prints, all after `20261119195211_report_voice_gate.sql`). All nine are expand-only: this phase has no allowed
  destructive statement (see the grep below). Each applies on an EMPTY tenant project and on an existing one. The
  five new columns are added with a constant default, so a table of any size is not rewritten.
  1. `20261125010854_buyer_permissions_columns.sql` (generated): `store_product_communities.can_like`, `can_comment`,
     `can_share` (default true) and `can_post`, `can_story` (default false), all `NOT NULL`, and
     `story_highlights.open_to_buyers` (default false, `NOT NULL`). Every existing row takes the defaults, so nothing
     changes for anyone until an administrator edits a product.
  2. `20261125010900_buyer_permissions_functions.sql` (hand-written): `app.community_buyer_scope()` (the one SQL
     definition of what a member may do in each organization community, the union of the five flags over the
     member's ACTIVE entitlements), `app.community_action_allowed(uuid, text)` REPLACED (it was the constant-false
     stub of Phase 10, same signature) and `app.community_action_denied_ids(text)` (the lane form the like and comment
     gates read). Security definers with an empty `search_path`; execute revoked from PUBLIC and granted to
     `authenticated` only.
  3. `20261125010937_buyer_permissions_post_gate.sql` (generated): `feed_posts_social_insert_gate` gains its fourth
     clause with its own terms (the `social` module on, an active, not-deleted organization community of the tenant,
     and `app.community_action_allowed(community_id, 'post')`).
  4. `20261125115007_buyer_permissions_like_gate.sql` (generated): `feed_likes_community_gate` also refuses a like on a
     post or a comment of a community whose `like` is denied.
  5. `20261125115137_buyer_permissions_comment_gate.sql` (generated): a NEW restrictive insert policy
     `feed_comments_community_insert_gate` refuses a comment in a community whose `comment` is denied.
  6. `20261125115311_buyer_permissions_sample.sql` (hand-written): `app.feed_sample_post_ids()` REPLACED so the free
     sample of a locked community shows only a post visible to the whole tenant (a buyer's post is never the sample,
     D-893).
  7. `20261125122923_buyer_permissions_item_insert_gate.sql` (generated): `story_highlight_items_member_insert_gate`
     lets a buyer who holds `story` add one of their OWN stories to a highlight that is open to buyers.
  8. `20261125123057_buyer_permissions_item_delete_gate.sql` (generated): `story_highlight_items_member_delete_gate`
     lets that buyer take their own item out of an open highlight, only while holding `story` (D-895).
  9. `20261125123221_buyer_permissions_audience_gate.sql` (generated): `stories_audience_gate` gains the
     locked-community term, so a member locked out of a community cannot read a story a buyer saved in one of its
     highlights (D-894).
- **The API and the worker (one image, deployed together).** The per-link flags in the product body (`communityIds`
  stays as it is; `communityLinks` carries the five booleans of every link and is sent only for a non-default save),
  `communityPermissions` on the administrator's product read (non-default links only), the buyer's share of
  `viewer.actions` on the community read, `community.actions` on a post of an organization community (only when a
  flag is false), the bare 403 refusal of a like, a comment, a post or a story save the buyer does not hold, the
  30-per-hour limiter on a buyer's post attempts (planner assumption A-11.1-LIM, a ledger row), the open switch on a
  highlight (`openToBuyers`, emitted only as `true`, only to staff) and the staff-only `GET /v1/stories/highlights/open-counts`.
  No new queue, job name, push hint or Realtime topic. The worker has no source change of its own in this phase; it is
  rebuilt from the same image build so the two never differ.
- **The web.** The permission group (five checkboxes) under each chosen community in the product form, the
  "Aberto a compradores" switch in the highlight edit sheet and its pill on the manage list, the post card row that
  closes up when a control is not offered, the comment composer, the Reels rail, the buyer's post flow from the
  community page (the pinned composer and the neutral refusal sentence), and the buyer's story flow into open
  highlights only.
- **Facts the notes below rely on.** The permission is read from ACTIVE entitlements at statement time: a refund,
  chargeback, revoke or cancel ends it at once, and what the buyer already published stays where it is (D-887). A
  buyer can post only with the `social` module on and only in an organization community whose product ticks `post`.
  A buyer's post is stamped `visibility = 'community'`, appears only on the community's page and notifies nobody.
  Share is only a hidden control (D-889): nothing server-side gates it.
- **The expand-only grep prints NOTHING** (this phase has no allowed destructive statement):
  `grep -inE 'drop (table|column)|rename|set not null|alter column .* type' supabase/migrations/*buyer_permissions_*.sql`.
  The `NOT NULL` of the new columns is declared with a constant default in the `ADD COLUMN`, which the pattern does not
  match.

### Read-only check on EVERY hosted project (run before anything else)

Run these on each hosted tenant project, **including the one that holds several tenants (project 0)**, in the
Supabase SQL editor or with `psql` and a read-only role. They only read. Paste the shapes and counts in the ledger;
never a project reference, a tenant name or a member's e-mail. The central project holds no table of this phase
(`pnpm db:generate:central` prints `No schema changes`): it needs no check.

```sql
-- A. Is any of this release already on the project? (expected before the release: no row)
select table_name, column_name from information_schema.columns
 where table_schema = 'public'
   and ((table_name = 'store_product_communities'
         and column_name in ('can_like', 'can_comment', 'can_share', 'can_post', 'can_story'))
     or (table_name = 'story_highlights' and column_name = 'open_to_buyers'));
-- B. Which of this release's versions are already recorded? (expected before the release: no row)
select version from supabase_migrations.schema_migrations
 where version in ('20261125010854', '20261125010900', '20261125010937', '20261125115007', '20261125115137',
                   '20261125115311', '20261125122923', '20261125123057', '20261125123221')
 order by version;
-- C. Which of the three functions exist? (expected before the release: one row, community_action_allowed, the stub)
select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'app'
   and p.proname in ('community_buyer_scope', 'community_action_allowed', 'community_action_denied_ids')
 order by p.proname;
-- D. How big are the tables the release touches?
select (select count(*) from public.store_product_communities) as links,
       (select count(*) from public.story_highlights) as highlights;
```

If query A returns rows (a project that already took the migrations), run queries F, G and H of "After the migration"
below first: F and G must print 0 before the release goes on.

Then, from the repository, the local checks that need no project:

- `pnpm db:migrate-all -- --dry-run` lists the pending versions per project and writes nothing; on a project that has
  the Phase 11 release the nine files above are the pending ones.
- The expand-only grep above prints NOTHING.
- The replaced `app.feed_sample_post_ids` and `app.community_action_allowed` bodies differ from their previous newest
  version only as the file headers say; read both by hand before you apply them to a hosted project (the previous
  bodies are the newest earlier files that define them: `grep -l 'function app.feed_sample_post_ids'
  supabase/migrations/*.sql`).

### Order

1. **Migrations** on every tenant database first (project 0 included), through the ledgered fan-out (the Phase 09.2
   Cloud Run Job `migrateAll`, databases before the services); the nine files apply in the order of their names, the
   runner is serialised per database and idempotent, so a re-run is safe and reports nothing pending. **The whole set
   runs in one sitting through `pnpm db:migrate-all`, one project at a time, and never two runs at once.**
2. **API and worker** second, together, from the same image build, once every project is current.
3. **Web** last, once the new API answers.

**Why this order inverts Phase 11 (API and worker before the web).** Every new key the API answers is `.optional()`
and is emitted only at a non-default value (`communityPermissions`, `community.actions`, `openToBuyers`, the buyer's
extra `viewer.actions` facts), so the PREVIOUS web never meets a new key while every link holds the defaults, and the
new API is safe against the previous web. The NEW web against an OLD API sends `communityIds` exactly as before
unless an administrator chose a non-default tick, so it also works at defaults. Putting the API first means the
database gates, the refusals and the facts exist before any screen can ask for them.

### What each window does

| Window | What happens | Failing part |
|--------|--------------|--------------|
| Window 1: migrations applied, old API and old web | Defaults reproduce today. The like and comment gates deny only a community whose like or comment flag is false and no link carries one; post and story default to false, which is what the Phase 10 stub (constant false) already answered. The previous API inserts links without the flags and the defaults apply. | None. |
| Window 2: new API, old web | Every response is identical to the previous one until a flag is non-default. A non-default link is created only by an administrator using the new web, so the previous web never meets a new key. | A stale PWA bundle could meet `community.actions` on a post (a strict parse) after an administrator edits a product, until it reloads; mitigated by the service worker's `updateViaCache: 'none'`. |
| Window 3: new web, old API | The product form works at the defaults and sends `communityIds` as before; a post card or a story entry reads an absent fact as "everything offered". | A non-default save: the old API refuses the unknown `communityLinks` key with a 400. Nothing is written. |
| Window 4: new API against an UNMIGRATED database | The new code reads the flag columns and calls the new functions; the schema gate holds that project out `updating` instead of letting a member meet the error. | Everything of that tenant. **Never release the API before the migrations reach every project.** |
| Window 5: rollback | Migrations are forward-only. Rolling the API back leaves the flag columns unread by the previous API, while the new database gates keep enforcing every non-default flag. | Roll forward, never back (see "Rollback limit"). |

- **Two runs of `db:migrate-all` must never overlap.** An API instance restarting while migrations apply, or two
  operators applying at once, is serialised by the ledgered `migrateAll` and the schema gate; that is proved on a
  hosted project by you (a ledger row), not by the local suites.

### Per-tenant effect

- **On the day of the release no tenant sees a change.** Every link carries the defaults and no highlight is open.
- **A buyer's controls change only after an administrator edits a product's ticks with the new web.** A control the
  product does not allow disappears (no gray state, no notice) and the server refuses the same action with a bare 403
  whatever the screen shows.
- **A buyer can post only with the `social` module on and only in an organization community whose product ticks
  "Postar na comunidade".** The post is the same post a member publishes, stamped for the community's page, and it
  notifies nobody (assumption BPERM-23 `unclassified`: a ledger row asks you to confirm that product call).
- **A buyer saves a story only into a highlight the administrator opened** with the new switch; a buyer never creates,
  edits or reorders a highlight.
- **Permissions add up** across two products that unlock the same community, and they end with the entitlement
  (refund, chargeback, revoke, cancel) at the next statement; what the buyer published stays where it is.
- **Staff keep every action**, a community with no linked product stays open as today, and a locked community keeps
  its read-only sample (now organization posts only).

### Rollback limit

- **Migrations are never rolled back** (forward-only; there is no down migration). Roll forward with a fix.
- **Rolling the API back below this phase** after an administrator edited a product's ticks leaves the flag columns
  unread by the previous API while the new database gates keep enforcing every non-default flag: a buyer who lost
  `like` or `comment` stays refused, and a buyer who holds `post` or `story` simply meets the previous API's refusal.
  Roll the API forward, not back.
- **Rolling the WEB back** is safe only while every link still holds the defaults (queries F and G print 0): the
  previous web reads no new key and sends `communityIds` as before. Once an administrator has made a link non-default,
  the previous web's strict parsers can refuse `communityPermissions` on the product read and `community.actions` on a
  post (window 2), so roll the web forward, not back.
- **The new API against an old schema is held out `updating`.** Do not release the API before the migrations reach
  every project.

### After the migration: read-only checks (every project)

```sql
-- E. The six columns exist with the right defaults. Expected: six rows; the five link columns read
--    true, true, true, false, false (can_like, can_comment, can_share, can_post, can_story) and the highlight one false.
select table_name, column_name, column_default, is_nullable from information_schema.columns
 where table_schema = 'public'
   and ((table_name = 'store_product_communities'
         and column_name in ('can_like', 'can_comment', 'can_share', 'can_post', 'can_story'))
     or (table_name = 'story_highlights' and column_name = 'open_to_buyers'))
 order by table_name, column_name;
-- F. Links whose five flags differ from the defaults. Expected at release: 0.
select count(*) as links_off_defaults from public.store_product_communities
 where not (can_like and can_comment and can_share and not can_post and not can_story);
-- G. Highlights already open to buyers. Expected at release: 0.
select count(*) as open_highlights from public.story_highlights where open_to_buyers;
-- H. The three functions: present, definers, empty search_path, executable by authenticated only.
--    Expected: three rows; definer t; config {search_path=""}; authenticated t; anon f. Read service_role
--    against the migration text (the file grants authenticated only).
select p.proname, p.prosecdef as definer, p.proconfig as config,
       has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
       has_function_privilege('anon', p.oid, 'execute') as anon,
       has_function_privilege('service_role', p.oid, 'execute') as service_role
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'app'
   and p.proname in ('community_buyer_scope', 'community_action_allowed', 'community_action_denied_ids')
 order by p.proname;
-- I. The six policies exist. Expected: six rows.
select tablename, policyname from pg_policies
 where policyname in ('feed_posts_social_insert_gate', 'feed_likes_community_gate',
                      'feed_comments_community_insert_gate', 'story_highlight_items_member_insert_gate',
                      'story_highlight_items_member_delete_gate', 'stories_audience_gate')
 order by policyname;
-- J. The sample function reads tenant-visible posts only. Expected: t.
select pg_get_functiondef('app.feed_sample_post_ids'::regproc) ilike '%visibility = ''tenant''%' as sample_tenant_only;
```

None of these prints a secret, a member's e-mail or a project reference. Paste the shapes and counts in the ledger.

### Smoke checks (on the homolog host once it serves this release)

In the app, on a homolog tenant with `store`, `social` and `feed` on, one product linked to one organization community,
one administrator and two member accounts (one buyer of the product, one member without it), on a phone and on a
desktop browser (the first real-device walks are ledger rows):

- As the administrator, edit the product, tick "Postar na comunidade" and "Postar story" under the community and save;
  open a highlight of that community to buyers with the "Aberto a compradores" switch. Reopen the product: the ticks
  are as saved.
- As the buyer, reload the community page: the post entry and the story entry appear; untick "Curtir" as the
  administrator, reload as the buyer: the heart is gone on the community's posts and on the same posts in Início.
- As the buyer, publish a post from the community page: it appears on the community's page only, and nobody is
  notified. Save one of your own stories into the open highlight: members who can see the community read it.
- As the member without the product: the community stays locked with its sample, and a buyer's post is never the sample.
- Refund the purchase (the gateway sandbox on homolog): on the buyer's next refresh the controls are gone and the
  locked page returns when no other product remains; what the buyer published stays where it is.

### Manual proofs (hosted)

See the ledger named at the top. A row becomes `passed` only with the evidence you paste and your own date.

## Phase 12.6 release (profile post grid)

**Every step below is run by the developer, by hand, in this order.** No plan has run any of them: nothing of
Phase 12.6 has been pushed, deployed or applied to a hosted project, and no agent touches homolog or production. No
command here prints a secret. Phase 12.6 ships ON TOP of the Phase 11.1 release (buyer permissions per product) and of
every release above it. It is **expand-only**: one migration that only adds an index, an author filter and a count
route that are new surfaces only the new web calls, and one image route; no existing response gains a required key
(see the grep below). The proofs only the owner can run (the grid on a real phone in the installed app, a real ready
video's poster in production, Mux's image billing, the sketch 027 approval record and its defaults, the VoiceOver and
TalkBack phrasing of three tile kinds, the held-out visual rows, the known scroll gap, the single-spec Playwright run,
every hosted release step and the first-day checks, and the full `pnpm verify`) are in the ledger
`.planning/phases/12.6-grade-de-publicacoes-no-perfil/12.6-MANUAL-PROOFS.md`; it ships with every row `pending`, and a
row becomes `passed` only with the evidence you paste and your own date.

**Nothing changes on screen until the web step.** The migration alone adds an index nobody reads, and the API alone
adds routes nobody calls. From the web step on, a tenant with `social` off shows members exactly today's profile (no
grid, no cell, no request), and a tenant with `social` on shows the grid and a first "Publicações" cell on the
member's own `/perfil` and on another member's `/membros/[id]` (see "Per-tenant effect").

### What ships

- **One migration, expand-only: `20261127163233_feed_author_grid_index.sql`** (generated by `pnpm db:generate`, plus a
  hand-written header). It is one `CREATE INDEX "feed_posts_tenant_author_created_idx" ON "feed_posts" ("tenant_id",
  "author_user_id", "created_at" DESC NULLS FIRST, "id" DESC NULLS FIRST) WHERE deleted_at is null`, the index that
  serves the author-filtered read of the feed in the feed's own `(created_at, id)` order without a sort. The old
  `feed_posts_tenant_author_idx` stays. The central project holds no table of this phase (`pnpm db:generate:central`
  prints `No schema changes`): it needs no migration. The file runs through the ledgered fan-out
  `pnpm db:migrate-all` (the Phase 09.2 Cloud Run Job `migrateAll`), **one project at a time, and never two runs at
  once.** The API image bakes the migration manifest (`scripts/build-migrations-manifest.mjs`), so the API step is a
  REBUILD, not a re-run of the previous image.
- **The API and the worker (one image, deployed together).** Three published surfaces, all new, all on the project's own
  API with no new third-party service, package, credential or environment variable:
  - `GET /v1/feed?authorId=<membershipId>`: one optional query key on the existing feed read (strict: an API that does
    not know the key answers 400). A page holds at most 24 posts in the feed's own order and answers the lock (403
    `FORBIDDEN`, `details = { access: 'follow_required' }`) to a viewer who may not open the author's posts.
  - `GET /v1/feed/authors/{membershipId}/count`: a live `{ count }` over the same predicate as the list. This is a
    published contract, reversibility `costly`: an API older than the web answers 404, and the web reads that as "no
    cell", never an error.
  - `GET /v1/media/{assetId}/poster`: a token-only 302 to a Mux thumbnail (width 640) for a ready video the caller may
    read, signed for one hour with the signing key the playback route already holds, `Cache-Control: private,
    max-age=1500`, and the same bare 404 as playback for every other asset. It reaches the browser through the web's own
    route handler `apps/web/app/v1/media/[assetId]/poster/route.ts`.
  The worker has no source change of its own in this phase; it is rebuilt from the same image build so the two never
  differ.
- **The web.** The grid (`ProfilePostGrid` in the feed module, props-only), the lock block with the Seguir control, the
  "Publicações" cell (the first of three in the counts row, the lone cell on the administrator's profile), the grid's
  own Suspense, its infinite scroll, its empty and error states, and the poster proxy route handler.
- **The expand-only grep prints NOTHING** (this phase has no allowed destructive statement):
  `grep -inE 'drop (table|column)|rename|set not null|alter column .* type' supabase/migrations/*_feed_author_grid_index.sql`.

### Read-only check on EVERY hosted project (run before anything else)

Run these on each hosted tenant project, **including the one that holds several tenants (project 0)**, in the Supabase
SQL editor or with `psql` and a read-only role. They only read. Paste the shapes and counts in the ledger; never a
project reference, a tenant name, a member's e-mail or an author's id.

```sql
-- A. Is the index already there? (expected before the release: no row)
select indexname from pg_indexes
 where schemaname = 'public' and indexname = 'feed_posts_tenant_author_created_idx';
-- B. Is the version already recorded? (expected before the release: no row)
select version from supabase_migrations.schema_migrations where version = '20261127163233';
-- C. How big is the table the index is built on, and how prolific is the busiest author?
select (select count(*) from public.feed_posts) as feed_posts_rows,
       (select max(n) from (select count(*) as n from public.feed_posts
                             where deleted_at is null group by tenant_id, author_user_id) t) as largest_author_posts;
-- D. Are the statistics the planner will use fresh? (a null or old date is what to look at)
select relname, last_analyze, last_autoanalyze from pg_stat_user_tables
 where schemaname = 'public' and relname in ('feed_posts', 'memberships', 'member_profiles') order by relname;
```

Then, from the repository, the local checks that need no project:

- `pnpm db:migrate-all -- --dry-run` lists the pending versions per project and writes nothing; on a project that has
  the Phase 11.1 release the one file above is the pending one.
- The expand-only grep above prints NOTHING.

### Order

1. **Migrations** on every tenant database first (project 0 included), through the ledgered fan-out (the Phase 09.2
   Cloud Run Job `migrateAll`, databases before the services). The one file applies on an empty project and on an
   existing one; the runner is serialised per database and idempotent, so a re-run is safe and reports nothing
   pending. **It runs through `pnpm db:migrate-all`, one project at a time, and never two runs at once.**
2. **API and worker** second, together, from the same REBUILT image build, once every project is current.
3. **Web** last, once the new API answers.

**Why this order.** The migration goes first for two reasons: the image the API step deploys carries the new version in
its manifest, and the schema gate holds a project whose applied schema is below the image's out `updating` (every
screen of that project's tenants), so the API must never reach a project the migration has not; and even where the
gate is off (local, CI), the author read and the count are slower without the index but never wrong. The API goes
before the web so the author read, the count and the poster exist before any client asks for them. The web is last
because an API older than the web answers 400 on the author key and 404 on the count and on the poster, and the web
renders that as no grid and no cell, never as an error.

### What each window does

| Window | What happens | Failing part |
|--------|--------------|--------------|
| Window 1: web ahead of the API (new web, old API) | The web asks `GET /v1/feed?authorId=` and the old strict schema answers 400, which the web reads as a hidden grid; the count answers 404 (or 400), which it reads as an absent cell. No grid and no posts cell appear, the profile is today's, and no error screen shows. A video poster is asked only from a grid tile, so none is asked; one that were asked would 404 into the tile's ground square. | None visible. The grid and the cell are simply not there until the API step is done. |
| Window 2: API ahead of the migration on a project | With the production image (the manifest is baked in) the schema gate holds that project out `updating`, so none of its tenants is served until its migration is applied and the schema probe reads it. With the gate off (local, CI) the author read works but plans through the old author index and sorts the author's history: slower for a prolific author, never wrong. | Everything of that project's tenants in production. **Never release the API before the migration reaches every project.** |
| Window 3: the migration alone, on a project (old API, old web, or the new ones) | The index is built and nothing a member can see changes: no query of the previous API names it, and the new API's author read merely uses it. During the build a plain `CREATE INDEX` holds a lock that blocks writes to `feed_posts` (new posts, edits, deletes of posts) for the duration, a few seconds at pilot size; reads continue and the older API and web keep working. | New posts and post edits on that project wait for the build, then proceed. Size it with query C. |
| Window 4: the previous web against the new API | Every new key is optional, the author filter and the count are new surfaces only the new web calls, and the poster route is a new path only the new web builds. The previous web reads and renders exactly what it read before. | None. |
| Window 5: rollback | See "Rollback limit". | Roll forward, never back. |

- **Two runs of `db:migrate-all` must never overlap.** Two operators applying at once, or an API instance restarting
  while the migration applies, is serialised by the ledgered `migrateAll` and the schema gate; that is proved on a
  hosted project by you (a ledger row), not by the local suites.

### Per-tenant effect

- **From the web step, an administrator's own `/perfil` shows the lone "Publicações" cell and the grid of the
  organization's posts.** This holds with `social` off too (D-900). A support user's own empty grid draws nothing.
- **A member's own `/perfil` and another member's `/membros/[id]` show the grid and a first "Publicações" cell only in
  tenants where `social` is on.** A stranger (not the author, not a follower, not a moderator) sees a lock block "Siga
  para ver as publicações" with the Seguir control and a lock glyph in the cell, never a number. A follower, the author
  and a holder of `moderation.manage` see the grid. A tenant with `social` off shows members exactly today's profile.
- **What the grid lists is what the post page would serve to that viewer** (D-901): a locked community's posts (the free
  sample included) and, with `communities` off, community posts are absent; a video that is not ready is listed for its
  author only, as a dark "Processando" or failed tile; a blocked pair sees nothing of each other.
- **Nothing changes** in how posts are published, in Início, Explorar or Reels. D-471's "no profile feed" is reversed
  for the profile screens only, and Phase 9's roadmap criterion 3 ("no personal/profile feed") is superseded for them.
- **The first day** a profile with a ready video is opened, each video tile asks one poster 302 (cached private for
  1500 seconds), so the first opening of a profile of a prolific video author makes up to 24 such requests. The poster
  is a Mux image delivery: Mux's image billing (research assumption A3) and one real ready video's poster in production
  are your proofs (ledger rows). If Mux refuses the sized thumbnail token, the fallback is the default-size frame; that
  is a recorded change, not a silent one.

### Rollback limit

- **The migration is not rolled back** (forward-only; there is no down migration). An unused index is harmless, and a
  later contract migration may drop it. Roll forward with a fix.
- **Rolling the WEB back** hides the grid and the cell and nothing else.
- **Rolling the API back** makes the new web render no grid and no cell (the older-API degradation of window 1) and the
  poster route disappear into each tile's ground square. Nothing is lost: the phase stores no data beyond one index.
- **The rule is to roll forward, never back.** A fix goes out as a new web or API revision in the same order (migration, API and worker, web).

### After the migration: read-only checks (every project)

```sql
-- E. The index exists with the partial predicate. Expected: one row; indexdef reads
--    (tenant_id, author_user_id, created_at DESC, id DESC) WHERE (deleted_at IS NULL).
select indexdef from pg_indexes
 where schemaname = 'public' and indexname = 'feed_posts_tenant_author_created_idx';
-- F. It is valid and both order columns are DESC NULLS FIRST (Postgres prints plain DESC for that default, so read
--    the options). Expected: indisvalid t, indisready t, indoption '0 0 3 3'.
select i.indisvalid, i.indisready, i.indoption::text as indoption
  from pg_index i join pg_class c on c.oid = i.indexrelid
 where c.relname = 'feed_posts_tenant_author_created_idx';
-- G. The old index is still there. Expected: two rows.
select indexname from pg_indexes
 where schemaname = 'public'
   and indexname in ('feed_posts_tenant_author_idx', 'feed_posts_tenant_author_created_idx') order by indexname;
-- H. The shape of the author read on the busiest author (use query C to find the tenant and the author; paste only
--    the plan lines). Expected: an Index Scan using feed_posts_tenant_author_created_idx, no Sort, no Seq Scan.
explain (costs off)
select id from public.feed_posts
 where tenant_id = '<tenant uuid>' and author_user_id = '<busiest author uuid>' and deleted_at is null
 order by created_at desc, id desc limit 25;
```

If query D shows no analyze since the build, `analyze public.feed_posts;` takes no lock that blocks reads or writes
and refreshes what the planner reads (autovacuum does it on its own on a project that has it on). Query H is the SHAPE
of the author read; the real statement also joins the author's membership and profile, and its plan on production
volume (the join estimate is the known soft spot) is a ledger row of yours, not a local proof.

None of these prints a secret, a member's e-mail or a project reference. Paste the shapes and counts in the ledger.

### Smoke checks (on the homolog host once it serves this release)

In the app, on a homolog tenant with `feed`, `social` and `communities` on, one member with a text post, a photo post,
a carousel post and a ready video post, a second member who follows them, a third who does not, and the administrator,
on a phone and on a desktop browser (the first real-device walks are ledger rows):

- As the member who follows the author, open the author's profile: the "Publicações" cell is first of three with the
  real count, and the grid shows the four posts newest first; open one tile: the post page opens, and the back
  control returns to the profile.
- As a stranger, open the same profile: a lock block "Siga para ver as publicações" and a lock glyph in the cell, no
  number and no tile; follow: the page refreshes into the grid and focus lands on the section heading.
- As the administrator, open the own profile: the lone "Publicações" cell and the grid of organization posts.
- As a member of a tenant with `social` off: the profile is today's, with no grid and no cell.
- Open one real ready video's tile and see its poster; delete a post on its page and go back: it is gone from the grid
  and from the count.

### Manual proofs (hosted)

See the ledger named at the top. A row becomes `passed` only with the evidence you paste and your own date.

## Phase 12.7 release (pinned profile posts)

**Every step below is run by the developer, by hand, in this order.** No plan has run any of them: nothing of
Phase 12.7 has been pushed, deployed or applied to a hosted project, and no agent touches homolog or production. No
command here prints a secret. Phase 12.7 ships ON TOP of the Phase 12.6 release (profile post grid) and of every
release above it. It is **expand-only**: one nullable column and one new partial index, the member update guard
re-created with exactly one more allow-list entry, two new write routes and two new optional payload keys that only the
new web reads; no existing response gains a required key and nothing is dropped, renamed or tightened (see the grep
below). **The order of this release is not the order of Phase 12.6**: the web goes BEFORE the API and worker (decision
D-925, which supersedes the last sentence of D-923 and the Phase 12.6 order for this phase only; see "Order"). The proofs
only the owner can run (the pin row, the chip and the notices on a real iPhone and Android in the installed app, the
chip over real photographs and under every brand preset, the screen-reader names, the exit frames of the sheet, the
text tile line breaks in the real font, the scroll on a tall grid, the single-spec Playwright run, every hosted release
step and the first-day checks, and the full `pnpm verify`) are in the ledger
`.planning/phases/12.7-fixar-publicacoes-no-proprio-perfil/12.7-MANUAL-PROOFS.md`; it ships with every row `pending`,
and a row becomes `passed` only with the evidence you paste and your own date.

**Nothing changes on screen until the web step, and the web step alone changes nothing an author can see.** The
migrations alone add a column and an index nobody reads yet. The new web against the still-old API draws no pin row, no
chip and no new order (the API has not said anything to draw). Once the API and the worker are live too, an author sees
the pin row on their own post pages wherever their grid exists, and nobody has a pinned post yet (see "Per-tenant
effect").

### What ships

- **Two migrations, both expand-only, applied in this order on every project:**
  - **`20261130192548_feed_post_pinned.sql`** (generated by `pnpm db:generate`, plus a hand-written header). One
    `ALTER TABLE "feed_posts" ADD COLUMN "pinned_at" timestamp with time zone` (nullable, no default, no constraint, so
    no row is rewritten) and one `CREATE INDEX "feed_posts_tenant_author_pinned_idx" ON "feed_posts" ("tenant_id",
    "author_user_id", "pinned_at" DESC NULLS FIRST, "id" DESC NULLS FIRST) WHERE pinned_at is not null and
    deleted_at is null`, the partial index the pinned branch of the author's grid reads in the pin order without a
    sort. The two older author indexes stay.
  - **`20261130192612_feed_member_update_allowlist_pinned.sql`** (hand-written, `--custom`). It re-creates
    `app.feed_posts_member_update_guard()` with `create or replace` (same signature and attributes, so the trigger and
    its grants are untouched); the allow-list of the columns a `member` author may update gains exactly ONE entry,
    `pinned_at`. Without it a member's own pin is refused by the database with 42501, while an administrator's works,
    which is the failure nobody sees in a test run as an administrator.
  The central project holds no `feed_posts` table (`pnpm db:generate:central` prints `No schema changes`): it needs no
  migration. The two files run through the ledgered fan-out `pnpm db:migrate-all` (the Phase 09.2 Cloud Run Job
  `migrateAll`), **one project at a time, and never two runs at once.** The API image bakes the migration manifest
  (`scripts/build-migrations-manifest.mjs`), so the API step is a REBUILD, not a re-run of the previous image.
- **The web.** On the post page `/post/[postId]` only, the "..." menu gains one row, "Fixar no perfil" or "Desafixar do
  perfil" (between "Editar publicação" and "Copiar link"), drawn only from the API's own `canPin` answer, with its
  writing state, one notice per outcome (pinned, unpinned, the limit with the server's number, one failure sentence per
  direction); a pinned tile of the grid draws a pin chip in its top-left corner and its accessible name says "fixada";
  returning to the profile after a write scrolls the grid section's top into view once. The feed's menu and the profile
  tile get no pin control. The web tolerates absent keys, never calls a pin route without `canPin`, and shows the
  failure notice on a bare 404 from an API that has no pin route yet.
- **The API and the worker (one image, deployed together).** All of it on the project's own API with no new third-party
  service, package, credential or environment variable:
  - `PUT` and `DELETE /v1/feed/posts/{postId}/pin`: author-only in the statement, idempotent, at most 3 pinned posts
    per author under a transaction-scoped advisory lock; a fourth new pin answers 400 `VALIDATION_FAILED` with
    `details = { pin: 'limit_reached', limit: 3 }`; every other miss is the same bare 404. These routes are one-way
    once a client calls them (reversibility `costly`).
  - Two additive, optional payload keys, each the literal `true` or absent, never `false` or `null`: `canPin` and
    `pinned` on the author's OWN read of a post (`GET /v1/feed/posts/{postId}`), and `pinned` on the pinned items of
    page 1 of `GET /v1/feed?authorId=...`. Nobody else's read gains a key, and no pin timestamp is on any payload.
  - The order rule of the author's grid: page 1 lists the author's pinned posts first (the most recently pinned first),
    then the rest newest first, in one statement under the same viewer predicate as before; later pages continue the
    unchanged opaque cursor over the rest; the count route is unchanged. A very small `limit` asked straight at the API
    returns every pinned post plus one rest row (the web always asks 24).
  The worker has no source change of its own in this phase; it is rebuilt from the same image build so the two never
  differ.
- **The expand-only grep prints NOTHING** over both files (this phase has no allowed destructive statement):
  `grep -inE 'drop (table|column)|rename|set not null|alter column .* type' supabase/migrations/*_feed_post_pinned.sql
  supabase/migrations/*_feed_member_update_allowlist_pinned.sql`.

### Read-only check on EVERY hosted project (run before anything else)

Run these on each hosted tenant project, **including the one that holds several tenants (project 0)**, in the Supabase
SQL editor or with `psql` and a read-only role. They only read. Paste the shapes and counts in the ledger; never a
project reference, a tenant name, a member's e-mail or an author's id.

```sql
-- A. Does the column or the index exist already? (expected before the release: no row from either query)
select column_name from information_schema.columns
 where table_schema = 'public' and table_name = 'feed_posts' and column_name = 'pinned_at';
select indexname from pg_indexes
 where schemaname = 'public' and indexname = 'feed_posts_tenant_author_pinned_idx';
-- B. Are the versions recorded? (expected before the release: no row for the two 12.7 versions; the Phase 12.6 version
--    20261127163233 is recorded only if the Phase 12.6 release already ran on this project)
select version from supabase_migrations.schema_migrations
 where version in ('20261127163233', '20261130192548', '20261130192612') order by version;
-- C. Does the guard's current text lack the new allow-list entry? (expected before the release: false)
select position('''pinned_at''' in pg_get_functiondef('app.feed_posts_member_update_guard()'::regprocedure)) > 0
       as guard_names_pinned_at;
-- D. How big is the table the index is built on, and how prolific is the busiest author?
select (select count(*) from public.feed_posts) as feed_posts_rows,
       (select max(n) from (select count(*) as n from public.feed_posts
                             where deleted_at is null group by tenant_id, author_user_id) t) as largest_author_posts;
-- E. Are the statistics the planner will use fresh? (a null or old date is what to look at)
select relname, last_analyze, last_autoanalyze from pg_stat_user_tables
 where schemaname = 'public' and relname in ('feed_posts', 'memberships', 'member_profiles') order by relname;
```

Then, from the repository, the local checks that need no project:

- `pnpm db:migrate-all -- --dry-run` lists the pending versions per project and writes nothing; on a project that has
  the Phase 12.6 release the two files above are the pending ones, and on a project that does not, the Phase 12.6 file
  `20261127163233_feed_author_grid_index.sql` is pending as well (see "Phase 12.6 interplay").
- The expand-only grep above prints NOTHING.

### Order

1. **Migrations** on every tenant database first (project 0 included), through the ledgered fan-out (the Phase 09.2
   Cloud Run Job `migrateAll`, databases before the services). Both files apply on an empty project and on an existing
   one, in order; the runner is serialised per database and idempotent, so a re-run is safe and reports nothing
   pending. **It runs through `pnpm db:migrate-all`, one project at a time, and never two runs at once.**
2. **Web** second, once every project is current. It is safe against the API that has not shipped yet.
3. **API and worker** last, together, from the same REBUILT image build, once the new web is live and every project is
   current.

**How this maps onto the shipped pipeline.** The migrations and the API are NOT separate steps of
`.github/workflows/deploy-api.yml`: one push to `master` starts the Vercel production build of the web and the API
workflow side by side, and the workflow, once it passes `checks` and the single `production` approval, runs
`supabase db push` (project 0), then the `migrate` Job (every other project), then the API, then the worker, in that
order, in one run. So the two things that matter hold only if the operator makes them hold:
- **Migrations before the API** is guaranteed by the workflow itself (the API step is after the migrate Job).
- **Web before the API** is NOT guaranteed: it holds only if you **wait to give the `production` approval until the
  Vercel production deployment of that same commit is live** (check it in Vercel; the workflow's `checks` take about
  20 minutes, so the web is normally done first, but a slow or failed Vercel build does not stop the approval).
  Approving early opens window 3 below for every author.
- Putting the web before the migrations (what the pipeline does when the web finishes first) is safe: it is window 2,
  and the new web tolerates a project whose migrations are not applied yet (it never calls the pin route without
  `canPin`, and the old API sends neither key). If you want strictly "migrations, then web" as decided in D-925, run
  `pnpm db:migrate-all` by hand on every project before you push, and the approval then only repeats a no-op.
- This differs from the order the older release notes above describe for earlier phases (migrations and API first,
  web held back); for this phase the web leads the API.

**Why this order, and why it is not the Phase 12.6 order.** The deployed web parses the post payload with a strict
schema (it refuses any key it does not know). An API that already sends `canPin` or `pinned` would therefore make the
OLD web error on every author's own post page, and on the first page of an author's grid once that author has a pinned
post, until the new web ships; so the web goes first. The new web is safe against an older API: it tolerates the absent
keys, never calls the pin route without `canPin`, and shows the failure notice (never a crash) on a bare 404 from an API
that has no pin route yet. The migrations go before both for the same reason as in Phase 12.6: the image the API step
deploys carries the new versions in its manifest, and the schema gate holds a project whose applied schema is below the
image's out `updating` (every screen of that project's tenants), so the API must never reach a project the migrations
have not; and even where the gate is off (local, CI) the post reads and the author grid name the new column and would
fail on a project without it.

**Phase 12.6 interplay.** Phase 12.6's own migration `20261127163233_feed_author_grid_index.sql` (an index nobody
reads, which the 12.7 grid statement's rest branch uses) is not released yet either. **Shipping 12.6 and 12.7 together
is one release:** put the 12.6 file and the two 12.7 files on every project first (the fan-out applies them in version
order), then the web, then the API and worker. That is safe for 12.6's grid as well, because its web already reads an
older API as "no grid" (the 400 on the author key and the 404 on the count), and the 12.7 web is a superset of the
12.6 web. If the Phase 12.6 release is already live, the migration step has only the two 12.7 files and window 3 below
applies from the first 12.7 API step.

### What each window does

| Window | What happens | Failing part |
|--------|--------------|--------------|
| Window 1: the migrations alone, on a project (old web, old API) | The column and the index exist and nothing a member can see changes: no query of the previous API names the column. During the run `ADD COLUMN` (nullable, no default) takes an ACCESS EXCLUSIVE lock and rewrites nothing. The runner wraps each migration file in ONE transaction (`packages/core/server/migrations/runner.ts`, `sql.begin`), and that lock is held until the file commits, so the plain `CREATE INDEX` that follows it in the same file builds while **reads and writes** of `feed_posts` both wait (the index covers only pinned rows, but the build still reads the table once): a few seconds at pilot size, longer on a big table. Each file also sets a `lock_timeout`, so a lock that cannot be taken fails the run instead of hanging, and a re-run is safe. The guard function is replaced in an instant. Once the file commits, the older API and web keep working. | Every read and write of `feed_posts` on that project (the feed, post pages, profile grids, new posts, edits) waits for the build, then proceeds. Size it with query D; if a project's table is large enough that a few seconds of waiting reads matters, say so before the release: the index can be split into its own migration file, and then only the instant `ADD COLUMN` holds reads. |
| Window 2: the new web ahead of the old API (the planned window) | The new web has no `canPin` and no `pinned` to read, so it draws no pin row and no chip; the author's grid reads in today's order. Nothing errors: it never calls a pin route without `canPin`. | None visible. The row and the chip are simply not there until the API step is done. |
| Window 3: the API ahead of the web (the window this order forbids) | The OLD web's strict parse meets `canPin` on the author's own post page and `pinned` on a pinned item of a profile first page, and errors. Every author's own pinnable post page breaks at once, and an author's profile first page breaks once that author has a pinned post (a pin can only be made through the new web). | The author's own post page, then the profile first page of authors with pins. **Never put the API before the web.** |
| Window 4: the API ahead of the migrations on a project | With the production image (the manifest is baked in) the schema gate holds that project out `updating`, so none of its tenants is served until the migrations are applied and the schema probe reads them. With the gate off (local, CI) the post read and the author's first page name `pinned_at` and fail on the missing column. | Everything of that project's tenants in production. **Never release the API before the migrations reach every project.** |
| Window 5: the first migration applied and the guard migration not yet applied (a project part-way through its run, or a run that stopped between the two files) | Harmless: the column exists, but no client can write it yet (only the API of step 3 writes it, and it is not live). The guard still refuses a member's write to it, which is what the old code expects. Re-run the fan-out; it applies the second file. | None. Do not start the web or API step until the project reports nothing pending. |
| Window 6: the rollback of the web after the API serves the keys | Re-opens window 3: the old web meets keys it cannot parse. | Roll the API back FIRST, then the web (see "Rollback limit"). |

- **Two runs of `db:migrate-all` must never overlap.** Two operators applying at once, or an API instance restarting
  while a migration applies, is serialised by the ledgered `migrateAll` and the schema gate; that is proved on a
  hosted project by you (a ledger row), not by the local suites.

### Per-tenant effect

- **A member with `social` on** (the member's grid exists): after the API step an author sees the pin row on their own
  post pages (a text, photo or carousel post, or a video that is ready; not a video still processing or failed, and not a
  community post while `communities` is off), pins up to three posts, and sees them first on `/perfil` with the chip.
  Followers and moderators see the same order and the chips on `/membros/[id]`, and never a pin row. A stranger sees the
  lock block of Phase 12.6, with no pin fact in it.
- **An administrator** always has a grid (D-900), so the administrator's own organization posts can be pinned from
  their post pages, with `social` off too. An administrator or moderator on a MEMBER's post gets no row.
- **A member with `social` off** sees today's profile and no pin row (the member's own post page is not served to them).
- **Nothing else changes:** Início, Explorar, Reels, a community's page and every other viewer's post payload are
  byte-identical to before. No feed order changes anywhere but the author's own grid.
- **The first day:** from the second step (the web) nothing changes on screen. Once the API and the worker are live too,
  the pin row appears and nobody has a pinned post yet. The first pins are the proofs in the ledger: a first pin on a
  real phone and a first pin by a REAL member on a real project (the guard migration is what lets a member write the
  column; every local test of it ran against the local stack).
- **Known edge (A-UI-14), owner's call:** if a community is locked for an author AFTER they pinned one of its posts, that
  post drops out of their grid, holds no slot of the three, and the web has no way to reach its unpin row, because the
  post page of a locked community redirects. When the lock lifts the pin returns. The API accepts the unpin only for the
  one post of that community the lock keeps visible (its newest post, the "sample"); every other post of a locked
  community is hidden by the restrictive `feed_posts_community_gate` read policy, even from its author, so the unpin
  answers the bare 404 for those until the lock lifts. They are not listed and hold no slot meanwhile.
- **Another edge:** a tab left open on "Fixar no perfil" after the post was pinned from elsewhere gets the success
  notice (the write is idempotent) and the wording flips on the next open; a stale sheet over a community locked since
  gets the failure sentence ("Tente novamente") even though a retry cannot succeed, because the refusal is a bare 404.

### Rollback limit

- **The migrations are not rolled back** (forward-only; there is no down migration, and none is described here). The
  column and the routes are one-way once released: a client that calls the route breaks if the column goes away. An
  unused nullable column and an unused index are harmless. **Roll forward, never back, and never drop the column.**
- **Rolling the API back** (to the Phase 12.6 image, after the web is live) is safe for the new web: the row and the chip
  vanish and the grid reads in today's order; every stored pin stays in the database and simply stops mattering until
  the API returns.
- **Rolling the WEB back after the API serves the keys re-opens window 3**, so the API is rolled back first, then the
  web. Never the web alone.
- **The rule is to roll forward.** A fix goes out as a new web or API revision in the same order (migrations, web, API
  and worker).

### After the migrations: read-only checks (every project)

```sql
-- F. The column is nullable with no default. Expected: one row, YES, null default, timestamp with time zone.
select is_nullable, column_default, data_type from information_schema.columns
 where table_schema = 'public' and table_name = 'feed_posts' and column_name = 'pinned_at';
-- G. The index exists with the partial predicate. Expected: one row; indexdef reads
--    (tenant_id, author_user_id, pinned_at DESC, id DESC) WHERE ((pinned_at IS NOT NULL) AND (deleted_at IS NULL)).
select indexdef from pg_indexes
 where schemaname = 'public' and indexname = 'feed_posts_tenant_author_pinned_idx';
-- H. It is valid and both order columns are DESC NULLS FIRST (Postgres prints plain DESC for that default, so read the
--    options). Expected: indisvalid t, indisready t, indoption '0 0 3 3'. The two older author indexes are still there:
--    the second query expects three rows.
select i.indisvalid, i.indisready, i.indoption::text as indoption
  from pg_index i join pg_class c on c.oid = i.indexrelid
 where c.relname = 'feed_posts_tenant_author_pinned_idx';
select indexname from pg_indexes
 where schemaname = 'public'
   and indexname in ('feed_posts_tenant_author_idx', 'feed_posts_tenant_author_created_idx',
                     'feed_posts_tenant_author_pinned_idx') order by indexname;
-- I. The guard names the column. Expected: true.
select position('''pinned_at''' in pg_get_functiondef('app.feed_posts_member_update_guard()'::regprocedure)) > 0
       as guard_names_pinned_at;
-- J. The pinned branch of the author's grid on the busiest author (use query D to find the tenant and the author; paste
--    only the plan lines). Expected: an Index Scan using feed_posts_tenant_author_pinned_idx, no Sort, no Seq Scan.
--    Before the first pin the branch returns no row; the plan shape is what you read.
explain (costs off)
select id from public.feed_posts
 where tenant_id = '<tenant uuid>' and author_user_id = '<busiest author uuid>'
   and pinned_at is not null and deleted_at is null
 order by pinned_at desc, id desc limit 25;
-- K. No author holds more than three live pinned posts. Expected: no row (before any pin) or max 3. A 4 is legitimate
--    only after a community lock was lifted that had hidden a pinned post from the author's grid (the limit counts
--    what the grid lists); write it in the ledger either way.
select max(n) as most_live_pins_of_one_author
  from (select count(*) as n from public.feed_posts
         where pinned_at is not null and deleted_at is null group by tenant_id, author_user_id) t;
```

After the migrations, run `analyze public.feed_posts;` on each project: it takes no lock that blocks reads or writes and
refreshes what the planner reads (autovacuum does it on its own on a project that has it on), then read query E again.
Query J is the SHAPE of the pinned branch; the real statement also joins the author's membership and profile, and its
plan on production volume (the join estimate is the known soft spot) is a ledger row of yours, not a local proof.

None of these prints a secret, a member's e-mail or a project reference. Paste the shapes and counts in the ledger.

### Smoke checks (on the homolog host once it serves this release)

In the app, on a homolog tenant with `feed`, `social` and `communities` on, one member author with a text post, a photo
post, a carousel post and a ready video post, a second member who follows them, a third who does not, and the
administrator, on a phone and on a desktop browser (the first real-device walks are ledger rows). Do this only after
the API and worker step, and do the old-web check below between the web and API steps:

- **Between the web step and the API step (the old-API check):** an author's own post page and a profile with the new web
  against the still-old API show no pin row, no chip and no error.
- As the author, open a photo post's page, open the "..." menu: a "Fixar no perfil" row sits between "Editar publicação"
  and "Copiar link"; tap it: the success notice shows and the sheet closes; open the menu again: the row reads "Desafixar
  do perfil"; go back to the profile: the post is the first tile with the chip and its name says "fixada".
- Pin two more posts (the grid reads most recently pinned first); try a fourth: the limit notice names 3, nothing changes
  and the row still reads "Fixar no perfil".
- Unpin one: it returns to its chronological place and loses its chip.
- As an administrator on a member's post page: no pin row. As the follower on the author's profile: the pinned posts first
  with their chips, and no row on the post page. As a member of a tenant with `social` off: today's profile, no row.
- Open Início and Explorar: the order and the menus are unchanged.

### Manual proofs (hosted)

See the ledger named at the top. A row becomes `passed` only with the evidence you paste and your own date.

## Phase 12.8 release (post search)

**Every step below is run by the developer, by hand, in this order.** No plan has run any of them: nothing of
Phase 12.8 has been pushed, deployed or applied to a hosted project, and no agent touches homolog or production. No
command here prints a secret. **There is no migration in this release** (decision D-930 as amended on 2026-12-01: no
index, no column, no function, no policy; the search is one more predicate on the feed's own read). Phase 12.8 ships ON
TOP of the Phase 12.7 release (pinned profile posts), the Phase 12.6 release (profile post grid) and every release
above them, and none of those is required to be live first for this phase's own steps to be safe: this section adds
nothing to `supabase/migrations`, so the migration steps of those releases are neither repeated nor reordered here.
**The order of this release is web first, then API and worker** (D-939, requirement SRCH-32): the lupa's entry in the
top bar travels in the API's `GET /v1/me/bootstrap`, so the API is the step that makes the lupa appear (see "Order").
The proofs only the owner can run (the bar at five slots on a real phone, the legacy-menu open-and-save on a real admin
session, the keyboard, VoiceOver and TalkBack, the highlight under every brand preset, the hosted volume, plan and
request logs, the collation probe, the single-spec Playwright run, the sketch 029 approval record, every hosted release
step and the first-day checks, and the full `pnpm verify`) are in the ledger
`.planning/phases/12.8-busca-de-publicacoes-pela-lupa-do-header/12.8-MANUAL-PROOFS.md`; it ships with every row
`pending`, and a row becomes `passed` only with the evidence you paste and your own date.

**Nothing changes on screen until both steps are live.** The web alone draws no lupa (the bootstrap carries no entry
for it yet), and the API alone is the forbidden window (see "What each window does"). Once both are live, every member
of a tenant with `feed` on sees a magnifier before the bell in the top bar, opens `/busca`, types at least three
letters and finds the organization's, the communities' and (with `social` on) the members' posts the member may already
read, newest first, with the found word marked.

**The design gate.** Every web plan of this phase (plans 07 to 12) refused to run until sketch 029
(`.planning/sketches/029-phase-12.8-designed-screens/`) carried `approved: true`. No plan of this phase wrote that line
and none touched `.planning/sketches/`: it was written by Claude on your explicit instruction of 2026-12-01, after you
saw the sketch (`approval_kind: provisional`, as sketch 028 of Phase 12.7). It is not a hands-on approval of the
shipped screens, and the ledger holds your record of it (see "Manual proofs").

### What ships

- **No migration, no index, no new object in any database.** The central project holds no `feed_posts` table and is not
  touched either. The check is local and read-only. This prints nothing (75120288 is the first commit of the phase):
  `git log --diff-filter=ACMR --name-only --format= 75120288..HEAD -- supabase/migrations`; so does
  `git status --porcelain -- supabase/migrations`; and `pnpm db:generate` and `pnpm db:generate:central` print
  `No schema changes`. The expand-only grep of the earlier sections has no file to read. The API image is REBUILT like any API
  release (the manifest baked into it is unchanged, but the deployed code is not), so the API step is a new image, not a
  re-run of the previous one.
- **The web.** The route `/busca` (module-gated by `feed`: the not-found screen when the module is off), its field with
  the 300 ms pause and Enter, the hint under three letters, the skeleton, the status line a screen reader hears, the
  empty and error cards, and the results drawn with the feed's own cards, the found word marked and a match beyond the
  100-character cut shown as a window; the lupa glyph in the top bar's icon map and the dense bar ladder (five or more
  slots only; a bar of four or fewer slots keeps today's classes byte for byte); the catalog strings `feed.nav` and
  `feed.search.*`; and the **"Menu do app" editor that knows the lupa** (D-945, plan 12.8-12). The editor change is in
  the web alone: it needs nothing from the API, it changes no contract, no server rule, no `phoneChrome` and no branding
  route (`git diff --name-only 75120288..HEAD -- packages/contracts/src/branding.ts apps/api/src/routes/admin/branding.ts`
  prints nothing). The lupa row appears in the editor only once the API's bootstrap carries the `feed` slot, so a web
  ahead of the API shows the editor exactly as it was. **A tenant whose phone menu was saved before this release** (it
  names at most two top items and not the lupa) opens the editor at "Topo do app · 2 de 2 itens extras" with the lupa
  UNNAMED: no place pressed, a note under its row ("Aparece no topo até você escolher um lugar."), Save disabled until
  the administrator changes something. Nothing is written for the lupa until they press one of its three places
  ("Topo", "Barra", "Oculto"); the saved menu never sends a third top item, so the server's rule of two is never
  refused. Meanwhile the lupa keeps its own place at the top after the named items, so the phone draws FIVE top slots
  through the dense ladder.
- **The API and the worker (one image, deployed together).** All of it on the project's own API with no new third-party
  service, package, credential or environment variable:
  - `GET /v1/feed?q=<term>`: one more optional query key of the existing list route. A term of 3 to 80 characters
    (folded length) returns the posts whose legend contains it, ignoring case and accents, in the feed's own page shape
    with the feed's own cursor, under exactly the post page's gate (the viewer's blocks, locked communities, followers
    posts, unfinished videos of other people, deleted posts and communities, the module flags), as ONE ids-first
    statement with a 5 s statement timeout. A term under 3 or over 80 characters is a 400 before any read, and `q` with
    `communityId`, `media`, `scope` or `authorId` is a 400 `search_conflict`. The application never logs the term.
  - The `feed` module declares one `topbar` navigation entry (Buscar, glyph `search`, `/busca`, order 8, no badge): it
    reaches the web only through `GET /v1/me/bootstrap`, between Loja and Notificações, for every role that sees the
    feed, and it is absent with `feed` off and in the platform shell.
  The worker has no source change of its own in this phase; it is rebuilt from the same image build so the two never
  differ. The API change is additive: `q` is an optional key and no existing response gains or loses a key.

### Read-only checks on EVERY hosted project (run before anything else)

Run these on each hosted tenant project, **including the one that holds several tenants (project 0)**, in the Supabase
SQL editor or with `psql` and a read-only role. They only read; none prints a secret, and none of them goes in the
ledger with a project reference, a tenant name, a member's e-mail or an author's id (say "tenant 1", "project 0").

```sql
-- A. How big is the table the search walks, and how prolific is the busiest author? (the check D of the Phase 12.7
--    notes; the volume is the number the 500 ms trigger below is read against)
select (select count(*) from public.feed_posts) as feed_posts_rows,
       (select max(n) from (select count(*) as n from public.feed_posts
                             where deleted_at is null group by tenant_id, author_user_id) t) as largest_author_posts;
-- B. Are the statistics the planner will use fresh? (a null or old date is what to look at)
select relname, last_analyze, last_autoanalyze from pg_stat_user_tables
 where schemaname = 'public' and relname in ('feed_posts', 'memberships', 'member_profiles') order by relname;
-- C. The collation probe (research Assumption A1). On a project whose database is not en_US.UTF-8 (a customer-owned
--    project, Phase 09.4) lower() may not fold a capital accented letter, and a search for "acao" would then miss
--    "AÇÃO". Expected: cao. Anything else is a finding for the ledger.
select app.imm_unaccent(lower('ÇÃO'));
```

**D. The statement plan in the tenant lane (a rare and a dense term, on the largest project).** The plan that matters is
the plan under row-level security, so run it INSIDE a transaction, with the role and the claims the tenant lane sets
(read them from `packages/core/db/tenant-tx.ts`: `select set_config('request.jwt.claims', <claims>, true)` and
`set local role authenticated`; the owner role bypasses row-level security and would show a different plan). Use the
statement text that `supabase/tests/245-feed-search.sql` builds in `pg_temp.search_sql` (the hand copy of what `feedPage`
builds for the search, every parameter written as the literal it carries), once with a term only a handful of posts
hold and once with a very common word of the tenant:

```sql
begin;
select set_config('request.jwt.claims',
  '{"sub":"<a member uuid of that tenant>","role":"authenticated","tenant_id":"<that tenant uuid>","tenant_role":"member"}',
  true);
set local role authenticated;
set local statement_timeout = '5s';
explain (analyze, buffers) <the search statement for the term>;
rollback;
```

Paste only the plan lines (the node types, the index names, the row counts and the times), never the term, the uuids
or a caption. Read the execution time of the rare term against the trigger of "The revisit trigger" below.

**E. The request logs (D-943).** See "After the release: first-day checks".

### Order

1. **Web** first, once the build of the commit is live (check it in Vercel). It is safe against the API that has not
   shipped yet.
2. **API and worker** second, together, from the same REBUILT image build, once the new web is live.

There is no migration step. Why this order: the lupa's entry in the top bar is a navigation entry of the `feed` module
that the API's `GET /v1/me/bootstrap` carries to the web. An API that ships BEFORE the web shows a lupa whose glyph the
old web does not know (it falls back to the neutral `LayoutGrid`) and whose link opens `/busca`, a route the old web
does not have, so every member who taps it lands on a 404. The new web ahead of the old API is safe: no lupa is drawn
(the bootstrap has no entry), and a hand-typed `/busca?q=` is answered 400 by the old API (its strict query does not
know `q`) and drawn as the hint, never an error.

**How this maps onto the shipped pipeline.** One push to `master` starts the Vercel production build of the web and the
API workflow (`.github/workflows/deploy-api.yml`) side by side; the workflow, once it passes `checks` and the single
`production` approval, runs the (empty) migration steps, then the API, then the worker. **Web before the API is NOT
guaranteed by the pipeline**: it holds only if you wait to give the `production` approval until the Vercel production
deployment of that same commit is live. Approving early opens window 2 below for every member of every tenant with
`feed` on. Between the two steps, do the old-API check of the smoke list.

### What each window does

| Window | What happens | Failing part |
|--------|--------------|--------------|
| Window 1: the web alone (the planned window) | No lupa is drawn (the bootstrap has no entry for it), the "Menu do app" editor lists no lupa row and behaves as before, and the route `/busca` exists: a hand-typed or bookmarked link shows the hint (the old API answers 400 to `q` and the loader maps that to the hint). Nothing errors. | None visible. The lupa is simply not there until the API step is done. |
| Window 2: the API alone ahead of the web (the window this order forbids) | The bootstrap carries the lupa, the old web draws it with the fallback glyph and opens a 404; and the old "Menu do app" editor, which does not know the lupa, opens a menu saved before this release at three top items ("3 de 2") whose first Save the server refuses. | Every member's lupa tap (404) and every administrator's first Save of the menu editor. **Never put the API before the web.** |
| Window 3: both live | The lupa appears for every tenant with `feed` on, before the bell; the platform panel's preview draws none; the editor lists the lupa row. | None. |
| Window 4: the API rolled back while the web stays | The lupa disappears (no bootstrap entry), the editor lists no lupa row, and a typed link shows the hint. Every saved menu keeps its stored keys. | None visible. |
| Window 5: the web rolled back while the API still serves the nav entry (forbidden) | Re-opens window 2: the old web draws a lupa that opens a 404, and the old editor meets a legacy menu it cannot save. | Roll the API back FIRST, then the web (see "Rollback limit"). |

### Per-tenant effect

- **With `feed` off** a tenant has no lupa (the bootstrap has no entry) and `/busca` is the not-found screen.
- **With `social` off** the lupa and the page stay, and only the organization's posts and the posts of communities the
  member may open are found; no member's followers-only post is ever found.
- **The platform shell** (the `super_admin` panel) has no lupa and no `/busca`.
- **A tenant whose phone menu was saved before this release** gets the lupa in its own default place at the top, after
  the named top items, outside the count of two. When two top items are named, the phone draws five top slots through
  the dense ladder (the home link keeps 48 px or more and every slot 44 px at 320 to 430 px, by the classes; the pixels
  are a ledger row). The administrator chooses a place for it, at their own pace, in the editor (see "What ships").
- **A top row of six or more slots is unreachable.** The editor and the server allow at most two named top items, so
  the largest bar is two named items plus the unnamed lupa plus the two counters (the bell and Suporte), which is five.
  The owner's acceptance of 2026-12-01 of such a bar is therefore moot (D-945): these notes record no acceptance and the
  editor shows no warning.
- **A tenant with no saved menu** has the lupa at the top by default: three slots (the lupa, Notificações and Suporte),
  with today's classes.
- **The first day:** on release day a member sees nothing until BOTH steps are live; then the magnifier appears beside
  the bell. The first searches are the proofs in the ledger (the statement plan and the request logs on a real project,
  the keyboard on a real phone).

### Rollback limit

- **There is no migration to roll back, and none is described here.** Nothing of this phase is stored: no column, no
  index, no row, no key written by a member's search, and an administrator's saved "Menu do app" keeps exactly the keys
  it had unless they press a place for the lupa themselves.
- **The rule is to roll forward.** A fix goes out as a new web or API revision in the same order (web, then API and
  worker).
- **Rolling the API back** (to the Phase 12.7 image, after the web is live) is safe for the new web: the lupa disappears
  and a typed link shows the hint.
- **Rolling the WEB back while the API serves the nav entry re-opens window 2**, so the API is rolled back first, then
  the web. Never the web alone.

### The revisit trigger (decision D-930, as amended on 2026-12-01)

This phase ships with no index, because inside the tenant lane the planner cannot use a trigram index on the legend
(row-level security plus the leakproof rules turn it into a filtered walk of the tenant's posts), so an index would cost
every write and speed nothing; the pgTAP file `245-feed-search.sql` pins that choice and asserts no index on purpose.
**Trigger:** if a rare term takes more than about 500 ms at the 95th percentile on a hosted project (about 250,000 posts
in one tenant, query A above), open its own phase with a security review of an option-B definer function. The cost was
measured locally at about 2 microseconds per post of the searching tenant, on a laptop container, extrapolated linearly
and not measured on a hosted project (research Assumptions A5 and A8), so the 500 ms figure and the 250,000 posts are
the right order of magnitude to confirm with the plan and time of check D, not a promise. Until then a statement timeout
of 5 s bounds a dense term, and no rate limiter was added (Assumption A6).

### After the release: first-day checks (read-only)

1. **Volume and plan.** Run queries A and B, then check D on the largest project, for a rare and a dense term; paste the
   plan lines and the times against the 500 ms trigger.
2. **The collation probe** (query C) on every customer-owned project.
3. **The request logs (D-943, an accepted residual).** The application itself never logs the term or any legend (it logs
   shapes only), but the term travels in the query string of `GET /v1/feed` and in the page's own `/busca?q=` URL, so the
   request log of Cloud Run and the request log of Vercel may hold it. The owner accepted this residual on 2026-12-01.
   The first-day check: perform ONE search, read ONE Cloud Run request entry and ONE Vercel request entry for it, and
   note whether the term appears (shapes only: "appears" or "does not appear" per platform, never the term, never a
   member's data).
4. **The first real search** by a real member on a real project: the lupa before the bell, a found post with the word
   marked, and no error screen.

### Smoke checks (on the homolog host once it serves this release)

In the app, on a homolog tenant with `feed`, `social` and `communities` on, a member who wrote a post with a known
word, a second tenant with `feed` off, and the administrator, on a phone and on a desktop browser (the real-device walks
are ledger rows). Do the old-API check between the web and API steps:

- **Between the web step and the API step (the old-API check):** no lupa is drawn for anybody, the "Menu do app" editor
  shows no lupa row, and `/busca?q=<a word>` typed by hand shows the hint (a sentence about typing at least three
  letters), never an error.
- After the API step: the lupa sits immediately before the bell; opening it focuses an empty field; typing a word of the
  known post finds the post with the word marked; typing two letters shows the hint; a word nobody wrote shows the
  empty card with the word in it; Voltar from a post returns to the same results.
- In the tenant with `feed` off: no lupa, and `/busca` is the not-found screen.
- As the administrator of a tenant whose phone menu was saved before this release: the editor opens at "Topo do app · 2
  de 2 itens extras" with the lupa row and its note, Save disabled; the phone still draws five top slots.
- Open Início and Explorar: the order, the cards and the menus are unchanged.

### Manual proofs (hosted)

See the ledger named at the top. A row becomes `passed` only with the evidence you paste and your own date. It names
sketch 029's approval record (written on your instruction, provisional) as a row of its own.

## Owner dashboard snapshot fix (quick 261203-l82)

The owner panel's nightly snapshot of `igor-alves` failed every night from 2026-11-18 with `57014` (the 120 s
statement timeout), so every owner area stayed at day 2026-11-17. This release unblocks it and corrects the Conteúdo
figures of the 2026-12-03 audit. **Nothing here was applied anywhere** by the change that introduced it.

### What ships

- **Migration `20261203183649_dashboard_cut_once_trend48h.sql`** (expand-only): re-creates five definers with
  identical signatures and ACLs. `app.dashboard_member_actions`, `app.dashboard_member_rows`,
  `app.dashboard_area_members` and `app.dashboard_area_overview` read the cut set (members whose paid access is cut)
  ONCE per statement instead of once per membership row (the timeout's cause, quadratic in members);
  `app.dashboard_area_content` stops counting cut members in Conteúdo, and its weekly trend (`weeklyPerPost`) counts
  every post at the same age, its first 48 hours. The payload shape and its version are unchanged; the trend's meaning
  changes from the next build on (older snapshots keep theirs).
- **Worker:** a failed build now logs one error line `dashboard.snapshot.failed` (then pg-boss retries as before).
- **API:** every Conteúdo item (area and detail) carries `interactions48h` (member likes + comments of its first 48
  hours, null until the snapshot covers them).
- **Web:** Conteúdo compares publications at 48 hours with at least 3 comparable items, shows stories as one figure
  ("Pessoas que viram"), names a best time slot only with 3 posts or more; every owner area shows a visible warning when
  the snapshot is late.

### Order

1. **Web first**, live in Vercel.
2. **Then** give the `production` approval of `deploy-api.yml` for the same commit: migration fan-out, API, worker.

Why: both sides parse the Conteúdo answer strictly. An OLD web shown the new API answer (with `interactions48h`) fails
Conteúdo with the error card; the NEW web against the old API only shows "Em andamento" and no 48-hour averages until
the API step. Never the API before the web.

### (a) The alert to create (once, by the operator)

A Cloud Logging log-based alert on the `worker` Cloud Run service:

```
resource.type="cloud_run_revision"
AND resource.labels.service_name="worker"
AND jsonPayload.event="dashboard.snapshot.failed"
```

Notification to the operator's e-mail channel, at most one notification per hour. The line carries `tenantId`, `day`
and `code` (the Postgres SQLSTATE) only, never SQL text or a figure; `57014` means the 120 s statement timeout.

### (b) The post-deploy check

After the first hourly dispatch that follows the deploy, on igor-alves's own Supabase project, read-only:

```sql
select snapshot_day, payload_version, built_at from public.dashboard_snapshots order by snapshot_day desc limit 3;
```

Expect a row for the tenant-local yesterday built after the deploy. In the worker logs, expect a
`dashboard.snapshot.built` line for igor-alves's tenant id with `ms` well under 120000, and no
`dashboard.snapshot.failed`.

### The late warning (D6)

An owner area warns ("Atualização diária atrasada…") when the snapshot's covered day ended more than 30 hours ago. A
normal night stays under about 25 hours (the build runs on the first hourly dispatch after tenant-local midnight), so
the warning means a missed build, not the minutes between midnight and that night's build.

### Rollback limit

Forward-only. The five functions can be restored by re-applying their previous definitions (from
`20261021012916_dashboard_exclude_cut.sql` and `20261019003131_dashboard_content_functions.sql`) in a new migration.
The web change rolls back alone only after the API is rolled back (the windows above): never the web alone while the
new API serves.

## Event schedule (quick 261007-n1g)

The event "Cronograma" (the programme typed in step 2 of the event form) moves out of the event
description into its own column, `events.schedule`. **Nothing here was applied anywhere but the
local stack** by the change that introduced it: the developer applies it with the usual push
("Phase 8 release", step 1), by hand.

What ships:
- One expand-only migration, `*_event_schedule.sql`: `alter table events add column schedule jsonb
  not null default '[]'` plus the CHECK `events_schedule_chk` (an array of at most 30 items, each with
  a day 1..31, a time `HH:MM` and a title of 1..80 characters). Every existing row takes the default,
  so the CHECK holds for all of them and the API revision still serving during `supabase db push`
  ignores the new column.
- The events routes accept `schedule` on create and edit and return it on the event detail and on the
  edit read (never on the list or on the write answers). The web form sends it as its own field and no
  longer writes the "Programação" lines into the description.

**Release order: migration, then web, then API.** The same reasoning as the Phase 8 release (read
"Why this order inverts Phase 7's API-first rule" above, it is not repeated here): the web parses every
API answer with strict schemas, and the new web declares the new response field `schedule`
`.optional()`, so it reads the OLD API's answers unchanged. The reverse order would put a key on the
event detail that an OLD web refuses. The migration goes first because both later steps assume the
column exists.

**What happens in the window between the web and the API releases.** The new web sends `schedule` ONLY
when the form has moments, so every save without a schedule keeps working against the old API. A save
WITH a schedule is refused by the old API with a 400 (its strict input schema does not know the key):
the form shows its generic save error and nothing is lost silently, because the old description path
is deliberately not kept. Close the window by releasing the API right after the web. A stale
installed PWA that still runs the pre-release form would, after the API release, save an event
WITHOUT the key, and the whole-event `PUT` clears a schedule that is absent: reload the app once after
the web release.

**hml shares production's database**, so one apply of the migration reaches both. Events written
before this change keep their schedule as text in the description: the web still reads that format when
the column is empty, and the first save of such an event from the form moves it into the column. There
is no bulk data migration.

**Rollback.** Revert the web and the API; the column stays and is ignored (an expand migration is
never rolled back). Events saved with the new web keep their schedule in the column, and an older web
would not show it.

**One read-only check after the migration** (a tenant is the organisation; nothing is tenant-specific
here):

```sql
select column_name, data_type, is_nullable, column_default
  from information_schema.columns
 where table_schema = 'public' and table_name = 'events' and column_name = 'schedule';
-- expected: schedule | jsonb | NO | '[]'::jsonb
```

## Content Security Policy (Phase 8)

**What it is (08-08, D-346).** Every response the web app returns carries a per-request nonce
Content Security Policy. `apps/web/lib/csp.ts` builds it (`cspFor`) and `apps/web/proxy.ts` sets it,
with the nonce in `x-nonce`, on the forwarded request headers (Next reads the nonce there and stamps
it on its own scripts) and on EVERY response the proxy returns: the session-refresh rebuild, the
`/cadastro` rewrite, the 307/308 redirects and the service worker script (whose policy becomes the
worker's own). The policy:

| Directive | Value |
|---|---|
| `script-src` | `'self' 'nonce-…' 'strict-dynamic'` (`'unsafe-eval'` only under `next dev`) |
| `style-src` | `'self' 'unsafe-inline' https://fonts.googleapis.com`, deliberately with NO nonce (a nonce would disable every SSR `style=` attribute); Google's host is the tenant title font's stylesheet |
| `img-src` / `media-src` | `'self' data:`/`blob:`, the Supabase origin, `https://*.mux.com` (+ `https://*.litix.io` for images) |
| `connect-src` | `'self'`, the Supabase origin and its `wss:` twin (Realtime), `https://*.mux.com`, `https://*.litix.io`, `https://storage.googleapis.com` (Mux direct upload), `https://fonts.googleapis.com https://fonts.gstatic.com` (the title font as fetched by the service worker, whose policy is this same header) |
| `frame-src` | `https://www.youtube-nocookie.com https://player.vimeo.com` (the click-to-play players), `https://maps.google.com/maps https://www.google.com/maps/embed` (the event page's keyless map embed, which 301s from the first to the second) |
| others | `default-src 'self'`, `worker-src 'self' blob:`, `font-src 'self' https://fonts.gstatic.com` (the title font's files), `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `frame-ancestors 'none'`, `report-uri /api/csp-report`, and `upgrade-insecure-requests` only on https requests |

The Supabase origins come from `NEXT_PUBLIC_SUPABASE_URL`, so production and hml need no extra
list. Adding a third-party host anywhere in the app means adding it in `cspFor` too, or it is
blocked once the policy enforces.

**The switch.** `CSP_MODE` (Vercel, server-only): `report-only` (the default when unset) sends
`Content-Security-Policy-Report-Only`, which blocks nothing and only reports; `enforce` sends
`Content-Security-Policy`. Every local and CI e2e run enforces (`apps/web/playwright.config.ts`),
and `apps/web/e2e/csp.spec.ts` walks every surface with a violation collector, so the policy is
proven before production ever enforces it.

**Rollout, run by the developer by hand:**

1. With the Phase 8 web deploy, set `CSP_MODE=report-only` on the production Vercel project
   (`vercel env add CSP_MODE production`, value `report-only`; leaving it unset is the same) and
   redeploy. Nothing can break: report-only blocks nothing.
2. Use the app on real devices (the 08-12 real-device pass: iPhone and Android, member and admin,
   the inline YouTube and Vimeo players, a video, an upload, chat, push) and read the violations.
   Every report becomes one `csp.violation` line in the Vercel function logs with only the
   effective directive, the blocked HOST (or `inline`/`eval`) and the document path:
   `vercel logs --project prj_oPNJ2NKXw4j2RkAN4gtC8vbmqyZa --environment production --no-branch --json --no-follow`
   and filter the output for `csp.violation`. Browser extensions also report (their own hosts or
   `chrome-extension`); those are noise, not app defects.
3. Only when the real-device pass shows **zero** app violations, set `CSP_MODE=enforce` on
   production and redeploy. Repeat the smallest smoke (sign in, feed, a video, tap an inline player,
   open Suporte) on one phone after the flip.
4. **Rollback:** set `CSP_MODE=report-only` and redeploy. No code change, no migration, nothing to
   undo in the database.

The hml project follows the same steps with its own `CSP_MODE` (unset there means report-only).

**CORS: the API answers no browser.** `API_URL` is server-only and the web app is a BFF: the
browser never calls Cloud Run, so the API mounts no CORS middleware at all, and
`apps/api/tests/unit/cors.test.ts` fails the moment any `Access-Control-Allow-*` header appears on a
preflight or a simple request. The rule for any FUTURE browser-facing API route: allow only the
production origins (the platform host and the verified tenant domains), never `*`, never a
reflected `Origin`, and never with credentials for an origin outside that list.

## Production gate (D-12)

Three conditions must hold **on the same `master` SHA** before a single production migration runs:

1. `checks` — `deploy-api.yml` calls `./.github/workflows/ci.yml` as a job (`workflow_call`), so the
   lint (+ UI literal guard), typecheck/build/unit, build-output gate, boundary, lane-guard, pgTAP,
   integration, spike, the e2e specs the push affects (all of them when the change is shared or
   unmapped) and PWA e2e steps all pass for that exact commit, not for an earlier one.
2. `build` — the image for that SHA is in Artifact Registry.
3. `production` — one required reviewer approves the GitHub Environment (configured in 01-10).

`migrate-and-deploy-prod` declares `needs: [checks, build]`, so a **direct push to `master` by an
admin goes through the same `checks` job**; branch protection is a convenience, not the gate. Inside
the job the order is fixed: migrations → migrate Job → API → worker (Phase 09.2, D-544). `concurrency: deploy-<ref>` with
`cancel-in-progress: false` means two pushes queue instead of migrating in parallel.

If the GitHub plan blocks protected environments on a private repository (RESEARCH §Pitfall 5), use
the commented `workflow_dispatch` fallback in `deploy-api.yml`: the manual dispatch *is* the
approval, `needs: [checks, build]` stays. Not needed: the repository is public and `production` has
a required reviewer (Decisions 2026-09-28).

### Before the pilot go-live

Items that are not code and no CI job checks; each must be true before the pilot tenant's members are
invited:

- [ ] **The privacy policy describes the owner panel (D-462, Phase 08.7).** The tenant's privacy
  policy tells members that the tenant's admin (`admin_tenant`) sees each member's individual
  activity on the owner panel: the member's engagement band, their 30-day numbers, who liked or
  commented on a publication, a member's events and purchases, who bought and how much, and the text
  of comments waiting for an answer. It also states the "menos de 5" rule: every group of fewer than
  5 people or orders is shown without its number. The legal text is the tenant operator's (LGPD
  review, STATE blockers); support staff and other members never see this detail.
- [ ] **Ativar a Rede social (D-478, Phase 09).** Before the `super_admin` turns `social` on for a
  tenant, production most of all, review the platform terms of use, the tenant's community rules and
  its privacy policy for third-party content and liability: with `social` on, the tenant hosts what its
  members write, photograph and film, and members see each other's posts and follower counts. The
  legal wording is **not written by this phase** and is the tenant operator's; members see no
  re-acceptance screen, so any new wording has to reach them by the operator's own means. The user is
  told before any tenant is enabled, and the platform confirmation names this item. Until it is ticked
  `social` stays off.

  **Phase 10: member stories and member communities (MPUB-07, D-478).** Turning `social` on now also lets
  the tenant's members publish stories (a member story is read by the author's followers in Explorar, and
  stays in a community highlight when the author saves it there) and create their own communities (a member
  community is read by every member of the tenant; only its creator posts in it). Settle these before the
  switch:
  - **The limit.** Each member may keep 3 active communities by default; the `super_admin` edits it per tenant
    in the platform panel ("Limites dos membros", the `communities.maxPerMember` setting of the social module).
    A change counts for new creations and reactivations only.
  - **The moderation path.** A holder of `moderation.manage` (the tenant admin) archives or removes a member
    community and deletes a member story, each with its own row in the moderation log (`community_archived`,
    `community_removed`, `story_removed`); a report resolved as "remove content" takes a community post too.
  - **The legal wording (D-478) now also covers communities.** The terms of use, the community rules and the
    privacy policy for third-party content have to speak of what members create and host in their own
    communities as well as of their posts and stories. The wording is not written by this phase and stays the
    tenant operator's to settle.
  - **The owner dashboard's counts of member stories and communities must be decided before `social` is enabled
    on a real tenant** (Phase 9 Open Question 3, which this phase widens: "Conteúdo" counts every live
    publication of the window and is not filtered for member stories or member communities). Recorded here,
    NOT decided by this phase.

  **Resíduos aceitos (decididos em 2026-10-20).** Two limits of the audience gate are known, accepted
  and recorded here so the person who ticks this item knows them. Neither is fixed by the module and
  neither is hidden; each names what would reopen it. The video gate itself is closed for removed
  posts: a followers-only video whose post was soft-deleted (moderator takedown or the author's own
  delete) stays closed for the follower, the stranger and the author, and only the admin keeps it
  while `social` is on (migration 11 of the Phase 09 release).
  - **Member photo variants and `original` are id capabilities (ACCEPTED, assumption A6, T-09-54).**
    *What:* the width variants and the original of a member `post` photo are served by id to anyone
    in the tenant who holds the id, even after the post is removed or the viewer stops following the
    author; the audience gate is not applied to the image route. *Why accepted:* a member outside the
    audience never learns a photo id, because the post, thread, list and Reels reads are gated and the
    id appears only in payloads the person was allowed to load; gating the variants would add a read
    to every image render and weaken CDN caching. *What would reopen it:* a route or payload that
    exposes a member photo id outside the audience; a tenant requirement that revocation reach photos
    already seen; or moving member photos to per-request signed URLs or signed image transforms.
  - **A playback token minted before a takedown stays valid until its own expiry (ACCEPTED, EP-60,
    T-09-53).** *What:* the gate closes NEW mints only; a video playback token the provider already
    signed for someone who could watch keeps working until it expires, and no token lives under the
    two-hour floor of `playbackTtlSeconds`. *Why accepted:* only a person who already saw the video
    holds such a token, and only the provider could revoke it. *What would reopen it:* a requirement
    that a takedown end playback at once for viewers already playing, or a provider that can revoke a
    signed token.

Open decisions for the same go-live, each a plain choice the user can accept or overturn (none of them
blocks the deploy, and none is hidden in a summary):

- [ ] **No API rate limiter exists.** Follow, post and upload spam are unthrottled once members can
  author (D-474 relied on "the general API rate limit", and the code has none). The first mitigation
  is a Cloud Run or Cloud Armor limit in front of the API, or a per-member check in the follow and
  post services. Accepted for the pilot; revisit if it shows abuse.
- [ ] **Member uploads draw from half of each tenant media ceiling.** Every upload a member makes,
  whatever its purpose (post, avatar, cover, story, attachment), counts against half of the 800 MiB of
  files; member post videos count against half of the 3 hours of feed video, and a video that is still
  pending is charged at its snapshotted duration cap until it is ready (then at its measured seconds),
  rejected, failed or retired. The share is for ROLE `member` (an admin's uploads never count), and it
  applies with `social` off as well. A pending video is charged instead of "one in flight per member"
  because there is no per-member quota in this release and an abandoned upload is only swept after 24
  hours, which would lock that member out of video for a day; the price is that a few members starting
  videos at once can fill the share until those uploads end. A member video the provider reports ready
  with no measured duration ends `failed` (`transcode_failed`) instead of passing the cap unmeasured.
  The quota is soft (read then insert, no lock): two starts racing at the edge may both pass. The half
  is a default beyond the written decisions: one constant (`MEDIA_MEMBER_SHARE_OF_CEILING`, 0.5, in
  `packages/core/server/media/limits.ts`; the sums it is compared with live in
  `packages/core/server/media/member-share.ts`) changes it or removes the rule.
- [ ] **The owner dashboard's Conteúdo counts member posts while `social` is on.** It reads every live
  publication of the window and this phase did not filter member posts out of it (RESEARCH Open
  Question 3). Decide whether "Conteúdo" should count the organization's posts only.
- [ ] **A blocked author's posts are hidden from the moderator too.** The gate treats a blocked or
  removed author's posts as absent for everyone, the admin's Explorar included, until the member is
  unblocked (D-484, RESEARCH Open Question 5). Decide whether a moderator should still reach them.
- [ ] **The comment notice's push banner carries the actor in the body, not in the title.** The kernel
  push hint has a title of the tenant's name or "team" only, so the banner reads "{actor} comentou na
  sua publicação: {excerpt}" under the tenant's name instead of the actor-in-title split the UI
  contract asked for. Changing it needs a kernel change.

**Production is never a promoted preview.** `NEXT_PUBLIC_*` values are inlined at build time, so a
Preview build carries the Preview environment's values forever; promoting it would ship them to
production users. Production is always a fresh build of `master`.

## Runbook

**Production is paused (Supabase Free plan).** Free projects pause after a week of inactivity.
There is no keepalive workflow for production (the staging one was removed with staging); restore
it in the Supabase dashboard (`rede-social` → Restore).
*Phase 09.2 (D-543): every production project is on Pro, which does not pause for inactivity; a tenant
project that is paused or unreachable shows as "Pausado" or "Inacessível" on its Banco tab and in the
list's "Banco com problema" filter. Confirm the central project's plan before the Phase 09.2 release.*

**Rotate the `api_user` password.** Change `API_DB_PASSWORD` in the environment secrets, update the
matching `api-database-url-*` / `worker-database-url-*` Secret Manager versions, then re-run the
deploy workflow: the `alter role api_user with login password` step and the new secret version land
together. Never edit the role by hand in the dashboard without updating the secrets.

**Never seed production.** Production holds only the super_admin, created by hand on 2026-09-28
(Decisions 2026-09-28). `pnpm db:seed` creates the demo tenants and must never run against it;
tenants are created from the platform panel. Homolog may hold demo tenants, seeded by hand per the
"hml provisioning runbook".

**Roll back an API release.** `gcloud run services update-traffic api --to-revisions=<previous>=100
--region=southamerica-east1`. Migrations are not rolled back — write forward-compatible migrations.

**Tenant projects are migrated by the Job only.** The sealed credentials never leave GCP, so a project other
than project 0 is migrated by the Cloud Run Job `migrate` (every deploy, and
`gcloud run jobs execute migrate --project api-dere-social --region southamerica-east1 --wait` by hand; the
worker's retry job heals a project that is "atrasado" every five minutes). See "Phase 09.2 release".

**Migrations never run from a developer machine.** `supabase db push` against a remote project is a
workflow step only; locally use `pnpm db:reset`. The single exception is the one-time bootstrap of
2026-09-28 (the first `supabase db push --include-roles` and the `api_user` password, see
Decisions); every later migration goes through `deploy-api.yml` (production) or `deploy-hml.yml`
(homolog).

**Attach a real customer domain end-to-end (hosted proof, deferred from Phase 2 to the Phase 01.1
runbook).** The Vercel and Supabase Management adapters ship unit-tested against the documented
bodies (02-09) but have not run against the real APIs (RESEARCH Open Question 1 / A1 / A2). Once the
production project exists: (1) create the team-scoped Vercel token and the dedicated Supabase PAT,
store them as `vercel-token-prod` / `supabase-pat-prod` in `api-dere-social` with the runtime service
account allowed to read them (see "Custom domains", Production wiring); `deploy-api.yml` already sets
`DOMAIN_PROVIDER=vercel`, `AUTH_ALLOW_LIST=supabase`, `VERCEL_PROJECT_ID`, `VERCEL_TEAM_ID` and
`SUPABASE_PROJECT_REF` and mounts both secrets on `api` and `worker`, so the next approved `Deploy API`
run redeploys both services with the real adapters; confirm the live `api` env shows
`DOMAIN_PROVIDER=vercel` (`gcloud run services describe api --region=southamerica-east1 --project=api-dere-social --format='value(spec.template.spec.containers[0].env)'`
prints no secret value) before step (2); (2) in the platform panel attach `comunidade.<cliente>` to a test tenant;
(3) create the CNAME (or A for an apex) and, if shown, the `_vercel.<apex>` TXT record at the
customer's DNS; (4) wait for the poller (~10 min) or press "Verificar agora"; (5) confirm
`GET /v1/public/tenants/by-host?host=comunidade.<cliente>` answers 200, the first-admin invite mail
arrives, the project's auth `uri_allow_list` contains `https://comunidade.<cliente>/auth/confirm**`,
and `https://comunidade.<cliente>/entrar` renders the tenant brand; (6) record the outcome here:
token scope needed, whether Cloud Run egress needed anything, and whether a fresh domain showed a
TXT step (A2). Detach the test host afterwards (panel → Remover) and confirm the allow-list entry
is gone.
