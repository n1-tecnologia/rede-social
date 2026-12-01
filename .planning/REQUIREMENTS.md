# Requirements: Rede Social

**Defined:** 2026-09-11
**Core Value:** A tenant's members open one branded app and feel it is their organization's community: the tenant's identity everywhere, the tenant's content in the feed, and zero leakage between tenants.

## v1 Requirements

Requirements for initial release (pilot with one real tenant). Each maps to roadmap phases.

### Tenancy & Branding

- [x] **TENANT-01**: A single deployment serves every tenant on that tenant's own custom domain (a hostname the customer owns, registered in `tenant_domains`), while the platform domain serves the platform's `super_admin`; the host only selects the tenant's public shell (login, sign-up, branding) and after login the app resolves tenant, role and modules from the user's membership, rejecting a session whose membership does not belong to the host's tenant
- [x] **TENANT-02**: Each tenant has branding (logo, primary/secondary colors, favicon, display name) that is applied to the whole app shell after login, server-rendered so the user never sees another brand or a default brand flash
- [x] **TENANT-03**: Every tenant-owned row carries `tenant_id`; the API runs tenant requests under a database role subject to Row Level Security (no service-role key for user traffic), so cross-tenant reads/writes are blocked at the DB even if application code has a bug
- [x] **TENANT-04**: Storage objects (media, attachments) are stored under tenant-scoped paths and served only through signed, tenant-checked URLs
- [x] **TENANT-05**: An automated isolation test suite with at least two tenants proves that lists, detail pages, search, notifications, chat and storage never return another tenant's data
- [ ] **TENANT-06**: Authentication e-mails (password recovery, confirmation) are sent with the tenant's display name and logo, not the platform's
- [x] **TENANT-07**: `super_admin` can attach a custom domain to a tenant from the platform panel; the platform registers it with the hosting provider and the auth redirect allow-list, shows the DNS records the customer must create, and reports verification status (pilot/seed tenants get their domains from the provisioning script)

### Modularity (architecture requirement)

- [x] **MOD-01**: The codebase is a monorepo where each feature (feed, communities, stories, events, chat, notifications, moderation, profiles) is a self-contained module package containing its own DB schema/migrations, API routes, domain logic and UI components
- [x] **MOD-02**: A core kernel package provides tenancy, auth/session, roles, feature flags, media broker and shared UI primitives; feature modules depend only on the kernel and on published contracts of other modules, never on another module's internals (enforced by lint/dependency rules)
- [x] **MOD-03**: Modules communicate through domain events (e.g. `post.liked`, `event.rsvp`) consumed by other modules (e.g. notifications) so a module can be removed or replaced without touching the others
- [x] **MOD-04**: Each module is registered in a module registry that declares its routes, navigation entries, feature-flag key and event subscriptions; the API mounts and the app renders only registered, enabled modules
- [ ] **MOD-05**: A module can be reused in another Rede Social project by copying/publishing its package and providing the kernel contracts, documented in a per-module README with its public interface

### Roles & Platform Panel

