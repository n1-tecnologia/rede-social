# Phase 12.6 deferred items (out of scope, found while executing)

Found by plan 12.6-03 on 2026-11-27. None is caused by Phase 12.6 changes (no SQL, no stories or events code).

| Where | What | Likely cause |
|-------|------|--------------|
| `supabase/tests/141-event-attendances.sql` test 21 | the count aggregate plan names `event_attendances_tenant_event_user_uq` instead of `event_attendances_tenant_event_status_idx` | planner/statistics on the local database |
| `supabase/tests/154-moderation-log.sql` test 65 | log rows anchored to memberships that no longer exist | integration-suite residue (known trip, run pgTAP before integration on a clean database) |
| `supabase/tests/232-feed-community-audience.sql` tests 55, 56 | Início plan pins (`feed_posts_tenant_org_*_idx` by name) fail | present with and without plan 01's index (checked by dropping it and recreating it), so environmental |
| `apps/api/tests/integration/feed-query-budget.test.ts` events and stories budgets | `body.items.length` is 0 | the seed is time-dependent; its upcoming events and 24 h stories are in the past |
| `apps/api/tests/integration/isolation.test.ts` b3, b8, events and phase 10 stories cases | same empty seeded events and stories | same; a reseed (`pnpm db:reset`, `pnpm db:seed`) is the owner's word |
