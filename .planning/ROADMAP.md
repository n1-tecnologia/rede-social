# Roadmap: Rede Social

## Overview

Rede Social is a multi-tenant, white-label community PWA: one deployment, each organization reached on its own custom domain (the platform domain serves the platform's `super_admin`), each organization's members see their own brand and only their own content. The roadmap follows the dependency spine the research identified (kernel + tenancy + auth -> branded shell + platform panel -> media broker + profiles) and then ships content modules in the order that lets each one reuse the conventions of the previous (feed establishes likes/comments/pagination/domain events; communities and stories build on posts; events introduce scheduled jobs). The realtime layer (notifications, Web Push, support chat) comes after all event producers exist, and the last phase gives the tenant admin their moderation and admin panel while running the pilot go-live gate. Eight phases, each a deployable vertical slice (schema + API + UI) except the unavoidable foundation phase, which still ends with a real login against a real tenant.

**Structure:** Vertical MVP slices (`PROJECT_MODE=mvp`). **Granularity:** standard (8 phases, 3-5 plans each). **Requirement coverage:** 79/79 v1 requirements mapped, each to exactly one phase.

**Cross-cutting rules carried by every phase after the one that creates them:**

- Two-tenant isolation suite (TENANT-05, Phase 1) is re-run with every new table, endpoint, storage bucket and Realtime topic; it is the exit gate of every phase.
- Schema conventions doc (Phase 1): `tenant_id` on every tenant-owned row, RLS on every table, `memberships` not `profiles.tenant_id`, generic `author_user_id`, soft-delete/`status` columns, nullable-FK targets, `tenant_modules` rows not booleans.
- Module package layout + lint boundary (MOD-01/02, Phase 1) and module registry (MOD-04, Phase 2): every feature module is a package, registered, flag-gated in both API and navigation.
- Design language (UI-01, Phase 2): feature screens are ported from `reference/frontend-design/` into their module package; screens the prototype lacks get a UI-SPEC in the prototype's language reviewed with the design team (UI-04, established in Phase 2).
- pt-BR message catalog (PWA-03, Phase 2): no string literals in UI; Phase 8 audits.
- Supabase **Free** plan for the pilot (PROJECT.md constraint): no native image transforms (worker resizes), 50 MB per file, Realtime quotas; Pro upgrade is a V2 item.

## Phases

**Phase Numbering:**

- Integer phases (1, 2, 3): Planned milestone work
- Decimal phases (2.1, 2.2): Urgent insertions (marked with INSERTED)

Decimal phases appear between their surrounding integers in numeric order.

- [x] **Phase 1: Foundation - Kernel, Tenancy, Auth & CI/CD** - Monorepo + kernel, core schema with RLS tenant lane, JWKS auth with per-request membership, sign-up link / login / recovery, module registry guard, two-tenant isolation suite, GitHub -> Vercel + Cloud Run pipelines as code (local stack) (completed 2026-09-14)
- [ ] **Phase 01.1: Cloud Provisioning & First Release (INSERTED)** - Account decisions, GitHub repo + environments, two Supabase projects, GCP/Vercel/Resend provisioning, DNS, first PR -> staging -> production; deferred until the accounts exist, does not block Phases 2-8
- [ ] **Phase 2: Tenant Shell, Branding & Platform Panel** - Ported design system + responsive app shell rendering the tenant's brand server-side, flag-driven navigation, per-tenant PWA install, pt-BR catalog, branded auth e-mails, super_admin platform panel to provision tenants
- [ ] **Phase 3: Media Pipeline & Member Profiles** - Signed direct-to-Storage uploads under tenant paths, worker image resizing, streaming-vendor video, member profile (photo, name, bio), other members' profiles and searchable directory
- [ ] **Phase 4: Feed** - Admin rich-post composer (images, video, embeds, files), member feed with likes / comments / one-level replies / comment likes, edit + soft delete, share deep links, domain event bus
- [x] **Phase 5: Communities & Stories** - Admin-created communities with scoped posts, community pages with pinned stories, 24 h stories strip + full-screen viewer, story likes and flat comments (completed 2026-09-25)
- [x] **Phase 05.1: Community Authoring Entry Points (INSERTED)** - Reachable create-community CTA, archived communities findable and reactivatable without a UUID, stories publishable from inside a community and a community choice in the story composer (born attached, one mechanism) (completed 2026-09-25)
- [ ] **Phase 05.2: Story Highlights (INSERTED)** - Instagram-style stories: one grouped circle of active stories on Início plus highlight circles beside it, highlights-only on communities, replacing loose community pins
- [ ] **Phase 05.3: Reels (INSERTED)** - Full-screen vertical video pager over the feed's video posts, per the design print: a new tab that filters the feed to video, part of the MVP
- [ ] **Phase 6: Events** - In-person / online events, upcoming + past lists, RSVP and self check-in window, admin attendance list, calendar export
- [x] **Phase 7: Notifications, Web Push & Chat** - Realtime infrastructure (Supabase Broadcast on private topics), event-driven notification center with live unread count, Web Push with iOS install flow, event reminders, 1:1 member <-> support chat with support inbox (completed 2026-10-01)
- [ ] **Phase 8: Moderation, Tenant Admin Panel & Pilot Hardening** - Delete any comment, block/unblock with immediate revocation, moderation log, branding editor with live preview, member/role management, rules editor, mobile admin flows, per-module READMEs, pilot go-live gate
- [ ] **Phase 08.1: Multi-Tenant Identity (INSERTED)** - One identity, many memberships: the same e-mail joins several tenants (sign-up on a second tenant joins instead of 409), membership chosen by host, per-tenant recovery branding, shared-identity isolation tests
- [x] **Phase 08.2: Loja e Acesso a Comunidades por Compra (INSERTED)** - Tenant store (per-tenant switch by super_admin): admin product CRUD (name, description, image, price) optionally linked to communities, member purchase by confirmation pop-up (no gateway yet), product-linked communities locked with a padlock and a first-post preview until bought, manual grant/revoke by the admin (completed 2026-10-09)
- [x] **Phase 08.3: Cursos: Admin de Curso, Módulo, Aula, Trilha e Live (INSERTED)** - Tenant school (per-tenant switch by super_admin): admin authoring of courses -> modules -> lessons (Mux video, materials), learning tracks and a lives agenda; member access, sequential lock and progress modeled and policy-covered but with no member UI (next phase) (completed 2026-10-14)
- [x] **Phase 08.4: Vínculo Produto → Curso e Live (INSERTED)** - The product form links courses and lives as it links communities; course and live forms show the linking products read-only (reverses D-404) (completed 2026-10-15)
- [x] **Phase 08.5: Liberação de Cursos e Lives para o Membro (INSERTED)** - Member side of the school: courses and lives locked with a padlock until a product that unlocks them is bought (same rule as communities), lesson player and materials once bought, sequential lock with member progress (completed 2026-10-16)
- [x] **Phase 08.6: Área de Membros (INSERTED)** - Member school home: overview (continue where you stopped, my courses, recommended track, next live, new lessons, categories), member tracks with states, Meu progresso with study streak, live reminders and new course/lesson/live notices via the notification center and Web Push; certificates deferred (completed 2026-10-18)
- [x] **Phase 08.7: Dados Reais do Perfil (INSERTED)** - The profile's report panels show the tenant's own data instead of the FRONT-AJUSTES sample numbers: the member's "Sua atividade" and the tenant admin's "Visão do dono", from what the database already records; metrics with no source yet get a decided treatment, never fake numbers (completed 2026-10-19)
- [x] **Phase 9: Rede Social - Follow, Member Posts and Explorar** - Post-MVP. Toggleable "Rede social" module: follow graph, member feed posts, Explorar tab of followed people, Início limited to admin posts, member videos in Reels for followers (completed 2026-10-20)
- [ ] **Phase 09.1: Acesso por gateway de pagamento (INSERTED)** - Per-tenant payment-gateway webhook (Kiwify first, provider-neutral seam) that grants and cuts platform access per tenant and e-mail (replaces the global email_allowlist) and unlocks store products on purchase
- [ ] **Phase 09.2: Banco por Tenant: projeto Supabase dedicado por tenant (INSERTED)** - One Supabase project per tenant: the super_admin registers the project access at tenant creation, the system loads the schema and baseline configuration into it, migrations fan out to every tenant database, and the API and worker route each request and job to the tenant's own database
- [x] **Phase 09.3: Pendências de backend do FRONT.pdf (INSERTED)** - Delete an event and delete an archived community (today "Em breve"), the longer limits of the event schedule and the highlight name, and the Android app icon that fills the whole circle: the five corrections of the client's FRONT.pdf that need the backend
- [ ] **Phase 09.4: Projeto do tenant no Supabase do cliente (INSERTED)** - A tenant can run on a Supabase project in its own account: a scoped access token limited to that one project is stored sealed per project and used for every Management API call about it, with the organisation pin, the allow-list, the rate limiter, the health and the panel working per project
- [x] **Phase 10: Rede Social - Member Stories and Communities** - Post-MVP. Members publish stories and create communities; only a community's creator publishes in it
- [x] **Phase 10.1: Rede Social - Ingresso pago do evento pela Kiwify (INSERTED)** - An event linked to a Kiwify product confirms a member's presence only after that product's purchase is approved (matched by gateway product id and e-mail); a refund or chargeback removes it and frees the seat; an event with no linked product keeps the automatic RSVP (completed 2026-11-13)
- [ ] **Phase 10.2: Abertura das inscrições do evento com contagem regressiva (INSERTED)** - A paid event gets an optional registration-opening date: before it the member sees "Em breve" and a days/hours/minutes countdown and cannot buy, after it a presence holder sees the countdown to the event; free events do not change
- [ ] **Phase 11: Rede Social - Direct Messages, Member Blocking and Reports** - Post-MVP. 1:1 direct messages between members, member-to-member blocking, follower-scoped notifications, moderation of member content and a reports queue
- [x] **Phase 11.1: Permissões do comprador por produto numa comunidade (INSERTED)** - A store product also says what its buyer can do in each community it unlocks (like, comment, share, post in the community, post a story); two products on one community add their permissions; existing products keep today's behavior (completed 2026-11-25)
- [x] **Phase 12: Formulário de perfil do tenant** - The tenant admin builds the profile form (short and long text, dropdown, multiple choice, radio and more); new members answer it right after their first login, members without a completed profile and members who had completed it before the form existed answer it too
- [ ] **Phase 12.4: Abertura de chamado no suporte (INSERTED)** - A member's message to support opens a case with a number and a status; the support team takes it, answers it, resolves it and closes it from an inbox with tabs by status; reverses D-221/D-225 of Phase 7 (the support chat had no status, owner or closing)
- [x] **Phase 12.5: Mensagem de voz no chat (INSERTED)** - Anyone in a chat records a voice message on the spot (up to 5 minutes) and sends it; the other side plays it in the conversation; works in the support chat now and in the direct and group chats of Phase 11; previews read "Mensagem de voz" (completed 2026-11-17)
- [x] **Phase 12.6: Grade de publicações no perfil (INSERTED)** - A person's profile shows the posts they published as a three-per-row square grid, like the Instagram profile in the reference print, honouring the feed's visibility rules (completed 2026-11-27)
- [ ] **Phase 12.7: Fixar publicações no próprio perfil (INSERTED)** - An author pins up to three of their own posts from the post page so that the publications grid of their profile lists them first (most recently pinned first), with a pin glyph on the tile, like the pinned posts of the Instagram profile Phase 12.6 took as its reference; pinning changes only the order of the profile grid
- [ ] **Phase 12.8: Busca de publicações pela lupa do header (INSERTED)** - A member taps a magnifier in the header beside the notification bell, opens a search page and gets the posts whose legend contains the term (accent- and case-insensitive), in the feed's own card and under the feed's own read rules; the legend is the only searchable text because a post has no title or subtitle
- [ ] **Phase 13: App nativo iOS e Android por tenant (white-label)** - Post-MVP, additive: each tenant gets its own native iOS and Android app (stage 1: a native shell around the web's own screens), fixed to the tenant's host, with every feature of the web app (member area and tenant admin), native push and links that open the app; the web, the PWA and the API stay as they are for a browser

**MVP scope** (user decision 2026-09-25): the MVP is the pilot going live, closed by the go-live gate (D-344, 2026-10-01: Phase 8 runs the full gate, and the MVP is declared closed at 08.1's exit gate). It covers Phases 1-8 and their decimal insertions (01.1, 05.1, 05.2, 05.3). The "Rede social" module (Phases 9-11) is V2 scope promoted into this milestone; it is post-MVP, runs after Phase 8, and no MVP phase may depend on it.

## Phase Details

### Phase 1: Foundation - Kernel, Tenancy, Auth & CI/CD

**Goal**: Two isolated tenants exist on the local Supabase stack, with the deploy pipeline written as code (the hosted staging + production stack lands in Phase 01.1); a person can sign up through a tenant's public link, log in, stay logged in, recover their password and log out, and the API serves only their tenant's data through an RLS-protected database lane.
**Mode:** mvp
**Depends on**: Nothing (first phase)
**Requirements**: TENANT-01, TENANT-03, TENANT-05, MOD-01, MOD-02, ROLE-01, ROLE-02, ROLE-06, AUTH-01, AUTH-02, AUTH-03, AUTH-04, AUTH-05, AUTH-06
**Success Criteria** (what must be TRUE):

  1. A user who signs up through tenant A's public sign-up link on tenant A's own domain (accepting A's community rules and the platform's terms, recorded with a timestamp) becomes a `member` of tenant A, can log in with e-mail and password, stays logged in after closing and reopening the browser, can recover a forgotten password via e-mail link, and can log out; the sign-up link survives the register -> login round-trip.
  2. After login, `GET /me/bootstrap` returns the user's tenant, role and enabled modules resolved from their membership row (the hostname only selects the public shell; a session whose membership does not belong to the host's tenant gets 403 `TENANT_HOST_MISMATCH`); a member whose membership is set to blocked receives 401/403 on their very next API request without redeploy or re-login.
  3. The automated two-tenant isolation suite (pgTAP + API integration tests) passes: every tenant-owned table carries `tenant_id` with RLS enabled, the API's tenant lane runs under a non-service database role inside a per-request transaction, no list or detail endpoint returns another tenant's rows, and routes of a module disabled for the tenant return 404.
  4. The monorepo has a kernel package, a feature-module package template and lint/dependency rules that fail the build when a module imports another module's internals; the delivery pipeline exists as code (Cloud Run image for API + worker, `ci.yml` mirroring the local exit gate, `deploy-api.yml` with staging on PR and a gated production job, `docs/DEPLOY.md` listing every secret) and is validated locally (YAML, grep assertions, Docker build/run). Running it against real accounts is Phase 01.1.

**Plans**: 9/9 plans executed

Plans:
**Wave 1**

- [x] 01-01-PLAN.md — Walking skeleton: toolchain + @rede-social monorepo scaffold (all packages except `apps/web`); tracer JWT → JWKS auth → membership → RLS tenant lane → `GET /v1/me/bootstrap`; `tenant_domains` + `GET /v1/public/tenants/by-host` + host/membership match (403 `TENANT_HOST_MISMATCH`) + seeded tenant hosts (D-20/D-23/D-24)

**Wave 2** *(blocked on Wave 1 completion)*

- [x] 01-02-PLAN.md — `@rede-social/web` scaffold + browser login/logout slice: host → tenant resolution in proxy.ts (tenant / platform / generic hosts, D-20/D-21), `@supabase/ssr` session, pt-BR catalog, `/entrar` (tenant name from the host, D-22), `/inicio`, "Sair", Playwright on iPhone 14 against `rede-demo.localhost`
- [x] 01-03-PLAN.md — Supavisor/PgBouncer lane spike + LOCAL-settings guard + fallback doc; `platform_admins`, chat/notification stubs, SCHEMA-CONVENTIONS.md
- [x] 01-09-PLAN.md — Pipeline as code: Dockerfile (API + worker), ci.yml, deploy-api.yml (staging on PR, gated prod on main), seed-prod, keep-alive, DEPLOY.md

**Wave 3** *(blocked on Wave 2 completion)*

- [x] 01-04-PLAN.md — Sign-up slice: `https://{tenant-domain}/cadastro` (slug from the host) + `/cadastro/{slug}` on generic hosts (D-22), two consents → `consent_records`, `POST /v1/public/signup/:slug` (admin lane, duplicate 409), legal texts
- [x] 01-05-PLAN.md — Password recovery (origin-derived links, Mailpit e2e, `/auth/confirm` guard), blocked-member contract (403 on next request, "acesso suspenso") and host-mismatch screen ("Este endereço não pertence à sua comunidade.", D-23)

**Wave 4** *(blocked on Wave 3 completion)*

- [x] 01-06-PLAN.md — Module registry, `tenant_modules`, flags cache, `requireModule`/`requireRole`/`requireSuperAdmin` (platform sessions only off tenant hosts, D-23), bootstrap modules + permissions, platform-host `/inicio` for the super_admin (D-21), seed per D-17 (hosts kept)

**Wave 5** *(blocked on Wave 4 completion)*

- [x] 01-07-PLAN.md — `@rede-social/module-example` (D-19): table + guarded routes + typed event + transactional pg-boss job + worker role + widget on `/inicio`

**Wave 6** *(blocked on Wave 5 completion)*

- [x] 01-08-PLAN.md — Two-tenant isolation suite (pgTAP + API, incl. `tenant_domains` and "session of A on B's host → 403 `TENANT_HOST_MISMATCH`"), boundary negative fixture, [BLOCKING] clean `supabase db reset` + full suite

**Research needed**: Supavisor transaction pooling with `set_config(..., true)` + `SET LOCAL ROLE authenticated` (verify with a spike before schema freeze; fallback is a per-request Supabase client with the user JWT); dedicated `api_user` role grants; pg-boss transactional enqueue with Drizzle; Supabase asymmetric signing keys + `@supabase/ssr` cookie flow in Next 16 `proxy.ts`; TypeScript 7 tooling at repo bootstrap.
**Notes**: Auth routes in this phase are functional-minimal (plain forms); their visual port to the prototype's design lands in Phase 2 with the shared UI package. Chat and notification table stubs and the "schema conventions" doc are Foundation deliverables so later modules are reviewed against V2-safe shapes. Tenants are seeded by script/migration until the platform panel exists in Phase 2. Each tenant is served on its own custom domain (`tenant_domains`, host -> tenant lookup in `proxy.ts`); the platform domain hosts the platform's `super_admin`; the seed tenants use platform-owned hostnames so staging/production smoke tests run on real tenant domains.

### Phase 01.1: Cloud Provisioning & First Release (INSERTED)

**Goal**: The Phase 1 codebase runs on a deployed staging + production stack: the accounts exist, the pipeline written in Phase 1 is wired to them, and a push to `main` deploys the web app to Vercel and the API + worker to Cloud Run through GitHub Actions with separate preview/staging and production environments (two Supabase projects, migrations applied only by CI).
**Mode:** mvp
**Depends on**: Phase 1 (plans 01-08 and 01-09). Does NOT block Phases 2-8, which are developed against the local stack; run this phase as soon as the GitHub, Supabase, GCP, Vercel and Resend accounts and DNS control exist.
**Requirements**: PWA-04 (plus hosted evidence for TENANT-03 and AUTH-03: the staging Supavisor transaction-pooler spike and a real recovery e-mail through Resend)
**Success Criteria** (what must be TRUE):

  1. The account shape for D-11/D-12 is decided and recorded in `docs/DEPLOY.md`; the repository exists under `n1-tecnologia` with `main` protected and `staging`/`production` environments; two Supabase projects (`rede-social-staging`, `rede-social-prod`) exist and their credentials are GitHub environment secrets.
  2. GCP (Cloud Run prerequisites, Artifact Registry, Secret Manager, WIF), Vercel (project, Git integration, env vars, platform domain + two seed tenant domains) and Resend (domain + API key) are provisioned; per-remote Supabase auth/SMTP config with per-host redirect allow-lists is committed; DNS records exist.
  3. The first pull request produces a Vercel Preview and a staging deploy; the staging Supavisor spike passes (the authoritative transaction-pooler proof for TENANT-03); a remote Playwright smoke passes on the Preview URL; the merge to `main` goes through the production approval, the one-time production seed runs, and a real recovery e-mail arrives through Resend.

**Plans**: 3 plans (all `autonomous: false` — every plan stops for account decisions, CLI logins, tokens, DNS records or the production approval)

Plans:
**Wave 1**

- [ ] 01.1-01-PLAN.md — Account decisions (GitHub plan, Vercel team, GCP, Supabase org, DNS) + provision GitHub repo/`main`/environments and the two Supabase projects

**Wave 2** *(blocked on Wave 1 completion)*

- [ ] 01.1-02-PLAN.md — Provision GCP (WIF, Artifact Registry, Secret Manager), Vercel project/env + platform domain + two seed tenant domains, per-host auth allow-lists, Resend SMTP, Phase 2 custom-domain runbook; DNS (three CNAMEs) + ES256 key checkpoint

**Wave 3** *(blocked on Wave 2 completion)*

- [ ] 01.1-03-PLAN.md — First PR → Preview + staging, staging Supavisor spike, remote smoke (Preview keeps the slug/cookie fallback), merge → production approval, seed-prod, production smokes on the seed tenant host (member) and the platform host (super_admin), real e-mail check

**Notes**: These three plans were originally Phase 1 waves 7-9 (01-10, 01-11, 01-12). They were split out on 2026-09-14 because the accounts did not exist yet and every other phase can be built locally; the plan bodies are unchanged apart from renumbering. Until this phase runs, the local Supavisor's refusal of `api_user` means TENANT-03's transaction-pooler proof rests on the direct-port spike from plan 01-03 only.

### Phase 2: Tenant Shell, Branding & Platform Panel

**Goal**: Members open their organization's own domain and see its branded, installable app on phone and desktop, branded already on the login page; Rede Social can provision a tenant end-to-end (branding, modules, custom domain, first admin) from the platform panel on the platform domain without touching the database.
**Mode:** mvp
**Depends on**: Phase 1
**Requirements**: TENANT-02, TENANT-06, TENANT-07, MOD-04, ROLE-03, ROLE-04, ROLE-05, UI-01, UI-03, UI-04, PWA-01, PWA-03
**Success Criteria** (what must be TRUE):

  1. After login, a member of tenant A sees A's logo, colors, favicon and display name server-rendered in the whole app shell (top bar, bottom navigation, theme-color) with no default-brand flash, on a phone and in a real desktop layout; a member of tenant B logging in on B's domain sees only B's brand, and the login page of each domain already carries that tenant's brand before authentication (verified by the two-tenant smoke test and a build-output check that no authenticated route is static).
  2. `super_admin` can create a tenant in the platform panel (name, slug, initial branding, enabled modules, first `admin_tenant` invited by e-mail), list all tenants with status, open any tenant's settings, toggle a module, and attach a custom domain (registered with the hosting provider and the auth redirect allow-list automatically, with the DNS records to create and the verification status shown); the module change appears in that tenant's navigation and its API routes (404 when disabled) without a redeploy.
  3. The prototype's shared primitives (Button, IconButton, Avatar, Badge, BottomSheet, ConfirmDialog, EmptyState, Input, Skeleton, Tabs, Toast, TopBar, BottomNav, PullToRefresh, SafeAreaWrapper) and design tokens live in the kernel shared-UI package; hardcoded brand hex literals, "Igor Alves" strings and `lib/nav.ts` are replaced by tenant theme variables, tenant display name and registry-driven navigation; the platform-panel screens (which the prototype lacks) are designed in the prototype's language and reviewed with the design team.
  4. The app is installable as a PWA (manifest + service worker) and runs in standalone mode on iOS and Android; password-recovery and confirmation e-mails show the tenant's display name and logo; every shell and auth string is pt-BR and comes from a central message catalog.

**Plans**: 20/20 plans executed (16 executed + 4 gap-closure)
**Wave 1**

- [x] 02-01-PLAN.md
- [x] 02-02-PLAN.md

**Wave 2** *(blocked on Wave 1 completion)*

- [x] 02-03-PLAN.md
- [x] 02-04-PLAN.md

**Wave 3** *(blocked on Wave 2 completion)*

- [x] 02-05-PLAN.md

**Wave 4** *(blocked on Wave 3 completion)*

- [x] 02-06-PLAN.md
- [x] 02-07-PLAN.md
- [x] 02-08-PLAN.md
- [x] 02-09-PLAN.md
- [x] 02-12-PLAN.md

**Wave 5** *(blocked on Wave 4 completion)*

- [x] 02-10-PLAN.md
- [x] 02-11-PLAN.md
- [x] 02-13-PLAN.md
- [x] 02-15-PLAN.md

**Wave 6** *(blocked on Wave 5 completion)*

- [x] 02-14-PLAN.md

**Wave 7** *(blocked on Wave 6 completion)*

- [x] 02-16-PLAN.md

**Wave 8** *(blocked on Wave 7 completion)*

- [x] 02-17-PLAN.md — gap closure (wave 8): CR-01 domain poller re-arms / expires on the provider-error path (fake `provider-fails-once` + checkDomain fix + integration proof); WR-01 last_error cleared after a successful verified re-run
- [x] 02-18-PLAN.md — gap closure (wave 8): WR-05 bootstrap membership scoped by tenant (membershipOfRecord), WR-06 2 s timeout on the by-host lookup, WR-07 upload hook error boundary (+ happy-dom / Testing Library in apps/web)

**Wave 9** *(blocked on Wave 8 completion)*

- [x] 02-19-PLAN.md — gap closure (wave 9): WR-02/WR-03/WR-04 invite refusals (identityConflict pre-check, reasons email_in_use / user_in_other_tenant, create-time adminEmail check, recovery-link resend fallback, last_error 'invite:<reason>')

**Wave 10** *(blocked on Wave 9 completion)*

- [x] 02-20-PLAN.md — gap closure (wave 10): panel surfaces + catalog for the refusals, two e2e proofs, and the phase exit gate (affected suites + full `pnpm verify`) recorded

**UI hint**: yes
**Research needed**: Vercel Domains REST API + verification flow for customer-owned domains (add domain, read DNS/verification records, poll status) and Supabase redirect allow-list updates per domain; `@serwist/turbopack` service-worker setup under Next 16.3; branded auth e-mails on Supabase (per-project templates vs Send Email hook) - decide here; the rest (Tailwind `@theme inline`, dynamic manifest route handlers, `force-dynamic` segments) is well documented and needs a review gate, not research.
**Notes**: Establishes the UI-SPEC review pattern for prototype-less screens that Phases 4-8 reuse (admin composers, stories viewer, support inbox, admin panel, moderation). Per-tenant manifest/icons are served from `no-store` route handlers; the iOS "Adicionar a Tela de Inicio" hint component is built here but only wired to push in Phase 7.

### Phase 3: Media Pipeline & Member Profiles

**Goal**: Members have a profile with photo, name and bio and can find each other inside their tenant; the platform accepts images, files and phone video safely under tenant scope through a single upload broker that every later module reuses.
**Mode:** mvp
**Depends on**: Phase 2
**Requirements**: TENANT-04, MEDIA-01, MEDIA-02, MEDIA-03, PROF-01, PROF-02, PROF-03
**Success Criteria** (what must be TRUE):

  1. Member can upload a profile photo from a phone (browser -> Supabase Storage directly through a signed upload URL brokered by the API; bytes never transit Cloud Run), edit their display name and bio, and see the photo served through a signed, tenant-checked URL in display sizes produced by the worker.
  2. Member can open another member's profile and browse a paginated, name-searchable member directory that only ever lists members of their own tenant.
  3. Uploading a file over the size cap (Supabase Free plan: 50 MB) or with a disallowed type is rejected with a clear message at confirmation time (magic-byte and size validation); valid images are resized/compressed into display sizes within seconds and the original limits are enforced per kind.
  4. `admin_tenant` can upload a phone-recorded video (including iPhone HEVC) that is transcoded by the chosen streaming vendor and plays back as HLS with a thumbnail on iOS Safari and Android Chrome, showing a "processando" placeholder until ready; the isolation suite proves a tenant-B session cannot obtain a signed URL for a tenant-A object.

**Plans**: 8/8 plans executed

Plans:
**Wave 1**

- [x] 03-01-PLAN.md — Media broker keystone: `media_assets`, the private `media` bucket, signed direct upload, worker WebP variants and the zero-DB-read 302 serving endpoint (wave 1)

**Wave 2** *(blocked on Wave 1 completion)*

- [x] 03-02-PLAN.md — Member profile: `member_profiles` keyed by membership with its trigger, backfill and search indexes; own-profile read/write; a real `bootstrap.membership.profile` (wave 2)

**Wave 3** *(blocked on Wave 2 completion)*

- [x] 03-03-PLAN.md — Member directory API: accent-insensitive keyset search, D-47 staff-hidden filters, and the other-member profile route (wave 3)
- [x] 03-04-PLAN.md — Profile screens: `/perfil`, `/perfil/editar`, the generalised upload hook with TUS and the silent HEIC re-encode, `MediaImage` (wave 3)

**Wave 4** *(blocked on Wave 3 completion)*

- [x] 03-05-PLAN.md — Directory screens `/membros` and `/membros/[membershipId]`, plus the D-02 first-access nudge card on `/inicio` (wave 4)

**Wave 5** *(blocked on Wave 4 completion)*

- [x] 03-06-PLAN.md — Video ingest: the `VideoProvider` seam with a Mux adapter and a local fake, the signature-verified webhook and the idempotent event job (wave 5)

**Wave 6** *(blocked on Wave 5 completion)*

- [x] 03-07-PLAN.md — Signed playback tokens, the `admin_tenant` media screen `/configuracoes/midia` and the three-state `VideoPlayer` (wave 6)

**Wave 7** *(blocked on Wave 6 completion)*

- [x] 03-08-PLAN.md — Orphan sweeper, the extended two-tenant isolation suite, the phase smoke and the `pnpm verify` exit gate (wave 7)

**UI hint**: yes
**Research needed**: Video vendor choice (Mux vs Cloudflare Stream) with pricing verified at phase start (and whether the pilot can defer video if budget is tight); TUS resumable uploads on mobile Safari over throttled networks; Supabase signed-URL semantics without native transforms on the Free plan (worker-produced variants); direct-upload + webhook -> `media.assets.status='ready'` flow.
**Notes**: Video has no content consumer until Phase 4, so verification uses the admin upload flow plus a playback check; keep it in this phase so the whole broker (images, files, video) is one contract. `media.assets` carries tenant, owner, purpose, status, provider, dimensions; private buckets use tenant-prefixed paths with `storage.objects` policies.

### Phase 4: Feed

**Goal**: `admin_tenant` publishes rich posts from a phone and members consume and interact with them in the branded feed; this phase fixes the content conventions (likes/comments shape, one-level replies, keyset pagination, after-commit domain events, share deep links) every later module copies.
**Mode:** mvp
**Depends on**: Phase 3
**Requirements**: FEED-01, FEED-02, FEED-03, FEED-04, FEED-05, FEED-06, FEED-07, FEED-08, MEDIA-04, MOD-03, UI-02
**Success Criteria** (what must be TRUE):

  1. `admin_tenant` can create a post from a phone with text plus any combination of multiple images (swipeable carousel), one video (HLS player), a link preview or YouTube/Vimeo embed unfurled server-side at create time with an SSRF guard and cached on the post, and file attachments (PDF etc.); can edit it (shown as "editado") and soft-delete it.
  2. Member sees the tenant's posts newest first with cursor pagination, infinite scroll and pull-to-refresh; can like/unlike a post (idempotent toggle, incl. double-tap) and see the count, comment, reply one level (a deeper reply is rejected by a DB constraint), and like/unlike comments and replies, using the prototype's ported PostCard / CommentSheet interactions.
  3. Member can share a post through the native share sheet (copy link on desktop); opening the internal deep link while logged out routes through login and lands on the post; a member of another tenant gets 404.
  4. Post, like and comment actions emit typed domain events (`post.published`, `post.liked`, `comment.created`, ...) on the kernel bus after commit, received by a test subscriber; posts/communities/stories carry a generic `author_user_id` and a per-tenant posting policy so member posting in V2 is a permission flip; feed pages execute a bounded number of queries (no N+1, keyset cursors) checked in CI.

**Plans**: 10/10 plans executed
**UI hint**: yes
**Research needed**: None beyond the conventions doc; acceptance checks (`EXPLAIN`, query count, depth trigger) cover the risks. SSRF-safe unfurl (deny private ranges, follow-redirect limits, timeouts) is implementation detail for the worker job.
**Notes**: `feed.comments` reserves a `story_id` slot and `feed.likes` uses nullable FKs + partial unique indexes so Phase 5 reuses them. Counters are trigger-maintained. The admin composer is the first prototype-less screen designed under the Phase 2 UI-SPEC pattern (ADMIN-04 is verified across all composers in Phase 8).

Plans:
**Wave 1**

- [x] 04-01-PLAN.md — Tracer: `@rede-social/module-feed` + `feed_posts` + keyset `GET /v1/feed` + permission-guarded create + `post.published` + the D-55 home slot

**Wave 2** *(blocked on Wave 1 completion)*

- [x] 04-02-PLAN.md — Kernel UI primitives (`InfiniteScroll`, `DoubleTapHeart`, the `--color-like` token) + the D-33 mockup gate for the six `[designed]` surfaces
- [x] 04-03-PLAN.md — Likes, comments and one-level replies: nullable-FK likes, the declarative depth constraint, counter triggers, the six domain events

**Wave 3** *(blocked on Wave 2 completion)*

- [x] 04-04-PLAN.md — Post media composition: `feed_post_media`, gallery XOR video as a DB constraint, attachments, the carousel and the attachment row

**Wave 4** *(blocked on Wave 3 completion)*

- [x] 04-05-PLAN.md — MEDIA-04: the connector-pinned SSRF guard, the unfurl worker job, the per-tenant preview cache and the no-iframe preview card *(carries the package-legitimacy checkpoint)*

**Wave 5** *(blocked on Wave 4 completion)*

- [x] 04-06-PLAN.md — Feed interactions: infinite scroll, pull-to-refresh, the meta row, the optimistic like and the double-tap

**Wave 6** *(blocked on Wave 5 completion)*

- [x] 04-07-PLAN.md — Comments UI: one `CommentsList` in two containers, per-root reply expansion, the removed-author row

**Wave 7** *(blocked on Wave 6 completion)*

- [x] 04-08-PLAN.md — FEED-07: the `/post/[postId]` share target, the server-derived share URL and the one-screen 404 collapse

**Wave 8** *(blocked on Wave 7 completion)*

- [x] 04-09-PLAN.md — FEED-01/FEED-03: the full-screen composer and edit screen, the create control, `PATCH`/`DELETE` and the overflow menu

**Wave 9** *(blocked on Wave 8 completion)*

- [x] 04-10-PLAN.md — D-19: remove `@rede-social/module-example`, the forward-only drop migration, the phase-4 smoke witness and the `pnpm verify` exit gate

### Phase 5: Communities & Stories

**Goal**: `admin_tenant` organizes content into communities and broadcasts 24 h stories; members browse communities with their posts and pinned stories, and watch stories in a full-screen viewer with the complete gesture set.
**Depends on**: Phase 4
**Requirements**: COMM-01, COMM-02, COMM-03, COMM-04, STORY-01, STORY-02, STORY-03, STORY-04, STORY-05
**Success Criteria** (what must be TRUE):

  1. `admin_tenant` can create, edit and archive communities (name, description, cover image) and post directly into a community from its page; the main feed shows tenant-wide posts plus posts from communities the member can see, and every member sees every community in V1 while a `community_members` table already exists.
  2. Member can browse the community list (cover, name, description, post count) and open a community to see its posts and its pinned stories.
  3. `admin_tenant` can publish a story (image or video up to ~60 s via the streaming vendor, optional caption) from a phone; members see active stories in a horizontally scrollable strip and a full-screen viewer with progress bars, auto-advance, tap-to-navigate and hold-to-pause.
  4. A story leaves the strip 24 h after publishing (hidden by `expires_at`, record retained); a story pinned to one or more communities stays visible on those community pages after expiry until unpinned.
  5. Member can like a story and comment on it; attempts to like or reply to a story comment are rejected by the API and the DB.

**Plans**: 8/8 executed + 4 gap-closure plans (05-09..05-12) planned from `05-VERIFICATION.md`
**UI hint**: yes
**Research needed**: None (conventional CRUD; stories viewer reuses the prototype's reels pager gesture model). Requires the design team's answer on the community "highlights" circles as the pinned-stories UI and a viewer spec (PROTOTYPE.md open question 1).
**Notes**: Posts scoped via `community_id`; feed query = tenant-wide OR visible community. Stories strip query is `expires_at > now()`, no cron. Admin story history view is included so expired stories remain reachable to the admin. Research falsified D-73's index claim: the merged feed needs a third, non-partial `(tenant_id, created_at desc, id desc)` index (05-03), and `expires_at` cannot be a generated column (05-05).

Plans:

**Wave 1**

- [x] 05-01-PLAN.md — Tracer: `@rede-social/module-communities` + `communities`/`community_members` + keyset `GET /v1/communities` + permission-guarded create + the `Comunidades` tab and the `/comunidades` list
- [x] 05-02-PLAN.md — The D-33/UI-04 design gate: sketch 003 for the five prototype-less surfaces, plus UI-D-46's vocabulary amendment across ten shipped catalog rows

**Wave 2** *(blocked on Wave 1)*

- [x] 05-03-PLAN.md — Feed × communities: the third index, the D-73 merged predicate with its D-74 module-flag fallback, D-71's "em {Comunidade}" label and D-72's "Publicar em" picker (COMM-04)

**Wave 3** *(blocked on Wave 2)*

- [x] 05-04-PLAN.md — COMM-01/COMM-03: the community page, the cover-less brand gradient, the create/edit/archive form, archive-as-write-gate and the trigger-owned `post_count`/`last_activity_at`

**Wave 4** *(blocked on Wave 3)*

- [x] 05-05-PLAN.md — STORY-01/STORY-03: `@rede-social/module-stories`, `stories` with its `expires_at` predicate, the order-5 strip home slot and the `/stories/publicar` flow

**Wave 5** *(blocked on Wave 4)*

- [x] 05-06-PLAN.md — STORY-02: the rAF clock, the pointer pager, progress bars, hold-to-pause, the autoplay-blocked branch and story likes

**Wave 6** *(blocked on Wave 5)*

- [x] 05-07-PLAN.md — STORY-05: the declarative `target_kind` constraint pair, the Pitfall-1 CHECK fix, and story comments in the flat `CommentsList` variant

**Wave 7** *(blocked on Wave 6)*

- [x] 05-08-PLAN.md — STORY-04: `story_community_pins`, the community Destaques row, the "Seus stories" history with pin/unpin and delete, and the phase exit gate

**Wave 8** *(gap closure — the two FAILED truths of `05-VERIFICATION.md`)*

- [x] 05-09-PLAN.md — GAP 1 / COMM-01: resolve the community cover asset inside `withTenantTx`, one bare 404 with no existence oracle, the closed `cover_invalid` code, and the cross-tenant integration case with its positive control
- [x] 05-10-PLAN.md — GAP 2 image half / STORY-02: stop the `MediaImage` ↔ `StoryViewer` render loop at both ends, report the empty variant ladder (CR-03), take the badge and retry out of the gesture stage (CR-04), and render the real media under the viewer in a test

**Wave 9** *(blocked on Wave 8)*

- [x] 05-11-PLAN.md — GAP 2 video half / STORY-02: attach `StoryVideo`'s listeners to the late-mounting `mux-player`, prove a video segment advances inside the real viewer, and put the three `/stories` routes inside the static-route gate

**Wave 10** *(blocked on Wave 9)*

- [x] 05-12-PLAN.md — The verification debt: the 14 flagged prohibitions, the 5 backstop claims and the 4 device checks assembled with evidence, plus the `mode: mvp` / User-Story goal decision

### Phase 05.1: Community Authoring Entry Points (INSERTED)

**Goal**: Close the authoring routes Phase 5 built but left unreachable. Every community and story action an `admin_tenant` is permitted to take must have a control on a screen they can get to — no URL typing, no memorised UUIDs — and a story must be creatable from inside a community so it is born attached to it.
**Depends on**: Phase 5 (communities, stories, `story_community_pins`, the `/criar?comunidade=` precedent)
**Requirements**: COMM-01 (reachability half), STORY-04 (authoring half) — both re-opened by Phase 5 UAT
**Success Criteria** (what must be TRUE):

  1. An `admin_tenant` with at least one existing community can reach the create-community form from `/comunidades` on a phone. Today the CTA is built at `CommunitiesList.tsx:153` but rendered only at line 190, inside the zero-communities `EmptyState`; the non-empty branch (line 193+) never renders it, so `/comunidades/nova` is reachable only by typing the URL.
  2. An `admin_tenant` can find an archived community and reactivate it without knowing its id. `listCommunities` filters `status = 'active'` (`packages/modules/communities/server/service.ts:137`), so an archived community leaves the list entirely, and the only reactivate control sits at the bottom of that community's own edit form (`CommunityForm.tsx:458-470`). Tester's suggested shape: keep archived communities in the list behind an "Arquivada" tag or filter.
  3. An `admin_tenant` viewing a community can publish a story from that screen, and the published story is attached to that community without a second editorial step. Follow the shipped post precedent — the community page already passes `createHref={`/criar?comunidade=${community.id}`}` (`comunidades/[communityId]/page.tsx:243`) so a POST is already born attached.
  4. The attachment is written in the same transaction as the story, not as a follow-up pin the admin could forget or half-apply.
  5. The story composer ITSELF asks. Publishing from `/stories/publicar` with no community context, the admin states up front whether the story goes to a community or to none — the choice is part of composing, not a step they discover afterwards in `/stories/meus`. "No community" stays a first-class answer: a tenant-wide story is the V1 default and must not become harder to publish than a community one.

**Plans**: 5/5 plans executed
**UI hint**: yes — three surfaces change (`/comunidades` list, the community page, the story composer); the design system and the existing components cover all three.
**Research needed**: None. Every mechanism already exists; this phase is wiring, not invention.
**Notes**: Criteria 3 and 5 are ONE mechanism, not two — plan them together. Criterion 5 puts a community selector in the composer; criterion 3 is that same selector arriving PRE-FILLED when the admin came from a community page (the `?comunidade=` param seeds it). Building 3 as its own context-only path would leave the composer's own flow unanswered and invent a second way to attach a story. NO SCHEMA CHANGE. `story_community_pins` (`packages/modules/stories/db/schema.ts:152`) is already many-to-many, so creating the story and its pin together satisfies criterion 3 additively — the post-hoc pin flow from `/stories/meus` (`PinStorySheet`) stays exactly as shipped and remains the way to attach a story to ADDITIONAL communities. Criteria 1 and 2 are the same defect shape twice: a working route with nothing linking to it. Source: Phase 5 UAT, 2026-09-24, all three user-reported — criterion 2 is carried from `05-UAT.md` "## Deferred Follow-Ups"; criteria 1 and 3 were reported directly. The user asked that this ship before Phase 6.

Plans:

**Wave 1**

- [x] 05.1-01-PLAN.md — Tracer: a story born attached to a community at `POST /v1/stories` (optional `communityId`, pin written in the same transaction, manage-guarded), the Wave 0 `VIDEO_PROVIDER` pin, and the reset-consent checkpoint

**Wave 2** *(blocked on Wave 1)*

- [x] 05.1-02-PLAN.md — `GET /v1/communities?status=archived`: manager-only (403 otherwise), `updated_at desc, id desc` keyset, no schema change, budget + pgTAP evidence
- [x] 05.1-04-PLAN.md — The story composer asks: `?comunidade=` resolved on the server, the "Publicar em" row and sheet, origin-aware landings, the archived-race refusal

**Wave 3** *(blocked on Wave 2)*

- [x] 05.1-03-PLAN.md — `/comunidades`: title-row "Criar comunidade", manager-only `Ativas`/`Arquivadas` chips, the `Arquivada` pill on archived cards

**Wave 4** *(blocked on Wave 3)*

- [x] 05.1-05-PLAN.md — The community page: one-tap `Reativar`, the Destaques `+` into the composer, the catalog pins, the three UAT replays in a browser and the phase gate

### Phase 05.2: Story Highlights (INSERTED)

**Goal**: Stories work like Instagram's. Início shows ONE circle with all active stories and, beside it, one circle per highlight; a community page shows only its highlights. An `admin_tenant` curates named highlights and adds each story to a specific one. This replaces today's loose "pin a story to a community" model, which Phase 05.1 just wired into the composer.
**Depends on**: Phase 05.1 (`story_community_pins`, the born-attached publish, the composer's "Publicar em" row, `PinStorySheet`)
**Requirements**: HIGHLIGHT-01..HIGHLIGHT-06, STORY-04 (re-delivered through highlights)
**Success Criteria** (what must be TRUE):

  1. An `admin_tenant` creates, renames, re-covers, reorders and deletes named highlights (title + cover) on Início and on any community, and adds or removes a story from a SPECIFIC highlight. Stories kept in a highlight stay viewable after the 24 h window.
  2. **Início:** ONE circle holds all of the tenant's active (< 24 h) stories and plays them in sequence in the existing viewer; the Início highlights sit beside it in the same row, one circle each, each opening only its own stories. This deliberately REVERSES D-78 ("one circle per active story, never grouped", `packages/modules/stories/ui/StoriesStrip.tsx:18`).
  3. **Community page:** NO active-stories circle, only that community's highlights, one circle each.
  4. Loose pinning is REFACTORED into highlights, not kept alongside them: `story_community_pins`, the `/stories/meus` `PinStorySheet` and 05.1's born-attached publish become "add to highlight"; publishing from a community asks for one of that community's highlights. Every existing pin is migrated without loss (proposed default: one "Destaques" highlight per community that has pins).
  5. Highlight tables carry `tenant_id` with RLS, covered by pgTAP cross-tenant negative tests; the migration that rewrites the pin model is planned and reviewed explicitly.

**UI hint**: yes — highlight circles on Início and on the community page, create/edit highlight sheet, "add to highlight" sheet.
**Research needed**: Yes — the migration from `story_community_pins`, and the Instagram grouped-viewer behaviour (resume from the first unseen story).
**Notes**: Publishing is still admin-only in this phase; member authoring arrives in Phases 9/10 (post-MVP) and must fit this model, not reshape it. Open questions for discuss-phase: (a) can one story sit in several highlights (Instagram: yes); (b) cover = uploaded image or a frame of one of its stories; (c) where the admin's publish door lives once the own-circle (D-80) becomes the grouped circle; (d) how the grouped circle shows seen vs unseen (V2-CONT-05 "seen/unseen ring" may need pulling in). There is NO feed-level pin today, so the Início half is new. Source: user requests 2026-09-25; 05.2 was split into 05.2-05.5 the same day for vertical, independently shippable slices, and later that day the MVP cut made Reels 05.3 and moved the two "Rede social" phases to 9-10.

**Plans**: 12/12 plans executed

Plans:

**Wave 1**

- [x] 05.2-01-PLAN.md — Tracer: highlights at the API end to end (two tables, migration file 1 with the pin backfill and its no-loss guard, live replay after a backup), the reset consent, pgTAP 120, two-tenant isolation and the seeded highlights
- [x] 05.2-02-PLAN.md — The D-33 design gate: sketch 004 for the seven prototype-less surfaces, shipped `approved: false`

**Wave 2** *(blocked on Wave 1)*

- [x] 05.2-03-PLAN.md — Curation API: the image-only cover decision, rename / re-cover / delete / remove, reorder, the sheet's catalogue and membership reads, `highlightCount`, communities-off, the full event vocabulary

**Wave 3** *(blocked on Wave 2 and the sketch approval)*

- [x] 05.2-04-PLAN.md — Início: one tenant circle (logo + name, oldest → newest) plus Início's highlight circles; the reworked circle and strip

**Wave 4**

- [x] 05.2-05-PLAN.md — The grouped viewer: next circle at a boundary, swipe skips a circle, lazy highlight groups, composite keys, the segment-shown callback

**Wave 5**

- [x] 05.2-06-PLAN.md — The shared highlight sheet (checklist + single-select + title step) and "Destacar" in the viewer

**Wave 6**

- [x] 05.2-07-PLAN.md — "Seus stories" curates highlights; the pin sheet and the web's pin calls are deleted

**Wave 7**

- [x] 05.2-08-PLAN.md — Publishing into a highlight (existing or inline, one write) and the community page's highlight row; the composer's "Destaque" row replaces "Publicar em"

**Wave 8**

- [x] 05.2-09-PLAN.md — The manage screens (`/stories/destaques`, `/comunidades/[id]/destaques`), the edit sheet, reorder, covers, and the admin-only manage and empty-highlight circles

**Wave 9**

- [x] 05.2-10-PLAN.md — Server-side seen state: `story_views`, `POST /v1/stories/views`, the seen ring and resume-at-first-unseen

**Wave 10**

- [x] 05.2-11-PLAN.md — Retire the pin model behind a one-way `checkpoint:decision`: delete the pin API and contract, drop the table (migration file 2), rehearse file 1 → file 2 on an edge fixture

**Wave 11**

- [x] 05.2-12-PLAN.md — Phase gate: the six-step UAT replay in one e2e spec (cross-device seen ring as a second browser context) and the full local suite

### Phase 05.3: Reels (INSERTED)

**Goal**: A full-screen "Reels" tab plays the feed's video posts in a vertical pager, following the design team's print (`.planning/phases/05.3-reels/reels-design.png`) and the prototype's `reference/frontend-design/app/(app)/reels/page.tsx`.
**Depends on**: Phase 4 (feed video posts, their likes and comments)
**Requirements**: REELS-01, REELS-02, REELS-03, REELS-04, REELS-05, REELS-06, REELS-07, REELS-08
**Success Criteria** (what must be TRUE):

  1. A member opens Reels from the bottom navigation and sees video posts only (feed data filtered to `media_kind = 'video'`), full-screen, one per page: swipe up/down changes video, muted by default with a mute toggle, author name, community chip, caption, and a right rail with author avatar, like (with count) and comment (with count, opening the comment sheet).
  2. Likes and comments are the feed's own, not a parallel system: a like in Reels shows on the same post in Início.
  3. Reels shows the videos Início shows: in the MVP these are `admin_tenant` video posts, visible to every member. Member videos (followers only) arrive with the "Rede social" module, which extends Reels in Phase 9; nothing here may assume they exist.

**UI hint**: yes — ported from the prototype's reels page (index pager, not scroll-snap).
**Research needed**: Light — Mux autoplay/mute policy on iOS, and preloading the next video.
**Notes**: Part of the MVP (user decision 2026-09-25): Reels is a new tab that filters the feed to video posts, so it moved ahead of the "Rede social" phases. It was 05.5 and "placed last so it is built once over the final set of video sources"; adding member videos is now Phase 9's job. Open questions for discuss-phase: (a) the prototype's lanes "Para você / Resultados / Bastidores" have no data model — fixed lanes, tags, or communities? (b) whether Reels is its own toggleable module or rides on `feed`; the user's framing ("a new tab that filters the feed by video") points to riding on `feed`. Source: user request 2026-09-25.

**Plans**: 9/9 executed + 1 gap-closure plan (05.3-10) planned from `05.3-VERIFICATION.md`

Plans:

**Wave 1**

- [x] 05.3-01-PLAN.md — Tracer: Reels at the API end to end (the `reels` key and its backfill with a live replay after a backup, `requires: ['feed']` through `effectiveKeys`, the reels manifest package, feed's `?media=video` filter and partial index), the reset consent, pgTAP 130 and every API pin for the seventh key
- [x] 05.3-04-PLAN.md — The D-33 design gate: sketch 005 for the six prototype-less Reels surfaces, the user records the approval

**Wave 2** *(blocked on Wave 1; plan 05 also on the sketch approval)*

- [x] 05.3-02-PLAN.md — The lanes read (`GET /v1/feed/video-communities`) and the REELS-03/04 API battery: equality with Início, isolation b9, one-statement budgets, the lanes EXPLAIN pin
- [x] 05.3-03-PLAN.md — Declarative media chrome in the kernel shell (TopBar hidden, dark BottomNav) and every e2e nav and module-switch pin for the new tab
- [x] 05.3-05-PLAN.md — The props-only pager: `DoubleTapHeart`'s opt-in single tap and slop, windowed ticks, the stage, the playback-error block, gestures, keyboard, wheel and the desktop column

**Wave 3**

- [x] 05.3-06-PLAN.md — The lane tablist, the rail with share, the two-line caption over the veil, compact counts, and `LikeButton`'s over-media tone
- [x] 05.3-07-PLAN.md — `ReelVideo` (muted start, loop, fit, muted-pref opt-outs, refusal fallback), the batched token mint and the web data path

**Wave 4**

- [x] 05.3-08-PLAN.md — The `/reels` route and its host: lanes, paging, sound for the visit, pause sources, token preloading, the feed's like, comments and share, empty/loading/error states, the catalog, the first e2e case

**Wave 5**

- [x] 05.3-09-PLAN.md — The Reels browser battery (lanes, paging, sound, like parity, comments, share, empty state, requires-feed, error states, long-text backstops) and the phase exit gate

**Wave 6** *(gap closure — the FAILED truth 6 of `05.3-VERIFICATION.md`)*

- [x] 05.3-10-PLAN.md — CR-01 / REELS-07: per-post like and comment-count state promoted to `ReelsHost` so a like or comment survives the ±1 mount window, lane changes and the same post in two lanes (remount matrix + e6 swipe-away-and-back step); plus WR-01 (capture-phase release on the pager stack), WR-02 (player keyed on its playback credential) and WR-03 (function replacements in the live region), each with a regression

### Phase 6: Events

**Goal**: `admin_tenant` publishes in-person and online events; members see what is coming, confirm attendance, check in on the day and add events to their calendar; the admin sees who confirmed and who showed up.
**Mode:** mvp
**Depends on**: Phase 4 (content conventions, media covers); independent of Phase 5
**Requirements**: EVENT-01, EVENT-02, EVENT-03, EVENT-04, EVENT-05, EVENT-06
**Success Criteria** (what must be TRUE):

  1. `admin_tenant` can create, edit and cancel an event with title, description, cover image, timezone-aware start/end and either a physical location or an online link, from a phone; members see upcoming and past lists and an event detail rendered in the tenant's timezone.
  2. Member can confirm attendance (going / not going) before the event and see the number of confirmed attendees; on the day, within the check-in window around the start, member can check in, and a check-in without prior RSVP is recorded as a walk-in.
  3. `admin_tenant` can see the attendance list per event with confirmed vs checked-in status.
  4. Member can add an event to their calendar via .ics download and a Google Calendar link.

**Plans**: 9/9 plans executed

Plans:

**Wave 1**

- [x] 06-01-PLAN.md — Tracer: `@rede-social/module-events` with `events` + the role-gated `event_secrets`, wall-clock→UTC create, the Próximos/Passados keysets in the tenant timezone, `bootstrap.tenant.timezone`, the `Eventos` tab, pgTAP 130 + isolation, the seeded events
- [x] 06-02-PLAN.md — The D-33 design gate: a sketch of the six prototype-less surfaces plus the three proto deltas, shipped `approved: false`

**Wave 2** *(blocked on Wave 1; Task 3 blocked on the sketch approval)*

- [x] 06-03-PLAN.md — Detail page + RSVP: `event_attendances`, the `app.event_attendance_guard()` trigger, counts (D-219), `SegmentedControl`, `Vou` / `Não vou`

**Wave 3** *(blocked on Wave 2 and the sketch approval)*

- [x] 06-04-PLAN.md — Admin authoring from a phone: `EventForm` create/edit, `PUT`/`PATCH`, cancel and `Reativar`, `event.updated`/`cancelled`/`reactivated`

**Wave 4**

- [x] 06-05-PLAN.md — In-person check-in: `app.events_check_in` (SECURITY DEFINER, outcomes, guess bound), walk-ins, the ported boarding-pass ticket

**Wave 5**

- [x] 06-06-PLAN.md — Online `Entrar`: `app.events_enter`, the `/eventos/{id}/entrar` route handler and refusal page, calendar-link login continuity, the production-build prefetch proof

**Wave 6**

- [x] 06-07-PLAN.md — `Participantes`: three keyset chips with counts, walk-in tag, the door code and its regeneration

**Wave 7**

- [x] 06-08-PLAN.md — Calendar export (`.ics` + Google link, online location = `/entrar`) and the Início "Próximo evento" card that becomes the check-in door

**Wave 8**

- [x] 06-09-PLAN.md — Tenant timezone everywhere (feed + media pins retired), SCHEMA-CONVENTIONS §(l), the phase witness, `pnpm verify` and the phone UAT

**UI hint**: yes
**Research needed**: None (conventional); confirm the pilot tenant's timezone handling (store UTC + tenant timezone field, render America/Sao_Paulo).
**Notes**: `events.attendances` holds one row per user with `going | not_going | checked_in` transitions (no boolean pairs). `event.published`, `event.rsvp`, `event.cancelled` domain events are emitted here; reminder scheduling and delivery (EVENT-07) are built in Phase 7 once the notification module exists.

### Phase 7: Notifications, Web Push & Chat

**Goal**: Members are reached in real time - a notification bell with live unread count, Web Push in the installed PWA and a live 1:1 support conversation - all fed by domain events over one shared realtime infrastructure (Supabase Broadcast on private topics, ids only, data always through the API).
**Mode:** mvp
**Depends on**: Phase 4, Phase 5, Phase 6 (event producers), Phase 2 (PWA shell and iOS install hint)
**Requirements**: NOTIF-01, NOTIF-02, NOTIF-03, NOTIF-04, EVENT-07, PWA-02, CHAT-01, CHAT-02, CHAT-03, CHAT-04, CHAT-05
**Success Criteria** (what must be TRUE):

  1. Member receives in-app notifications, produced by the worker from domain events, for likes on their comments, comments/replies on their comments, new posts, new events, event reminders (24 h and 1 h before, from a scheduled job, only to members who confirmed) and support replies; the bell's unread count updates in real time without refresh, the list opens the target screen on tap, and mark-as-read works.
  2. Member in the installed PWA can enable Web Push (on iOS the "Adicionar a Tela de Inicio" hint is shown first and the permission prompt is gesture-triggered in standalone mode); push messages carry the tenant's name and icon and open the relevant screen; expired subscriptions (404/410) are removed; delivery goes through a channel abstraction (in-app, push) that later accepts e-mail/WhatsApp adapters.
  3. Member can open their single support conversation and send text messages; `support_tenant` sees an inbox of member conversations ordered by last activity with unread indicators and can open and reply to any of them; new messages appear in real time on both sides in per-conversation sequence order (catch-up after reconnect loses nothing), and the member sees an unread badge on the chat entry when support replied.
  4. Realtime signals reach only their audience: a browser subscribing to another tenant's user topic, another user's conversation topic or the support inbox without the role is rejected by RLS on `realtime.messages` (covered by the isolation suite); payloads carry ids only and the client refetches through the API; blocking a member drops their Realtime access and push subscriptions.

**Plans**: 11/11 executed + 4 gap-closure plans (07-12..07-15) planned from `07-VERIFICATION.md`

Plans:

**Wave 1**

- [x] 07-01-PLAN.md — Tracer: `@rede-social/module-notifications`, the kernel notification-source seam, the reshaped `notifications`, Realtime authorisation (`app.realtime_topic_allowed`, the `realtime.messages` policy, `app.realtime_signal`), the fan-out definer, the feed's `post.published` source, the list with seen/read, real bootstrap counters, pgTAP 150/151 (local reset gated on the developer's consent)
- [x] 07-02-PLAN.md — The D-33 design gate: sketch 007 of the nine prototype-less surfaces plus the two proto deltas, shipped `approved: false`

**Wave 2**

- [x] 07-03-PLAN.md — Live bell: `@supabase/realtime-js@2.116.0` behind a legitimacy checkpoint, the BFF token route, the kernel `RealtimeProvider`/`LiveCountersProvider`, `/v1/me/counters`, the live SC 4 negatives, the app badge

**Wave 3** *(Task 3 blocked on the sketch approval)*

- [x] 07-04-PLAN.md — Content kinds: likes/replies on a member's comments, stories, story comments, keep-and-mark retraction, 90-day prune through the sweeper, deep links with the comment highlight and the expired-story notice

**Wave 4** *(Task 2 blocked on the sketch approval)*

- [x] 07-05-PLAN.md — Event kinds and EVENT-07: published/reactivated sources, in-transaction reminder arming, the `events.reminder` job with fire-time checks, `event.reminder_due`, the backfill script

**Wave 5**

- [x] 07-06-PLAN.md — Push backend: `push_subscriptions`, the push channel on the registry, `notifications.push-send`, the fake/web-push transport seam, VAPID env rules, pgTAP 153

**Wave 6** *(Task 2 blocked on the sketch approval)*

- [x] 07-07-PLAN.md — Push web: the service-worker handlers, the tap-only subscribe flow, the Configurações switch, the soft-ask card, the iOS `InstallHint` push variant, logout unsubscribe

**Wave 7**

- [x] 07-08-PLAN.md — Chat backend: `@rede-social/module-chat`, the seq and signal triggers, participant-aware RLS, lazy support thread, staff reply and inbox, shared read state, dot/count counters, push-only support source, pgTAP 152

**Wave 8** *(Task 2 blocked on the sketch approval)*

- [x] 07-09-PLAN.md — Chat web (member): the re-homed linkifier, bubbles and composer, `/suporte` thread with live append and catch-up, the dot badge

**Wave 9** *(blocked on the sketch approval)*

- [x] 07-10-PLAN.md — Chat web (staff): the inbox, the staff thread with the profile link and read-only states, the desktop split view

**Wave 10**

- [x] 07-11-PLAN.md — Phase gate: the isolation sweep, `phase7-smoke.spec.ts`, DEPLOY.md release steps (VAPID secrets, Realtime private-only, quota), the real-device test plan (blocked until run), `pnpm verify`

**Wave 11** *(gap closure — the FAILED truth 15 of `07-VERIFICATION.md`, the local exit gate; plus the truth 14 ride-along)*

- [x] 07-12-PLAN.md — The e2e harness tells the servers it launches the platform host the specs browse (the gate no longer reads the developer's `apps/web/.env.local`, exports still win), and feed-comments' forced failure targets only the comment-list or replies action
- [x] 07-13-PLAN.md — The desktop feed double tap: the 07-11 signature reproduced, a recorded verdict (leftover like vs product bug) and every FEED-04 case restoring and proving its own like state
- [x] 07-14-PLAN.md — Ride-along C-WR-03: regression tests for the `/notificacoes` load-more vs pull-to-refresh generation guard and the scoped mark-all rollback, red on the pre-fix component

**Wave 12** *(blocked on Wave 11, a T verdict in 07-13 and the developer's reset consent)*

- [x] 07-15-PLAN.md — Web typecheck ordered after web build in turbo (WINDOWS 65), then the full `pnpm verify` exit gate on a consented reset, with deferred-items, WINDOWS 59/64/65 and the STATE blocker recorded from that run

**UI hint**: yes
**Research needed**: Shape and cost of RLS policies on `realtime.messages` (membership join vs claim) and `realtime.send` vs `broadcast_changes` trigger choice; Realtime connection quota sizing on the Free plan; "new post to every member" fan-out strategy (eager rows vs hourly collapse) decided with pilot member count; iOS 16.4+ standalone push gating, Badging API support, push handlers in the Serwist service worker; per-conversation `seq` generation under concurrent inserts and catch-up cursor semantics; private-channel authorization tests for non-participants.
**Notes**: Build order inside the phase: notifications + Realtime provider first (lowest-risk realtime consumer), then push (real-iPhone and Android test plan is a deliverable), then chat reusing topics, worker, push and unread patterns. Chat schema (`conversations` with `kind`, `participants` with `role`/`last_read_at`, `messages` with `seq`) is generic so V2 member-to-member chat is a `kind` value, not a migration; one open support conversation per member enforced by a partial unique index. Notification fan-out is idempotent on `(event_id, user_id)` and never runs inside the producing request. Member-to-member direct messages (CHAT-06), member blocking (CHAT-07) and the follower-scoped notification rules moved to Phase 11 (post-MVP) on 2026-09-25; they reuse this phase's conversations, topics, unread badge and push.

### Phase 8: Moderation, Tenant Admin Panel & Pilot Hardening

**Goal**: `admin_tenant` can run their community from a phone - brand, members and roles, moderation, community rules - with every action taking effect immediately and being logged; the platform passes the pilot go-live gate (isolation, i18n, real-device PWA, module reuse docs).
**Mode:** mvp
**Depends on**: Phase 7 (blocking must revoke Realtime and push); all MVP content modules
**Requirements**: MODER-01, MODER-02, MODER-03, ADMIN-01, ADMIN-02, ADMIN-03, ADMIN-04, MOD-05
**Success Criteria** (what must be TRUE):

  1. `admin_tenant` can delete any comment or reply in their tenant (soft-delete with `deleted_by`, replies and related notifications cascade), block a member (their session is revoked immediately, they cannot log in to the tenant, and cannot re-register with the same e-mail through the sign-up link) and unblock them; every delete/block/unblock appears in an append-only moderation log with actor, target, timestamp and optional reason that the admin can view.
  2. `admin_tenant` can edit the tenant's branding (logo, colors, favicon, display name) with a live preview of the app shell and contrast validation, list and search members, change a member's role (member / support_tenant / admin_tenant), and edit the community rules text shown at sign-up.
  3. Every admin creation flow - post, story, community, event - plus branding, member management and moderation is usable end-to-end from a phone inside the same app (verified on a real device).
  4. Each module package ships a README documenting its public interface (contracts, emitted/consumed events, flag key, kernel dependencies) and one module can be copied into a fresh app that provides only the kernel contracts; the pilot go-live gate passes: full two-tenant isolation suite across every endpoint, storage URL and Realtime topic, pt-BR catalog audit with zero UI literals, and PWA install + push smoke tests on a real iPhone and Android. Per D-344 the full gate runs here, and 08.1's exit gate re-runs the isolation suite with its shared-identity fixture plus a short real-device smoke; the MVP is declared closed there.

**Plans:** 11/12 plans executed (planned 2026-10-02)

Plans:

**Wave 1**

- [x] 08-01-PLAN.md — Tracer: kernel append-only `moderation_log` (insert-only policy, revoked grants, immutability trigger, pgTAP 154), `moderation.manage`, `recordModerationAction` in the caller's transaction, the feed comment delete widened with the reply cascade and `deleted_by_user_id`, `GET /v1/admin/moderation-log`, the moderator control and the Moderação screen
- [x] 08-02-PLAN.md — Inherited test debt (D-348): WINDOWS #71 Marca remount first, then #64, #65, #69, #70 and the never-run `e2e:pwa` triaged, fixed or quarantined with a reason; CI split into static, db, 4-shard e2e and e2e-pwa jobs under 60 minutes

**Wave 2**

- [x] 08-03-PLAN.md — Story comment removal (stories module's own admin path), the full Moderação screen (chips, keyset infinite scroll, states) and removal polish on feed, community post, reel and story

**Wave 3**

- [x] 08-04-PLAN.md — Block and unblock from the Membros admin list (all statuses, search by name or e-mail), D-332 guards under row locks, `membership.blocked` push cleanup and Realtime nudge, D-330/D-331/D-333 proofs

**Wave 4**

- [x] 08-05-PLAN.md — Role changes with the self and last-admin guards (concurrency-proven), the profile admin entry, lost-permission handling

**Wave 5**

- [x] 08-06-PLAN.md — Tenant-lane branding with the platform editor reused unchanged, display name, last write wins
- [x] 08-09-PLAN.md — MOD-05: `packages/reuse-fixture` mounting the events module on the kernel contracts alone, eight READMEs and the README drift test

**Wave 6**

- [x] 08-07-PLAN.md — Rules editor with the change-only version bump and the shared `RulesText` renderer; the Configurações admin group complete

**Wave 7**

- [x] 08-08-PLAN.md — Security hardening (D-346): nonce CSP in `proxy.ts` behind `CSP_MODE`, the report sink, inline YouTube/Vimeo click-to-play, the CORS proof, Phase 2 IN-01..IN-07

**Wave 8**

- [x] 08-10-PLAN.md — Isolation inventory: every API route, storage-minting route, Realtime topic kind and web route handler classified and covered, the phase 8 sweep
- [x] 08-11-PLAN.md — pt-BR audit: Biome `noJsxLiterals`, the attribute-literal rule, every catalog message compiled, the dated audit record

**Wave 9** *(blocked on Waves 1-8; Task 3 is the developer-run go-live)*

- [ ] 08-12-PLAN.md — Phase witness `phase8-smoke.spec.ts`, the consolidated real-device checklist (D-345), the Phase 8 release in DEPLOY.md, the gate report with the LGPD row (D-349), a green `pnpm verify`, then the production release, qa tenant, device pass, CSP flip and CI run

**UI hint**: yes
**Research needed**: None (thin screens over columns that exist since Foundation/Feed; hardening is checklist-driven). Flag LGPD legal review to the user before go-live (research covered mechanics only).
**Notes**: Hardening items without a requirement of their own but expected here: `EXPLAIN` checks on feed/notification/chat queries with a 10k-row seed, Sentry + structured logging with `tenant_id`/`request_id`, Cloud Run config in git (`min-instances=1`, cpu-boost, timeouts), backups/rollback rehearsal, CORS locked to the single origin in production, a11y pass, build-output check for static routes under `(app)`. Moderation of member content (MODER-04) and the reports queue (MODER-05) moved to Phase 11 (post-MVP) on 2026-09-25. Of the hardening items above, only the CORS lock and a real CSP are in scope (D-346); the rest are post-pilot backlog. This phase runs the go-live gate in full; the MVP is declared closed at 08.1's exit gate (D-344).

### Phase 08.1: Multi-Tenant Identity (INSERTED)

**Goal:** One person, one login, many communities. A single Supabase identity (one e-mail, one password) can hold active memberships in several tenants. Signing up on a second tenant with an e-mail that already exists joins that tenant instead of failing with 409. Isolation between tenants stays exactly as strict as it is today.
**Mode:** mvp
**Requirements**: V2-PLAT-07 (promoted into the MVP on 2026-09-30; relaxes the ROLE-02 one-membership constraint)
**Depends on:** Phase 8 (moderation, block and role management act per membership)
**Success Criteria** (what must be TRUE):

  1. `memberships_one_tenant_per_user_v1` is dropped and `(tenant_id, user_id)` stays unique. The same identity can be `member` in tenant A and `admin_tenant` in tenant B, and blocking, role and profile apply per membership. A block in A has no effect in B.
  2. On tenant B's sign-up, an e-mail that already has an identity leads to a "já tem conta — entre para participar" flow. The person confirms with their existing password, records B's two consents, and gets a B membership. The response never reveals which other tenant the e-mail belongs to. An already signed-in visitor can join from B's host the same way.
  3. The auth middleware resolves the tenant of record from the membership that matches the request host. The host still only picks among the user's own memberships: a session with no membership on that host gets `403 TENANT_HOST_MISMATCH`. Bootstrap, the Realtime topic authorization and push subscriptions are all scoped to that membership.
  4. Password recovery and auth e-mails started on tenant B's host carry B's branding and links. The `super_admin` invite flow (02-19 refusal `user_in_other_tenant`) is revisited so it adds a membership instead of refusing.
  5. The two-tenant isolation suite grows a shared-identity fixture. pgTAP and API negative tests prove that a user with memberships in A and B, acting on A's host, can never read or write B's rows, storage objects, Realtime topics or notifications, and the reverse.
  6. 08.1's exit gate re-runs the full two-tenant isolation suite from Phase 8 (route inventory included) with the shared-identity fixture, plus a short real-device smoke on production. This is where the MVP is declared closed (D-344).

**Plans:** 7/8 plans executed (planned 2026-09-30, ahead of Phases 7 and 8; plan 01 opens with a reconcile check against their code)

Plans:

**Wave 1**

- [x] 08.1-01-PLAN.md — Tracer: reconcile with Phases 7/8, drop the one-tenant index, host-first `requireAuth`, `requireIdentity`, `/v1/join` in the admin lane, the shared `/participar` join screen after login on B

**Wave 2** *(blocked on Wave 1 completion)*

- [x] 08.1-02-PLAN.md — "Já tem conta" sign-up join on B's `/cadastro` (D-301, D-302)
- [x] 08.1-05-PLAN.md — Auth e-mails branded by the flow's host, recovery branded by the redirect host (D-315, D-317), shared-password notice (D-312)

**Wave 3** *(blocked on Wave 2 completion)*

- [x] 08.1-03-PLAN.md — "Escolha a comunidade" picker on generic hosts (D-308)
- [x] 08.1-04-PLAN.md — Per-community names, expand step (D-310, D-311, D-313)

**Wave 4** *(blocked on Wave 3 completion)*

- [x] 08.1-06-PLAN.md — Invites to existing identities: tokenless B-branded mail, accept without a password step (D-314, D-316)

**Wave 5** *(blocked on Wave 4 completion)*

- [x] 08.1-07-PLAN.md — Shared-identity isolation suite (pgTAP 160, API, Realtime, push), DEPLOY.md two-release runbook, release-1 gate

**Wave 6** *(blocked on production running release 1)*

- [ ] 08.1-08-PLAN.md — Contract release: drop `app.membership_for_user` and `users.name` (D-318), full exit gate

### Phase 08.2: Loja e Acesso a Comunidades por Compra (INSERTED)

**Goal:** Each tenant can run a store. `admin_tenant` registers products (name, description, image, price), each optionally linked to communities it unlocks. A member opens "Loja" and buys a product through a confirmation pop-up (no payment gateway yet). A community linked to a product is locked for members who have not bought it; a community linked to no product stays open to everyone, as today.
**Requirements**: STORE-01..STORE-21 (written at planning, 2026-10-08); amends COMM-02, COMM-03
**Depends on:** Phase 5 (communities and the unused `community_members` seam), Phase 3 (upload pipeline for the product image), Phase 08.1 (a purchase belongs to one membership, i.e. one tenant, under the shared identity). Priority: runs now, ahead of Phases 9-11 (user decision 2026-10-08).
**Success Criteria** (what must be TRUE):

  1. `super_admin` turns the store on or off per tenant (a `store` module in `tenant_modules`, like every other module). While it is off, the tenant has no "Loja", no product admin, and every community is open exactly as before this phase.
  2. `admin_tenant` can create, edit, archive and list products with name, description, image (through the existing upload pipeline) and a price in BRL (stored as integer cents). A product may be linked to zero, one or several communities, and a community may be linked to zero, one or several products. Communities can still be created with no product. Members never see archived products in the store.
  3. A member reaches "Loja" from navigation, browses the tenant's active products, opens one (image, name, description, price, the communities it unlocks) and taps "Comprar". A confirmation pop-up completes the purchase at once, with no payment step. A product already owned shows "Comprado" and cannot be bought again; a double tap creates one purchase. The purchase is stored as an order shaped for the future gateway (status, amount, currency, provider) that grants an access entitlement; the gateway phase changes only how an order becomes paid.
  4. A community linked to at least one product is locked for a `member` who holds no entitlement to any of its products, including a community that was open until an admin linked it (members who were reading it lose access; the manual grant is the escape hatch). The Comunidades list shows it with a padlock tag. Its page shows only its newest post, read-only: no like, comment, share or any other interaction. The remaining posts appear as locked placeholders that show there is more content without exposing it (their text, media and comments never leave the server). A section at the top of the page leads to the store: with one buyable product it opens that product; with several it opens a pop-up listing them, and the chosen one opens; with no buyable product left (all archived) the section is not shown. A community with no product is open to every member. `admin_tenant` and `support_tenant` always see every community in full.
  5. Archiving a product never removes access already bought. A community whose product is archived shows a tag saying so.
  6. `admin_tenant` sees who bought each product, can revoke a member's access, and can grant a product's access to any member of their own tenant by hand (recorded so it can be told apart from a purchase).
  7. The gate is enforced server-side (API plus RLS, defense in depth) on every consumer of a locked community's content: the community page, community highlights, share links and notifications, and every interaction endpoint (like, comment, share) on its posts, the newest one included. A locked community's posts do not appear at all in Início or in Reels (no teaser, no lane). Hiding it in the UI is never enough.
  8. The two-tenant isolation suite covers the new tables, routes and the gate: no product, order or entitlement crosses tenants, an admin can grant access only to members of their own tenant, and an identity that bought product P in tenant A gains nothing in tenant B (08.1's shared-identity fixture).

**Plans:** 12/12 plans complete

Plans:

**Wave 1**

- [x] 08.2-01-PLAN.md — Tracer (API): the `store` module, the kernel gate seam and the store tables; an admin links a product to a community and a member sees only its newest post until buying it
- [x] 08.2-02-PLAN.md — Sketch 008: the seven prototype-less store surfaces drawn and approved by the user before any UI task (D-365)

**Wave 2** *(blocked on Wave 1 completion)*

- [x] 08.2-03-PLAN.md — Feed gate: Início, Reels, the community page count, the share target and every interaction refused; restrictive RLS on comments and likes
- [x] 08.2-05-PLAN.md — Store API: catalogue with filters, product page read, edit with the single link write path, archive, lock preview, community access, the super_admin switch

**Wave 3** *(blocked on Wave 2 completion)*

- [x] 08.2-04-PLAN.md — Highlights, notification fan-out and video playback gated
- [x] 08.2-06-PLAN.md — Grant, revoke, buyers list, and the two-tenant isolation proof with the 08.1 shared identity
- [x] 08.2-07-PLAN.md — Loja browse UI: TopBar slot, grid with chips, product page, Configurações row, catalogs, seed

**Wave 4** *(blocked on Wave 3 completion)*

- [x] 08.2-08-PLAN.md — Purchase pop-up with its success state, the return to a locked community and every refusal

**Wave 5** *(blocked on Wave 4 completion)*

- [x] 08.2-09-PLAN.md — Locked community UI: "Exclusiva" tags, the sample post, placeholders and count, the buy section, share-link landing, mid-session lock

**Wave 6** *(blocked on Wave 5 completion)*

- [x] 08.2-10-PLAN.md — Product form with image, price and communities, the lock warning, the community form's read-only access block

**Wave 7** *(blocked on Wave 6 completion)*

- [x] 08.2-11-PLAN.md — Compradores list with revoke and "Conceder acesso"

**Wave 8** *(blocked on Wave 7 completion)*

- [x] 08.2-12-PLAN.md — Exit gate: backstop e2e battery, DEPLOY.md release notes, validation sign-off, `pnpm verify` with the isolation suite

**UI hint**: yes. No prototype screen exists for the store, the product admin, the purchase pop-up, the buyers list or the locked community page (`reference/frontend-design` checked 2026-10-08: no loja, checkout, carrinho or price UI). The closest visual language is the `app/membros/` courses and tracks with their locked state (`components/members/CourseCard.tsx`: padlock + grayscale; a "Premium" course at the end of a track). Needs a UI-SPEC (UI-04 pattern).
**Research needed**: Light. The gate touches every consumer of communities (feed, stories/highlights, Reels lanes, notifications, share links); map them before planning.
**Notes**: User decisions 2026-10-08: (1) products and communities are independent: a community needs no product (then it is open to all) and a product needs no community; only a community linked to a product is gated; (2) a locked community is listed with a padlock tag and its page shows the first post plus locked placeholders, under a top section that leads to the product in the store; (3) archiving a product keeps the access already bought and tags the community "produto arquivado"; (4) `super_admin` decides per tenant whether the store exists, and with it off every community is open; (5) `admin_tenant` sees the buyers of each product and can revoke or grant access by hand to members of their tenant; (6) rollout keeps every existing member's access: existing communities have no product, so nothing locks until an admin links one. The payment gateway is a later phase that plugs into the same order. This does not contradict Out of Scope "Billing / subscription checkout", which covers tenants paying the platform; here members buy from their tenant. Reword that row when STORE-* is written. Second round, 2026-10-08: (7) linking an already-open community to a product locks it for every member without an entitlement; (8) the visible post of a locked community is the newest; (9) the top section opens the single buyable product, or a pop-up to choose among several, and is hidden when none is buyable; (10) a non-buyer can only read the newest post, every interaction is blocked; (11) a locked community's posts disappear from Início and Reels. Source: user request 2026-10-08.

### Phase 08.3: Cursos: Admin de Curso, Módulo, Aula, Trilha e Live (INSERTED)

**Goal:** Each tenant can run a school. `admin_tenant` authors the whole catalogue from the admin panel: courses (with modules and lessons), lesson materials, learning tracks and a lives agenda. Lesson video rides on the Mux pipeline that Reels and Stories already use; materials ride on the Phase 3 upload pipeline. The member-facing side (catalogue, player, progress, certificates) is NOT in this phase, but its data model is: lesson progress per membership, the sequential lock between modules and access gated by a store product (08.2 entitlements) are all modeled, policy-covered and pgTAP-tested here, so the next phase only reads.
**Requirements**: COURSE-01, COURSE-02, COURSE-03, COURSE-04, COURSE-05, COURSE-06, COURSE-07, COURSE-08, COURSE-09, COURSE-10, COURSE-11, COURSE-12, COURSE-13, COURSE-14, COURSE-15 (written at planning, 2026-10-13); amends the "Courses / LMS" and "Prototype extras" Out of Scope rows
**Depends on:** Phase 3 (upload pipeline and private bucket for materials), Phase 05.3 (Mux direct upload, `video.asset.ready` webhook and playback from Reels/Stories), Phase 8 (admin panel patterns, `tenant_modules` switch), Phase 08.1 (progress belongs to one membership, i.e. one tenant, under the shared identity), Phase 08.2 (store products and access entitlements are the only paywall). Priority: runs after 08.2, ahead of Phases 9-11 (user decision 2026-10-13).
**Success Criteria** (what must be TRUE):

  1. `super_admin` turns the school on or off per tenant (a `courses` module in `tenant_modules`, off by default). While it is off the tenant has no school tab, no admin screens and every school route answers 404; nothing else in the app changes.
  2. `admin_tenant` can create, edit, publish, unpublish and archive a course with title, tagline, description, category, level, cover images, instructor label, "what you will master" bullets and optional certificate hours. A course is a draft until published; a draft is never readable through the member contract (modeled now, exercised by the next phase).
  3. Inside a course the admin creates ordered modules, and inside a module ordered lessons, and can reorder both. A lesson has a title, description, type, a video uploaded directly to Mux through the existing pipeline (duration and thumbnail come from the ready asset, never typed by hand), an optional "free sample" flag, and zero or more materials (PDF, spreadsheet, slides, images) uploaded through the existing pipeline into the private bucket and served by short-lived signed URLs.
  4. Access is modeled, not yet surfaced: a course is open to every member or linked to one or more store products, in which case only an entitlement to one of them opens it (the same gate 08.2 built for communities); a module may be flagged "unlocks after the previous module"; a per-membership lesson progress table records completion and last playback position. RLS and API policies cover all of it from day one, with no member UI.
  5. `admin_tenant` can create, edit and archive a learning track: title, subtitle, audience, cover and an ordered list of the tenant's published courses, reorderable. A track is only a path over courses: it has no lessons of its own.
  6. `admin_tenant` can create, edit and cancel a live: title, description, cover, start time, planned duration, an external link where it happens, an optional product gate and, after it happened, an optional replay pointing to a lesson. Its state (scheduled, live, recorded) is derived from the clock, never stored. Streaming inside the app is out of scope.
  7. The two-tenant isolation suite covers every new table, route and storage prefix: no course, lesson, material, track, live or progress row crosses tenants; a course can be linked only to the tenant's own products; a Mux asset or material of tenant A is never resolvable from tenant B; an identity enrolled in tenant A has no progress in tenant B (08.1's shared-identity fixture).
  8. Every admin surface is reachable from the existing admin panel and works on a phone. The prototype has no admin screens for its LMS, so each surface goes through the sketch gate (D-365 pattern) before UI work, as 08.2 did.

**UI hint**: yes, admin only. The prototype's LMS (`reference/frontend-design/app/membros/**`, `types/member.ts`, `lib/members-progress.ts`) is the source for the data model, the vocabulary and the member-facing rules; it has no authoring screens, so the admin UI is prototype-less (sketch gate). `ProgressBar`, `ProgressRing`, `StatBlock` and `LessonThumb` are not yet in `packages/ui` and the next phase needs them.
**Research needed**: Light. Mux asset reuse for long-form video (duration limits, signed playback for gated lessons, thumbnail/storyboard), signed-URL TTL for materials, drag-reorder on mobile for modules/lessons, and how the store entitlement gate is shared between communities and courses without a second implementation.
**Notes**: Inserted 2026-10-13 (user decision). This phase reverses, for the data model and the admin, the "do not port `app/membros/**`" call in `.planning/research/PROTOTYPE.md` and the "Courses / LMS: separate product" row in REQUIREMENTS.md; the member-facing port comes in the following phase. The route prefix and module key must not be `/membros`, which has been the member directory since 03-05. Tracks (criterion 5) and lives (criterion 6) are the last plans of the phase and may be cut to a short follow-up phase without touching the rest (user decision 2026-10-13). Out of scope here: member catalogue and player, progress UI, certificate PDF emission (hours are modeled only), in-app live streaming, quizzes, lesson comments. Open questions for discuss-phase: (a) module key and route prefix; (b) sequential lock in V1 or modeled only; (c) category taxonomy fixed per tenant or admin-managed; (d) whether a track carries its own certificate hours; (e) which link types a live accepts (YouTube, Zoom, Meet, any URL).

**Plans:** 12/12 plans complete

Plans:

**Wave 1**

- [x] 08.3-01-PLAN.md — Tracer (API): the `courses` module, the `course-gate` kernel seam, the eleven tables with RLS and the `lesson` media purpose; an admin creates a course with a module and a video lesson, is refused publishing until the video is ready, then publishes; pgTAP 190/020/010/160 and the isolation sweep
- [x] 08.3-02-PLAN.md — Sketch 009: the prototype-less school admin surfaces drawn and approved by the user before any UI task (D-365, D-417)

**Wave 2** *(blocked on Wave 1 completion)*

- [x] 08.3-03-PLAN.md — Kernel media for the school: lesson caps and the purpose-scoped tenant ceiling, playback tokens sized by duration, the 10-minute signed read, the `VideoUploadField` purpose prop, the `graduation-cap` glyph, and the materials pipeline widened to spreadsheets, slides and images at 50 MB (D-410)
- [x] 08.3-04-PLAN.md — Course admin API: categories, the course list with filters and counts, edit with the single product-link write path, archive and unpublish

**Wave 3** *(blocked on Wave 2 completion)*

- [x] 08.3-05-PLAN.md — Curriculum API: modules and lessons (edit, soft delete, whole-order reorder), the video asset link, the materials set and the signed material URL, with the isolation sweep extended to every route
- [x] 08.3-06-PLAN.md — Hub UI: the `courses.json` catalog, the `/cursos` hub with the Cursos tab, chips and the Categorias row, the Configurações row, the seed, and the browse e2e

**Wave 4** *(blocked on Wave 3 completion)*

- [x] 08.3-07-PLAN.md — Course form (cover, category picker, level chips, instructor, outcomes, hours, product multi-select, archive) and the category manager

**Wave 5** *(blocked on Wave 4 completion)*

- [x] 08.3-08-PLAN.md — Course page: the curriculum editor with module cards, lesson rows, arrows that write the whole order, the module sheet, the publish zone with the publish-blocked notice, and the confirmations

**Wave 6** *(blocked on Wave 5 completion)*

- [x] 08.3-09-PLAN.md — Lesson form: the five video states on the direct Mux upload, "Aula aberta", the materials list with arrows and the admin's signed open

**Wave 7** *(blocked on Wave 6 completion; cuttable to a follow-up phase without touching plans 01-09)*

- [x] 08.3-10-PLAN.md — Tracks: API (create, edit, archive, the whole-order course list over published courses) and the Trilhas tab with the track form and course picker

**Wave 8** *(blocked on Wave 7 completion; cuttable to a follow-up phase without touching plans 01-09)*

- [x] 08.3-11-PLAN.md — Lives: API (create, edit, cancel, derived status, replay lesson, product gate) and the Lives tab with the live form, cancel and replay picker

**Wave 9** *(blocked on Wave 8 completion)*

- [x] 08.3-12-PLAN.md — Exit gate: backstop e2e battery, DEPLOY.md release notes, validation sign-off, `pnpm verify` with the two-tenant isolation suite

### Phase 08.4: Vínculo Produto → Curso e Live (INSERTED)

**Goal:** The product is the one place that defines what a purchase unlocks. From the product form, `admin_tenant` links communities (already there), courses and lives. The course and live forms only show which products unlock them, read-only, as the community form already does. This reverses D-404 (08.3) for both courses and lives. Access semantics do not change: the same entitlement opens the same content.
**Requirements**: COURSE-08, COURSE-11, STORE-03, STORE-22 (COURSE-08, COURSE-11 and STORE-03 reworded, STORE-22 added by Phase 08.4)
**Depends on:** Phase 08.3 (courses, lives and the `course_products` / `course_live_products` links), Phase 08.2 (product form, `store_product_communities` and the entitlement gate)
**Success Criteria** (what must be TRUE):

  1. The product form has "Cursos liberados" and "Lives liberadas" blocks next to "Comunidades liberadas", each with a picker of the tenant's courses or lives. The blocks appear only while the `courses` module is on. Saving replaces the set, as `communityIds` does.
  2. The course form and the live form no longer have a product picker. They show "Liberado pelos produtos: X, Y" read-only, or nothing when no product links them. The course and live routes no longer accept `productIds`.
  3. The product routes accept `courseIds` and `liveIds`. A course or live of another tenant is refused. A course or live that is already linked stays linked when the set is replaced, even if it is archived (the WR-04 rule, mirrored). A product of another tenant can never be linked to a course or live.
  4. The store owns the link tables, as it owns `store_product_communities`. Existing course and live links are carried over, and nothing that was locked or open before changes state: the course and live gates (`app.course_locked_ids*`, `app.live_locked_ids*`) and the restrictive policies give the same answers, which pgTAP proves on the 08.3 fixtures.
  5. With the store off, nothing about courses or lives changes, and every course and live is open. With courses off, the product form shows no course or live block.
  6. The two-tenant isolation suite, pgTAP, integration and e2e tests that pinned the old direction (D-404, "one write path" in the course form) are rewritten to the new direction. COURSE-08, COURSE-11, STORE-03 and D-404 are reworded to match.

**UI hint**: yes, admin only. Reuse the "Comunidades liberadas" block pattern (08.2, D-363) for the two new blocks and the community form's read-only line for the course and live forms. No new sketch is expected unless the planner finds a new surface.
**Notes**: Inserted 2026-10-14 by user decision during the 08.3 review ("eu nao adiciono um produto em um curso, é o inverso, eu adiciono um curso em um produto"). Lives move too (user choice). 08.3 is not deployed, so the link migration carries only local data. The member area (catalogue, player, progress, and products shown with their communities and courses) stays a later phase, to be described by the user.

**Plans:** 5/5 plans complete

Plans:

**Wave 1**

- [x] 08.4-01-PLAN.md — Tracer and flip: store-owned `store_product_courses` / `store_product_lives`, carry-over and gate swap, store `courseIds` / `liveIds`, course and live routes refuse links, course and live forms read-only (D-418)

**Wave 2** *(blocked on Wave 1 completion)*

- [x] 08.4-02-PLAN.md — [BLOCKING schema] Drop the 08.3 link tables, pgTAP rewritten, the carry-over rehearsal with its planted mismatch
- [x] 08.4-03-PLAN.md — API integration and two-tenant isolation suites rewritten to the product-side write path
- [x] 08.4-04-PLAN.md — Product form "Cursos liberados" and "Lives liberadas" blocks with their pickers, refusals and degraded lists

**Wave 3** *(blocked on Wave 2 completion)*

- [x] 08.4-05-PLAN.md — E2E, the requirement and decision records (STORE-22, COURSE-08, COURSE-11, STORE-03, D-404 → D-418), DEPLOY notes, `pnpm verify` exit gate

### Phase 08.5: Liberação de Cursos e Lives para o Membro (INSERTED)

**Goal:** Members reach the tenant school. A course or a live tied to a product stays locked, with a padlock, until the member buys a product that unlocks it, the same rule private communities follow (08.2). Once a member has access, they watch the lessons and open the materials. A lesson or module marked "exige concluir o anterior" stays locked until the previous one is watched, so the member's lesson progress is written from this phase on.
**Requirements**: COURSE-16, COURSE-17, COURSE-18, COURSE-19, COURSE-20, COURSE-21, COURSE-22, COURSE-23, COURSE-24, COURSE-25, COURSE-26, COURSE-27, STORE-23, STORE-06, STORE-07 (COURSE-16..27 and STORE-23 added and STORE-06 / STORE-07 amended by Phase 08.5, D-425)
**Depends on:** Phase 08.4 (store-owned course and live links), Phase 08.3 (courses, lives, the `app.course_locked_ids*` / `app.live_locked_ids*` gate, the restrictive lesson policies and `course_lesson_progress`), Phase 08.2 (entitlements, the community padlock and buy pattern)
**Success Criteria** (draft, to be confirmed in discuss-phase):

  1. A member sees the tenant's published courses and its lives. A course or live linked to a product the member has not bought shows a padlock and a "Comprar para liberar" path to that product in the Loja; one with no product link, or with the store off, is open.
  2. On a course page the member sees its modules and lessons. Free lessons ("Aula aberta") play even while the course is locked; the others stay locked until the member holds an entitlement to one of its products.
  3. A member with access watches a lesson's video and opens its materials. Both are refused, by route and by policy, for a locked lesson, including by a remembered asset or material id (closes T-08.3-05 and T-08.3-08).
  4. Watching a lesson writes the member's own progress. A lesson or module that requires the previous one stays locked until the previous one is complete, and the API refuses a skip.
  5. A live linked to a product the member has not bought hides its join link and replay until bought, with the same padlock and buy path.
  6. The two-tenant isolation suite, pgTAP and integration tests cover every new member route and the new progress writes; staff (admin_tenant, support_tenant) keep their current access.

**UI hint**: yes, member-facing. Reuse the 08.2 locked-community pattern (padlock, preview, buy path) and the 08.3 sketch 009 member screens where they exist.
**Notes**: Inserted 2026-10-15 by user decision after 08.4 closed ("o usuario so vai conseguir ver os conteudos dos cursos se tiver comprado algum produto que tenha liberado aquele curso"). Lives follow the same rule as courses and communities (user choice). The full member area (my courses, tracks, overview) is the next phase, to be described by the user.

**Plans:** 13/13 plans complete

Plans:

**Wave 1**

- [x] 08.5-01-PLAN.md — Tracer and schema: the courses definer family (one lock evaluator, the access answer with both doors, titles-only projections), the `app.course_asset_hidden` kernel seam closing T-08.3-05 / T-08.3-08, the member course and lesson reads, the progress with check, pgTAP 195
- [x] 08.5-02-PLAN.md — Sketch 010 design gate for the prototype-less member, admin and store surfaces (user approval)

**Wave 2** *(blocked on Wave 1 completion)*

- [x] 08.5-03-PLAN.md — Member writes on the API: per-lesson `requiresPrevious` with `normaliseFirstLesson`, the progress write (90% or button, clamp, one-way), the member material URL, the 08.5 sweep

**Wave 3** *(blocked on Wave 2 completion)*

- [x] 08.5-04-PLAN.md — Catalogue and lives on the API: published courses with locked flags and counts, category chips, the lives agenda, the live page with the 15-minute join window and the replay through either door

**Wave 4** *(blocked on Wave 3 completion)*

- [x] 08.5-05-PLAN.md — Store reads: course and live access (tags and buy section), the product detail and purchase answer naming courses and lives (STORE-23, STORE-06/07 API)

**Wave 5** *(blocked on Wave 4 completion)*

- [x] 08.5-06-PLAN.md — Member `/cursos`: role split, the Cursos tab (3:4 CourseCard with padlock and progress) and the Lives tab (LiveCard), first member e2e

**Wave 6** *(blocked on Wave 5 completion)*

- [x] 08.5-07-PLAN.md — Member course page: progress variants, ModuleCover curriculum with lock labels, the locked buy section, the admin preview banner
- [x] 08.5-11-PLAN.md — The Cursos BottomNav tab and the data-driven Reels demotion to the TopBar (media chrome kept, courses-off unchanged)

**Wave 7** *(blocked on Wave 6 completion)*

- [x] 08.5-08-PLAN.md — Player: resume, silent progress ticks and pagehide beacon, "Marcar como concluída", materials, previous/next, the lesson lock page

**Wave 8** *(blocked on Wave 7 completion)*

- [x] 08.5-09-PLAN.md — Member live page: server-decided state zone, join link only inside the window, replay swap, live buy section

**Wave 9** *(blocked on Wave 8 completion)*

- [x] 08.5-10-PLAN.md — Admin: the lesson form's "Exige concluir a aula anterior" switch and caption, "Ver como aluno" on the hub row and the course page, the preview e2e

**Wave 10** *(blocked on Wave 9 completion)*

- [x] 08.5-12-PLAN.md — Store web: the product page unlock list of three kinds, the generalised "Compra concluída", the return to a locked course or live

**Wave 11** *(blocked on Wave 10 completion)*

- [x] 08.5-13-PLAN.md — Exit gate: DEPLOY.md 08.5 release order, records and validation sign-off, `pnpm verify` with the two-tenant isolation suite

### Phase 08.6: Área de Membros (INSERTED)

**Goal:** The member gets a real school home, not only a catalogue. One area brings together where they stopped, their courses, their track, the next live and what is new. Members follow their tracks and see their own progress and study streak. The school's news reaches them: a reminder before a live they opted into, and a notice when a course, lesson or live is published.
**Requirements**: COURSE-28, COURSE-29, COURSE-30, COURSE-31, COURSE-32, COURSE-33, COURSE-34, COURSE-35, COURSE-36, COURSE-37, COURSE-38, COURSE-39, COURSE-40, COURSE-41, COURSE-42, COURSE-43, COURSE-44, COURSE-45, COURSE-46, COURSE-47, COURSE-48, COURSE-49, COURSE-50, COURSE-51, COURSE-52 (COURSE-28..52 added by Phase 08.6 planning, D-435..D-454; the COURSE-* group continues, no MEMBER-* group)
**Depends on:** Phase 08.5 (member course access, the lock evaluator, `course_lesson_progress` writes, the member course, lesson and lives screens), Phase 08.3 (tracks, categories, lives), Phase 7 (notification center, Web Push, event reminders as the reminder pattern)
**Success Criteria** (draft, to be confirmed in discuss-phase):

  1. A member opens the school overview and sees "Continue de onde parou" (or "Comece por aqui" / "Você está em dia"), "Meus cursos", their recommended track, the next live with a reminder toggle, "Novas aulas da semana" and "Explore por categoria", all from their own access and progress. Locked content keeps the 08.5 padlock and buy path.
  2. A member sees the tenant's published tracks with each course's state (concluída, premium, em andamento, a seguir) and their progress through the track.
  3. "Meu progresso" shows lessons completed, hours watched, courses completed and the current streak, plus progress course by course, computed from the member's own progress rows only.
  4. The study streak counts consecutive days with lesson activity in the tenant's timezone and cannot be forged from the client.
  5. A member who turns on a live's reminder gets an in-app notification and a Web Push before it starts. Members who can see a newly published course, lesson or live get a notice, and the notice never names locked or unpublished content to members who cannot see it.
  6. The two-tenant isolation suite, pgTAP and integration tests cover every new member read, the reminder opt-in and the notification fan-out. Staff (admin_tenant, support_tenant) keep their current access.

**UI hint**: yes, member-facing. Port `reference/frontend-design/app/membros/{page,trilhas/page,progresso/page}.tsx`, `components/layout/AreaTabs.tsx` and `components/members/*` (ProgressRing, ProgressBar, StatBlock). Leave out the prototype-only "Simular assinatura Premium" and "Zerar progresso" blocks. The prototype's `/membros` path clashes with the Phase 3 member directory (`/membros`), so discuss-phase decides where the area lives. It can sit under `/cursos` next to the 08.5 Cursos and Lives tabs.
**Notes**: Inserted 2026-10-16 by user decision while 08.5's security gate ran. Scope chosen by the user: overview, member tracks, Meu progresso, live reminders and new-content notices, and the study streak. Certificates are deferred to a later phase. Deferred items from 08.5 carried here: the "Meus cursos" filter (D-421), "continue watching", streaks and live reminders.

**Plans:** 13/13 plans complete

Plans:

**Wave 1**

- [x] 08.6-01-PLAN.md — Tracer and schema: the member projection and the tenant-timezone streak definers, `heroResume`, `GET /v1/courses/learn/overview` (hero + streak), the own-row `course_live_reminders` table, pgTAP 196
- [x] 08.6-02-PLAN.md — Sketch 011 design gate for the prototype-less member, bell and admin surfaces (user approval)

**Wave 2** *(blocked on Wave 1 completion)*

- [x] 08.6-03-PLAN.md — The rest of the overview on the API: "Meus cursos" cascade, the automatic track, the next live with `reminderOn`, "Novas aulas da semana", categories, the empty school

**Wave 3** *(blocked on Wave 2 completion)*

- [x] 08.6-04-PLAN.md — Trilhas and Meu progresso on the API: track states and percent, the four numbers and course by course, preview and support answers

**Wave 4** *(blocked on Wave 3 completion)*

- [x] 08.6-05-PLAN.md — The live reminder end to end: the opt-in routes, the job armed at start − 15 min with its stale checks, the recipients definer (pgTAP 197), the first courses notification source and push copy

**Wave 5** *(blocked on Wave 4 completion)*

- [x] 08.6-06-PLAN.md — Live lifecycle notices: cancel → "Live cancelada", moved start re-arms, live scheduled and replay available with their audience definers, the reactivation route and read (D-452)

**Wave 6** *(blocked on Wave 5 completion)*

- [x] 08.6-07-PLAN.md — Course notices: the 24-hour publish stamp, the lesson watermark and 30-minute batch, the course and lessons notices, the retraction on unpublish/archive (D-454)

**Wave 7** *(blocked on Wave 6 completion; every web plan waits for the sketch 011 approval)*

- [x] 08.6-08-PLAN.md — Web: the Cursos tab opens Início — area row, greeting and streak badge, the hero, the empty school, `aba=cursos` links and the moved 08.5 e2e landings

**Wave 8** *(blocked on Wave 7 completion)*

- [x] 08.6-09-PLAN.md — Web: the rest of Início — "Meus cursos", "Sua trilha", "Novas aulas da semana", "Explore por categoria"

**Wave 9** *(blocked on Wave 8 completion)*

- [x] 08.6-10-PLAN.md — Web: Trilhas and Progresso tabs (StatBlock, the ring), the five tabs complete

**Wave 10** *(blocked on Wave 9 completion)*

- [x] 08.6-11-PLAN.md — Web: the live on Início and the reminder toggle (Início and live page), the area-page preview banner

**Wave 11** *(blocked on Wave 10 completion)*

- [x] 08.6-12-PLAN.md — Web: the six courses notices in the bell and the admin "Reativar live" control with the reworded cancel dialog

**Wave 12** *(blocked on Wave 11 completion)*

- [x] 08.6-13-PLAN.md — Exit gate: DEPLOY.md 08.6 release order (API with worker), records and validation sign-off, `pnpm verify` with the two-tenant isolation suite

### Phase 08.7: Dados Reais do Perfil (INSERTED)

**Goal:** The profile's two report panels, merged from FRONT-AJUSTES on 2026-10-16 with sample numbers, show the tenant's own data. A member's "Sua atividade" reports their own activity, and the tenant admin's "Visão do dono" reports the tenant's growth, engagement, content, events, store and support, computed from rows the database already records. A metric that has no data source yet is shown under an explicit, decided treatment and is never presented as the tenant's own number.
**Requirements**: INSIGHT-01, INSIGHT-02, INSIGHT-03, INSIGHT-04, INSIGHT-05, INSIGHT-06, INSIGHT-07, INSIGHT-08, INSIGHT-09, INSIGHT-10, INSIGHT-11, INSIGHT-12, INSIGHT-13, INSIGHT-14, INSIGHT-15, INSIGHT-16, INSIGHT-17, INSIGHT-18, INSIGHT-19, INSIGHT-20, INSIGHT-21 (new INSIGHT-* group added by Phase 08.7 planning, D-455..D-465; source: `docs/pendencias-backend.md` items 9 and 10, item 8 deferred)
**Depends on:** Phase 08.6 (runs after it: shared migration chain, single local Supabase stack and the isolation route inventory), the FRONT-AJUSTES merge on master (`/perfil` panels, `packages/modules/dashboard`, the sample fixtures `apps/web/lib/member-activity-sample.ts` and `packages/modules/dashboard/fixtures`), Phases 4-08.5 (feed likes and comments, story views, events RSVP and check-in, store orders, memberships)
**Success Criteria** (draft, to be confirmed in discuss-phase):

  1. A member's "Sua atividade" shows their own likes, comments, stories seen, interactions by community, event presence and week streak for the last 7 complete days in the tenant's timezone, compared with the 7 days before, read from their own rows only.
  2. The tenant admin's "Visão do dono" shows the tenant's own numbers for every area that existing rows can answer (member growth, engagement bands overall and by community and event, interactions by post, community and post kind, best day and hour to publish, unique story views as totals, store orders and access), for the last 30 days compared with the 30 before, with paged lists behind each number. Only `admin_tenant` can read it.
  3. Every card or number with no data source yet (usage time, post views and reach, video retention, saves, shares, story taps, offers, ticket sales) has one decided treatment from discuss-phase (hidden, "em breve", or a labelled sample); none shows sample values as if they were the tenant's.
  4. Named lists (members of a band, who liked or commented, who bought) never leave the tenant's staff, and any group total below 5 people or orders reads "menos de 5".
  5. Discuss-phase decides whether per-community membership (item 8: join/leave and `GET /v1/me/communities`) is in this phase or deferred.
  6. The two-tenant isolation suite, pgTAP and integration tests cover every new read: no tenant's numbers or names reach another tenant, and a member never reads another member's activity.

**UI hint**: yes, but the screens already exist (`apps/web/app/(app)/perfil/*`, `apps/web/components/dashboard/*`, `packages/modules/dashboard`); the work is wiring them to real reads and the decided no-data states, not new design.
**Notes**: Inserted 2026-10-16 by user decision during 08.6 execution, right after merging FRONT-AJUSTES into master (merge 9706aa7f) and closing pendências item 7 (quick 261016-jsq). Out of scope, for a later phase: new event tracking (sessions and usage time, post views and reach, video and reel playback, saves, shares, story taps, store offers), which needs a privacy-policy, retention and write-volume decision first. Planned ahead while 08.6 executes; it executes only after 08.6 closes. Open item for Phase 9: its success criterion 4 points members to the `/membros` directory, which is staff-only since 261016-jsq.

**Plans:** 13/13 plans complete

Plans:

**Wave 1**

- [x] 08.7-01-PLAN.md — Tracer: the snapshot tables, the tenant-pinned builder and its job, `GET /v1/dashboard/owner/overview` and the Visão geral members card with "Atualizado às", preparing and error states; the kernel daily dispatcher (boot + hourly); pgTAP 198

**Wave 2** *(blocked on Wave 1 completion)*

- [x] 08.7-02-PLAN.md — Members core: counted actions, the six bands (now, 30 and 60 days before), the per-member rows, growth, movement, cohorts, community and event bands; `GET /v1/dashboard/owner/members`

**Wave 3** *(blocked on Wave 2 completion)*

- [x] 08.7-03-PLAN.md — "Sua atividade" end to end: the member's own 7-day numbers, stories seen, communities, presence and week streak, `GET /v1/dashboard/activity`, the shared "Em breve" forms, the super_admin preview's own sample

**Wave 4** *(blocked on Wave 3 completion)*

- [x] 08.7-04-PLAN.md — Membros lists on the API: band members (paged, three scopes), the member detail and its four lists

**Wave 5** *(blocked on Wave 4 completion)*

- [x] 08.7-05-PLAN.md — Web: Membros on real data — bands, scope row gating, band members with "Ver todos" in place, member detail and lists

**Wave 6** *(blocked on Wave 5 completion)*

- [x] 08.7-06-PLAN.md — Conteúdo on the API: items, kinds, heatmap, trend, story view totals, post detail, people lists, interactions and unanswered comments, the server-side privacy floor

**Wave 7** *(blocked on Wave 6 completion)*

- [x] 08.7-07-PLAN.md — Web: Conteúdo on real data, floored bars, "Responder" and play wired

**Wave 8** *(blocked on Wave 7 completion)*

- [x] 08.7-08-PLAN.md — Eventos end to end: upcoming, attendance, formats, presences by band, "Em breve" ticket and waitlist, the events module gate

**Wave 9** *(blocked on Wave 8 completion)*

- [x] 08.7-09-PLAN.md — Financeiro on the API: revenue, products, bands (floored), ladder, attention, associations, buyers lists

**Wave 10** *(blocked on Wave 9 completion)*

- [x] 08.7-10-PLAN.md — Web: Financeiro on real data, the live exclusive community and product copy

**Wave 11** *(blocked on Wave 10 completion)*

- [x] 08.7-11-PLAN.md — Atendimento end to end: queue, first response, conversations, team, moderation, the chat module gate

**Wave 12** *(blocked on Wave 11 completion)*

- [x] 08.7-12-PLAN.md — Visão geral complete and the panel's module gating: every KPI, the alerts bell, the account card, the area row reflow and `?area=` fallback, the D-459 static guard, snapshot retention

**Wave 13** *(blocked on Wave 12 completion)*

- [x] 08.7-13-PLAN.md — Exit gate: dashboard README, DEPLOY.md 08.7 release order, records and validation sign-off, `pnpm verify` with the two-tenant isolation suite

### Phase 9: Rede Social - Follow, Member Posts and Explorar

**Goal**: A tenant can open up member authoring. With the new "Rede social" module on, members follow each other and publish feed posts, and the new "Explorar" tab shows only posts from people they follow, while Início stays the organization's voice (admin posts only).
**Scope**: Post-MVP (user decision 2026-09-25); starts after the Phase 8 go-live gate.
**Depends on**: Phase 8 (MVP complete), Phase 05.2 (the highlights model member authoring must fit), Phase 05.3 (Reels, extended here to member videos)
**Requirements**: SOCIAL-01, SOCIAL-02, SOCIAL-03, SOCIAL-04, SOCIAL-05, SOCIAL-06, SOCIAL-07, SOCIAL-08, SOCIAL-09, SOCIAL-10, FOLLOW-01, FOLLOW-02, FOLLOW-03, FOLLOW-04, FOLLOW-05, FOLLOW-06, EXPL-01, EXPL-02, EXPL-03, EXPL-04, EXPL-05, EXPL-06 (new `### Rede Social` group added by Phase 09 planning, D-466..D-484, UI-D-491..UI-D-512); promotes V2-CONT-01; rewords PROF-03 and splits MODER-04
**Success Criteria** (what must be TRUE):

  1. A new toggleable module **"Rede social"** (key `social` in `TOGGLEABLE_MODULES`) is turned on or off per tenant by the `super_admin` like every other module. Off (the default) is exactly today's product. It is the single switch for member authoring and supersedes the feed's `settings.postingPolicy` flag (FEED-08) instead of living beside it. The Explorar tab and the follow graph belong to this module, not to a separate "Explorar" key: without member authoring Explorar would have nothing to show. Turning it off hides Explorar, removes member publish controls and makes those routes 404, without deleting anything already published.
  2. With `social` on, a member can follow and unfollow another member of the same tenant (one-directional, Instagram-style) and see follower/following counts. Following never crosses tenants (RLS + pgTAP cross-tenant negative tests).
  3. With `social` on, a member can publish a feed post. Início shows ONLY posts authored by `admin_tenant`; a post by anyone else appears ONLY in the Explorar tab of the people who follow its author. There is no personal/profile feed (explicitly out of scope, user decision 2026-09-25).
  4. Explorar lists posts from followed people, keyset-paginated, newest first, with the same likes and comments as the feed, and an empty state that says so when the member follows nobody, pointing to the member directory (`/membros`, PROF-03) to find people. The directory is staff-only since quick 261016-jsq; this phase reopens it to role `member` ONLY while `social` is on for the tenant (it lists members only, never staff or a blocked member), and PROF-03 is reworded to say so (D-466).
  5. Member profile (only with `social` on): another member's profile shows a follow/unfollow button and follower/following counts. This REVERSES D-45 ("photo, display name and bio ONLY; no counts, no follow/message affordance", enforced by `memberProfileSchema.strict()` in `packages/contracts/src/profiles.ts`) conditionally: with `social` off the profile is exactly D-45's. The directory `/membros` links to these profiles.
  6. Member uploads are bounded: the module defines limits for member media (file size, video duration, and whether members may upload video at all, set per tenant by the `super_admin`), because Mux bills per minute stored/delivered and the Supabase Free plan has 1 GB of storage.
  7. Reels (Phase 05.3) follows the same visibility as the feed: admin videos stay visible to everyone, and a member's video posts appear only for that author's followers; a like or comment in Reels shows on the same post in Início or Explorar.

**UI hint**: yes — follow button and counts on the member profile/author, Explorar tab reusing the feed list, member composer.
**Research needed**: Yes — the permission model becomes module-conditional (today permissions are a static role map in each `module.ts`); the Explorar query and its index (`follows` join vs. denormalised fan-out) under the feed-query budget.
**Notes**: Open questions for discuss-phase: where else the follow button lives (post author header?); who may see someone's follower/following lists. Pending, not code: with `social` on, the tenant and Rede Social host third-party content, so the terms of use / community rules accepted at sign-up (AUTH-01) may need new wording (LGPD, liability) — flag to the user before `social` is turned on for any tenant. Source: user requests 2026-09-25; numbered 05.3 until the MVP cut the same day moved the "Rede social" module after Phase 8.

**Plans:** 17/17 plans complete

Plans:

- [x] 09-14-PLAN.md
- [x] 09-15-PLAN.md
- [x] 09-16-PLAN.md
- [x] 09-17-PLAN.md

**Wave 1**

- [x] 09-01-PLAN.md — Tracer: the `social` switch: the module key and its CHECK migration, the workspace package, the registry entry and the one permission branch that replaces the posting-policy flag, the seed (rede-lab on), the toggle helper

**Wave 2** *(blocked on Wave 1 completion)*

- [x] 09-02-PLAN.md — The follow graph: kernel seam, `social_follows` with own-row RLS, the counts definer, `/v1/social` routes (follow, state, own lists, profile variant), `GET /v1/members` reopened to members, pgTAP 200

**Wave 3** *(blocked on Wave 2 completion)*

- [x] 09-03-PLAN.md — Member posts and the gate: the stamped audience and the restrictive policies on `feed_posts`, the member stamp, the Início predicate, the Explorar scope, the notification guard, the plan-measurement spike, pgTAP 201

**Wave 4** *(blocked on Wave 3 completion)*

- [x] 09-04-PLAN.md — The three audiences finished: Reels "Todos" mix, the moderator's Explorar, `followsAnyone`, the indexes the spike chose and their plan pins, blocked and off cases

**Wave 5** *(blocked on Wave 4 completion)*

- [x] 09-05-PLAN.md — The locked answer and the interaction gate: `follow_required`, the locked-author definer, likes, comments, replies and threads behind one guard, the playback gate, the two-tenant sweep

**Wave 6** *(blocked on Wave 5 completion)*

- [x] 09-06-PLAN.md — Bounded member authoring and media: the settings contract and platform routes, the kernel member-media seam, member video, the duration snapshot, the member refusal codes and the member sub-budget

**Wave 7** *(blocked on Wave 6 completion)*

- [x] 09-07-PLAN.md — The safety net and the one notice: moderator removal of member posts with the log row in the same transaction, the widened moderation vocabulary, `feed.post_commented`, the web renderer and log view

**Wave 8** *(blocked on Wave 7 completion; web plans follow the API plans so a pending design gate never blocks them)*

- [x] 09-08-PLAN.md — Web: the Início and Explorar chip row, the Explorar body and its three empty states, the composer entry by tab, the organization-voice gating and the audience-based badge, Reels over Explorar

**Wave 9** *(blocked on Wave 8 completion)*

- [x] 09-09-PLAN.md — Web: the member composer (limits, video states, refusal codes, publish lands in Explorar) and the moderator's removal control

**Wave 10** *(blocked on Wave 9 completion)*

- [x] 09-10-PLAN.md — Web: the Seguir button and counts, the directory for members, the private Seguidores and Seguindo lists

**Wave 11** *(blocked on Wave 10 completion)*

- [x] 09-11-PLAN.md — Web: the "Siga para ver" screen and the mid-session refusal reaction

**Wave 12** *(blocked on Wave 11 completion)*

- [x] 09-12-PLAN.md — Web: the platform panel row: the confirmation, the requires-Feed rule and the member media limits sheet

**Wave 13** *(blocked on Wave 12 completion)*

- [x] 09-13-PLAN.md — Exit gate: the phase walk and the two-tenant sweep, DEPLOY.md release order and the "Ativar a Rede social" go-live item, records and validation sign-off, `pnpm verify`

### Phase 09.1: Acesso por gateway de pagamento (INSERTED)

**Goal**: Each tenant's payment gateway (Kiwify first, behind a provider-neutral seam) drives access: a signed webhook grants or cuts platform access per tenant and e-mail, replacing the hand-filled global `email_allowlist`, and unlocks store products for members who buy them through the tenant's checkout link.
**Requirements**: PAY-01, PAY-02, PAY-03, PAY-04, PAY-05, PAY-06, PAY-07, PAY-08, PAY-09, PAY-10, PAY-11, PAY-12, PAY-13, PAY-14, PAY-15, PAY-16, PAY-17, PAY-18, PAY-19, PAY-20, PAY-21, PAY-22, PAY-23, PAY-24, PAY-25, PAY-26, PAY-27, PAY-28, PAY-29, PAY-30, PAY-31, PAY-32, PAY-33, PAY-34 (written at planning, 2026-10-20); amends the Out of Scope billing row, the Store intro and STORE-07
**Depends on:** Phase 9 (runs before Phase 10; builds on Phase 08.1 identity, Phase 08.2 store orders and entitlements, quick 261018-owq allowlist hooks)
**Plans:** 22/22 plans executed (gap closure 09.1-21 and 09.1-22 planned 2026-10-21)

**Notes**: User decisions 2026-10-20: (1) two access levels: PLATFORM access (a subscription product that lets an e-mail create an account and log in, per tenant) and STORE PRODUCT access (a product bought inside the platform, becomes a `store_entitlement`); the intended flow is buy the access product, create the account with the SAME e-mail as the checkout, then optionally buy store products; (2) each tenant has its own gateway account; the integration is provider-neutral (an adapter per gateway behind a seam like `VideoProvider`, Kiwify first, others added in code as they appear), so the neutral layer carries no `kiwify_*` names; (3) access is per tenant and e-mail (the global `email_allowlist` is refactored, existing rows migrate as manual); (4) a late, canceled, refunded or charged-back subscription cuts access; (5) a manual block always wins over what the gateway sends (`source` column); (6) a mapping table (external product id to tenant, kind and target) rather than a column on `store_products`, because platform-access products have no store row; (7) `app.store_purchase` (the simulated purchase, provider `none`) stays for tenants with no gateway configured; with a gateway the buy button opens the tenant's checkout link and the order is born when the webhook arrives; (8) an event whose e-mail matches no membership is kept as `unmatched` for the admin, who can grant by hand (`grantAccess`). Open for discuss-phase: how the immediate cut is enforced in `requireAuth` (a sibling of `MEMBERSHIP_BLOCKED`, not `memberships.status = 'blocked'`), whether a cancellation mid-period keeps access until the period ends, out-of-order event handling, and enabling the Auth hooks in production. The Kiwify payload shape and signature method are NOT in its public docs: capture a real "Test Webhook" payload first. Source: user request 2026-10-20.

Plans:

**Wave 1**

- [x] 09.1-01-PLAN.md — The D-417 design gate: sketch 013 for the prototype-less payments surfaces, its README with the design questions, the MANIFEST row and the blocking-human approval checkpoint (UI-04)
- [x] 09.1-02-PLAN.md — The gate foundation: the one-way confirmation of the cut error code, `access_grants`, the SQL decision functions and the gated lookups, `requireAuth` answering a cut member with its own code, the `payments` module key, pgTAP 204

**Wave 2** *(blocked on Wave 1 completion; the API plans do not wait for the design gate)*

- [x] 09.1-03-PLAN.md — The coarse Auth hooks and the doors: hook bodies under the same names with the ungated-membership clause, the allowlist migrated into manual accesses, the sign-up and join checks, the harness, seed and e2e helper retargeted, pgTAP 175 rewritten

**Wave 3** *(blocked on Wave 2 completion)*

- [x] 09.1-04-PLAN.md — The first admin of a gated tenant: the manual access at invite creation and accept, `createTenant` without the global list, the dead wizard mapping removed
- [x] 09.1-05-PLAN.md — The webhook seam: the three payment tables, the sealed webhook token, the provider-neutral adapter seam with a test adapter, the idempotent event inbox, the unauthenticated route, the neutral-name and no-leak guards, pgTAP 205

**Wave 4** *(blocked on Wave 3 completion)*

- [x] 09.1-06-PLAN.md — The store through the gateway: the database guard on the simulated purchase, the explicit-argument sell and revoke definers, the `purchase` field of the product reads, link-less products not buyable, pgTAP 206
- [x] 09.1-08-PLAN.md — The Kiwify adapter: HMAC-SHA1 verify, the tolerant normalise for all ten triggers, fourteen documented-example fixtures, the coverage matrix pinned to `COVERAGE.md`, the capture runbook

**Wave 5** *(blocked on Wave 4 completion)*

- [x] 09.1-07-PLAN.md — The apply job: the pure order-of-events policy, access and store branches, cut and return on real requests, idempotency and concurrency against real rows
- [x] 09.1-09-PLAN.md — The `payments` module and its admin API: overview, connect, access products, the store mapping, the gate preview and switch with the release of existing members
- [x] 09.1-11-PLAN.md — The Membros list and the dashboard: the "Assinatura pendente" flag and filter, the active-member count without cut members, pgTAP 207

**Wave 6** *(blocked on Wave 5 completion)*

- [x] 09.1-10-PLAN.md — The Acessos and Eventos APIs and the member-facing reads: block, unblock, release, "Liberar manualmente", the subscription endpoint reachable while cut, the join state `access_required`
- [x] 09.1-12-PLAN.md — The cut reaches the open app (devices deleted, Realtime nudge, session untouched) and the buyer's "Compra confirmada" notice; nothing else is announced
- [x] 09.1-13-PLAN.md — Web: the Pagamentos hub (door, frame, tabs, Integração card, produtos de acesso, the gate switch and its dialog) and the shared catalog
- [x] 09.1-16-PLAN.md — Web: the Membros pill, chip and sheet note, and the platform Pagamentos row with its disable confirmation

**Wave 7** *(blocked on Wave 6 completion; web plans follow the API plans so a pending design gate never blocks them)*

- [x] 09.1-14-PLAN.md — Web: the Acessos and Eventos tabs (lists, search, sheets, release, remove, "Liberar manualmente")

**Wave 8** *(blocked on Wave 7 completion)*

- [x] 09.1-15-PLAN.md — Web: the "Assinatura pendente" screen, the no-access notice on sign-up, login and Participar, the cut reaction in the shell and the server actions
- [x] 09.1-17-PLAN.md — Web: the store through the gateway (the "Comprar" link and the live unlock, the product form's Pagamento block, the "Compra confirmada" bell row, the manager's missing-link pills)

**Wave 9** *(blocked on Wave 8 completion)*

- [x] 09.1-18-PLAN.md — Rollout: the Auth hook guard (no hosted environment inherits enabled hooks), the read-only lockout report, the deploy wiring for the secret and provider list, the static-route keys and the Phase 09.1 release runbook

**Wave 10** *(blocked on Wave 9 completion)*

- [x] 09.1-19-PLAN.md — Exit gate: the browser walks (gate, cut and return; Pagamentos hub and 320px backstops; store purchase and unlock), the affected-map group and the module README
- [x] 09.1-20-PLAN.md — The real capture: a human captures the Kiwify deliveries, the owner decides the cancel semantics with evidence, the fixtures are redacted and the adapter reconciled (human gate)

**Wave 11** *(gap closure — G-09.1-1 of `09.1-UAT.md`, review finding WR-03: the owner kept the D-489 precedence and asked to fix the notice)*

- [x] 09.1-21-PLAN.md — Bulk "Liberar membros existentes": the release counts and writes only members with no access, the preview and the gate result carry the number the gateway has cut (`gatewayCut`), the dialog and the toast say those members stay cut; no migration, the precedence is untouched (PAY-31)

**Wave 12** *(blocked on Wave 11 completion)*

- [x] 09.1-22-PLAN.md — Single-address "Liberar e-mail": a gateway-cut address keeps answering 200 and the Acessos tab says it stays cut instead of reporting a release (PAY-31, PAY-22)

### Phase 09.2: Banco por Tenant: projeto Supabase dedicado por tenant (INSERTED)

**Goal**: Each tenant runs on its own Supabase project (its own Postgres, Auth, Storage and Realtime) instead of the shared database: the platform operator registers a tenant's project access in the platform panel, the system loads the full schema and baseline configuration into that project, every later migration reaches every tenant project from one command, and the API and worker send each request and job to the tenant's own database.
**Requirements**: DBT-01, DBT-02, DBT-03, DBT-04, DBT-05, DBT-06, DBT-07, DBT-08, DBT-09, DBT-10, DBT-11, DBT-12, DBT-13, DBT-14, DBT-15, DBT-16, DBT-17, DBT-18, DBT-19, DBT-20, DBT-21, DBT-22, DBT-23, DBT-24, DBT-25, DBT-26, DBT-27, DBT-28, DBT-29, DBT-30, DBT-31, DBT-32, DBT-33, DBT-34, DBT-35, DBT-36, DBT-37, DBT-38, DBT-39, DBT-40, DBT-41, DBT-42, DBT-43, DBT-44, DBT-45, DBT-46, DBT-47, DBT-48, DBT-49, DBT-50, DBT-51, DBT-52, DBT-53 (written at planning, 2026-10-22); UI-04 for the design gate; amends the Free-plan constraint and the Architecture constraint of PROJECT.md and retires V2-PLAT-07
**Depends on:** Phase 09.1 (runs before Phase 10; builds on Phase 1 tenancy and the RLS lane, Phase 2 platform panel and tenant provisioning, Phase 7 realtime and pg-boss, Phase 08.1 identity, which this phase has to revisit, and Phase 09.1 access grants)
**Plans:** 24/28 plans executed

**Notes**: User decision 2026-10-22: physical isolation, one Supabase project per tenant. Today every tenant shares one project: one `DATABASE_URL`, one `SUPABASE_URL` and service key, one JWKS, one pg-boss queue (process-wide singletons in `packages/core/server`, `apps/api/src/env.ts` and `apps/web/lib/supabase/server.ts`), and one `supabase db push` in `deploy-api.yml`. Intended flow: when the super_admin creates a tenant, they fill in the access information of that tenant's project and the system loads everything into it (schema, roles, Auth configuration, buckets, baseline rows); and a migration must reach every tenant database without per-project manual work.

Open decisions for `/gsd-discuss-phase` (found mapping the coupling on 2026-10-22; none is decided yet):

1. **Identity.** Phase 08.1 made one `auth.users` identity hold memberships in several tenants. With one Auth per project that cannot hold: the same e-mail in two tenants becomes two independent accounts. Decide what happens to 08.1's join-with-existing-identity flows, per-tenant recovery and the shared-identity isolation fixture.
2. **Control plane.** What stays in today's database: `tenants`, `tenant_domains` (host to tenant to project, resolved before any tenant database is reachable, including the gateway webhook and public sign-up by slug), `platform_admins` and the super_admin session, the tenant project registry, the migration ledger.
3. **Existing tenants.** New tenants only, or also move `rede-demo`, `rede-lab` and the production tenants out of the shared database (data, `auth.users` with password hashes, storage objects, cutover and rollback).
4. **Schema.** Recommended: the same schema in every project, `tenant_id` and RLS kept as defense in depth, so there is one migration set and the fan-out stays simple; the alternative is a single-tenant schema.
5. **Migrations.** A fan-out runner replacing the single `supabase db push`: per-tenant applied-version ledger, order (databases before API and worker), failure isolation, an N-1 compatibility window or a hard stop, dry-run, retries.
6. **Credentials.** Where each tenant's database URL, service key and project ref live (Secret Manager or an encrypted column with KMS), rotation, never logged.
7. **Runtime routing.** Per-request tenant pool resolution with a bounded pool cache against Supavisor and the Cloud Run connection budget in `docs/DEPLOY.md`; `supabaseAdmin`, JWKS and issuer per project; the web's `@supabase/ssr` and Realtime clients receive the tenant's own URL and publishable key.
8. **Worker.** pg-boss polls one database today: one queue per tenant database (the worker walks N databases) or one central queue with tenant routing. Mux, Resend and Vercel stay shared.
9. **Provisioning.** What the bootstrap does (`roles.sql` and the `api_user` role without `BYPASSRLS`, migrations, the Custom Access Token Hook, SMTP, redirect allow-list, signing keys, buckets, Realtime policies, tenant row, modules, first admin), idempotence and resume after a partial failure, and whether creating the project itself stays manual (the Management API through the existing `SUPABASE_PAT` is the later automation).
10. **Cost and quotas.** Supabase bills per project and the Free plan caps active projects; decide the plan of each tenant project.

The ten open questions above were decided in `09.2-CONTEXT.md` (D-533..D-547); the plans below follow those decisions. Hosted proofs (H1..H8) need Igor's accounts and are tracked in `09.2-HOSTED-PROOFS.md`; the contract release (plans 26-27) waits for the production moves of plan 25.

Plans:

**Wave 1** *(the design gate and the migration runner are independent; the API plans never wait for the design gate)*

- [x] 09.2-01-PLAN.md — The D-417 design gate: sketch 014 for the prototype-less database-per-tenant surfaces, its README with the design questions, the MANIFEST row and the blocking-human approval checkpoint (UI-04)
- [x] 09.2-02-PLAN.md — The migration runner and the second local database: the ledgered, checksummed, locked runner, the central set with the registry tables, project 0 and the fail-closed default binding, pgTAP 210 (tracer)

**Wave 2** *(blocked on Wave 1 completion)*

- [x] 09.2-03-PLAN.md — Routing foundations: the sealed credential helper and the re-seal command, the bounded pool cache, the registry resolver with its stale window and fail-closed refusal, the routed tenant lane proved by one request on a second database (tracer)

**Wave 3** *(blocked on Wave 2 completion)*

- [x] 09.2-04-PLAN.md — The explicit lanes: `withAdminTx` with a target, `withPlatformTx`, the classified admin-lane inventory and its guard, the Biome and boundary restriction, `supabaseAdminFor` and project 0
- [x] 09.2-12-PLAN.md — The Management API client behind a provider seam with a fake, the rate limiter, the closed reason catalog and the read-only probe

**Wave 4** *(blocked on Wave 3 completion)*

- [x] 09.2-05-PLAN.md — The tenant-scoped admin sites (tenancy, payments, media) on `{ tenantId }` and the key-routed Storage client
- [x] 09.2-06-PLAN.md — The platform-scoped sites on the platform lane (domains, invites, platform admins) and the seed
- [x] 09.2-08-PLAN.md — Per-project token verification, the host status gate (`preparing`, `updating`, `unavailable`) and the hold-out contracts

**Wave 5** *(blocked on Wave 4 completion)*

- [x] 09.2-07-PLAN.md — The mirror: central and tenant ownership, `pushToTenant` and `pushToCentral`, the create/status/branding sagas and the reconcile job

**Wave 6** *(blocked on Wave 5 completion)*

- [x] 09.2-09-PLAN.md — The jobs: platform and tenant queue scopes, the enqueue routing guard, the worker supervisor with one pg-boss instance per ready project, the per-project daily dispatcher, pgTAP 213

**Wave 7** *(blocked on Wave 6 completion)*

- [x] 09.2-13-PLAN.md — The bootstrap engine: eight idempotent steps with a recorded status, resume, the Auth configuration template, the nullable first-admin creator, pgTAP 212

**Wave 8** *(blocked on Wave 7 completion)*

- [x] 09.2-10-PLAN.md — The routes with no tenant host: the central integration, product and video indexes, the gateway webhook and Mux through them, reserve-then-write, the legacy lane form removed, pgTAP 214
- [x] 09.2-11-PLAN.md — The Send Email Hook per project, public sign-up by slug through the mirror, and the allow-list adapter and reconcile per project

**Wave 9** *(blocked on Wave 8 completion)*

- [x] 09.2-14-PLAN.md — The panel API: pre-check, create with a project ref, the database overview, verify, resume, replace credentials, the health job and the break-glass reissue
- [x] 09.2-17-PLAN.md — The web side: per-host Supabase coordinates for the SSR client, Realtime, CSP, icons and uploads, and the last-good host cache

**Wave 10** *(blocked on Wave 9 completion; web plans follow the API plans so a pending design gate never blocks them)*

- [x] 09.2-15-PLAN.md — The migration fan-out ("migrar todos") with a version per tenant, the image manifest, the schema gate and its retry job
- [x] 09.2-18-PLAN.md — Web: the "Novo tenant" wizard gains the Projeto Supabase field, the pre-check, the manual access fields and the database task (behind the design gate)

**Wave 11** *(blocked on Wave 10 completion)*

- [x] 09.2-16-PLAN.md — The deploy workflows around the fan-out: the Job-or-revision decision, the migrate Job, the release preflight, the isolated homolog and the repository guards
- [x] 09.2-19-PLAN.md — Web: the Banco tab (overview, preparation steps, credentials and the replace sheet) and the tenant frame (behind the design gate)
- [x] 09.2-22-PLAN.md — The move tool's copy engine: catalog-derived order, accounts with their hashes, Storage, the origin rewrite, queued jobs and verification on two local databases

**Wave 12** *(blocked on Wave 11 completion)*

- [x] 09.2-20-PLAN.md — Web: the tenant list's Banco column, filter and header pill, and the Status tab guard (behind the design gate)
- [x] 09.2-23-PLAN.md — The move state machine: suspension, quiescence, cutover, rollback, recopy, the single deleting path and the central-clean check, the server-side refusal for a moving tenant, pgTAP 215

**Wave 13** *(blocked on Wave 12 completion)*

- [x] 09.2-21-PLAN.md — Web: the "Comunidade em atualização" and "em preparação" screens and the matching login and sign-up cards (behind the design gate)
- [x] 09.2-24-PLAN.md — Documentation: the PROJECT.md amendment, the per-project connection budget, the release and move runbooks and the hosted-proofs checklist

**Wave 14** *(human gates; blocked on Wave 13 completion)*

- [ ] 09.2-25-PLAN.md — Human gates: the hosted prerequisites, the homolog rehearsal, the production release and each production move, and the contract gate (human-only; no agent performs a hosted act)

**Wave 15** *(contract release; blocked on the contract gate opened in Wave 14)*

- [ ] 09.2-26-PLAN.md — Contract A: the Phase 08.1 shared-identity flows leave the API and the kernel, the guard, and the SQL contract migration shipped on its own

**Wave 16** *(blocked on Wave 15 completion)*

- [ ] 09.2-27-PLAN.md — Contract B: the retired screens, the restored Phase 1 sign-up line, the shared contracts and the e2e cases

**Wave 17** *(blocked on Wave 16 completion)*

- [ ] 09.2-28-PLAN.md — Exit gate: the structural isolation invariants on both databases, the 320px layout measurements, the mechanical coverage check and the full `pnpm verify`

### Phase 09.3: Pendências de backend do FRONT.pdf (INSERTED)

**Goal**: The five corrections of the client's FRONT.pdf that the front could not finish alone become real: an admin can delete an event and delete an archived community (today both buttons say "Em breve"), the event schedule and the highlight name accept the longer limits the client asked for, and the app icon installed on Android fills the whole circle instead of showing a band of the primary colour. All five were listed by whoever merged FRONT-AJUSTES on 2026-10-21 (`docs/pendencias-backend.md`, items 3 and 11 to 14; the PDF "Pendências de backend - FRONT.pdf").
**Requirements**: PEND-01, PEND-02, PEND-03, PEND-04, PEND-05, PEND-06, PEND-07, PEND-08, PEND-09, PEND-10, PEND-11, PEND-12, PEND-13, PEND-14
**Depends on:** Phase 09.2 (runs after it: it ships migrations and the 09.2 runner `migrateAll` is how a migration reaches every tenant project; one local Supabase stack, so the phases do not overlap in execution), and the FRONT-AJUSTES commit `0211d871` already on master (the disabled buttons, the editor's icon preview and the forms that read the two limits from the contract)
**Plans:** 9/9 plans executed (closed by developer closure 2026-10-27: verification human_needed 7/7; the 7 hosted and real-device UAT rows are Igor's, see 09.3-UAT.md; the full e2e has 30 tests red on the pre-phase code too; follow-up quick 261027-c8f closed review WR-03)
**UI hint**: yes, small: the two disabled "Excluir" buttons become live with a confirmation, and nothing else changes on screen. The existing `components/pending/PendingDeleteButton` is the seam; the confirmation is a new surface, so plan-phase will stop at the UI-SPEC gate first (run `/gsd-ui-phase 09.3`, then plan-phase again).
**Success Criteria** (draft, to be confirmed in discuss-phase):

  1. An admin (whoever can edit events) deletes an event from its form or from its cancelled notice, confirms, and lands on the list; the event is gone from lists, detail, calendar export, reminders, notifications and photos, a member's saved link answers "not found", and its RSVPs and check-ins are still in the database (D-214).
  2. An admin (whoever manages communities) deletes an archived community from its page or form after a confirmation; a community that is not archived cannot be deleted; its publications leave Início, Explorar, Reels, the lists and the post page; what happens to its members, highlights, pinned stories and Loja links is the decided one, and tested.
  3. A schedule with more than 30 moments (up to the new limit) saves from the form, through the API and into the database; one past the limit is refused by all three with the same message.
  4. A highlight name longer than 15 characters (up to the new limit) saves from "Publicar story" and from the highlight manager; one past the limit is refused by all three; a long name shows cut with an ellipsis under its circle.
  5. The icon the app's editor sends reaches the API with an "own art" marker stored in the tenant's branding, and the Android icon (`maskable512`) of that tenant fills the square when the art is opaque; a transparent, logo-derived or unmarked icon keeps the margin; tenants that already have an icon are not touched until their admin saves the editor again.
  6. Every new route, query and migration has a cross-tenant negative test (pgTAP and integration): no tenant deletes, reads or re-derives another tenant's event, community or icon.
  7. The release order (migrations on every tenant project, then API and worker, then web) and its rollback limit are written in `docs/DEPLOY.md`, and `docs/pendencias-backend.md` marks items 3, 11, 12, 13 and 14 as done.

**Notes**: Inserted 2026-10-26 by user decision, right after merging the FRONT-AJUSTES commit `85a4b81c` into master (`0211d871`, conflicts resolved in `VideoPlayer.tsx`, `affected-map.json`, `messages.test.ts` and the doc). Numbered 09.3 and placed after 09.2 by hand: `phase.insert` after a decimal nests (09.2.1), so it ran after Phase 9 and the block was moved. STATE stays on 09.2, which is still executing (plan 25, Igor's hosted proofs): plan-phase can run ahead, execute-phase waits for 09.2 to close.

The six open questions were decided in `09.3-CONTEXT.md` (D-548..D-565, 2026-10-26): any event can be deleted, silently, and its RSVPs and check-ins keep counting for the member; an archived community is deleted only when no active Loja product unlocks it, and its publications go with it; both confirm with the existing `ConfirmDialog`; the limits are 200 moments and 50 characters; the icon editor sends an "own art" marker stored in the branding and nothing is backfilled; items 1, 2, 4, 5, 6 and 8 of `docs/pendencias-backend.md` stay out. Proposed split for plan-phase to confirm: wave 1, the two limit migrations with their constants and tests, and the icon marker with the worker rule; wave 2, delete event and delete community (routes, services, read filters, tests); wave 3, the two buttons made live, the DEPLOY.md order and notes, the update of `docs/pendencias-backend.md` and the exit gate with `pnpm verify`.

Plans:

**Wave 1** *(the schedule limit and the icon marker are independent; planned 2026-10-26, executes after Phase 09.2 closes)*

- [x] 09.3-01-PLAN.md — The event schedule limit from 30 to 200 moments in the contract, the API and the database CHECK `events_schedule_chk` (migration generated at execution), with the 200-row form test (PEND-08, tracer)
- [x] 09.3-02-PLAN.md — The Android icon: the `icon_art` upload kind, the `iconOwnArt` branding marker, the worker's full-bleed `maskable512` for an opaque own icon, and the editor's three call sites; no migration, no backfill (PEND-10, PEND-11, PEND-12, PEND-13, tracer)

**Wave 2** *(blocked on Wave 1 completion)*

- [x] 09.3-03-PLAN.md — The highlight name limit from 15 to 50 characters in the contract, the service and the CHECK `story_highlights_title_chk`, the ellipsis under the circle and the whole name wrapping in the opened viewer header (PEND-09, tracer)

**Wave 3** *(blocked on Wave 2 completion)*

- [x] 09.3-04-PLAN.md — Delete event: `DELETE /v1/events/{id}` silent soft delete, the isolation inventory row and sweep, pgTAP 146, the member "Sua atividade" migration that keeps a deleted event counting (D-550) and the route-driven reminder skip (PEND-01, PEND-02, PEND-03, PEND-13, tracer)

**Wave 4** *(blocked on Wave 3 completion)*

- [x] 09.3-05-PLAN.md — Delete community: `DELETE /v1/communities/{id}` for an archived community only, with `FOR UPDATE`, the `not_archived` and `unlock_active` refusals (five names plus the total) and the highlight id filter (PEND-04, PEND-06, PEND-13, tracer)
- [x] 09.3-07-PLAN.md — The web "Excluir evento": the `DeleteEventControl` island with the existing `ConfirmDialog`, its server action, the catalog lines and the not-found end-to-end case (PEND-07, PEND-03, tracer)

**Wave 5** *(blocked on Wave 4 completion)*

- [x] 09.3-06-PLAN.md — A deleted community's publications leave Início, Reels and the post page: the `app.community_deleted_ids()` function, the RESTRICTIVE `feed_posts` policy, the WHERE predicates, the replaced `app.feed_locked_post_community`, pgTAP 112 and the 090 and 130 re-runs (PEND-05, PEND-13, tracer)
- [x] 09.3-08-PLAN.md — The web "Excluir comunidade" with the second dialog for the Loja refusal; `PendingDeleteButton` deleted; the affected-map update (PEND-07, PEND-13, tracer)

**Wave 6** *(blocked on Wave 5 completion)*

- [x] 09.3-09-PLAN.md — The DEPLOY.md "Phase 09.3 release" section (order, rollback limit, the Android icon notice), `docs/pendencias-backend.md` items 3, 11, 12, 13 and 14 marked done, and the exit gate `pnpm verify` (PEND-14, PEND-12, PEND-13)

**Cross-cutting constraints:**

- D-561: the migration only widens a CHECK, so every existing row satisfies it and an old API on the new database keeps working; D-544 [informational]: it reaches every tenant project through the ledgered `migrateAll`, databases before API and worker

### Phase 09.4: Projeto do tenant no Supabase do cliente (INSERTED)

**Goal**: A tenant can run on a Supabase project that lives in its own Supabase account: the platform operator registers the project together with a scoped personal access token limited to that one project, the platform stores the token sealed and uses it, and only it, for every Management API call about that project, while the projects of the platform's own organisation keep the platform token and its organisation pin.
**Requirements**: CTK-01, CTK-02, CTK-03, CTK-04, CTK-05, CTK-06, CTK-07, CTK-08, CTK-09, CTK-10, CTK-11, CTK-12, CTK-13, CTK-14, CTK-15, CTK-16, CTK-17, CTK-18, CTK-19, CTK-20, CTK-21, CTK-22, CTK-23, CTK-24, CTK-25, CTK-26, CTK-27, CTK-28, CTK-29, CTK-30, CTK-31, CTK-32, CTK-33, CTK-34, CTK-35, CTK-36, CTK-37, CTK-38, CTK-39, CTK-40, CTK-41, CTK-42 (plus UI-04 for the sketch gate)
**Depends on:** Phase 09.2 (the project registry, the `ProjectProvider` seam, the bootstrap, the health job, the credential replacement and the move tool that this phase extends; the hosted proofs of 09.2 plan 25 come first)
**Plans:** 17/17 plans executed (planned 2026-10-27; execution waits for 09.2 plan 25, D-579)
**UI hint**: yes, small: the "Novo tenant" form and the Banco tab gain the choice "Projeto da plataforma" or "Projeto do cliente", the token field and the token state (valid, expiring, revoked). plan-phase will stop at the UI-SPEC gate first (run `/gsd-ui-phase 09.4`, then plan-phase again).

**Notes**: Inserted 2026-10-27 by user decision. Numbered 09.4 by hand: `phase.insert` after a decimal nests (09.3.1), and the `projects` of a customer's own account were Deferred in `09.2-CONTEXT.md` ("the platform token would not reach them"). STATE stays on 09.2 plan 25: plan-phase can run ahead, execute-phase waits for 09.2 to close.

Decided by Igor on 2026-10-27: the credential is a Supabase scoped personal access token limited to ONE project (the changelog of 2026-10-06 makes scoped tokens generally available; expiry up to one year; the token loses access when its creator does), never an account-level token; a customer project is always on the Pro plan; Igor manages the customer's database himself in most cases, so he creates the token and pastes it into the panel; the customer is the owner of the project and answers for it.

Scope found reading the code on 2026-10-27 (to be decided in `/gsd-discuss-phase 09.4`):

1. **Provider per project.** `getProjectProvider()` and the env singleton (`SUPABASE_PAT`, `SUPABASE_ORG_SLUG`) become a provider built from the project's own token; callers: health, precheck, credentials, reissue, move target, tenant creation.
2. **Organisation pin per project.** `SUPABASE_ORG_SLUG` stays the platform's organisation; a customer project stores its own and a project that no longer reports it is refused.
3. **Registry.** New columns on `platform.projects` (owner, organisation, sealed token with the AAD `<id>:mgmt_token`), a central migration, the re-seal command and the credential replacement cover the token.
4. **Redirect allow-list.** `authAllowListFor` reads `SUPABASE_PAT`; it must use the project's token (reconcile and domain verification included).
5. **Rate limiter.** One limiter of 100 requests a minute per process is built for one token; it becomes one per token.
6. **Errors and health.** 401 and 403 both map to `forbidden`, the same as `org_mismatch`; a revoked or expired customer token needs its own kind, and the health job and the panel show "token inválido" or "token vencendo" apart from "project down", with the action to replace the token.
7. **Panel.** The project choice, the token field, the error copy that today names "the platform's organisation", all in `pt-BR` catalogs, behind the UI gate.
8. **Operations.** The move tool, `scripts/reissue-credentials.ts` and `scripts/probe-management-api.ts` assume the platform token.
9. **Proofs and docs.** Tests of organisation mismatch per project, pgTAP for the new columns, `docs/DEPLOY.md`, and a hosted proof with a second real Supabase account.

Open for discuss-phase: which permissions the scoped token needs per endpoint (the INTEGRATE list of `COVERAGE.md`; the per-endpoint table of Supabase was not read), how far ahead the panel warns before the expiry, whether the organisation slug is read from the project or typed, and the way back from a customer project to a platform one with the move tool.

Plans:

**Wave 1** *(independent: the probe and the hidden prompt, the registry, the contracts and the sketch gate; planned 2026-10-27)*

- [x] 09.4-01-PLAN.md — The hidden terminal prompt `scripts/lib/read-secret.ts`, the `platform:probe --scoped` mode (21 operations, allowed or denied with the status, never a write) and the P1..P8 ledger; Igor runs the probe once (CTK-06, CTK-07, CTK-42, tracer, `autonomous: false`)
- [x] 09.4-02-PLAN.md — The registry: owner, per-project organisation pin, sealed token and typed expiry on `platform.projects`, the token-check outcome on `platform.project_health`, the append-only token audit table, one generated and one hand-written central migration, pgTAP 216 and the [BLOCKING] schema gate (CTK-24, CTK-28, tracer)
- [x] 09.4-03-PLAN.md — The shared contracts: `tokenState` with one 30-day constant, `tokenExpiryIsValid`, thirteen reason codes, the six pre-check reasons, strict token inputs and token-free optional answer fields (CTK-16, CTK-26, CTK-29, CTK-33, tracer)
- [x] 09.4-04-PLAN.md — Sketch 015: the 18 prototype-less customer-project frames, the README with `approved: false` and Igor's recorded approval (UI-04, `autonomous: false`)

**Wave 2** *(blocked on the contracts)*

- [x] 09.4-05-PLAN.md — The adapter: learn-and-pin organisation, `token_invalid` and `token_forbidden` by code only, `GET /v1/projects` as the 21st operation, the 09.4 coverage matrix, the thirteen-code catalog and the fake provider that mirrors tokens, organisations and listing (CTK-11, CTK-12, CTK-13, CTK-15, CTK-29, CTK-30, tracer)

**Wave 3** *(blocked on the registry and the adapter)*

- [x] 09.4-06-PLAN.md — `getProjectProviderFor` with a bounded cache and a limiter per token, bootstrap, reissue and credentials resolved per project, the allow-list of a customer project through its own provider, and the grep gate that keeps the platform token in three files (CTK-13, CTK-22, CTK-23, CTK-27, tracer)

**Wave 4** *(blocked on the resolver)*

- [x] 09.4-07-PLAN.md — The token kernel: `validateCustomerToken` (date, prefix, project read, listing check, learned pin), `registerCustomerProject`, the audit append, the re-seal column and the log redaction (CTK-09, CTK-10, CTK-12, CTK-21, CTK-25, CTK-28, tracer)

**Wave 5** *(blocked on the token kernel)*

- [x] 09.4-08-PLAN.md — Health on its own axis: a dead token is a token state and never an outage, one check refreshes both, one `project.token.state_changed` line, and sign-in, the host answer and the migration fan-out proven unaffected (CTK-17, CTK-18, CTK-19, CTK-21, CTK-33, tracer)
- [x] 09.4-09-PLAN.md — Journey 1: the pre-check and the creation of a tenant on a customer project, the token sealed with its learned pin in the same transaction, refusals mapped to their field (CTK-01, CTK-14, tracer)
- [x] 09.4-11-PLAN.md — Journey 3: `pnpm platform:set-owner` (owner change, organisation re-pin, `--register` of a move target, `--dry-run`), the hidden prompt, copying nothing (CTK-03, CTK-04, tracer)
- [x] 09.4-12-PLAN.md — Journey 2: the move to a customer target (registered ahead or typed locally, fail-closed in the Job) and the way back proven not to touch the customer's account (CTK-02, CTK-05, tracer)

**Wave 6** *(blocked on the create and health plans)*

- [x] 09.4-10-PLAN.md — "Substituir token": validate against the project and the registered organisation, then replace, drop both caches, refresh both states and re-run the allow-list reconcile clearing only the `allow_list` errors that now succeed (CTK-19, CTK-20, CTK-27, tracer)
- [x] 09.4-13-PLAN.md — The panel read side: owner, organisation and token summary in the Banco answer, the token state on the list row, "Banco com problema" widened in step with `tokenState`, and the source scan that keeps the token axis out of member paths (CTK-14, CTK-33, CTK-34, CTK-41, tracer)

**Wave 7** *(web, blocked on the sketch approval of plan 04)*

- [x] 09.4-14-PLAN.md — The shared UI: every catalog string of the UI-SPEC, `TokenPill`, `TokenHowTo`, the write-only `ProjectTokenFields` and the catalog test whose permission guard stays red until Igor's probe (CTK-08, CTK-29, CTK-35, CTK-39, CTK-40, tracer)

**Wave 8** *(web, blocked on the shared UI)*

- [x] 09.4-15-PLAN.md — The wizard: the owner choice, the token and expiry fields with the token in memory only, the Resumo rows and the three customer failure sentences (CTK-31, CTK-32, CTK-38, tracer)
- [x] 09.4-16-PLAN.md — The Banco tab and the list: Dono and Organização, the Token de acesso card, the "Substituir token" sheet and the "Token: …" pill on the header and the list (CTK-14, CTK-34, CTK-36, CTK-37, CTK-40, CTK-41, tracer)

**Wave 9** *(release and close)*

- [x] 09.4-17-PLAN.md — The `docs/DEPLOY.md` "Phase 09.4 release" section, the ledger steps and advisories, the static gates and, after Igor's probe, the permission sentence and the exit gate (CTK-08, CTK-42, `autonomous: false`)

**Cross-cutting constraints:**

- D-579: execution starts only after Phase 09.2 plan 25 closes; this phase edits the provider, health, move, allow-list and credential code 09.2 delivered; STATE stays on 09.2 plan 25
- D-566 [informational]: reversibility `costly`; the owner concept is carried by the registry columns of plan 02 into every project-aware call site
- The phase closes `human_needed` while any hosted-proof row P1..P8 is pending; only Igor writes `passed`; `token-messages.test.ts` has one expected-red test until P1 and plan 17

### Phase 10: Rede Social - Member Stories and Communities

**Goal**: With "Rede social" on, members also publish stories and create their own communities, and a community only accepts publications from its owner: the creator for a member-created community, any `admin_tenant` for an organization community (D-706).
**Scope**: Post-MVP (user decision 2026-09-25).
**Depends on**: Phase 9
**Requirements**: MCOMM-01, MCOMM-02, MCOMM-03, MCOMM-04, MCOMM-05, MCOMM-06, MCOMM-07, MCOMM-08, MCOMM-09, MCOMM-10, MCOMM-11, MSTORY-01, MSTORY-02, MSTORY-03, MSTORY-04, MSTORY-05, MSTORY-06, MSTORY-07, MSTORY-08, MSTORY-09, MPUB-01, MPUB-02, MPUB-03, MPUB-04, MPUB-05, MPUB-06, MPUB-07 (plus UI-04 for the sketch gate); promotes V2-CONT-02 and lifts the "member-created stories" exclusion (user decision 2026-09-25)
**Plans:** 15/15 plans executed 2026-11-11/12 and the phase CLOSED 2026-11-12 by developer closure (Igor: "se ja estiver pronto, fechar fase 10"); review fixes WR-01/02/06 and quick 261112-kuk (MPUB-04 database write gates, the ninth migration) landed; verification human_needed 28/28; real-device proofs P1..P9 in 10-MANUAL-PROOFS.md stay pending and are his
**Success Criteria** (what must be TRUE):

  1. With `social` on, a member can publish stories. Início's grouped circle stays admin-only (the organization's voice); a member's active stories show in Explorar for their followers, one circle per author (Instagram model), built on 05.2's grouped viewer.
  2. With `social` on, a member can create a community (and its highlights, per 05.2).
  3. Only a community's owner can publish in it: posts, stories and highlights. For a community created by a member the owner is the creator alone (`communities.created_by_user_id`); for a community created by `admin_tenant` (the organization's voice) it is any `admin_tenant` of the tenant, because a second admin is the organization's voice too (D-706, user decision 2026-11-10, refining the original "only the creator, for admin and member communities alike"). Other members (and an admin on a member community) see and interact (like, comment) but get no publish control there and a 403 from the API if they try.
  4. Turning `social` off stops new member stories and communities; existing member communities stay readable.

**UI hint**: yes — member story composer and create-community entry points, gated by the module; Explorar story row.
**Research needed**: Light — reuse 05.1's composer and community form; the change is the permission seam (creator-scoped publishing).
**Notes**: Open question for discuss-phase: does `admin_tenant` keep moderation powers (archive, delete content) over member-created communities even though it cannot publish in them? Recommended: yes, moderation stays with the tenant (MODER-04, Phase 11). Source: user requests 2026-09-25; numbered 05.4 until the MVP cut the same day.
**Amended 2026-11-10 (Phase 10 discuss and planning, `10-CONTEXT.md` D-701..D-718):** the owner rule of criterion 3 is stated per community kind (D-706); the admin keeps moderation over member content and the log row ships in THIS phase: soft-deleting any member story and archiving or removing any member-created community with a `moderation_log` row is MSTORY-09, MCOMM-10 (plus MCOMM-11, the single-post removal), so MODER-04 is split again and Phase 11 keeps the reports queue and "block author" (Phase 11's criterion 4 and Executar list are re-read at its own planning).

Plans:
**Wave 1**

- [x] 10-01-PLAN.md — Sketch gate 020: the 55 prototype-less frames drawn from the UI-SPEC (UI-04, wave 1)
- [x] 10-03-PLAN.md — Schema A: `communities.kind`, the sentinel position, the member gates, the hidden-creator definer, the third post audience and the allow-list update guard; pgTAP 230 and 232 (MCOMM-01, 07, 08, MPUB-04, 07, tracer, BLOCKING schema push, wave 1)

**Wave 2** *(blocked on Wave 1 completion)*

- [x] 10-02-PLAN.md — Sketch 020 README, manifest row and Igor's approval, `autonomous: false` (UI-04, wave 2)
- [x] 10-04-PLAN.md — Schema B: `stories.visibility` and the audience gate with the highlight branch (A10 measurement), the story media gate (A5), the moderation vocabulary and kernel entries; pgTAP 231 and 154 (MSTORY-04, 08, MPUB-04, MCOMM-10, MSTORY-09, tracer, BLOCKING schema push, wave 2)

**Wave 3** *(blocked on Wave 2 completion)*

- [x] 10-05-PLAN.md — The creator rule in the API: permission composition, the kind stamp, the post owner seam, the per-member limit with its kernel seam, the owner predicates and the moderator's community log rows (MCOMM-01, 05, 06, 10, MPUB-01, 02, 03, 05, tracer, wave 3)

**Wave 4** *(blocked on Wave 3 completion)*

- [x] 10-06-PLAN.md — The read side: the creator projection, the viewer flags, the quota, the organization-only reorder, the explicit liveness and viewer-block predicates, the Reels lanes, and the separable moderator removal of one community post (MCOMM-02, 03, 04, 07, 08, 09, 11, tracer, wave 4)
- [x] 10-11-PLAN.md — Web foundations: the platform community limit, the three moderation log kinds, the third audience in the feed badge and the web half of A7 (MCOMM-05, 08, 10, MSTORY-04, 09, UI-04, tracer, wave 4)

**Wave 5** *(blocked on Wave 4 completion)*

- [x] 10-07-PLAN.md — Member stories write: the stamp, the organization-only Início reads, the zero-notification guard, the story and cover media seam, the delete transaction with its log row and the author projection (MSTORY-01, 02, 05, 07, 09, tracer, wave 5)
- [x] 10-13-PLAN.md — Web communities: the create entry and member form, the limit notice and screen, the chips, the card byline and the organization-only reorder (MCOMM-01 to 06, MPUB-05, UI-04, tracer, wave 5)

**Wave 6** *(blocked on Wave 5 completion)*

- [x] 10-08-PLAN.md — The Explorar authors read and the lazy group read, the moderator's cursor, the block filters, the A10 measurement and index, and the isolation inventory (MSTORY-03, 04, 08, MPUB-05, 07, tracer, BLOCKING schema push, wave 6)

**Wave 7** *(blocked on Wave 6 completion)*

- [x] 10-09-PLAN.md — The highlight owner seam: the creator's own story in their own community's highlight, the IDOR guards, the place-dependent curator flag and the organization-only catalog (MSTORY-06, MPUB-01, 06, MCOMM-06, tracer, wave 7)

**Wave 8** *(blocked on Wave 7 completion)*

- [x] 10-10-PLAN.md — The backend proof: the seed, the two-tenant sweep, the `social` off and on matrix, the migration proofs and the DEPLOY release order with the web-first A7 exception (MPUB-05, 07, tracer, wave 8)
- [x] 10-12-PLAN.md — Web stories: the Explorar row with the own circle, the viewer menus and delete dialogs, the member publish screen, the destination and visibility notice, the highlight checklist and "Seus stories" (MSTORY-01, 03, 06, 09, MPUB-02, UI-04, tracer, wave 8)

**Wave 9** *(blocked on Wave 8 completion)*

- [x] 10-14-PLAN.md — Web community page: the creator's controls from the viewer flags, the member composer inside a community, the byline, the lifecycle and moderator confirmations, curation and the off and blocked states (MCOMM-06, 07, 10, MPUB-01, 03, 05, 06, UI-04, tracer, wave 9)

**Wave 10** *(blocked on Wave 9 completion)*

- [x] 10-15-PLAN.md — Browser journeys, the exit gate `pnpm verify` and the owner's manual-proofs ledger (MCOMM-01, 08, MSTORY-01, 03, MPUB-01, 05, 07, UI-04, tracer, wave 10)

**Cross-cutting constraints:**

- Precondition for every task (D-33, D-365, UI-04): `grep -q '^approved: true' .planning/sketches/020-phase-10-designed-screens/README.md` succeeds; if it does not, the executor stops and reports that the sketch gate of plan 02 is pending; it is also the FIRST clause of every verify command of this plan

### Phase 10.1: Rede Social - Ingresso pago do evento pela Kiwify (INSERTED)

**Goal:** An event can be linked to a Kiwify product (not a store product of the system); a member's presence is confirmed only after that product's purchase is approved, matched by the gateway product id and the buyer's e-mail; a refund or chargeback removes the presence and frees the seat; a payment that arrives at a full event still confirms; an event with no linked product keeps the automatic RSVP.
**Requirements**: TICK-01..TICK-24
**Depends on:** Phase 10 (and, for the base it extends, Phase 06 events and Phase 09.1 payment gateway)
**Plans:** 19/19 plans executed (gap closure 10.1-16..10.1-19 planned 2026-11-13 from `10.1-VERIFICATION.md`: CR-01 blocking, WR-01 and WR-03 advisories; WR-02, WR-04 and IN-01 stay open advisories)

Plans:
**Wave 1**

- [x] 10.1-01-PLAN.md — Schema and vocabularies: the `event` mapping kind, the origin and order columns, the reference price (expand-only migrations, pgTAP 205 and 233)
- [x] 10.1-09-PLAN.md — Sketch 021: the 71 frames of the prototype-less Phase 10.1 surfaces

**Wave 2** *(blocked on Wave 1 completion)*

- [x] 10.1-02-PLAN.md — The closed door in the database: member-lane policies, the paid helper, the re-created guard and the RSVP refusal codes
- [x] 10.1-10-PLAN.md — Sketch 021 README, manifest row and the blocking approval gate (Igor's hand)

**Wave 3** *(blocked on Wave 2 completion)*

- [x] 10.1-03-PLAN.md — The two doors: `events_enter` and `events_check_in` refuse a non-holder of a paid event before any guess is counted

**Wave 4** *(blocked on Wave 3 completion)*

- [x] 10.1-04-PLAN.md — The SQL definers: gateway grant and revoke, courtesy, lock and reset, holders, tenant-pinned reads, hardening and cross-tenant pgTAP

**Wave 5** *(blocked on Wave 4 completion)*

- [x] 10.1-05-PLAN.md — The webhook branch `applyTicket`, the Eventos recentes list for tickets, manual release and the `payments.ticket_confirmed` notice

**Wave 6** *(blocked on Wave 5 completion)*

- [x] 10.1-06-PLAN.md — The mapping service and routes, the reference price on the event and the delete lifecycle

**Wave 7** *(blocked on Wave 6 completion)*

- [x] 10.1-07-PLAN.md — The events read model (paid, link, own origin, edit-read ticket object, attendee marks with the over-limit rank) and the courtesy routes

**Wave 8** *(blocked on Wave 7 completion)*

- [x] 10.1-08-PLAN.md — The web server-side view-models, the contract publish and `next build` once

**Wave 9** *(blocked on Wave 8 completion)*

- [x] 10.1-11-PLAN.md — UI: the Ingresso section of the event form and its second write

**Wave 10** *(blocked on Wave 9 completion)*

- [x] 10.1-12-PLAN.md — UI: the member's page (Pago tag, paid zone, Presença confirmada, live swap)

**Wave 11** *(blocked on Wave 10 completion)*

- [x] 10.1-13-PLAN.md — UI: the closed-door screens, the bell row and the ticket rows of Eventos recentes with the manual release

**Wave 12** *(blocked on Wave 11 completion)*

- [x] 10.1-14-PLAN.md — UI: Participantes (origin marks, Liberar presença, Remover cortesia, Acima do limite)

**Wave 13** *(blocked on Wave 12 completion)*

- [x] 10.1-15-PLAN.md — End-to-end spec, neutrality extension, release notes, owner's ledger and the phase exit gate

**Wave 14** *(gap closure — CR-01 of `10.1-VERIFICATION.md` (TICK-06 database clause) and the advisory WR-01 (TICK-11 manual path); blocked on Wave 13 completion)*

- [x] 10.1-16-PLAN.md — CR-01: the attendance guard refuses a member's change of `origin`, `order_provider`, `order_ref` or `refunded_at` on their own row (42501, `event_attendances_bookkeeping_locked`) before the bookkeeping exit; one new migration, pgTAP for ticket and courtesy rows with the definers and the service-role upgrade as positive controls
- [x] 10.1-17-PLAN.md — WR-01: the manual release of a ticket takes the order advisory lock and re-checks the applied refund inside its own transaction, through one helper shared with the apply job, with a deterministic race test

**Wave 15** *(gap closure — advisory WR-03 (TICK-09 label); blocked on Wave 14 completion: it extends the same pgTAP file as plan 16)*

- [x] 10.1-18-PLAN.md — WR-03: `app.event_gateway_grant` answers a repeated order as `already_in` before the cancelled and ended returns; one new migration, pgTAP and webhook-path cases

**Wave 16** *(gap closure — release notes and exit gate; blocked on Wave 15 completion)*

- [x] 10.1-19-PLAN.md — Release notes for the two new migrations (eleven files), owner ledger rows P20 and P21 for the proofs and the open advisories, and the gap-round exit gate

**Cross-cutting constraints:**

- Precondition for every task (D-33, D-365, UI-04): `grep -q '^approved: true' .planning/sketches/021-phase-10.1-designed-screens/README.md` succeeds; if it does not, the executor stops and reports that the sketch gate of plan 10 is pending; it is also the FIRST clause of every verify command of this plan

### Phase 10.2: Abertura das inscrições do evento com contagem regressiva (INSERTED)

**Goal:** A paid event (one with a linked Kiwify product) gets an optional registration-opening date set by `admin_tenant` in the event form. Before it, members see the event with an "Em breve" tag and a live countdown in days, hours and minutes to the opening, and cannot buy (the API does not return the purchase link); after it, a member who holds a presence sees a countdown to the event. A payment that arrives before the opening, through a direct link, still confirms the presence and is marked for the admin. Free events and events with no opening date behave exactly as today.
**Scope**: Post-MVP, additive. Requested by Igor on 2026-11-13, right after Phase 10.1 closed; it extends that phase's event page, event form and Kiwify link.
**Depends on:** Phase 10.1 (the paid event, its Kiwify product link, the `Comprar ingresso` flow and the closed doors), Phase 06 (events)
**Requirements**: OPEN-01..OPEN-27
**Success Criteria** (what must be TRUE):

  1. In the event form of a paid event, `admin_tenant` can set an optional "Abertura das inscrições" date and time, in the tenant's time zone and before the event's start. With no date, purchase opens at once and every existing event behaves as today.
  2. Before the opening, the member sees the event (card and page) with an "Em breve" tag and a live countdown in days, hours and minutes to the opening. The API does not return the purchase link and the page shows no `Comprar ingresso` button. At zero the page swaps to the button by itself, with the countdown starting from server time and not from the device clock.
  3. A payment that arrives before the opening (a direct Kiwify link) confirms the presence like any other, and the participants list marks it "antes da abertura". Refund, chargeback, courtesy and the closed doors of Phase 10.1 are unchanged.
  4. Once the event has presences the opening date cannot be changed (the same lock as the product with tickets sold; discuss-phase fixes whether a courtesy counts). Free events show no tag and no opening countdown.
  5. After the opening, a member who holds a presence (payment or courtesy) sees a countdown in days, hours and minutes to the event, on the event page and on the "Meus eventos" cards (today they only say "Faltam N dias").

**UI hint**: yes. The "Abertura das inscrições" field in the event form, the "Em breve" tag and the countdown on the card and the page, the countdown to the event for presence holders, the "antes da abertura" mark in Participantes. Prototype-less: needs a UI-SPEC and a sketch before planning.
**Research needed**: Light. Everything it touches exists in Phase 10.1 (event form, member page, Kiwify link, read model); the new parts are one nullable column on the event, the server-time countdown and the live swap.
**Notes**: Igor's decisions of 2026-11-13: (1) paid events only, free events do not change; (2) the date is optional, no date means open at once; (3) a payment before the opening confirms the presence anyway and is flagged; (4) no change once there are registrants. Assumed unless he objects: the countdown to the event shows on the event page and on "Meus eventos"; no "as inscrições abriram" push. Decision block D-780..D-799 is reserved for this phase (10.1 owns D-740..D-779, Phase 11 continues from D-719). Inserted after Phase 10.1 and executed before Phase 11; the schedule artifact puts execution on 2026-11-16.

**Plans:** 16/16 plans executed (planned 2026-11-13: 16 plans in 10 waves; the database, contract, API, formatter, view-model and hook plans run before the gated UI plans; the five UI plans 12 to 16 wait for the owner's `approved: true` on sketch 022, plan 03)

Plans:
**Wave 1**

- [x] 10.2-01-PLAN.md — Schema: the nullable opening on `events` and the confirmation instant on `event_attendances`, two CHECKs, one generated expand-only migration (pgTAP 234 sections 1 and 2)
- [x] 10.2-02-PLAN.md — Sketch 022: the 43 frames of the prototype-less Phase 10.2 surfaces

**Wave 2** *(blocked on Wave 1 completion)*

- [x] 10.2-03-PLAN.md — Sketch 022 README, manifest row and the blocking approval checkpoint (Igor's hand)
- [x] 10.2-04-PLAN.md — The link decider by the database clock, the readiness definer, the lock trigger and the clear-on-reset (pgTAP 234 sections 3 to 5)

**Wave 3** *(blocked on Wave 2 completion)*

- [x] 10.2-05-PLAN.md — The grant records when a ticket was confirmed (no opening check), the guard knows the column, the delivery marker definer (pgTAP 234 sections 6 to 9)

**Wave 4** *(blocked on Wave 3 completion)*

- [x] 10.2-06-PLAN.md — Contracts and write path: `registrationOpens` in the event body, `opening_locked` and `opening_after_start` in the closed list, the two-connection lock cases
- [x] 10.2-08-PLAN.md — Payments: the `Eventos recentes` marker, an early delivery through the real webhook, the mapping removal clears the date, parallel deliveries

**Wave 5** *(blocked on Wave 4 completion)*

- [x] 10.2-07-PLAN.md — Read models: the opening, the server seed and the readiness fact for paid events only, the edit wall clock, the attendee mark

**Wave 6** *(blocked on Wave 5 completion)*

- [x] 10.2-09-PLAN.md — The pure countdown formatter, the pt-BR catalog keys and their pins
- [x] 10.2-11-PLAN.md — The server clock, the one-timer countdown hook with hidden-tab re-seed and the seed-aware boundary refresh

**Wave 7** *(blocked on Wave 6 completion)*

- [x] 10.2-10-PLAN.md — View models: the `soon` sale state and precedence, the `Em breve` tag and notes, the holder countdown, the two admin marks, `next build` once
- [x] 10.2-12-PLAN.md — The `Abertura das inscrições` field in the Ingresso section (gated on sketch 022)

**Wave 8** *(blocked on Wave 7 completion)*

- [x] 10.2-13-PLAN.md — The live count, the `Em breve` zone and the swap by itself (gated on sketch 022)
- [x] 10.2-15-PLAN.md — `Antes da abertura` in Participantes and Eventos recentes (gated on sketch 022)

**Wave 9** *(blocked on Wave 8 completion)*

- [x] 10.2-14-PLAN.md — The `Em breve` card and hero, the holder's live countdown, the gallery's shared refresh (gated on sketch 022)

**Wave 10** *(blocked on Wave 9 completion)*

- [x] 10.2-16-PLAN.md — The end-to-end spec, the neutrality extension, the `Phase 10.2 release` notes with the Phase 13 note, the owner's ledger and the exit gate

**Cross-cutting constraints:**

- Precondition for every task of plans 12 to 15 and for the e2e task of plan 16 (D-33, D-365, UI-04): `grep -q '^approved: true' .planning/sketches/022-phase-10.2-designed-screens/README.md` succeeds; if it does not, the executor stops and reports that the sketch gate of plan 03 is pending; it is also the FIRST clause of every verify command of those tasks

### Phase 11: Rede Social - Direct Messages, Member Blocking and Reports

**Goal**: With "Rede social" on, members message each other 1:1, block people they don't want to hear from, and are notified about the social activity that concerns them; members can report content and `admin_tenant` moderates member content through a reports queue.
**Scope**: Post-MVP (user decision 2026-09-25); split out of Phases 7 and 8 so the MVP ships without the "Rede social" module.
**Depends on**: Phase 7 (conversations, realtime topics, unread badge, push), Phase 8 (moderation log, tenant-level block), Phase 9 (follow graph, member posts), Phase 10 (member stories and communities)
**Requirements**: CHAT-06, CHAT-07, MODER-04, MODER-05
**Success Criteria** (what must be TRUE):

  1. With the "Rede social" module (`social`, Phase 9) on, a member can start a 1:1 direct conversation with any other member of the same tenant from that member's profile ("Enviar mensagem") and exchange text messages — following is NOT required (user decision 2026-09-25). With `social` off, members talk only to support, as before. It reuses the same conversation schema (`kind = 'direct'`), realtime topics, unread badge and push as the support chat; there is at most one direct conversation per pair of members; the other tenant's members are never reachable (RLS + isolation-suite negative test).
  2. *(Amended 2026-11-04: the block table, the block and unblock, the blocker's content filter and the "Membros bloqueados" list are delivered earlier by Phase 13 (NATIVE-33, D-616), not gated by `social`; what remains here is the block's effect on messaging, following and the profile message button.)* With `social` on, a member can block another member: the blocked member can no longer message them, follow them, or see a message button on their profile, and an existing direct conversation stops accepting messages from them; unblocking restores it. This is distinct from the admin's tenant-level block (Phase 8).
  3. Notification rules account for member authoring: `admin_tenant` posts notify every member as before; a member's post notifies only that author's followers (or nobody — decide in discuss-phase), never the whole tenant (Phase 9, D-476, answers "nobody" until this phase decides: a member's post notifies no one, and the author is told only of a first-level comment on their own post, D-477); "started following you" and "new direct message" are new notification types (both only with `social` on).
  4. With `social` on, `admin_tenant` moderates member content: soft-deletes any member story and archives or removes any member-created community (even though it cannot publish in one, Phase 10), every action written to the moderation log. Removal of member POSTS and the log row for it ship in Phase 9 (SOCIAL-07, D-475); MODER-04 is split accordingly.
  5. *(Amended 2026-11-04: reports of posts and comments, the admin reports list and its dismiss / remove / block-author actions are delivered earlier by Phase 13 (NATIVE-31, D-616); what remains here is reporting a story, a community and a direct message, and "block author" for those subjects.)* With `social` on, a member can report a post, story, community, comment or direct message with a reason, and `admin_tenant` works a reports queue (dismiss / remove content / block author). Promotes V2-MODER-01 (user decision 2026-09-25).

**UI hint**: yes — "Enviar mensagem" on the member profile, direct conversations in the chat list, block/unblock controls, report sheet, admin reports queue.
**Research needed**: Light — reuses Phase 7's chat and notification infrastructure and Phase 8's moderation log; the new parts are one direct conversation per pair of members, member-block enforcement across messaging, follow and profile, and follower fan-out for member-post notifications.
**Notes**: Split out on 2026-09-25 from Phase 7 (criteria 5-7: CHAT-06, CHAT-07, the follower-scoped notification rules) and Phase 8 (criteria 5-6: MODER-04, MODER-05) when the "Rede social" module moved after the MVP. Phase 7's chat schema keeps `kind`, so direct conversations need no migration. **Amended 2026-11-04 (Phase 13, D-616):** Phase 13 delivers, ahead of this phase and for the app-store review, the minimum slice of MODER-05 (reports of posts and comments, the admin list and its three actions) and of CHAT-07 (the member block and the blocker's content filter) as NATIVE-31 and NATIVE-33 on kernel tables (`content_reports`, `member_blocks`) that are not gated by `social`; when this phase is planned it appends `story_comment`, `community` and `direct_message` to the report subject list, adds the block's effects on messaging, follow and the profile button, and must not plan the slice again.

**Plans:** 28/28 plans executed (planned 2026-11-19: 28 plans in 10 waves; the database, contract, API, worker, push, view-function and catalog plans run before the sketch gate and are not gated; plan 02 stops at the sketch 025 approval that only Igor writes; plans 19 to 26 are the web and e2e plans and carry the approval precondition; plan 09 opens with the D-730 one-way confirmation; plan 28 holds the release, the ledger and the exit gate; the report and block screens plan 13-20 never delivered are built here by plans 20, 24, 25 and 27 from sketch 025)

Plans:

**Wave 1**

- [x] 11-01-PLAN.md — Sketch 025: the 64 designed frames of the Conversas list, the direct conversation, the entry points, the report and block surfaces, the queue and the two bell rows
- [x] 11-03-PLAN.md — Direct pair model in the database: the pair columns, the only creator `app.direct_conversation_open`, the readable policy and the helper functions (pgTAP 237)
- [x] 11-04-PLAN.md — The literal push title (`titleText`) in the kernel seam, the schema and `buildPushPayload`
- [x] 11-05-PLAN.md — The in-transaction removers of a story, a story comment and a member community, and the blocker's filter on story comments

**Wave 2** *(blocked on Wave 1 completion)*

- [x] 11-02-PLAN.md — Sketch gate: README, manifest row and a blocking-human checkpoint for sketch 025 (draws nothing, only Igor writes the approval)
- [x] 11-06-PLAN.md — The send guard, the unread position and the recipient signal in the chat triggers, and the worker-only notice definer (pgTAP 238)

**Wave 3** *(blocked on Wave 2 completion)*

- [x] 11-07-PLAN.md — The member block's effects in the database: two-way follow delete, the pair lock and the follow policy refusal
- [x] 11-08-PLAN.md — The direct API tracer: `chat.direct`, lazy creation, the `with` read, the neutral refusal, limiters and fixtures

**Wave 4** *(blocked on Wave 3 completion)*

- [x] 11-09-PLAN.md — Four more report subjects in the database: the one-way CHECK append, the voice copy columns, the definer and the recording read seam (pgTAP 239, 240)
- [x] 11-10-PLAN.md — The Conversas list, the bubble's counters and the conversation detail with the composer enum
- [x] 11-11-PLAN.md — The follow refusal, the profile facts and the "começou a te seguir" notice

**Wave 5** *(blocked on Wave 4 completion)*

- [x] 11-12-PLAN.md — Voice in a direct chat, the send-versus-block two-connection proof and the final isolation sweep of the chat routes
- [x] 11-13-PLAN.md — The new-message push: one per conversation, the writer's name as the title, no bell row
- [x] 11-14-PLAN.md — Filing and listing the four new subjects: the exhaustive precheck, `report.created` and the queue projection
- [x] 11-15-PLAN.md — `canReport` and `canBlock` riders for stories, story comments, communities, posts and comments

**Wave 6** *(blocked on Wave 5 completion)*

- [x] 11-16-PLAN.md — The resolve dispatcher over six subjects with the log rows in one transaction
- [x] 11-17-PLAN.md — The "Nova denúncia" notice for the holders of `moderation.manage` and the role-list drift test
- [x] 11-18-PLAN.md — Web view functions, loaders, BFF reads and the pt-BR catalogs (not gated by the sketch)
- [x] 11-27-PLAN.md — Block and unblock by membership id (closes the gap Phase 13's SUMMARY flagged for the screens)

**Wave 7** *(blocked on Wave 6 completion)*

- [x] 11-19-PLAN.md — The Conversas screen and the bubble's destination (gated on sketch 025)
- [x] 11-20-PLAN.md — The report sheet, the block dialog, the post and comment menus and `Membros bloqueados` (gated; the scope of plan 13-20)
- [x] 11-21-PLAN.md — The two bell rows: "começou a te seguir" and "Nova denúncia" (gated)

**Wave 8** *(blocked on Wave 7 completion)*

- [x] 11-22-PLAN.md — The direct conversation screen: lazy start, the five composer states, the message menu and voice (gated)
- [x] 11-23-PLAN.md — "Enviar mensagem" on the profile and the `/membros` row, the blocker's "Desbloquear" (gated)
- [x] 11-24-PLAN.md — The report and block entries of the story viewer, the story comment and the community header (gated)
- [x] 11-25-PLAN.md — The administrator's queue and resolve sheet for six subjects (gated)

**Wave 9** *(blocked on Wave 8 completion)*

- [x] 11-26-PLAN.md — The two Playwright specs, written and listed, never run by an agent (gated)

**Wave 10** *(blocked on Wave 9 completion)*

- [x] 11-28-PLAN.md — The release notes, the owner's ledger and the recorded exit gate

### Phase 11.1: Permissões do comprador por produto numa comunidade (INSERTED)

**Goal:** A store product says not only which communities its buyer sees but what the buyer can do in each: like, comment, share, post in the community and post a story. Two products that unlock the same community add their permissions; products that exist today keep their behavior (like, comment and share on; post and story off).
**Requirements**: BPERM-01..BPERM-30
**Depends on:** Phase 11 (the blocker/report surfaces and the member-publishing rule of Phase 10 are what the permissions sit on)
**Notes**: Inserted 2026-11-23 by user decision ("pode começar") from the Cronograma Social e App artifact, where it was the "Escopo por produto" delivery asked on 2026-11-11. The server hooks were left in the Phase 10 plans on 2026-11-11 (a community-permission function that answers no today, a third path in the owner rule, the visitor permission set in the web plans). Open decisions are for discuss-phase: how it lives with "only the owner publishes" (Phase 10), whether "post" needs the social module, what "post a story" means in a community, the sum rule for two products, what happens to what the buyer published after a refund, and that "share" can only be hidden. Estimate from the 2026-11-11 code survey: about 12 plans (10 to 16), 22 to 31 hours; earlier estimates of new deliveries ran short.
**Success Criteria** (settled in `/gsd-discuss-phase 11.1` on 2026-11-24 and `11.1-RESEARCH.md`; decisions D-880..D-896 in `11.1-CONTEXT.md`):

  1. An administrator ticks, per linked community, which of Curtir, Comentar, Compartilhar, Postar na comunidade and Postar story a product's buyer holds; every product that exists today keeps like, comment and share on and post and story off, and nothing changes for any member until a product is edited.
  2. A member holding two products on one community gets the union of their flags; when a refund, chargeback, revoke or cancel ends the entitlement the permission ends at once, while the posts and saved stories already written stay for the administrator to moderate.
  3. A control the product does not allow is absent from the post card, the comment sheet, the post detail, the Reels rail and the compose and story entries (no gray state, no notice), and the server answers 403 to the same action sent by hand, with no hint of which product or flag.
  4. A buyer with "Postar na comunidade" publishes from the community page into an organization community (only with the `social` module on); the post is visible only on that community page, notifies nobody, and never reaches Início, Explorar or Reels.
  5. A buyer with "Postar story" saves one of their own stories only into a highlight the administrator opened to buyers ("Aberto a compradores"); the buyer cannot create, rename, reorder or delete highlights or touch another member's story, and the administrator can remove any item.
  6. Tenant isolation holds: a buyer, a product, a community or a highlight of one tenant never grants, reads or writes anything in another tenant (pgTAP and API cross-tenant negatives), and a locked member never reads a buyer's post or story.
  7. The release is expand-only and ordered (migrations, API and worker, then web) with the previous API and web working in each window; the owner proves the screens on a real phone and a gateway refund on a real tenant.

**UI hint**: yes — the product form (five checkboxes per linked community), the highlight "Aberto a compradores" switch, controls that disappear on the member screens, the buyer's story and post flows.

**Plans:** 20/20 plans complete

Plans:

**Wave 1**

- [x] 11.1-01-PLAN.md — Sketch 026: the 47 designed frames (product form, highlight screens, member surfaces, buyer story and post flows), README with `approved: false`, MANIFEST row; stops at Igor's approval
- [x] 11.1-02-PLAN.md — Database tracer: the five flags on the product-to-community link, `open_to_buyers` on the highlight, the buyer scope function and its wrappers, the real `app.community_action_allowed`, the post insert gate, baseline of the known reds, pgTAP 241
- [x] 11.1-05-PLAN.md — Contracts: per-link flags in the product body and read, `community.actions` on a post, `openToBuyers` on the highlight, the new issue codes and the open-counts schemas

**Wave 2** *(blocked on Wave 1 completion)*

- [x] 11.1-03-PLAN.md — Like gate (post and comment heart), the new comment insert gate and the sample of a locked community limited to tenant posts (D-893)
- [x] 11.1-06-PLAN.md — Store service: the five flags written with the links in the product transaction, idempotent upsert, manager read
- [x] 11.1-07-PLAN.md — Communities service: `viewer.actions` as the union of the buyer's flags, with `post` and `story` governed by `social` and by an open highlight (pgTAP 242)
- [x] 11.1-10-PLAN.md — Pure functions and catalog keys of the web half: the five-flag shape and the form-to-body mapping, post action facts, highlight switch facts, strings and their tests

**Wave 3** *(blocked on Wave 2 completion)*

- [x] 11.1-04-PLAN.md — Highlight item insert and delete gates for a buyer (`ITEM_BUYER_OPEN`) and the lock term in `stories_audience_gate` (D-894, D-895)
- [x] 11.1-08-PLAN.md — Feed services: the bare 403 guard for like, unlike, comment heart and comment, the 42501 maps, the buyer post limiter (D-896) and `community.actions`

**Wave 4** *(blocked on Wave 3 completion)*

- [x] 11.1-09-PLAN.md — Stories services: the `contribute` intent, saving and removing one's own story in an open highlight, the open switch, the buyer catalogue and the open-counts route

**Wave 5** *(blocked on Wave 4 completion)*

- [x] 11.1-11-PLAN.md — Security sweep: the refund path end to end, the two-connection revoke race, the notification negative, the cross-tenant matrix and the no-leak sweep

**Wave 6** *(blocked on Wave 5 completion and on the sketch 026 approval)*

- [x] 11.1-12-PLAN.md — Web: the product form's five checkboxes under each linked community
- [x] 11.1-14-PLAN.md — Web: the post card row and the post detail, a control not allowed is not rendered
- [x] 11.1-16-PLAN.md — Web: the buyer's story flow (the three doors, the open-highlight checklist, the entry gating)

**Wave 7** *(blocked on Wave 6 completion)*

- [x] 11.1-13-PLAN.md — Web: the "Aberto a compradores" switch, the manage-list mark and the administrator's Playwright spec (listed only)
- [x] 11.1-15-PLAN.md — Web: the comment surfaces, the Reels rail and the neutral refusal handling

**Wave 8** *(blocked on Wave 7 completion)*

- [x] 11.1-17-PLAN.md — Web: the pinned composer and its refusal, the compose entries and the member Playwright spec (listed only)

**Wave 9** *(blocked on Wave 8 completion)*

- [x] 11.1-18-PLAN.md — Release: the "Phase 11.1 release" section of `docs/DEPLOY.md`, the owner's ledger (all rows pending) and the exit gate

**Gap closure** *(from 11.1-VERIFICATION.md, gaps_found 2026-11-25)*

- [x] 11.1-19-PLAN.md — Gap closure (WR-01, BPERM-21): a viewer without Compartilhar gets no share url from `postCardBase`, so the post's "..." sheet offers no "Copiar link" on the lists and the detail; tests through the real list, detail and menu
- [x] 11.1-20-PLAN.md — Gap closure (WR-02, BPERM-23): the refused word only for the member lane, a staff 403 logged as before; BPERM-28, BPERM-29 and BPERM-30 back to Pending in REQUIREMENTS.md

**Cross-cutting constraints:**

- D-33 / D-365 / D-417 / UI-04 (the sketch gate applies) [informational]: EVERY task of this plan carries the precondition and the first verify clause `grep -q '^approved: true' .planning/sketches/026-phase-11.1-designed-screens/README.md`; when it fails the executor stops at Task 1 and reports; the executor never writes the approval keys

### Phase 12: Formulário de perfil do tenant

**Goal**: The tenant admin builds the profile form of their own community (a list of questions of several types), and every member of that tenant answers it to complete their profile: new members right after their first login, existing members who never completed their profile, and members who had already completed it when the admin creates the form or later adds a question that needs an answer.
**Scope**: Post-MVP, independent of the "Rede social" module (Phases 9-11): it reuses Phase 3's member profile, Phase 8's tenant admin panel and Phase 08.1's sign-up/join flow, and no "Rede social" phase depends on it.
**Depends on**: Phase 3 (member profile), Phase 8 (tenant admin panel), Phase 08.1 (sign-up and join by host), Phase 08.7 (profile screens)
**Requirements**: PFORM-01, PFORM-02, PFORM-03, PFORM-04, PFORM-05, PFORM-06, PFORM-07, PFORM-08, PFORM-09, PFORM-10, PFORM-11, PFORM-12, PFORM-13, PFORM-14, PFORM-15, PFORM-16, PFORM-17, PFORM-18, PFORM-19, PFORM-20, PFORM-21, PFORM-22, PFORM-23, PFORM-24, PFORM-25, PFORM-26 (plus UI-04 for the sketch gate)
**Plans:** 18/18 plans executed (closed by developer closure 2026-11-02: verification human_needed 7/8, UAT 8 of 13 signed off, security threats_open 0, UI review 18/24; the 5 blocked UAT rows (phone, hosted project, release) and the 9 ledger rows of 12-MANUAL-PROOFS.md are Igor's; PFORM-25 and PFORM-26 stay unchecked until the hosted proofs and his own paste of the sketch 016 approval; nothing pushed or deployed)
**Success Criteria** (what must be TRUE):

  1. A tenant admin (`admin_tenant`) opens a "Formulário de perfil" panel in the tenant admin and builds the form: adds, edits, reorders, marks as required or optional, and archives questions (an archived question stops being asked but its answers are kept, can be reactivated and is included in the export; only a question nobody has answered can be deleted, D-588). Each question has a title, an optional help text and one type: short text, long text, dropdown, multiple choice (several answers), single choice (radio) and the other types decided in discuss-phase (see Notes). Choice types carry the admin's list of options.
  2. A new member who joins a tenant that has a required question is taken to the profile form right after the first login, on the same screen existing members use, before reaching the app (D-580; sign-up and join themselves do not change); a tenant with no form signs members up and lets them in exactly as today.
  3. A member who already exists and has not completed the profile is taken through the form the next time they open the app; a member can reach and edit their answers later from their profile.
  4. A member who had already completed their profile with what exists today (photo, bio, Instagram) is asked again when the admin creates the form, and again whenever the admin adds or changes a question that needs an answer, answering only what is new or missing; a form change never discards answers already given.
  5. The answers are stored per member and per tenant with RLS and a two-tenant negative test (a tenant's questions and answers are never visible to another tenant); the API validates every answer against its question's type, options and required flag, and rejects an answer to a question that is not part of the member's tenant.
  6. The admin (and support) sees each member's answers on the member's page and can export them as CSV; other members see only the answers of questions the admin marked "show on profile"; the screens are mobile-first and fully pt-BR, ported in the prototype's language (UI-04).

**UI hint**: yes — admin form builder (list of questions, question editor by type, option list, reorder, preview), member completion screen (sign-up step and the return gate for existing members), "Minhas respostas" on the member's profile, answers on the admin's member view. The prototype has no such screen, so a UI-SPEC and a sketch gate come first (`/gsd-ui-phase 12`).
**Research needed**: Medium — the model of versioned or additive questions, answers typed as JSON validated per type, and how the return gate hooks into the existing sign-up and session flow.
**Notes**: Requested by Igor on 2026-10-29. Numbered 12 by `phase.add` (the post-MVP "Rede social" phases 10-11 are not started); it can run before them, because nothing in 10-11 is a dependency. Today "perfil completo" is not a gate: it is the `ProfileCompletenessCard` (photo, bio, Instagram; `profileCompleteness` in `apps/web/lib/profile-activity-view.ts`) and `member_profiles.nudge_dismissed_at`, so this phase introduces the first required profile step.

Decided in `/gsd-discuss-phase 12` on 2026-10-29 (`12-CONTEXT.md`, D-580..D-596): new members answer after login on the same screen as existing members; a hard gate like the payment cut, for the role `member` only; completeness is computed (a new required question reopens the form for everyone, an optional one only shows a dismissible notice); a question with answers locks its type and options and is archived, never deleted; thirteen types (the five asked plus number, date, phone, e-mail, link, yes/no, acceptance, rating 1-5; state/city and file are deferred); "Outro" per choice question; answers private by default with a per-question "show on profile"; CSV export for `admin_tenant`; toggleable module off by default.

Left to research and the planner: how the gate rides the single `requireAuth` membership lookup without a second round trip, the module key and error code names, limits, builder ergonomics (UI-SPEC), and freezing the "show on profile" switch once a question has answers. Planned 2026-10-29: the gate rides the lookup as a successor `_gate` SQL pair (the old `_gated` pair stays one release, its drop is a deferred follow-up); the names (`profile_form`, `PROFILE_FORM_PENDING`) are confirmed once at the 12-02 checkpoint; the limits are in `PROFILE_FORM_LIMITS` (30 questions, 20 options); "show on profile" is a one-way ratchet toward private once a question has answers.

Plans:

**Wave 1** *(independent: the sketch gate, the module key and the answer contract; planned 2026-10-29)*

- [x] 12-01-PLAN.md — Sketch 016: the 51 prototype-less frames of the builder, the editor, the member screen and the profile blocks, the README with `approved: false` and Igor's recorded approval (UI-04, `autonomous: false`)
- [x] 12-02-PLAN.md — The module key `profile_form` appended last, the widened `tenant_modules_key_chk`, the registered manifest with `manage` (admin only) and `read`, the platform catalog names, and the ONE checkpoint that confirms the phase's names (PFORM-01, PFORM-25, tracer, `autonomous: false`)
- [x] 12-03-PLAN.md — The answer contract `@rede-social/contracts/profile-form`: thirteen types, one constant per limit, the closed refusal list, `parseAnswer` and every request and response schema (PFORM-02, PFORM-04, PFORM-05, PFORM-06, tracer)

**Wave 2** *(blocked on the key and the contract)*

- [x] 12-04-PLAN.md — The questions and answers tables with RLS, the pending-count rule, the `_gate` lookup twins, the lock trigger, the widened moderation-log CHECK, pgTAP 220 and the [BLOCKING schema] gate (PFORM-03, PFORM-05, PFORM-08, PFORM-09, PFORM-17, PFORM-18, PFORM-22, PFORM-25, tracer)

**Wave 3** *(blocked on the schema)*

- [x] 12-05-PLAN.md — The hard gate: `Membership.profileFormMissing`, `PROFILE_FORM_PENDING` last in `requireAuth`, the bootstrap `profileForm` block and the gate proven on the live stack (PFORM-09, PFORM-10, PFORM-11, PFORM-12, tracer)

**Wave 4** *(the member API, and the web plumbing once the sketch is approved)*

- [x] 12-06-PLAN.md — The member API: read the whole form, save the whole screen with per-type validation and no partial write, dismiss the new-optional notice, the isolation entries and the two-connection race with an admin edit (PFORM-06, PFORM-07, PFORM-09, PFORM-13, PFORM-14, PFORM-16, PFORM-24, tracer)
- [x] 12-11-PLAN.md — The web plumbing: `safeNextPath`, the `x-rede-path` header from the proxy, the bootstrap redirect, the counters refusal for an open app, "Sair" under the gate and the platform row's disable dialog (PFORM-01, PFORM-12, PFORM-15, PFORM-26, tracer)

**Wave 5**

- [x] 12-07-PLAN.md — Answers read: the public-flagged payload for members, every answer for the staff, one indistinguishable 404 (PFORM-08, PFORM-18, PFORM-19, tracer)
- [x] 12-12-PLAN.md — The completion screen `/completar-perfil`: one scrollable card, every state, the validated destination (PFORM-13, PFORM-14, PFORM-26, tracer)

**Wave 6**

- [x] 12-08-PLAN.md — The builder API: create, list with answer counts, edit under the D-587 lock rules and an optimistic revision, reorder, behind the module guard chain (PFORM-01, PFORM-02, PFORM-17, PFORM-24, tracer)
- [x] 12-13-PLAN.md — The five format controls: phone mask and paste, pt-BR numbers, link normalisation, blur validation (PFORM-14, PFORM-26, tracer)

**Wave 7**

- [x] 12-09-PLAN.md — The lifecycle API: archive, reactivate, delete, atomic replace, summary and impact, and the two-connection suite for the admin side (PFORM-03, PFORM-08, PFORM-17, PFORM-23, PFORM-24, tracer)
- [x] 12-14-PLAN.md — The profile surfaces: "Minhas respostas", the "Há perguntas novas" notice, the public block and the staff view of every answer (PFORM-16, PFORM-18, PFORM-19, PFORM-20, PFORM-26, tracer)

**Wave 8**

- [x] 12-10-PLAN.md — The moderation log learns `profile_form_exported`, the CSV writer with its OWASP suite and the streamed, logged, admin-only export (PFORM-08, PFORM-21, tracer)
- [x] 12-15-PLAN.md — The builder page: the settings row, the two tabs, the summary card, the list with reorder mode, the archived list with "Reativar" and the impact dialog (PFORM-02, PFORM-03, PFORM-23, PFORM-26, tracer)

**Wave 9**

- [x] 12-16-PLAN.md — The question editor sheet: the 13-type picker, options and "Outro", limits, switches, the LGPD warning, every lock, replace, archive and delete (PFORM-02, PFORM-06, PFORM-17, PFORM-22, PFORM-26, tracer)

**Wave 10**

- [x] 12-17-PLAN.md — The export relay and dialog, the preview of the real form and the dialog and accessibility floor of the builder (PFORM-21, PFORM-23, PFORM-26, tracer)

**Wave 11** *(release and close)*

- [x] 12-18-PLAN.md — The Playwright proof of the gate, the member and admin stories and the 320/390px backstops, the fan-out test, the `docs/DEPLOY.md` "Phase 12 release" section, the manual-proofs ledger and the exit gate (PFORM-12, PFORM-13, PFORM-14, PFORM-20, PFORM-25, PFORM-26, tracer)

**Cross-cutting constraints:**

- Names (`profile_form`, `PROFILE_FORM_PENDING`, `profile_form.manage|read`, `/v1/profile_form`) are confirmed once in 12-02 and read from its SUMMARY by every later plan; D-596 is the phase's one-way decision.
- The API plans (04 to 10) never depend on the sketch gate; every web plan (11 to 18) carries `grep -q '^approved: true' .planning/sketches/016-phase-12-designed-screens/README.md` and the executor never writes the approval. When the approval is late, the API plans run first and the web plans stop at their precondition guard; no `depends_on` or wave changes.
- Production deploys and hosted proofs are Igor's (`12-MANUAL-PROOFS.md`); the old `_gated` SQL pair is dropped by a later cleanup migration, not in this phase.

### Phase 12.1: Perguntas condicionais e etapas no formulário de perfil (INSERTED)

**Goal:** The tenant admin can make a question of the profile form conditional and split the form into steps. On a choice question (dropdown, multiple choice, single choice) or a yes/no question, the admin says which answers open further questions (example from the first client: "I own a clinic / I work in a clinic / I am learning", where only "I own a clinic" opens the clinic questions). The admin groups questions into steps (sections); the member answers one step at a time and moves on. Reverses D-582 (one scrollable screen, no sections) and takes "question sections and conditional questions" out of Phase 12's deferred list. Requested by the team on 2026-11-05 for the first client's profile questions.
**Requirements**: PFORM-27, PFORM-28, PFORM-29, PFORM-30, PFORM-31, PFORM-32, PFORM-33, PFORM-34, PFORM-35, PFORM-36, PFORM-37, PFORM-38, PFORM-39, PFORM-40, PFORM-41, PFORM-42 (plus UI-04 for the sketch gate)
**Depends on:** Phase 12
**Open design points (for /gsd-discuss-phase 12.1):** the hard gate (D-581, D-585) runs in SQL on every request as an anti-join, so a required question that is hidden by a condition must stop counting without a second round trip; what happens to the stored answer when a member changes the answer that opened it (keep, hide, or delete; D-587/D-588 promise that answers are never silently discarded); whether a condition may chain (B opens C); how the CSV export, the public answers block and the admin impact count treat hidden questions; whether a step is its own table or a column on the question; the step navigation in the member screen and in the edit-from-profile flow; a new sketch is needed (UI-04), since sketch 016 has no steps or condition editor.
**Plans:** 19/19 plans complete

Decided in `/gsd-discuss-phase 12.1` on 2026-11-05 (`12.1-CONTEXT.md`, D-620..D-636): only dropdown, multiple choice, single choice and yes/no open questions; the condition lives on the shown question (any-of); one level, the opener first; answers that stop applying are deleted in the member's own save, archived dependents included, after a warning; a condition cannot be gained or changed on an answered question; steps are tenant rows and every question is in one; Avançar saves a step and the gate still decides; edit is one scroll; sketch 018 gates the web.

Plans:

**Wave 1** *(independent: the additive contract and the sketch drawing)*

- [x] 12.1-01-PLAN.md — The additive contract: the visibility function and its parity table, the limits, the seven refusal codes, the condition, step and layout schemas, optional keys on the write bodies (PFORM-27..32, 40, 41, tracer)
- [x] 12.1-02-PLAN.md — Sketch 018: the 66 prototype-less frames of the builder steps, the condition editor, the stepper, the erase dialog, the one-scroll edit and the readers (PFORM-42, UI-04)

**Wave 2** *(the schema, the pure rules and the sketch review)*

- [x] 12.1-03-PLAN.md — The steps table, the question columns and keys, one generated expand-only migration, and the self-reference entry the tenant move engine needs (PFORM-27, 29, 40, tracer)
- [x] 12.1-04-PLAN.md — The pure rules: the condition rule, the layout operations with renumbering and the order check, the PF006 and PF007 map (PFORM-28, 29, 31, tracer)
- [x] 12.1-05-PLAN.md — Sketch 018's README, its manifest row and Igor's recorded approval (PFORM-42, UI-04, `autonomous: false`)

**Wave 3**

- [x] 12.1-06-PLAN.md — The two hand-written migrations: the default-step trigger and idempotent backfill with Igor's one-way literal, the token helper, the visibility-aware gate, the purge, the `_v2` lock and the guard with PF006 and PF007 (PFORM-27, 30, 31, 33, 40, `autonomous: false`)

**Wave 4**

- [x] 12.1-07-PLAN.md — The `[BLOCKING]` local apply with Igor's word and pgTAP 225: the gate, the helper, the purge, the guard, the steps policies and the backfill replay (PFORM-27, 30, 31, 33, `autonomous: false`)

**Wave 5**

- [x] 12.1-08-PLAN.md — The steps API: create, rename, delete, the list with steps and each question's step, limits, isolation and the race (PFORM-27, 28, tracer)

**Wave 6**

- [x] 12.1-09-PLAN.md — The question writes on one global layout: create in a step, move, reorder, reactivate, replace and delete, with the opener-before-question rule (PFORM-27, 28, 29, tracer)

**Wave 7**

- [x] 12.1-10-PLAN.md — The conditions API: write, lock, remove, the opener refusals with the dependents list, and the visibility-aware summary and impact (PFORM-29, 31, 38, tracer)

**Wave 8**

- [x] 12.1-11-PLAN.md — The member API: steps and conditions in the read, the step-aware etag, the scoped save with the purge and the missing report, the notice count (PFORM-30, 32, 33, tracer)

**Wave 9**

- [x] 12.1-12-PLAN.md — The staff row's condition and the server proofs: no stale answer in any reader, the three-way parity, the races, the real move copy and the fan-out onto Phase 12 rows (PFORM-33, 39, 40, 41, tracer)
- [x] 12.1-13-PLAN.md — The pure web logic: visibility over drafts, the step path, the erase list, the readers' rules and the condition sentence (PFORM-34, 35, 36, 39, 41, tracer)

**Wave 10** *(web, behind the sketch gate)*

- [x] 12.1-14-PLAN.md — The member stepper: Avançar saves a step, the question that opens appears in place, the states and the 320px floor (PFORM-32, 34, 42, tracer)
- [x] 12.1-16-PLAN.md — The builder steps: Adicionar etapa, the wells, the step sheet, the limits and the reorder with its refusal sentences (PFORM-27, 28, 37, 42, tracer)

**Wave 11**

- [x] 12.1-15-PLAN.md — The erase warning, the one-scroll edit and the two readers' rules (PFORM-35, 36, 39, 42, tracer)
- [x] 12.1-17-PLAN.md — The condition editor, the list markers, the dependents refusal list, the locked and removable states and the impact reading (PFORM-29, 31, 37, 38, 42, tracer)

**Wave 12**

- [x] 12.1-18-PLAN.md — The admin preview that follows steps and conditions (PFORM-37, 42, tracer)

**Wave 13** *(release and close)*

- [x] 12.1-19-PLAN.md — The Playwright spec on the clinic example, the "Phase 12.1 release" notes, the owner's ledger and the local exit gate (PFORM-34, 35, 36, 37, 40, 42, tracer)

**Cross-cutting constraints:**

- The server, SQL, contract and pure-lib plans (01, 03, 04, 06 to 13) never depend on the sketch gate; every web plan (14 to 18, and the browser task of 19) carries `grep -q '^approved: true' .planning/sketches/018-phase-12.1-designed-screens/README.md` and the executor never writes the approval. When the approval is late, run every non-web plan first and let the web plans stop at their precondition guard; no `depends_on` or wave changes. Recommended order: 01, 03, 04, 06, 07 (Igor's word), 08, 09, 10, 11, 12, 13, then 02 and 05 (the review) and 14 to 19.
- Plan 01 is additive; each read shape is tightened by the plan that also fixes its consumers (08 and 09 admin, 10 admin conditions, 11 member, 12 staff), so core, api and web typecheck green at the end of every plan. The one UI-file touch before approval is plan 11's compile-only preview plumbing (planner assumption A-12.1-PLUMB).
- Plan 07's `[BLOCKING]` task and plan 06's default-step literal need Igor's word; production `supabase db push`, every hosted run and the Playwright run under the free-space watchdog are Igor's (`12.1-MANUAL-PROOFS.md`, "Phase 12.1 release" in `docs/DEPLOY.md`). The old `app.profile_form_lock_active()` and the legacy `{ ids }` reorder body stay one release.

### Phase 12.2: Ramos condicionais no formulário de perfil (INSERTED)

**Goal:** The tenant admin builds the conditional part of the profile form as branches. One condition (an opener question plus the answers that open it) holds several questions at once, so the admin creates the branch once and fills it. A branch can sit inside another branch (a condition on a question that is itself conditional), with a depth limit to be decided. The builder shows the forks as a diagram or flowchart so the admin sees every bifurcation at a glance. Requested by Igor on 2026-11-06, the day Phase 12.1 went to production; the module is still off in every tenant, so no condition is stored in production yet and the model can change without migrating client data.
**Requirements**: PFORM-43, PFORM-44, PFORM-45, PFORM-46, PFORM-47, PFORM-48, PFORM-49, PFORM-50, PFORM-51, PFORM-52, PFORM-53, PFORM-54, PFORM-55, PFORM-56, PFORM-57, PFORM-58, PFORM-59, PFORM-60 (plus UI-04 for the sketch gate)
**Depends on:** Phase 12.1
**Reverses:** D-622 of Phase 12.1 (one level only: an opener carries no condition and a conditional question opens nothing). The same assumption lives in the SQL gate `app.profile_form_missing`, the purge `app.profile_form_purge_closed`, the PF006/PF007 guard, `checkCondition`, the `SELF_REF_ORDER` entry of the tenant move and the visibility function with its parity table, so all of them are in scope.
**Open design points (for /gsd-discuss-phase 12.2):** (1) whether a branch is its own object (name, condition, questions inside) or only a visual grouping of questions that already carry a condition; (2) the maximum depth (for example 3 levels) and how the gate stays a plain join at that depth; (3) whether the diagram lives only in the admin builder or also in the preview; (4) whether a branch may depend on more than one answer or question (AND/OR) or only one opener; (5) what the member sees when a nested branch closes (the stored-equals-visible purge of D-633 and D-636 extends down the chain). The diagram is a new screen, so it passes the sketch gate as sketch 018 did (UI-04): no web code before Igor's approval is on disk.
**Plans:** 21/21 plans complete

Decided in `/gsd-discuss-phase 12.2` on 2026-11-06 (`12.2-CONTEXT.md`, D-640..D-653): a branch is its own table (opener, opening answers, optional name) and the condition leaves the question (reverses D-621); a question belongs to at most one branch, nesting is derived from where the opener lives, up to 3 levels (reverses D-622) with a fixed-size gate join; stored equals visible extends down the chain; a branch's questions may sit in different steps; order follows the tree inside each step (replaces quick 261106-ei5's placement); "Criar ramo" starts from the opener; "Desfazer ramo" and "Arquivar ramo" act on the whole branch; the "Fluxo" view is a read-only vertical tree inside the builder, tapping opens the existing editor, and it passes the sketch gate as sketch 019 (UI-04).

Plans:

**Wave 1** *(independent: the additive contract and the sketch drawing)*

- [x] 12.2-01-PLAN.md — The additive contract: the limits, the five new refusal codes, the branch bodies and reads, the bounded chain visibility rule with its 11-row parity table, the pure tree order (PFORM-43, 44, 45, 50..54, tracer)
- [x] 12.2-02-PLAN.md — Sketch 019: the 66 prototype-less frames of the branch blocks, the branch sheet, the refusals, the Fluxo and the member's block (PFORM-56..60, UI-04)

**Wave 2** *(the schema, the pure rules and the sketch review)*

- [x] 12.2-03-PLAN.md — The branches table and the question column in one generated expand-only migration, and the unit proof that the move engine plans the circular pair (PFORM-43, 45, 55, tracer)
- [x] 12.2-04-PLAN.md — The pure rules: branch eligibility, depth, locks, dependents, moves, archive, the privacy twin, the tree normaliser, the guard-code map and the shared SQL fragment (PFORM-44, 45, 48, 50, 53, tracer)
- [x] 12.2-05-PLAN.md — Sketch 019's README, its manifest row and Igor's recorded approval (PFORM-60, UI-04, `autonomous: false`)

**Wave 3**

- [x] 12.2-06-PLAN.md — The one hand-written migration: the deferrable key pair, the v3 and branch locks, the chain-aware gate and purge, the lossless conversion of any 12.1 condition, the branch, depth, privacy and legacy guards (PFORM-45..48, 53, 55, tracer)

**Wave 4**

- [x] 12.2-07-PLAN.md — The `[BLOCKING]` local apply with Igor's word and pgTAP 226: the chain table replayed in SQL, the guards PF006..PF010, the conversion replay, the locks, grants and cross-tenant negatives (PFORM-45..48, 53, 55, `autonomous: false`)

**Wave 5**

- [x] 12.2-08-PLAN.md — The branches API: create from an opener, edit under the lock, undo, archive and reactivate as a block, the reads with branches and the isolation sweep (PFORM-43, 44, 45, 48, 49, tracer)

**Wave 6**

- [x] 12.2-09-PLAN.md — The question writes on the tree: create, move, reorder, reactivate, replace and delete with `branchId`, the privacy rule, the retirement of the 12.1 placement helper and rules (PFORM-44, 48, 50, 53, tracer)

**Wave 7**

- [x] 12.2-10-PLAN.md — The member API on the chain: branches in the read, the branch-aware etag, the one-pass save with the purge down the chain, the report, the notice and the staff row (PFORM-47, 51, 52, tracer)
- [x] 12.2-11-PLAN.md — The admin counts through the chain: the summary, every impact kind and the new `undo_branch` and `reactivate_branch`, with the depth-3 drift test (PFORM-49, 52, tracer)

**Wave 8**

- [x] 12.2-12-PLAN.md — The server proofs: the three-way parity, no stale answer in any reader, the races, the real depth-3 tenant move and the fan-out onto 12.1 rows (PFORM-46, 47, 51, 54, 55, tracer)
- [x] 12.2-13-PLAN.md — The pure client logic: chain visibility over drafts, the admin tree, labels, eligibility and privacy pre-checks, block-aware moves and the Fluxo's data (PFORM-54, 56, 58, 59, tracer)

**Wave 9** *(web, gated by sketch 019)*

- [x] 12.2-14-PLAN.md — The member form on the tree: a branch's questions open and close as one block with a shared rail, the erase dialog over a tree and the "Não se aplica" reader (PFORM-52, 59, 60, tracer)
- [x] 12.2-15-PLAN.md — The builder's Lista with branch blocks: rail, strip, nested levels, the opener pill, empty and cross-step branches and reorder by blocks (PFORM-56, 60, tracer)

**Wave 10**

- [x] 12.2-16-PLAN.md — Create a branch and fill it: the Ramo field, "Ramos desta pergunta", "Criar ramo" and the branch sheet in create mode (PFORM-56, 57, 60, tracer)

**Wave 11**

- [x] 12.2-17-PLAN.md — Open, edit and manage a branch: edit mode, the locked state, "Desfazer ramo" with its impact and "Arquivar ramo" (PFORM-49, 57, 60, tracer)

**Wave 12**

- [x] 12.2-18-PLAN.md — The refusals over branches, the privacy guard (WR-06) and the Arquivadas tab with "Reativar ramo" (PFORM-48, 49, 53, 57, 60, tracer)

**Wave 13**

- [x] 12.2-19-PLAN.md — The Lista | Fluxo selector, the read-only Fluxo and the admin preview that follows branches (PFORM-56, 58, 59, 60, tracer)

**Wave 14**

- [x] 12.2-20-PLAN.md — Retire the per-question condition from the contracts, the server, the fixtures and the web, with the grep gate (PFORM-43, 54)

**Wave 15**

- [x] 12.2-21-PLAN.md — The Playwright spec on the clinic example, the "Phase 12.2 release" notes, the owner's ledger and the exit gate (PFORM-55..60)

### Phase 12.3: Pendências de backend do front de novembro (INSERTED)

**Goal:** The ten items of Part 1 of the team's document "O que mudou no front" (branch `ATUALIZAÇÕES-NOVEMBRO`, brought to master locally on 2026-11-09 as `be6374a3`) stop being front-only previews and are kept by the backend: the three track texts reach the member read (1.1); a track, a course, a module and an event keep a second cover (1.2 to 1.5); the store keeps the Início's featured product, the "Em destaque" list of up to five, the admin's own categories and each product's category (1.6 to 1.9); the tenant keeps the phone menu its admin arranged (1.10). The web then drops its per-device cookies (`rede_home_promo`, `rede_store_setup`, `rede_store_cats`, `rede_nav_layout`) and reads the API, so what the admin sets is what every member sees.
**Requirements**: NOVF-01, NOVF-02, NOVF-03, NOVF-04, NOVF-05, NOVF-06, NOVF-07, NOVF-08, NOVF-09, NOVF-10, NOVF-11
**Depends on:** Phase 06 (events), Phase 08.2 (store), Phase 08.3 to 08.6 (courses and member area). Runs after 12.2 closes and before Phase 13.
**Source:** `~/Downloads/O que mudou no front - Área de membros, Loja e Menu do app.pdf` (not in the repo, public) and the summary in `12.3-SOURCE.md`. Part 2 of the document (17 front-only screens) is already merged and is NOT this phase.
**Plans:** 17/17 plans complete

Open design points (for /gsd-discuss-phase 12.3): (1) where the phone menu (1.10) lives: it belongs to no module, so `tenants.branding` (jsonb) or another place; (2) the writer for 1.6 and 1.7 in `tenant_modules.settings`: today only the platform route (super_admin) writes it, so the store module needs its own `admin_tenant` route; (3) whether the eight built-in categories become rows of the new table (1.8) and what an existing product gets (none, or the one its name suggests, as the web guesses today); (4) the contract of `category` on the product (1.9): today an enum of the eight, it becomes the category id; (5) the name of the second cover column and its fallback (no top cover = the card cover, as the web does today); (6) what happens to the cookies already set on an admin's device when the API starts answering.

Constraints from the document and the code: every new response field enters the contract as optional (`.optional()` or `.default()`), because the web parses the API strictly and the web of this branch ships before or with the API; the new columns are optional and the migrations run in every tenant project (Phase 09.2); suggested order: 1.1 alone (no migration), then the covers 1.2 to 1.5 (one migration), then the store 1.6 to 1.9, then the menu 1.10. Out of scope: selling physical goods (shipping, stock, sizes), which touches checkout and the gateway.

Decided in `/gsd-discuss-phase 12.3` on 2026-11-09 (`12.3-CONTEXT.md`, D-690..D-700) and planned on 2026-11-09 in four blocks that release their migrations and API alone and early, with the web released ONCE after block D's API: block A (item 1.1, no migration), block B (items 1.2 to 1.5, one migration), block C (items 1.6 to 1.9, three migration files: tables, functions, the one-time load), block D (item 1.10, no migration). The planner's answers to the research's open questions (OQ-1..OQ-6: the module gets two cover columns, the category `id` is the slug, the server guesses the category when a create carries none, the categories are replaced as one whole list, the menu cap is per list with Início required in the bar, category names are unique case-insensitively) are recorded in the plans for Igor to confirm.

Plans:

**Wave 1** *(block A API and block B database: independent)*

- [x] 12.3-01-PLAN.md — Block A, the API: the three track texts on the member read of tracks, no migration (NOVF-01, tracer)
- [x] 12.3-03-PLAN.md — Block B, the database: the five optional second-cover columns in one generated expand-only migration, applied locally with Igor's word, and the pgTAP proof (NOVF-02, 03, 04, 11, tracer, `autonomous: false`)

**Wave 2** *(block A web, the courses and events API, the store database)*

- [x] 12.3-02-PLAN.md — Block A, the web: delete the manager-only local preview of the track texts, an empty text is absent (NOVF-01, tracer)
- [x] 12.3-04-PLAN.md — Block B, the API for tracks and courses: the Topo written, validated and read (NOVF-02, 11, tracer)
- [x] 12.3-06-PLAN.md — Block B, the API for events: the vertical poster, a poster-only edit is a real change (NOVF-04, 11, tracer)
- [x] 12.3-09-PLAN.md — Block C, the database: the categories and front tables, the product column, the once-only seed, the one-time load by name, applied locally with Igor's word (NOVF-05..09, tracer, `autonomous: false`)

**Wave 3** *(modules, the covers web, the store proofs and reads)*

- [x] 12.3-05-PLAN.md — Block B, the API for modules: two covers per module and the member curriculum merge without touching the outline function (NOVF-03, 11, tracer)
- [x] 12.3-07-PLAN.md — Block B, the web for tracks and courses: an independent Topo picker, the pure fallback and the member pages (NOVF-02, tracer)
- [x] 12.3-10-PLAN.md — Block C, the database proof: pgTAP on the tables, the seed, the load, the guess parity and the house lists (NOVF-07, 08, 09, 11, tracer)
- [x] 12.3-11-PLAN.md — Block C, the API reads: the category contract with the moved guess rule, the lazy seed, `GET /v1/store/front` and the product category (NOVF-05..09, 11, tracer)

**Wave 4** *(the web for modules and events, the store writes)*

- [x] 12.3-08-PLAN.md — Block B, the web for modules and events: the module sheet, the module readers, the real event poster and the block B exit gate (NOVF-03, 04, tracer)
- [x] 12.3-12-PLAN.md — Block C, the API writes: the featured product, the featured list and the whole-list categories under the row lock (NOVF-05, 06, 07, 09, 11, tracer)

**Wave 5** *(the store web and the phone-menu API)*

- [x] 12.3-13-PLAN.md — Block C, the web, part one: the storefront and the setup sheets read and save through the API (NOVF-06, 07, tracer)
- [x] 12.3-15-PLAN.md — Block D, the API: the phone menu in the brand, its two routes, the server rules and the three keeps-the-menu tests (NOVF-10, 11, tracer)

**Wave 6** *(the store web part two and the menu web)*

- [x] 12.3-14-PLAN.md — Block C, the web, part two: the product form's category, the Início's "Destaque da loja", the end of the cookie libraries and the spec updates (NOVF-05, 09, 11, tracer)
- [x] 12.3-16-PLAN.md — Block D, the web: the menu editor saves through the API, the layout applies it for every member, the cookie reader goes (NOVF-10, tracer)

**Wave 7**

- [x] 12.3-17-PLAN.md — The release notes of the four blocks, the owner's ledger, the pendencies list and the phase exit gate (NOVF-01..11)

### Phase 12.4: Abertura de chamado no suporte (INSERTED)

**Goal:** A member's message to the tenant's support opens a case (a "chamado") for the team, who take it, answer it, resolve it and close it. Today the support chat is one conversation per member with no status, no owner and no closing, on purpose (D-221 and D-225 of Phase 7); this phase reverses that decision formally, adds the database, the API and the screens, and reuses the conversation, the messages, Realtime and the push to the support staff that already exist.
**Scope**: Post-MVP, additive to the support chat. Chosen by Igor on 2026-11-16 as the next delivery of the "Cronograma Social e App" (its "Chamados no suporte" section), ahead of Phase 11 and the buyer-permissions delivery; the cronograma had it after both. Nothing else in the chat changes for a member who never writes to support.
**Depends on:** Phase 07 (the support chat, Realtime, notifications and Web Push to the staff), Phase 08.7 (the owner's "Visão do dono" counters). Runs before Phase 13, which opens the web's screens inside the native app.
**Requirements**: CASE-01..CASE-29
**Success Criteria** (from the cronograma, settled in `/gsd-discuss-phase 12.4` on 2026-11-16; decisions D-800..D-815 and D-836..D-845 in `12.4-CONTEXT.md`):

  1. A member who writes to support gets a case with a number and a visible status; the team sees every case of the tenant in an inbox with tabs by status.
  2. `support_tenant` and `admin_tenant` take a case, assign it, answer it, resolve it, close it and reopen it, and the case's own history records who did each step and when; a member and a user of another tenant can do none of it.
  3. The support conversations that already exist become cases with the right status, and the messages, Realtime and push to the staff keep working as they do today.
  4. The staff is notified of a new case, a case assigned to them and a reopened case; the member is told, with a push and a bell row, only when the case is resolved (closing is silent).
  5. The "em aberto" and "aguardando resposta" counters and the owner's panel read the case status.
  6. Tenant isolation holds: a staff member of one tenant never sees, assigns or closes a case of another (cross-tenant negative tests in pgTAP and the API).

**UI hint**: yes. The team's inbox with status tabs and the case actions, and the member's case number, status and (if several) list with "novo chamado"; the design prototype already carries protocol, category and priority screens to read first.

Decided in `/gsd-discuss-phase 12.4` (2026-11-16): (1) a new case after each close, one active at a time (about 15 to 18 plans); (2) four states Aberto, Em atendimento, Resolvido and Fechado, any staff takes and only `admin_tenant` assigns, the team closes or a 7-day sweep closes a Resolvido case, the member is told only on Resolvido; (3) subject, a fixed category list and a priority set by the staff, no attachments. The UI contract and the approved sketch 023 are `12.4-UI-SPEC.md` and `.planning/sketches/023-phase-12.4-designed-screens/`.

**Plans:** 22/22 plans executed (planned 2026-11-16: 20 plans in 15 waves; the database, contract, API, notice and dashboard plans run before the gated screens, the six screen plans and the end-to-end plan wait for sketch 023, which is approved provisional; plan 02 is the one-way activation and stops at a decision checkpoint; the release, the ledger and the exit gate are plan 18)

Plans:

- [x] 12.4-21-PLAN.md
- [x] 12.4-22-PLAN.md

**Wave 1**

- [x] 12.4-01-PLAN.md — Tracer: the case columns, the per-tenant counter, the append-only events table and the numbering triggers; an unchanged first message becomes case #1 (pgTAP 235 sections 1 to 5)

**Wave 2** *(blocked on Wave 1 completion)*

- [x] 12.4-02-PLAN.md — Activation (one-way, a decision checkpoint first): the backfill of every support conversation, the active-case index swap, the message-trigger transitions and the CS004 retry (pgTAP 235 sections 6 to 8)

**Wave 3** *(blocked on Wave 2 completion)*

- [x] 12.4-03-PLAN.md — Staff definers: take, the act matrix, the edit definer, the history rows, the `chat.case` signals and the role-literal drift test (pgTAP 235 sections 9 to 11)

**Wave 4** *(blocked on Wave 3 completion)*

- [x] 12.4-04-PLAN.md — The 7-day auto-close on the kernel's hourly sweeper, no new queue (pgTAP 235 sections 12 and 13)

**Wave 5** *(blocked on Wave 4 completion)*

- [x] 12.4-05-PLAN.md — Contracts: the assign permission, the closed Zod schemas, the new issue codes and notification kinds
- [x] 12.4-10-PLAN.md — The owner's Atendimento per case: builder version 9 and the category counts

**Wave 6** *(blocked on Wave 5 completion)*

- [x] 12.4-06-PLAN.md — Member API: the first message with category and subject, the thread read with the active case, "Meus chamados" paging
- [x] 12.4-11-PLAN.md — Web view layer: the view functions, the pt-BR catalog and the shipped test pins that D-800 reverses

**Wave 7** *(blocked on Wave 6 completion)*

- [x] 12.4-07-PLAN.md — Staff reads: the inbox with tabs and filters, the roster, the history and the legal actions of every case
- [x] 12.4-16-PLAN.md — The owner's panel on screen: the category card and the per-case wording (gated on sketch 023)

**Wave 8** *(blocked on Wave 7 completion)*

- [x] 12.4-08-PLAN.md — Staff write API: the take, assign, resolve, close, reopen and edit routes with the SQLSTATE mapper

**Wave 9** *(blocked on Wave 8 completion)*

- [x] 12.4-09-PLAN.md — Notices: the resolved bell row and push, the team pushes, the staff badge and the member dot, the live signals, and the two-tenant proof
- [x] 12.4-20-PLAN.md — The web's server side: fetchers, BFF read handlers, inventory rows and server actions

**Wave 10** *(blocked on Wave 9 completion)*

- [x] 12.4-12-PLAN.md — Member thread: the opener, the case bar, the lifecycle strips and the live refetch (gated on sketch 023)

**Wave 11** *(blocked on Wave 10 completion)*

- [x] 12.4-13-PLAN.md — "Meus chamados" page and the bell renderer (gated on sketch 023)
- [x] 12.4-14-PLAN.md — Staff inbox: tabs, filters, the extended row and the URL state (gated on sketch 023)

**Wave 12** *(blocked on Wave 11 completion)*

- [x] 12.4-15-PLAN.md — Staff thread, first half: the case bar, the action sheet, four dialogs and the composer rules (gated on sketch 023)

**Wave 13** *(blocked on Wave 12 completion)*

- [x] 12.4-19-PLAN.md — Staff thread, second half: the assign, edit and details sheets, the polite region and the `next build` gate (gated on sketch 023)

**Wave 14** *(blocked on Wave 13 completion)*

- [x] 12.4-17-PLAN.md — End-to-end spec and helpers that keep the seeded conversation valid, listed and typechecked only (gated on sketch 023)

**Wave 15** *(blocked on Wave 14 completion)*

- [x] 12.4-18-PLAN.md — Release notes in `docs/DEPLOY.md`, the owner's ledger of proofs and the phase exit gate

**Cross-cutting constraints:**

- Precondition for every task (D-33, D-365, D-417): `grep -q '^approved: true' .planning/sketches/023-phase-12.4-designed-screens/README.md` succeeds (approved, provisional, 2026-11-16); if not, stop and report; the guard is the first clause of each task's verify command

### Phase 12.5: Mensagem de voz no chat (INSERTED)

**Goal:** Anyone in a chat can record a voice message on the spot and send it, and the other side plays it in the conversation. Today a chat message is text only (`chat_messages.body` is required, 1 to 2000 characters) and nothing in the repo records, uploads or plays audio. This phase adds a microphone button to the shared composer, a recorder that lets the sender hear the take before sending, a player in the message bubble, an audio kind in the media pipeline, and "Mensagem de voz" wherever a message's text is shown as a preview (inbox row, case cards, push).
**Scope**: Post-MVP, additive to the chat. Requested by Igor on 2026-11-17 and settled the same day: everyone who can write in a chat can send a voice message (member and staff alike); a recording lasts at most 5 minutes; it works in every chat, so the support chat today and the direct and group conversations as soon as Phase 11 builds them (the composer, the message model and the bubble are shared, so Phase 11 inherits audio and must not plan it again). A chat with no audio sent behaves exactly as before.
**Depends on:** Phase 07 (the chat, Realtime, notifications and Web Push), Phase 12.4 (the case-aware previews, push copy and composer it touches), the kernel media pipeline (`media_assets`, signed uploads, the private `media` bucket). Runs before Phase 11 and Phase 13.
**Requirements**: VOICE-01..VOICE-37
**Success Criteria** (settled in `/gsd-discuss-phase 12.5` and the UI contract of 2026-11-17):

  1. In a chat, the sender taps the microphone, records, and sends with one more tap or discards with the trash (there is no listen-before-send step); a recording stops by itself at 5 minutes and the sender then chooses to send or discard; a sender who refuses the microphone permission gets a plain message and the text composer keeps working.
  2. The other side sees a voice message in the conversation with a player (play, pause, progress, duration) and hears it, on Chromium, Firefox and Safari (the recorder's formats differ: webm on the first two, mp4 on Safari).
  3. A voice message is visible only to the people in that conversation: another member of the tenant who knows the media id cannot open it, and no user of another tenant can.
  4. Wherever a message shows its text as a preview (inbox row, "Meus chamados" card, case subject fallback, push body), a voice message reads "Mensagem de voz"; a closed case, a blocked or removed member and the existing refusal codes behave as they do for text.
  5. Tenant isolation holds: cross-tenant negative tests in pgTAP and the API for the new column, the new media kind and the media read gate.

**UI hint**: yes. The composer's microphone and recording states and the bubble's player are drawn before they are built; the native shell's microphone permission text (`packages/contracts/src/native.ts`, today worded for video sound only) changes with it, for Phase 13 to ship.

**Plans:** 18/18 plans executed (planned 2026-11-17: 18 plans in 14 waves; the database, kernel, API, gate, sweep, previews and view-function plans (01 to 11) run before the sketch gate and are not gated; plan 12 stops until Igor approves sketch 024; plans 13 to 17 are the web plans and carry the approval precondition; plan 04 stops at the D-865 decision checkpoint; plan 18 holds the release, the ledger and the exit gate)

Plans:

**Wave 1**

- [x] 12.5-01-PLAN.md — Media foundation: the `audio` kind, the `voice` purpose, the widened CHECKs, the bucket allow-list and the audio fixtures
- [x] 12.5-03-PLAN.md — ffmpeg in the one image and in CI (the approval recorded, the cost measured)

**Wave 2** *(blocked on Wave 1 completion)*

- [x] 12.5-02-PLAN.md — Kernel audio pipeline: signatures, start permission, complete, ffmpeg normalization in the worker and the Range probe
- [x] 12.5-04-PLAN.md — Message model: nullable body, asset reference, stored duration, exactly-one CHECK, unique index and INSERT policy (D-865 one-way checkpoint, pgTAP 236)

**Wave 3** *(blocked on Wave 2 completion)*

- [x] 12.5-05-PLAN.md — Chat contracts and the member voice send (the backend tracer, idempotent per take)
- [x] 12.5-07-PLAN.md — The read gate `app.chat_asset_hidden`, the delete refusal and the admin list exclusion

**Wave 4** *(blocked on Wave 3 completion)*

- [x] 12.5-06-PLAN.md — The staff voice reply route (one refusal order, take-on-reply, README)

**Wave 5** *(blocked on Wave 4 completion)*

- [x] 12.5-08-PLAN.md — The orphan sweep, the account-deletion step (D-868) and the tombstone purge

**Wave 6** *(blocked on Wave 5 completion)*

- [x] 12.5-09-PLAN.md — Previews in SQL, push copy and the case subject fallback

**Wave 7** *(blocked on Wave 6 completion)*

- [x] 12.5-10-PLAN.md — Web view functions, the `voice` catalog and the native microphone text

**Wave 8** *(blocked on Wave 7 completion)*

- [x] 12.5-11-PLAN.md — Web server actions, the upload-and-send orchestration and the service worker rule

**Wave 9** *(blocked on Wave 8 completion)*

- [x] 12.5-12-PLAN.md — Sketch gate: a blocking-human checkpoint for sketch 024 (draws nothing, only Igor writes the approval)

**Wave 10** *(blocked on Wave 9 completion)*

- [x] 12.5-13-PLAN.md — Recorder hook and the composer voice states (gated on sketch 024)
- [x] 12.5-16-PLAN.md — Inbox row and "Meus chamados" previews on screen (gated)

**Wave 11** *(blocked on Wave 10 completion)*

- [x] 12.5-14-PLAN.md — Bubble player, the one-at-a-time controller and the bubble variants (gated)

**Wave 12** *(blocked on Wave 11 completion)*

- [x] 12.5-15-PLAN.md — Thread host: optimistic bubble, tap-order queue, failures, case flows and strips (gated)

**Wave 13** *(blocked on Wave 12 completion)*

- [x] 12.5-17-PLAN.md — End-to-end spec `chat-voice.spec.ts`, written and listed, never run (gated)

**Wave 14** *(blocked on Wave 13 completion)*

- [x] 12.5-18-PLAN.md — Release notes in `docs/DEPLOY.md`, the owner ledger `12.5-MANUAL-PROOFS.md`, the README note and the phase exit gate

**Cross-cutting constraints:**

- Precondition for every task (D-33, D-365, D-417): `grep -q '^approved: true' .planning/sketches/024-phase-12.5-designed-screens/README.md` succeeds; if it does not, the executor stops and reports that the sketch gate is pending; the guard is the first clause of each task's verify command; the README's review-outcome corrections (recorded by plan 12) are binding

### Phase 12.6: Grade de publicações no perfil (INSERTED)

**Goal:** A person's profile shows the posts they published as a grid, three squares per row, like the Instagram profile in the reference print (`.planning/phases/12.6-grade-de-publicacoes-no-perfil/reference-instagram-profile.png`). Today no profile lists posts at all: Phase 9 left "no personal/profile feed" out of scope on 2026-09-25, and `GET /v1/feed` filters by community, media and scope, never by author. This phase adds the author's posts to the profile as a square-thumbnail grid and keeps every visibility rule the feed already enforces.
**Scope**: Post-MVP, additive to the profile. Requested on 2026-11-27 from the owner's message (an Instagram profile print: a search magnifier, a profile tab for the students, a banner slot, the grid). It is the FIRST step of that request and nothing else in it: the magnifier search, the banner, restricting members to the owner's profile and the reel view counts are separate phases Igor will ask for one by one.
**Depends on:** Phase 3 (member profiles), Phase 4 (the feed, its post model and visibility), Phase 9 (the follow graph and the audience a member post carries), Phase 05.3 (Reels), Phase 11.1 (what a buyer may see inside a community).
**Requirements**: GRID-01..GRID-27 (new `### Profile post grid (Phase 12.6)` group added by Phase 12.6 planning, 2026-11-27)
**UI hint**: yes - a three-column square grid on `/perfil` and the member profile, per the reference print.
**Open questions for discuss-phase**: whose profile gets the grid (the member's own, another member's, the tenant admin's, or all); how the grid honours the audience rules (admin posts for everyone, a member's post only for their followers, locked communities); what a tile shows for text-only, image, carousel and video posts; what a tap opens; paging and empty state.
**Plans:** 11/11 plans complete

Plans:

**Wave 1**

- [x] 12.6-01-PLAN.md — The author-lookup index `feed_posts_tenant_author_created_idx` (expand-only), its local push and the pgTAP plan pin with cross-tenant negatives
- [x] 12.6-02-PLAN.md — The sized video poster route `GET /v1/media/{assetId}/poster` behind the playback gate, the provider `signPoster`, `mediaPosterUrl` and the same-origin web proxy

**Wave 2** *(blocked on Wave 1 completion)*

- [x] 12.6-03-PLAN.md — `GET /v1/feed?authorId=`: the contract key, the access decision table and the lock before any post is read (the backend tracer)

**Wave 3** *(blocked on Wave 2 completion)*

- [x] 12.6-04-PLAN.md — What is listed: locked communities, communities off, other people's unfinished video, blocks, paging, the statement budget and the real statement's plan pin

**Wave 4** *(blocked on Wave 3 completion)*

- [x] 12.6-05-PLAN.md — `GET /v1/feed/authors/{membershipId}/count`: the live count under the same gate, hidden behind the same lock

**Wave 5** *(blocked on Waves 1 and 4 completion)*

- [x] 12.6-06-PLAN.md — Web data layer: the four-state loaders, the gate that decides whether to ask, the pure tile functions and the paging action

**Wave 6** *(blocked on Wave 5 completion)*

- [x] 12.6-07-PLAN.md — The props-only tile package `ProfilePostGrid` and `ProfilePostTile` (gated on sketch 027)
- [x] 12.6-08-PLAN.md — The "Publicações" count cell, the lock block "Siga para ver as publicações", the grid skeleton and the focusable heading (gated)

**Wave 7** *(blocked on Wave 6 completion)*

- [x] 12.6-09-PLAN.md — The grid section: own Suspense, the four states, infinite scroll, inline retry and the empty states (gated)

**Wave 8** *(blocked on Wave 7 completion)*

- [x] 12.6-10-PLAN.md — The grid on `/perfil` and `/membros/[membershipId]` in the contract's order, and the Playwright spec (gated)

**Wave 9** *(blocked on Wave 8 completion)*

- [x] 12.6-11-PLAN.md — Release notes in `docs/DEPLOY.md`, the owner's ledger `12.6-MANUAL-PROOFS.md`, the api-coverage line and the phase exit gate

### Phase 12.7: Fixar publicações no próprio perfil (pin na grade do perfil) (INSERTED)

**Goal:** A person can pin up to three of their own posts so that they appear first in the publications grid of their profile, like the pinned posts of the Instagram profile that Phase 12.6 took as its reference (`.planning/phases/12.6-grade-de-publicacoes-no-perfil/reference-instagram-profile.png`). The grid itself (three squares per row, newest first, the Publicações count, the lock block, the empty states) shipped in Phase 12.6; this phase adds only a pin row in the post's own "…" menu on the post page, the stored pin moment, the ordering rule "pinned first (most recently pinned first), then the rest newest first", and the pin glyph on a pinned tile. Pinning changes ONLY the order of the profile grid: the feed (Início, Explorar), Reels, communities and the post page keep their order and show nothing new, and it is not a moderation tool (nobody pins someone else's post).
**Scope**: Post-MVP, additive to the profile grid. Requested on 2026-11-30 from the owner's words ("na página só do seu próprio perfil", "esses posts pinados vão aparecer no topo da lista"). It is the NEXT step of the Instagram-style profile he builds one step at a time; the magnifier search, the banner, tabs (reels grid), view counters and the Editar / Compartilhar / Contato buttons stay deferred. Decisions: `12.7-CONTEXT.md` (D-911..D-925; D-925, decided 2026-11-30, sets this phase's release order: migrations on every project, then the web, then the API and worker, because the deployed web parses the post payload strictly).
**Depends on:** Phase 12.6 (the author grid, its access gate, `ProfilePostGrid` and `ProfilePostTile`, the post page's `PostMenu`)
**Requirements**: PIN-01..PIN-26 (new `### Pinned profile posts (Phase 12.7)` group added by Phase 12.7 planning, 2026-11-30)
**UI hint**: yes - the pin row of the post's menu, the pinned tile (a pin glyph in the top-left corner beside the video or carousel glyph) and the three notices are new designed surfaces behind sketch gate 028 (the owner writes the approval line; executors never do).
**Success Criteria** (what must be TRUE; decisions in `12.7-CONTEXT.md`, the design contract in `12.7-UI-SPEC.md`):

  1. An author opens one of their own posts, taps "…" and "Fixar no perfil", and sees a short notice and the row flip to "Desafixar do perfil"; pinning never marks the post "editado"; nobody else ever sees the row (not an admin or a moderator on someone else's post, not the feed's menu, not the grid tile, not a member with the `social` module off), and an API or web older than the release shows no row at all.
  2. An author never holds more than three pinned posts: the fourth is refused with "Você já fixou 3 publicações. Desafixe uma antes." and nothing changes; two taps at once or two tabs cannot leave four; deleting a pinned post frees its slot with no cleanup; pinning an already pinned post or unpinning an unpinned one answers success and changes nothing.
  3. Going back to the profile shows the pinned posts first, the most recently pinned first, each with a pin glyph in the top-left corner of its tile (beside the play or carousel glyph in the top-right corner when it has one), then every other post newest first; a page still holds 24 tiles, no tile repeats or is skipped across pages, and the Publicações count is unchanged.
  4. Everyone who may see the grid sees the pinned posts first by the unchanged Phase 12.6 access gate: the lock block hides everything, and a post a viewer cannot open (a locked community, an unfinished video, a blocked author) is no tile, leaves no gap and reveals no pin; Início, Explorar, Reels, communities and the post page keep their order and show nothing new.
  5. The release is expand-only and ordered (migrations on every project, then the web, then the API and worker): an older web or API degrades to today's grid with no pin and no row, tenant isolation holds on both routes with a cross-tenant negative test, and every proof only the owner can run (the phone walk, the sketch approval, the first-day checks) is a pending row of the ledger.

**Plans:** 9/9 plans executed

Plans:

**Wave 1**

- [x] 12.7-01-PLAN.md — The nullable `pinned_at` column and its partial index (expand-only), the `--custom` member-guard migration that lets a member author write it, the local push and the pgTAP blocks with cross-tenant negatives

**Wave 2** *(blocked on Wave 1 completion)*

- [x] 12.7-02-PLAN.md — `PUT` and `DELETE /v1/feed/posts/{postId}/pin`: the contract keys, the author-only statement, the atomic limit of three under an advisory lock, the typed refusal, the isolation sweep (the backend tracer)

**Wave 3** *(blocked on Wave 2 completion)*

- [x] 12.7-03-PLAN.md — The grid's order: page 1 of `GET /v1/feed?authorId=` lists the pinned posts first and the rest newest first in one statement on the unchanged cursor, under the unchanged access gate
- [x] 12.7-04-PLAN.md — Web data layer: `pinPost` and `unpinPost`, the two server actions with the typed-limit mapping and the profile revalidation

**Wave 4** *(blocked on Wave 3 completion)*

- [x] 12.7-05-PLAN.md — `canPin` and `pinned` on the author's own post page from the write's own predicate, the plan pins of the two real statements and the detail budget

**Wave 5** *(blocked on Wave 4 completion)*

- [x] 12.7-06-PLAN.md — The module UI: the pin row and its busy state in `PostMenu`, the pinned tile's top-left chip and text clearance (gated on sketch 028)

**Wave 6** *(blocked on Wave 5 completion)*

- [x] 12.7-07-PLAN.md — The web wiring: catalogs, the notices through `usePinPost`, the pinned tile's accessible name and view, the scroll after a write (gated)

**Wave 7** *(blocked on Wave 6 completion)*

- [x] 12.7-08-PLAN.md — The Playwright spec on a phone viewport and its affected-map entry (gated)

**Wave 8** *(blocked on Wave 7 completion)*

- [x] 12.7-09-PLAN.md — Release notes in `docs/DEPLOY.md` (web before API), the owner's ledger `12.7-MANUAL-PROOFS.md`, the api-coverage line and the phase exit gate

**Cross-cutting constraints:**

- Precondition for every task of plans 06, 07 and 08 (D-33, D-365, D-417): `grep -q '^approved: true' .planning/sketches/028-phase-12.7-designed-screens/README.md` succeeds; if it does not, the executor stops and reports that the sketch gate is pending; the guard is the first clause of each task's verify command; the API plans 01 to 05 and the data layer 04 never wait for it
- Nothing is pushed, deployed, applied to a hosted project or run against production by an agent; every `supabase` command carries `--local`

### Phase 12.8: Busca de publicações pela lupa do header (INSERTED)

**Goal:** A member taps a magnifier in the app header, beside the notification bell, opens a search page, types a term and gets the posts whose text contains it, in the same card the feed uses. The search is accent- and case-insensitive (`goncal` finds `Gonçalves`, `MUNOZ` finds `Muñoz`), the same way the member directory already searches names. A member only ever finds posts the feed already lets them read.
**Scope**: Post-MVP, additive. Requested on 2026-12-01 from the owner's words ("uma lupa de busca ali junto com o header de notificações", "vai buscar nos títulos, subtítulos, basicamente nas partes textuais dos posts"). It is the "magnifier search" that Phases 12.6 and 12.7 left deferred as "its own phase, scope undecided"; the owner decided its scope on 2026-12-01. Decided 2026-12-01 (to be recorded as D-NN in `12.8-CONTEXT.md`): (1) a post has no title or subtitle (D-51: one post model, no `title`), so the searchable text is the post's legend (`feed_posts.caption`) ONLY; the link preview's title and description, the comments and the author's name were offered and left out; (2) the magnifier opens its own search page (field on top, post cards below, a back button), not a field inside the header; (3) the results obey the feed's read rules unchanged (audience `tenant`/`followers`/`community`, locked communities, `social` module off, unfinished video, blocked authors, tenant isolation), so search can never show a post the feed would hide. The magnifier is a registry `topbar` slot beside the bell. Still deferred and not part of this phase: profile tabs (reels grid), view counters, the banner, students opening only the owner's profile, Editar / Compartilhar / Contato.
**Depends on:** Phase 12.7 (order only; the data it reads is the feed module's posts and read gates from Phases 4, 5, 9, 10 and 11, and `member_profiles_search` from Phase 3 is the accent-insensitive trigram pattern to reuse)
**Requirements**: SRCH-01..SRCH-35 (new `### Post search by the header lupa (Phase 12.8)` group added by Phase 12.8 planning, 2026-12-01; SRCH-35, the "Menu do app" editor, added the same day after sketch 029)
**UI hint**: yes - the lupa slot in the header (with the dense bar ladder that keeps a fifth slot usable at 320 px), the `/busca` page in all its states, the term highlight and the lupa as an item of the "Menu do app" editor are new designed surfaces behind sketch gate 029 (the owner writes the approval line; executors never do; sketch 029 carries his provisional approval since 2026-12-01).
**Success Criteria** (what must be TRUE; decisions in `12.8-CONTEXT.md` (D-926..D-945), the design contract in `12.8-UI-SPEC.md`):

  1. A member taps the magnifier in the header right before the bell and lands on a page with a focused field and one hint line; from three typed characters the page lists, without leaving, the posts whose legend contains the term, newest first, each in the feed's own card with the found word marked (also when the match falls beyond the card's first 100 characters); one or two characters show only the hint; nothing is suggested, remembered or listed as recent, and the term lives in the URL so Voltar from a post returns to the same results.
  2. The match is case- and accent-insensitive and literal over the legend only (`goncal` finds `Gonçalves`, `MUNOZ` finds `Muñoz`, a typed `%`, `_` or backslash means itself), a post with no text never matches, and a term of fewer than 3 or more than 80 characters is refused by the API before any read.
  3. The search never returns a post the post page would refuse that viewer (a locked community, a blocked author, a followers-only post of a stranger, another person's unfinished video, a deleted post), a moderator finds only what Explorar already shows them, no page, count or cursor reveals that a hidden post exists, and another tenant's posts are never found, proven by cross-tenant negatives beside positive controls in pgTAP and over HTTP.
  4. The lupa sits immediately before the bell for every role that sees the feed (the default phone top row is Lupa, Notificações and Suporte, three slots), is absent when `feed` is off and in the platform shell, can be moved or hidden by the administrator's phone layout, and the "Menu do app" editor lists it as an ordinary item that starts at the top and counts toward the two top places, opening a menu saved before this phase (two top items, no lupa) without a refused Save; the header still fits with a fifth slot, which only such a saved menu produces (home link at 48 px or more, every target 44 px), through a dense ladder that leaves a bar of four or fewer slots exactly as it is.
  5. A page of results costs one statement against the feed tables with no index and no migration, the application never writes the term to a log, and the release is expand-only and ordered (web first, then API and worker, because the lupa travels in the API's bootstrap) with every proof only the owner can run (the hosted statement plan and volume, the request-log check, the real-phone walk, the sketch approval) a pending row of his ledger.

**Plans:** 13/13 plans executed

Plans:

**Wave 1**

- [x] 12.8-01-PLAN.md — `q` on `GET /v1/feed`: the contract bounds and closed 400 vocabulary, the one predicate fragment, the ids-first one-statement read, the route branch, the tracer and refusal cases (the backend tracer)

**Wave 2** *(blocked on Wave 1 completion)*

- [x] 12.8-02-PLAN.md — pgTAP 245: the fold and literal wildcards, the plan pins of the real statement in four shapes, the cross-tenant negatives and gate equality per viewer kind (no index to pin)

**Wave 3** *(blocked on Wave 2 completion)*

- [x] 12.8-03-PLAN.md — The viewer matrix over HTTP: the search equals the post page for every viewer kind, moderator and support reach, locked communities, blocks, videos, the flags, the cursor walk and the literal wildcards

**Wave 4** *(blocked on Wave 3 completion)*

- [x] 12.8-04-PLAN.md — The statement budget, the HTTP tenant-isolation sweep and the proofs that the term is never logged and the statement timeout stays

**Wave 5** *(blocked on Wave 4 completion)*

- [x] 12.8-05-PLAN.md — The `feed` topbar slot in the manifest (order 8, no badge), the README, and the bootstrap tests the entry breaks

**Wave 6** *(blocked on Wave 5 completion)*

- [x] 12.8-06-PLAN.md — Web data layer: the term helpers, `q` on the feed fetch and `loadSearchPage` with its four states (ungated)

**Wave 7** *(blocked on Wave 6 completion)*

- [x] 12.8-07-PLAN.md — The shell: the `search` glyph, the dense header ladder chosen by the slot count and the slot's inheritance in the area menu, phone layout and desktop (gated on sketch 029)

**Wave 8** *(blocked on Wave 7 completion)*

- [x] 12.8-08-PLAN.md — The highlight: the fold with its offset map, the `renderText` hook of the shared linker, `<mark>` over escaped text and the window rule beyond the cut (gated)

**Wave 9** *(blocked on Wave 8 completion)*

- [x] 12.8-09-PLAN.md — The inputs of the page: the additive `SearchBar` props and focus return, the `EmptyState` title wrap and the pt-BR catalog pinned against the approved copy (gated)

**Wave 10** *(blocked on Wave 9 completion)*

- [x] 12.8-10-PLAN.md — The `/busca` page: the module-gated route, the field with its debounce and the URL as the source of truth, the hint, in-flight, empty and error states, the status line and the paging actions (gated)

**Wave 11** *(blocked on Wave 10 completion)*

- [x] 12.8-11-PLAN.md — The Playwright spec on a phone viewport, the shell spec's slot lists and the five-slot bar of a saved legacy-shaped menu, and the affected-map entry (gated)

**Wave 12** *(blocked on Wave 11 completion)*

- [x] 12.8-12-PLAN.md — The "Menu do app" editor knows the lupa: `unnamedTopKeys`, the page's split into named and unnamed keys, the unnamed row and preview chip, so a menu saved before the phase opens at 2 of 2 and saves with no refused Save (gated)

**Wave 13** *(blocked on Wave 12 completion)*

- [x] 12.8-13-PLAN.md — Release notes in `docs/DEPLOY.md` (web before API, no migration, the revisit trigger, the request-log check and the menu saved before the release), the owner's ledger `12.8-MANUAL-PROOFS.md`, the api-coverage line and the phase exit gate

**Cross-cutting constraints:**

- Precondition for every task of plans 07, 08, 09, 10, 11 and 12 (D-33, D-365, D-417): `grep -q '^approved: true' .planning/sketches/029-phase-12.8-designed-screens/README.md` succeeds; if it does not, the executor stops and reports `blocked: sketch 029 not approved`; the guard is the first clause of each task's verify command; the API plans 01 to 05 and the web data layer 06 never wait for it
- Nothing is pushed, deployed, applied to a hosted project or run against production by an agent; every `supabase` command carries `--local`; this phase creates no migration (D-930 as amended)

### Phase 13: App nativo iOS e Android por tenant (white-label)

**Goal**: Each tenant gets its own native iOS and Android app (own store listing, name, icon and bundle id), built from one codebase and fixed to that tenant's host. Stage 1 (this phase) is a native shell that opens the tenant's existing web screens and adds the native layer around them. Members and the tenant's staff find in it every feature of the web app, against the same API, with native push. Stage 2 (screens rebuilt 100% natively) is a later phase.
**Scope**: Post-MVP and additive. The web app, the PWA and the API keep working unchanged for a browser: nothing in the web is migrated, moved or removed, and a tenant without a native app is not affected. The app is a third client of `/v1/*`, beside the web BFF. Decisions: `13-CONTEXT.md` (D-600..D-619; D-616..D-619 were decided on 2026-11-04 after the research: the minimum report and block slice pulled from Phase 11, the purchase switch off by default, the shell-owned offline feed, the protected GitHub macOS build).
**Depends on**: Phase 7 (Realtime, notifications and Web Push), Phase 08.1 (membership chosen by host), Phase 09.2 (the tenant's own Supabase project: the app signs in against the project the by-host answer names), Phase 12 (the profile form gate the app must honour)
**Requirements**: NATIVE-01, NATIVE-02, NATIVE-03, NATIVE-04, NATIVE-05, NATIVE-06, NATIVE-07, NATIVE-08, NATIVE-09, NATIVE-10, NATIVE-11, NATIVE-12, NATIVE-13, NATIVE-14, NATIVE-15, NATIVE-16, NATIVE-17, NATIVE-18, NATIVE-19, NATIVE-20, NATIVE-21, NATIVE-22, NATIVE-23, NATIVE-24, NATIVE-25, NATIVE-26, NATIVE-27, NATIVE-28, NATIVE-29, NATIVE-30, NATIVE-31, NATIVE-32, NATIVE-33, NATIVE-34, NATIVE-35, NATIVE-36
**Plans:** 13/32 plans executed
**Success Criteria** (settled in `/gsd-discuss-phase 13`, 2026-11-03; decisions in `13-CONTEXT.md`):

  1. A member installs the tenant's app (its name, icon, splash and colors), signs in, recovers a forgotten password, confirms the account and accepts an invite through the web's own pages inside the app, and lands on that tenant's Início. The app is fixed to the tenant's host: no community picker, and a session whose membership does not belong to that tenant is refused like `TENANT_HOST_MISMATCH`. The refusals `MEMBERSHIP_BLOCKED`, `MEMBERSHIP_INVITED`, `SUBSCRIPTION_PENDING`, `PROFILE_FORM_PENDING` and `TENANT_SUSPENDED|PREPARING|UPDATING|UNAVAILABLE` each land on the screen the web shows (D-608).
  2. Every member and staff screen of the web works inside the app by permission, for `member`, `admin_tenant` and `support_tenant` from the first published version (D-602); a test shows a browser user sees no difference from the additive web changes (D-603), and the PWA install prompt, the iOS home-screen hint and the Web Push button are hidden inside the app.
  3. A member who allows notifications on an iPhone or an Android phone, after the explanatory screen that follows the first sign-in, receives the same events the web pushes as native notifications; tapping one opens the matching page; logging out removes that device; the unread number shows on the app icon. The device token is stored in the tenant's own project with RLS and a two-tenant negative test (D-606, D-613, D-614).
  4. The auth e-mail links, the shared post links and the tap on a notification open the app when it is installed (Universal Links and App Links verified on the tenant's primary domain, the verification files served per host) and the browser when it is not (D-611).
  5. A member can turn on a Face ID, fingerprint or passcode lock in Perfil, posts with the camera or the library, shares natively, reads the last feed seen without a connection (a native read-only list owned by the shell, D-618), and sees a branded "sem internet" screen with a retry (D-612, D-613).
  6. A member deletes their account from Perfil in the app and in the web: the account is deactivated at once, signing in within 14 days cancels it, after 14 days a job anonymises it (posts and comments stay as "Membro removido"), with a two-tenant negative test (D-609, D-610).
  7. A product's purchase opens its `checkoutUrl` in the phone's browser; the app never takes a card; each tenant has a switch per store (iPhone, Android), OFF by default in both (D-617), that hides price, button and link, leaving a neutral padlock and keeping content unlocked for members who have access (D-615).
  8. A new "App" tab on the tenant in `/plataforma` stores the store publishing access and the Apple push key write-only and sealed (never returned or logged); one command or workflow builds a tenant's app (name, icon, splash, bundle id and application id, host, associated domain) and sends it to TestFlight and Google internal testing; the store listing is assembled with a reviewer account; the pilot tenant's app is published in both stores (D-604..D-607).

  9. Before the pilot is submitted, a member can report a post or a comment and block another member, in the web and in the app, and the tenant's `admin_tenant` works a list of reports and acts on each (ignore, remove the content, block the author), as Apple 1.2 and Google's user-generated-content policy require (D-616; pulled from Phase 11, which keeps stories, communities and direct messages as report subjects and the block's effect on messaging, follow and the profile button).

**UI hint**: yes — the app follows the web app's own design, adapted to the phone (decided by Igor on 2026-11-03): no new design from the design team. A UI-SPEC and a sketch gate still come first (`/gsd-ui-phase 13`), to fix the native adaptations (navigation, gestures, safe areas, keyboards, pickers).
**Research needed**: High — the approach, the store account owner and the push-credential model are decided (D-600, D-604..D-606); what is left to the researcher: (a) the shell technology that lets stage 2 replace single screens inside the same app (Expo with a WebView is the candidate) and how the web pages talk to the native layer; (b) what WKWebView and the Android WebView do with the web's cookie session, the service worker (iOS app-bound domains), file inputs and camera, HLS and Mux playback, TUS uploads, the Supabase Realtime socket and `navigator.share`; (c) the current App Store rules 4.2, 4.2.6, 4.3, 3.1.1, 3.1.3 and 5.1.1(v), and the Google Play payments policy for an external purchase link, with the Brazilian rules; (d) Universal Links and App Links on a customer-owned custom domain, and the per-host verification files; (e) FCM HTTP v1 with one Firebase project and an Apple key per tenant, versus calling APNs directly; (f) how to build and send to the stores per tenant (EAS or GitHub Actions macOS runners, fastlane or the stores' APIs) with credentials read from the sealed registry.
**Notes**: Requested by Igor on 2026-11-03 after the codebase assessment. Decisions of 2026-11-03 (assessment): (1) one app per tenant, not one shared app; (2) everything: member area and tenant admin screens; (3) purchases stay as today, the `checkoutUrl` opens in the browser, no in-app purchase (accepted store-review risk); (4) the UI is the web's own, adapted. Decisions of the discussion (2026-11-03, `13-CONTEXT.md`): two stages with a native shell first; tenant-owned store accounts; credentials on an "App" tab and a build command; one Firebase project of the platform; the platform assembles the store listing; delete my account with a 14-day grace in the app and the web; links open the app; three phone extras; a per-store, per-tenant purchase switch. The platform panel stays web-only. PROJECT.md's "Native iOS/Android apps" out-of-scope line is rewritten when this phase is planned.
**What must be created**: the app workspace (`apps/mobile`, the shell) and its bridge to the web pages; native push (a migration on `push_subscriptions` for a native token and platform with relaxed `p256dh`/`auth`, a new transport in the worker beside `web-push`, register and delete routes, the payload `url` opened as a page in the shell, the icon badge); the "App" tab in `/plataforma` with sealed write-only credentials and the associated-domain data; the per-host `apple-app-site-association` and `assetlinks.json` routes in the web; web changes inert in a browser that detect the app (D-603); the Face ID / passcode lock, the branded offline screen and the offline last feed; the delete-account screen, route, grace column and anonymisation job in the web and the app; the purchase switch per store; the per-tenant build and release command or workflow and the store listing assembly. Not needed in stage 1, because the web pages already do it: the media uploader, the HLS player and a client-safe `@rede-social/contracts` (stage 2 will need them).

Plans:
**Wave 1**

- [ ] 13-01-PLAN.md — Sketch gate 017: the 67 prototype-less frames and Igor's approval (wave 1)
- [x] 13-03-PLAN.md — Contracts: the native subpath, the bridge, id derivation, state functions and additive fields (wave 1)

**Wave 2** *(blocked on Wave 1 completion)*

- [ ] 13-02-PLAN.md — Expo supply-chain checkpoint and the apps/mobile workspace with host classification and the UA marker (wave 2)
- [x] 13-05-PLAN.md — Control-plane tables for the App tab and sealed credentials, pgTAP (wave 2)
- [x] 13-06-PLAN.md — push_subscriptions native devices: table change, functions, pgTAP (wave 2)
- [x] 13-24-PLAN.md — App images from the tenant branding: store icons, splash, adaptive and notification icons (wave 2)

**Wave 3** *(blocked on Wave 2 completion)*

- [ ] 13-04-PLAN.md — Wave 0: prerequisites, nine real-device and real-domain spikes, proof documents (wave 3)
- [x] 13-07-PLAN.md — Account deletion schema: request, cancel, deadline, anonymisation in place, pgTAP (wave 3)
- [x] 13-09-PLAN.md — Core apps module and the platform App routes, write-only credentials (wave 3)
- [x] 13-11-PLAN.md — Native device save and delete through the existing notifications route (wave 3)

**Wave 4** *(blocked on Wave 3 completion)*

- [x] 13-08-PLAN.md — Reports and member blocks schema and definers, pgTAP; names the Phase 11 ids covered (wave 4)
- [x] 13-10-PLAN.md — By-host app block, minimum-version read and the fail-closed purchaseVisible bootstrap (wave 4)
- [ ] 13-12-PLAN.md — Worker: APNs and FCM transports, per-tenant keys, badge payload (wave 4)
- [ ] 13-16-PLAN.md — Web marker, install gate, bridge client, native share, logout signal and platform header (wave 4)
- [ ] 13-23-PLAN.md — Shell hardening: origin-checked bridge router, external links, entry paths, resilience (wave 4)
- [x] 13-29-PLAN.md — platform:app-release command, sealed unseal and signing material, store clients, fake stores (wave 4)

**Wave 5** *(blocked on Wave 4 completion)*

- [x] 13-13-PLAN.md — Account deletion API, cancel by sign-in and the anonymisation job with the completion e-mail (wave 5)
- [ ] 13-21-PLAN.md — Platform App tab part 1: tab, identity, write-only credential sheets (wave 5)
- [ ] 13-27-PLAN.md — App lock, lock screen and the privacy-cover native module (wave 5)
- [ ] 13-30-PLAN.md — Protected GitHub macOS and Ubuntu release workflow, its static guard and the runbook (wave 5)
- [x] 13-31-PLAN.md — Store listing assembly, Review Notes and the reviewer account (wave 5)

**Wave 6** *(blocked on Wave 5 completion)*

- [x] 13-14-PLAN.md — Reports and blocks API, the blocked-author read filter and the riders (wave 6)
- [ ] 13-15-PLAN.md — Per-host apple-app-site-association and assetlinks.json and the proxy allowance (wave 6)
- [ ] 13-22-PLAN.md — Platform App tab part 2: links, purchase switches off by default, listing, checklist (wave 6)
- [ ] 13-25-PLAN.md — Per-tenant Expo config, branding record, load-failure, update and loading-bar screens (wave 6)

**Wave 7** *(blocked on Wave 6 completion)*

- [ ] 13-17-PLAN.md — Native push explainer, notification row, app-lock row and the icon badge sender (wave 7)
- [ ] 13-26-PLAN.md — Shell push and links: permission, device token, notification tap, universal links, badge (wave 7)

**Wave 8** *(blocked on Wave 7 completion)*

- [ ] 13-18-PLAN.md — Purchase switch in the web: padlock, neutral note and locked states (wave 8)
- [ ] 13-28-PLAN.md — Shell-owned saved feed: snapshot sender, store, offline decision and native list (wave 8)

**Wave 9** *(blocked on Wave 8 completion)*

- [ ] 13-19-PLAN.md — Excluir minha conta screens, scheduled screen, public explanation page and cancel toast (wave 9)

**Wave 10** *(blocked on Wave 9 completion)*

- [ ] 13-20-PLAN.md — Report and block screens and the admin reports queue (wave 10)

**Wave 11** *(blocked on Wave 10 completion)*

- [ ] 13-32-PLAN.md — Pilot decision, phase gate, device and store proofs, publication (wave 11)

## Progress

**Execution Order:**
Phases execute in numeric order: 1 -> 2 -> 3 -> 4 -> 5 -> 05.1 -> 05.2 -> 05.3 -> 6 -> 7 -> 8, whose go-live gate closes the MVP, then 08.3 (school admin, inserted 2026-10-13) -> 08.4 (product-side course and live links, inserted 2026-10-14) -> 08.5 (member-side course and live unlock, inserted 2026-10-15) -> 08.6 (member area, inserted 2026-10-16) -> 08.7 (real profile data, inserted 2026-10-16), then the post-MVP "Rede social" phases 9, then 09.1 -> 09.2 -> 09.3 (FRONT.pdf backend pendencies, inserted 2026-10-26), then 10 -> 11, then 12 (tenant profile form, added 2026-10-29; no dependency on 10-11, so it can run first if Igor chooses). Phase 01.1 (cloud provisioning) is out of band: it depends only on Phase 1 and runs whenever the accounts exist; it must be complete before the Phase 8 pilot go-live gate.

| Phase | Plans Complete | Status | Completed |
|-------|----------------|--------|-----------|
| 1. Foundation - Kernel, Tenancy, Auth & CI/CD | 9/9 | Complete    | 2026-09-14 |
| 01.1. Cloud Provisioning & First Release (INSERTED) | 0/3 | Deferred (needs accounts) | - |
| 2. Tenant Shell, Branding & Platform Panel | 20/20 | In Progress|  |
| 3. Media Pipeline & Member Profiles | 8/8 | In Progress|  |
| 4. Feed | 10/10 | In Progress|  |
| 5. Communities & Stories | 12/12 | Complete    | 2026-09-25 |
| 6. Events | 9/9 | In Progress|  |
| 7. Notifications, Web Push & Chat | 15/15 | Complete    | 2026-10-01 |
| 8. Moderation, Tenant Admin Panel & Pilot Hardening | 11/12 | In Progress|  |
| 08.2. Loja e Acesso a Comunidades por Compra (INSERTED) | 12/12 | Complete    | 2026-10-09 |
| 08.3. Cursos: Admin de Curso, Módulo, Aula, Trilha e Live (INSERTED) | 12/12 | Complete    | 2026-10-14 |
| 08.4. Vínculo Produto → Curso e Live (INSERTED) | 5/5 | Complete    | 2026-10-15 |
| 08.5. Liberação de Cursos e Lives para o Membro (INSERTED) | 13/13 | Complete    | 2026-10-16 |
| 08.6. Área de Membros (INSERTED) | 13/13 | Complete    | 2026-10-18 |
| 08.7. Dados Reais do Perfil (INSERTED) | 13/13 | Complete    | 2026-10-19 |
| 9. Rede Social - Follow, Member Posts and Explorar | 17/17 | Complete    | 2026-10-20 |
| 09.1. Acesso por gateway de pagamento | 22/22 | In Progress|  |
| 09.2. Banco por Tenant: projeto Supabase dedicado por tenant (INSERTED) | 24/28 | In Progress|  |
| 09.3. Pendências de backend do FRONT.pdf (INSERTED) | 9/9 | Complete    | 2026-10-27 |
| 10. Rede Social - Member Stories and Communities | 15/15 | Complete    | 2026-11-12 |
| 10.1. Rede Social - Ingresso pago do evento pela Kiwify (INSERTED) | 19/19 | Complete    | 2026-11-13 |
| 10.2. Abertura das inscrições do evento com contagem regressiva (INSERTED) | 16/16 | In Progress|  |
| 11. Rede Social - Direct Messages, Member Blocking and Reports | 28/28 | In Progress|  |
| 11.1. Permissões do comprador por produto numa comunidade (INSERTED) | 20/20 | Complete    | 2026-11-25 |
| 12. Formulário de perfil do tenant | 18/18 | Complete    | 2026-11-02 |
| 12.4. Abertura de chamado no suporte (INSERTED) | 22/22 | In Progress|  |
| 12.5. Mensagem de voz no chat (INSERTED) | 18/18 | Complete    | 2026-11-17 |
| 12.6. Grade de publicações no perfil (INSERTED) | 11/11 | Complete    | 2026-11-27 |
| 12.7. Fixar publicações no próprio perfil (INSERTED) | 9/9 | In Progress|  |
| 12.8. Busca de publicações pela lupa do header (INSERTED) | 13/13 | In Progress|  |
| 13. App nativo iOS e Android por tenant (white-label) | 13/32 | In Progress|  |

---
*Roadmap created: 2026-09-11*
