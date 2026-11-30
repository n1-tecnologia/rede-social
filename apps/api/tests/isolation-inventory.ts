/**
 * The isolation inventory (08-10, TENANT-05, ROADMAP Phase 8 SC 4, D-344): every route the API
 * mounts, classified. The route table (`app.routes` from `src/app.ts`) is the source of truth for
 * "every endpoint"; this map only annotates it.
 *
 * Each key is `"<METHOD> <path>"` exactly as Hono reports it (with `:param` placeholders, `ALL`
 * middleware rows skipped). Each value is ONE of:
 *
 *   - `{ case: '<id>' }` — the cross-tenant case that proves the route. The id is the PREFIX of an
 *     `it(...)` title in `tests/integration/isolation.test.ts` or `tests/integration/realtime.test.ts`
 *     (`'b10'`, `'phase 7 sweep'`, `'inventory sweep: feed'`, …). That case asks the route the
 *     isolation question with a session of tenant A against tenant B's ids or host, and asserts the
 *     positive control beside the negative (T-03-56);
 *   - `{ exempt: '<reason>' }` — the route has no tenant data to leak, or authenticates by a means
 *     other than a tenant session. Exemptions are deliberately few, and each carries its reason.
 *
 * `tests/unit/isolation-inventory.test.ts` (no database, part of `pnpm turbo test`) fails when:
 *   - a mounted route has no entry here (a NEW route shipped without an isolation case);
 *   - an entry names a route that no longer exists (a stale entry hiding a rename);
 *   - a case id matches no `it(` title in the two suites (a deleted or renamed case);
 *   - an exemption's reason is shorter than 10 characters.
 *
 * HOW TO ADD A ROUTE: write its cross-tenant case first (a new `it()` or a new block inside the
 * sweep of its phase, negative beside positive control, plus the wrong-host 403), then add its
 * entry here pointing at that case. Only then does the unit check go green again.
 *
 * WHY CHECKED IN, NOT GENERATED: a generated map would classify a new route automatically, which
 * is exactly the decision this file exists to force on a person. Writing the entry is the moment
 * someone answers "which test proves tenant B cannot reach this?" — and a reviewer sees the answer
 * in the diff.
 */
export type IsolationEntry = { case: string } | { exempt: string };

/** Shared reason for the super_admin lane: no membership, no tenant lane, its own guard. */
const PLATFORM_LANE =
  'super_admin lane behind requireSuperAdmin: no membership and no tenant lane; covered by g, g2 and p';