- [x] **ROLE-01**: Four roles exist: `super_admin` (Rede Social staff, cross-tenant), `admin_tenant`, `support_tenant`, `member`; roles are stored per tenant membership, not on the global user
- [x] **ROLE-02**: Identity is separate from membership: a user record can be linked to a tenant through a membership row carrying role and status, with V1 enforcing one membership per user via a constraint that can be relaxed for V2
- [x] **ROLE-03**: `super_admin` can create a tenant in a platform panel: name, slug, initial branding, enabled modules and the first `admin_tenant` (by e-mail invitation)
- [ ] **ROLE-04**: `super_admin` can enable/disable feature modules per tenant, and the change is reflected in the tenant's navigation and API access without a redeploy
- [ ] **ROLE-05**: `super_admin` can list all tenants with status and open any tenant's settings
- [x] **ROLE-06**: Authorization is enforced in the API for every route based on role and enabled modules (a disabled module's routes return 404 for that tenant)

### Onboarding & Auth

- [x] **AUTH-01**: Each tenant has a public sign-up link; a user who signs up through it becomes a `member` of that tenant, and the link survives the register/login round-trip
- [x] **AUTH-02**: User can sign up and log in with e-mail and password (Supabase Auth via the Next.js server), and stay logged in across browser/PWA restarts
- [x] **AUTH-03**: User can recover a forgotten password via e-mail link
- [x] **AUTH-04**: At sign-up the user must accept the tenant's community rules (editable by `admin_tenant`) and the platform's terms/privacy policy; acceptance is recorded with timestamp
- [x] **AUTH-05**: User can log out from any page
- [x] **AUTH-06**: The API verifies the Supabase JWT (asymmetric keys / JWKS) and resolves tenant, role and membership status per request from the database, so a blocked member is cut off immediately

### Member Profile

- [x] **PROF-01**: Member has a profile with photo, display name and bio, and can edit their own
- [x] **PROF-02**: Member can view another member's profile within the same tenant
- [x] **PROF-03**: The tenant's staff can browse a searchable (by name) list of the tenant's members, paginated; a member can browse it only while the `social` module is on for their tenant (never staff and never a blocked or removed member in it) *(staff-only since quick 261016-jsq; reopened to members by Phase 09, D-466)*

### Feed

- [x] **FEED-01**: `admin_tenant` can create a post with text and any combination of: multiple images (carousel with swipe on mobile), one video, link previews / YouTube-Vimeo embeds (unfurled server-side at create time), and file attachments (PDF and similar)
- [x] **FEED-02**: A post may optionally be scoped to a community; the main feed shows posts without community plus posts from communities the member can see, newest first, with cursor pagination
- [x] **FEED-03**: `admin_tenant` can edit (marked "editado") and soft-delete their own posts
- [x] **FEED-04**: Member can like/unlike a post (idempotent toggle) and see the like count
- [x] **FEED-05**: Member can comment on a post and reply to a comment; replies are limited to one level (enforced by a DB constraint)
- [x] **FEED-06**: Member can like/unlike comments and replies
- [x] **FEED-07**: Member can share a post via the native share sheet (or copy link on desktop) using an internal deep link; opening the link requires login and lands on the post if it belongs to the user's tenant (otherwise 404)
- [x] **FEED-08**: Posts, communities and stories carry a generic `author_id` and per-tenant posting policy so V2 member posting is a permission change, not a schema change

### Communities

- [x] **COMM-01**: `admin_tenant` can create, edit and archive communities (name, description, cover image)
- [ ] **COMM-02**: Every tenant member can see every community that is not locked for them. With the `store` module on, a community linked to at least one product is locked for a `member` who holds no entitlement to any of its products (STORE-11), while `admin_tenant` and `support_tenant` see every community in full; with the store off, or for a community linked to no product, every member sees it as before. A community-membership table exists so private/opt-in communities in V2 require no migration (it stays unused by the store). *(Amended by Phase 08.2, 2026-10-08; delivered in Phase 5 as "every tenant member can see every community in V1".)*
- [ ] **COMM-03**: Member can browse the community list (cover, name, description, post count; a locked community keeps all of that, cover in colour, and also carries an "Exclusiva" padlock tag, plus a "Produto arquivado" tag when none of its products is active) and open a community to see its posts and its highlights. A locked community shows only its newest post, read-only, then placeholders and the number of hidden posts, and the section that leads to the store (STORE-13, STORE-14). *(Amended by Phase 08.2, 2026-10-08; Phase 05.2 replaced "pinned stories" with highlights.)*
- [x] **COMM-04**: `admin_tenant` can post directly into a community from the community page

### Stories

- [x] **STORY-01**: `admin_tenant` can publish a story with an image or a short video (up to ~60 s, via the streaming vendor) and optional caption
- [x] **STORY-02**: Members see active stories in a horizontally scrollable strip; tapping opens a full-screen viewer with progress bars, auto-advance, tap-to-navigate and hold-to-pause
- [x] **STORY-03**: A story is visible for 24 h after publishing; after that it is hidden by an `expires_at` filter but the record is retained
- [x] **STORY-04**: `admin_tenant` can keep a story visible after its 24 h expiry in one or more curated places (a community or Início) until it is removed — delivered by Phase 5 as per-community pins and re-delivered by Phase 05.2 through named highlights (HIGHLIGHT-02, HIGHLIGHT-04), which retire the pin model (HIGHLIGHT-05)
- [x] **STORY-05**: Member can like a story and comment on it; story comments cannot be liked or replied to

### Story Highlights

- [x] **HIGHLIGHT-01**: `admin_tenant` can create, rename, re-cover (a frame of one of the highlight's image stories, or an uploaded image) and delete named highlights (a title of up to 15 characters plus a cover) on Início and on each active community, and reorder a place's highlights from that place's "Destaques" manage screen; a highlight with no story is kept and shown only to the admin
- [x] **HIGHLIGHT-02**: `admin_tenant` can add a story to, or remove it from, specific highlights — a story may sit in several — from the viewer, from "Seus stories", from a highlight's edit sheet, or into one highlight at publish; a story inside a highlight stays viewable after its 24 h window, and a highlight plays its stories oldest first by publish time
- [x] **HIGHLIGHT-03**: Início shows ONE grouped circle (the tenant's logo and display name) holding every active story of the tenant, played oldest to newest, followed by Início's highlights in the admin's order, one circle each; at the end of a circle the viewer moves on to the next circle in the row
- [x] **HIGHLIGHT-04**: A community page shows only that community's highlights, with no active-stories circle; with the communities module off, community highlights are unreachable while Início's are unaffected
- [x] **HIGHLIGHT-05**: Every existing community pin is migrated into highlights without loss (one "Destaques" highlight per community that had pins, each pin's author and time carried over), and the pin model — its table, routes, events and the publish `communityId` — is retired
- [x] **HIGHLIGHT-06**: Members get a server-side, cross-device seen state for active stories: the grouped circle's ring is brand-coloured while any active story is unseen and neutral once all are seen, and opening it resumes at the first unseen story (the seen-ring half of V2-CONT-05; the admin's "quem viu" list stays V2)

### Reels

- [x] **REELS-01**: A `reels` feature module (its own package, a registry entry, a `tenant_modules` key) can be toggled per tenant by `super_admin`; it is on by default for existing tenants (backfilled by migration) and for new tenants, and while `feed` is off it contributes nothing — no bootstrap entry, no tab, no page
- [x] **REELS-02**: A "Reels" tab (catalog `reels.nav`, film icon, nav `order: 30`) sits between Comunidades and Eventos and is driven by the module flag, never by data; on `/reels` the mobile TopBar is hidden and the BottomNav floats in dark media chrome declared by the tab's nav entry, and on desktop the video is a centred 9:16 column on a black ground with the desktop rail visible
- [x] **REELS-03**: Reels lists only feed posts with `media_kind = 'video'` whose video asset is `ready`, newest first, on the feed's keyset cursor, through the feed's published contract (`GET /v1/feed?media=video`); "Todos" holds exactly the ready videos Início holds (communities on and off), a community lane holds that community's ready videos, and no other tenant's post is ever returned
- [x] **REELS-04**: The lane row shows "Todos" plus one lane per active community with at least one ready video post, in the Comunidades list order, and is hidden when only "Todos" exists (including when `communities` is off); a tap, a horizontal swipe or ←/→ in the row changes lane and starts at that lane's newest video
- [x] **REELS-05**: One post per full-screen page in an index pager: swipe up/down (dominant axis, 60 px) or, on desktop, the ↑/↓ buttons, arrow keys and a locked mouse wheel change video; videos loop and never auto-advance; the ±1 neighbours stay mounted with their playback tokens pre-minted in one batched request; the next page loads two pages before the end; the position indicator is windowed to 7 ticks
- [ ] **REELS-06**: Each visit starts muted; once turned on, sound stays on for the rest of the visit (never persisted), and a refused unmuted play falls back to muted with the icon flipped; a single tap or Space pauses and resumes, an autoplay-blocked video shows the play badge, and the video pauses while the comment sheet is open or the app is hidden
- [x] **REELS-07**: The rail and caption reuse the feed's own actions: avatar and name open the author's profile and the chip the community; like (with count) is the feed's like, so a like in Reels shows on the same post in Início; a double tap only ever likes; comment opens the feed's threaded comment sheet; share produces the FEED-07 link; the caption clamps to 2 lines with "… mais"/"menos" and its links stay clickable
- [x] **REELS-08**: The empty state (with the `/criar` CTA only for `feed.post.create` holders), the stage load error, the next-page error, the per-video playback error with a retry that mints a fresh token, and like/share failures follow the UI-SPEC, and no raw player or provider error text ever reaches the screen

### Events

- [x] **EVENT-01**: `admin_tenant` can create, edit and cancel events with title, description, cover image, start/end datetime (timezone-aware), and either a physical location or an online link
- [x] **EVENT-02**: Member can view upcoming and past events and open an event's detail
- [x] **EVENT-03**: Member can confirm attendance (RSVP going / not going) before the event and see the number of confirmed attendees *(amended by Phase 10.1: in an event with a linked gateway product the presence comes from an approved purchase or from the admin, D-741)*
- [x] **EVENT-04**: Member can check in to an event on the day, within a time window around the event start; check-in without prior RSVP counts as a walk-in
- [x] **EVENT-05**: `admin_tenant` can see the attendance list per event with confirmed vs checked-in status
- [x] **EVENT-06**: Member can add an event to their calendar (.ics download and Google Calendar link)
- [x] **EVENT-07**: Members who confirmed receive reminder notifications before the event (24 h and 1 h) through the notification module, via a scheduled job

### Chat (member ↔ support)

- [x] **CHAT-01**: Chat is modeled as generic conversations with participants and messages (with a per-conversation sequence for ordering), so V2 member-to-member chat needs no schema change
- [x] **CHAT-02**: Member can open their single support conversation and send text messages; `support_tenant` users of the tenant receive and answer them *(extended by Phase 12.4: the member has one active case at a time and several over time, CASE-03, CASE-14)*
- [x] **CHAT-03**: `support_tenant` sees a list of member conversations ordered by last activity with unread indicators and can open and reply to any of them *(extended by Phase 12.4: the inbox lists cases with tabs by state and filters, CASE-16)*
- [x] **CHAT-04**: New messages are delivered in real time to open conversations (Supabase Realtime Broadcast on private channels; the browser only receives signals and fetches data through the API)
- [x] **CHAT-05**: Member sees an unread badge on the chat entry when support replied
- [ ] **CHAT-06**: With the `social` module on, a member can send direct 1:1 messages to any other member of the same tenant (no follow required) from their profile, on the same conversation schema (`kind = 'direct'`); promoted from V2-CHAT-01 on 2026-09-25
- [ ] **CHAT-07**: With the `social` module on, a member can block and unblock another member (no messages, no follow, no message button), distinct from the admin's tenant-level block *(split on 2026-11-04, D-616: the block, the unblock and the blocker's content filter are NATIVE-33, Phase 13; the effects on direct messages, follow and the profile message button stay in Phase 11)*

### Notifications

- [x] **NOTIF-01**: A notification module records in-app notifications for: likes on the member's comments, comments/replies on the member's comments, new posts, new events and event reminders, support replies; all produced from domain events
- [x] **NOTIF-02**: Member has a notification center (bell) with unread count, list of notifications, and mark-as-read; the unread count updates in real time
- [x] **NOTIF-03**: Member can enable Web Push in the installed PWA; push messages carry the tenant's name and icon and open the relevant screen; expired subscriptions are cleaned up
- [x] **NOTIF-04**: The notification module has a channel abstraction (in-app, push) so e-mail/WhatsApp can be added later as adapters

### Moderation

- [ ] **MODER-01**: `admin_tenant` can delete any comment or reply in their tenant (soft-delete with `deleted_by`)
- [ ] **MODER-02**: `admin_tenant` can block a member; the member's session is revoked immediately, they can no longer log in to the tenant, and cannot re-register with the same e-mail through the sign-up link
- [ ] **MODER-03**: Every moderation action (delete, block, unblock) is written to an append-only moderation log with actor, target, timestamp and optional reason, viewable by `admin_tenant`
- [ ] **MODER-04**: With the `social` module on, `admin_tenant` can soft-delete any member story and archive or remove any member-created community, each action in the moderation log, and block the author from a report *(split on 2026-10-19: removal of member POSTS is SOCIAL-07, Phase 09, D-475; split again on 2026-11-10 at Phase 10 planning: the story and community moderation with its `moderation_log` rows is MSTORY-09, MCOMM-10 and MCOMM-11, Phase 10, D-711; "block author from a report" stays in Phase 11)*
- [ ] **MODER-05**: With the `social` module on, a member can report a post, story, community, comment or direct message with a reason; `admin_tenant` works a reports queue (dismiss / remove / block author); promoted from V2-MODER-01 on 2026-09-25 *(split on 2026-11-04, D-616: reports of posts and comments, the admin queue and its dismiss / remove / block-author actions are NATIVE-31, Phase 13; reports of stories, communities and direct messages stay in Phase 11)*

### Tenant Admin Panel

- [ ] **ADMIN-01**: `admin_tenant` can edit the tenant's branding (logo, colors, favicon, display name) with a live preview of the app shell and contrast validation
- [ ] **ADMIN-02**: `admin_tenant` can list and search members, change a member's role (member / support_tenant / admin_tenant), and block/unblock them
- [ ] **ADMIN-03**: `admin_tenant` can edit the community rules text shown at sign-up
- [ ] **ADMIN-04**: All admin creation flows (post, story, community, event) are usable from a phone inside the same app

### Store

Added by Phase 08.2 planning (2026-10-08). A member buys from their own tenant's store; there is no payment step until a later gateway phase plugs into the same order *(Phase 09.1 is that phase: PAY-23..PAY-27 plug a tenant's gateway into the same order and entitlement, and a tenant with no gateway keeps the simulated purchase unchanged)*.

- [x] **STORE-01**: A `store` feature module (its own package `@rede-social/module-store`, a registry entry, a `tenant_modules` key appended last to `TOGGLEABLE_MODULES`) is turned on or off per tenant by `super_admin` from the platform panel; it is off for existing tenants (no backfill) and off by default for new ones; while it is off the tenant has no Loja icon and no Loja row in Configurações, every `/v1/store/*` route answers `404 MODULE_DISABLED`, and every community is open exactly as before this phase
- [x] **STORE-02**: `admin_tenant` (permission `store.product.manage`; `support_tenant` and members have none, D-338 posture) can create, edit, archive, reactivate and list products with a name (1–80 characters), a description (up to 2,000), an optional image uploaded through the existing media pipeline (a ready `cover` image of the tenant), and a price in BRL stored as integer cents from 0 to R$ 100.000,00; members never see archived products in the store, and an "Arquivados" filter lists them for the admin
- [x] **STORE-03**: A product links to zero, one or several communities and a community to zero, one or several products; links are written only through the product form (one write path for communities, courses and lives, STORE-22); the community edit form shows them read-only as "Liberada pelos produtos: X, Y" linking to each product; a community can still be created and used with no product *(amended by Phase 08.4, D-418)*
- [x] **STORE-04**: Saving a product whose links would newly lock a community that had no product asks for confirmation in a danger-tone dialog naming N, the number of live `member` memberships of the tenant that would lose access (holders of this product excluded); linking a community another product already gates saves without the dialog
- [x] **STORE-05**: A member reaches Loja from a shopping-bag TopBar slot (first in the right-hand group, before Notificações and Suporte; the BottomNav is unchanged) and sees the tenant's active products, newest first, in a 2-column grid of 4:5 cards (image, name, price or "Grátis", a "Comprado" tag when owned) with a "Todos | Comprados" chip pair, where "Comprados" lists every product the member holds, archived ones included; `admin_tenant` also sees "Novo produto" and an "Arquivados" chip, and reaches the same view from a "Loja" row in Configurações → Administração
- [x] **STORE-06**: A product page shows the image, name, description, price and, only when there are any, the active communities, the published courses and the non-cancelled lives it unlocks (communities first, then courses, then lives; each linked once owned; courses and lives only while `courses` is on, read by every caller through the detail's `unlockedCourses` / `unlockedLives`); its action is "Comprar" ("Obter" for R$ 0) or the "Comprado" state; for `admin_tenant` a "Gerenciar produto" card leads to "Compradores" and "Editar produto" *(amended by Phase 08.5, D-425)*
- [x] **STORE-07**: Confirming the purchase pop-up completes the purchase at once with no payment step and turns into "Compra concluída" listing everything the product unlocks (one target: "Ir para a comunidade" / "Ir para o curso" / "Ir para a live"; several: their list; none: "Fechar"); a purchase started from a locked community's, course's or live's buy section returns there, now unlocked, only when the purchase answer lists that target *(amended by Phase 08.5, D-425)* *(amended by Phase 09.1: for a tenant with a connected gateway "Comprar" opens the tenant's checkout instead and the simulated purchase is refused, PAY-24, PAY-26; a tenant with no gateway keeps this behaviour)*
- [x] **STORE-08**: A purchase creates one order (status, amount in cents, currency, provider) whose amount and currency are copied from the product row on the server (a client-sent price is never trusted; a stale expected price is refused) and grants one entitlement; an owned product cannot be bought again, and a double tap or a concurrent retry creates exactly one order and one entitlement; R$ 0 uses the same path; a price edit affects only later orders
- [x] **STORE-09**: Access is lifetime until revoked: archiving a product never removes an entitlement already held; revoking ends the entitlement, keeps its order with a `revoked` status, and lets the member buy again; a manual grant creates an entitlement recorded as a grant (no order), distinguishable from a purchase
- [x] **STORE-10**: `admin_tenant` opens a product's "Compradores" list (holders newest first, each tagged "Comprado" or "Concedido"), revokes any row, and grants access to any active member of their own tenant through a member search; a membership of another tenant is a bare 404
- [x] **STORE-11**: With the store on, a community linked to at least one product (archived products included) is locked for a `member` who holds no active entitlement to any of its products, including a community that was open until an admin linked it; a community with no product is open to every member; `admin_tenant` and `support_tenant` always see every community in full
- [x] **STORE-12**: The Comunidades list card of a locked community shows everything it shows today (cover in colour, name, description, post count) plus an "Exclusiva" padlock tag on the cover, and a "Produto arquivado" tag when none of its linked products is active; a manager sees the same tags on every gated community
- [x] **STORE-13**: A locked community's page shows only its newest live post, readable in full (its images, video and attachments open), followed by at most 3 locked placeholders and "+ N publicações exclusivas" (N = live posts minus one, sent as a number only); the hidden posts' text, media ids and comments never leave the server; a locked community with no posts shows the empty state plus the buy section
- [x] **STORE-14**: A locked community's page carries a top buy section: one buyable product opens it, several open a picker pop-up, none (all archived) hides the section
- [x] **STORE-15**: For a member without access, every interaction on a locked community's posts is refused server-side (like, unlike, comment create, comment list, replies, thread, comment like and unlike), the newest post included; share and every other action are hidden in the UI; RLS refuses the same reads and writes if a route forgot
- [x] **STORE-16**: A locked community's posts appear nowhere in Início or Reels (no teaser), the Reels lane row has no lane for it, and a Reels lane request for it returns no item
- [x] **STORE-17**: A share or notification link to a hidden post (`/post/{postId}`) never renders the post for a member without access: the API refuses and the web lands on the community's locked page with the buy section
- [x] **STORE-18**: A locked community's highlights row does not render for a member without access, and `GET /v1/stories/highlights?communityId=` and `GET /v1/stories/highlights/{id}` answer the bare 404 for its highlights, so no highlight cover reaches a non-buyer
- [x] **STORE-19**: A new post in a locked community notifies (in-app and push) only members with access, and the personal comment notifications (reply, comment liked) about a locked community's posts are not delivered to members without access
- [x] **STORE-20**: Orders and entitlements are written only through `SECURITY DEFINER` functions that read the price and the target membership inside the caller's tenant; a member lane reads only its own orders and entitlements, `admin_tenant` reads the tenant's; products and links carry the tenant isolation policy
- [x] **STORE-21**: The two-tenant isolation suite covers the new tables (pgTAP), every new route (route inventory and API cases, wrong host 403), the gate (a locked community's hidden post is invisible in A's member lane), the cross-tenant grant (refused), and the shared identity: an identity that bought product P in tenant A gains nothing in tenant B
- [x] **STORE-22**: While the `courses` module is on, the product form also carries "Cursos liberados" and "Lives liberadas" multi-selects (the tenant's draft and published courses; its lives that are not cancelled); `courseIds` / `liveIds` on `POST` / `PATCH /v1/store/products` replace the product's set as `communityIds` does (a course or live of another tenant, unknown, or not linkable and not already linked to the product is `400 course_invalid` / `live_invalid`; a link to an archived course or a cancelled live is kept when the set is replaced, so its buyers keep access); the links live in the store's `store_product_courses` / `store_product_lives`; only a caller holding `store.product.manage` reads a product's linked courses and lives; with `courses` off the blocks are absent and nothing is sent; the course and live routes accept no product key *(SC 1, SC 3, SC 4, Phase 08.4, D-418)*
- [x] **STORE-23**: With the store on, `GET /v1/store/course-access` and `GET /v1/store/live-access` answer one row per gated published course / gated live (`locked` for the caller, always false for staff; `archivedTag` when none of its products is active; an open course or live has no row), and `GET /v1/store/courses/{courseId}/access` and `GET /v1/store/lives/{liveId}/access` answer `locked`, `gated`, `archivedTag` and the buyable products (active, newest first) for the buy section, plus the full product list for a `store.product.manage` holder; an unknown, foreign or (for a member) unpublished id is the bare 404; with `courses` off the two lists answer no row and the single reads the bare 404 *(SC 1, SC 5, Phase 08.5, D-421, D-424; mirrors STORE-12 / STORE-14)*

### Courses

Added by Phase 08.3 planning (2026-10-13). A tenant runs a school from its admin panel; the member-facing side (catalogue, player, progress, certificates) is modeled here and built in the following phase. COURSE-16..27 were added by Phase 08.5 planning (2026-10-15): the member side — the Cursos tab, the catalogue, the course page, the player, progress and the sequential lock, the lives agenda and the live page. COURSE-28..52 were added by Phase 08.6 planning (2026-10-16): the member area — the school home (Início), the member's tracks, Meu progresso and the study streak, the per-live reminder, the new-content notices and the live reactivation.

- [x] **COURSE-01**: A `courses` feature module (its own package `@rede-social/module-courses`, a registry entry in both apps, a `tenant_modules` key appended last to `TOGGLEABLE_MODULES`, a README with the MOD-05 headings) is turned on or off per tenant by `super_admin` from the platform panel; it is off for existing tenants (no backfill) and off by default for new ones; it declares no `nav` entry in this phase, so members see no tab and no icon; while it is off the tenant has no "Cursos" row in Configurações, `/cursos` answers the kernel not-found and every `/v1/courses/*` route answers `404 MODULE_DISABLED`; nothing else in the app changes *(SC 1, D-400, D-401, STORE-01 posture)*
- [x] **COURSE-02**: `admin_tenant` (permission `courses.manage`, composed for `admin_tenant` only by construction: routes authorise by the permission, every SQL write policy by the `admin_tenant` claim, and the registry unit test pins the composition; `support_tenant` and members have none, D-338) can create, edit, publish, unpublish and archive a course with a title (1–120), tagline (≤160), description (≤5,000), zero or one category, an optional level (`iniciante | intermediario | avancado`), a cover image (a ready `cover` image of the tenant), an instructor name plus optional photo (a ready `cover` image, no membership FK), up to 10 "what you will master" bullets (≤120 each) and optional certificate hours (0–999); a course is `draft` until published, unpublish returns it to `draft`, archive never deletes and has no way back in this phase; the admin list is newest first with a `Todos | Rascunhos | Publicados | Arquivados` chip filter; a `member` or a `support_tenant` calling any `/v1/courses/*` route gets `403 FORBIDDEN` *(SC 2, D-403, D-412, D-413, Claude's Discretion caps/level)*
- [x] **COURSE-03**: Publishing is refused with `409 CONFLICT` `details.courses = video_not_ready` naming the lesson ids while any live lesson's video asset is not `ready` (an asset the tenant lane cannot see counts as not ready); the course page shows the inline notice "Não é possível publicar: N aulas ainda processam o vídeo" with the lessons as links and keeps the publish button disabled until every video is ready; unpublishing a course that already has progress rows keeps them *(SC 2, D-413)*
- [x] **COURSE-04**: `admin_tenant` manages a per-tenant category list (name 1–60, unique per tenant ignoring case — `409 category_exists` —, cover image, no icon) from a "Categorias" row inside the Cursos tab; a category with courses cannot be removed (`409 category_in_use`), an empty one can; the prototype's six categories are never seeded as product *(D-411)*
- [x] **COURSE-05**: Inside a course the admin creates ordered modules (title 1–120, summary ≤500, a `requires_previous` switch "Exige concluir o módulo anterior" that nothing evaluates in this phase and that is forced off on the first module) and reorders them with up/down arrows persisted by an idempotent `PUT /v1/courses/{courseId}/modules/order` that replaces the whole order (`409 order_stale` when the set changed); removing a module is a soft delete that leaves every list and keeps progress rows *(SC 3, D-406, D-414)*
- [x] **COURSE-06**: Inside a module the admin creates ordered lessons (title 1–120, description ≤2,000, an "Aula aberta" `is_free` switch) and reorders them with the same arrows and `PUT /v1/courses/modules/{moduleId}/lessons/order`; a lesson's video is optional and, when present, is one `media_assets` row of the new `lesson` purpose uploaded directly to the video provider through the existing direct-upload flow, with `duration_seconds` and the thumbnail taken from the ready asset and never typed; a video asset belongs to at most one live lesson (`400 video_in_use`); there is no lesson `type` column ("vídeo" vs "prática" is derived from the asset, "replay" from a live pointing at it); removing a lesson is a soft delete *(SC 3, D-407, D-409, D-414)*
- [x] **COURSE-07**: A lesson carries zero to 10 materials, each a ready `attachment` asset of the tenant — a PDF, a spreadsheet (`xls`/`xlsx`), a slide deck (`ppt`/`pptx`) or an image (`jpeg`/`png`/`webp`), up to 50 MB each, the `attachment` limit widened to those kinds with a magic-byte check per kind at `complete` (D-410) — uploaded through the existing pipeline into the private bucket and written as one ordered set by `PUT /v1/courses/lessons/{lessonId}/materials`; the admin sees name, kind and size, reorders and removes; a material is opened only through `GET /v1/courses/lessons/{lessonId}/materials/{materialId}/url`, which answers `Cache-Control: no-store` with a signed Storage URL that expires in 10 minutes and, in this phase, is behind `courses.manage` *(SC 3, D-410, Claude's Discretion signed URLs)*
- [x] **COURSE-08**: A course links to zero or more active store products of its own tenant (the store's `store_product_courses`, written only through the product form, STORE-22; the course form shows the linking products read-only as "Liberado pelos produtos: X, Y", or nothing when none); the gate is a kernel SQL seam (`app.course_locked_ids()`, `app.course_locked_ids_for(uuid)`, and the live pair `app.live_locked_ids()` / `app.live_locked_ids_for(uuid)`) declared as stubs by a kernel migration and given bodies by the store module's migration, answering "every course of this tenant linked to at least one product for which the user holds no active entitlement", `'{}'` for staff claims and while the tenant's `store` row is off; `courses` does not `require` `store`: with the store off the read-only line is absent and every course is open; `courses` carries a published-or-admin select policy and `course_lessons` / `course_lesson_materials` carry a restrictive select policy that hides a locked course's non-free lessons from a `member` lane from day one *(SC 4, D-404, D-405, D-407)* *(amended by Phase 08.4, D-418)*
- [x] **COURSE-09**: A `course_lesson_progress` table keyed by `(tenant_id, user_id, lesson_id)` with `completed_at` and `last_position_seconds` exists with own-or-admin select and own-row insert/update policies and no delete policy; no route reads or writes it in this phase and pgTAP proves a member lane reads only its own rows, an `admin_tenant` lane the tenant's, and the primary key is the arbiter of a second write for the same lesson *(SC 4, D-408)*
- [x] **COURSE-10**: `admin_tenant` can create, edit and archive a learning track (title 1–120, subtitle ≤160, audience ≤60, description ≤2,000, cover) whose ordered courses are written as one list by `PUT /v1/courses/tracks/{trackId}/order` (published courses of the tenant only; a draft, archived or foreign course is `400 course_invalid`; an empty list is valid); a course may belong to several tracks; an archived or unpublished course drops out of the track at read time while its link row stays; a track has no lessons and no hours of its own *(SC 5, D-414, D-415)*
- [x] **COURSE-11**: `admin_tenant` can create, edit and cancel a live (title 1–120, description ≤2,000, cover, `starts_at`, `duration_min` 5–600, an `https` `external_url`, optional products, linked from the product form (STORE-22) and shown read-only in the live form, an optional `replay_lesson_id` pointing at a live lesson of the tenant and settable only once the live has ended); `scheduled | live | recorded` are computed from the clock by one shared `liveStatusAt` helper and never stored; `cancelled_at` is a stored state and never a delete; cancel is idempotent and an edit after cancel is `409 live_cancelled` *(SC 6, D-416)* *(amended by Phase 08.4, D-418)*
- [x] **COURSE-12**: The `lesson` media purpose is accepted by `MEDIA_PURPOSES`, the `media_assets` purpose CHECK, `MEDIA_LIMITS.video.lesson` (4 GiB and 4 hours, its own caps) and the web upload field (`purpose` prop); a lesson video longer than the cap is rejected by the ready-event job as today; the playback credential of a lesson lives at least its duration plus 30 minutes, capped at 12 hours; lesson video has its own per-tenant seconds ceiling (200 h) and no longer counts against the 3-hour feed/stories budget *(D-409, SC 3)*
- [x] **COURSE-13**: The two-tenant isolation suite covers every new table (pgTAP 020 six-case blocks and the 010 shipped-table list), every new route (an `isolation-inventory.ts` entry and a `phase 08.3 sweep: courses` API case with the wrong-host 403), the gate truth table (`190-courses.sql`: open, linked and held, linked and not held, staff, store off, null claim, free lesson), the cross-tenant link (a product of B in a course of A is refused), the media (a lesson asset or material of A answers the bare 404 from B's lane) and the shared identity (an identity enrolled in A and B holding P in A has no course access and no progress in B) *(SC 7, STORE-21 posture)*
- [x] **COURSE-14**: Every admin surface is reachable from the existing admin panel and works on a phone: a "Cursos" row in Configurações → Administração (gated on the composed `courses.manage`, absent from the DOM otherwise) opens the `/cursos` hub with the area tabs `Cursos | Trilhas | Lives`, each tab a list with its "Novo" action and in-context edit/archive; every surface is drawn in `.planning/sketches/009-phase-08.3-designed-screens` and contracted in `08.3-UI-SPEC.md` before UI tasks, every string lives in `apps/web/messages/pt-BR/courses.json` (plus the `app.courses.json` row label and `platform.courses.json` panel strings) *(SC 8, D-402, D-417)*
- [x] **COURSE-15**: Migrations are expand-only and apply before the API that calls them (kernel stubs first, generated tables second, hand SQL third, store bodies fourth, the bucket widening at any point); `pnpm db:generate` leaves `supabase/migrations` clean after every plan; the module's README lists the seam it consumes and the seam the store implements for it, and `docs/DEPLOY.md` carries the Phase 08.3 release order *(CLAUDE.md migrations rule, MOD-05)*
- [x] **COURSE-16**: With `courses` on, the `courses` manifest declares a BottomNav tab ("Cursos", `graduation-cap`, `/cursos`, order 30) and Reels — whose manifest declares that it yields its tab to `courses` — renders as a TopBar slot instead, leftmost in the right-hand group (before Loja) and first in the rail's bottom group, keeping its dark media chrome on `/reels`; the TopBar right group spaces its slots `gap-1` below 360px and `gap-3` from 360px; with `courses` off the BottomNav, the TopBar and the rail are unchanged and Reels stays a tab; `/cursos` opens for every member of a tenant with the module on (a `member`, a `support_tenant` and an `admin_tenant` with `?ver=aluno` get the member catalogue, a `courses.manage` holder otherwise the D-402 hub) *(SC 1, Phase 08.5, D-401, D-419, D-420)*
- [x] **COURSE-17**: A member's `/cursos` shows the area tabs `Cursos | Lives`; Cursos is a grid of 3:4 posters of the tenant's PUBLISHED courses (`GET /v1/courses/learn/courses`, newest published first, keyset pages of 20), each with cover, title, category, level, lesson count and duration; a course locked for the member keeps all of that and adds an "Exclusivo" padlock tag (plus "Produto arquivado" when none of its products is active); category chips appear only when at least one category has a published course; a card shows a progress bar once the member completed at least one lesson; an archived or unpublished course is absent for every member and its pages answer the kernel not-found, with its progress rows kept *(SC 1, Phase 08.5, D-420, D-421, D-426, D-430)*
- [x] **COURSE-18**: A member's course page (`GET /v1/courses/learn/courses/{courseId}`) shows the header, every live module (title, order) and every live lesson (title, duration, "Aula aberta" tag, lock state, completed check) even while the course is locked; for a locked non-free lesson its description, video asset id, playback credential, thumbnail, material names and material ids never leave the server (a `SECURITY DEFINER` projection pinned to the caller's tenant; the restrictive lesson and live policies stay unchanged); a progress bar with percent and "Começar" / "Continuar" lead to the next uncompleted lesson the member can open (denominator: live lessons, free included); a locked course carries the 08.2 top buy section (one buyable product opens it, several open the picker, none hides it), a tap on a purchase-locked lesson lands on its lock page with the same buy action, and a tap on a sequence-locked lesson shows "Libera ao concluir …" with no buy action *(SC 2, Phase 08.5, D-423, D-424, D-430)*
- [x] **COURSE-19**: A member who can open a lesson reads it through `GET /v1/courses/learn/lessons/{lessonId}`, watches its video through the existing signed playback (resuming from `last_position_seconds`) and opens its materials through `GET /v1/courses/learn/lessons/{lessonId}/materials/{materialId}/url` (10-minute signed URL, `Cache-Control: no-store`, no `courses.manage`); an unknown, foreign, unpublished or removed course or lesson (a lesson under a removed module included) is the bare 404, a purchase-locked lesson `403 { courses: 'lesson_locked' }`, a sequence-locked lesson `409 { courses: 'lesson_sequence_locked' }` *(SC 3, Phase 08.5, D-427, D-430)*
- [x] **COURSE-20**: `GET /v1/media/{assetId}/playback` and `GET /v1/media/{assetId}/original` answer the bare 404 to a member lane for a `lesson`-purpose video or a lesson material unless one of the live lessons holding it is open to the caller through the course door (published course; not purchase-locked or free; not sequence-locked) or the live door (a non-cancelled live the caller can open whose replay is that lesson); the rule is the kernel seam `app.course_asset_hidden(uuid)` (kernel stub, courses body) asked beside the feed's `app.media_asset_hidden(uuid)`; staff claims are never refused; a lesson video no live lesson holds is refused to members; image variants stay zero-read; closes T-08.3-05 and T-08.3-08 *(SC 3, Phase 08.5, D-433)*
- [x] **COURSE-21**: `PUT /v1/courses/learn/lessons/{lessonId}/progress` writes the caller's own `course_lesson_progress` row (upsert on the primary key): `last_position_seconds` clamped to the asset duration, `completed_at` set once when the position reaches 90% of `duration_seconds` or when `completed: true` is sent ("Marcar como concluída"), never cleared; it is refused like the lesson read for a lesson the caller cannot open (a free lesson always writes, even for a non-buyer); an `admin_tenant` writes nothing; the web writes at most every 15 s while playing plus on pause, end and `pagehide` (beacon); the progress insert and update policies also refuse a lesson the lane cannot open *(SC 4, Phase 08.5, D-422, D-427, D-429)*
- [x] **COURSE-22**: `course_lessons` gains `requires_previous` (expand-only, default false) with the lesson-form switch "Exige concluir a aula anterior", forced off on the first lesson of the course on every write, reorder and removal and sent `false` while "Aula aberta" is on; one server-side evaluator (`app.course_lesson_states`) decides each lesson's lock: purchase (course locked and lesson not free) before sequence; a module with `requires_previous` locks its lessons until every live lesson of the previous non-empty live module is complete; a lesson with `requires_previous` locks until the previous live lesson in course order (possibly in the previous module) is complete; a free lesson ignores the sequence lock; staff are never locked; the web only labels the lock it receives *(SC 4, Phase 08.5, D-428, D-429)*
- [x] **COURSE-23**: A member's Lives tab (`GET /v1/courses/learn/lives`) lists, first, lives happening now and scheduled lives (nearest first; a cancelled one with "Cancelada" until its planned end), then recorded lives that have a live replay lesson (newest first); an ended live with no replay is absent; each card shows cover, date and time in the tenant's timezone, duration and status, and a locked live adds the padlock tag; the listing never carries `external_url` or the replay lesson id *(SC 1, SC 5, Phase 08.5, D-431)*
- [x] **COURSE-24**: Each live has a page at `/cursos/lives/{liveId}` (`GET /v1/courses/learn/lives/{liveId}`) showing cover, title, description, date and duration; for a member with access, `joinUrl` is answered only from 15 minutes before `starts_at` until `starts_at + duration_min` ("Entrar na live"), "Começa em …" before, and the replay player (video, materials, progress) after when a replay exists; a locked live shows the padlock and the D-424 buy section and never receives `joinUrl` or the replay; a cancelled live keeps its page with "Cancelada" and no join link, replay or buy; access to the live OR to the replay lesson's course opens the replay, and the live door ignores the course's sequential lock *(SC 5, Phase 08.5, D-432, D-433, D-434)*
- [x] **COURSE-25**: An `admin_tenant` keeps the hub and sees "Ver como aluno" on each published course (hub row and admin course page), which opens the member course page with a preview banner, where lessons play and materials open with no progress written; `support_tenant` sees every member view fully open and writes its own progress *(SC 6, Phase 08.5, D-422)*
- [x] **COURSE-26**: The two-tenant isolation suite covers every new member route (an `isolation-inventory.ts` entry and a `phase 08.5 sweep` API case with the wrong-host 403), the new SQL functions (pgTAP `195-courses-member.sql`, the member sibling of 190: purchase lock, sequence lock per module and per lesson, free-lesson bypass, staff, store off, null claim, live double door, the titles-only projection never projecting a locked lesson's description, asset or materials, the live projection never projecting `external_url`), the progress writes (own row only, refused for a locked lesson, cross-tenant refused), the asset gate (`media-playback.test.ts` gated-lesson and material refusals by remembered id) and the shared identity (`160-shared-identity.sql`: an identity holding P in A has no course access and no progress in B); every 190 assertion stays byte-identical and green; T-08.3-05 and T-08.3-08 reach `status: resolved` *(SC 6, Phase 08.5)*
- [x] **COURSE-27**: Migrations are expand-only and apply before the API that calls them (the kernel stub, then the generated column and index, then the courses functions, then the generated policy change); `pnpm db:generate` leaves `supabase/migrations` clean after every plan; the module README lists the new seam and functions; `docs/DEPLOY.md` carries the Phase 08.5 release order *(CLAUDE.md migrations rule, MOD-05, Phase 08.5)*
- [x] **COURSE-28**: For every caller who does not manage the school (`member`, `support_tenant`) and for an `admin_tenant` with `?ver=aluno`, `/cursos` shows five area tabs Início · Cursos · Trilhas · Lives · Progresso (the shipped underline `Tabs` in a compact density); bare `/cursos` and an unknown, empty or repeated `?aba=` render Início, `?aba=cursos`, `?aba=trilhas`, `?aba=lives` and `?aba=progresso` render the other four; every member link to the catalogue ("Todas", the category chips, "Ver tudo", the category tiles, "Ver todos os cursos") carries `aba=cursos`, every preview link keeps `ver=aluno`, and each tab body carries its own testid *(SC 1, Phase 08.6, D-435, UI-D-446, UI-D-447)*
- [x] **COURSE-29**: `GET /v1/courses/learn/overview` answers `streakDays`, `serverNow` and a hero decided on the server: `retomando` (the unlocked, incomplete published course holding the caller's most recently updated progress row, resuming that row's lesson when it is incomplete and open, else the course's next open incomplete lesson), else `comecando` (the first open lesson of the first unlocked, unstarted published course in catalogue order), else `em_dia` (the first incomplete free lesson of a locked course, else the first locked course with no lesson, else the most recently touched course with no lesson); there is no hero when no published course has a live lesson, and a course locked for the caller is never `retomando` or `comecando` *(SC 1, Phase 08.6, D-437)*
- [x] **COURSE-30**: The overview's `shelf` ("Meus cursos") lists at most 3 published courses, never the hero's, in the order: in progress (last activity first), the next unstarted unlocked course of the active track, other unstarted unlocked courses (catalogue order), locked courses as a shop window (`kind: 'bloqueado'`, catalogue order), completed courses (last activity first); each course appears once and the list is never padded *(SC 1, Phase 08.6, D-436)*
- [x] **COURSE-31**: The overview's `track` is the active track (holding at least one published course) whose published courses hold the highest percentage of the caller's completed live lessons among tracks with at least one completion, ties broken by the admin list order (`created_at desc, id desc`); with none started it is the first active track in that order with `suggested: true`; with no such track the field is absent; it carries the step index, the course to resume and the title of the last locked course of the path *(SC 1, Phase 08.6, D-438)*
- [x] **COURSE-32**: The overview's `live` is the live happening now, else the nearest scheduled non-cancelled live, with its `status`, `locked` and the caller's own `reminderOn`, and never `external_url` or a replay lesson id; it is absent when no such live exists *(SC 1, Phase 08.6, D-444, D-446)*
- [x] **COURSE-33**: The overview's `newLessons` ("Novas aulas da semana") lists at most 4 live lessons of published courses that the caller can open (evaluator lock reason null) whose `greatest(lesson.created_at, course.published_at)` falls within the last 7 days, newest first, by title only; a locked lesson never appears *(SC 1, Phase 08.6, D-423)*
- [x] **COURSE-34**: The overview's `categories` lists every category holding at least one published course, with its published-course count and cover, ordered `lower(name), id`; every overview section with no data is absent from the answer and from the page, and a tenant with no published course renders Início's empty state (the greeting, the catalogue empty card, and a live when one exists) *(SC 1, Phase 08.6)*
- [x] **COURSE-35**: `GET /v1/courses/learn/tracks` lists, in the admin list order, the tenant's active tracks that hold at least one published course, each with its published courses in track order; each course carries `state` (`concluida`, `em_andamento`, `a_seguir`, `bloqueada`), `locked`, its lesson count, duration and the caller's done count; each track carries `percent = floor(done × 100 / total)` over its courses' live lessons and the `mine` / `suggested` flags of COURSE-31; a draft or archived course and an archived track are absent; `/cursos?aba=trilhas` shows one track at a time (`?trilha=`) with its path, and a locked step still links to the 08.5 buy path *(SC 2, Phase 08.6, D-439, D-415, D-421, D-424)*
- [x] **COURSE-36**: `GET /v1/courses/learn/progress` lists every published course in which the caller has at least one progress row, with percent, done and total and `locked`, ordered by the caller's last progress activity on that course (newest first); a locked course the caller never started is absent *(SC 3, Phase 08.6)*
- [x] **COURSE-37**: The overview and progress answers carry `streakDays`, computed in SQL by `app.course_member_streak()` from the caller's own `course_lesson_progress.completed_at` bucketed by `tenants.timezone`: the run of consecutive local dates with at least one completion that ends today, or yesterday when today has none; it is 0 otherwise and 0 for an `admin_tenant`, no request body or parameter influences it, and it drives no notification, reward or nudge (display only) *(SC 4, Phase 08.6, D-440, D-441, D-443)*
- [x] **COURSE-38**: The progress answer carries `lessonsDone` (the caller's completed live lessons of published courses), `lessonsTotal` (the live lessons of every published course, locked ones included), `secondsWatched` (the sum of the ready-video `duration_seconds` of the completed lessons, 0 for a lesson without a ready video) and `coursesDone` (published courses with at least one live lesson, all of them complete, recomputed on every read) *(SC 3, Phase 08.6, D-442)*
- [x] **COURSE-39**: A new own-row table `course_live_reminders (tenant_id, user_id, live_id, created_at)` with primary key `(tenant_id, user_id, live_id)` has RLS select, insert and delete policies limited to `tenant_id = app.tenant_id() and user_id = app.user_id()`, an insert check that refuses the `admin_tenant` claim and a live in `app.live_locked_ids()`, and no update policy; no other member and no staff lane reads another caller's opt-ins *(SC 6, Phase 08.6, D-444, D-446)*
- [x] **COURSE-40**: `GET`, `PUT` and `DELETE /v1/courses/learn/lives/{liveId}/reminder` read, set and clear the caller's own opt-in and answer `{ on }`; `PUT` is refused `403 { courses: 'live_locked' }` for a live the caller cannot open and `409 { courses: 'reminder_closed' }` for a cancelled or already started live; an unknown or foreign live is the bare 404; an `admin_tenant`'s `PUT` and `DELETE` answer 204 and write nothing; the "Ativar lembrete" / "Lembrete ativado" toggle sits on Início's next-live card and on the live page before its join window *(SC 5, Phase 08.6, D-444, D-446, UI-D-453)*
- [x] **COURSE-41**: A `courses.live_reminder` pg-boss job is armed inside the write transaction at `starts_at − 15 min` (on an opt-in, when an edit moves the start, on a reactivation) with the singleton key `{liveId}:{startsAtEpochSeconds}`; a fire time already past arms nothing; at fire time it sends nothing when the live is missing, cancelled or moved, the `courses` module is off, the live has started or the worker is more than 10 minutes late, and otherwise delivers one `courses.live_reminder` (in_app + push, opening `/cursos/lives/{liveId}`) to each opted-in live membership for which `app.live_locked_ids_for(user)` does not hold the live *(SC 5, Phase 08.6, D-445, D-446, D-447)*
- [x] **COURSE-42**: The first cancel of a live whose planned end is still ahead delivers one `courses.live_cancelled` notice (in_app + push, opening the live page) to every opted-in live membership, and a waiting reminder for that live sends nothing *(SC 5, Phase 08.6, D-447)*
- [x] **COURSE-43**: `POST /v1/courses/lives/{liveId}/reactivate` (`courses.manage`) clears `cancelled_at` on a cancelled live whose start is still ahead, re-arms the reminder for the existing opt-ins and emits the live-scheduled notice with `reactivated: true`; a live that is not cancelled or whose start has passed is refused `409 { courses: 'live_not_reactivatable' }`; `GET /v1/courses/lives/{liveId}/reactivation` answers `{ reactivatable }` decided on the server; the admin live form's cancelled state shows "Reativar live" with a brand confirmation while the start is ahead and the past-start note otherwise, and the cancel dialog's body says that opted-in members are told *(Phase 08.6, D-447, D-448, D-452, UI-D-462)*
- [x] **COURSE-44**: A `draft → published` transition whose `courses.published_notified_at` is null or older than 24 hours stamps it, marks the course's live lessons announced and delivers one `courses.course_published` notice (in_app + push, opening `/cursos/{courseId}`) to every live `member` and `support_tenant` membership except the actor, with or without access to the course (shop window); a republish within 24 hours delivers nothing *(SC 5, Phase 08.6, D-448, D-449, D-453)*
- [x] **COURSE-45**: A lesson created in a published course arms a `courses.lessons_batch` job 30 minutes later (one waiting job per course); the job atomically claims the course's unannounced live lessons whose video is ready or absent (`course_lessons.announced_at`) and delivers one `courses.lessons_added` notice with the count to the live `member` and `support_tenant` memberships for which the course is not purchase-locked; it re-arms itself while unclaimed lessons younger than 24 hours remain; a lesson is never announced twice, and the lessons present when a course is (re)published are marked announced without a lessons notice *(SC 5, Phase 08.6, D-448, D-449, D-450, D-453)*
- [x] **COURSE-46**: Creating a live whose start is in the future, and reactivating one (COURSE-43), delivers one `courses.live_scheduled` notice (in_app + push, opening the live page; `reactivated: true` on a reactivation) to every live `member` and `support_tenant` membership except the actor; a live whose start has passed or that is cancelled before the fan-out runs delivers nothing *(SC 5, Phase 08.6, D-448, D-449, D-453)*
- [x] **COURSE-47**: Setting a new non-null `replay_lesson_id` on a live delivers one `courses.replay_available` notice (opening the live page) only to the live memberships that can open the live or the replay lesson's published course (not purchase-locked, or the lesson is free); the notice names the live, never the lesson *(SC 5, Phase 08.6, D-448, D-449, D-433)*
- [x] **COURSE-48**: Every courses notice goes through the Phase 7 channels `['in_app', 'push']` with facts limited to ids, instants, counts, the actor and the course or live title — never a lesson title or description, an asset id, a playback credential or `external_url`; no notice is produced while the tenant's `courses` or `notifications` module is off; push bodies are server-side pt-BR in the tenant's timezone; the web renders each of the six kinds with its glyph, catalog sentence and deep link (a missing id degrades to `/cursos`), and the generic renderer never appears for them *(SC 5, Phase 08.6, D-449, D-451, UI-D-460, UI-D-461)*
- [x] **COURSE-49**: A course that leaves `published` (unpublished or archived) emits `course.unpublished`, which retracts the course's existing `courses.course_published` and `courses.lessons_added` rows (07-04 keep-and-mark: "Este conteúdo foi removido."), so unpublished content is never named in the bell after the fact *(SC 5, Phase 08.6, D-449, D-454, D-426)*
- [x] **COURSE-50**: An `admin_tenant` with `?ver=aluno` sees the five tabs with the D-422 preview banner on the area page, a zero streak and zero numbers (no rows), and a disabled reminder toggle with the hint "Os lembretes não funcionam no modo aluno." that sends nothing; a `support_tenant` sees every course and live open, writes its own progress and reminders, and receives the course notices like a member *(SC 6, Phase 08.6, D-422, D-453, UI-D-459)*
- [x] **COURSE-51**: The two-tenant isolation suite covers every new route (an `isolation-inventory.ts` entry and a `phase 08.6 sweep` case with the wrong-host 403); pgTAP `196-courses-member-area.sql` covers the reminder table policies, the member projection and the streak's timezone bucketing, `197-courses-notices.sql` covers every audience and claim definer (tenant pin, null claim, live memberships, access filtering, staff, store off), `010` and `020` list the new table and `160` proves a shared identity has no opt-in, streak or progress in the other tenant; integration tests cover the reminder opt-in, its arming and fire-time checks and every fan-out audience; every 190 and 195 assertion stays green *(SC 6, Phase 08.6)*
- [x] **COURSE-52**: Migrations are expand-only and apply before the API that calls them (each generated migration before the custom one that reads it, the `announced_at` backfill in the same release as its column); `pnpm db:generate` prints "No schema changes" after every plan; the courses README lists the new events, jobs, functions and notification kinds; `docs/DEPLOY.md` carries the Phase 08.6 release order *(CLAUDE.md migrations rule, MOD-05, Phase 08.6)*

### Tenant Insights

Added by Phase 08.7 planning (2026-10-18). The two report panels of `/perfil` (FRONT-AJUSTES, 2026-10-16) read the tenant's own rows instead of sample numbers: the member's "Sua atividade" and the tenant admin's "Visão do dono", from a nightly per-tenant snapshot built in the tenant's timezone. A metric with no data source reads "Em breve" (D-455..D-465, UI-D-466..UI-D-490). Promotes part of V2-PLAT-04. Source: `docs/pendencias-backend.md` items 9 and 10 (item 8 deferred).

- [x] **INSIGHT-01**: A `member` opening `/perfil` sees "Sua atividade" with their own likes (on posts, comments and stories) and their own live comments of the last 7 complete days in the tenant's timezone (the window ends yesterday), each with its change against the 7 days before; `GET /v1/dashboard/activity` takes no user parameter, reads only the caller's own snapshot row, and answers `admin_tenant` and `support_tenant` with 403 *(D-463, D-464, D-440)*
- [x] **INSIGHT-02**: In "O que você viu" the member sees how many distinct stories they viewed in the same 7-day window, while posts seen, videos and reels watched and time in videos and reels read "Em breve" in their usual places *(D-455, D-458)*
- [x] **INSIGHT-03**: With `communities` on, "Onde você mais participa" lists the member's likes and comments on posts in the 7-day window per community (by `feed_posts.community_id`, the tenant-wide feed as the row "Início"), most first, rows at 0 absent, with the tenant's live community names; no interaction shows the empty line; with `communities` off the block is absent *(UI-D-475)*
- [x] **INSIGHT-04**: "Presença e constância" shows the events the member attended (`checked_in` or `walk_in`) over the events they were in (`going`, `checked_in` or `walk_in`) among events of the last 30 days, absent with `events` off, and the number of consecutive calendar weeks (Monday to Sunday, tenant time) with at least one counted action, anchored on the snapshot day's week or the week before, shown only from 2 weeks (`MIN_STREAK_WEEKS`) *(D-440, UI-D-483, UI-D-485)*
- [x] **INSIGHT-05**: The usage block (daily average, week chart, peak hours), saves and shares render the one "Em breve" state in the prototype's order, with no number, zero or dash, in the same string family the owner panel uses *(D-455, D-456, D-457, UI-D-466, UI-D-467)*
- [x] **INSIGHT-06**: Only an `admin_tenant` reads "Visão do dono": every `/v1/dashboard/owner/*` route answers 403 to `member` and `support_tenant` of the same tenant, a session on another tenant's host answers 403 `TENANT_HOST_MISMATCH`, and a rede-lab admin asking for a rede-demo member, post, story, event or product id gets the bare 404 and no rede-demo number or name *(D-462)*
- [x] **INSIGHT-07**: Visão geral shows the tenant's real active-member count with new members and its change against 30 days before, the engaged share and its change, interactions per post, event attendance, the 30-day paid-order value, conversations awaiting a first answer at the last update, the 12-week interacting trend against the 12 weeks before, the alerts bell (support waiting, an upcoming event with at most 10% of its seats left, members who entered "em risco" in the last 7 days) and the account card (plan, host, admin and staff counts); a card or alert whose module is off is absent *(D-459, D-460, UI-D-472, UI-D-489)*
- [x] **INSIGHT-08**: Membros shows who joined in the window with 12 weekly joins, the six engagement bands by the fixture rules over role-`member` counted actions (by member; by community with `communities` on; by event with `events` on), who moved up and down between the snapshot day and 30 days before with the largest flows, and retention for the last 6 complete joining months; "saíram" and the balance read "Em breve" *(D-465, UI-D-484, UI-D-486, UI-D-487)*
- [x] **INSIGHT-09**: Opening a band lists its members most recently active first, 10 at first and "Ver todos" continuing the list in place in pages of 20 until every member of the band is listed; opening a member shows their 30-day numbers, band history, 12-week active days, communities and post kinds, events, purchases and support conversation counts (never message text), and each measured number opens its paged list *(D-461, D-462, UI-D-477)*
- [x] **INSIGHT-10**: With `feed` or `stories` on, Conteúdo shows every publication of the window with its member likes and comments, who liked and who commented (paged), comments without a team answer for over 24 hours with "Responder" opening the post, the per-kind cards, the weekday × 6-hour heatmap and the best publications; story views are totals only, never who viewed; views and reach of posts, engagement rate, saves, shares, video retention, story taps, link clicks and carousel progress read "Em breve" and do not open *(D-455, D-458, D-461, UI-D-473, UI-D-488, UI-D-489)*
- [x] **INSIGHT-11**: With `events` on, Eventos shows the next events (confirmed and seats left), attendance per past event of the window, in person against online, and presences by the member's band on the day before the event; ticket price, event revenue and the waiting list read "Em breve"; with `events` off the area, its tab, its Visão geral card and its alert are absent and `?area=eventos` renders Visão geral *(D-460, UI-D-489)*
- [x] **INSIGHT-12**: With `store` on, Financeiro shows primary and secondary revenue, revenue by product and by the buyer's current band, 12-week revenue against the 12 before, the purchase ladder by product, stalled products, the buyers lists and the sales associated within 7 days of a publication or a check-in (labelled as association, never cause); offers, expiring accesses and paid events read "Em breve"; with `store` off the area and its card are absent *(D-460, D-465, UI-D-490)*
- [x] **INSIGHT-13**: With `chat` on, Atendimento shows the queue at the last update, the weekly median first-response time with its change, conversations per week, conversations answered per staff member (staff names only) and moderation (removed comments, blocks, unblocks); support subjects read "Em breve"; with `chat` off the area, its Moderação block and its Visão geral card are absent *(D-460, D-465, UI-D-474, UI-D-480)* *(extended by Phase 12.4: the support subjects card counts by category and every number is per case, CASE-22)*
- [x] **INSIGHT-14**: Every group total of 1 to 4 orders or people (revenue or orders by band, a product's buyers by band, sales tied to a publication or an event, cancellations, a ladder path, story reach by band) leaves the API as `{ belowFloor: true }` with no value and renders "menos de 5"; a group of 0 is the value 0; bands under the floor are merged server-side; a test asserts the number is absent from the JSON *(D-462, UI-D-470)*
- [x] **INSIGHT-15**: Each tenant's numbers are computed once a day after local midnight in `tenants.timezone`; every window ends yesterday (today never counts); both panels show "Números até ontem · atualizados hoje às HH:mm" (or the dated form for an older snapshot) in tenant time, and a second build of the same day changes nothing *(D-464, D-440, UI-D-468)*
- [x] **INSIGHT-16**: Before a tenant's first snapshot (first deploy, new tenant), for one area whose stored shape is missing or outdated, and for a member who joined after the last snapshot, the panel shows an explicit preparing state and never a sample value, a zero or a dash; the worker dispatches every missing snapshot at boot and hourly *(D-464, UI-D-469)*
- [x] **INSIGHT-17**: No runtime file under `apps/web` imports a value from `@rede-social/module-dashboard/fixtures` or the member activity sample (a static check in `pnpm lint` fails otherwise); fixtures remain only in tests and in the super_admin preview's own sample *(D-459, UI-D-489)*
- [x] **INSIGHT-18**: The two-tenant isolation suite covers every new route (an `isolation-inventory.ts` entry, a `phase 08.7 sweep` case with positive control, role refusals and the wrong-host 403); pgTAP covers the snapshot tables' policies (member reads only own row, admin only own tenant, support nothing, other tenant nothing), the definers' tenant pin, zero-user guard and null-claim behaviour, the timezone bucketing, the band boundaries and a shared identity's separation *(D-462, D-463)*
- [x] **INSIGHT-19**: Migrations are expand-only, sort after 08.6's last migration, and `pnpm db:generate` prints "No schema changes" after every plan; tenant snapshots older than 8 days are swept by retention and member rows keep only the latest build; the dashboard README and `docs/DEPLOY.md` describe the snapshot job, its queues and the release order *(CLAUDE.md migrations rule, MOD-05)*
- [x] **INSIGHT-20**: The owner panel's area row shows only the areas whose modules are on (Eventos `events`, Financeiro `store`, Atendimento `chat`, Conteúdo while `feed` or `stories` is on), keeps its order and reflows on a 6-track grid; Membros' scope row shows "Por comunidade" only with `communities` and "Por evento" only with `events`; a hidden area's `?area=` or a hidden scope's `?recorte=` falls back to Visão geral or Por membro without a notice *(D-460, UI-D-471, UI-D-473)*
- [x] **INSIGHT-21**: Actions are enabled only where a screen exists ("Ver todos" continues the list, "Responder" and play open `/post/[postId]`, a member opens the panel's member detail, an event opens `/eventos/[eventId]/participantes`, a product's buyers open `/loja/[productId]/compradores`, "Aguardando resposta" opens `/suporte`); actions that need a new capability ("Enviar push", "Recuperar quem está em risco", offers, campaigns) stay disabled with the neutral "Em breve" pill *(D-461, UI-D-476, UI-D-478)* *(extended by Phase 12.4: the "Aguardando resposta" destination is `/suporte?aguardando=1`, CASE-16, CASE-22)*

### Rede Social

Added by Phase 09 planning (2026-10-19). With the toggleable "Rede social" module (`social`) on, members follow each other and publish feed posts that only their followers see in a new Explorar view, while Início stays the organization's voice. Promotes V2-CONT-01 (D-466..D-484, UI-D-491..UI-D-512). Source: user requests 2026-09-25 and the 2026-10-19 discussion.

- [x] **SOCIAL-01**: A `social` feature module (package `@rede-social/module-social`, key appended LAST to `TOGGLEABLE_MODULES`, `requires: ['feed']`) is turned on or off per tenant by `super_admin`; it is off for every existing tenant (no backfill row) and off by default for a new one (absent from `REAL_TENANT_DEFAULT_MODULES`); the platform panel disables the switch while Feed is off and asks for a confirmation that points to the `docs/DEPLOY.md` "Ativar a Rede social" item before turning it on; while it is off, or while `feed` is off, it contributes no bootstrap entry, no permission and no route (`404 MODULE_DISABLED`) *(D-478, D-482, D-121)*
- [x] **SOCIAL-02**: The composed permission set is the single switch for member authoring: with `social` effective, role `member` holds `feed.post.create`, `feed.post.manage` and `social.participate` (and no staff role holds `social.participate`); `feed.settings.postingPolicy` is no longer read (FEED-08 superseded); the organization-voice surfaces (the Início composer, the community composer, the Reels empty-state CTA) require `content.publish` as well, so a member meets a composer only in Explorar *(D-472, D-482)*
- [x] **SOCIAL-03**: A member post carries a caption, up to the tenant's photo count, at most one video (only where the tenant allows it) and a link with its usual preview; the API refuses attachments and a community from a member with `details.member` validation codes, the post is born with `community_id` null and the stamped audience `visibility = 'followers'` (written from the author's role, never from the body), and edit and delete stay author-only *(D-471, D-473, T-04-54)*
- [x] **SOCIAL-04**: Início (`GET /v1/feed` with no scope), a community's page and the community Reels lanes list only organization-voice posts (`visibility = 'tenant'`); a member post is never in them, even for a follower or a moderator; Reels "Todos" additionally lists the videos of the viewer's followees and the viewer's own, newest first, with no new lane *(D-480)*
- [x] **SOCIAL-05**: Member media limits (photo bytes, photos per post, video on or off, video seconds and bytes) live in `tenant_modules['social'].settings`, are edited per tenant by `super_admin` from the platform panel, default to 5 MiB, 4 photos, video off, then 60 s and 100 MiB, are capped by the admin limits, are enforced at the upload start, at `complete`, by the ready job against a duration cap snapshotted at start, and at publish (a member's video must be `ready`), and apply to new uploads only; member-owned `post` uploads draw from half of each tenant media ceiling so a member flood cannot starve the organization *(D-474)*
- [x] **SOCIAL-06**: A member post, its likes, its comment reads and writes and its video playback are readable only by its author, by the author's followers and by the `admin_tenant` moderator (and the system lanes); for a `member` caller who is none of those the post read answers `403 FORBIDDEN { access: 'follow_required', author }` (display name, avatar and membership id only) and the like and comment routes answer `403 FORBIDDEN { access: 'follow_required' }`; every other miss (unknown, other tenant, removed, blocked author, `social` off, a real `support_tenant`) is the bare 404; the gate is enforced in the statement AND by a restrictive RLS policy *(D-469, D-483, D-484)*
- [x] **SOCIAL-07**: A holder of `moderation.manage` sees every live member post in Explorar and soft-deletes any of them (`deleted_at`, `deleted_by_user_id`) with a `moderation_log` row (`action = 'post_removed'`, `subject_type = 'feed_post'`) written in the same transaction; the author is not told; an organization post stays author-only; member stories, communities and "block author" removal stay in Phase 11 (MODER-04) *(D-475)*
- [x] **SOCIAL-08**: A member post produces no notification intent; a first-level comment on a member-authored post notifies the post's author (kind `feed.post_commented`, in app and push, the commenter excluded, retracted on comment or post deletion); a like and a follow notify nobody; organization posts keep today's fan-out *(D-476, D-477)*
- [x] **SOCIAL-09**: While a member's membership is blocked or soft-deleted, their posts and videos leave Explorar, Reels and the post link, and they leave the directory, the counts and the lists; unblocking restores all of it, followers included; turning `social` off hides every member post, video, link and thread and deletes nothing, and turning it on restores them *(D-483, D-484)*
- [x] **SOCIAL-10**: The two-tenant isolation suite covers every new route (inventory entries, sweep cases with a positive control, wrong-host 403) and the Explorar and directory reads; pgTAP covers the new table's policies, the seam and definers, the gate truth table, the follower, non-follower, moderator, support and system lanes and the shared identity; the ten Phase 9 migrations are expand-only and ship before the API; `pnpm db:generate` prints "No schema changes" after every plan; the module README carries the MOD-05 headings; `docs/DEPLOY.md` carries the release order and the "Ativar a Rede social" go-live item *(D-478)*
- [x] **FOLLOW-01**: With `social` on, a `member` follows and unfollows another member of the same tenant (one-directional, instant, no approval, idempotent, one row per `(tenant, follower, followee)`); `PUT` and `DELETE /v1/social/follows/{membershipId}` answer the current `{ following, followerCount }` and a repeat is never a 409
- [x] **FOLLOW-02**: The follow graph is member to member only: the API refuses a self-follow (`400 VALIDATION_FAILED`, `details.follow = 'self_follow'`), a follower that is not a live `member` (`403 FORBIDDEN`) and a target that is unknown, of another tenant, staff, blocked or removed (the bare 404); following never crosses tenants (RLS, definer tenant pin and pgTAP negatives) *(D-467)*
- [x] **FOLLOW-03**: Follower and following counts are readable by every member on any member's profile; the lists are private: `GET /v1/social/me/followers` and `/me/following` read the session's own rows and no route or screen takes another member's id for a list; blocked and removed members are absent from counts and lists *(D-468, D-484)*
- [x] **FOLLOW-04**: With `social` on, another member's profile shows the Seguir and Seguindo button and the two counts, from a social variant (`GET /v1/social/members/{membershipId}`, `.strict()`, `self` for the caller's own id); the base `memberProfileSchema` stays `.strict()` and unchanged; a staff profile, a staff viewer and every profile with `social` off are exactly D-45's; a failed social read never hides the base profile *(D-45, D-467, D-470)*
- [x] **FOLLOW-05**: The Seguir and Seguindo control appears on the member profile, on the "Siga para ver" screen, on each `/membros` row and on each row of the two private lists, and nowhere else (not in comment rows, post headers or the Reels rail) *(D-470)*
- [x] **FOLLOW-06**: `/membros` and `GET /v1/members` open to role `member` only while `social` is effective for the caller's tenant (staff always); with `social` off a member keeps getting `403 FORBIDDEN` before the query is validated; a member sees members only (never staff) and never a blocked or removed one; the back links follow the viewer's access *(D-466)*
- [x] **EXPL-01**: Explorar is a second chip beside Início on `/inicio` (`?aba=explorar`), shown while `social` is effective to a `member` and to a holder of `moderation.manage`; the BottomNav and TopBar do not change; it opens with the chip row, the feed and the empty states only (no stories strip, no welcome block); with `social` off there are no chips and Início is exactly today's *(D-479)*
- [x] **EXPL-02**: Explorar lists live posts with `community_id` null and `visibility = 'followers'` authored by the viewer's live followees and by the viewer, newest first on the `(created_at, id)` keyset, in ONE statement (the feed statement budget of 1), served by a named partial index chosen by a measured spike (no Seq Scan on a volume fixture); organization posts are not in it *(D-471)*
- [x] **EXPL-03**: Explorar posts carry the feed's like, comment thread and share; edit and delete come from the card's menu (author: own, with the member wording; moderator: "Remover publicação"); there is no personal or profile feed and no "Minhas publicações" *(D-471, D-475)*
- [x] **EXPL-04**: Explorar has three server-decided empty states: the viewer follows nobody and has no post, the viewer follows people who have not posted yet (both point to "Encontrar pessoas" on `/membros`), and the moderator's with no member post *(D-466)*
- [x] **EXPL-05**: The composer entry and the member composer (caption, photos, one video where allowed, link; no PDF, no community, the audience line, the tenant limits) show for a `member` in Explorar only, and publishing lands the member on top of Explorar *(D-472, D-473, D-474)*
- [x] **EXPL-06**: Reels "Todos" (`GET /v1/feed?media=video`) lists organization videos, the videos of the viewer's followees and the viewer's own, newest first; a member video has no lane and no community chip; its like and comment are the same rows Explorar shows; tapping a video in Explorar opens `ReelsOverlay` at it and returns to the same place; a moderator sees member videos in Explorar, not in Reels *(D-480, D-481)*

### Rede Social, member stories and communities

Added by Phase 10 planning (2026-11-10). With the toggleable "Rede social" module (`social`) on, members also publish stories and create their own communities, and a community accepts publications only from its owner: the creator for a member-created community, any `admin_tenant` for an organization community (D-706). Stories live in Explorar for followers, communities are open to the whole tenant, the admin keeps moderation with a log row, and turning `social` off stops the writes and keeps the reads. Decisions D-701..D-718 (`10-CONTEXT.md`), UI decisions UI-D-697..UI-D-720 (`10-UI-SPEC.md`). Promotes V2-CONT-02 and lifts the member-created stories exclusion.

- [x] **MCOMM-01**: With `social` and `communities` effective, a member creates a community (name, description, optional cover); the row is stamped `kind = 'member'` and `created_by_user_id` from the session, never from the body (the request schema stays `.strict()` and carries no `kind`, `position` or creator key); a community created by `admin_tenant` is stamped `'organization'`; a later promotion or demotion of the creator never moves it between kinds *(D-707, stamp at creation)*
- [x] **MCOMM-02**: A member-created community is listed and opened by every live member of the tenant exactly like an organization community: cover, name, description, posts and highlights are readable, like and comment stay open, and there is no locked screen and no store lock (a member cannot link products) *(D-701)*
- [x] **MCOMM-03**: The Comunidades list returns organization communities first in the admin's `position` then activity order, then member communities newest activity first, so a new member community never precedes an organization one (member communities carry the CHECK-backed sentinel `position = 1000000`, assumption A1); `PUT /v1/communities/order` covers organization communities only (a member community id in the body is `order_stale`) and a member community keeps its sentinel position after an admin reorder *(D-712)*
- [x] **MCOMM-04**: A member community projects `createdBy { membershipId, displayName, avatarAssetId }` and the per-viewer flags `viewer { isOwner, canPublish, canEdit, canCurate }`, never a user id; an organization community projects no creator; the list read carries the caller's `memberQuota { ownedActive, limit }` *(D-703)*
- [x] **MCOMM-05**: Each member may own at most N active communities (default 3, range 0 to 20) stored in `tenant_modules['social'].settings` and edited by `super_admin` in the platform panel; archived and removed ones do not count; over the limit the API answers `400 VALIDATION_FAILED { community: 'limit_reached' }` under a per-member advisory lock so a concurrent create or a reactivation cannot exceed it; 0 means members cannot create; lowering the limit never removes a community *(D-710)*
- [x] **MCOMM-06**: The creator edits name, description and cover, archives, reactivates, deletes an archived community and curates its highlights, reads their own archived communities, cannot link store products and cannot reorder; another member on the same ids gets `403 FORBIDDEN` *(D-713, D-89)*
- [x] **MCOMM-07**: When the creator of a member community is blocked by the admin or leaves the tenant, the community, its posts, highlights and stories leave every list and answer the bare 404 (the moderator included); unblocking restores them and nothing is deleted; a community whose creator the viewer blocked is absent from the viewer's lists and by-id read *(D-708, D-616)*
- [x] **MCOMM-08**: A post in a member community (stamped audience `'community'`) appears on that community's page only: it is absent from Início, Explorar and Reels "Todos" for every viewer (a follower of the creator, the creator and the moderator included) and carries no Administrador badge *(D-702)*
- [x] **MCOMM-09**: Reels lists the member communities' lanes after the organization's in list order; each lane lists only that community's ready videos; "Todos" never lists a member-community video *(D-702)*
- [x] **MCOMM-10**: A holder of `moderation.manage` archives or removes any member-created community and each action writes a `moderation_log` row (`community_archived` or `community_removed`, subject `community`) in the same transaction; the creator is not told; it works while `social` is off; this is the communities half of MODER-04 *(D-711, D-718)*
- [x] **MCOMM-11**: A holder of `moderation.manage` removes a single post inside a member community, with the `post_removed` log row in the same transaction while the post's author is live; the creator is not told *(planner assumption A3, separable)*
- [x] **MPUB-01**: The owner rule: an organization community accepts posts, stories and highlights from any `admin_tenant`; a member community only from its creator; anyone else gets `403 FORBIDDEN` from the API and no publish control in the web, and like and comment stay open *(D-706, refining roadmap criterion 3)*
- [x] **MPUB-02**: With `social` and the owning module effective, role `member` is composed `communities.community.create`, `communities.community.manage_own` and `stories.story.publish` (member-only by construction, no staff role holds them); ownership is tested in the statement (`created_by_user_id = ctx.userId`), never by role; `admin_tenant` keeps `communities.community.manage`; the organization-voice surfaces additionally require `content.publish` *(D-707, D-718, A2)*
- [x] **MPUB-03**: A creator publishes in their own community the member post (caption, photos, at most one video where the tenant allows it, a link with its preview; no PDF) under the `social` media limits; the post is born with `community_id` set and the stamped audience `'community'`; `member_no_community` no longer applies to an owner; a non-owner member naming a community gets `403` *(D-709)*
- [x] **MPUB-04**: The member lane is bounded by RESTRICTIVE RLS gates on `communities`, `stories`, `story_highlights`, `story_highlight_items` and `feed_posts` that refuse (42501) a forged kind, owner, audience or non-owner write, reading `social` from SQL (`app.social_enabled()`) rather than the 30 s flags cache, and `feed_posts_member_update_guard` becomes an allow-list of the columns an author may edit *(D-706, D-707, D-718)*
- [x] **MPUB-05**: With `social` off: member writes answer `403`; member communities, their posts and highlights stay readable; member stories leave Explorar while a story saved in a community highlight stays; the moderator's actions keep working; turning `social` on restores everything with no data change *(D-718)*
- [x] **MPUB-06**: The admin's community picker, story destination groups and "Destacar" catalog list organization communities only; an admin cannot publish or curate in a member community *(D-706)*
- [x] **MPUB-07**: The two-tenant isolation suite and pgTAP cover every new or changed route and policy (owner, non-owner, follower, non-follower, moderator, support, system lane, other tenant); migrations are expand-only and ship before the API, the story wire change (`authorUserId` null for non-authors) being the one release-order exception (web first); `pnpm db:generate` prints "No schema changes"; `docs/DEPLOY.md` "Ativar a Rede social" gains member stories and communities; the seed adds one member community and one member story for the isolation tenant *(Rollout)*
- [x] **MSTORY-01**: A member publishes a story (a photo, or a video where the tenant allows it, plus an optional caption) that lasts 24 hours under the member post limits; a member video must be `ready` before publish; the story is stamped `visibility = 'followers'` from the role, never from the body *(D-714, D-715)*
- [x] **MSTORY-02**: Início's strip, its grouped circle and Início highlights list organization stories only; a member story is never in them; `GET /v1/stories` without a scope answers organization stories only *(D-704, D-714)*
- [x] **MSTORY-03**: Explorar shows one circle per author: the member's own first ("+" when none), then unseen before seen, then recency; a member sees their followees; a moderator sees every member with a live story, cursor-paged 20 per page, with no follow state and no own circle; the circles open 05.2's grouped viewer with its seen state *(D-714, D-717)*
- [x] **MSTORY-04**: A member story, its likes and its comments are readable only by the author, the author's live followers, holders of `moderation.manage` and (D-716) anyone who sees a community whose highlight holds it; everyone else gets the bare 404; the gate is in the statement and in a restrictive RLS policy; the story wire never carries another member's user id (`author { membershipId, displayName, avatarUrl }`, assumption A7) *(D-705, D-716)*
- [x] **MSTORY-05**: Likes and comments on a member story behave as on an organization story for allowed readers (STORY-05); publishing a member story produces no notification (the `story.published` source skips non-organization stories); the author still gets the existing comment notice *(Discretion)*
- [x] **MSTORY-06**: A creator saves one of their own stories in a highlight of their own community (never another person's story); the story is readable by everyone who sees the community, also after 24 h and with `social` off; the publish and highlight screens say so before confirming *(D-716)*
- [x] **MSTORY-07**: The member media seam covers the purposes `story` and `cover`: the photo cap from `social.media`, member video for `post` and `story` only and only when enabled, member-owned assets only, the member video-minutes sub-budget counts story videos, and a story video lasts at most the lower of the member limit and 60 s (assumption A9) *(Discretion: media)*
- [x] **MSTORY-08**: A blocked or removed author's stories leave Explorar and answer 404; a story author the viewer blocked (`member_blocks`) is absent from the viewer's row *(D-708, D-616)*
- [x] **MSTORY-09**: A member deletes their own story; a holder of `moderation.manage` soft-deletes any member story with a `moderation_log` row (`story_removed`, subject `story`) in the same transaction; deleting an organization story is unchanged (no log row); the author is not told; this is the stories half of MODER-04 *(D-711, D-717)*

### Payments (access by payment gateway)

Added by Phase 09.1 planning (2026-10-20). Each tenant connects its own payment gateway (Kiwify first, behind a provider-neutral seam) and a signed webhook drives access: an access product lets an e-mail create an account and log in to that tenant (replacing the global `email_allowlist`), a late or canceled subscription cuts access without touching the membership, and a store product bought through the tenant's checkout becomes an order and an entitlement that a refund or chargeback takes away. Source: the 2026-10-20 discussion (D-485..D-509) and the Phase 09.1 UI-SPEC (UI-D-513..UI-D-532).

- [x] **PAY-01**: A gateway product id is mapped to exactly one tenant and one kind (access or store_product) in one mapping table, never a column on store_products; the pair (provider, external product id) is globally unique, and a second tenant that registers the same id is refused without naming the first tenant *(D-485, D-488)*
- [x] **PAY-02**: Every gateway is reached through one provider-neutral seam (verify the signature over the received request, normalise into a gateway-neutral event); no table, column, queue, job, contract, log field or member-facing string outside the adapter file and its route segment carries a gateway brand name, enforced by a grep test; the adapter is resolved per integration row, never from the environment *(D-486)*
- [x] **PAY-03**: POST /v1/webhooks/{provider}/{integrationId} answers an unknown or disabled integration 404 before any signature work, a missing or wrong signature 403 with nothing stored, and a correctly signed delivery 200 without waiting for the state change; it records the delivery once and a duplicate delivery of the same body enqueues no second state change; GET and HEAD answer 200 *(D-486)*
- [x] **PAY-04**: A tenant's webhook token is stored encrypted at rest, can be replaced but is never returned by any API answer, and never appears in a log line, an error message or a rendered page *(D-486)*
- [x] **PAY-05**: access_grants holds one access per tenant and normalised e-mail (lower-cased, trimmed) with source (manual or gateway), status, validity and the gateway's order or subscription reference; rows of email_allowlist migrate as manual accesses per tenant where the e-mail has a live membership, and after this phase no source, test helper or seed reads or writes email_allowlist *(D-487)*
- [x] **PAY-06**: The effective access state of an e-mail in a tenant is computed in one SQL function: a manual block if one exists, otherwise the gateway's state (active when any gateway access is active, inactive when every gateway access is inactive), otherwise a manual release, otherwise none *(D-489)*
- [x] **PAY-07**: A paid access-product event whose e-mail has no account yet still creates the access keyed by e-mail; a store-product event whose e-mail matches no live membership of the tenant is kept as an event in state no_membership with nothing granted, never dropped and never matched by guessing *(D-490)*
- [x] **PAY-08**: Exigir assinatura para entrar can be turned on by admin_tenant only while the integration is connected and at least one access product is mapped; while it is off, or the payments module is off, sign-up, join and every authenticated request behave exactly as before this phase *(D-491)*
- [x] **PAY-09**: admin_tenant, support_tenant and platform admins never depend on an access record; the first admin invited to a new tenant can create the account and log in with no subscription, and creating or accepting an invite writes a manual access for the invited e-mail (listed and revocable) *(D-492)*
- [x] **PAY-10**: When the gate is on and an e-mail has no usable access in the host's tenant, sign-up, login and the join screen answer the same sentence with an Assinar link only when the tenant registered a checkout link of an access product, and no answer names another community *(D-493, D-302)*
- [x] **PAY-11**: A tenant can map several access products and an e-mail passes the gate while any one of its gateway accesses is active *(D-494)*
- [x] **PAY-12**: The token hook and the before_user_created hook answer only whether this e-mail has any usable access anywhere (an active access in any tenant, a staff membership, a membership in a tenant whose gate is off, a platform admin; the creation hook passes only an e-mail with an active access, because a first admin's invite writes a manual access before the invite mail is sent) in indexed lookups with 4xx errors only; the per-tenant decision is made in signupMember, joinTenant, the first-admin and invite paths and requireAuth *(D-495)*
- [x] **PAY-13**: On a late, canceled, refunded or charged-back subscription event the member's next API request is refused, and on the next approved or renewed event it succeeds again with no admin action, while the membership row, profile and content stay unchanged *(D-496)*
- [x] **PAY-14**: requireAuth answers a cut member with a new error code SUBSCRIPTION_PENDING (the identifier is confirmed by the one-way checkpoint of Phase 09.1 plan 02; added to ERROR_CODES, with the tenant name in details), a sibling of MEMBERSHIP_BLOCKED, and memberships.status is never changed by a payment cut; the cut check is part of the same single membership lookup of the request *(D-497)*
- [x] **PAY-15**: The assinatura-pendente screen shows the tenant brand, the title, Regularizar (only for a stored https checkout link fetched from the API, never from the URL), Verificar de novo and Sair, and does not clear the session; an endpoint that stays reachable while the member is cut returns the tenant name and the checkout link *(D-497, D-499)*
- [x] **PAY-16**: A cut member keeps all content, appears in the admin members list with an Assinatura pendente badge and a filter, is excluded from the dashboard active-member count and receives no push; a member who is both manually blocked and cut shows Bloqueado only *(D-498, D-489)*
- [x] **PAY-17**: When a member is cut the membership's push subscriptions are deleted and the open app is nudged over the existing Realtime user topic (event membership.access_cut), and the Supabase session is not revoked *(D-499)*
- [x] **PAY-18**: A cut or a return creates no notification for the admin and no message of its own to the buyer; the only admin-side surface is the members list *(D-500)*
- [x] **PAY-19**: A payments module exists as its own package, off by default and absent from the default module list of a new tenant, switched per tenant by super_admin and configured by admin_tenant through a composed payments.manage permission; with the module off the gate is open and the store keeps its simulated purchase *(D-501)*
- [x] **PAY-20**: Access products are created, edited and removed on the Pagamentos screen with a name, a gateway product id and an optional https checkout link, and a store product carries its gateway product id and checkout link in the product form (saved by a separate call after the store save); a link without an id is refused and removing the last access product while the gate is on is refused *(D-502)*
- [x] **PAY-21**: The Eventos tab lists the latest 50 events of the tenant with a neutral type, state (applied, no account, unknown product, ignored), received time and effect, never shows a payload, and offers Liberar manualmente only on a store-product event in state no account, which uses the existing store grant *(D-503, D-490)* *(extended by Phase 10.1: ticket deliveries, TICK-19)*
- [x] **PAY-22**: The Acessos tab lists one row per e-mail with source, state and validity, searchable by e-mail, and lets admin_tenant release an e-mail before it has an account, block, unblock and remove a manual release, and never remove a gateway row by hand *(D-504)*
- [x] **PAY-23**: A refund or chargeback revokes the buyer's store entitlement and marks the order revoked; for a subscription product a late or canceled event revokes it and a later paid event restores it with a new order; the member can buy again *(D-505, D-359)*
- [x] **PAY-24**: With a connected gateway, Comprar opens the tenant's checkout link and creates nothing locally; the order and entitlement exist only after the signed webhook arrives, and the member then receives the in-app Compra confirmada notification *(D-506)*
- [x] **PAY-25**: A gateway order stores the amount the gateway reports as charged, in BRL cents, in store_orders.amount_cents (an event in another currency is ignored), and the Financeiro dashboard sums it unchanged *(D-507)*
- [x] **PAY-26**: For a tenant with a connected gateway the simulated purchase function refuses at the database (not only in the UI), a product without a checkout link shows Indisponível, the product form warns sem link de pagamento, and a tenant with no gateway keeps the simulated purchase unchanged *(D-508)*
- [x] **PAY-27**: The webhook creates and revokes orders and entitlements only through definer functions that take the tenant and membership as arguments and are executable by service_role alone; no tenant-lane write policy is added to store_orders or store_entitlements; store_orders.provider accepts the gateway name and provider_ref holds the gateway's order id *(D-509)*
- [x] **PAY-28**: Enabling the production Auth hooks locks out no existing account while every tenant is ungated, a deploy workflow guard fails when a remotes table lacks explicit hook blocks, and the rollout order is documented in docs/DEPLOY.md *(D-495)*
- [x] **PAY-29**: Every new table has RLS on and a pgTAP cross-tenant negative test, and a webhook signed with tenant A's token can only read mappings and write grants of tenant A, even when the payload names a product mapped by tenant B *(D-488)*
- [x] **PAY-30**: Delivering the same event twice changes nothing the second time; a refund or chargeback of a one-off order is never undone by a late approved for that order; and an out-of-order subscription event settles on the state its payload reports (arrival order wins) *(D-496, D-505)*
- [x] **PAY-31**: Turning the gate on shows how many current members (staff and manually blocked e-mails excluded) have no usable access and, when the admin keeps the release box checked (the default), writes a manual release for them in the same transaction and reports the number released by the server; a cleared box releases nobody *(D-491, UI-D-516)*
- [x] **PAY-32**: The platform panel shows a Pagamentos module row that requires nothing and asks for confirmation before disabling it for a tenant *(D-501, UI-D-527)*
- [x] **PAY-33**: Every one of the ten Kiwify triggers is accepted and recorded; the ones that change access or orders map to a neutral effect, and the four that do not (boleto, pix, abandoned cart, refused purchase) are recorded as ignored with no state change, and every other payload shape is recorded as ignored without failing the delivery *(D-486)*
- [x] **PAY-34**: When the webhook creates the order of a product the member has open, the product page refreshes into its owned state without a reload, through the existing Realtime user signal *(D-506, UI-D-525)*

### Event tickets (paid events through the payment gateway)

Phase 10.1 lets a tenant sell an event through its payment gateway: `admin_tenant` links a gateway product (not a store product) to an event, the signed webhook of Phase 09.1 confirms the presence of the buyer only after an approved purchase, a refund or chargeback removes it, the doors (online `Entrar`, venue code) close to members without a presence, and the admin can release a courtesy (D-740..D-760, UI-D-740..UI-D-766).

- [x] **TICK-01**: `payment_products` accepts a third kind `event` whose target is an event of the same tenant (composite foreign key), at most one mapping per event, the pair (provider, external product id) stays globally unique and a taken id answers `gateway_product_taken` *(D-740, D-744, D-745)*
- [x] **TICK-02**: The event form saves the gateway product code and the purchase link only together (both required, the link `https:`), plus an optional reference price in integer cents, the price riding the whole-event PUT as an `.optional()` key and the mapping written by a second call after the event save *(D-744, D-755)*
- [x] **TICK-03**: Linking a product requires the `payments` module on; with the module off or the gateway disconnected a linked event answers sale-unavailable to every member without a presence, held presences stay and nothing falls back to the instant `Vou` *(D-746)*
- [x] **TICK-04**: Once an event holds at least one paid presence, changing or removing its product is refused `409 ticket_locked`, serialised against concurrent grants; without paid presences the admin changes or removes it freely and removal returns the event to the instant `Vou` An event that holds paid presences can still be deleted (the soft delete): its mapping stays so a later refund still finds the presence, and an event with no paid presence releases the mapping when deleted (D-760). *(D-747)*
- [x] **TICK-05**: Presences that exist when the product is linked stay, are not charged and read `Anterior ao ingresso`; only answers given after the link pay *(D-748)*
- [x] **TICK-06**: In a paid event a member's own `going` is refused `409 payment_required` by the API and by the database (guard trigger and member-lane policies), a member cannot write the origin or order columns, and a holder repeating `Vou` is answered unchanged *(D-741)*
- [x] **TICK-07**: An approved purchase of the event's product, matched by tenant, provider and product id and by the buyer's e-mail equal to a live member of the tenant, creates exactly one `going` presence with origin `ticket` and the gateway order reference; a replay or a second order by the same member changes nothing *(D-740, D-741, D-749)*
- [x] **TICK-08**: A delivery whose e-mail matches no live member is kept as `sem conta` (final, nothing waits for an account) and `Liberar manualmente` on it creates a paid presence An account whose e-mail is not confirmed is never auto-confirmed by a payment: the delivery is kept as `sem conta` the same way (D-759). *(D-749)*
- [x] **TICK-09**: An approved payment confirms while the event is active and not ended, even after `starts_at`; after `ends_at`, or on a cancelled or removed event, nothing is confirmed and the delivery shows `evento encerrado` or `evento cancelado` *(D-750)*
- [x] **TICK-10**: An approved payment at a full event confirms anyway and is flagged `acima do limite`; a member's own `Vou` over capacity is still refused and members see `Esgotado` when `going + checked_in` reaches `capacity` *(D-751)*
- [x] **TICK-11**: A refund or chargeback removes the going presence and frees the seat, found by tenant, provider and order reference without a member; a checked-in row stays flagged refunded; a late approval for an order already refunded is stale *(D-752)*
- [x] **TICK-12**: Subscription-type deliveries (`renewed`, `late`, `canceled`) on an event product are recorded and change no presence *(D-757)*
- [x] **TICK-13**: In a paid event the online `Entrar` and the venue-code check-in accept only a member who already holds a presence and refuse anyone else with a stable code before any code guess is counted; for an event with no product both stay as they are, walk-ins included *(D-742)*
- [x] **TICK-14**: The admin releases a presence without payment to any live member of the tenant (origin `courtesy`) until `ends_at`, over capacity if need be, never on a cancelled or ended event, and can remove a courtesy presence but never a paid one by hand *(D-743)*
- [x] **TICK-15**: A member without a presence in a paid event sees the `Pago` badge, the optional price and a single `Comprar ingresso` link to the stored purchase link with the states `Esgotado`, `Vendas encerradas`, `Venda indisponível` and `Presença confirmada`, and a confirmed member has no `Não vou` *(D-753, D-754, D-755)*
- [x] **TICK-16**: Members read the purchase link only through a tenant-pinned definer that answers an `https:` URL or nothing; `payment_products` stays admin-only *(D-753, D-508)*
- [x] **TICK-17**: A webhook-confirmed presence emits an in-app notification and a push `Presença confirmada em {evento}` after commit, the open event page refreshes through the existing Realtime user signal, and the 24 h and 1 h reminders reach the payer unchanged *(D-756)*
- [x] **TICK-18**: `Participantes` marks each presence `Pago`, `Cortesia`, `Anterior ao ingresso`, `Reembolsado` and `Acima do limite` while the confirmed count keeps meaning `going + checked_in` *(D-758, D-751, D-219)*
- [x] **TICK-19**: The Pagamentos `Eventos recentes` lists ticket deliveries with the neutral type, an `Ingresso · {evento}` product line and the effects `confirmada`, `acima do limite`, `removida`, `mantida`, `sem efeito`, `sem conta`, `evento encerrado`, `evento cancelado` *(D-758, D-749, D-750)*
- [x] **TICK-20**: No gateway brand name appears outside the adapter in any new column, function, route, log field, catalog key or test fixture string *(D-740)*
- [x] **TICK-21**: Every changed or added table, column, policy, function and route carries a cross-tenant negative (pgTAP and integration); a webhook signed with tenant A's token that names tenant B's event product writes nothing in B *(PAY-29 extended)*
- [x] **TICK-22**: The release is expand-only and ordered migrations (every tenant database), web, API; the running API keeps working on the migrated database and every new response key is `.optional()` *(D-741, D-755)*
- [x] **TICK-23**: The new refusal codes (`payment_required`, `ticket_locked`, `ticket_required`) are published as stable strings in the contracts the native app reads *(D-741)*
- [ ] **TICK-24**: The first real purchase of a real gateway product confirms a real presence and its refund removes it (owner proof, recorded in the ledger; the product id format is unproven) *(D-740, D-752)*

### Event ticket opening (Em breve and the countdown)

Phase 10.2 lets a paid event carry an optional registration-opening date: before it the member sees `Em breve` and a live countdown and cannot buy (the API returns no purchase link), at the opening the page swaps to the buy button by itself, a payment that arrives early still confirms and is marked for the admin, and a presence holder sees a live countdown to the event; free events do not change (D-780..D-794, UI-D-780..UI-D-796).

- [x] **OPEN-01**: `events` gains a nullable opening instant, added expand-only, with a CHECK that it sorts strictly before `starts_at`; every existing event has none and behaves as before *(D-781)*
- [x] **OPEN-02**: The opening exists only for a paid event: the list, next, detail and edit reads carry it only when the event has a linked gateway product, and a free event's payloads keep today's exact key set *(D-780)*
- [x] **OPEN-03**: The admin sets the opening as a wall-clock date and time in the tenant's time zone on create and on edit, converted to UTC in SQL like the start; an omitted key keeps the stored value, an explicit null clears it, and an identical body writes nothing *(D-792, D-781)*
- [x] **OPEN-04**: An opening at or after the event's start is refused `400 opening_after_start` by the input schema and by the database CHECK; a date already in the past is accepted and simply means open *(D-780, Claude's Discretion)*
- [x] **OPEN-05**: `app.event_checkout_url` returns null before the opening by the database clock and the event detail carries no `checkoutUrl` before it; at and after the opening, and for an event with no opening, it answers as today *(D-789)*
- [x] **OPEN-06**: Paid events carry `registrationOpensAt` and `serverNow` (the database instant of the deciding transaction) as `.optional()` keys on the strict event contracts; an answer without `serverNow` draws no count and never falls back to the device clock *(D-788)*
- [x] **OPEN-07**: The card and the hero show `Em breve` in place of `Pago` while the sale is closed, only to a viewer without a presence and never on a cancelled or ended event *(D-784)*
- [x] **OPEN-08**: The card shows a short live countdown with the reference price kept; the page replaces the buy zone with three count blocks, the exact opening date and time, the tenant time zone and the reference price *(D-785, D-786)*
- [x] **OPEN-09**: The countdown floors to whole minutes, drops every zero unit and reads `Menos de 1 min` in the last minute, through one pure formatter shared by the card, the page, the hero and `Meus eventos` *(D-787)*
- [x] **OPEN-10**: At zero the page swaps to the buy zone by itself with no reload: the count runs from the server seed, and the buy link appears only when the re-read answers it *(D-788, D-789)*
- [x] **OPEN-11**: The buy zone follows one precedence (cancelled, ended, under way, sale unavailable, `Em breve`, sold out, buy) and a member who holds a presence is never in `Em breve` *(Claude's Discretion, D-746, D-790)*
- [x] **OPEN-12**: A payment that arrives before the opening confirms the presence exactly like any other: the grant definer has no opening check *(D-782)*
- [x] **OPEN-13**: Every grant write path records the instant the ticket was confirmed, and "paid before the opening" is derived from that instant and the opening, which is stable because the opening is locked once a paid presence exists *(D-791, D-783)*
- [x] **OPEN-14**: `Participantes` marks `Antes da abertura` next to `Pago` on a paid-origin presence only, never on a courtesy or a before-the-ticket presence, and only for the admin *(D-791)*
- [x] **OPEN-15**: A ticket delivery in Pagamentos `Eventos recentes` carries the same marker, and no notification, push or bell row is added for an early payment or for the opening *(D-791)*
- [x] **OPEN-16**: Once an event has a paid presence (origin `ticket`) the opening cannot change: the database refuses it for every writer and the API answers `409 opening_locked`; a courtesy and a before-the-ticket presence do not lock it and a fully refunded sale lifts the lock *(D-783)*
- [x] **OPEN-17**: The form shows the opening read-only with `N ingressos vendidos` when it is locked, and a stale tab that hits the lock re-reads the section as locked *(D-794, D-783)*
- [x] **OPEN-18**: The `Ingresso` section holds the field `Abertura das inscrições` (date and time, clear button, helpers and inline errors) only while `Cobrar ingresso` is on, right below the reference price *(D-792)*
- [x] **OPEN-19**: Turning `Cobrar ingresso` off clears the opening in the same transaction as the removal of the product link, the form warns before saving, and turning the ticket on again starts with an empty field *(D-793)*
- [x] **OPEN-20**: A presence holder of a paid event sees a live countdown to the event on the event page and on the `Meus eventos` cards, handing over to `Acontecendo agora` at the start; a free event keeps `Faltam N dias` *(D-790)*
- [x] **OPEN-21**: The live counter uses no `setInterval`, arms one timeout per instance, stops while the tab is hidden, re-seeds after more than 60 s hidden, reads the device clock in one place only and announces nothing per minute *(D-788, Claude's Discretion)*
- [x] **OPEN-22**: The refusal codes `opening_locked` and `opening_after_start` are published as stable strings in the closed `EVENT_ISSUES` list and pinned by a contract test *(D-783)*
- [x] **OPEN-23**: Every changed or added definer, trigger, column and read carries a cross-tenant negative (pgTAP and integration): a payment, a read or an update of tenant A can never touch the opening, the mark or the link of tenant B *(TICK-21 extended)*
- [x] **OPEN-24**: The release is expand-only and ordered (migrations on every tenant database, then web, then API); the previous API revision keeps working on the migrated database and every new response key is `.optional()` *(D-781, D-788)*
- [x] **OPEN-25**: No gateway brand name appears in any new column, function, route, catalog key or fixture, and every user-visible string is pt-BR in the host catalogs *(TICK-20 extended)*
- [ ] **OPEN-26**: An approved payment for an event whose opening is still in the future confirms the presence through the real webhook path and the apply job (owner proof on a real gateway, recorded in the ledger) *(D-782)*
- [ ] **OPEN-27**: The swap at the opening and the countdown are proved on a real phone at 320 and 390 px with a wrong device clock, including how a screen reader speaks the counter (owner proof, recorded in the ledger) *(D-788)*

### Support cases (chamados)

Phase 12.4 turns the member's one support thread into a numbered case with a state, an owner, a subject, a category and a priority: the team takes, answers, resolves and closes it, the member sees its number and state and a list of past cases, the existing conversations become cases, and the owner's Atendimento panel reads per case (D-800..D-815, UI-D-816..UI-D-835). `kind = 'direct'` and `'group'` conversations are not touched.

- [x] **CASE-01**: A support conversation is a case: `chat_conversations` of kind `support` gains a number, a state, an owner, a category, a priority and the resolve and close instants, all added expand-only; `direct` and `group` rows keep every case column null; a per-tenant counter table and an append-only case-events table are added, each with RLS and a tenant-first index *(D-800, D-810, D-804)*
- [x] **CASE-02**: The case number is sequential per tenant starting at 1, assigned by the database only to rows that exist (a skipped `on conflict do nothing` insert consumes none), gapless under rollback, distinct under 20 concurrent opens in one tenant, shown as `#N` and never used as a lookup key *(D-804, UI-D-816)*
- [x] **CASE-03**: A member has at most one active case: a partial unique index on (tenant, member) where the kind is support and the state is not closed replaces the one-per-member index; 20 concurrent first messages create exactly one case, and a message after `Fechado` opens a new case with a new number while the old one stays as history *(D-801, D-802)*
- [x] **CASE-04**: A case is `Aberto`, `Em atendimento`, `Resolvido` or `Fechado` (stored as `open`, `in_progress`, `resolved`, `closed`); CHECK constraints make a case with no owner `Aberto`, an owned open case `Em atendimento`, and tie the resolve and close instants to their states *(D-805, D-806)*
- [x] **CASE-05**: The database enforces the transition table (take, assign, resolve, close, reopen, edit, and the three automatic moves); an illegal move, a stale expected state and any message on a `Fechado` case are refused with stable codes, for every writer *(D-805, D-801, UI-D-817, UI-D-827)*
- [x] **CASE-06**: A member message on a `Resolvido` case moves it to `Aberto` in the same case, clears the owner, records a `reopened` event and notifies the team; a member message on a `Fechado` case never touches it and opens a new case, including when the close races the message *(D-805, D-809, A-UI-9)*
- [x] **CASE-07**: Any `chat.support` holder may reply to any case; a reply to an unowned `Aberto` case takes it for the replier (`Em atendimento`) in the same transaction, a reply to an owned case or to a `Resolvido` case changes neither owner nor state *(D-806, A-UI-1, UI-D-828)*
- [x] **CASE-08**: Any staff member takes a case for themselves (a take-over of another person's case needs the expected owner); only the `chat.support.assign` holder (`admin_tenant`) assigns, only to a live staff member of the same tenant; the permission is declared in the chat manifest and re-enforced by the database role literal, pinned by the drift test *(D-806, UI-D-826)*
- [x] **CASE-09**: The team resolves from `Aberto` or `Em atendimento`, closes from any state, and reopens `Resolvido` only (to `Aberto` with no owner, the member not told); resolve and close mark the case read for the team; every action carries the state the screen showed and a stale action answers `409 case_stale` with the case unchanged *(D-805, D-807, UI-D-827, UI-D-830)*
- [x] **CASE-10**: The member sets the category (five fixed codes, `Outro` default) and an optional subject (80 code points) only on the message that opens the case; the priority is born `Normal` and unreachable to the member; staff edit category, subject and priority of a case that is not `Fechado`; unknown or forbidden keys are `400` and write nothing *(D-811, D-812)*
- [x] **CASE-11**: A case without a typed subject shows the start of its first message, one line cut on a word at 80 characters with `…` only when it cut; a migrated case has no stored subject and shows the same fallback *(D-812, D-814, UI-D-819)*
- [x] **CASE-12**: Every step (opened, taken, assigned, resolved, closed, reopened, a field changed) is an append-only, tenant-scoped row with actor, instant and states; the automatic close has no actor; no lane can update or delete it; only staff read it; a member never does *(D-810, UI-D-829, UI-D-835)*
- [x] **CASE-13**: A case that stayed `Resolvido` for 7 days (fixed in code) is closed by the hourly worker sweep, idempotently, skipping a row a member message is changing, with a history row with no actor and a live signal, never a notice, for every tenant of the project and only through its own tenant's rows *(D-807, D-808)*
- [x] **CASE-14**: The member's thread read answers the active case (null when none, which shows the opener) and whether any case exists; "Meus chamados" answers the current case and the closed ones newest first, 20 per page by keyset, own cases only; a closed case opens read-only and a foreign id is the bare 404 *(D-803, UI-D-818, UI-D-821)*
- [x] **CASE-15**: The first-message route returns the case (id, number, whether it opened or reopened it) as optional keys; every existing response shape of the chat routes is unchanged and every new key is `.optional()` *(D-812, UI-D-820)*
- [ ] **CASE-16**: The team's inbox has the tabs `Em aberto` (default), `Resolvidos`, `Fechados` and the filters owner, priority and "Aguardando resposta", sorted by latest activity with a stable keyset, rows carrying the case facts and the list of legal actions; a roster route answers live staff names only *(D-805, D-806, D-809, UI-D-823, UI-D-824, UI-D-826)*
- [x] **CASE-17**: The staff numeric badge counts active cases whose last message is the member's and unread by the team, whoever owns them; the member's dot counts only cases that are not `Fechado`; the push badge follows both; the awaiting filter equals the badge when no owner or priority filter is on *(D-809, D-237, D-238, UI-D-823)*
- [x] **CASE-18**: Every action and the auto-close publish an ids-only `chat.case` signal on the conversation and the support-inbox topics (payload keys pinned), and the web refetches the case header on `chat.message` and `chat.case` without moving scroll or focus *(UI-D-830, D-240)*
- [x] **CASE-19**: Resolving a case writes one bell row "Seu chamado #N foi resolvido" and sends a push to the member, with facts `{ caseId, number }` only; closing notifies nobody; a case reopened before the worker ran notifies nobody; the kind has a renderer, a catalog entry and a link to the case *(D-808, UI-D-822)*
- [x] **CASE-20**: The team is pushed (no bell row) for a new case, a case reopened by the member, a case assigned to them, and a member message (owner only when the case has a live owner, every live staff member otherwise), each with its pt-BR copy cut on a word at 100 characters and one device tag per case *(D-809, UI-D-822)*
- [x] **CASE-21**: Every existing support conversation becomes the case of its member keeping its id, messages and participant rows, numbered per tenant by first-message date (ties by id), `Aberto` when the last message is the member's and unread by the team and `Fechado` otherwise, category `Outro`, priority `Normal`, no subject, with the counter set to the tenant maximum; the e2e seed conversation stays a valid case; the backfill is re-runnable *(D-814)*
- [x] **CASE-22**: The owner's Atendimento counts per case: awaiting active cases, first response per case, cases opened per week, cases answered per staff member (names only), and "Atendimentos por assunto" by category over 30 days (counts only); the overview alert and the member detail line read the same rules; the builder payload version is 9 and an older snapshot still parses *(D-813, D-815, UI-D-831, EP-43)*
- [x] **CASE-23**: Every new or changed table, column, policy, definer, trigger, route, signal, notification source and sweep carries a cross-tenant negative with a positive control (pgTAP and integration); staff of tenant A can never read, take, assign, edit, resolve or close a case of tenant B, and a member never reads another member's case, number or history *(D-810, TICK-21 extended)*
- [x] **CASE-24**: Every new schema is `.strict()`; the new refusal codes (`case_stale`, `case_closed`, `transition_not_allowed`, `assignee_invalid`, `subject_too_long`, `case_nothing_to_edit`) join the closed `CHAT_ISSUES` list and are pinned by a contract test; `chat.support.assign` is published with the other chat permissions; the module README lists the new events, permission and sweep function *(D-806, MOD-05)*
- [x] **CASE-25**: Direct and group conversations keep every rule they have today: no number, state, counter row, event or sweep ever touches them, proved by a test that inserts one beside a case *(D-800)*
- [x] **CASE-26**: The release is expand-only and ordered (migrations on every tenant database, then web, then API and worker from a rebuilt image); the one allowed destructive statement is the replacement of the one-per-member index; the previous API revision's failing window is named in `docs/DEPLOY.md` and the ledger *(D-814, D-802)*
- [x] **CASE-27**: Every user-visible string is pt-BR in the host catalogs or the chat server copy file, the words "ticket", "protocolo", "SLA", "atendente" and (on a member screen) "prioridade" appear nowhere, and `scripts/check-ui-literals.sh` passes *(UI-D-816, UI-D-834)*
- [ ] **CASE-28**: The first real walk of a case on a phone against a homolog or production tenant (open, answer, take, resolve with the bell and a real push, reopen by reply, close, open a new case) is proved by the owner and recorded in the ledger *(D-801..D-808)*
- [ ] **CASE-29**: After the migration reaches a hosted project the owner reads the per-state counts, the number range per tenant and the release-day experience of a member with a migrated case, and records them in the ledger; the 7-day close is observed on a case whose `resolved_at` is set back by hand on homolog *(D-814, D-807)*

### Voice messages

**Message model**

- [x] **VOICE-01**: A chat message is either text or one recording: `chat_messages.body` becomes nullable and a CHECK requires exactly one of `body` (1 to 2000 characters after trim) or `media_asset_id` with `voice_seconds` between 1 and 300; a row with both or neither is refused for every writer *(D-846)*
- [x] **VOICE-02**: A recording is referenced by an expand-only FK to `media_assets` and its server-verified duration is copied on the message; an asset can back at most one message (unique per tenant), so a repeated send of the same take answers the stored message and never makes a second one *(D-846, D-857)*
- [x] **VOICE-03**: The message INSERT policy accepts a recording only when the asset is the author's own, in the author's tenant, `audio` kind and `voice` purpose, `ready`, not deleted, and its `duration_seconds` equals the message's `voice_seconds`; a foreign, processing, deleted, non-audio or other member's asset is refused *(D-858, T-voice)*
- [x] **VOICE-04**: Existing text rows, the text send routes and their contracts are unchanged; every new response key is optional and absent on a text row, `body` stays a string on the wire (empty for a recording), and the previous API keeps working between the migrations and the deploy *(D-846, CASE-24 rule)*
- [x] **VOICE-05**: The case transitions, the gapless `seq` and the Realtime ids-only signal behave identically for a recording: a recording reopens a `Resolvido` case, opens a new case after `Fechado`, can be the first message of a case, and no trigger reads a body *(D-861)*
- [x] **VOICE-06**: Direct and group conversations accept a recording through the same message model and policy, with no change in this phase to their screens *(D-847)*

**Recording**

- [x] **VOICE-07**: The microphone shares the send button's slot (mic when the field is empty after trim, send otherwise), is drawn on the server render and withdrawn after mount when the browser has no recording API, and never appears where the composer is replaced by a read-only strip *(D-851, UI-D-841)*
- [x] **VOICE-08**: The microphone permission is requested only at the tap on the microphone; a refused, absent or busy microphone shows the specified sentence, keeps the text composer working and keeps the mic tappable *(D-852, UI-D-842)*
- [x] **VOICE-09**: While recording, the composer shows trash, the pill (dot, "Gravando", elapsed `m:ss`) and send; one tap on send stops and sends; the trash discards at once; the take is kept in memory only *(D-849, UI-D-843)*
- [x] **VOICE-10**: At 4:30 the notice appears; at 300 seconds, measured from the recorder's own start and also checked on each data event, the recording stops by itself and nothing is sent until the member chooses send or discard *(D-850, D-848)*
- [x] **VOICE-11**: A recording under 1 second is discarded with the specified notice; an interrupted recording (track `ended`, a sustained `mute`, or a recorder error) of 1 second or more is kept for send or discard *(D-848, UI-D-844, UI-D-845)*
- [x] **VOICE-12**: Every exit (send, discard, too short, interruption, leaving the screen, the composer being replaced) stops every audio track; starting a recording pauses any playing voice message *(UI-D-845)*

**Sending, upload, normalization**

- [x] **VOICE-13**: `audio` is a media kind and `voice` a media purpose with mimes `audio/webm`, `audio/mp4`, `audio/ogg` (parameters stripped by the client), a 6 MiB cap (one PUT) and a 300-second duration declared in `MEDIA_LIMITS`; the private bucket allow-list is exactly the contract union *(D-848)*
- [x] **VOICE-14**: Starting a `voice` upload requires `chat.support.contact` or `chat.support` for the caller in a tenant with chat on; any other caller gets 403, with no new permission *(D-847)*
- [x] **VOICE-15**: Completing a voice upload checks the object's size, its content type and the 16-byte signature the declared mime demands (EBML at 0, `ftyp` at 4, `OggS` at 0), then leaves the asset `processing` and enqueues the existing derive job; a mismatch removes the object and marks the row `rejected` *(D-848)*
- [x] **VOICE-16**: The worker normalizes every voice upload to one mono AAC `audio/mp4` file with the index at the front, overwrites the object, records `mime`, `bytes`, `duration_seconds` from the output and marks the asset `ready`; an undecodable file or one with no audio stream is `rejected` with `transcode_failed` and its object removed *(D-848)*
- [x] **VOICE-17**: A recording whose measured duration exceeds 301 seconds is `rejected` with `duration_too_long`; the stored duration is the rounded measured value clamped to 1..300 *(D-848)*
- [x] **VOICE-18**: The member and the staff each send a recording through a new route (`POST /v1/chat/support/voice-messages`, `POST /v1/chat/conversations/{id}/voice-messages`) with the same guard chain, refusals and order as text (blocked, removed, not a participant, closed case); an asset still `pending` or `processing` answers a retriable `voice_not_ready`, any unusable asset answers one `voice_invalid`; the closed `CHAT_ISSUES` list and its contract test gain these codes *(D-862)*

**Playback**

- [x] **VOICE-19**: A voice bubble draws from the stored duration and makes no media request until the first tap; the first tap assigns the same-origin media path to the audio element inside the tap handler *(D-853, UI-D-849)*
- [x] **VOICE-20**: The player offers play/pause, a draggable bar whose maximum is the stored duration, the elapsed and total time and the 1x, 1.5x, 2x speed cycle (per player, not stored); only one player plays at a time and the paused one keeps its position *(D-853, D-854, UI-D-849, UI-D-850)*
- [x] **VOICE-21**: A failed or expired link shows the error state and a tap fetches a fresh link and resumes from the same position; a format the browser cannot decode (element error code 4) shows the "unsupported" sentence *(UI-D-849)*
- [x] **VOICE-22**: The service worker never handles audio or video requests, so Range requests reach the network untouched *(Pitfall 2)*
- [x] **VOICE-23**: The optimistic voice bubble uses the player's geometry, shows upload progress then "Enviando…" through normalization, keeps the take for "Tentar novamente" and "Descartar" on a retriable failure, offers only "Descartar" on a permanent refusal without naming a quota or limit, and posts takes in tap order *(UI-D-846, UI-D-847)*

**Access and quota**

- [x] **VOICE-24**: `GET /v1/media/{id}/original` for a voice asset answers 302 only to its uploader and to users who can read the message through the chat policies (the member, the tenant's staff for a support conversation, the participants of a direct or group one); a same-tenant non-participant and another tenant's user get the same bare 404 as a miss *(D-858)*
- [x] **VOICE-25**: The gate is a kernel-declared seam with a chat-owned body built over the chat RLS, asked by the same one-read `serveVariant('original')` gate; non-voice assets are unaffected *(D-858)*
- [x] **VOICE-26**: A voice recording counts in the tenant ceiling and the member share through the existing byte sums with no separate budget; `DELETE /v1/media/{id}` is refused for a voice asset and the admin media list excludes voice assets *(D-857, D-859)*
- [x] **VOICE-27**: An unreferenced voice asset older than 24 hours is soft-deleted by a chat sweep function run by the existing hourly sweeper, only within its own tenant, executable by the service role only, idempotent; no new queue or job name exists *(D-856, D-844)*
- [x] **VOICE-37**: When a member's account is anonymised or deleted, every voice recording that member sent is removed: the media asset is soft-deleted and its storage object is purged, and the message stays in the thread as a bubble that reads "Mensagem de voz apagada" with no player, no media request and no duration; text messages keep today's behaviour; the change keeps `app.account_anonymise` identical in every other respect *(D-868, Igor 2026-11-17)*

**Previews and push**

- [x] **VOICE-28**: Wherever a message's text is a preview (inbox row, "Meus chamados" card), a voice message carries its stored duration as an optional `voiceSeconds` and the host renders "Mensagem de voz · m:ss" with a microphone glyph *(D-860, UI-D-853)*
- [x] **VOICE-29**: The push to the team (new case, reopened case, new message) and to the member (staff reply) carries "Mensagem de voz · m:ss" in the slot where a preview goes, built by the server copy file and cut by the existing 100-grapheme rule; no bell row is added *(D-860)*
- [x] **VOICE-30**: A case whose first message is a recording and has no typed subject is labelled "Mensagem de voz" (no duration) in the bar, card, inbox row and details *(D-861)*

**Cases**

- [x] **VOICE-31**: The recording's first send opens the case with the chosen category and typed subject exactly as text does, and a failed first send keeps the opener's chip and subject *(D-861, UI-D-852)*
- [x] **VOICE-32**: A staff voice reply takes an unowned `Aberto` case and does not reopen a `Resolvido` one, as text does *(D-806, UI-D-852)*

**Native shell text**

- [x] **VOICE-33**: The microphone permission text of the app shell reads "{tenant} usa o microfone para gravar o som dos seus vídeos e as suas mensagens de voz." and stays under the 200-character schema limit *(UI-D-856)*

**Release, tests, owner proofs**

- [x] **VOICE-34**: Every new table column, policy, function, route, kernel import, sweep function and gate carries a cross-tenant negative with a positive control (pgTAP and integration); both new routes are in the isolation inventory with a case id; the chat README lists the new sweep function and any new kernel specifier *(MOD-05, TENANT-05)*
- [x] **VOICE-35**: The release is expand-only and ordered (migrations on every tenant database, then API and worker from a rebuilt image that contains ffmpeg, then web); the failing windows are named in `docs/DEPLOY.md` and the ledger
- [x] **VOICE-36**: The owner proves on real devices and records in the ledger: recording and playing on an iPhone (Safari and the installed PWA), on an Android phone and on desktop Firefox; the permission prompt on each; the first-tap gesture; an interruption by a call and by backgrounding; the screen-reader phrases; seeking and resuming inside the signed URL's hour *(CONTEXT discretion, UI-SPEC row V40)*

### Buyer permissions per product (Phase 11.1)

- [x] **BPERM-01**: `store_product_communities` gains `can_like`, `can_comment`, `can_share` (default true) and `can_post`, `can_story` (default false), `boolean not null`, added expand-only; every existing link carries exactly today's behaviour and no response of any tenant changes at release *(D-890, D-891, D-892)*
- [x] **BPERM-02**: `story_highlights` gains `open_to_buyers boolean not null default false`; it is written only by a holder of `stories.story.manage` on an organization place, never for Início or a member community, and appears only on curator reads *(D-884, UI-D-886, UI-D-887)*
- [x] **BPERM-03**: A member's permissions in an organization community are the union (`bool_or`) of the five flags of every linked product with an active entitlement of that member, tenant-pinned, store module on, `member` claim only; staff, a community with no link, a member community and a null role are never granted by it *(D-880, D-886, D-892)*
- [x] **BPERM-04**: `app.community_action_allowed` replaces the constant-false stub with the same signature, answers true only through a product grant, and the scope map and the two wrappers agree for every community and action (pgTAP equivalence) *(D-880, D-886)*
- [x] **BPERM-05**: A revoked, refunded, charged-back or cancelled entitlement stops granting at the next statement; posts, comments and highlighted stories already written stay and are not hidden *(D-887)*
- [x] **BPERM-06**: A buyer without `like` cannot like or unlike a post nor like a comment (service 403 and restrictive RLS); story comment likes still reach the existing 400 `story_comment_not_likeable` *(D-888, D-891)*
- [x] **BPERM-07**: A buyer without `comment` cannot create a root comment or a reply (service 403 and a restrictive insert policy) while reading comments is unchanged *(D-888, D-892)*
- [x] **BPERM-08**: Every refusal of this phase is `403 FORBIDDEN` with no `details`, identical for a missing flag, a missing product and a closed highlight; no product id or flag name appears in any member-readable payload or log line *(D-888)*
- [x] **BPERM-09**: A buyer holding `post` publishes through `POST /v1/feed/posts` only into an active, live organization community; the post is stamped `visibility = 'community'` and the database insert gate carries its own `social_enabled()`, active, not-deleted, organization-kind and tenant terms *(D-880, D-881, D-882)*
- [x] **BPERM-10**: A buyer's post appears only on the community page, never in Início, Explorar or Reels, and raises no bell row, push or fan-out job *(D-881)*
- [x] **BPERM-11**: With `social` off a buyer keeps reading and keeps like/comment where the product allows, and `post` and `story` answer false and are refused *(D-882)*
- [x] **BPERM-12**: A buyer holding `story` saves one of their own stories only into a highlight that is open to buyers, in an active organization community, through publish-with-highlight or add; they cannot create, rename, re-cover, reorder or delete a highlight; item insert and delete gates carry the open, organization, active and own-story terms *(D-883, D-884, D-885)*
- [x] **BPERM-13**: A buyer removes only their own story from an open highlight; the administrator removes any item from any highlight as today; a highlight closed afterwards keeps its items *(D-885, D-887)*
- [x] **BPERM-14**: The highlight catalogue for a buyer lists only open highlights of communities where `story` is granted, without any open flag on the payload *(UI-D-887, UI-D-891)*
- [x] **BPERM-15**: `viewer.actions` on the community list and detail is the union for a buyer, `story` true only while an open highlight exists, `post`/`story` false with `social` off, staff all true, and no linked product as today; the list stays one statement *(D-886, D-892, UI-D-888)*
- [x] **BPERM-16**: A post of an organization community carries an optional `community.actions {like, comment, share}` only when at least one is false for the viewer, computed in the same statement; absent means all true *(UI-D-889)*
- [x] **BPERM-17**: The product body accepts per-link flags (`communityLinks`) beside `communityIds`, both together is a 400, a changed flag on an existing link is persisted by an idempotent upsert in the product transaction, and the manager read returns flags only for non-default links *(D-890, D-363)*
- [x] **BPERM-18**: A locked community keeps its read-only sample (organization posts only) and the locked-member read of a buyer's story is closed *(D-892, D-356; confirm Open Questions 1 and 2)*
- [x] **BPERM-19**: The product form shows five checkboxes per linked community with the specified defaults, helpers and focus rules, and saves the flags in the same request *(UI-D-883..UI-D-885)*
- [x] **BPERM-20**: The highlight edit sheet has the "Aberto a compradores" switch (persisting at once, absent for member communities, Início and archived) and the manage list marks open highlights *(UI-D-886, UI-D-887)*
- [x] **BPERM-21**: A control the viewer's facts do not allow is not rendered on the post card, comment sheet, post detail, Reels rail and compose entries, and the row closes up or disappears *(D-888, D-889, UI-D-888, UI-D-889)*
- [x] **BPERM-22**: The buyer's story flow offers only open highlights, keeps the visibility warning, hides the entry points when none is open *(D-883, UI-D-891)*
- [x] **BPERM-23**: The buyer's post flow is the member composer pinned to the community with the neutral refusal sentence and no silent change of destination *(UI-D-892, UI-D-893)*
- [x] **BPERM-24**: All new strings are pt-BR in the host catalogs, no member-readable string names a product, purchase or permission, and `scripts/check-ui-literals.sh` passes *(UI-D-882, UI-D-897)*
- [x] **BPERM-25**: Every new or changed function, column and policy carries a cross-tenant negative with a positive control (pgTAP and integration): a buyer of tenant A never holds, reads or writes anything through a community, product, highlight or story of tenant B *(D-880, T-isolation)*
- [x] **BPERM-26**: A member post limiter caps buyer-branch publishes per hour, every attempt counted *(D-880, Claude's discretion)*
- [x] **BPERM-27**: The release is expand-only and ordered (migrations on every tenant database, then API and worker, then web); every new response key is `.optional()` and emitted only at non-default values; the previous API and web keep working in each window named in `docs/DEPLOY.md` *(D-890, D-891)*
- [ ] **BPERM-28**: The first walk on a real phone at 320 and 390 px (admin sets flags and the open switch; a buyer posts and saves a story on the tenant's own domain) is proved by the owner and recorded in the ledger *(UI-D-883..UI-D-892)* *(pending until Igor records the evidence in ledger rows P1-P4, P10-P16, P20-P22 and P31 of `11.1-MANUAL-PROOFS.md`)*
- [ ] **BPERM-29**: A refund through the real gateway while a buyer's screen is open ends the controls on the next refresh and the server refuses meanwhile; proved by the owner and recorded in the ledger *(D-887, UI-D-893)* *(pending until Igor records the evidence in ledger row P5 of `11.1-MANUAL-PROOFS.md`)*
- [ ] **BPERM-30**: The screen-reader phrases of the permission group, the switch and the row after a control vanishes are proved on VoiceOver and TalkBack and recorded in the ledger *(UI-D-885, UI-D-896)* *(pending until Igor records the evidence in ledger rows P6-P9 of `11.1-MANUAL-PROOFS.md`)*

### Profile post grid (Phase 12.6)

Added by Phase 12.6 planning (2026-11-27). A person's profile lists the posts they published as a three-per-row square grid: the author filter and its gate on the feed, the count, the video poster, the lock block and the counts cell on `/perfil` and `/membros/[id]`. Decisions D-897..D-910, UI-D-899..UI-D-910.

- [x] **GRID-01**: `GET /v1/feed?authorId=<membershipId>` returns that author's posts newest first on the feed's own `(created_at, id)` keyset, in the unchanged `feedPageSchema` shape, with the same opaque cursor *(D-898, D-909)*
- [x] **GRID-02**: `authorId` is a strict uuid on the `.strict()` query; combined with `communityId`, `media` or `scope` the answer is 400 `VALIDATION_FAILED` with `issues[0].message = 'author_conflict'` and nothing is read *(D-898)*
- [x] **GRID-03**: a grid page holds at most `FEED_GRID_PAGE_SIZE = 24` posts (a multiple of 3 below `FEED_MAX_PAGE_SIZE`), and a limit-1 walk over two posts with the identical `created_at` returns each exactly once *(D-909)*
- [x] **GRID-04**: one author page and one count each cost at most one statement against the feed tables, and `FEED_LIST_STATEMENT_BUDGET` stays 1 *(D-898 discretion)*
- [x] **GRID-05**: the expand-only migration adds `feed_posts_tenant_author_created_idx (tenant_id, author_user_id, created_at desc nulls first, id desc nulls first) where deleted_at is null`, and the author statement plans through it by name with no `Seq Scan on feed_posts` on a volume fixture that includes another tenant's rows *(D-898 discretion)*
- [x] **GRID-06**: for every viewer in the matrix (author, follower, stranger, moderator, support, other-tenant), every post the grid lists is one `GET /v1/feed/posts/{id}` serves to that viewer *(D-901)*
- [x] **GRID-07**: a viewer who is not the author, does not follow a member author and is not a holder of `moderation.manage` receives 403 `FORBIDDEN` with `details = { access: 'follow_required' }` and no other key, identically whether or not the author has posts, before any feed table is read *(D-902)*
- [x] **GRID-08**: following the author opens the grid on the next read and unfollowing or blocking closes it, with no post fact in any refused answer *(D-902)*
- [x] **GRID-09**: the author reads their own posts in every role, a follower reads the author's followers-only and member-community posts, and a holder of `moderation.manage` reads every live member's posts with no mark on the items *(D-901)*
- [x] **GRID-10**: a member asking for an `admin_tenant` or `support_tenant` membership that is not their own receives the bare 404 identical to an unknown id, and a staff user's own membership is served *(D-897)*
- [x] **GRID-11**: with `social` off a member target (self included) answers 404 `MODULE_DISABLED` and the web makes no request, while the admin's own grid answers 200 with organization posts only; with `feed` off every route is 404 *(D-900)*
- [x] **GRID-12**: a post in a community locked for the viewer (the sample included) is absent from the page and the count; a community the viewer may read, a member community and an organization community post are present; with `communities` off only posts with no community are listed *(D-903)*
- [x] **GRID-13**: a video post whose asset is not `ready` is returned only to its author (with `media[].status` `pending`, `processing`, `failed` or `rejected`) and is absent from every other viewer's page and count *(D-907)*
- [x] **GRID-14**: `GET /v1/feed/authors/{membershipId}/count` answers `{ count }` from the same predicate as the list, and for each viewer in the matrix the count equals the number of tiles a full walk returns *(D-910)*
- [x] **GRID-15**: the count route answers the same 404 and 403 `follow_required` as the list, so a locked viewer learns no number *(D-902, D-910)*
- [x] **GRID-16**: another tenant's membership id is the bare 404, no other tenant's post appears in any page or count, and a session on another tenant's host answers `TENANT_HOST_MISMATCH` *(tenant isolation exit gate)*
- [x] **GRID-17**: a viewer who blocked the author sees none of that author's posts and the count excludes them, and no response carries a "blocked me" signal *(D-725, T-11-03)*
- [x] **GRID-18**: `GET /v1/media/{assetId}/poster` answers 302 to a Mux thumbnail whose `Location` carries only a `token` query key, for a ready video the caller may read, and the same bare 404 as playback for an unknown, hidden, non-video or non-ready asset *(D-905)*
- [x] **GRID-19**: no payload carries a poster or image URL: the tile source is an asset id and the host derives `/v1/media/{assetId}/poster` or `/v1/media/{assetId}/w{width}` *(D-905, T-04-23)*
- [x] **GRID-20**: pure functions `tileKind`, `tileExcerpt` and `tileName` derive the eight kinds and the accessible name from the existing `FeedPost`, grapheme-safe at 120 characters *(D-905, D-906, UI-D-905)*
- [x] **GRID-21**: `/perfil` and `/membros/[id]` render the grid in its own `Suspense` in the UI-SPEC order, and with `social` off a member's slot renders nothing and requests nothing *(D-899, D-900)*
- [x] **GRID-22**: the lock block "Siga para ver as publicações" with the Seguir control replaces the grid for a locked viewer, following refreshes the route and moves focus to the section heading *(D-902)*
- [x] **GRID-23**: the counts row gains a first "Publicações" cell (three cells, one for the admin), the `Lock` glyph behind the lock, and an older API (no count) leaves today's two cells *(D-910)*
- [x] **GRID-24**: the grid pages 24 tiles at a time through `InfiniteScroll`, appends without duplicates, and a failing page keeps the tiles and offers an inline retry *(D-909)*
- [x] **GRID-25**: the owner's and the visitor's empty states render as specified and never appear to a locked viewer *(CONTEXT discretion)*
- [x] **GRID-26**: every new string is a pt-BR catalog key and `scripts/check-ui-literals.sh` passes; the tile package is props-only *(MOD-02, PWA-03)*
- [x] **GRID-27**: the release is expand-only and ordered (migration and API before web), no existing `.strict()` schema gains a required key, and an older web or API degrades to "no grid" *(release rule)*

### Pinned profile posts (Phase 12.7)

Added by Phase 12.7 planning (2026-11-30). An author pins up to three of their own posts so that the publications grid of their profile lists them first, like the pinned posts of the Instagram profile Phase 12.6 took as its reference: one nullable pin moment on `feed_posts`, one idempotent pin and one idempotent unpin route with an atomic limit of three, the member update guard that lets a member author write it, the "pinned first, then newest first" order of the author grid on the unchanged opaque cursor, the optional `pinned` and `canPin` payload keys, the pin row of the post page's "…" menu and the pin glyph on the pinned tile. Decisions D-911..D-925, UI-D-911..UI-D-919. The ids PIN-01..PIN-26 are the ones the Phase 12.7 research proposed; PIN-24 was reworded once, at planning, to cite D-925 (the owner's release order of 2026-11-30, which supersedes the order D-923 named) alongside D-923.

- [x] **PIN-01**: the expand-only migration adds the nullable `feed_posts.pinned_at timestamptz` and alters no existing column, row or constraint; an older API and web keep working on the migrated database *(D-923)*
- [x] **PIN-02**: the migration adds the partial index `feed_posts_tenant_author_pinned_idx (tenant_id, author_user_id, pinned_at desc nulls first, id desc nulls first) where pinned_at is not null and deleted_at is null`, and the pinned branch of the author grid plans through it by name with no `Seq Scan on feed_posts` on a volume fixture that includes another tenant's rows *(D-923)*
- [x] **PIN-03**: `app.feed_posts_member_update_guard()` allows a member author to set and clear `pinned_at` on their own post and refuses (SQLSTATE 42501) a member writing it on another's post, while `author_user_id`, `visibility`, `community_id` and `tenant_id` stay frozen *(D-912)*
- [x] **PIN-04**: `PUT /v1/feed/posts/{postId}/pin` pins the caller's own live post that is in their own grid, answers 200 `{ pinned: true }`, stores the pin moment, leaves `edited_at` null/unchanged and emits no event *(D-911, D-924, D-913)*
- [x] **PIN-05**: `DELETE /v1/feed/posts/{postId}/pin` clears the pin of the caller's own live post and answers 200 `{ pinned: false }`; pinning an already pinned post or unpinning an unpinned one answers 200 and changes nothing, and `pinned_at` is not moved by a repeat *(D-924)*
- [x] **PIN-06**: a post of another author (an admin on a member's post, a second admin, a member), an unknown or another tenant's id, and a deleted post are refused with the same bare 404 with no `details`, and nothing changes *(D-912, D-924)*
- [x] **PIN-07**: an author never has more than 3 pinned posts: the fourth pin is refused 400 `VALIDATION_FAILED` with `details = { pin: 'limit_reached', limit: 3 }` and nothing changes; N+1 simultaneous pins by one author leave exactly 3, and two authors never block each other *(D-915, D-916)*
- [x] **PIN-08**: only live posts that the author's own grid lists count toward the 3; a deleted post frees its slot with no job; re-pinning an already pinned post at the limit still answers 200 *(D-917)*
- [x] **PIN-09**: a post that is not pinnable (a video still processing or failed, a post in a community locked for the author, a community post while `communities` is off) is refused the pin with the bare 404 and carries no `canPin`; unpinning is allowed whenever the post is pinned *(D-914, A-UI-10, A-UI-14)*
- [x] **PIN-10**: the pin routes require `feed.post.manage`: a member with `social` off and a support user get 403, the admin keeps its own pin *(D-914)*
- [x] **PIN-11**: the first page of `GET /v1/feed?authorId=` lists the pinned posts first (most recently pinned first, ties by id desc) and then the rest newest first by `(created_at, id)`, a pinned post is never listed twice, and the page holds 24 tiles when at least 24 are visible *(D-918, D-921)*
- [x] **PIN-12**: every later page continues the unchanged opaque cursor over the non-pinned rest; a full walk returns exactly the author's visible posts with no repeat and no skip, and equals the count route for every viewer kind *(D-921, GRID-14)*
- [x] **PIN-13**: for every viewer in the GRID-06 matrix the pinned items are posts `GET /v1/feed/posts/{id}` serves to that viewer; a pinned post the viewer cannot open (locked community, unfinished video, blocked author, audience) is absent and leaves no gap, a locked viewer still gets 403 `follow_required` before any feed table is read, and no refused answer carries a pin fact *(D-920, D-901)*
- [x] **PIN-14**: page 1 with pins costs one statement against the feed tables, a cursor page costs one, `FEED_LIST_STATEMENT_BUDGET` stays 1, and `GET /v1/feed/authors/{membershipId}/count` is unchanged *(GRID-04, D-910)*
- [x] **PIN-15**: the post payload gains the optional keys `pinned` (grid items of the author grid and the author's own post page) and `canPin` (the author's own post page), emitted only when true; Início, Explorar, Reels, community and every other post payload are byte-identical *(D-912, D-913, D-924)*
- [x] **PIN-16**: `canPin` is computed in the same statement from the same fragments as the write, so a post with `canPin` accepts the write and a post without it answers 404; it is never derived from `canManage` or a role *(D-912)*
- [x] **PIN-17**: pinning and unpinning never set `edited_at` ("editado" does not appear), and `updatePost` never writes `pinned_at`, so editing a pinned post keeps it pinned *(D-913)*
- [x] **PIN-18**: another tenant's post id is the bare 404 on both routes, a session on another tenant's host answers `TENANT_HOST_MISMATCH`, pgTAP proves the cross-tenant negative beside its positive control, and both routes are in the isolation inventory *(tenant isolation exit gate)*
- [ ] **PIN-19**: the pin row is drawn only on `/post/[postId]`, only when the payload says `canPin`, with the wording by `pinned`, after Editar and before Copiar link, never in the feed menu or on the tile; it shows a busy state, closes on done and on the limit, and stays open on failure *(D-911, UI-D-912, UI-D-913)*
- [x] **PIN-20**: the pinned, unpinned, limit (with the server's number) and failure notices are catalog strings through `useToast`, no literal; `scripts/check-ui-literals.sh` passes and the module ships no words *(D-916, D-922, MOD-02)*
- [ ] **PIN-21**: after a successful write the server action revalidates the profile so going back shows the new order with the pinned post first, never a stale grid *(D-922)*
- [ ] **PIN-22**: a pinned tile draws the pin chip in the top-left corner (at most one glyph per corner, the video or carousel chip stays in the opposite corner), its accessible name says "fixada", and an unpinned tile is byte-identical to Phase 12.6 *(D-919)*
- [ ] **PIN-23**: an API older than the web (no `pinned`, no `canPin`) shows today's grid and no row; the web never sorts, counts or infers pins *(D-923, UI-D-919)*
- [ ] **PIN-24**: the release is expand-only and ordered (migrations on every project, then the web, then the API and worker rebuilt from one image), and `docs/DEPLOY.md` gains a "Phase 12.7 release" section with the owner's first-day checks *(D-923, D-925)*
- [x] **PIN-25**: the feed module README documents the new contract keys and routes, the module-readmes and isolation-inventory unit tests pass, and no new kernel import appears *(MOD-05)*
- [ ] **PIN-26**: the pgTAP file, the integration cases, the web tests and the Playwright spec exist, and every proof not run in the session is recorded as an owner row, never as passed *(release rule)*

### Post search by the header lupa (Phase 12.8)

Added by Phase 12.8 planning (2026-12-01). A member taps a magnifier in the app header, right before the notification bell, lands on `/busca` and reads the posts whose legend contains the typed term, newest first, each in the feed's own card with the found term highlighted: an optional `q` on the existing `GET /v1/feed` read (one list route, one ordering, one cursor), one predicate fragment composed of the fragments the post page already uses so the search never returns a post the post page would refuse that viewer, a case- and accent-insensitive literal substring match over `feed_posts.caption` only with no index and no migration, a `feed` topbar slot with a dense header ladder, the `/busca` page with the term in the URL, a 300 ms debounce and the hint, loading, empty and error states, the highlight over escaped text, the lupa as an ordinary item of the "Menu do app" editor, and the web-before-API release with the owner's ledger. Decisions D-926..D-945, UI-D-921..UI-D-936. The ids SRCH-01..SRCH-34 are the ones the Phase 12.8 research proposed; SRCH-14, 15, 16, 29, 32 and 33 were reworded and SRCH-34 added at planning for the owner's answers of 2026-12-01 (no index and no migration, D-930 as amended; the typographic quotes in the web fold, D-942; the term in platform request logs as an accepted residual, D-943). At the plan revision of 2026-12-01, after sketch 029 and the owner's D-944 and D-945, SRCH-19, 21, 22 and 30 were corrected (the default phone top row is three slots, five arise only from a menu saved before the phase, a URL cut at the limit is a link to the cut address as the feed delivers it, the mark's ink inside a link is neutral) and SRCH-35 added (the lupa in the editor).

- [x] **SRCH-01**: `GET /v1/feed` accepts an optional `q` query key on the existing `.strict()` schema and answers the unchanged `feedPageSchema` (no new response key), items newest first on the feed's own `(created_at, id)` keyset with the feed's opaque cursor *(D-932)*
- [x] **SRCH-02**: a `q` combined with `communityId`, `media`, `scope` or `authorId` answers 400 `VALIDATION_FAILED` with the issue message `search_conflict` and reads no feed table *(D-932)*
- [x] **SRCH-03**: a page of results is read in exactly one statement against the feed tables (`FEED_LIST_STATEMENT_BUDGET = 1`, floor above zero) on the feed's own projection, so each result carries the fields, like, comment and moderation state of a feed post and never a `pinned` key *(D-932)*
- [x] **SRCH-04**: the list never carries a result total, a "hidden results" marker, a match position or a score, and `nextCursor` is non-null exactly when another visible match exists *(D-927, D-932)*
- [x] **SRCH-05**: for every viewer kind (stranger, follower, author, administrator or moderator, support user, buyer and non-buyer of a locked community, blocked pair, `social` off, `communities` off) every post the search returns is served to the same viewer by `GET /v1/feed/posts/{postId}`, and every matching post the search omits is refused by it, except another person's unfinished video, the free sample of a locked community and, while `communities` is off, community posts *(D-927)*
- [x] **SRCH-06**: a holder of `moderation.manage` finds every live member post, the organization's posts and the community posts they may open; nobody else gains reach; a moderator's results carry the `removal` rider exactly as Explorar does *(D-928)*
- [x] **SRCH-07**: with `feed` off the route answers the module 404; with `social` off no `followers` post is found while a member-community post stays findable; with `communities` off no community post is found *(D-929, D-927)*
- [x] **SRCH-08**: a post in a community locked for the viewer (including its free sample), a post of an author the viewer blocked or who blocked the viewer, a deleted post and a post whose community is deleted are never found *(D-927)*
- [x] **SRCH-09**: a tenant's search never returns another tenant's post, proven in pgTAP and in the API isolation sweep with a positive control in the same block *(tenant isolation exit gate, D-927)*
- [x] **SRCH-10**: a term matches when it occurs anywhere in `caption` ignoring case and accents with the one fold `app.imm_unaccent(lower(...))` applied to both sides in SQL, so `goncal` finds `Gonçalves` and `MUNOZ` finds `Muñoz` *(D-926, D-930)*
- [x] **SRCH-11**: `%`, `_` and `\` in a term are literal (`likeEscape` and `escape '\'`), a term of `%` matches only a caption containing a percent sign, and a post with an empty caption never matches *(D-926, D-930)*
- [x] **SRCH-12**: the API trims and collapses whitespace in `q`, refuses a term whose NFD-stripped length is under `FEED_SEARCH_MIN_CHARS = 3` (including an empty `q` and a term made only of combining marks) with `q_too_short`, and a term over `FEED_SEARCH_MAX_CHARS = 80` with `q_too_long`, both as 400, before any statement runs *(D-931)*
- [x] **SRCH-13**: the Postgres fold of the pinned divergence list and of the Portuguese letter set is asserted in pgTAP so a database whose collation or `unaccent` rules differ fails the run *(D-930)*
- [x] **SRCH-14**: the statement plans through the existing tenant-prefixed `feed_posts` index with no sequential scan of `feed_posts` on a volume fixture in a member lane, in the default, keyset, `communities`-off and moderator shapes, with `enable_sort = off`; nothing asserts a trigram index, because there is none *(D-930 as amended, D-932)*
- [x] **SRCH-15**: the phase adds no index, column, function or migration (D-930 as amended on 2026-12-01, owner's option A): no `supabase/migrations/*` file is created or edited by it, and the plans' `files_modified` lists none *(D-930)*
- [x] **SRCH-16**: the plans record the revisit trigger of D-930 (a rare term above about 500 ms p95 on a hosted project, about 250,000 posts in one tenant, opens its own phase with a security review of an option-B definer function), and the owner's ledger carries the read-only volume check *(D-930)*
- [x] **SRCH-17**: `FEED_SEARCH_MIN_CHARS`, `FEED_SEARCH_MAX_CHARS` and `foldedLength` are exported from `@rede-social/module-feed/contracts` and the web imports them instead of using literals *(D-931)*
- [x] **SRCH-18**: a new web against an API that predates `q` treats the resulting 400 as the hint state, and an API with `q` against an older web changes no payload the old web parses *(release rule)*
- [x] **SRCH-19**: the `feed` manifest declares `nav` with placement `topbar`, icon `search`, label "Buscar", href `/busca`, no badge and `order: 8`, so the bootstrap sort puts `feed` between `store` and `notifications` and the default phone top row is Lupa, Notificações, Suporte and the avatar (the Reels is a tab and the Loja a bottom-bar tab; where a tenant's phone menu draws them at the top the row reads Reels, Loja, Lupa, Notificações, Suporte) *(D-939, D-940)*
- [x] **SRCH-20**: `ICONS` in `packages/core/ui/nav.ts` maps `search` to the lucide `Search` glyph (`iconFor('search')` is not the `LayoutGrid` fallback) *(D-939)*
- [x] **SRCH-21**: a top bar of three or four slots (the default, and the most the editor produces) keeps today's class strings byte for byte, and a bar of five or more, which only a phone menu saved before this phase that names two top items and not the lupa produces (six or more is unreachable), uses `px-2 min-[360px]:px-4` and `gap-0 min-[360px]:gap-1 min-[376px]:gap-2 min-[396px]:gap-3`, keeping every slot at 44 px and the home link at 48 px or more at 320, 360, 375, 390, 396 and 412 px, and the stale `TopBar` docblock about four slots is rewritten *(D-941, D-945)*
- [x] **SRCH-22**: the lupa is absent in the platform shell and when `feed` is off, is movable and hideable by the administrator's phone layout (a layout saved before this phase leaves it at its own default place at the top, after the named items), appears as "Buscar" in an area's menu, and every existing test that pinned the bootstrap order or the feed's lack of `nav` is updated *(D-940, D-929, D-939)*
- [x] **SRCH-23**: `/busca` is module-gated (`feed` not in `bootstrap.modules` makes `notFound()`), copies `/notificacoes`' frame, and reads the term from `?q=` on the server so a shared or restored link renders page one with results *(D-929, D-935)*
- [x] **SRCH-24**: a trimmed term under 3 code points writes no `q` and makes no API call and shows the hint line; a 300 ms debounce or Enter writes the trimmed term with `router.replace` *(D-931, D-936, D-937)*
- [x] **SRCH-25**: while a read is in flight the body shows the feed's card skeleton and never the previous term's cards; a load-more response for a term that is no longer on screen is discarded; the list is keyed by the term *(D-935, D-938)*
- [x] **SRCH-26**: zero results shows the empty card naming the term as React text; a failed first read shows the error card with a retry for the same term; a failed later page shows the inline retry line and keeps every card *(D-938)*
- [x] **SRCH-27**: the field autofocuses only when the URL has no `q`, the clear button returns focus to the field, Enter closes the keyboard on a coarse pointer, and `SearchBar`'s additive props leave `/membros` unchanged apart from the focus fix *(D-936)*
- [x] **SRCH-28**: the status line is written once per settled page one (never per keystroke), and results arriving never move focus *(D-936, D-938)*
- [x] **SRCH-29**: `highlightRanges(caption, term)` folds per code point with an offset map, returns non-overlapping literal ranges, never builds a `RegExp` from the term, maps the typographic quotes to ASCII before folding, and returns no range without throwing for a term the database folds and the web does not *(D-934, D-942)*
- [x] **SRCH-30**: `PostCaption` with a `highlight` draws `<mark>` pieces over escaped text, composes with `linkify` through an optional `renderText` hook (a link stays one `<a>`), shows the window rule for a first match ending after character 100, and without the prop renders byte-identically to today; a `<mark>` outside a link takes the ink `text-inherit` and inside a link the neutral `text-text`, and a URL cut at the end of the 100-character limit stays a link to the cut address while a cut at the start of the window is plain text, exactly as the feed delivers it today (pinned by a test, no rule of the feed changes); `linkify` without the hook is byte-identical for chat, comments and reels *(D-934, D-944)*
- [x] **SRCH-31**: every string of the UI-SPEC Copywriting Contract is in `apps/web/messages/pt-BR/feed.json` (including `feed.nav`), none is a literal in TSX, and `apps/web/i18n/messages.test.ts` and `scripts/check-ui-literals.sh` pass *(D-937, D-938, PWA-03)*
- [x] **SRCH-32**: `docs/DEPLOY.md` gains a "Phase 12.8 release" section stating the order web then API and worker (there is no migration, D-930 as amended), the per-project volume check and the first-day checks, and the web plans refuse to run until sketch 029 carries the owner's `approved: true` *(D-939, release rule)*
- [x] **SRCH-33**: `12.8-MANUAL-PROOFS.md` ships with every row `pending`: the hosted statement plan and post volume, the Cloud Run and Vercel request-log check for `?q=`, the keyboard and Enter behaviour on a real phone, the screen-reader status line, the bar at 320 and 360 px on a real device, the Playwright run and the full `pnpm verify`; a row becomes `passed` only with the owner's evidence and date *(release rule, D-943)*
- [x] **SRCH-34**: the application never writes the term or any legend to a log line, an error message, a metric label or a thrown error's message; the access log keeps writing the path only, and a unit test fails if the search route or service passes `q` or `caption` to a logger *(D-943, T-04-05)*
- [x] **SRCH-35**: the "Menu do app" editor lists the lupa as an ordinary item that starts at "Topo" with no saved menu and counts toward the two top places; a menu saved before this phase that names two top items and not the lupa opens at "Topo do app · 2 de 2 itens extras" with the lupa UNNAMED (no place pressed, the note `admin.menu.unnamedNote`, a non-draggable chip in the preview) until the administrator presses a place; the counter counts named items only, Save sends named items only and never hides a lupa nobody hid, pressing any place (including "Oculto") names it and enables Save, `isDefault` compares the top as the phone draws it, "Restaurar o padrão" empties the unnamed set, and no sequence of presses can produce `top_too_large`; `validatePhoneMenu`, `phoneChrome` and the server are unchanged *(D-945, D-940, UI-D-936)*

### Database per tenant

Added by Phase 09.2 planning (2026-10-22). Each tenant runs on its own Supabase project (its own Postgres, Auth, Storage and Realtime), the current project becomes the control plane that mirrors each tenant, and the operator creates a tenant by pasting only the project ref. The registry, the routing seam, the credential custody, the bootstrap steps, the migration fan-out with a version per tenant, the per-project queues and the "move tenant" tool are the platform side; the held-out screens and the Banco tab are the panel and member side. Source: the 2026-10-22 discussion (D-533..D-547), the Phase 09.2 research and the Phase 09.2 UI-SPEC (UI-D-533..UI-D-548).

- [x] **DBT-01**: The central project holds a registry row per tenant-to-project binding (ref, API URL, publishable key, plan as information, state, credential version); several tenants may bind one project outside production and the production panel refuses a project already bound. *(D-537, D-540)*
- [x] **DBT-02**: Database URL, service key, publishable key, pooler URL and the `postgres` password of a project are stored only sealed (AES-256-GCM, key id, row id as AAD) and no API response, log line or error body contains them. *(D-539)*
- [x] **DBT-03**: The sealing helper opens values sealed under any key id still present in the keyring and a re-seal job moves every row to the current key id without downtime. *(D-539)*
- [x] **DBT-04**: `GET /v1/public/tenants/by-host` and the platform list are answered from the central mirror (name, brand, status, enabled modules, primary host, project coordinates) without opening the tenant's database, so they work while that project is down. *(D-537)*
- [x] **DBT-05**: Brand and rules text are owned by the tenant project, status/modules/domains/registry by the central project; a reconcile job detects and heals drift in both directions. *(D-537)*
- [x] **DBT-06**: `withTenantTx(ctx, fn)` opens the transaction on the project registered for `ctx.tenantId`, and on no other. *(D-538)*
- [x] **DBT-07**: `withAdminTx` requires a tenant (or project) target and `withPlatformTx` opens the central project; both stay import-restricted to the kernel by Biome and `pnpm boundaries:negative` proves it. *(D-538)*
- [x] **DBT-08**: Every one of the 119 `withAdminTx` call sites is classified platform or tenant (or split) in a checked-in inventory and a unit test fails when a call site has no entry. *(D-538)*
- [x] **DBT-09**: Connection pools are held in a bounded LRU keyed by project and credential version, with a small per-pool `max`, an idle timeout, graceful eviction that never ends an in-flight transaction, and a circuit breaker for an unreachable project. *(D-538)*
- [ ] **DBT-10**: A bearer token is verified against the JWKS and issuer of the project selected by the request host (platform host selects the central project) and never against the token's own `iss`; a token of project A presented on a host of project B answers 401. *(D-23, D-538)*
- [ ] **DBT-11**: A `super_admin` session verifies only against the central project and is refused on a tenant host; a tenant member session is refused on the platform host. *(D-23, D-538)*
- [ ] **DBT-12**: A payment-gateway delivery on the unchanged URL `/v1/webhooks/{provider}/{integrationId}` resolves its tenant and project through a central integration index before any tenant database is opened, then records and enqueues inside that tenant's database. *(D-488, D-538)*
- [ ] **DBT-13**: A Mux delivery resolves its tenant from the `passthrough` the platform wrote at upload creation (`<tenantId>:<assetId>`), with a documented fallback for assets created before the move. *(D-488, D-538)*
- [x] **DBT-14**: Each project's Send Email Hook URL carries an opaque hook reference and verifies with that project's own secret; the legacy URL keeps serving project 0. *(D-37, D-542)*
- [ ] **DBT-15**: Public sign-up by slug on a generic host resolves the project through the central mirror and the web client is told that project's public URL and publishable key. *(D-537, D-538)*
- [x] **DBT-16**: A gateway product id (provider + external id) maps to exactly one tenant, enforced by a central unique index written before the tenant row (reserve-then-write). *(D-488)*
- [ ] **DBT-17**: The bootstrap is an ordered list of idempotent steps (verify project, roles, tenant schema, Data API closure and Auth/Storage/Realtime configuration, bucket check, tenant row and modules, invite schedule), each persisting status and a reason code. *(D-542)*
- [ ] **DBT-18**: "Tentar de novo" resumes at the first step that is not done and never redoes a done step. *(D-542)*
- [x] **DBT-19**: A tenant whose bootstrap is incomplete answers the by-host status `preparing`, accepts no login and the API refuses with a dedicated code. *(D-542, D-545)*
- [x] **DBT-20**: The Management API client (real and fake behind one interface) honours the 120 requests/min limit with backoff on 429 using `X-RateLimit-Reset`, waits for a project in `COMING_UP`, and maps every failure to a catalog reason code. *(D-541)*
- [ ] **DBT-21**: The manual access fields (database password, service key, publishable key) are required only when the pre-check answers `manualAccess` and are validated against the project before anything is stored. *(D-541)*
- [x] **DBT-22**: The migration runner applies a directory of SQL files to a database, one transaction per file with its ledger row, skips files already in the ledger, refuses a file whose recorded checksum changed, and is idempotent on re-run. *(D-545, D-547)*
- [x] **DBT-23**: "Migrar todos" runs the central set then every tenant project with bounded concurrency, isolates a failing tenant, and supports `--dry-run` and `--tenant <slug>`. *(D-544)*
- [x] **DBT-24**: Each tenant's applied-versus-required schema state is stored in the central project after every run and shown as "applied of required". *(D-545)*
- [x] **DBT-25**: A tenant whose applied state lacks any version the running image requires is answered `updating` from the cached mirror with zero extra queries, others keep running, and a self-re-arming job retries. *(D-545)*
- [ ] **DBT-26**: The production workflow runs the central set and the fan-out before deploying the API and worker (D-12 order); a central failure stops the deploy, a tenant failure does not. *(D-544)*
- [x] **DBT-27**: A self-re-arming health job records reachable / paused / behind per project and the panel badge states of UI-D-539 derive from it. *(D-543)*
- [x] **DBT-28**: `docs/DEPLOY.md` "Connection budget (Pro)" is restated per project with the pool-cache arithmetic. *(D-543)*
- [x] **DBT-29**: `enqueueInTx` writes into the pg-boss schema of the database that owns the transaction, and refuses to enqueue a platform queue from a tenant transaction (and the reverse). *(D-546)*
- [x] **DBT-30**: The worker supervisor starts one pg-boss instance per ready tenant project plus the central one, adds and removes projects at runtime, and backs off on an unreachable or paused project. *(D-546)*
- [x] **DBT-31**: The daily dispatcher runs inside each tenant database queue and enqueues only for tenants of that database. *(D-546)*
- [x] **DBT-32**: Tenant set stays in `supabase/migrations`, central set lives in its own directory with its own drizzle config and ledger; local and CI apply both to one stack and no tenant project ever holds the `platform` schema. *(D-547)*
- [ ] **DBT-33**: The move tool copies a tenant's rows in a catalog-derived foreign-key order, its `auth.users`/`auth.identities` with ids and password hashes, its Storage objects, and rewrites bucket URLs inside `tenants.branding`, then verifies row counts and checksums. *(D-534, D-536)*
- [ ] **DBT-34**: The move suspends the tenant, waits for cache expiry and quiescence, flips the registry pointer, reactivates, keeps the old rows and can roll back by repointing; `--dry-run` writes nothing and an audit row is always written. *(D-535, D-536)*
- [ ] **DBT-35**: The Phase 08.1 shared-identity flows are removed, sign-up of an existing e-mail answers the Phase 1 duplicate response, and per-tenant recovery works. *(D-533)*
- [x] **DBT-36**: `tenant_invites.created_by` no longer requires a row in the tenant project's `users` (the creator is a central `super_admin`). *(D-533, D-542)*
- [x] **DBT-37**: A fake project provider (no network) backs local, CI and test runs and cannot be selected by a production environment. *(D-540)*
- [ ] **DBT-38**: A small suite over two databases proves routing: tenant A's rows exist only in database A, a lane for A cannot read B, a job enqueued for A lands only in A's pg-boss schema. *(D-540)*
- [ ] **DBT-39**: The web tier receives the tenant project's own public URL and publishable key from the by-host answer for `@supabase/ssr`, the Realtime client, CSP, manifest icons and the TUS endpoint, and clears stale `sb-*` cookies of another project. *(D-537, D-541)*
- [x] **DBT-40**: Credentials are write-only in the panel; "Substituir credenciais" validates new values against the project before replacing anything. *(D-539)*
- [ ] **DBT-41**: The existing two-tenant isolation suites (pgTAP and `isolation.test.ts`) stay green and `tenant_id` plus RLS remain on every table. *(D-540)*
- [x] **DBT-42**: The allow-list adapter and reconcile job act per project (host to tenant to project), serialised per project. *(D-538, D-542)*
- [x] **DBT-43**: PROJECT.md is amended (tenant projects are physically separate and Pro; `tenant_id` + RLS stay as defense in depth; Free-plan line superseded). *(D-540, D-543)*
- [ ] **DBT-44**: The API image carries both migration sets, `supabase/roles.sql` and a deterministic manifest, so the running API knows the schema version it requires without a database call; a production boot whose manifest is missing or lists no tenant file stops with a named error. *(D-544, D-545, D-547)*
- [x] **DBT-45**: A tenant's project binding is cached for 15 seconds and the last good binding is served for at most 10 minutes, only when the central read fails; past that window, or with no last-good value, resolution fails closed with `TENANT_UNAVAILABLE`. *(D-537, D-538)*
- [x] **DBT-46**: A tenant with no binding fails closed: resolution raises `TENANT_PROJECT_UNBOUND`, and a deferred constraint trigger binds a new tenant to the project flagged default at commit or raises when none is flagged, so no code path falls back to the central project. *(D-538, D-540)*
- [x] **DBT-47**: A break-glass command re-derives a project's whole credential set through the platform token alone (never from the stored values), re-seals every column under the current key, bumps the credential version and refuses while a bootstrap step is running. *(D-539, D-541)*
- [x] **DBT-48**: While a tenant has an open move, no panel route or script can reactivate, edit, re-invite or re-bootstrap it (409 `TENANT_MOVING`), the mirror reconcile skips it, and two concurrent moves of one tenant cannot both start. *(D-535, D-536)*
- [ ] **DBT-49**: After the last move the central project holds platform data only: `--confirm-delete` removes the moved tenant's rows, files and exclusive accounts from the source, and `platform:central-clean` lists any residue and, with `--strict-empty`, requires every non-mirror table to be empty before the default-project flag is cleared. *(D-534)*
- [x] **DBT-50**: The "Novo tenant" form's Projeto Supabase field accepts only a 20-letter project ref (a pasted dashboard or API address is normalised to it), pre-checks the project through the API before the wizard continues, shows the six documented ref errors, and asks for the manual access fields only when the pre-check says the API cannot reveal them. *(D-541, UI-D-533, UI-D-534, UI-D-535)*
- [x] **DBT-51**: The tenant's Banco tab shows the database state, the eight preparation steps in their fixed order with a catalog reason per failed step and a "Tentar de novo" that resumes at the first step not done, the applied-of-required schema version, and the write-only Credenciais card with "Verificar agora" and "Substituir credenciais". *(D-542, D-543, D-539, UI-D-536, UI-D-537, UI-D-538)*
- [x] **DBT-52**: The tenant list gains a Banco column with the database pill and the schema line and a "Banco com problema" filter that keeps the list order, the tenant header carries the pill, and the Status tab disables "Reativar tenant" while a move is open. *(D-543, D-535, UI-D-539, UI-D-540, UI-D-541)*
- [x] **DBT-53**: A member of a tenant whose project is behind on migrations or still being prepared meets a branded static screen ("Comunidade em atualização", "Comunidade em preparação") that reveals no reason, name or project fact, and the login and sign-up cards show the matching notice. *(D-545, D-542, UI-D-542)*

### Customer-owned Supabase project

Added by Phase 09.4 planning (2026-10-27). A tenant can run on a Supabase project that lives in its own customer's Supabase account. The operator registers that project together with a **scoped personal access token limited to that one project**; the platform stores the token sealed per project (AAD `<project id>:mgmt_token`), pins the project's Supabase organisation on the first read, and uses that token, and only it, for every Management API call about the project, while the projects of the platform's own organisation keep `SUPABASE_PAT` and `SUPABASE_ORG_SLUG` byte for byte. Three journeys: a new tenant on a customer project (the wizard), an existing tenant moved to one (the move command), and the owner change of a project Supabase itself transferred (a command). A dead token is a token state, never an outage: members never see it. Execution waits for Phase 09.2 plan 25 to close (D-579). Source: the 2026-10-27 discussion (D-566..D-579), the Phase 09.4 research (CTK draft, 42 rows) and the approved UI contract (UI-D-549..UI-D-563).

- [ ] **CTK-01**: A tenant can be created on a project of the customer's own Supabase account from "Novo tenant": the owner choice, the project's scoped token and an optional typed expiry travel once with the pre-check and once with the creation, the token is validated with the project, sealed per project and never echoed, and the platform path is unchanged. *(D-566, UI-D-549, UI-D-550)*
- [ ] **CTK-02**: `platform:move-tenant --to <ref> --owner customer` moves an existing tenant to a customer project bootstrapped like a new tenant's: a target registered ahead of time is read from the registry and asks for nothing; an unknown target is registered with the token typed at a hidden prompt on a local terminal; the Cloud Run Job (no terminal) fails closed with `register_first`; `--dry-run` and `--resume` ask nothing. *(D-566, D-567, D-534)*
- [ ] **CTK-03**: `platform:set-owner --tenant <slug>` changes an already registered project to customer ownership after Supabase transferred it: it asks the token at a hidden prompt, runs the whole validation, seals the token, stores the owner and the organisation pin, bumps `credential_version`, appends an audit event and copies nothing; `--register --ref <ref>` registers an unknown customer project as a move target. *(D-566, D-568)*
- [ ] **CTK-04**: The same command re-pins an already customer-owned project after a legitimate organisation change (new sealed token, new pin, version bump); customer to platform is deliberately not a flag, the way back is the move. *(D-568)*
- [ ] **CTK-05**: The way back (customer to platform) is the existing move with a platform target; it makes no Management API call with the customer token, registers nothing and leaves the customer project's registry row untouched. *(D-566)*
- [ ] **CTK-06**: Every command that needs a token for a project the registry does not know reads it through a hidden terminal prompt: no echo, never in `argv`, an environment variable, shell history or the process list; it refuses a stdin that is not a terminal, holds the token in memory and drops it. *(D-567)*
- [ ] **CTK-07**: `platform:probe --scoped` takes the token through the prompt and prints, per operation of the 21-row INTEGRATE list (project listing included), only allowed, denied or other with the HTTP status and the permission identifiers of a 403; it never sends a real write (invalid-body requests only) and never prints a key, token, project name or host with credentials. *(D-578, D-569)*
- [ ] **CTK-08**: The permission list is written once in `platform.database.token.howto.step3` after hosted proof P1 (Igor's own probe run); a catalog test fails while `[PENDENTE-PERMISSÕES]` exists. *(D-569, D-578, UI-D-557)*
- [ ] **CTK-09**: A token that does not start with `sbp_fc` is refused as account-wide at registration, replacement and owner change. *(D-570)*
- [ ] **CTK-10**: After the project is read, a token whose `GET /v1/projects` answer lists any project other than the target is refused as `token_account_wide`; a 403 or a list holding only the target passes; both checks must pass, and with the thirteen locked permissions the second is weak (documented advisory, the fourteenth permission is Igor's decision). *(D-570)*
- [ ] **CTK-11**: `GET /v1/projects` is the 21st INTEGRATE operation, called at registration only; the Phase 09.4 coverage matrix (21 INTEGRATE rows and 148 OPT-OUT operations for the 169 of the document) is the one the adapter test reads. *(D-570)*
- [ ] **CTK-12**: The organisation slug is read from the project on the first read, stored per project, and every later Management API call about that project compares it; a mismatch is refused as `org_mismatch`. *(D-571)*
- [ ] **CTK-13**: Platform projects keep `SUPABASE_PAT` and `SUPABASE_ORG_SLUG` exactly as today; a platform project and a customer project never share a pin; only three server files read the platform token, pinned by a test. *(D-571, D-566)*
- [ ] **CTK-14**: The plan (Free or Pro) is information only: with the locked permissions it is not readable, so the Banco shows "Plano: Não informado", nothing blocks, `not_pro` stays reserved, and `docs/DEPLOY.md` says keeping a customer project on Pro is the operator's responsibility. *(D-572, UI-D-552)*
- [ ] **CTK-15**: `ProjectProviderError.code` gains `token_invalid` (401) and `token_forbidden` (403) for customer-token providers only; `kind` stays `forbidden` and platform providers behave byte for byte. *(D-573)*
- [ ] **CTK-16**: One pure `tokenState` in `@rede-social/contracts/projects` derives the seven states with the precedence organização diferente, inválido, sem permissão, vencido, vencendo, não verificado, válido and one 30-day constant, used by the card, the header, the list and the filter. *(D-573, UI-D-553)*
- [ ] **CTK-17**: For a customer project the health check calls `describe` first; a refusal sets the token verdict and the database state then comes from the pool ping alone, so a dead token never produces `unreachable` or `access_denied` and never holds the tenant out of the shell. *(D-573, D-574, UI-D-551)*
- [ ] **CTK-18**: One health check (the job, "Verificar agora", the follow-up after a replacement) refreshes the database state and the token state together. *(D-573)*
- [ ] **CTK-19**: With a dead token, sign-in, sessions, member screens, Storage, Realtime, "migrar todos" and the worker's per-tenant queues keep working; only the paused fact, allow-list writes, the break-glass reissue, the registration of a move target and Management-API bootstrap steps degrade; the tenant is never suspended or marked "atrasado". *(D-574)*
- [ ] **CTK-20**: "Substituir token" validates the new token against the project and the registered organisation before replacing anything, then bumps `credential_version`, drops the cached provider and allow-list adapter, runs the follow-up health check, re-runs the allow-list reconcile for the project's verified domains and clears `last_error = 'allow_list'` on those that now succeed. *(D-575, UI-D-555)*
- [ ] **CTK-21**: Every token state change writes one structured line `project.token.state_changed` (project id, from, to) and never the token, its prefix or its length; the log redaction covers the management-token field names. *(D-576)*
- [ ] **CTK-22**: `getProjectProviderFor(project)` returns the env provider for a platform project and a provider built from the sealed token and the registered pin for a customer project, cached by `<project id>:<credential version>` with a 64-entry least-recently-used bound; calls made before the project exists build an uncached provider from the request's token; bootstrap, reissue and credential replacement resolve per project. *(D-566, D-541 amended)*
- [ ] **CTK-23**: Each customer token has its own rate limiter of 100 requests a minute; a 429 pauses only that token's limiter. *(D-573)*
- [ ] **CTK-24**: `platform.projects` gains owner, organisation slug, sealed token and typed expiry and `platform.project_health` the last token-check outcome, in an additive central migration with RLS closed, constraints pinned and pgTAP coverage. *(D-566, D-571, D-539)*
- [ ] **CTK-25**: The re-seal command covers the management-token column (AAD `<project id>:mgmt_token`) without touching `credential_version`. *(D-539)*
- [ ] **CTK-26**: Typed contracts stay `.strict()` with no field of a token kind in any answer; the token exists only in input bodies (at most 4096 characters). *(UI-D-561)*
- [ ] **CTK-27**: `authAllowListFor` reads and writes a customer project's redirect allow-list through that project's own guarded provider (reconcile and domain verification alike) and keeps the unchanged adapter for a platform project. *(D-571, D-575)*
- [ ] **CTK-28**: Token registration, replacement and owner change leave an append-only audit event (kind, project, actor, closed outcome) that never carries the token, its prefix or its length. *(D-568)*
- [ ] **CTK-29**: The reason catalog gains `token_invalid`, `token_forbidden` and `org_mismatch` in the core, the contracts, the web mapping and the dialog and Banco sentences. *(D-573, UI-D-556)*
- [ ] **CTK-30**: The fake provider and the local stub mirror every new behaviour (token kinds, organisation pin, listing, 401 and 403, a token-kind call log) so no test needs the network. *(D-573)*
- [ ] **CTK-31**: "Novo tenant" offers the owner choice (default "Projeto da plataforma"); switching it clears the token, the expiry, the project errors and the manual access and re-closes the step. *(UI-D-549, A-UI-1)*
- [ ] **CTK-32**: The token and expiry fields keep the token in `TenantDraftProvider` memory only (never `sessionStorage`), a customer draft without a token goes back to Dados, and the five token errors and the date error render under their own field. *(UI-D-550, A-UI-2)*
- [ ] **CTK-33**: The token state is a separate axis: it never changes `databaseState` and no member route reads it, pinned by a source-scan test. *(UI-D-551, A-UI-6, D-573)*
- [ ] **CTK-34**: The Banco overview shows Dono and, for a customer project, Organização; the customer-Free notice exists but fires only when a plan is readable. *(UI-D-552, D-572)*
- [ ] **CTK-35**: `TokenPill` and `tokenPillProps` map the seven states to tones and words, identically on the card, the header and the list. *(UI-D-553)*
- [ ] **CTK-36**: A "Token de acesso" card (customer projects only) sits between Preparação and Credenciais with the state's notice and "Substituir token", and never shows the token, a prefix or a length. *(UI-D-554, A-UI-7)*
- [ ] **CTK-37**: The "Substituir token" sheet is write-only and opens empty each time, "Salvar token" stays disabled until filled, refusals render under the field or as sheet alerts, and the values are cleared on close by any route. *(UI-D-555)*
- [ ] **CTK-38**: The Resumo shows "Dono do projeto" and the token lines, and the dialog's first-step failure for a customer project uses the three new sentences with their code. *(UI-D-556)*
- [ ] **CTK-39**: `TokenHowTo` is open in the wizard and closed in the card and the sheet, with one external link and the permission list filled after the probe. *(UI-D-557)*
- [ ] **CTK-40**: A platform project renders the Banco tab as in Phase 09.2 plus only the "Dono: Plataforma" row, and the "organização da plataforma" wording is shown only for platform projects. *(UI-D-558, UI-D-559)*
- [ ] **CTK-41**: The header and the list show a "Token: {estado}" pill only for a customer project whose token needs attention, "Banco com problema" matches Vencendo, Vencido, Inválido, Sem permissão and Organização diferente (not Não verificado), and after "Salvar token" the page refreshes once after 3 seconds and keeps the last state on a failed refresh. *(UI-D-560, UI-D-562)*
- [ ] **CTK-42**: The hosted proof ledger `09.4-HOSTED-PROOFS.md` (rows P1 to P8) exists in the shape of the Phase 09.2 one, only Igor writes `passed`, and `docs/DEPLOY.md` gains a "Phase 09.4 release" section (order, what a token needs, the probe, the Pro responsibility). *(D-577, D-579)*

### Backend pendencies of the FRONT.pdf

- [x] **PEND-01**: `DELETE /v1/events/{id}`, allowed to whoever may edit events and to any event whether active, cancelled or past (D-548), soft-deletes it by filling `events.deleted_at`; the event then disappears from the lists, the detail, the calendar export, the reminders, the notifications and the photos, and answers 404 to a member who opens its link; the same call on another tenant's event answers 404.
- [x] **PEND-02**: A deleted event keeps its RSVPs and check-ins in the database untouched (D-214, D-550) and they keep counting for the member in the dashboards; no notification or push is sent (D-549), and reminders already scheduled for it are skipped.
- [x] **PEND-03**: A deleted event's link, from a saved link, a push or an old bell notification, opens the existing not-found screen and the old notifications stay in the list (D-551); no new screen and no new API status.
- [x] **PEND-04**: `DELETE /v1/communities/{id}` is accepted only for an archived community, from whoever manages communities, and soft-deletes it by filling `communities.deleted_at`; a community that is not archived answers a distinct refusal and another tenant's community answers 404.
- [x] **PEND-05**: The publications of a deleted community disappear from Início, Explorar, Reels, the community lists and the post page (404 on its link), and stay in the database.
- [x] **PEND-06**: `DELETE /v1/communities/{id}` is refused, with the product names in the answer, while an active Loja product still unlocks the community (archived products do not count); its highlights, pinned stories and membership rows are hidden by the read filters and nothing is erased (D-554, D-556).
- [x] **PEND-07**: "Excluir evento" (the event form and the cancelled-event notice) and "Excluir comunidade" (the archived community's page and form) lose their "Em breve" badge and open the existing `ConfirmDialog` in pt-BR before calling the new route; after it the admin lands on the list, and a refusal reads as a catalog line (D-552, D-557).
- [x] **PEND-08**: `EVENT_SCHEDULE_MAX_ITEMS` rises from 30 to 200 in the contract and the `events_schedule_chk` CHECK is replaced by a migration at 200 (D-558), so the form, the API and the database accept the same count; pgTAP covers 200 and one past it.
- [x] **PEND-09**: `STORY_HIGHLIGHT_MAX_TITLE` rises from 15 to 50 in the contract and in the service check, and the `story_highlights_title_chk` CHECK is replaced by a migration at 50 (D-559); existing highlights are untouched, a long name is cut on one line with an ellipsis under its circle (D-560), and pgTAP covers 50 and one past it.
- [x] **PEND-10**: The worker's `deriveIconSet` fills the whole `maskable512` square when the source is an own, opaque icon, and keeps the 80% margin over the primary colour for a transparent icon or one derived from the logo.
- [x] **PEND-11**: The icon editor tells the API the icon is its own art when it saves, and the tenant's branding stores that as a new optional field next to the icon URLs (D-562); the contract change is additive, and an icon sent any other way leaves the field unset and keeps the margin.
- [x] **PEND-12**: Tenants that already have an own icon are not touched at the deploy (D-564): nothing is re-derived over them and their app keeps the margin until the admin saves the editor again; a save from the editor derives the new set under the optimistic `iconVersion` write and the manifest serves it. DEPLOY.md tells the client to save the icon again and that an installed Android app updates when Chrome refreshes it.
- [x] **PEND-13**: Every new or changed route, query and migration of this phase carries a cross-tenant negative test (pgTAP and integration), and the tenant-scoped reads stay on the RLS lane.
- [x] **PEND-14**: The release runs migrations first on every tenant project through `migrateAll`, then the API and the worker, then the web, as the 09.2 runbook says; `docs/DEPLOY.md` records the order and the rollback limit, and `docs/pendencias-backend.md` marks items 3, 11, 12, 13 and 14 as done.

### Tenant profile form

Phase 12. The tenant admin builds the profile form of their community; members answer it after their first login (new members, members who never completed the profile, and members who had completed it before the form existed); the gate, the privacy of the answers and the CSV export. Names confirmed at the 12-02 checkpoint (default: module key `profile_form`, error code `PROFILE_FORM_PENDING`, permissions `profile_form.manage` and `profile_form.read`).

- [x] **PFORM-01**: The profile form is a toggleable module: its key `profile_form` is appended last to `TOGGLEABLE_MODULES`, the `tenant_modules_key_chk` CHECK widens in the same migration, the key is not in `REAL_TENANT_DEFAULT_MODULES`, no existing tenant gets a row, the `super_admin` switches it per tenant in the platform panel (with a confirmation before turning it off), and with it off every builder and answer-admin route answers 404 `MODULE_DISABLED` and the "Formulário de perfil" row is absent. *(D-596, D-589, UI-D-594)*
- [x] **PFORM-02**: `admin_tenant` (permission `profile_form.manage`, composed for `admin_tenant` only while the module is on) creates, edits (title, help text, required, show-on-profile) and reorders questions; the stored order is the order members see; a `support_tenant`, a `member` and another tenant's admin are refused; at most 30 active questions, title at most 120 and help text at most 300 characters, enforced by the API and by CHECKs. *(D-582, UI-D-599)*
- [x] **PFORM-03**: Removing a question archives it (`archived_at`), keeps its answers, lists it under "Arquivadas" with its answer count and includes it in the export; reactivation puts it at the end of the list and reopens the form per PFORM-09; a never-answered question may be hard-deleted and the database itself refuses to delete a question that has answers. *(D-588)*
- [x] **PFORM-04**: Each of the thirteen types has a validator in the discriminated Zod schema of `packages/contracts`: short text at most 120, long text at most 1000, dropdown and single choice (one option id, or "Outro" with text), multiple choice (at least one option id, optional "Outro" text), number (finite, within the admin's min/max), date (a real calendar day `YYYY-MM-DD` within min/max), phone (Brazilian, 10 or 11 digits, DDD 11-99, a leading 9 when 11 digits), e-mail, link (`http:`/`https:` only), yes/no (boolean), acceptance (only `true` counts), rating (integer 1-5). *(D-590)*
- [x] **PFORM-05**: A new question type is added by one Zod variant and, at most, a widening of the `type` CHECK; the questions and answers tables are not rewritten, the answer value is a typed `jsonb`, and a contract test pins that the TypeScript type list and the CHECK list are the same ordered list. *(D-591)*
- [x] **PFORM-06**: Choice questions carry 2 to 20 options (label at most 80, unique per question) with stable ids; "Outro" is switched per question, is not counted in the 20, stores the member's text (at most 120) inside the answer, and an answer naming an option id that is not in the question is refused. *(D-592)*
- [x] **PFORM-07**: `PUT /v1/me/profile-form/answers` validates every submitted answer against its question's CURRENT type, options, limits and required flag, in one transaction with no partial write; it refuses an unknown, archived or other-tenant question id, and refuses a save that leaves an active required question without an answer, with errors keyed by question id (400 `VALIDATION_FAILED`, `details.profileForm = 'answers_invalid'`). *(D-585)*
- [x] **PFORM-08**: Questions and answers are tenant-isolated: every policy, the composite foreign key `(tenant_id, question_id)` and the membership leg of the insert policy refuse another tenant's rows; each policy has a two-tenant negative test next to its positive control, on the single-database and the two-database lane, and every new route has an entry in the isolation inventory. *(D-593)*
- [x] **PFORM-09**: Completeness is computed by one SQL rule (`app.profile_form_missing`): a member is complete when every active required question has an answer row; no flag or counter is stored; creating a required question, turning an optional one required or reactivating a required one reopens the form for members lacking the answer, existing answers are kept, and making a question optional or archiving it frees those it held. *(D-585)*
- [x] **PFORM-10**: For a `member` with a pending required question, `requireAuth` answers every route outside the allow-list with 403 `PROFILE_FORM_PENDING` carrying only `details.tenantName`; the pending fact is read in the SAME statement as the membership lookup (no second round trip); the gate never writes `memberships.status`, the profile or any content and never revokes the Supabase session. *(D-581)*
- [x] **PFORM-11**: The gate spares and releases: `admin_tenant`, `support_tenant` and `super_admin` are never gated; a tenant with the module off, with no active required question, or whose required questions were all archived or made optional gates nobody and keeps all answers; `blocked` and the payment `cut` outrank the form (a cut member gets `SUBSCRIPTION_PENDING`); the allow-list is exactly the bootstrap and the form's own read and save routes. *(D-584, D-589, D-581)*
- [x] **PFORM-12**: `GET /v1/me/bootstrap` carries an additive `profileForm` block (`pendingRequired`, `newOptional`; absent when the module is off or the role is not `member`); `bootstrapRedirectPath` maps `PROFILE_FORM_PENDING` to `/completar-perfil`; `requireBootstrap` redirects a member with `pendingRequired > 0`; the counters BFF and `LiveShell` take an open app to the form without a reload; the form screen itself never redirects to itself. *(D-581)*
- [x] **PFORM-13**: Entry paths: sign-up and join send no answers and are unchanged; a new member, an existing member who never completed the profile, and a member who completed photo, bio and Instagram before the form existed all land on `/completar-perfil` on the next app open when a required question is unanswered, and answer only what is missing; a tenant with no required question signs members up and lets them in exactly as today. *(D-580, D-585)*
- [x] **PFORM-14**: One screen: `/completar-perfil` lists all active questions in the admin's order, pre-filled, required marked, with one "Salvar"; the mode (first, returning, edit) is decided by the server from the data, never from the URL; a form change during typing returns 409 `CONFLICT` (`details.profileForm = 'form_changed'`) with the fresh list in `details.form` and the member's typed answers for surviving questions are kept. *(D-582)*
- [x] **PFORM-15**: After a successful save the member goes to the `next` destination only if it is a same-origin relative path validated on the web server (single leading `/`, no `//`, no `\`, no scheme, at most 500 characters, not `/completar-perfil` or an `(auth)` route), else to `/inicio` (`/perfil` in edit mode); an invalid `next` is ignored silently and never echoed. *(D-583)*
- [x] **PFORM-16**: A new optional question never gates; a member sees a dismissible "Há perguntas novas" notice on `/perfil` (members only, module on); "Agora não" is stored server-side (a column on `member_profiles`) with batch granularity, so it survives reinstall and other devices, and a later new optional question brings it back. *(D-586)*
- [x] **PFORM-17**: Once a question has answers its type and its answered options are locked (options may be added, not renamed or removed; "Outro" cannot be switched off while "Outro" answers exist; number/date limits may only widen), title, help text and required stay free, and "show on profile" may not go from private to public; each rule is enforced by the service with a coded 409 and by a database trigger; "replace" (create new plus archive old) is one transaction and a failure leaves the old question active. *(D-587, UI-D-574, UI-D-575)*
- [x] **PFORM-18**: An answer is readable only by its owner, by `admin_tenant` and `support_tenant` of the same tenant, and, for an active question flagged show-on-profile, by other members of the same tenant through `GET /v1/members/{id}/profile-answers` (strict payload; one indistinguishable 404 for an unknown, other-tenant, blocked, removed or staff target and for the module off); the form shows "Esta resposta aparece no seu perfil." from the server flag; `member_profiles_tenant_select` is not inherited. *(D-593)*
- [x] **PFORM-19**: The staff (`admin_tenant`, `support_tenant`) read every answer of a `member`-role target, archived questions included, on the member's page; a member never receives another member's private answer. *(D-593)*
- [x] **PFORM-20**: A member reads and edits her own answers from "Minhas respostas" on `/perfil` (members only, module on), each row marked when public, through the same screen and the same save route. *(D-582)*
- [x] **PFORM-21**: `admin_tenant` exports the answers as CSV (one row per live `member`-role membership, active and blocked, invited, staff and deleted excluded: name, e-mail, one column per question, archived included); the response is streamed in keyset pages; every cell beginning with `=`, `+`, `-`, `@`, tab or carriage return is neutralised; one `moderation_log` row (`profile_form_exported`) is committed before the first byte; `support_tenant` and `member` are refused 403. *(D-595)*
- [x] **PFORM-22**: Answers carry `membership_id` and `user_id` with `on delete cascade`, so deleting the membership or the identity removes them with no extra path; the builder shows the LGPD warning when a question is created and has no purpose field. *(D-594)*
- [x] **PFORM-23**: The builder reads aggregates only (answers per question and per option, `{ total, complete }`, and the "N membros vão precisar responder" impact for a change that reopens the form); it never returns an individual member's answer; a failed impact read blocks the write. *(D-585, UI-D-576)*
- [x] **PFORM-24**: Two admins editing the same form do not overwrite each other (a per-question `revision`, 409 on mismatch; all admin writes of one tenant serialise on an advisory lock), and a member save locks the questions it answers `FOR SHARE`, so a type, option or visibility change and an answer never interleave.
- [ ] **PFORM-25**: The migrations are additive and fan out: the new tables, functions and CHECK widenings live in `supabase/migrations` only, apply idempotently through `migrateAll` to every project, a project behind the image is held out (`updating`) until current, the old `_gated` functions stay for one release (their drop is a deferred follow-up migration), and no tenant is backfilled. *(D-596)*
- [ ] **PFORM-26**: Every new screen is mobile-first (390px design, 320px must not break), fully pt-BR from the catalog, 44px targets, in the prototype's language, and no UI task starts before sketch gate `016` carries `approved: true` pasted by the user. The one exemption is the export's Moderação log copy and nothing else: the row sentence and the "Exportações" filter chip (two catalog lines) plus the icon and map entries for `profile_form_exported` in the web's exhaustive maps, which add no layout and without which those maps stop compiling (planner assumption A-12-MOD); Igor still reviews them as manual row M6 before the phase closes. *(UI-04 as a gate reference only, D-417)*

Phase 12.1 extends the form with steps and conditional questions (D-620..D-636; it reverses D-582 for the first fill and the return).

- [x] **PFORM-27**: A form has steps: a tenant-owned `profile_form_steps` row (title 1 to 60 characters, position, revision), at most 10 per tenant; every question belongs to exactly one step; the questions that exist at release move into one default step by an idempotent, expand-only backfill (the title Igor confirms, default "Informações gerais"); a form with one step renders and behaves exactly as in Phase 12. *(D-627, D-633)*
- [x] **PFORM-28**: `admin_tenant` creates, renames and deletes steps (a step that holds an active question, and the only step, cannot be deleted; the archived questions of a deleted step move to a surviving one), moves a question between steps and reorders steps and questions; the form's order stays ONE global `position` sequence written in one statement, and `PUT /order` accepts the legacy flat body for one release, only on a one-step tenant. *(D-623, D-627, D-633)*
- [x] **PFORM-29**: A question carries at most ONE condition (the opener's question id plus a set of option ids, or true or false for yes/no; the question appears when ANY listed answer is present); only dropdown, multiple choice, single choice and yes/no questions open others, the opener carries no condition and comes earlier in the form (the same step earlier, or an earlier step), "Outro" opens nothing, and a write or a reorder that breaks a rule is a coded refusal (`condition_invalid`, `condition_order`) that names the pair. *(D-620, D-621, D-622, D-623)*
- [x] **PFORM-30**: `app.profile_form_missing` counts a required, active question without an answer only when the member SEES it (no condition, or the opener's answer overlaps the condition's options), still one SQL function behind the same `_gate` twins and the same single round trip, with no per-type logic and no recursion; a tenant with the module off still pays one primary-key probe. *(D-631)*
- [x] **PFORM-31**: A question that already has answers cannot gain or change its condition (database trigger code PF006 and the service refusal `condition_locked`; removing a condition is always allowed); a question that still opens active others cannot be archived, deleted, retyped or lose an option a condition references (PF007 and a coded 409 that carries the dependents), and a shown question cannot be reactivated under an archived or ineligible opener. *(D-625, D-632)*
- [x] **PFORM-32**: `PUT /v1/me/profile-form/answers` accepts an optional `stepId`: it validates and saves that step's visible questions, keeps the per-value validation and the `formEtag` conflict check, no longer refuses for a required question outside the step, ignores a value sent for a hidden question and answers `{ missingRequired, missingQuestionIds }`; the hard gate still releases only when nothing visible and required is missing, and a save without `stepId` behaves as in Phase 12. *(D-629, D-631)*
- [x] **PFORM-33**: Stored equals visible: in the same transaction as the member's save, the answers of every question that no longer applies, active or archived, are deleted by a claims-scoped database function that can only touch her own answers, so the public block, the staff view, the CSV and the counts need no visibility filter; saving twice changes nothing. *(D-624, D-636)*
- [x] **PFORM-34**: The member's first fill and return are a stepper over the steps she actually has (a step with no visible question is skipped; the return shows only steps with something missing): "Etapa x de y", "Avançar" saves the step, "Voltar" never saves, "Concluir" on the last step, a question that opens appears in place with focus kept on the opener, and the stepper jumps to the first step with something missing when the server still reports one. *(D-621, D-628, D-629, D-630)*
- [x] **PFORM-35**: Edit from "Minhas respostas" is ONE scrollable screen with every step that has a visible question stacked under its title and a single "Salvar"; a form with one step looks exactly as in Phase 12. *(D-630)*
- [x] **PFORM-36**: Before any save that would delete a stored answer the member is shown which questions (titles only) and must confirm; cancelling saves nothing and the dialog never shows an answer value. *(D-626)*
- [x] **PFORM-37**: The builder shows steps as wells that hold their questions (one step is Phase 12's flat list), the step sheet to create, rename and delete, the condition editor and the step field in the question sheet, the "Condicional" and "Abre N perguntas" markers, one refusal list for archive, delete, retype and option removal, and the admin preview that follows steps and conditions. *(D-621, D-632, D-635)*
- [x] **PFORM-38**: The admin impact dialog, the form summary and the new-optional notice count only members who SEE a question (a new impact change `remove_condition` exists); the summary's `complete` equals the number of members the gate releases. *(D-634)*
- [x] **PFORM-39**: The readers need no filter on stored answers: "Minhas respostas" omits a question that does not apply, the staff view reads "Não se aplica" (the staff row carries its condition), the public block is untouched, and the CSV keeps one column per question (archived included) with an empty cell where a question never applied. *(D-634, D-624)*
- [x] **PFORM-40**: The limits live in `PROFILE_FORM_LIMITS` (30 questions, 10 steps, step title 60) and the database CHECKs read them; the three new migrations are expand-only and fan out to every project (the `step_id` backfill, the default-step trigger, the `_v2` lock beside the old one for one release), and the tenant move engine copies the self-referencing questions table. *(D-633, D-596)*
- [x] **PFORM-41**: One pure visibility function in `@rede-social/contracts` decides what the stepper, the preview and the readers draw, and a parity table pins it against the SQL gate and the purge on the same rows. *(D-621, D-631)*
- [x] **PFORM-42**: Every new screen is mobile-first (390px design, 320px must not break), fully pt-BR from the catalogs, 44px targets, in the prototype's language, and no UI task starts before sketch gate `018` carries `approved: true` pasted by the user. The one exemption is a compile-only prop and mapper edit of the admin preview in plan 12.1-11 that adds no layout, string or style (planner assumption A-12.1-PLUMB); Igor reviews it with the phase. *(UI-04 as a gate reference only, D-635)*

Phase 12.2 replaces the per-question condition of Phase 12.1 with branches: one condition (an opener question and the answers that open it) that holds several questions, nested up to three levels, drawn by a read-only "Fluxo" view (D-640..D-653; it reverses D-621 and D-622 of Phase 12.1 and extends D-623..D-636).

- [x] **PFORM-43**: A branch is a tenant-owned `profile_form_branches` row: one opener question, the set of answers that open it (1 to 20 tokens, option ids or `true`/`false`, ANY of them opens it), an optional name (1 to 60 characters, shown only to the admin, never to a member), a revision and an archive state; a question points at its branch with `branch_id` (at most one); the API and the contracts stop accepting a per-question `condition` (the 12.1 condition columns stay unused for one release and a write to them is refused), and one opener may hold several branches. *(D-640, D-641, D-642)*
- [x] **PFORM-44**: Only dropdown, multiple choice, single choice and yes/no questions open a branch ("Outro" opens nothing); an opener may itself sit in a branch; the opener comes strictly before every question of its branch in the form order (the same step earlier, or an earlier step) while the branch's questions may sit in different steps; a write or reorder that breaks a rule is a coded refusal (`condition_invalid`, `condition_order`) that names the pair. *(D-641, D-643, D-620)*
- [x] **PFORM-45**: A chain of branches is at most `PROFILE_FORM_LIMITS.branchDepth` (3) deep, refused by the service and by a database trigger that raises PF008 (a cycle is a chain that never ends and is refused the same way); a form holds at most `PROFILE_FORM_LIMITS.branches` (15) active branches (`branch_limit`). *(D-644)*
- [x] **PFORM-46**: `app.profile_form_missing` owes a required, active question only when EVERY branch on its chain is open for the member (the opener of each branch holds an answer whose tokens overlap that branch's set): one SQL function behind the same `_gate` twins and the same single round trip, a fixed-size join with no recursion, and a tenant with the module off still pays one primary-key probe. *(D-644, D-631)*
- [x] **PFORM-47**: Stored equals visible down the chain: in the same transaction as the member's save, `app.profile_form_purge_closed` deletes the answers of every question (active or archived) whose chain has a closed branch, so closing a branch also erases everything below it; it takes the member from the claims, accepts no id, never reads a branch's archive state, and saving twice changes nothing. *(D-645)*
- [x] **PFORM-48**: The locks extend to branches: a branch with any answered question (active or archived) cannot change its opener or its answers (`condition_locked`, PF006); a question with answers cannot enter, leave or change branch; an opener with an active branch hanging on it cannot be archived, deleted, retyped or lose a referenced option (`has_dependents`, PF007) and the 409 lists the branches with their question titles; undoing a branch is always allowed. *(D-646, D-653)*
- [x] **PFORM-49**: `admin_tenant` creates a branch from an opener, edits its answers and name, undoes it (its questions stay and become always visible; the impact count tells how many members must answer), archives it (the branch, its questions and the branches inside leave the form; refused while a branch inside it has answers) and reactivates it as a block; a reactivation refusal names the one thing to reactivate first. *(D-651, D-653)*
- [x] **PFORM-50**: The form order is the tree: inside a step the questions of a branch are consecutive, right after the opener when both are in the same step, a branch moves as a block and a nested branch sits inside its parent's block; every layout write rewrites positions to follow the tree in one set-based statement under the admin lock and the canonical lock order (steps, questions, branches), and the placement helper of quick 261106-ei5 is gone. *(D-652, D-643)*
- [x] **PFORM-51**: The member form carries the branches (opener, tokens, never a name) and each question's `branchId`; `formEtag` changes with any branch edit and any branch move; the per-step save recomputes visibility over the chain in form order and ignores a value sent for a hidden question; `missingQuestionIds` has the same length as the SQL count. *(D-644, D-645)*
- [x] **PFORM-52**: The admin impact dialog, the form summary and the new-optional notice count only members who SEE a question through its whole chain (impact kinds `undo_branch` and `reactivate_branch` exist); "Minhas respostas" omits, and the staff view reads "Não se aplica" on, a question hidden by any branch above it; the public block and the CSV need no filter. *(D-645, D-653)*
- [x] **PFORM-53**: WR-06 of the 12.1 review: a question shown on the member's public profile cannot have, anywhere on its chain, an opener that is not shown (`public_under_private`, PF009); the opener cannot be made private, re-pointed or moved under a private opener while such a public question hangs on it. Default decision PU-1 (refuse), confirmed by Igor in the sketch review. *(D-646)*
- [x] **PFORM-54**: One pure visibility function and one pure tree-order function live in `@rede-social/contracts`, and a chain parity table pins them against the SQL gate and the purge on the same rows (depth 1, 2 and 3 trees, stale deeper answers, any-of, "Outro", a broken tree). *(D-644, D-652)*
- [x] **PFORM-55**: The migrations are expand-only and fan out: the branches table, `branch_id`, the deferrable foreign-key pair, `app.profile_form_lock_active_v3` and `app.profile_form_lock_branches`, the replaced gate, purge and guard (same signatures), and the lossless conversion of any 12.1 per-question condition into branches commit in one custom file; the 12.1 columns and `_v2` stay one release; the tenant move copies the branches/questions circular pair in one deferred group. *(D-640, D-644, D-596)*
- [x] **PFORM-56**: The builder list draws branches as indented blocks under their opener (rail, strip, "Abre N perguntas" pill, add-to-branch footer), reorders by blocks, offers the Lista | Fluxo selector only when the form has a branch, and the question sheet replaces the condition editor with "Ramo" and "Ramos desta pergunta" ("Criar ramo"). *(D-647, D-651, D-652)*
- [x] **PFORM-57**: The branch sheet creates and edits a branch (opener, answers, optional name, locked state), "Desfazer ramo" and "Arquivar ramo" confirm with their impact, refusals list branches grouped with their question titles, and the Arquivadas tab shows archived branches as groups with "Reativar ramo". *(D-646, D-653)*
- [x] **PFORM-58**: The Fluxo is a read-only vertical tree by branch (answers written on the connection, step as a pill, no horizontal scroll at 320px) whose nodes and edges open the existing question and branch sheets. *(D-647, D-648, D-649)*
- [x] **PFORM-59**: In the member form (and the admin preview, which is the same component) the visible questions of a branch appear and leave as one block with focus kept on the opener and one polite announcement; closing a branch closes everything below it; the erase dialog lists, flat and in form order, the titles of the ACTIVE closed questions that had answers. *(D-645)*
- [x] **PFORM-60**: Every new screen is mobile-first (390px design, 320px must not break), fully pt-BR from the catalogs, 44px targets, in the prototype's language, and no UI task starts before sketch gate `019` carries `approved: true` pasted by the user. *(UI-04 as a gate reference only, D-650)*

### Backend pendencies of the November front

Phase 12.3 turns the ten items of Part 1 of the team's document "O que mudou no front" (branch `ATUALIZAÇÕES-NOVEMBRO`, merged locally as `be6374a3`) from front-only previews and per-device cookies into facts the backend keeps, in four blocks (A: the track texts; B: the second covers; C: the store's featured product, featured list, categories and product category; D: the phone menu), with the web released once after the last block's API (D-690..D-700; OQ-1..OQ-6 are the planner's recorded answers to the research's open questions, written into the plans).

- [x] **NOVF-01**: `GET /v1/courses/learn/tracks` returns each active track's `subtitle`, `audience` ("Para quem é") and `description` as strings that may be empty (never null, never omitted), read from the existing `course_tracks` columns with no migration; the web's admin-only local preview of the three texts is gone, so every member sees what the admin wrote. *(item 1.1; D-699 block A, D-696, D-695)*
- [x] **NOVF-02**: A track and a course keep an optional second image, the "Topo" (`top_cover_asset_id`), written by create and edit with the same cover validation as `cover_asset_id` (a foreign or unknown asset is the bare 404, a wrong purpose, kind or status a 400 with `top_cover_invalid`), returned by the admin detail and by the member reads as `topCoverAssetId` (null when empty); the API never computes a fallback, the web falls back to the card cover, and the track and course forms send the second image as its own upload. *(items 1.2, 1.3; D-696, D-699 block B)*
- [x] **NOVF-03**: A module keeps two optional images, its card cover and its "Topo" (`cover_asset_id` and `top_cover_asset_id`: `course_modules` has no cover column today, OQ-1), written by create and edit module and returned by the admin module view and by the member curriculum, which gets the covers from one extra statement because `app.course_outline()` is not changed; the web falls back to the course's cover. *(item 1.4; D-696, D-699 block B)*
- [x] **NOVF-04**: An event keeps an optional vertical poster (`poster_asset_id`, 4:5), written by create and edit and returned with its variant ladder (`posterAssetId`, `posterVariantWidths`) by the list, the detail and the edit read; the whole-event `PUT` counts a poster-only change as a change, the events list uses the poster and the event page keeps the horizontal cover. *(item 1.5; D-696, D-699 block B)*
- [x] **NOVF-05**: The store keeps one "Destaque da loja" product per tenant (`store_front.promo_product_id`), written by `PUT /v1/store/front/promo` behind `store.product.manage` through the tenant lane under RLS, and read by every member through `GET /v1/store/front` only while that product is active; an archived or deleted product is dropped at read time and "Mais recente da loja" (null) clears it. *(item 1.6; storage is a small RLS table, not `tenant_modules.settings`; D-695, D-696, D-699 block C)*
- [x] **NOVF-06**: The store keeps up to five "Em destaque" products in order (`store_front.featured_product_ids`), written by `PUT /v1/store/front/featured` (no repeats, each an active product of the tenant, `featured_invalid` and `too_many_featured`) and returned in the admin's order with only active products; "Usar os mais recentes" clears the list. *(item 1.7; D-695, D-696, D-699 block C)*
- [x] **NOVF-07**: The store keeps its own categories per tenant as rows (a stable slug minted once and unchanged by a rename, a name of at most 30 characters, one of 20 icons, a position; at most 20; names unique case-insensitively per store), edited through the whole-list `PUT /v1/store/categories` under a row lock; the eight built-ins are real rows seeded once per store (a marker row claims the seed, so an admin who deleted any or all is never re-seeded) in every project, driven by the products and the caller present in the project and never by `tenant_modules` rows or a trigger; deleting a category leaves its products with none; the limits live in the store contract. *(item 1.8; D-690, D-691, OQ-4, OQ-6)*
- [x] **NOVF-08**: A one-time initial load inside the migrations of every project puts each existing product into the category `guessStoreCategory` names (no match: "outros"), only for products with no category of the tenants it just seeded, without touching `updated_at`; the SQL rule `app.store_guess_category` and the TypeScript rule are pinned to each other by one shared corpus; the load function stays owner-only and a second run writes nothing. *(D-692, costly)*
- [x] **NOVF-09**: A product keeps an optional category tied to the categories table (`store_products.category_id`, `on delete set null`); create and edit accept it by slug (absent on create = the server applies the name guess, `null` = "Sem categoria", an unknown slug = `category_invalid`), the card and the page return it as `category` (the slug, absent when none, replacing the fixed enum of eight), and the web's name-guess fallback is gone. *(item 1.9; D-693, D-694, OQ-2, OQ-3)*
- [x] **NOVF-10**: The tenant keeps the phone menu its admin arranged in `tenants.branding.phoneMenu` (absent = the shell's own menu, no migration, no backfill), saved and cleared by `PUT` and `DELETE /v1/admin/branding/phone-menu` behind `tenant.manage`, validated on the server with the rules of the web (bar 2 to 6, top at most 2, Início in the bar, Perfil never at the top, the key pattern, at most 16 keys per list, no key in two lists), returned by the bootstrap inside the tenant's branding and never by the public by-host answer, applied for every member on the phone, and preserved by the logo, colour and icon saves; one menu per school for every role. *(item 1.10; D-697, D-698, OQ-5)*
- [x] **NOVF-11**: Every new table, column, route and query carries a cross-tenant negative (pgTAP and integration) and joins the inventories it breaks; the web deletes the per-device cookies of the featured product, the store setup, the product categories and the phone menu and reads the API; the release runs migrations on every project first, then the API and the worker, then the web once after block D's API, with one section per block in `docs/DEPLOY.md`; `docs/pendencias-backend.md` marks the ten items done; the real-phone and production steps are the owner's ledger rows. *(D-695, D-696, D-699, D-700)*

### Native app

Phase 13 (post-MVP and additive). Each tenant gets its own native iOS and Android app: stage 1 is a native shell (Expo SDK 58 with a web view) around the web's own screens, fixed to the tenant's host, with native push, links that open the app, a re-open lock, the unread number on the icon, camera and library, native share, a saved last feed read offline, the account deletion flow the stores require, a per-store purchase switch, the minimum report and block slice the stores require, an App tab in the platform panel and a protected per-tenant build and release path. Screens rebuilt 100% natively (stage 2), in-app purchase, the platform panel inside the app and a 'Gerar app' button stay out. The web, the PWA and the API keep working unchanged for a browser except where a decision says otherwise (D-616 adds report and block for browser users too). Decisions D-600..D-619 (`13-CONTEXT.md`), UI-D-600..UI-D-641 (`13-UI-SPEC.md` and `13-UI-SPEC-ADDENDUM.md`). Names confirmed in planning: the contracts subpath `@rede-social/contracts/native`, the user-agent token `RedeSocialApp/<version> (<ios|android>)`, the request header `x-rede-app-platform`, the command `pnpm platform:app-release`.

- [ ] **NATIVE-01**: The `apps/mobile` workspace (Expo SDK 58 with `react-native-webview`) opens only the tenant's primary host (and the verified aliases the by-host answer lists) in the web view; any other host, `mailto:`, `tel:`, store links and every `checkoutUrl` open in the system browser and never in the view; the shell is fixed to its tenant with no community picker (D-600, D-608)
- [ ] **NATIVE-02**: The build derives from the tenant record and never from arguments: store name (cut at 30 on a word), icon label (the manifest `short_name`, at most 12), icon, splash, host, bundle id and application id (default: the reverse of the primary host, valid for both stores, editable only until the app is marked published) (D-607)
- [ ] **NATIVE-03**: The shell marks every request with the user-agent token `RedeSocialApp/<version> (<ios|android>)`; `isNativeApp()` reads it after mount; inside the app the install gate, the iOS home-screen hint, the Android install button and the Web Push controls never render and the service worker is not registered; in a browser the server HTML and the first client render are byte-identical to today, proven by a test per touched component (D-603)
- [ ] **NATIVE-04**: Sign-in, sign-up, recovery, invite acceptance and the session are the web's own pages unchanged inside the app; the session cookie survives a force-quit and a restart; a session whose membership is another tenant's is refused as `TENANT_HOST_MISMATCH`; every refusal (`MEMBERSHIP_BLOCKED`, `MEMBERSHIP_INVITED`, `SUBSCRIPTION_PENDING`, `PROFILE_FORM_PENDING`, `TENANT_*`) lands on the web's own screen (D-608)
- [ ] **NATIVE-05**: One typed, versioned, zod-validated bridge (`web -> native` through `ReactNativeWebView.postMessage`, `native -> web` through an injected `rede-native` event) lives in `@rede-social/contracts/native`; a message from an origin other than the tenant's, an unknown `type`, a bad shape, an oversized one or one beyond 20 per second is dropped without effect (D-600)
- [ ] **NATIVE-06**: Native screens that need no web page: splash, 'Sem internet' and 'Não foi possível abrir' (chosen by what failed, with a retry that also fires on reconnect and coalesces), 'Atualize o app' (blocking, store link) and the 4dp loading bar; they paint from a cached, schema-validated branding record baked into the build (D-612)
- [ ] **NATIVE-07**: A public, unauthenticated read answers `{ minVersion, storeUrl }` per platform for the tenant; an installed app below `minVersion` shows 'Atualize o app'; a failed, slow or malformed check never blocks opening the app
- [x] **NATIVE-08**: `push_subscriptions` accepts native devices (new `kind`, `platform`, `app_environment`, `app_version`; `p256dh` and `auth` nullable under a CHECK that keeps web rows complete); web rows and `app.push_subscription_upsert` keep working untouched; pgTAP proves a two-tenant negative on native rows (D-606)
- [ ] **NATIVE-09**: The save and delete routes (`/v1/notifications/push-subscriptions` and the BFF `/api/push/subscriptions`) accept a native token through an additive contract (the web shape still parses unchanged); the token is shape-checked per kind, never run through the push-service URL allow-list; saving moves a token between members like the web upsert (D-606)
- [ ] **NATIVE-10**: The worker sends native pushes: APNs directly over HTTP/2 with the tenant's own key (ES256 provider token refreshed every 20 to 60 minutes, topic = bundle id, sandbox or production per device) and FCM HTTP v1 for Android with the platform sender account; outcomes map to sent, gone, dropped or retry through the existing report and retry path and a credential problem of ours never deletes a device; CI uses fake transports (D-606)
- [ ] **NATIVE-11**: After the first sign-in the web shows the branded explainer; only 'Ativar' fires the system prompt (through the bridge); 'Agora não' never re-opens it by itself; Configurações shows on, off and denied (with 'Abrir ajustes'); logout deletes this device's token and clears the stored answer (D-614)
- [ ] **NATIVE-12**: Tapping a native notification (app killed, in the background or open) opens the payload's same-origin path in the view; any other value is ignored and opens Início (D-606)
- [ ] **NATIVE-13**: The app icon badge equals the bell counter (unseen notifications plus unread conversations) on every counter change and in every push payload, and clears at 0 (D-613b)
- [ ] **NATIVE-14**: The web serves `/.well-known/apple-app-site-association` and `/.well-known/assetlinks.json` per host from the tenant's App data: public, HTTP 200 with no redirect, JSON, answered before the session and project-coordinate gates, a 404 for a platform whose data is incomplete, and invisible in behaviour to a browser (D-611, D-603)
- [ ] **NATIVE-15**: The build bakes `applinks:<primary host>` and an `autoVerify` intent filter for that host and no custom URL scheme; `/auth/confirm`, shared post links and the other member paths open the app when it is installed and the browser when it is not; inside the app the link loads in the existing view so the session lands in the app (D-611)
- [ ] **NATIVE-16**: Posting with the camera and the library works through the web's file inputs (permission strings declared per tenant), and the web's share button opens the native share sheet through the bridge on both platforms (D-612)
- [ ] **NATIVE-17**: A 'Bloqueio do app' switch in Configurações (app only, off by default) enables a Face ID, fingerprint or passcode lock on a cold start and after 60 seconds in the background; the phone passcode is always accepted; 'Sair da conta' is always offered; a privacy cover hides the content in the app switcher while the lock is on; logout clears the lock; the lock is a UI gate, not authentication (D-613a)
- [ ] **NATIVE-18**: Offline reading is owned by the shell: after each successful Início load the page hands a bounded feed snapshot (at most 20 posts) over the bridge, the shell stores it app-privately and, when the first load fails with the device offline, shows a native read-only list under the 'sem internet' banner; every write is simply unavailable; the snapshot is replaced on each successful load, expires after 30 days and is erased on logout and whenever the sign-in screen renders; with no snapshot the native load-failure screen shows (D-613c, D-618)
- [x] **NATIVE-19**: A member can request deletion of their account with their password (authenticated, re-verified, rate limited): the account is deactivated at once (sessions revoked; out of lists, counters, fan-out and push; no new activity), a 14-day deadline is stored, the last administrator is refused (`LAST_ADMIN`), and the answer carries the deadline and never personal data (D-609, D-610)
- [ ] **NATIVE-20**: Signing in within the 14 days cancels the request and Início raises the 'Exclusão cancelada' toast once; only a token issued after the request can cancel it; after the deadline sign-in fails as wrong credentials (D-610)
- [x] **NATIVE-21**: An idempotent job anonymises accounts whose deadline passed: it sends the completion e-mail BEFORE the address is erased, soft-deletes the Auth account so the address is reusable, removes the name, photo, bio, Instagram, profile-form answers and devices, keeps posts and comments as 'Membro removido', and keeps purchase and access-grant rows without personal data; a two-tenant negative test proves it touches only the due tenant's rows (D-609)
- [ ] **NATIVE-22**: The delete flow exists in the browser and the app: the row under 'Editar perfil', the page, the confirmation dialog (with the sentence that deleting the account does not cancel a gateway subscription), the 'Exclusão agendada' screen, and a public `/excluir-conta` page explaining the process (the web link Google Play's Data safety form asks for) (D-609, D-610)
- [ ] **NATIVE-23**: A product's `checkoutUrl` opens in the phone's system browser; no card is taken in the app and there is no in-app purchase (D-615)
- [ ] **NATIVE-24**: Each tenant has a switch per store (iPhone, Android), stored in the control plane and OFF by default in both (D-617), that decides whether the app shows purchase; the bootstrap carries `purchaseVisible` (always true for a browser, false for an app whose switch is off or unknown); when false, price, buy button, purchase dialog and checkout link are absent from the DOM and a neutral padlock shows; members with access are unchanged; turning a switch ON in the App tab needs a confirmation (D-615, D-617)
- [ ] **NATIVE-25**: The 'App' tab `/plataforma/tenants/[id]/app` (`super_admin` only, before Status) shows the state pill, identity, store accesses, links data and verdicts, purchase switches, listing and the ten-step checklist, with the state derived by a pure function (D-605, D-607)
- [ ] **NATIVE-26**: The App Store Connect key, the Google Play service account and the Apple push key are write-only: sealed under the master key (AAD `<rowId>:<kind>`), format-checked before replacing a held value, never returned by any read, log, URL or toast; reads expose only `held` and `heldAt` (D-605, D-539)
- [x] **NATIVE-27**: Signing material the platform generates (the iOS distribution key and certificate and the Android upload keystore) is created by the release command on first use, sealed per tenant before any build uses it, never entered or shown, and reused by every later build; first-use generation is serialised per tenant (D-605)
- [ ] **NATIVE-28**: One command (`pnpm platform:app-release <slug>`, started by the operator and run by a manually dispatched, environment-protected GitHub Actions workflow on macOS and Ubuntu runners) builds a tenant's iOS and Android app from the sealed data, registers the ids and capabilities, signs, and uploads to TestFlight and Google internal testing only, never submitting for review; a `--dry-run` against fake store APIs runs in CI; no secret appears in a log or artifact; a static guard enforces the workflow's safety rules (D-605, D-619)
- [ ] **NATIVE-29**: The platform assembles the store listing: a pt-BR description from a template without any purchase wording, the store questionnaire answers (age, user-generated content, web access), the privacy-policy URL from the tenant, a least-privilege reviewer account (sealed, rotatable password) and the English Review Notes; screenshots, the creation of the app records and the console questionnaires are checklist steps (D-607)
- [ ] **NATIVE-30**: The pilot tenant's app is published in the App Store and Google Play with a working reviewer account (human proof recorded in the phase's manual-proofs document; Phase 13 closes at stage 1) (D-601)
- [ ] **NATIVE-31**: A member can report a post or a comment (five fixed reasons and an optional note; one report per member and item; never their own content) in the browser and the app, and the tenant's `admin_tenant` (permission `moderation.manage`) works a reports list and resolves each report by ignoring it, removing the content through the existing removal path (with its moderation-log row) or blocking the author through the existing admin block; neither the author nor the reported is told. Pulled from Phase 11 by D-616 because Apple 1.2 and Google's user-generated-content policy require it before submission; covers MODER-05 in part (posts and comments only)
- [x] **NATIVE-32**: Everything is additive: new bootstrap fields are `.optional()` or `.default(...)`, new contracts parse the old shapes, every new tenant-scoped table has RLS plus pgTAP coverage, every new control-plane table has RLS on and zero policies, and an app below the API's `minVersion` is the only break the API ever forces (D-603)
- [ ] **NATIVE-33**: A member can block and unblock another member (a `member` only; the tenant's staff cannot be blocked by a member) and the blocker stops seeing that member's posts and comments in the feed, Explorar, communities and comment lists, in the browser and the app, from a 'Membros bloqueados' list in Configurações; nobody is told. Pulled from Phase 11 by D-616; covers CHAT-07 in part (the block and the blocker's content filter; messaging, follow and the profile message button stay in Phase 11)
- [ ] **NATIVE-34**: Every prototype-less Phase 13 screen is mobile-first (390px design, 320px must not break), fully pt-BR from the catalogs (native strings from the native catalog), in the prototype's language, and no UI task starts before sketch gate `017` carries `approved: true` pasted by the user (UI-04, D-417)
- [ ] **NATIVE-35**: Every native, link, push and store proof is a human row recorded with evidence (device model, OS, build number, date) in `13-MANUAL-PROOFS.md` and `docs/phase-13-device-checklist.md`; nothing is inferred from CI, and a row without evidence stays blocked
- [ ] **NATIVE-36**: Before the plans that depend on a web view, link or signing assumption, nine real-device and real-domain spikes are run against the homolog host and recorded with a verdict, device and evidence in `13-SPIKE-RESULTS.md`

### Media

- [x] **MEDIA-01**: Uploads go directly from the browser to Supabase Storage using signed upload URLs brokered by the API (files never transit Cloud Run); the API confirms the upload and records the asset with tenant scope
- [x] **MEDIA-02**: Images are resized/compressed server-side (worker) into display sizes; original size and type limits are enforced (Supabase Free plan: 50 MB per file, no native transforms)
- [x] **MEDIA-03**: Videos are uploaded to a streaming vendor (Mux or Cloudflare Stream, chosen in the media phase) that transcodes and serves HLS with thumbnails; playback works on iOS and Android
- [x] **MEDIA-04**: Link unfurling runs server-side with an SSRF guard and caches title/description/image on the post

### Design Prototype (UI source of truth)

- [ ] **UI-01**: The app's visual language (tokens, typography, spacing, motion, component styling) follows the design team's prototype in `reference/frontend-design/`; shared primitives (Button, IconButton, Avatar, Badge, BottomSheet, ConfirmDialog, EmptyState, Input, Skeleton, Tabs, Toast, TopBar, BottomNav, PullToRefresh, SafeAreaWrapper) are ported into the kernel shared-UI package
- [x] **UI-02**: Feature screens are ported into their module package as each vertical phase is built, replacing mock data with API calls and keeping the prototype's interactions (double-tap like, comment sheet, infinite scroll, pull-to-refresh, swipe)
- [ ] **UI-03**: The prototype's hardcoded brand (hex literals, "Igor Alves" strings, `lib/nav.ts`) is replaced by tenant-driven theme variables, tenant display name and flag-driven navigation; the iPhone `DeviceShell` mockup is replaced by a real responsive app shell with a desktop layout
- [x] **UI-04**: Screens the prototype lacks (stories strip/viewer, admin composers, admin panel, platform panel, moderation, support inbox) are designed in the prototype's language and reviewed with the design team before implementation

### PWA & Platform

- [ ] **PWA-01**: The app is mobile-first and responsive on desktop, installable as a PWA (manifest + service worker), and works in standalone mode
- [x] **PWA-02**: On iOS, users are shown a short "Adicionar à Tela de Início" hint before push can be enabled, since Web Push on iOS requires installation
- [x] **PWA-03**: All UI text is pt-BR and centralized in a message catalog for future i18n
- [ ] **PWA-04**: GitHub is the source of truth: pushes deploy the Next.js app to Vercel and the API/worker to Cloud Run automatically, with separate preview/staging and production environments

## v2 Requirements

Deferred to future release. Tracked but not in current roadmap.

### Content & Social

- ~~**V2-CONT-01**: Members can create posts (per-tenant policy flip on FEED-08)~~ — promoted to Phase 9 (post-MVP) via the `social` module, 2026-09-25; specified as SOCIAL-01..SOCIAL-10, FOLLOW-01..FOLLOW-06 and EXPL-01..EXPL-06 at Phase 09 planning, 2026-10-19 (the `social` module supersedes the per-tenant policy flip)
- ~~**V2-CONT-02**: Members can create communities~~ — promoted to Phase 10 (post-MVP) via the `social` module (only the creator publishes in it), 2026-09-25; private/opt-in communities using COMM-02's membership table remain V2; specified as MCOMM-01..11, MPUB-01..07 and MSTORY-01..09 at Phase 10 planning, 2026-11-10
- **V2-CONT-03**: Pin post to top of feed/community
- **V2-CONT-04**: Scheduled publishing of posts
- ~~**V2-CONT-05**: Story seen/unseen ring and admin "who viewed" list~~ — seen/unseen ring promoted to V1 as HIGHLIGHT-06 (Phase 05.2), 2026-09-25; the admin "who viewed" list remains V2
- **V2-CONT-06**: Emoji reactions instead of plain like

### Chat & Notifications

- ~~**V2-CHAT-01**: Member-to-member chat on the same conversation schema~~ — promoted to V1 as CHAT-06 (Phase 11, post-MVP), 2026-09-25
- **V2-CHAT-02**: Attachments, read receipts, typing indicator, canned replies *(voice messages were promoted to Phase 12.5 as VOICE-01..37 on 2026-11-17; attachments of other kinds, read receipts and typing stay here)*
- **V2-NOTIF-01**: Per-category × per-channel notification preferences with quiet defaults
- **V2-NOTIF-02**: Grouped notifications ("Ana e mais 3 curtiram")
- **V2-NOTIF-03**: E-mail and WhatsApp channels

### Events

- **V2-EVENT-01**: Check-in time window enforcement with admin manual override; QR / geofence check-in
- **V2-EVENT-02**: Update/cancel notifications to confirmed attendees
- **V2-EVENT-03**: Attendance CSV export; "maybe" RSVP, capacity and waitlist

### Members & Compliance

- **V2-PROF-01**: Hide-me option for the member directory
- **V2-PROF-02**: Self-service account deletion / data export (LGPD Art. 18) — account deletion promoted to V1 as NATIVE-19..22 (Phase 13, D-609, D-610, 2026-11-03); data export stays here
- ~~**V2-MODER-01**: Member reports content with reason; admin reports queue~~ — promoted to V1 as MODER-05 (Phase 11, post-MVP), 2026-09-25
- **V2-MODER-02**: Keyword blocklist per tenant

### Platform

- **V2-PLAT-01**: Rotatable/revocable sign-up link
- **V2-PLAT-02**: Per-tenant PWA manifest (home-screen icon, name, splash)
- **V2-PLAT-03**: Offline shell with cached last feed; native gestures (pull-to-refresh, pinch-zoom) — the cached last feed is promoted in part to V1 as NATIVE-18 (Phase 13, D-613c, D-618, owned by the native shell)
- **V2-PLAT-04**: Tenant analytics dashboard (members, active 7d/30d, engagement, RSVP/check-in rates) — partly promoted by Phase 08.7 (INSIGHT-01..21: the member's own report and the tenant admin's panel from a nightly snapshot); new event tracking (sessions, views, reach, playback) stays here
- **V2-PLAT-05**: Tenant impersonation for `super_admin` (logged)
- **V2-PLAT-06**: Supabase Pro plan, staging + prod projects, native image transforms
- **V2-PLAT-07**: Users belonging to multiple tenants (relax ROLE-02 constraint) — retired by Phase 09.2 (D-533): one account per tenant; the Phase 08.1 flows that served it are removed in 09.2
- **V2-PLAT-08**: First-login profile completion nudge — partly superseded by Phase 12 (PFORM-01..26): a tenant's own profile form is now asked of every member after the first login through a hard gate for required questions and a dismissible notice for optional ones; the generic "complete your photo, bio and Instagram" nudge (`ProfileCompletenessCard`) stays as it is

## Out of Scope

Explicitly excluded. Documented to prevent scope creep.

| Feature | Reason |
|---------|--------|
| Tenant subdomains under the platform domain, or DNS automation on the customer's behalf | Every tenant brings a domain it owns (TENANT-01/07); the customer creates the CNAME/A records from the panel's instructions and TLS is issued by the host once verified |
| Billing / subscription checkout for tenants (a tenant paying the platform) | Tenants are provisioned by Rede Social; plan/status fields exist on the tenant record for later. A member buying from their own tenant's store is in scope (STORE-*), and since Phase 09.1 a member paying their own tenant through that tenant's gateway is in scope too (PAY-*); a tenant paying the platform stays out |
| Public (logged-out) post pages / SEO | Breaks the private-community promise and leaks tenant content; internal deep links only |
| Native iOS/Android apps | Superseded 2026-11-03: stage 1 (a native shell around the web's own screens, one app per tenant) is in scope as NATIVE-01..36 (Phase 13); screens rebuilt 100% natively (stage 2), in-app purchase, the platform panel inside the app and a 'Gerar app' button remain out of scope |
| Realtime everywhere (live like counters, presence) | Connection cost explodes per tenant/post; realtime only for chat and notification badge |
| Full offline mode with write queues | Conflict resolution across tenants; far beyond pilot needs |
| Gamification (points, levels, leaderboards) | Distorts behavior in institutions; meaningless with admin-only posting |
| Courses / LMS as a separate product | Superseded 2026-10-13: the tenant school is in scope as the `courses` module (COURSE-01..15): admin authoring and the full data model in Phase 08.3, the member catalogue, player, progress and certificates in the following phase. Lesson video rides the Mux pipeline through the `VideoProvider` seam, never an external embed (D-409); in-app live streaming stays out (a live is an external link, D-416) |
| Live streaming / live rooms | Infrastructure-heavy; use online events with external links |
| Deep nested comment threads | User chose one reply level; unreadable on phones |
| AI moderation / summaries | No member-generated volume in V1 to justify cost |
| Exposing 12+ theme tokens | Tenants produce unreadable palettes; 2-3 brand colors, derive the rest |
| Multi-language UI | pt-BR only; strings centralized for later |
| Prototype extras (follow/followers and a following-only Explorar were pulled into Phase 9, reels into Phase 05.3, on 2026-09-25; the LMS "membros" area — courses, lessons, tracks, lives, progress — was pulled into Phase 08.3 for the data model and the admin and into the following phase for the member port, on 2026-10-13): forum, explore/search/trending, reputation, saved posts, event ticketing/QR/certificates/photos | Present in the design prototype but not in the V1 product definition; not ported |

## Traceability

Which phases cover which requirements. Updated during roadmap creation.

| Requirement | Phase | Status |
|-------------|-------|--------|
| TENANT-01 | Phase 1 | Complete |
| TENANT-02 | Phase 2 | Complete |
| TENANT-03 | Phase 1 | Complete |
| TENANT-04 | Phase 3 | Complete |
| TENANT-05 | Phase 1 | Complete |
| TENANT-06 | Phase 2 | Gaps Found |
| TENANT-07 | Phase 2 | Complete |
| MOD-01 | Phase 1 | Complete |
| MOD-02 | Phase 1 | Complete |
| MOD-03 | Phase 4 | Complete |
| MOD-04 | Phase 2 | Complete |
| MOD-05 | Phase 8 | Pending |
| ROLE-01 | Phase 1 | Complete |
| ROLE-02 | Phase 1 | Complete |
| ROLE-03 | Phase 2 | Complete |
| ROLE-04 | Phase 2 | Gaps Found |
| ROLE-05 | Phase 2 | Gaps Found |
| ROLE-06 | Phase 1 | Complete |
| AUTH-01 | Phase 1 | Complete |
| AUTH-02 | Phase 1 | Complete |
| AUTH-03 | Phase 1 | Complete |
| AUTH-04 | Phase 1 | Complete |
| AUTH-05 | Phase 1 | Complete |
| AUTH-06 | Phase 1 | Complete |
| PROF-01 | Phase 3 | Complete |
| PROF-02 | Phase 3 | Complete |
| PROF-03 | Phase 3; amended by Phase 09 (plans 02, 10) | Complete |
| FEED-01 | Phase 4 | Complete |
| FEED-02 | Phase 4 | Complete |
| FEED-03 | Phase 4 | Complete |
| FEED-04 | Phase 4 | Complete |
| FEED-05 | Phase 4 | Complete |
| FEED-06 | Phase 4 | Complete |
| FEED-07 | Phase 4 | Complete |
| FEED-08 | Phase 4 | Complete |
| COMM-01 | Phase 5 | Complete |
| COMM-02 | Phase 5 (amended by Phase 08.2: plans 01, 03, 09) | Pending (amended 2026-10-08) |
| COMM-03 | Phase 5 (amended by Phase 08.2: plan 09) | Pending (amended 2026-10-08) |
| COMM-04 | Phase 5 | Complete |
| STORY-01 | Phase 5 | Complete |
| STORY-02 | Phase 5 | Complete |
| STORY-03 | Phase 5 | Complete |
| STORY-04 | Phase 5 (re-delivered by Phase 05.2) | Complete (re-delivered through highlights by Phase 05.2) |
| STORY-05 | Phase 5 | Complete |
| HIGHLIGHT-01 | Phase 05.2 | Complete |
| HIGHLIGHT-02 | Phase 05.2 | Complete |
| HIGHLIGHT-03 | Phase 05.2 | Complete |
| HIGHLIGHT-04 | Phase 05.2 | Complete |
| HIGHLIGHT-05 | Phase 05.2 | Complete |
| HIGHLIGHT-06 | Phase 05.2 | Complete |
| REELS-01 | Phase 05.3 | Complete |
| REELS-02 | Phase 05.3 | Complete |
| REELS-03 | Phase 05.3 | Complete |
| REELS-04 | Phase 05.3 | Complete |
| REELS-05 | Phase 05.3 | Complete |
| REELS-06 | Phase 05.3 | Pending |
| REELS-07 | Phase 05.3 | Complete |
| REELS-08 | Phase 05.3 | Complete |
| EVENT-01 | Phase 6 | Complete |
| EVENT-02 | Phase 6 | Complete |
| EVENT-03 | Phase 6 | Complete |
| EVENT-04 | Phase 6 | Complete |
| EVENT-05 | Phase 6 | Complete |
| EVENT-06 | Phase 6 | Complete |
| EVENT-07 | Phase 7 | Complete |
| CHAT-01 | Phase 7 | Complete |
| CHAT-02 | Phase 7 | Complete |
| CHAT-03 | Phase 7 | Complete |
| CHAT-04 | Phase 7 | Complete |
| CHAT-05 | Phase 7 | Complete |
| CHAT-06 | Phase 11 | Pending |
| CHAT-07 | Phase 11 (the member block and the blocker's content filter split to NATIVE-33, Phase 13; messaging, follow and the profile button stay) | Pending |
| NOTIF-01 | Phase 7 | Complete |
| NOTIF-02 | Phase 7 | Complete |
| NOTIF-03 | Phase 7 | Complete |
| NOTIF-04 | Phase 7 | Complete |
| MODER-01 | Phase 8 | Pending |
| MODER-02 | Phase 8 | Pending |
| MODER-03 | Phase 8 | Pending |
| MODER-04 | Phase 11 (posts split to SOCIAL-07, Phase 09; stories and communities split to MSTORY-09, MCOMM-10 and MCOMM-11, Phase 10; "block author" stays) | Pending |
| MODER-05 | Phase 11 (reports of posts and comments and the admin queue split to NATIVE-31, Phase 13; stories, communities and direct messages stay) | Pending |
| ADMIN-01 | Phase 8 | Pending |
| ADMIN-02 | Phase 8 | Pending |
| ADMIN-03 | Phase 8 | Pending |
| ADMIN-04 | Phase 8 | Pending |
| STORE-01 | Phase 08.2 (plans 01, 05, 07, 12) | Complete |
| STORE-02 | Phase 08.2 (plans 01, 05, 10) | Complete |
| STORE-03 | Phase 08.2 (plans 01, 05, 10); amended by Phase 08.4 (plans 01-05) | Complete |
| STORE-04 | Phase 08.2 (plans 05, 10) | Complete |
| STORE-05 | Phase 08.2 (plans 05, 07) | Complete |
| STORE-06 | Phase 08.2 (plans 05, 07); amended by Phase 08.5 (plans 05, 12) | Complete (amended 2026-10-15) |
| STORE-07 | Phase 08.2 (plans 08); amended by Phase 08.5 (plans 05, 12) | Complete (amended 2026-10-15) |
| STORE-08 | Phase 08.2 (plans 01, 08) | Complete |
| STORE-09 | Phase 08.2 (plans 05, 06, 11) | Complete |
| STORE-10 | Phase 08.2 (plans 06, 11) | Complete |
| STORE-11 | Phase 08.2 (plans 01) | Complete |
| STORE-12 | Phase 08.2 (plans 05, 09) | Complete |
| STORE-13 | Phase 08.2 (plans 01, 03, 04, 09) | Complete |
| STORE-14 | Phase 08.2 (plans 05, 09) | Complete |
| STORE-15 | Phase 08.2 (plans 03, 09) | Complete |
| STORE-16 | Phase 08.2 (plans 03) | Complete |
| STORE-17 | Phase 08.2 (plans 03, 09) | Complete |
| STORE-18 | Phase 08.2 (plans 04, 09) | Complete |
| STORE-19 | Phase 08.2 (plans 04) | Complete |
| STORE-20 | Phase 08.2 (plans 01, 06) | Complete |
| STORE-21 | Phase 08.2 (plans 01, 06, 12) | Complete |
| STORE-22 | Phase 08.4 (plans 01-05) | Complete |
| STORE-23 | Phase 08.5 (plans 05, 07, 09) | Complete |
| COURSE-01 | Phase 08.3 (plans 01, 06, 12) | Complete |
| COURSE-02 | Phase 08.3 (plans 01, 04, 07) | Complete |
| COURSE-03 | Phase 08.3 (plans 01, 04, 08) | Complete |
| COURSE-04 | Phase 08.3 (plans 04, 07) | Complete |
| COURSE-05 | Phase 08.3 (plans 05, 08) | Complete |
| COURSE-06 | Phase 08.3 (plans 05, 09) | Complete |
| COURSE-07 | Phase 08.3 (plans 03, 05, 09) | Complete |
| COURSE-08 | Phase 08.3 (plans 01, 04, 07); amended by Phase 08.4 (plans 01-05) | Complete |
| COURSE-09 | Phase 08.3 (plan 01) | Complete |
| COURSE-10 | Phase 08.3 (plan 10) | Complete |
| COURSE-11 | Phase 08.3 (plan 11); amended by Phase 08.4 (plans 01-05) | Complete |
| COURSE-12 | Phase 08.3 (plans 01, 03, 09) | Complete |
| COURSE-13 | Phase 08.3 (plans 01, 05, 12) | Complete |
| COURSE-14 | Phase 08.3 (plans 02, 06, 07, 08, 09) | Complete |
| COURSE-15 | Phase 08.3 (plans 01, 03, 12) | Complete |
| COURSE-16 | Phase 08.5 (plans 06, 11) | Complete |
| COURSE-17 | Phase 08.5 (plans 04, 06) | Complete |
| COURSE-18 | Phase 08.5 (plans 01, 07) | Complete |
| COURSE-19 | Phase 08.5 (plans 01, 03, 08) | Complete |
| COURSE-20 | Phase 08.5 (plan 01) | Complete |
| COURSE-21 | Phase 08.5 (plans 01, 03, 08) | Complete |
| COURSE-22 | Phase 08.5 (plans 01, 03, 08, 10) | Complete |
| COURSE-23 | Phase 08.5 (plans 04, 06) | Complete |
| COURSE-24 | Phase 08.5 (plans 04, 09) | Complete |
| COURSE-25 | Phase 08.5 (plans 03, 07, 10) | Complete |
| COURSE-26 | Phase 08.5 (plans 01, 03, 04, 05, 13) | Complete |
| COURSE-27 | Phase 08.5 (plans 01, 13) | Complete |
| COURSE-28 | Phase 08.6 (plans 02, 08, 10) | Complete |
| COURSE-29 | Phase 08.6 (plans 01, 03, 08) | Complete |
| COURSE-30 | Phase 08.6 (plans 03, 09) | Complete |
| COURSE-31 | Phase 08.6 (plans 03, 09) | Complete |
| COURSE-32 | Phase 08.6 (plans 03, 11) | Complete |
| COURSE-33 | Phase 08.6 (plans 03, 09) | Complete |
| COURSE-34 | Phase 08.6 (plans 03, 08, 09) | Complete |
| COURSE-35 | Phase 08.6 (plans 04, 10) | Complete |
| COURSE-36 | Phase 08.6 (plans 04, 10) | Complete |
| COURSE-37 | Phase 08.6 (plans 01, 08, 10) | Complete |
| COURSE-38 | Phase 08.6 (plans 04, 10) | Complete |
| COURSE-39 | Phase 08.6 (plans 01, 05) | Complete |
| COURSE-40 | Phase 08.6 (plans 05, 11) | Complete |
| COURSE-41 | Phase 08.6 (plans 05, 06) | Complete |
| COURSE-42 | Phase 08.6 (plan 06) | Complete |
| COURSE-43 | Phase 08.6 (plans 02, 06, 12) | Complete |
| COURSE-44 | Phase 08.6 (plan 07) | Complete |
| COURSE-45 | Phase 08.6 (plan 07) | Complete |
| COURSE-46 | Phase 08.6 (plan 06) | Complete |
| COURSE-47 | Phase 08.6 (plan 06) | Complete |
| COURSE-48 | Phase 08.6 (plans 02, 05, 06, 07, 12) | Complete |
| COURSE-49 | Phase 08.6 (plan 07) | Complete |
| COURSE-50 | Phase 08.6 (plans 02, 04, 11) | Complete |
| COURSE-51 | Phase 08.6 (plans 01, 03, 04, 05, 06, 07, 13) | Complete |
| COURSE-52 | Phase 08.6 (plans 01, 05, 06, 07, 13) | Complete |
| INSIGHT-01 | Phase 08.7 (plan 03) | Complete |
| INSIGHT-02 | Phase 08.7 (plan 03) | Complete |
| INSIGHT-03 | Phase 08.7 (plan 03) | Complete |
| INSIGHT-04 | Phase 08.7 (plan 03) | Complete |
| INSIGHT-05 | Phase 08.7 (plan 03) | Complete |
| INSIGHT-06 | Phase 08.7 (plans 01, 04, 06, 08, 09, 11) | Complete |
| INSIGHT-07 | Phase 08.7 (plans 01, 02, 12) | Complete |
| INSIGHT-08 | Phase 08.7 (plans 02, 04, 05) | Complete |
| INSIGHT-09 | Phase 08.7 (plans 04, 05) | Complete |
| INSIGHT-10 | Phase 08.7 (plans 06, 07) | Complete |
| INSIGHT-11 | Phase 08.7 (plan 08) | Complete |
| INSIGHT-12 | Phase 08.7 (plans 09, 10) | Complete |
| INSIGHT-13 | Phase 08.7 (plan 11) | Complete |
| INSIGHT-14 | Phase 08.7 (plans 06, 07, 09, 10) | Complete |
| INSIGHT-15 | Phase 08.7 (plans 01, 03) | Complete |
| INSIGHT-16 | Phase 08.7 (plans 01, 03, 12) | Complete |
| INSIGHT-17 | Phase 08.7 (plans 03, 05, 07, 08, 10, 11, 12) | Complete |
| INSIGHT-18 | Phase 08.7 (plans 01, 02, 03, 04, 06, 08, 09, 11, 13) | Complete |
| INSIGHT-19 | Phase 08.7 (plans 01, 02, 06, 09, 12, 13) | Complete |
| INSIGHT-20 | Phase 08.7 (plans 05, 12) | Complete |
| INSIGHT-21 | Phase 08.7 (plans 05, 07, 08, 10, 11, 12) | Complete |
| SOCIAL-01 | Phase 09 (plans 01, 12, 13) | Complete |
| SOCIAL-02 | Phase 09 (plans 01, 06, 08) | Complete |
| SOCIAL-03 | Phase 09 (plans 03, 06, 09) | Complete |
| SOCIAL-04 | Phase 09 (plans 03, 04) | Complete |
| SOCIAL-05 | Phase 09 (plans 06, 09, 12) | Complete |
| SOCIAL-06 | Phase 09 (plans 03, 05, 11) | Complete |
| SOCIAL-07 | Phase 09 (plans 07, 09) | Complete |
| SOCIAL-08 | Phase 09 (plans 03, 07) | Complete |
| SOCIAL-09 | Phase 09 (plans 03, 04, 05, 11) | Complete |
| SOCIAL-10 | Phase 09 (plans 02, 03, 04, 05, 06, 07, 10, 13) | Complete |
| FOLLOW-01 | Phase 09 (plan 02) | Complete |
| FOLLOW-02 | Phase 09 (plan 02) | Complete |
| FOLLOW-03 | Phase 09 (plans 02, 10) | Complete |
| FOLLOW-04 | Phase 09 (plans 02, 10) | Complete |
| FOLLOW-05 | Phase 09 (plans 10, 11) | Complete |
| FOLLOW-06 | Phase 09 (plans 02, 10) | Complete |
| EXPL-01 | Phase 09 (plan 08) | Complete |
| EXPL-02 | Phase 09 (plans 03, 04, 08) | Complete |
| EXPL-03 | Phase 09 (plans 05, 08, 09) | Complete |
| EXPL-04 | Phase 09 (plan 08) | Complete |
| EXPL-05 | Phase 09 (plans 08, 09) | Complete |
| EXPL-06 | Phase 09 (plans 04, 08) | Complete |
| MCOMM-01 | Phase 10 (plans 03, 05, 13, 15) | Complete |
| MCOMM-02 | Phase 10 (plans 06, 13) | Complete |
| MCOMM-03 | Phase 10 (plans 06, 13) | Complete |
| MCOMM-04 | Phase 10 (plans 06, 13) | Complete |
| MCOMM-05 | Phase 10 (plans 05, 11, 13) | Complete |
| MCOMM-06 | Phase 10 (plans 05, 09, 13, 14) | Complete |
| MCOMM-07 | Phase 10 (plans 03, 06, 14) | Complete |
| MCOMM-08 | Phase 10 (plans 03, 06, 11, 15) | Complete |
| MCOMM-09 | Phase 10 (plans 06) | Complete |
| MCOMM-10 | Phase 10 (plans 04, 05, 11, 14) | Complete |
| MCOMM-11 | Phase 10 (plans 06) | Complete |
| MPUB-01 | Phase 10 (plans 05, 09, 14, 15) | Complete |
| MPUB-02 | Phase 10 (plans 05, 12) | Complete |
| MPUB-03 | Phase 10 (plans 05, 14) | Complete |
| MPUB-04 | Phase 10 (plans 03, 04) | Complete |
| MPUB-05 | Phase 10 (plans 05, 08, 10, 13, 14, 15) | Complete |
| MPUB-06 | Phase 10 (plans 09, 14) | Complete |
| MPUB-07 | Phase 10 (plans 03, 04, 08, 10, 15) | Complete |
| MSTORY-01 | Phase 10 (plans 07, 12, 15) | Complete |
| MSTORY-02 | Phase 10 (plans 07) | Complete |
| MSTORY-03 | Phase 10 (plans 08, 12, 15) | Complete |
| MSTORY-04 | Phase 10 (plans 04, 08, 11) | Complete |
| MSTORY-05 | Phase 10 (plans 07) | Complete |
| MSTORY-06 | Phase 10 (plans 09, 12) | Complete |
| MSTORY-07 | Phase 10 (plans 07) | Complete |
| MSTORY-08 | Phase 10 (plans 04, 08) | Complete |
| MSTORY-09 | Phase 10 (plans 04, 07, 11, 12) | Complete |
| PAY-01 | Phase 09.1 (plan 05) | Complete |
| PAY-02 | Phase 09.1 (plans 05, 08) | Complete |
| PAY-03 | Phase 09.1 (plans 05, 08, 20) | Complete |
| PAY-04 | Phase 09.1 (plans 05, 09, 13) | Complete |
| PAY-05 | Phase 09.1 (plans 02, 03, 04) | Complete |
| PAY-06 | Phase 09.1 (plan 02) | Complete |
| PAY-07 | Phase 09.1 (plan 07) | Complete |
| PAY-08 | Phase 09.1 (plans 02, 03, 09, 13) | Complete |
| PAY-09 | Phase 09.1 (plan 04) | Complete |
| PAY-10 | Phase 09.1 (plans 03, 10, 15, 19) | Complete |
| PAY-11 | Phase 09.1 (plans 02, 03, 07, 09) | Complete |
| PAY-12 | Phase 09.1 (plan 03) | Complete |
| PAY-13 | Phase 09.1 (plans 02, 07, 19, 20) | Complete |
| PAY-14 | Phase 09.1 (plans 02, 15) | Complete |
| PAY-15 | Phase 09.1 (plans 10, 15, 19) | Complete |
| PAY-16 | Phase 09.1 (plans 11, 16) | Complete |
| PAY-17 | Phase 09.1 (plans 07, 12) | Complete |
| PAY-18 | Phase 09.1 (plans 07, 11, 12, 16) | Complete |
| PAY-19 | Phase 09.1 (plans 02, 09, 13) | Complete |
| PAY-20 | Phase 09.1 (plans 09, 13, 17) | Complete |
| PAY-21 | Phase 09.1 (plans 10, 14, 19) | Complete |
| PAY-22 | Phase 09.1 (plans 10, 14, 19) | Complete |
| PAY-23 | Phase 09.1 (plans 06, 07) | Complete |
| PAY-24 | Phase 09.1 (plans 06, 07, 12, 17, 19) | Complete |
| PAY-25 | Phase 09.1 (plan 06) | Complete |
| PAY-26 | Phase 09.1 (plans 06, 17) | Complete |
| PAY-27 | Phase 09.1 (plans 06, 07) | Complete |
| PAY-28 | Phase 09.1 (plan 18) | Complete |
| PAY-29 | Phase 09.1 (plans 05, 07) | Complete |
| PAY-30 | Phase 09.1 (plan 07) | Complete |
| PAY-31 | Phase 09.1 (plans 09, 13) | Complete |
| PAY-32 | Phase 09.1 (plan 16) | Complete |
| PAY-33 | Phase 09.1 (plans 08, 20) | Complete |
| PAY-34 | Phase 09.1 (plans 17, 19) | Complete |
| TICK-01 | Phase 10.1 | Complete |
| TICK-02 | Phase 10.1 | Complete |
| TICK-03 | Phase 10.1 | Complete |
| TICK-04 | Phase 10.1 | Complete |
| TICK-05 | Phase 10.1 | Complete |
| TICK-06 | Phase 10.1 | Complete |
| TICK-07 | Phase 10.1 | Complete |
| TICK-08 | Phase 10.1 | Complete |
| TICK-09 | Phase 10.1 | Complete |
| TICK-10 | Phase 10.1 | Complete |
| TICK-11 | Phase 10.1 | Complete |
| TICK-12 | Phase 10.1 | Complete |
| TICK-13 | Phase 10.1 | Complete |
| TICK-14 | Phase 10.1 | Complete |
| TICK-15 | Phase 10.1 | Complete |
| TICK-16 | Phase 10.1 | Complete |
| TICK-17 | Phase 10.1 | Complete |
| TICK-18 | Phase 10.1 | Complete |
| TICK-19 | Phase 10.1 | Complete |
| TICK-20 | Phase 10.1 | Complete |
| TICK-21 | Phase 10.1 | Complete |
| TICK-22 | Phase 10.1 | Complete |
| TICK-23 | Phase 10.1 | Complete |
| TICK-24 | Phase 10.1 | Pending |
| OPEN-01 | Phase 10.2 | Complete |
| OPEN-02 | Phase 10.2 | Complete |
| OPEN-03 | Phase 10.2 | Complete |
| OPEN-04 | Phase 10.2 | Complete |
| OPEN-05 | Phase 10.2 | Complete |
| OPEN-06 | Phase 10.2 | Complete |
| OPEN-07 | Phase 10.2 | Complete |
| OPEN-08 | Phase 10.2 | Complete |
| OPEN-09 | Phase 10.2 | Complete |
| OPEN-10 | Phase 10.2 | Complete |
| OPEN-11 | Phase 10.2 | Complete |
| OPEN-12 | Phase 10.2 | Complete |
| OPEN-13 | Phase 10.2 | Complete |
| OPEN-14 | Phase 10.2 | Complete |
| OPEN-15 | Phase 10.2 | Complete |
| OPEN-16 | Phase 10.2 | Complete |
| OPEN-17 | Phase 10.2 | Complete |
| OPEN-18 | Phase 10.2 | Complete |
| OPEN-19 | Phase 10.2 | Complete |
| OPEN-20 | Phase 10.2 | Complete |
| OPEN-21 | Phase 10.2 | Complete |
| OPEN-22 | Phase 10.2 | Complete |
| OPEN-23 | Phase 10.2 | Complete |
| OPEN-24 | Phase 10.2 | Complete |
| OPEN-25 | Phase 10.2 | Complete |
| OPEN-26 | Phase 10.2 | Pending |
| OPEN-27 | Phase 10.2 | Pending |
| CASE-01 | Phase 12.4 | Complete |
| CASE-02 | Phase 12.4 | Complete |
| CASE-03 | Phase 12.4 | Complete |
| CASE-04 | Phase 12.4 | Complete |
| CASE-05 | Phase 12.4 | Complete |
| CASE-06 | Phase 12.4 | Complete |
| CASE-07 | Phase 12.4 | Complete |
| CASE-08 | Phase 12.4 | Complete |
| CASE-09 | Phase 12.4 | Complete |
| CASE-10 | Phase 12.4 | Complete |
| CASE-11 | Phase 12.4 | Complete |
| CASE-12 | Phase 12.4 | Complete |
| CASE-13 | Phase 12.4 | Complete |
| CASE-14 | Phase 12.4 | Complete |
| CASE-15 | Phase 12.4 | Complete |
| CASE-16 | Phase 12.4 | Gaps Found |
| CASE-17 | Phase 12.4 | Complete |
| CASE-18 | Phase 12.4 | Complete |
| CASE-19 | Phase 12.4 | Complete |
| CASE-20 | Phase 12.4 | Complete |
| CASE-21 | Phase 12.4 | Complete |
| CASE-22 | Phase 12.4 | Complete |
| CASE-23 | Phase 12.4 | Complete |
| CASE-24 | Phase 12.4 | Complete |
| CASE-25 | Phase 12.4 | Complete |
| CASE-26 | Phase 12.4 | Complete |
| CASE-27 | Phase 12.4 | Complete |
| CASE-28 | Phase 12.4 | Pending |
| CASE-29 | Phase 12.4 | Pending |
| VOICE-01 | Phase 12.5 | Complete |
| VOICE-02 | Phase 12.5 | Complete |
| VOICE-03 | Phase 12.5 | Complete |
| VOICE-04 | Phase 12.5 | Complete |
| VOICE-05 | Phase 12.5 | Complete |
| VOICE-06 | Phase 12.5 | Complete |
| VOICE-07 | Phase 12.5 | Complete |
| VOICE-08 | Phase 12.5 | Complete |
| VOICE-09 | Phase 12.5 | Complete |
| VOICE-10 | Phase 12.5 | Complete |
| VOICE-11 | Phase 12.5 | Complete |
| VOICE-12 | Phase 12.5 | Complete |
| VOICE-13 | Phase 12.5 | Complete |
| VOICE-14 | Phase 12.5 | Complete |
| VOICE-15 | Phase 12.5 | Complete |
| VOICE-16 | Phase 12.5 | Complete |
| VOICE-17 | Phase 12.5 | Complete |
| VOICE-18 | Phase 12.5 | Complete |
| VOICE-19 | Phase 12.5 | Complete |
| VOICE-20 | Phase 12.5 | Complete |
| VOICE-21 | Phase 12.5 | Complete |
| VOICE-22 | Phase 12.5 | Complete |
| VOICE-23 | Phase 12.5 | Complete |
| VOICE-24 | Phase 12.5 | Complete |
| VOICE-25 | Phase 12.5 | Complete |
| VOICE-26 | Phase 12.5 | Complete |
| VOICE-27 | Phase 12.5 | Complete |
| VOICE-28 | Phase 12.5 | Complete |
| VOICE-29 | Phase 12.5 | Complete |
| VOICE-30 | Phase 12.5 | Complete |
| VOICE-31 | Phase 12.5 | Complete |
| VOICE-32 | Phase 12.5 | Complete |
| VOICE-33 | Phase 12.5 | Complete |
| VOICE-34 | Phase 12.5 | Complete |
| VOICE-35 | Phase 12.5 | Complete |
| VOICE-36 | Phase 12.5 | Complete |
| VOICE-37 | Phase 12.5 | Complete |
| BPERM-01 | Phase 11.1 | Complete |
| BPERM-02 | Phase 11.1 | Complete |
| BPERM-03 | Phase 11.1 | Complete |
| BPERM-04 | Phase 11.1 | Complete |
| BPERM-05 | Phase 11.1 | Complete |
| BPERM-06 | Phase 11.1 | Complete |
| BPERM-07 | Phase 11.1 | Complete |
| BPERM-08 | Phase 11.1 | Complete |
| BPERM-09 | Phase 11.1 | Complete |
| BPERM-10 | Phase 11.1 | Complete |
| BPERM-11 | Phase 11.1 | Complete |
| BPERM-12 | Phase 11.1 | Complete |
| BPERM-13 | Phase 11.1 | Complete |
| BPERM-14 | Phase 11.1 | Complete |
| BPERM-15 | Phase 11.1 | Complete |
| BPERM-16 | Phase 11.1 | Complete |
| BPERM-17 | Phase 11.1 | Complete |
| BPERM-18 | Phase 11.1 | Complete |
| BPERM-19 | Phase 11.1 | Complete |
| BPERM-20 | Phase 11.1 | Complete |
| BPERM-21 | Phase 11.1 | Complete |
| BPERM-22 | Phase 11.1 | Complete |
| BPERM-23 | Phase 11.1 | Complete |
| BPERM-24 | Phase 11.1 | Complete |
| BPERM-25 | Phase 11.1 | Complete |
| BPERM-26 | Phase 11.1 | Complete |
| BPERM-27 | Phase 11.1 | Complete |
| BPERM-28 | Phase 11.1 | Pending (owner's proof: ledger rows in `11.1-MANUAL-PROOFS.md`, only Igor records it) |
| BPERM-29 | Phase 11.1 | Pending (owner's proof: ledger row P5 in `11.1-MANUAL-PROOFS.md`, only Igor records it) |
| BPERM-30 | Phase 11.1 | Pending (owner's proof: ledger rows P6-P9 in `11.1-MANUAL-PROOFS.md`, only Igor records it) |
| GRID-01 | Phase 12.6 | Complete |
| GRID-02 | Phase 12.6 | Complete |
| GRID-03 | Phase 12.6 | Complete |
| GRID-04 | Phase 12.6 | Complete |
| GRID-05 | Phase 12.6 | Complete |
| GRID-06 | Phase 12.6 | Complete |
| GRID-07 | Phase 12.6 | Complete |
| GRID-08 | Phase 12.6 | Complete |
| GRID-09 | Phase 12.6 | Complete |
| GRID-10 | Phase 12.6 | Complete |
| GRID-11 | Phase 12.6 | Complete |
| GRID-12 | Phase 12.6 | Complete |
| GRID-13 | Phase 12.6 | Complete |
| GRID-14 | Phase 12.6 | Complete |
| GRID-15 | Phase 12.6 | Complete |
| GRID-16 | Phase 12.6 | Complete |
| GRID-17 | Phase 12.6 | Complete |
| GRID-18 | Phase 12.6 | Complete |
| GRID-19 | Phase 12.6 | Complete |
| GRID-20 | Phase 12.6 | Complete |
| GRID-21 | Phase 12.6 | Complete |
| GRID-22 | Phase 12.6 | Complete |
| GRID-23 | Phase 12.6 | Complete |
| GRID-24 | Phase 12.6 | Complete |
| GRID-25 | Phase 12.6 | Complete |
| GRID-26 | Phase 12.6 | Complete |
| GRID-27 | Phase 12.6 | Complete |
| PIN-01 | Phase 12.7 (plans 01, 09) | Complete |
| PIN-02 | Phase 12.7 (plans 01, 05) | Complete |
| PIN-03 | Phase 12.7 (plan 01) | Complete |
| PIN-04 | Phase 12.7 (plan 02) | Complete |
| PIN-05 | Phase 12.7 (plan 02) | Complete |
| PIN-06 | Phase 12.7 (plan 02) | Complete |
| PIN-07 | Phase 12.7 (plan 02) | Complete |
| PIN-08 | Phase 12.7 (plan 02) | Complete |
| PIN-09 | Phase 12.7 (plans 02, 05) | Complete |
| PIN-10 | Phase 12.7 (plan 02) | Complete |
| PIN-11 | Phase 12.7 (plan 03) | Complete |
| PIN-12 | Phase 12.7 (plan 03) | Complete |
| PIN-13 | Phase 12.7 (plan 03) | Complete |
| PIN-14 | Phase 12.7 (plans 03, 05) | Complete |
| PIN-15 | Phase 12.7 (plans 02, 03, 05) | Complete |
| PIN-16 | Phase 12.7 (plans 02, 05) | Complete |
| PIN-17 | Phase 12.7 (plan 02) | Complete |
| PIN-18 | Phase 12.7 (plans 01, 02) | Complete |
| PIN-19 | Phase 12.7 (plans 06, 07, 08) | Pending |
| PIN-20 | Phase 12.7 (plan 07) | Complete |
| PIN-21 | Phase 12.7 (plans 04, 07, 08) | Pending |
| PIN-22 | Phase 12.7 (plans 06, 07, 08) | Pending |
| PIN-23 | Phase 12.7 (plans 04, 07, 09) | Pending |
| PIN-24 | Phase 12.7 (plan 09) | Pending |
| PIN-25 | Phase 12.7 (plans 02, 05, 09) | Complete |
| PIN-26 | Phase 12.7 (plans 08, 09) | Pending |
| SRCH-01 | Phase 12.8 (plan 01) | Complete |
| SRCH-02 | Phase 12.8 (plan 01) | Complete |
| SRCH-03 | Phase 12.8 (plans 01, 04) | Complete |
| SRCH-04 | Phase 12.8 (plans 01, 03) | Complete |
| SRCH-05 | Phase 12.8 (plan 03) | Complete |
| SRCH-06 | Phase 12.8 (plan 03) | Complete |
| SRCH-07 | Phase 12.8 (plan 03) | Complete |
| SRCH-08 | Phase 12.8 (plan 03) | Complete |
| SRCH-09 | Phase 12.8 (plans 02, 04) | Complete |
| SRCH-10 | Phase 12.8 (plans 01, 02) | Complete |
| SRCH-11 | Phase 12.8 (plans 01, 02, 03) | Complete |
| SRCH-12 | Phase 12.8 (plan 01) | Complete |
| SRCH-13 | Phase 12.8 (plan 02) | Complete |
| SRCH-14 | Phase 12.8 (plans 02, 04) | Complete |
| SRCH-15 | Phase 12.8 (plans 01, 13) | Complete |
| SRCH-16 | Phase 12.8 (plans 02, 13) | Complete |
| SRCH-17 | Phase 12.8 (plans 01, 06) | Complete |
| SRCH-18 | Phase 12.8 (plan 06) | Complete |
| SRCH-19 | Phase 12.8 (plan 05) | Complete |
| SRCH-20 | Phase 12.8 (plan 07) | Complete |
| SRCH-21 | Phase 12.8 (plans 07, 11) | Complete |
| SRCH-22 | Phase 12.8 (plans 05, 07, 12) | Complete |
| SRCH-23 | Phase 12.8 (plans 10, 11) | Complete |
| SRCH-24 | Phase 12.8 (plans 06, 10, 11) | Complete |
| SRCH-25 | Phase 12.8 (plans 10, 11) | Complete |
| SRCH-26 | Phase 12.8 (plans 09, 10, 11) | Complete |
| SRCH-27 | Phase 12.8 (plans 09, 10, 11) | Complete |
| SRCH-28 | Phase 12.8 (plans 10, 11) | Complete |
| SRCH-29 | Phase 12.8 (plan 08) | Complete |
| SRCH-30 | Phase 12.8 (plan 08) | Complete |
| SRCH-31 | Phase 12.8 (plan 09) | Complete |
| SRCH-32 | Phase 12.8 (plan 13) | Complete |
| SRCH-33 | Phase 12.8 (plans 11, 13) | Complete |
| SRCH-34 | Phase 12.8 (plans 04, 06) | Complete |
| SRCH-35 | Phase 12.8 (plan 12) | Complete |
| DBT-01 | Phase 09.2 (plans 02, 14) | Complete |
| DBT-02 | Phase 09.2 (plans 03, 14) | Complete |
| DBT-03 | Phase 09.2 (plan 03) | Complete |
| DBT-04 | Phase 09.2 (plans 04, 07) | Complete |
| DBT-05 | Phase 09.2 (plans 07, 09) | Complete |
| DBT-06 | Phase 09.2 (plans 03, 04, 05, 06) | Complete |
| DBT-07 | Phase 09.2 (plan 04) | Complete |
| DBT-08 | Phase 09.2 (plans 04, 05, 06, 07, 10) | Complete |
| DBT-09 | Phase 09.2 (plan 03) | Complete |
| DBT-10 | Phase 09.2 (plans 08, 25) | Pending |
| DBT-11 | Phase 09.2 (plans 08, 25) | Pending |
| DBT-12 | Phase 09.2 (plans 10, 25) | Pending |
| DBT-13 | Phase 09.2 (plans 10, 25) | Pending |
| DBT-14 | Phase 09.2 (plan 11) | Complete |
| DBT-15 | Phase 09.2 (plans 11, 25) | Pending |
| DBT-16 | Phase 09.2 (plan 10) | Complete |
| DBT-17 | Phase 09.2 (plans 13, 25) | Pending |
| DBT-18 | Phase 09.2 (plans 13, 25) | Pending |
| DBT-19 | Phase 09.2 (plans 08, 13, 21) | Complete |
| DBT-20 | Phase 09.2 (plans 12, 25) | Complete |
| DBT-21 | Phase 09.2 (plans 14, 18, 25) | Pending |
| DBT-22 | Phase 09.2 (plan 02) | Complete |
| DBT-23 | Phase 09.2 (plan 15) | Complete |
| DBT-24 | Phase 09.2 (plans 15, 19) | Complete |
| DBT-25 | Phase 09.2 (plans 08, 15, 21) | Complete |
| DBT-26 | Phase 09.2 (plans 16, 25) | Pending |
| DBT-27 | Phase 09.2 (plans 14, 19) | Complete |
| DBT-28 | Phase 09.2 (plan 24) | Complete |
| DBT-29 | Phase 09.2 (plan 09) | Complete |
| DBT-30 | Phase 09.2 (plan 09) | Complete |
| DBT-31 | Phase 09.2 (plan 09) | Complete |
| DBT-32 | Phase 09.2 (plan 02) | Complete |
| DBT-33 | Phase 09.2 (plans 22, 25) | Pending |
| DBT-34 | Phase 09.2 (plans 23, 25) | Pending |
| DBT-35 | Phase 09.2 (plans 26, 27) | Pending |
| DBT-36 | Phase 09.2 (plan 13) | Complete |
| DBT-37 | Phase 09.2 (plan 12) | Complete |
| DBT-38 | Phase 09.2 (plans 03, 04, 09, 28) | Pending |
| DBT-39 | Phase 09.2 (plans 17, 25) | Pending |
| DBT-40 | Phase 09.2 (plans 14, 19) | Complete |
| DBT-41 | Phase 09.2 (plan 28) | Pending |
| DBT-42 | Phase 09.2 (plan 11) | Complete |
| DBT-43 | Phase 09.2 (plan 24) | Complete |
| DBT-44 | Phase 09.2 (plans 15, 25) | Pending |
| DBT-45 | Phase 09.2 (plan 03) | Complete |
| DBT-46 | Phase 09.2 (plans 02, 03) | Complete |
| DBT-47 | Phase 09.2 (plan 14) | Complete |
| DBT-48 | Phase 09.2 (plan 23) | Complete |
| DBT-49 | Phase 09.2 (plans 23, 25) | Pending |
| DBT-50 | Phase 09.2 (plans 14, 18) | Complete |
| DBT-51 | Phase 09.2 (plans 14, 19) | Complete |
| DBT-52 | Phase 09.2 (plans 14, 20) | Complete |
| DBT-53 | Phase 09.2 (plan 21) | Complete |
| CTK-01 | Phase 09.4 (plan 09) | Pending |
| CTK-02 | Phase 09.4 (plan 12) | Pending |
| CTK-03 | Phase 09.4 (plan 11) | Pending |
| CTK-04 | Phase 09.4 (plan 11) | Pending |
| CTK-05 | Phase 09.4 (plan 12) | Pending |
| CTK-06 | Phase 09.4 (plan 01) | Pending |
| CTK-07 | Phase 09.4 (plan 01) | Pending |
| CTK-08 | Phase 09.4 (plans 14, 17) | Pending |
| CTK-09 | Phase 09.4 (plan 07) | Pending |
| CTK-10 | Phase 09.4 (plan 07) | Pending |
| CTK-11 | Phase 09.4 (plan 05) | Pending |
| CTK-12 | Phase 09.4 (plans 05, 07) | Pending |
| CTK-13 | Phase 09.4 (plans 05, 06) | Pending |
| CTK-14 | Phase 09.4 (plans 09, 13, 16) | Pending |
| CTK-15 | Phase 09.4 (plan 05) | Pending |
| CTK-16 | Phase 09.4 (plan 03) | Pending |
| CTK-17 | Phase 09.4 (plan 08) | Pending |
| CTK-18 | Phase 09.4 (plan 08) | Pending |
| CTK-19 | Phase 09.4 (plans 08, 10) | Pending |
| CTK-20 | Phase 09.4 (plan 10) | Pending |
| CTK-21 | Phase 09.4 (plans 07, 08) | Pending |
| CTK-22 | Phase 09.4 (plan 06) | Pending |
| CTK-23 | Phase 09.4 (plan 06) | Pending |
| CTK-24 | Phase 09.4 (plan 02) | Pending |
| CTK-25 | Phase 09.4 (plan 07) | Pending |
| CTK-26 | Phase 09.4 (plan 03) | Pending |
| CTK-27 | Phase 09.4 (plans 06, 10) | Pending |
| CTK-28 | Phase 09.4 (plans 02, 07) | Pending |
| CTK-29 | Phase 09.4 (plans 03, 05, 14) | Pending |
| CTK-30 | Phase 09.4 (plan 05) | Pending |
| CTK-31 | Phase 09.4 (plan 15) | Pending |
| CTK-32 | Phase 09.4 (plan 15) | Pending |
| CTK-33 | Phase 09.4 (plans 03, 08, 13) | Pending |
| CTK-34 | Phase 09.4 (plans 13, 16) | Pending |
| CTK-35 | Phase 09.4 (plan 14) | Pending |
| CTK-36 | Phase 09.4 (plan 16) | Pending |
| CTK-37 | Phase 09.4 (plan 16) | Pending |
| CTK-38 | Phase 09.4 (plan 15) | Pending |
| CTK-39 | Phase 09.4 (plan 14) | Pending |
| CTK-40 | Phase 09.4 (plans 14, 16) | Pending |
| CTK-41 | Phase 09.4 (plans 13, 16) | Pending |
| CTK-42 | Phase 09.4 (plans 01, 17) | Pending |
| PEND-01 | Phase 09.3 | Complete |
| PEND-02 | Phase 09.3 | Complete |
| PEND-03 | Phase 09.3 | Complete |
| PEND-04 | Phase 09.3 | Complete |
| PEND-05 | Phase 09.3 | Complete |
| PEND-06 | Phase 09.3 | Complete |
| PEND-07 | Phase 09.3 | Complete |
| PEND-08 | Phase 09.3 | Complete |
| PEND-09 | Phase 09.3 | Complete |
| PEND-10 | Phase 09.3 | Complete |
| PEND-11 | Phase 09.3 | Complete |
| PEND-12 | Phase 09.3 | Complete |
| PEND-13 | Phase 09.3 | Complete |
| PEND-14 | Phase 09.3 | Complete |
| PFORM-01 | Phase 12 (plans 02, 08, 11) | Complete |
| PFORM-02 | Phase 12 (plans 03, 08, 15, 16) | Complete |
| PFORM-03 | Phase 12 (plans 04, 09, 15) | Complete |
| PFORM-04 | Phase 12 (plan 03) | Complete |
| PFORM-05 | Phase 12 (plans 03, 04) | Complete |
| PFORM-06 | Phase 12 (plans 03, 06, 16) | Complete |
| PFORM-07 | Phase 12 (plan 06) | Complete |
| PFORM-08 | Phase 12 (plans 04, 07, 09, 10) | Complete |
| PFORM-09 | Phase 12 (plans 04, 05, 06) | Complete |
| PFORM-10 | Phase 12 (plan 05) | Complete |
| PFORM-11 | Phase 12 (plan 05) | Complete |
| PFORM-12 | Phase 12 (plans 05, 11, 18) | Complete |
| PFORM-13 | Phase 12 (plans 06, 12, 18) | Complete |
| PFORM-14 | Phase 12 (plans 06, 12, 13, 18) | Complete |
| PFORM-15 | Phase 12 (plan 11) | Complete |
| PFORM-16 | Phase 12 (plans 06, 14) | Complete |
| PFORM-17 | Phase 12 (plans 04, 08, 09, 16) | Complete |
| PFORM-18 | Phase 12 (plans 04, 07, 14) | Complete |
| PFORM-19 | Phase 12 (plans 07, 14) | Complete |
| PFORM-20 | Phase 12 (plans 14, 18) | Complete |
| PFORM-21 | Phase 12 (plans 10, 17) | Complete |
| PFORM-22 | Phase 12 (plans 04, 16) | Complete |
| PFORM-23 | Phase 12 (plans 09, 15, 17) | Complete |
| PFORM-24 | Phase 12 (plans 06, 08, 09) | Complete |
| PFORM-25 | Phase 12 (plans 02, 04, 18) | Pending |
| PFORM-26 | Phase 12 (plans 01, 11-18) | Pending |
| PFORM-27 | Phase 12.1 (plans 01, 03, 06, 07, 08, 09, 16) | Complete |
| PFORM-28 | Phase 12.1 (plans 01, 04, 08, 09, 16) | Complete |
| PFORM-29 | Phase 12.1 (plans 01, 03, 04, 09, 10, 17) | Complete |
| PFORM-30 | Phase 12.1 (plans 01, 06, 07, 11) | Complete |
| PFORM-31 | Phase 12.1 (plans 01, 04, 06, 07, 10, 17) | Complete |
| PFORM-32 | Phase 12.1 (plans 01, 11, 14) | Complete |
| PFORM-33 | Phase 12.1 (plans 06, 07, 11, 12) | Complete |
| PFORM-34 | Phase 12.1 (plans 13, 14, 19) | Complete |
| PFORM-35 | Phase 12.1 (plans 13, 15, 19) | Complete |
| PFORM-36 | Phase 12.1 (plans 13, 15, 19) | Complete |
| PFORM-37 | Phase 12.1 (plans 16, 17, 18, 19) | Complete |
| PFORM-38 | Phase 12.1 (plans 10, 17) | Complete |
| PFORM-39 | Phase 12.1 (plans 12, 13, 15) | Complete |
| PFORM-40 | Phase 12.1 (plans 01, 03, 06, 12, 19) | Complete |
| PFORM-41 | Phase 12.1 (plans 01, 12, 13) | Complete |
| PFORM-42 | Phase 12.1 (plans 02, 05, 14, 15, 16, 17, 18, 19) | Complete |
| PFORM-43 | Phase 12.2 (plans 01, 03, 08, 20) | Complete |
| PFORM-44 | Phase 12.2 (plans 01, 04, 08, 09) | Complete |
| PFORM-45 | Phase 12.2 (plans 01, 03, 04, 06, 07, 08) | Complete |
| PFORM-46 | Phase 12.2 (plans 06, 07, 12) | Complete |
| PFORM-47 | Phase 12.2 (plans 06, 07, 10, 12) | Complete |
| PFORM-48 | Phase 12.2 (plans 04, 06, 07, 08, 09, 18) | Complete |
| PFORM-49 | Phase 12.2 (plans 08, 11, 17, 18) | Complete |
| PFORM-50 | Phase 12.2 (plans 01, 04, 09) | Complete |
| PFORM-51 | Phase 12.2 (plans 01, 10, 12) | Complete |
| PFORM-52 | Phase 12.2 (plans 01, 10, 11, 14) | Complete |
| PFORM-53 | Phase 12.2 (plans 01, 04, 06, 07, 09, 18) | Complete |
| PFORM-54 | Phase 12.2 (plans 01, 12, 13, 20) | Complete |
| PFORM-55 | Phase 12.2 (plans 03, 06, 07, 12, 21) | Complete |
| PFORM-56 | Phase 12.2 (plans 02, 13, 15, 16, 19, 21) | Complete |
| PFORM-57 | Phase 12.2 (plans 02, 16, 17, 18, 21) | Complete |
| PFORM-58 | Phase 12.2 (plans 02, 13, 19, 21) | Complete |
| PFORM-59 | Phase 12.2 (plans 02, 13, 14, 19, 21) | Complete |
| PFORM-60 | Phase 12.2 (plans 02, 05, 14, 15, 16, 17, 18, 19, 21) | Complete |
| NOVF-01 | Phase 12.3 (plans 01, 02, 17) | Complete |
| NOVF-02 | Phase 12.3 (plans 03, 04, 07, 17) | Complete |
| NOVF-03 | Phase 12.3 (plans 03, 05, 08, 17) | Complete |
| NOVF-04 | Phase 12.3 (plans 03, 06, 08, 17) | Complete |
| NOVF-05 | Phase 12.3 (plans 09, 11, 12, 14, 17) | Complete |
| NOVF-06 | Phase 12.3 (plans 09, 11, 12, 13, 17) | Complete |
| NOVF-07 | Phase 12.3 (plans 09, 10, 11, 12, 13, 17) | Complete |
| NOVF-08 | Phase 12.3 (plans 09, 10, 11, 17) | Complete |
| NOVF-09 | Phase 12.3 (plans 09, 10, 11, 12, 14, 17) | Complete |
| NOVF-10 | Phase 12.3 (plans 15, 16, 17) | Complete |
| NOVF-11 | Phase 12.3 (plans 03, 04, 05, 06, 10, 11, 12, 14, 15, 17) | Complete |
| NATIVE-01 | Phase 13 (plans 02, 23) | Pending |
| NATIVE-02 | Phase 13 (plans 03, 24, 25, 29) | Pending |
| NATIVE-03 | Phase 13 (plans 02, 16) | Pending |
| NATIVE-04 | Phase 13 (plans 16, 23) | Pending |
| NATIVE-05 | Phase 13 (plans 03, 16, 23) | Pending |
| NATIVE-06 | Phase 13 (plans 24, 25) | Pending |
| NATIVE-07 | Phase 13 (plans 10, 25) | Pending |
| NATIVE-08 | Phase 13 (plan 06) | Complete |
| NATIVE-09 | Phase 13 (plans 11, 17) | Pending |
| NATIVE-10 | Phase 13 (plan 12) | Pending |
| NATIVE-11 | Phase 13 (plans 17, 26) | Pending |
| NATIVE-12 | Phase 13 (plan 26) | Pending |
| NATIVE-13 | Phase 13 (plans 12, 17, 26) | Pending |
| NATIVE-14 | Phase 13 (plan 15) | Pending |
| NATIVE-15 | Phase 13 (plans 25, 26, 29) | Pending |
| NATIVE-16 | Phase 13 (plans 16, 23, 25) | Pending |
| NATIVE-17 | Phase 13 (plans 17, 27) | Pending |
| NATIVE-18 | Phase 13 (plan 28) | Pending |
| NATIVE-19 | Phase 13 (plans 07, 13) | Complete |
| NATIVE-20 | Phase 13 (plans 07, 13, 19) | Pending |
| NATIVE-21 | Phase 13 (plans 07, 13) | Complete |
| NATIVE-22 | Phase 13 (plan 19) | Pending |
| NATIVE-23 | Phase 13 (plans 18, 23) | Pending |
| NATIVE-24 | Phase 13 (plans 05, 09, 10, 18, 22) | Pending |
| NATIVE-25 | Phase 13 (plans 21, 22) | Pending |
| NATIVE-26 | Phase 13 (plans 05, 09, 21) | Pending |
| NATIVE-27 | Phase 13 (plans 05, 29) | Complete |
| NATIVE-28 | Phase 13 (plans 29, 30) | Pending |
| NATIVE-29 | Phase 13 (plans 22, 31) | Pending |
| NATIVE-30 | Phase 13 (plan 32) | Pending |
| NATIVE-31 | Phase 13 (plans 08, 14, 20) | Pending |
| NATIVE-32 | Phase 13 (plan 03) | Complete |
| NATIVE-33 | Phase 13 (plans 08, 14, 20) | Pending |
| NATIVE-34 | Phase 13 (plan 01) | Pending |
| NATIVE-35 | Phase 13 (plans 04, 32) | Pending |
| NATIVE-36 | Phase 13 (plan 04) | Pending |
| MEDIA-01 | Phase 3 | Complete |
| MEDIA-02 | Phase 3 | Complete |
| MEDIA-03 | Phase 3 | Complete |
| MEDIA-04 | Phase 4 | Complete |
| UI-01 | Phase 2 | Gaps Found |
| UI-02 | Phase 4 | Complete |
| UI-03 | Phase 2 | Gaps Found |
| UI-04 | Phase 2 | Complete |
| PWA-01 | Phase 2 | Gaps Found |
| PWA-02 | Phase 7 | Complete |
| PWA-03 | Phase 2 | Complete |
| PWA-04 | Phase 01.1 | Pending |

*Traceability note (Phase 13): plan 13-01 lists UI-04 in its `requirements` and NATIVE-34 cites it, as a gate reference only (the sketch gate of the prototype-less screens), exactly as Phase 12 did. UI-04 stays owned by Phase 2. NATIVE-31 and NATIVE-33 are pulled from Phase 11 (D-616) and cover MODER-05 and CHAT-07 in part; the Phase 11 rows above name what stays.*

*Traceability note (Phase 12.2): plans 12.2-02 and 12.2-05 list UI-04 in their `requirements` and PFORM-60 cites it, as a gate reference only (the sketch gate 019 of the prototype-less screens), exactly as Phases 12 and 12.1 did. UI-04 stays owned by Phase 2 and is not re-mapped to Phase 12.2; the PFORM-43..60 rows above are the Phase 12.2 traceability. PFORM-43 and PFORM-50 supersede the storage and placement wording of PFORM-29 (a condition on the shown question) and the placement helper of quick 261106-ei5; PFORM-46, PFORM-47 and PFORM-48 extend PFORM-30, PFORM-33 and PFORM-31 down the chain of branches.*

*Traceability note (Phase 12.1): plans 12.1-02 and 12.1-05 list UI-04 in their `requirements` and PFORM-42 cites it, as a gate reference only (the sketch gate 018 of the prototype-less screens), exactly as Phase 12 did. UI-04 stays owned by Phase 2 and is not re-mapped to Phase 12.1; the PFORM-27..42 rows above are the Phase 12.1 traceability.*

*Traceability note (Phase 12): plan 12-01 lists UI-04 in its `requirements` and PFORM-26 cites it, as a gate reference only (the sketch gate of the prototype-less screens). UI-04 stays owned by Phase 2 (row above) and is not re-mapped to Phase 12; the PFORM-01..26 rows above are the Phase 12 traceability.*

*Traceability note (Phase 10): plans 10-01, 10-02 and 10-11 to 10-15 list UI-04 in their `requirements` as a gate reference only (the sketch gate 020 of the prototype-less screens), exactly as Phases 12 and 12.1 did. UI-04 stays owned by Phase 2 and is not re-mapped to Phase 10; the MCOMM, MPUB and MSTORY rows above are the Phase 10 traceability. MODER-04 is split again: its stories and communities half is delivered by MSTORY-09, MCOMM-10 and MCOMM-11 (Phase 10), and Phase 11 keeps the reports queue and "block author".*

**Coverage:**

- v1 requirements: 690 total (689 before the Phase 12.8 plan revision, plus SRCH-35 from that revision on 2026-12-01 after sketch 029; 655 before Phase 12.8 planning, plus SRCH-01..34 from Phase 12.8 planning on 2026-12-01; 629 before Phase 12.7 planning, plus PIN-01..26 from Phase 12.7 planning on 2026-11-30; 602 before Phase 12.6 research, plus GRID-01..27 from Phase 12.6 research on 2026-11-27; 572 before Phase 11.1 research, plus BPERM-01..30 from Phase 11.1 research on 2026-11-24; 543 before Phase 12.4 research, plus CASE-01..29 from Phase 12.4 research on 2026-11-16; 516 before Phase 10.2 planning, plus OPEN-01..27 from Phase 10.2 research on 2026-11-13; 492 before Phase 10.1 planning, plus TICK-01..24 from Phase 10.1 planning on 2026-11-12; 465 before Phase 10 planning, plus MCOMM-01..11, MPUB-01..07 and MSTORY-01..09 from Phase 10 planning on 2026-11-10; 454 after Phase 12.2 planning, plus NOVF-01..11 from Phase 12.3 planning on 2026-11-09; 436 after Phase 12.1 planning, plus PFORM-43..60 from Phase 12.2 planning on 2026-11-06; 420 after Phase 13 planning, plus PFORM-27..42 from Phase 12.1 planning on 2026-11-05; 384 after Phase 12 planning, plus NATIVE-01..36 from Phase 13 planning on 2026-11-04; 358 after Phase 09.4 planning, plus PFORM-01..26 from Phase 12 planning on 2026-10-29; 316 after Phase 09.3 planning, plus CTK-01..42 from Phase 09.4 planning on 2026-10-27; 302 after Phase 09.2 planning, plus PEND-01..14 from Phase 09.3 planning on 2026-10-26; 249 after Phase 09.1 planning, plus DBT-01..53 from Phase 09.2 planning on 2026-10-22; 215 after Phase 09 planning, plus PAY-01..34 from Phase 09.1 planning on 2026-10-20; 193 after Phase 08.7 planning, plus SOCIAL-01..10, FOLLOW-01..06 and EXPL-01..06 from Phase 09 planning on 2026-10-19; 172 after Phase 08.6 planning, plus INSIGHT-01..21 from Phase 08.7 planning on 2026-10-18; previously 89 after Phase 05.2 planning — recounted from the traceability table on 2026-09-25 — plus REELS-01..08 from Phase 05.3 planning on 2026-09-26, plus STORE-01..21 from Phase 08.2 planning on 2026-10-08, plus COURSE-01..15 from Phase 08.3 planning on 2026-10-13, plus STORE-22 from Phase 08.4 planning on 2026-10-14, plus COURSE-16..27 and STORE-23 from Phase 08.5 planning on 2026-10-15, plus COURSE-28..52 from Phase 08.6 planning on 2026-10-16; STORE-06 and STORE-07 amended by Phase 08.5)
- Mapped to phases: 690
- Unmapped: 0 ✓

---
*Requirements defined: 2026-09-11*
*Last updated: 2026-12-01 — Phase 12.8 plan revision after sketch 029 (D-944, D-945): SRCH-35 added (### Post search by the header lupa: the "Menu do app" editor lists the lupa, starts it at the top, counts it toward the two top places and opens a menu saved before the phase with the lupa unnamed, so it never shows "3 of 2" and never saves a refused menu; the editor, its page and one catalog key only, with no contract, kernel or server change); SRCH-19, 21, 22 and 30 reworded (the default phone top row is three slots and five arise only from a menu saved before the phase; a URL cut at the limit is a link to the cut address as the feed delivers it and the mark's ink inside a link is neutral); decisions now D-926..D-945, UI-D-921..UI-D-936. Earlier: 2026-12-01 — Phase 12.8 planning: SRCH-01..34 added (### Post search by the header lupa: the optional `q` on `GET /v1/feed` with its bounds and closed 400 vocabulary, the one predicate fragment that never returns what the post page refuses, the case- and accent-insensitive literal match over the legend only with no index and no migration, the ids-first one-statement read and its plan pins, the `feed` topbar slot and the dense header ladder, the `/busca` page with the term in the URL and its hint, loading, empty and error states, the highlight over escaped text and the window beyond the cut, the web-before-API release and the owner's ledger; D-926..D-943, UI-D-921..UI-D-935). Earlier: 2026-11-30 — Phase 12.7 planning: PIN-01..26 added (### Pinned profile posts: the nullable pin moment and its partial index, the member update guard that lets a member author write it, the idempotent pin and unpin routes with an atomic limit of three, the author-only and bare-404 rules, the pinned-first order of the author grid on the unchanged cursor, the optional `pinned` and `canPin` payload keys, the pin row, the notices, the pinned tile and its accessible name, the web-before-API release order and the owner's ledger; D-911..D-925, UI-D-911..UI-D-919). Earlier: 2026-11-27 — Phase 12.6 research: GRID-01..27 added (### Profile post grid: the author filter and its gate, the count, the video poster, the lock block and the counts cell). Earlier: 2026-11-17 — Phase 12.5 research: VOICE-01..37 added (### Voice messages: a chat message is text or one recording, recording and sending, the audio kind and its normalization in the worker, the player, access and quota, previews and push, cases, the app shell text, release and owner proofs, and the removal of a member's recordings with the account). Earlier: 2026-11-16 — Phase 12.4 research: CASE-01..29 added (### Support cases: the case as the support conversation with a number, a state, an owner, a category and a priority, the per-tenant number, one active case per member, the transition table in the database, the take on reply and the reopen on a member message, the assign permission, the first-message fields, the subject fallback, the append-only history, the 7-day auto-close, the member thread and "Meus chamados", the inbox with tabs and filters, the badges, the realtime signal, the resolved bell row and push, the team pushes, the migration of existing conversations, the owner's per-case Atendimento, the cross-tenant proofs, the closed contracts, the untouched direct and group conversations, the expand-only ordered release, the pt-BR vocabulary and the owner's two proofs; D-800..D-815, D-836..D-845, UI-D-816..UI-D-835); CHAT-02, CHAT-03, INSIGHT-13 and INSIGHT-21 annotated. Earlier: 2026-11-12 — Phase 10.1 planning: TICK-01..24 added (### Event tickets: the third mapping kind `event`, the form fields, the lock, the paid presence from an approved purchase, refund and chargeback, the closed doors, the courtesy, the member states, the notification, the origin marks, the Pagamentos delivery rows, neutrality, the cross-tenant proofs, the expand-only release and the owner's first real purchase; D-740..D-760, UI-D-740..UI-D-766); EVENT-03 and PAY-21 annotated. Earlier: 2026-11-10 — Phase 10 planning: MCOMM-01..11, MPUB-01..07 and MSTORY-01..09 added (### Rede Social, member stories and communities: the creator-scoped publishing seam, member stories in Explorar, member-created communities with a per-member limit, the moderator's story and community removal with its log rows, the `social` switch semantics; D-701..D-718, UI-D-697..UI-D-720); MODER-04 split again (stories and communities to Phase 10, "block author" stays in Phase 11) and set Pending; V2-CONT-02 annotated as specified. Earlier: 2026-11-09 — Phase 12.3 planning: NOVF-01..11 added (### Backend pendencies of the November front: the track texts on the member read, the second covers of a track, a course, a module and an event, the store's featured product, featured list, own categories seeded once, the one-time initial load by name and the product category, the phone menu kept in the tenant's brand and delivered by the bootstrap, and the cross-tenant proofs, the release order and the owner's ledger; D-690..D-700, OQ-1..OQ-6, UI-D-685..UI-D-696). Earlier: 2026-11-06 — Phase 12.2 planning: PFORM-43..60 added (### Tenant profile form, third block: the branch as a tenant-owned object with an opener, opening answers and an optional name, the rules of openers and order, three levels and fifteen branches per form, the chain-aware gate and purge, the locks over branches, create/edit/undo/archive/reactivate, the order as the tree, the member read and save over the chain, the chain-aware counts and readers, the privacy rule for public questions under private openers (WR-06), the pure visibility and tree-order functions with the chain parity table, the expand-only fan-out and the tenant move of the circular pair, the builder blocks, the branch sheet and refusals, the Fluxo view, the member's block reveal and the sketch gate 019; D-640..D-653, UI-D-665..UI-D-684). Earlier: 2026-11-05 — Phase 12.1 planning: PFORM-27..42 added (### Tenant profile form, second block: the steps table and its default-step backfill, the steps API and the one global layout, one-level conditional questions with their rules, the visibility-aware gate, the locks and the dependents refusals, the per-step save, stored equals visible with the purge of closed answers (archived included), the stepper, the one-scroll edit, the erase warning, the builder steps and condition editor, the visibility-aware counts and readers, the limits and fan-out, the parity of the visibility rule and the sketch gate 018; D-620..D-636, UI-D-642..UI-D-664). Earlier: 2026-11-04 — Phase 13 planning: NATIVE-01..36 added (### Native app: the native shell, the bridge, native push, links that open the app, the lock, the saved feed, account deletion, the per-store purchase switch off by default, the report and block slice pulled from Phase 11, the App tab, the sealed credentials, the protected release workflow and the store listing; D-600..D-619, UI-D-600..UI-D-641); MODER-05 and CHAT-07 annotated as split to Phase 13 in part; V2-PROF-02 and V2-PLAT-03 annotated as promoted; the Out of Scope native-apps row amended. Earlier: 2026-10-29 — Phase 12 planning: PFORM-01..26 added (### Tenant profile form: the toggleable `profile_form` module, the hard gate in `requireAuth` for required questions and the dismissible notice for optional ones, thirteen typed answers validated by one contract, answers private by default with a per-question public flag, archive instead of delete, the lock rules for answered questions, the CSV export logged in the moderation log, and the builder, completion and profile screens behind sketch gate 016; D-580..D-596, UI-D-564..UI-D-599); V2-PLAT-08 annotated as partly superseded. Earlier: 2026-10-27 — Phase 09.4 planning: CTK-01..42 added (### Customer-owned Supabase project: a tenant on a Supabase project of the customer's own account through a scoped token limited to that one project, sealed per project, with the organisation pinned per project, the provider and rate limiter per token, the token state as its own axis that never takes a tenant offline, the three journeys (wizard, move, owner change), the hidden prompt, the permission probe and the Banco, header and list surfaces; D-566..D-579, UI-D-549..UI-D-563). Earlier: 2026-10-26 — Phase 09.3 planning: PEND-01..14 added (### Backend pendencies of the FRONT.pdf: delete event, delete archived community, the 30-moment and 15-character limits, the Android icon without a frame). Earlier: 2026-10-22 — Phase 09.2 planning: DBT-01..53 added (### Database per tenant: one Supabase project per tenant, the control-plane mirror and registry, the explicit routing lanes, sealed credentials, the idempotent bootstrap with a step status, the migration fan-out with a version per tenant, the per-project queues, the move tool, the held-out screens and the panel Banco surfaces; D-533..D-547, UI-D-533..UI-D-548); V2-PLAT-07 annotated as retired by D-533. Previously 2026-10-20 — Phase 09.1 planning: PAY-01..34 added (### Payments: per-tenant payment-gateway access through a signed webhook behind a provider-neutral seam, the `access_grants` table replacing the global `email_allowlist`, the cut and return of a lapsed subscription with its own error code, the Pagamentos admin screens and the gateway-driven store purchase and revocation; D-485..D-509, UI-D-513..UI-D-532); the Out of Scope billing row and the Store intro and STORE-07 annotated. Previously 2026-10-19 — Phase 09 planning: SOCIAL-01..10, FOLLOW-01..06 and EXPL-01..06 added (### Rede Social: the toggleable `social` module with the follow graph, member posts shown only to followers in Explorar, bounded member media and the minimum moderation path; D-466..D-484, UI-D-491..UI-D-512); PROF-03 reworded (members browse the directory only while `social` is on) and set Pending until the phase delivers; MODER-04 split (member posts moved to SOCIAL-07); V2-CONT-01 annotated as specified. Previously 2026-10-18 — Phase 08.7 planning: INSIGHT-01..21 added (### Tenant Insights: the member's "Sua atividade" and the tenant admin's "Visão do dono" on a nightly per-tenant snapshot, "Em breve" for metrics with no source; D-455..D-465, UI-D-466..UI-D-490); V2-PLAT-04 annotated as partly promoted. Previously 2026-10-16 — Phase 08.6 planning: COURSE-28..52 added (### Courses, the member area: Início, Trilhas, Meu progresso, the streak, the live reminder, the new-content notices and the live reactivation; D-435..D-454). Previously 2026-10-14 — Phase 08.4: STORE-22 added; STORE-03, COURSE-08 and COURSE-11 reworded to the product-side write path (D-418). Previously 2026-10-13 — Phase 08.3 planning: COURSE-01..15 added (### Courses), the "Courses / LMS" and "Prototype extras" Out of Scope rows amended. Previously 2026-10-08 — Phase 08.2 planning: STORE-01..21 added (### Store), COMM-02 and COMM-03 amended (Pending until 08.2 delivers), Out of Scope billing row reworded.*