export const ISOLATION_INVENTORY: Record<string, IsolationEntry> = {
  // ── Infrastructure and public lanes (no tenant session) ────────────────────────────────────
  'GET /v1/openapi.json': {
    exempt: 'the OpenAPI document: static route metadata, reads no tenant row',
  },
  'GET /v1/health': { exempt: 'liveness probe: answers { ok } and reads no tenant row' },
  'GET /v1/public/tenants/by-host': { case: 'i' },
  'GET /v1/public/tenants/:slug': {
    exempt:
      "public pre-login lookup by slug: unauthenticated, answers the one named tenant's public brand only (the case i shape; hosts.test.ts pins the key set)",
  },
  'GET /v1/public/tenants/:slug/app-version': {
    exempt:
      "public minimum-version read (13-10, NATIVE-07): unauthenticated, answers the named tenant's two version floors and store links only, from the control plane, no tenant row and no member data; public-app.test.ts pins the strict answer",
  },
  'POST /v1/public/signup/:slug': {
    exempt:
      "public sign-up: unauthenticated, writes one membership into the slug's own tenant only; signup.test.ts proves the refusals",
  },
  'POST /v1/hooks/auth/send-email': {
    exempt:
      'GoTrue Send Email Hook: server-to-server, authenticated by its standard-webhooks signature, no tenant session (send-email-hook.test.ts)',
  },
  'POST /v1/hooks/auth/send-email/:hookRef': {
    exempt:
      "one Supabase project's Send Email Hook (09.2-11): server-to-server, the reference only selects the project and that project's own sealed secret authenticates the standard-webhooks signature; a tenant of another project is refused wrong_project (send-email-hook-b.test.ts)",
  },
  'POST /v1/webhooks/mux': {
    exempt:
      "video provider webhook: server-to-server, authenticated by the provider's HMAC over the raw body, no tenant session (mux-webhook.test.ts)",
  },
  'GET /v1/webhooks/:provider/:integrationId': {
    exempt:
      "payment gateway liveness probe: answers a static { status: 'ok' } and reads no row (payments-webhook.test.ts)",
  },
  'POST /v1/webhooks/:provider/:integrationId': {
    exempt:
      "payment gateway webhook: server-to-server, authenticated by the integration's own token as an HMAC over the raw bytes; the tenant comes from the integration row and no tenant session exists; payments-webhook.test.ts and payments-apply.test.ts pin the wrong-signature, wrong-integration and cross-tenant-product cases",
  },

  // ── /v1/me ──────────────────────────────────────────────────────────────────────────────────
  // 13-14 (D-616, NATIVE-31): a member of another tenant reporting this tenant's content is the bare 404.
  'POST /v1/reports': { case: 'phase 13 sweep: reports and blocks' },
  // 13-14 (D-616, NATIVE-33): the blocks are the caller's own rows in their own tenant; a foreign id is the same
  // CANNOT_BLOCK as an unknown one and the wrong host is refused.
  'GET /v1/blocks': { case: 'phase 13 sweep: reports and blocks' },
  'POST /v1/blocks': { case: 'phase 13 sweep: reports and blocks' },
  'DELETE /v1/blocks/:userId': { case: 'phase 13 sweep: reports and blocks' },
  // 11-27 (D-733, T-11-34): the block and unblock keyed by MEMBERSHIP id (no user id on the wire); one case proves both
  // (tenant B's session on tenant A's membership id is the same CANNOT_BLOCK as an unknown id and blocks nobody, the unblock of
  // it is the changed:false of nobody, beside both positive controls and the wrong-host 403).
  'POST /v1/blocks/members/:membershipId': { case: 'phase 11 sweep: block by membership' },
  'DELETE /v1/blocks/members/:membershipId': { case: 'phase 11 sweep: block by membership' },
  'GET /v1/me/bootstrap': { case: 'f' },
  'GET /v1/me/counters': { case: 'phase 7 sweep' },
  'GET /v1/me/profile': { case: 'inventory sweep: me and media' },
  'PATCH /v1/me/profile': { case: 'o' },
  'POST /v1/me/profile/dismiss-nudge': { case: 'inventory sweep: me and media' },
  'GET /v1/me/profile-form': { case: 'phase 12 sweep: profile form member' },
  'PUT /v1/me/profile-form/answers': { case: 'phase 12 sweep: profile form member' },
  'POST /v1/me/profile-form/dismiss-notice': { case: 'phase 12 sweep: profile form member' },
  'POST /v1/me/accept-invite': { case: 'inventory sweep: me and media' },
  // 09.1-10 (PAY-15, D-302, T-09.1-51): the cut screen's read names only the session's tenant and its own
  // stored link; a session of the other tenant on this host is refused with TENANT_HOST_MISMATCH.
  'GET /v1/me/subscription': { case: 'phase 09.1 sweep: member reads' },
  'GET /v1/me/invite': { case: 'inventory sweep: me and media' },
  'POST /v1/me/account-deletion': { case: 'phase 13 sweep: account deletion' },
  'GET /v1/me/account-deletion': { case: 'phase 13 sweep: account deletion' },

  // ── /v1/join (08.1 identity lane: requireIdentity, no membership, no tenant lane) ──────────────
  // The full guard matrix and D-302 byte checks live in join.test.ts; 08.1-07 adds the
  // shared-identity cases.
  'GET /v1/join/state': { case: '08.1 join sweep' },
  'GET /v1/join/communities': { case: '08.1 join sweep' },
  'POST /v1/join': { case: '08.1 join sweep' },

  // ── /v1/media (the private bucket's broker) ─────────────────────────────────────────────────
  'GET /v1/media': { case: 'inventory sweep: me and media' },
  'GET /v1/media/:assetId': { case: 'inventory sweep: me and media' },
  // The storage-minting routes: each has a cross-tenant 404 beside the OWNER's positive control in
  // `storage sweep` (T-03-56); the older single-direction cases j, k, l, m and p still run too.
  'GET /v1/media/:assetId/playback': { case: 'storage sweep' },
  // 12.6-02 (GRID-18, T-12.6-06): the poster is the playback gate's twin; a foreign id is the bare 404.
  'GET /v1/media/:assetId/poster': { case: 'poster sweep' },
  'POST /v1/media/uploads': { case: 'storage sweep' },
  'POST /v1/media/uploads/:assetId/complete': { case: 'storage sweep' },
  'GET /v1/media/:assetId/:variant': { case: 'storage sweep' },
  'DELETE /v1/media/:assetId': { case: 'storage sweep' },

  // ── /v1/members (the member directory) ──────────────────────────────────────────────────────
  'GET /v1/members': { case: 'n' },
  'GET /v1/members/:membershipId': { case: 'n' },
  // 12-07 (PFORM-08, PFORM-18, PFORM-19, T-12-17, T-12-18): another tenant's member is the same bare 404 as an
  // unknown id and the wrong host is TENANT_HOST_MISMATCH, each beside a same-tenant positive control.
  'GET /v1/members/:membershipId/profile-answers': { case: 'phase 12 sweep: profile form answers' },

  // ── /v1/admin (Phase 8, the tenant admin panel) ─────────────────────────────────────────────
  'GET /v1/admin/moderation-log': { case: 'phase 8 sweep' },
  // 13-14 (D-616, NATIVE-31, T-13-32, T-13-33): the reports queue and its resolve. A lab admin lists none of the
  // demo tenant's reports and cannot resolve one; the demo session on the lab host is refused; each beside a
  // same-tenant positive control (`phase 13 sweep: reports and blocks`).
  'GET /v1/admin/reports': { case: 'phase 13 sweep: reports and blocks' },
  'POST /v1/admin/reports/:id/resolve': { case: 'phase 13 sweep: reports and blocks' },
  'GET /v1/admin/members': { case: 'phase 8 sweep' },
  'GET /v1/admin/members/:membershipId': { case: 'phase 8 sweep' },
  'POST /v1/admin/members/:membershipId/block': { case: 'phase 8 sweep' },
  'POST /v1/admin/members/:membershipId/unblock': { case: 'phase 8 sweep' },
  'PUT /v1/admin/members/:membershipId/role': { case: 'phase 8 sweep' },
  'GET /v1/admin/branding': { case: 'phase 8 sweep' },
  'PUT /v1/admin/branding/colors': { case: 'phase 8 sweep' },
  // Storage-minting: `storage sweep` holds the lab admin's own complete as the positive control;
  // the phase 8 sweep also refuses the super-admin-started lab upload.
  'POST /v1/admin/branding/uploads': { case: 'storage sweep' },
  'POST /v1/admin/branding/uploads/:uploadId/complete': { case: 'storage sweep' },
  'DELETE /v1/admin/branding/icon': { case: 'phase 8 sweep' },
  // 12.3-15 (D-697): the phone menu writes; each has its cross-tenant case in 'phase 12.3 sweep: phone menu'.
  'PUT /v1/admin/branding/phone-menu': { case: 'phase 12.3 sweep: phone menu' },
  'DELETE /v1/admin/branding/phone-menu': { case: 'phase 12.3 sweep: phone menu' },
  'PATCH /v1/admin/tenant': { case: 'phase 8 sweep' },
  'GET /v1/admin/rules': { case: 'phase 8 sweep' },
  'PUT /v1/admin/rules': { case: 'phase 8 sweep' },

  // ── /v1/platform (the super_admin's lane) ───────────────────────────────────────────────────
  'GET /v1/platform/tenants': { exempt: PLATFORM_LANE },
  'POST /v1/platform/tenants': { exempt: PLATFORM_LANE },
  'GET /v1/platform/tenants/:id': { exempt: PLATFORM_LANE },
  'PATCH /v1/platform/tenants/:id': { exempt: PLATFORM_LANE },
  'POST /v1/platform/tenants/:id/status': { exempt: PLATFORM_LANE },
  'PUT /v1/platform/tenants/:id/modules/:key': { exempt: PLATFORM_LANE },
  'GET /v1/platform/tenants/:id/modules/social/settings': { exempt: PLATFORM_LANE },
  'PUT /v1/platform/tenants/:id/modules/social/settings': { exempt: PLATFORM_LANE },
  'GET /v1/platform/tenants/:id/invites': { exempt: PLATFORM_LANE },
  'POST /v1/platform/tenants/:id/invites/:inviteId/resend': { exempt: PLATFORM_LANE },
  'GET /v1/platform/tenants/:id/domains': { exempt: PLATFORM_LANE },
  // 09.2-14 (D-541..D-543, D-539): the panel's view of a tenant's Supabase project, super_admin only.
  'POST /v1/platform/projects/precheck': { exempt: PLATFORM_LANE },
  'GET /v1/platform/tenants/:id/database': { exempt: PLATFORM_LANE },
  'POST /v1/platform/tenants/:id/database/verify': { exempt: PLATFORM_LANE },
  'POST /v1/platform/tenants/:id/database/bootstrap/resume': { exempt: PLATFORM_LANE },
  'PUT /v1/platform/tenants/:id/database/credentials': { exempt: PLATFORM_LANE },
  'PUT /v1/platform/tenants/:id/database/token': { exempt: PLATFORM_LANE },
  // 13-09 (D-605, D-615, D-617): the App tab, super_admin only; the store credentials are write-only.
  'GET /v1/platform/tenants/:id/app': { exempt: PLATFORM_LANE },
  'PUT /v1/platform/tenants/:id/app/credentials/:kind': { exempt: PLATFORM_LANE },
  'PUT /v1/platform/tenants/:id/app/ids': { exempt: PLATFORM_LANE },
  'PUT /v1/platform/tenants/:id/app/links': { exempt: PLATFORM_LANE },
  'PUT /v1/platform/tenants/:id/app/purchase': { exempt: PLATFORM_LANE },
  'PUT /v1/platform/tenants/:id/app/privacy': { exempt: PLATFORM_LANE },
  'PUT /v1/platform/tenants/:id/app/checklist/:key': { exempt: PLATFORM_LANE },
  // 13-31 (D-607, T-13-55): the reviewer account App Review signs in with; its password is sealed and never returned.
  'POST /v1/platform/tenants/:id/app/reviewer': { exempt: PLATFORM_LANE },
  'POST /v1/platform/tenants/:id/app/reviewer/rotate': { exempt: PLATFORM_LANE },
  'POST /v1/platform/tenants/:id/domains': { exempt: PLATFORM_LANE },
  'POST /v1/platform/tenants/:id/domains/:domainId/verify': { exempt: PLATFORM_LANE },
  'POST /v1/platform/tenants/:id/domains/:domainId/restart': { exempt: PLATFORM_LANE },
  'POST /v1/platform/tenants/:id/domains/:domainId/primary': { exempt: PLATFORM_LANE },
  'DELETE /v1/platform/tenants/:id/domains/:domainId': { exempt: PLATFORM_LANE },
  // The two platform routes that MINT a Storage URL are not exempted: the path tenant is the
  // prefix, and a lab upload completed under the demo id is the unknown-id 404 (`storage sweep`).
  'POST /v1/platform/tenants/:id/branding/uploads': { case: 'storage sweep' },
  'POST /v1/platform/tenants/:id/branding/uploads/:uploadId/complete': { case: 'storage sweep' },
  'PUT /v1/platform/tenants/:id/branding/colors': { exempt: PLATFORM_LANE },
  'DELETE /v1/platform/tenants/:id/branding/icon': { exempt: PLATFORM_LANE },
  'PUT /v1/platform/tenants/:id/branding/look': { exempt: PLATFORM_LANE },

  // ── /v1/feed ────────────────────────────────────────────────────────────────────────────────
  'GET /v1/feed': { case: 'a' },
  'GET /v1/feed/video-communities': { case: 'b9' },
  'GET /v1/feed/posts/:postId': { case: 'b' },
  // 12.6-05 (GRID-16): the author grid's count answers another tenant's membership id as the bare 404 of an unknown uuid.
  'GET /v1/feed/authors/:membershipId/count': { case: 'author grid sweep' },
  // 10-10: a post naming a member community of another tenant is the bare 404 (the owner seam).
  'POST /v1/feed/posts': { case: 'phase 10 sweep: member communities and their posts' },
  'PATCH /v1/feed/posts/:postId': { case: 'inventory sweep: feed' },
  'DELETE /v1/feed/posts/:postId': { case: 'inventory sweep: feed' },
  // 12.7-02 (PIN-18): another tenant's post id is the bare 404 of an unknown uuid on both pin routes.
  'PUT /v1/feed/posts/:postId/pin': { case: 'pin sweep' },
  'DELETE /v1/feed/posts/:postId/pin': { case: 'pin sweep' },
  'POST /v1/feed/posts/:postId/like': { case: 'inventory sweep: feed' },
  'DELETE /v1/feed/posts/:postId/like': { case: 'inventory sweep: feed' },
  'GET /v1/feed/posts/:postId/comments': { case: 'inventory sweep: feed' },
  'POST /v1/feed/posts/:postId/comments': { case: 'inventory sweep: feed' },
  'DELETE /v1/feed/comments/:commentId': { case: 'phase 8 sweep' },
  'POST /v1/feed/comments/:commentId/like': { case: 'inventory sweep: feed' },
  'DELETE /v1/feed/comments/:commentId/like': { case: 'inventory sweep: feed' },
  'GET /v1/feed/comments/:commentId/replies': { case: 'inventory sweep: feed' },
  'GET /v1/feed/comments/:commentId/thread': { case: 'phase 7 sweep' },

  // ── /v1/communities ─────────────────────────────────────────────────────────────────────────
  // 10-10 (MPUB-07, T-10-37): member communities widen who creates, edits and reads these routes; the phase 10
  // sweep asks each of them the isolation question with the lab's member community and the demo's two sessions.
  'GET /v1/communities': { case: 'phase 10 sweep: member communities and their posts' },
  'GET /v1/communities/:communityId': {
    case: 'phase 10 sweep: member communities and their posts',
  },
  'POST /v1/communities': { case: 'phase 10 sweep: member communities and their posts' },
  'PUT /v1/communities/order': { case: 'phase 10 sweep: member communities and their posts' },
  'PATCH /v1/communities/:communityId': {
    case: 'phase 10 sweep: member communities and their posts',
  },
  'DELETE /v1/communities/:communityId': {
    case: 'phase 10 sweep: member communities and their posts',
  },

  // ── /v1/stories ─────────────────────────────────────────────────────────────────────────────
  // 10-10 (MPUB-07, T-10-37): the member's own history, the highlight writes whose guards widened to the creator
  // (any-of manage or publish, 10-09), the catalog and the member stories, all through the phase 10 sweep.
  'GET /v1/stories/mine': { case: 'phase 10 sweep: member stories and highlights' },
  'GET /v1/stories/highlights': { case: 'phase 10 sweep: member stories and highlights' },
  'GET /v1/stories/highlights/catalog': { case: 'phase 10 sweep: member stories and highlights' },
  // 11.1-09 (UI-D-884 (3)): the staff-only open-highlight counts per community; one case proves it (the demo admin naming a lab
  // community id gets no row for it, the demo session on the lab host is refused, beside the demo positive control).
  'GET /v1/stories/highlights/open-counts': {
    case: 'phase 11.1 sweep: story highlight open-counts',
  },
  'PUT /v1/stories/highlights/order': { case: 'phase 10 sweep: member stories and highlights' },
  'GET /v1/stories/highlights/:highlightId': {
    case: 'phase 10 sweep: member stories and highlights',
  },
  'POST /v1/stories/highlights': { case: 'phase 10 sweep: member stories and highlights' },
  'PUT /v1/stories/highlights/:highlightId/stories/:storyId': {
    case: 'phase 10 sweep: member stories and highlights',
  },
  'PATCH /v1/stories/highlights/:highlightId': {
    case: 'phase 10 sweep: member stories and highlights',
  },
  'DELETE /v1/stories/highlights/:highlightId': {
    case: 'phase 10 sweep: member stories and highlights',
  },
  'DELETE /v1/stories/highlights/:highlightId/stories/:storyId': {
    case: 'phase 10 sweep: member stories and highlights',
  },
  'POST /v1/stories/views': { case: 'b8' },
  'GET /v1/stories': { case: 'b3' },
  'GET /v1/stories/authors': { case: 'phase 10 sweep' },
  'GET /v1/stories/authors/:membershipId': { case: 'phase 10 sweep' },
  'GET /v1/stories/:storyId': { case: 'phase 10 sweep: member stories and highlights' },
  'POST /v1/stories': { case: 'phase 10 sweep: member stories and highlights' },
  'DELETE /v1/stories/:storyId': { case: 'phase 10 sweep: member stories and highlights' },
  'POST /v1/stories/:storyId/likes': { case: 'inventory sweep: stories and communities' },
  'DELETE /v1/stories/:storyId/likes': { case: 'inventory sweep: stories and communities' },
  'GET /v1/stories/:storyId/comments': { case: 'inventory sweep: stories and communities' },
  'POST /v1/stories/:storyId/comments': { case: 'inventory sweep: stories and communities' },
  'DELETE /v1/stories/:storyId/comments/:commentId': { case: 'phase 8 sweep' },
  'GET /v1/stories/:storyId/highlights': { case: 'phase 10 sweep: member stories and highlights' },

  // ── /v1/events ──────────────────────────────────────────────────────────────────────────────
  'GET /v1/events': { case: 'b4' },
  'POST /v1/events': { case: 'inventory sweep: events' },
  'GET /v1/events/next': { case: 'inventory sweep: events' },
  'GET /v1/events/:eventId': { case: 'b4' },
  'PUT /v1/events/:eventId/rsvp': { case: 'b4' },
  'GET /v1/events/:eventId/edit': { case: 'inventory sweep: events' },
  'GET /v1/events/:eventId/photos': { case: 'inventory sweep: event photos and community order' },
  'POST /v1/events/:eventId/photos': { case: 'inventory sweep: event photos and community order' },
  'DELETE /v1/events/:eventId/photos/:photoId': {
    case: 'inventory sweep: event photos and community order',
  },
  'PUT /v1/events/:eventId': { case: 'inventory sweep: events' },
  'PATCH /v1/events/:eventId': { case: 'inventory sweep: events' },
  'DELETE /v1/events/:eventId': { case: 'inventory sweep: events' },
  'POST /v1/events/:eventId/check-in': { case: 'b4' },
  'POST /v1/events/:eventId/enter': { case: 'b4' },
  'GET /v1/events/:eventId/attendance/summary': { case: 'inventory sweep: events' },
  'GET /v1/events/:eventId/attendance': { case: 'inventory sweep: events' },
  'POST /v1/events/:eventId/checkin-code': { case: 'inventory sweep: events' },
  'POST /v1/events/:eventId/courtesy': { case: 'phase 10.1 sweep: event courtesy' },
  'DELETE /v1/events/:eventId/courtesy/:attendanceId': {
    case: 'phase 10.1 sweep: event courtesy',
  },
  'GET /v1/events/:eventId/courtesy/holders': { case: 'phase 10.1 sweep: event courtesy' },

  // ── /v1/notifications ───────────────────────────────────────────────────────────────────────
  'GET /v1/notifications': { case: 'b10' },
  'POST /v1/notifications/seen': { case: 'phase 7 sweep' },
  'POST /v1/notifications/read-all': { case: 'phase 7 sweep' },
  'POST /v1/notifications/:notificationId/read': { case: 'phase 7 sweep' },
  // 13-11 (NATIVE-09): the save route also takes a native device token (`kind: 'apns' | 'fcm'`). The
  // cross-tenant case stays 'b11'; the native arm's own proof is `tests/integration/push-devices.test.ts`
  // (two tenants saving the same token, a foreign delete, a wrong host, concurrent handoff).
  'POST /v1/notifications/push-subscriptions': { case: 'b11' },
  'DELETE /v1/notifications/push-subscriptions': { case: 'b11' },

  // ── /v1/chat ────────────────────────────────────────────────────────────────────────────────
  'GET /v1/chat/support': { case: 'phase 7 sweep' },
  'GET /v1/chat/support/cases': { case: 'chat cases' },
  'POST /v1/chat/support/messages': { case: 'phase 7 sweep' },
  // 12.5-05: the member's voice send; one case proves it (tenant B's member on tenant A's recording is the same
  // `voice_invalid` as an unknown id, beside both positive controls, plus the wrong-host 403).
  'POST /v1/chat/support/voice-messages': { case: 'chat voice' },
  // 12.5-06: the staff's voice reply; the same case proves it (tenant B's staff on tenant A's conversation is the bare
  // 404 of an unknown id, on tenant A's asset the same `voice_invalid`, a member is 403, beside both positive controls).
  'POST /v1/chat/conversations/:conversationId/voice-messages': { case: 'chat voice' },
  'GET /v1/chat/conversations/:conversationId/messages': { case: 'b12' },
  'POST /v1/chat/conversations/:conversationId/messages': { case: 'phase 7 sweep' },
  'GET /v1/chat/conversations/:conversationId': { case: 'phase 7 sweep' },
  'POST /v1/chat/conversations/:conversationId/read': { case: 'phase 7 sweep' },
  // 12.4-07: the inbox with its tabs and filters, the staff roster and the case history; one case proves the three
  // (each negative beside its positive control, a member refused on the roster and the history, the wrong host).
  'GET /v1/chat/inbox': { case: 'chat staff cases' },
  'GET /v1/chat/staff': { case: 'chat staff cases' },
  'GET /v1/chat/conversations/:conversationId/case/history': { case: 'chat staff cases' },
  // 12.4-08: the team's write API (take, resolve, close, reopen, assign, the edit); one case proves the six, tenant B's staff on
  // tenant A's valid id against a random uuid (identical bare 404), beside the positive control on the same id.
  'POST /v1/chat/conversations/:conversationId/case/take': { case: 'chat case actions' },
  'POST /v1/chat/conversations/:conversationId/case/resolve': { case: 'chat case actions' },
  'POST /v1/chat/conversations/:conversationId/case/close': { case: 'chat case actions' },
  'POST /v1/chat/conversations/:conversationId/case/reopen': { case: 'chat case actions' },
  'POST /v1/chat/conversations/:conversationId/case/assign': { case: 'chat case actions' },
  'PATCH /v1/chat/conversations/:conversationId/case': { case: 'chat case actions' },
  // 11-08 (CHAT-06): the direct send by membership id; one case proves it (tenant B's session on tenant A's membership id and
  // conversation id is the bare 404 of an unknown id, beside both positive controls, plus the wrong-host 403).
  'POST /v1/chat/direct/messages': { case: 'phase 11 sweep: direct chat' },
  // 11-08: the `with` read by membership id; its own case (the bare 404 of an unknown id for the other tenant's member).
  'GET /v1/chat/direct/with/:membershipId': { case: 'phase 11 sweep: direct with' },
  // 11-10 (CHAT-06, CHAT-07): the Conversas list and the conversation detail; one case proves both (tenant B's session sees
  // none of tenant A's conversations in its list and gets the bare 404 of an unknown id on A's conversation id, beside both
  // positive controls and the wrong-host 403).
  'GET /v1/chat/direct': { case: 'phase 11 sweep: direct list' },
  'GET /v1/chat/direct/:conversationId': { case: 'phase 11 sweep: direct list' },
  // 11-12 (CHAT-06, D-734): the direct voice send by membership id and asset id; one case proves it (tenant B's session on tenant
  // A's membership id is the bare 404 of an unknown id, tenant A's recording is the `voice_invalid` of an unknown asset for
  // tenant B, beside both positive controls and the wrong-host 403).
  'POST /v1/chat/direct/voice-messages': { case: 'phase 11 sweep: direct voice' },
  // ── /v1/store (08.2) ────────────────────────────────────────────────────────────────────────
  // 12.3-11 (NOVF-05, NOVF-11): the store front read; the category slug on create and edit is proved in
  // the same case beside it (a rede-demo slug from a rede-lab admin is a 400, never a link).
  'GET /v1/store/front': { case: 'phase 12.3 sweep: store' },
  // 12.3-12 (D-699): the admin writes of the front; each has its cross-tenant case in 'phase 12.3 sweep:
  // store front writes' (a lab admin naming a demo id, a demo admin on the lab host, member and support).
  'PUT /v1/store/front/promo': { case: 'phase 12.3 sweep: store front writes' },
  'PUT /v1/store/front/featured': { case: 'phase 12.3 sweep: store front writes' },
  'PUT /v1/store/categories': { case: 'phase 12.3 sweep: store front writes' },
  'GET /v1/store/products': { case: 'phase 08.2 sweep: store' },
  'GET /v1/store/products/:productId': { case: 'phase 08.2 sweep: store' },
  'GET /v1/store/community-access': { case: 'phase 08.2 sweep: store' },
  'GET /v1/store/communities/:communityId/access': { case: 'phase 08.2 sweep: store' },
  'POST /v1/store/products': { case: 'phase 08.2 sweep: store' },
  'POST /v1/store/products/lock-preview': { case: 'phase 08.2 sweep: store' },
  'PATCH /v1/store/products/:productId': { case: 'phase 08.2 sweep: store' },
  'PUT /v1/store/products/:productId/status': { case: 'phase 08.2 sweep: store' },
  'POST /v1/store/products/:productId/purchase': { case: 'phase 08.2 sweep: store' },
  'GET /v1/store/products/:productId/buyers': { case: 'phase 08.2 sweep: store' },
  'POST /v1/store/products/:productId/grants': { case: 'phase 08.2 sweep: store' },
  'DELETE /v1/store/products/:productId/entitlements/:entitlementId': {
    case: 'phase 08.2 sweep: store',
  },
  // Course and live access reads (08.5-05, STORE-23): a rede-lab member's lists name no rede-demo
  // course or live and its single reads of rede-demo ids are the bare 404; a rede-demo session on
  // the lab host is refused; beside each tenant's own lists and reads.
  'GET /v1/store/course-access': { case: 'phase 08.5 sweep: store course and live access' },
  'GET /v1/store/courses/:courseId/access': {
    case: 'phase 08.5 sweep: store course and live access',
  },
  'GET /v1/store/live-access': { case: 'phase 08.5 sweep: store course and live access' },
  'GET /v1/store/lives/:liveId/access': { case: 'phase 08.5 sweep: store course and live access' },

  // ── /v1/courses (08.3) ──────────────────────────────────────────────────────────────────────
  'GET /v1/courses/categories': { case: 'phase 08.3 sweep: courses' },
  'POST /v1/courses/categories': { case: 'phase 08.3 sweep: courses' },
  'PATCH /v1/courses/categories/:categoryId': { case: 'phase 08.3 sweep: courses' },
  'DELETE /v1/courses/categories/:categoryId': { case: 'phase 08.3 sweep: courses' },
  'GET /v1/courses': { case: 'phase 08.3 sweep: courses' },
  'POST /v1/courses': { case: 'phase 08.3 sweep: courses' },
  'GET /v1/courses/:courseId': { case: 'phase 08.3 sweep: courses' },
  'PATCH /v1/courses/:courseId': { case: 'phase 08.3 sweep: courses' },
  'POST /v1/courses/:courseId/modules': { case: 'phase 08.3 sweep: courses' },
  'POST /v1/courses/modules/:moduleId/lessons': { case: 'phase 08.3 sweep: courses' },
  'PUT /v1/courses/:courseId/status': { case: 'phase 08.3 sweep: courses' },
  'PATCH /v1/courses/modules/:moduleId': { case: 'phase 08.3 sweep: courses' },
  'DELETE /v1/courses/modules/:moduleId': { case: 'phase 08.3 sweep: courses' },
  'PUT /v1/courses/:courseId/modules/order': { case: 'phase 08.3 sweep: courses' },
  'GET /v1/courses/lessons/:lessonId': { case: 'phase 08.3 sweep: courses' },
  'PATCH /v1/courses/lessons/:lessonId': { case: 'phase 08.3 sweep: courses' },
  'DELETE /v1/courses/lessons/:lessonId': { case: 'phase 08.3 sweep: courses' },
  'PUT /v1/courses/modules/:moduleId/lessons/order': { case: 'phase 08.3 sweep: courses' },
  'PUT /v1/courses/lessons/:lessonId/materials': { case: 'phase 08.3 sweep: courses' },
  'GET /v1/courses/lessons/:lessonId/materials/:materialId/url': {
    case: 'phase 08.3 sweep: courses',
  },
  // Tracks (08.3-10, D-415): the sweep's lab admin cannot read, edit, archive or order a demo track
  // (bare 404) and cannot link a demo course to its own track (400 course_invalid, by name).
  'GET /v1/courses/tracks': { case: 'phase 08.3 sweep: courses' },
  'POST /v1/courses/tracks': { case: 'phase 08.3 sweep: courses' },
  'GET /v1/courses/tracks/:trackId': { case: 'phase 08.3 sweep: courses' },
  'PATCH /v1/courses/tracks/:trackId': { case: 'phase 08.3 sweep: courses' },
  'PUT /v1/courses/tracks/:trackId/status': { case: 'phase 08.3 sweep: courses' },
  'PUT /v1/courses/tracks/:trackId/order': { case: 'phase 08.3 sweep: courses' },
  // Lives (08.3-11, D-416, COURSE-11): the sweep's lab admin cannot read, edit or cancel a demo live
  // (bare 404) and cannot gate its own live with a demo product or replay it with a demo lesson (400
  // by name); the picker list never names a demo lesson.
  'GET /v1/courses/lives': { case: 'phase 08.3 sweep: courses' },
  'POST /v1/courses/lives': { case: 'phase 08.3 sweep: courses' },
  'GET /v1/courses/lives/:liveId': { case: 'phase 08.3 sweep: courses' },
  'PATCH /v1/courses/lives/:liveId': { case: 'phase 08.3 sweep: courses' },
  'POST /v1/courses/lives/:liveId/cancel': { case: 'phase 08.3 sweep: courses' },
  'GET /v1/courses/lessons': { case: 'phase 08.3 sweep: courses' },
  // Member lane (08.5-01, COURSE-26): a rede-lab member gets the bare 404 for a rede-demo course
  // and lesson id, a rede-demo session on the lab host is refused, beside the demo member's read.
  'GET /v1/courses/learn/courses/:courseId': { case: 'phase 08.5 sweep: courses learn' },
  'GET /v1/courses/learn/lessons/:lessonId': { case: 'phase 08.5 sweep: courses learn' },
  // Member writes (08.5-03, EP-37): a rede-lab member's progress write and material URL on rede-demo
  // ids are the bare 404 and write nothing; a rede-demo session on the lab host is refused; beside
  // the demo member's own write and URL.
  'PUT /v1/courses/learn/lessons/:lessonId/progress': { case: 'phase 08.5 sweep: courses learn' },
  'GET /v1/courses/learn/lessons/:lessonId/materials/:materialId/url': {
    case: 'phase 08.5 sweep: courses learn',
  },
  // Member catalogue and lives (08.5-04): a rede-lab member's catalogue and agenda list nothing of
  // rede-demo and its read of a rede-demo live id is the bare 404 with no join link; a rede-demo
  // session on the lab host is refused; beside the demo member's own catalogue, agenda and live.
  'GET /v1/courses/learn/courses': { case: 'phase 08.5 sweep: courses learn' },
  'GET /v1/courses/learn/lives': { case: 'phase 08.5 sweep: courses learn' },
  'GET /v1/courses/learn/lives/:liveId': { case: 'phase 08.5 sweep: courses learn' },
  // Member area (08.6-01, COURSE-51): a rede-lab member's overview names no rede-demo course or
  // lesson id, a rede-demo session on the lab host is refused, beside the demo member's own read.
  'GET /v1/courses/learn/overview': { case: 'phase 08.6 sweep: courses member area' },
  // 08.6-04 (COURSE-51): the lab member's Trilhas name no rede-demo track or course id, and a
  // rede-demo session on the lab host is refused, beside the demo member's own tracks.
  'GET /v1/courses/learn/tracks': { case: 'phase 08.6 sweep: courses member area' },
  // 08.6-04 (COURSE-51): the lab member's own progress names no rede-demo course id, and a
  // rede-demo session on the lab host is refused, beside the demo member's own progress.
  'GET /v1/courses/learn/progress': { case: 'phase 08.6 sweep: courses member area' },
  // 08.6-05 (COURSE-51, EP-70): a rede-lab member's reminder read, opt-in and opt-out on a rede-demo
  // live id are the bare 404 and write nothing; a rede-demo session on the lab host is refused;
  // beside the rede-demo member's own 200s.
  'GET /v1/courses/learn/lives/:liveId/reminder': { case: 'phase 08.6 sweep: courses member area' },
  'PUT /v1/courses/learn/lives/:liveId/reminder': { case: 'phase 08.6 sweep: courses member area' },
  'DELETE /v1/courses/learn/lives/:liveId/reminder': {
    case: 'phase 08.6 sweep: courses member area',
  },
  // 08.6-06 (D-452, COURSE-43, COURSE-51): a rede-lab admin's reactivation read and write on a
  // rede-demo live id are the bare 404 and change nothing; a rede-demo admin on the lab host is
  // refused; beside the rede-demo admin's own read and reactivation.
  'POST /v1/courses/lives/:liveId/reactivate': {
    case: 'phase 08.6 sweep: courses live reactivation',
  },
  'GET /v1/courses/lives/:liveId/reactivation': {
    case: 'phase 08.6 sweep: courses live reactivation',
  },
  // 08.7-01 (D-462, INSIGHT-06, INSIGHT-18): the lab admin's overview names no rede-demo membership
  // or tenant id and counts only lab members; a rede-demo session on the lab host is refused; beside
  // the demo admin's own overview.
  'GET /v1/dashboard/owner/overview': { case: 'phase 08.7 sweep: dashboard owner' },
  // 08.7-02 (D-462, INSIGHT-08, INSIGHT-18): the lab admin's Membros answer names no rede-demo
  // community or event id; a rede-demo session on the lab host is refused; beside the demo admin's
  // own answer.
  'GET /v1/dashboard/owner/members': { case: 'phase 08.7 sweep: dashboard owner' },
  // 08.7-04 (D-462, INSIGHT-06, INSIGHT-09, T-08.7-12): a rede-lab admin's band list on a rede-demo
  // community or event scopeId and its member detail on a rede-demo membership id are the bare 404;
  // a rede-demo session on the lab host is refused; beside the demo admin's own 200s.
  'GET /v1/dashboard/owner/members/bands/:band': { case: 'phase 08.7 sweep: dashboard owner' },
  'GET /v1/dashboard/owner/members/:membershipId': { case: 'phase 08.7 sweep: dashboard owner' },
  // 08.7-04 Task 2 (D-461, D-462, PD-9): a rede-lab admin's member list on a rede-demo membership id
  // is the bare 404; a rede-demo session on the lab host is refused; beside the demo admin's 200.
  'GET /v1/dashboard/owner/members/:membershipId/lists/:list': {
    case: 'phase 08.7 sweep: dashboard owner',
  },
  // 08.7-06 (D-462, INSIGHT-10, INSIGHT-18): the lab admin's Conteúdo answer names no rede-demo
  // post, story or tenant id; a rede-demo session on the lab host is refused; beside the demo
  // admin's own answer.
  'GET /v1/dashboard/owner/content': { case: 'phase 08.7 sweep: dashboard owner' },
  // 08.7-06 Task 2 (D-462, T-08.7-12, P4): a rede-lab admin's detail and people list on a rede-demo
  // post or story id are the bare 404; its interactions and unanswered lists name no rede-demo id; a
  // rede-demo session on the lab host is refused; beside the demo admin's own 200s.
  'GET /v1/dashboard/owner/content/items/:itemId': { case: 'phase 08.7 sweep: dashboard owner' },
  'GET /v1/dashboard/owner/content/items/:itemId/people/:who': {
    case: 'phase 08.7 sweep: dashboard owner',
  },
  'GET /v1/dashboard/owner/content/interactions': { case: 'phase 08.7 sweep: dashboard owner' },
  'GET /v1/dashboard/owner/content/unanswered': { case: 'phase 08.7 sweep: dashboard owner' },
  // 08.7-08 (D-460, INSIGHT-11, INSIGHT-18, T-08.7-01): the lab admin's Eventos answer names no
  // rede-demo event or tenant id; a rede-demo session on the lab host is refused; beside the demo
  // admin's own answer (the module and role gates live in dashboard-owner-events.test.ts).
  'GET /v1/dashboard/owner/events': { case: 'phase 08.7 sweep: dashboard owner' },
  // 08.7-09 (D-460, D-462, INSIGHT-12, INSIGHT-18, T-08.7-12): the lab admin's Financeiro answer
  // (store on for the call) names no rede-demo product, post, event, membership or tenant id; a
  // rede-demo session on the lab host is refused; beside the demo admin's own answer (the store and
  // role gates live in dashboard-owner-finance.test.ts).
  'GET /v1/dashboard/owner/finance': { case: 'phase 08.7 sweep: dashboard owner' },
  // 08.7-09 Task 2 (D-462, T-08.7-12, T-08.7-21): the lab admin (store on for the call) on a
  // rede-demo product id gets the bare 404 for the detail and the product's buyers list, and its
  // own buyers list names no rede-demo id; a rede-demo session on the lab host is refused; beside
  // the demo admin's own 200s.
  'GET /v1/dashboard/owner/finance/products/:productId': {
    case: 'phase 08.7 sweep: dashboard owner',
  },
  'GET /v1/dashboard/owner/finance/buyers/:list': { case: 'phase 08.7 sweep: dashboard owner' },
  // 08.7-11 (D-460, INSIGHT-13, INSIGHT-18, T-08.7-01, T-08.7-23): the lab admin's Atendimento
  // answer (chat on for the call) names no rede-demo staff, conversation, membership or tenant id; a
  // rede-demo session on the lab host is refused; beside the demo admin's own answer (the chat and
  // role gates and EP-43 live in dashboard-owner-support.test.ts).
  'GET /v1/dashboard/owner/support': { case: 'phase 08.7 sweep: dashboard owner' },
  // 08.7-03 (D-463, T-08.7-09, INSIGHT-18): a rede-lab member's activity is its own row only and
  // names no rede-demo id; a rede-demo session on the lab host is refused; beside the demo member's
  // own read. The route takes no parameter (staff 403 lives in dashboard-member.test.ts).
  'GET /v1/dashboard/activity': { case: 'phase 08.7 sweep: dashboard activity' },
  // 09-02 (FOLLOW-01..04, SOCIAL-10, T-09-03, T-09-04): the six `/v1/social` routes. Enabled on BOTH
  // tenants for the case: a rede-lab member follows within rede-lab (200) and names a rede-demo
  // membership (bare 404 on PUT and the social read, 200 `following: false` on DELETE, `false` in the
  // batch state), the lists and the counts name nothing of the other tenant in either direction, and
  // a session of the other tenant on this host is refused with 403 TENANT_HOST_MISMATCH on all six
  // routes. The pgTAP side (the own-row policies, the seam, the definer, the shared identity) lives in
  // `200-social.sql`, `020-tenant-isolation.sql` and `160-shared-identity.sql` fact 9.
  'PUT /v1/social/follows/:membershipId': { case: 'phase 09 sweep: social follows' },
  'DELETE /v1/social/follows/:membershipId': { case: 'phase 09 sweep: social follows' },
  'POST /v1/social/follows/state': { case: 'phase 09 sweep: social follows' },
  'GET /v1/social/me/followers': { case: 'phase 09 sweep: social follows' },
  'GET /v1/social/me/following': { case: 'phase 09 sweep: social follows' },
  'GET /v1/social/members/:membershipId': { case: 'phase 09 sweep: social follows' },
  // ── /v1/payments (09.1, the Pagamentos admin API) ────────────────────────────────────────────
  // 09.1-09 (PAY-01, PAY-29, T-09.1-40): the overview names nothing of the other tenant, the preview
  // counts only this tenant's members and a session of the other tenant on this host is refused with
  // TENANT_HOST_MISMATCH. Every route takes the tenant from the session, never from the path or body.
  'GET /v1/payments/overview': { case: 'phase 09.1 sweep: payments admin' },
  'PUT /v1/payments/integration': { case: 'phase 09.1 sweep: payments admin' },
  'POST /v1/payments/access-products': { case: 'phase 09.1 sweep: payments admin' },
  'PATCH /v1/payments/access-products/:id': { case: 'phase 09.1 sweep: payments admin' },
  'DELETE /v1/payments/access-products/:id': { case: 'phase 09.1 sweep: payments admin' },
  'GET /v1/payments/store-products/:productId': { case: 'phase 09.1 sweep: payments admin' },
  'PUT /v1/payments/store-products/:productId': { case: 'phase 09.1 sweep: payments admin' },
  'DELETE /v1/payments/store-products/:productId': { case: 'phase 09.1 sweep: payments admin' },
  'GET /v1/payments/gate/preview': { case: 'phase 09.1 sweep: payments admin' },
  'PUT /v1/payments/gate': { case: 'phase 09.1 sweep: payments admin' },
  // 09.1-10 (PAY-22, PAY-29, T-09.1-46, T-09.1-47): the Acessos list reads only this tenant's rows
  // and the four e-mail actions write only this tenant's rows, whatever the same address holds in
  // another community; a session of the other tenant on this host is refused with TENANT_HOST_MISMATCH.
  'GET /v1/payments/accesses': { case: 'phase 09.1 sweep: payments access and events' },
  'POST /v1/payments/accesses/release': { case: 'phase 09.1 sweep: payments access and events' },
  'POST /v1/payments/accesses/block': { case: 'phase 09.1 sweep: payments access and events' },
  'POST /v1/payments/accesses/unblock': { case: 'phase 09.1 sweep: payments access and events' },
  'POST /v1/payments/accesses/remove-release': {
    case: 'phase 09.1 sweep: payments access and events',
  },
  'GET /v1/payments/events': { case: 'phase 09.1 sweep: payments access and events' },
  'POST /v1/payments/events/:eventId/grant': {
    case: 'phase 09.1 sweep: payments access and events',
  },
  // 10.1-06 (TICK-01, TICK-21, T-10.1-13): a rede-demo event id from a rede-lab admin is the bare 404 on the read,
  // the link and the removal and changes nothing; the wrong host is TENANT_HOST_MISMATCH on all three.
  'GET /v1/payments/event-products/:eventId': { case: 'phase 10.1 sweep: event products' },
  'PUT /v1/payments/event-products/:eventId': { case: 'phase 10.1 sweep: event products' },
  'DELETE /v1/payments/event-products/:eventId': { case: 'phase 10.1 sweep: event products' },
  // ── /v1/profile_form (12-08, the profile form builder API) ───────────────────────────────────
  // 12-08 (PFORM-01, PFORM-02, PFORM-17, T-12-19): the list names nothing of the other tenant, a create
  // lands only in the caller's tenant, an edit of another tenant's question id is the bare 404 and a
  // reorder that names another tenant's ids is `order_mismatch` renumbering nothing; a session of the
  // other tenant on this host is refused with TENANT_HOST_MISMATCH. Every route takes the tenant from the
  // session, never from the path or body.
  'GET /v1/profile_form/questions': { case: 'phase 12 sweep: profile form admin' },
  'POST /v1/profile_form/questions': { case: 'phase 12 sweep: profile form admin' },
  'PATCH /v1/profile_form/questions/:id': { case: 'phase 12 sweep: profile form admin' },
  'PUT /v1/profile_form/order': { case: 'phase 12 sweep: profile form admin' },
  // 12-09 (PFORM-03, PFORM-17, PFORM-23, T-12-22, T-12-23): the lifecycle takes the tenant from the session. A
  // question id of another tenant is the bare 404 on archive, reactivate, delete, replace (`replaces`) and
  // impact (`questionId`) and changes nothing there; the archived list and the summary count only the caller's
  // tenant; a session of the other tenant on this host is refused with TENANT_HOST_MISMATCH on all seven.
  'GET /v1/profile_form/archived': { case: 'phase 12 sweep: profile form lifecycle' },
  'POST /v1/profile_form/questions/:id/archive': { case: 'phase 12 sweep: profile form lifecycle' },
  'POST /v1/profile_form/questions/:id/reactivate': {
    case: 'phase 12 sweep: profile form lifecycle',
  },
  'DELETE /v1/profile_form/questions/:id': { case: 'phase 12 sweep: profile form lifecycle' },
  'POST /v1/profile_form/questions/replace': { case: 'phase 12 sweep: profile form lifecycle' },
  'GET /v1/profile_form/summary': { case: 'phase 12 sweep: profile form lifecycle' },
  'GET /v1/profile_form/impact': { case: 'phase 12 sweep: profile form lifecycle' },
  // 12-10 (PFORM-08, PFORM-21, D-595, T-12-25): the export reads the admin lane with an explicit tenant predicate.
  // A rede-demo admin never receives a rede-lab member or answer, and on the rede-lab host he is refused with
  // TENANT_HOST_MISMATCH.
  'GET /v1/profile_form/export': { case: 'phase 12 sweep: profile form export' },
  // 12.1-08 (PFORM-27, T-12.1-10): the steps routes take the tenant from the session. A step id of another
  // tenant is the bare 404 on rename and delete and changes nothing there; a create lands only in the
  // caller's tenant and his list names no other tenant's step; a session of the other tenant on this host
  // is refused with TENANT_HOST_MISMATCH on all three.
  'POST /v1/profile_form/steps': { case: 'phase 12.1 sweep: profile form steps' },
  'PATCH /v1/profile_form/steps/:id': { case: 'phase 12.1 sweep: profile form steps' },
  'DELETE /v1/profile_form/steps/:id': { case: 'phase 12.1 sweep: profile form steps' },
  // 12.2-08 (PFORM-43, T-12.2-01): the branches routes take the tenant from the session. An opener id of
  // another tenant in a create body is `condition_invalid` (the same answer as a missing one) and writes
  // nothing; a session of the other tenant on this host is refused with TENANT_HOST_MISMATCH.
  'POST /v1/profile_form/branches': { case: 'phase 12.2 sweep: profile form branches' },
  'PATCH /v1/profile_form/branches/:id': { case: 'phase 12.2 sweep: profile form branches' },
  'POST /v1/profile_form/branches/:id/undo': { case: 'phase 12.2 sweep: profile form branches' },
  'POST /v1/profile_form/branches/:id/archive': { case: 'phase 12.2 sweep: profile form branches' },
  'POST /v1/profile_form/branches/:id/reactivate': {
    case: 'phase 12.2 sweep: profile form branches',
  },
};

/**
 * Every Realtime topic KIND of `REALTIME_TOPIC_PATTERN` (`@rede-social/contracts/realtime`), mapped to
 * the live cross-tenant case that joins tenant B's topic of that kind with a tenant-A session. The
 * unit check parses the kinds out of the pattern itself, so a fifth kind added to the contract fails
 * until it has an entry here (and a join in that case).
 */
export const REALTIME_TOPIC_INVENTORY: Record<string, { case: string }> = {
  all: { case: 'cross-tenant' },
  user: { case: 'cross-tenant' },
  'support-inbox': { case: 'cross-tenant' },
  conv: { case: 'cross-tenant' },
};

/**
 * Every Storage bucket a migration creates, mapped to the API case that proves its minting routes
 * across tenants and to the pgTAP file that pins its `storage.objects` policies inside Postgres. The
 * unit check reads the bucket ids from `supabase/migrations`, so a new bucket fails until it is here.
 */
export const STORAGE_BUCKET_INVENTORY: Record<string, { case: string; pgtap: string }> = {
  branding: { case: 'storage sweep', pgtap: '060-branding-bucket.sql' },
  media: { case: 'storage sweep', pgtap: '070-media-bucket.sql' },
};
