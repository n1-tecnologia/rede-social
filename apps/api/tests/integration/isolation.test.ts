import { spawnSync } from 'node:child_process';
import { PLATFORM_TERMS_VERSION, TENANT_HOST_HEADER } from '@rede-social/contracts';
import { sqlClient } from '@rede-social/core/db';
import { stopBoss } from '@rede-social/core/server/jobs/boss';
import { moduleFlags } from '@rede-social/core/server/modules/flags-cache';
import {
  communityCreateLimiter,
  storyPublishLimiter,
} from '@rede-social/core/server/safety/limits';
import { createClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readyVoiceAsset, removeVoiceRows } from './chat-voice-fixtures';
import {
  insertFixtureProduct,
  insertLikeAt,
  insertMembershipAt,
  insertPostAt,
  insertStoryAt,
  rebuildDashboard,
  removeDashboardFixtures,
  removeFixtureProduct,
} from './dashboard-fixture';
import {
  removeDirectRows,
  resetDirectLimiters,
  sharedDirectIdentity,
  withDirectModules,
} from './direct-fixtures';
import { buildLearnFixture, learnRequest, removeLearnFixture } from './learn-fixture';
import { removeTicketEvents, ticketEvent, ticketMapping } from './payments-apply-fixtures';
import {
  adminSql,
  api,
  authAdmin,
  createSharedIdentity,
  HOSTS,
  removeIdentitiesByPrefix,
  removePaymentIntegrations,
  removePaymentMappings,
  removeProfileFormByPrefix,
  SEED_PASSWORD,
  seedPaymentIntegration,
  seedPaymentMapping,
  seedProfileFormAnswer,
  seedProfileFormBranch,
  seedProfileFormQuestion,
  seedProfileFormStep,
  setPaymentsRow,
  signInAs,
  uploadAvatar,
  withCommunitiesEnabled,
  withModuleEnabled,
  withSocialEnabled,
  withStoreEnabled,
  withStoriesEnabled,
} from './setup';

/**
 * TENANT-05 — the phase's exit gate at the API level, and every later phase's regression gate.
 *
 * The rule this file exists to enforce (ROADMAP cross-cutting): **every new endpoint adds a
 * cross-tenant case here.** The question it answers is always the same one — "can a session of
 * tenant A ever see, name or touch a row of tenant B?" — asked once per shape of answer (list,
 * detail, empty, disabled, blocked, wrong host, platform identity, public host lookup).
 *
 * TENANT-05 adjacency: both seeded tenants get posts with the SAME caption and their members share
 * the `member@…` local part, so a leak that matched on a value rather than on `tenant_id` cannot
 * pass by looking plausible. Every assertion below compares IDS, never contents.
 *
 * Phase 4 (04-10) RETARGETED the list/detail/empty/disabled cases from the deleted reference module
 * onto the feed. Not one shape of answer was dropped in the move — that is the point: D-19's removal
 * had to leave this gate exactly as strong as it found it.
 *
 * Phase 3 (03-08) grew the file to every surface that phase added — the private `media` bucket's
 * signed URLs, the provider's playback tokens, the member directory and the profile's avatar gate —
 * because SCHEMA-CONVENTIONS §(j) rule 2 makes that mandatory, not optional: every new table,
 * endpoint, bucket and topic re-runs this matrix. Those cases were LIFTED from `media.test.ts`,
 * `media-playback.test.ts`, `members.test.ts` and `profile.test.ts` rather than re-derived, which is
 * the whole point of a shared suite: one place where the whole matrix runs.
 *
 * **Every Phase 3 case asserts the POSITIVE CONTROL beside its negative** — each community really
 * can reach its OWN asset, member and profile. Without that, a globally broken route (a 404 for
 * everyone, a disabled module, a dead migration) would make the isolation assertion pass vacuously
 * and certify a guarantee that had stopped existing (T-03-56).
 *
 * Deeper single-concern cases already live elsewhere and are deliberately NOT duplicated here:
 *   - `auth-middleware.test.ts` — token verification, blocked/suspended semantics, host matching
 *   - `bootstrap.test.ts`       — the bootstrap payload itself
 *   - `feed.test.ts`            — the feed module's guard chain, keyset paging and write rules
 *   - `modules.test.ts`         — requireModule/requireRole ordering and the flags cache
 *   - `supabase/tests/020-tenant-isolation.sql` — the same isolation proved inside Postgres
 */

type Envelope = { error: { code: string; message: string; details?: unknown } };
type BootstrapBody = { tenant: { id: string; slug: string }; modules: { key: string }[] };

const SUPER_ADMIN_EMAIL = process.env.SUPER_ADMIN_EMAIL ?? 'superadmin@rede-social.test';
const SUPER_ADMIN_PASSWORD = process.env.SUPER_ADMIN_PASSWORD ?? '';

/** Adjacency: the SAME caption in both tenants, so only the id can tell the rows apart. */
const SHARED_TITLE = 'Reunião de sábado, às 10h.';
const RUN = Date.now();
const EMPTY_SLUG = `rede-empty-${RUN}`.slice(0, 40);
const NOFEED_SLUG = `rede-social-nofeed-${RUN}`.slice(0, 40);
const SUSPENDED_SLUG = `rede-social-susp-${RUN}`.slice(0, 40);
const EMPTY_HOST = `rede-empty-${RUN}.localhost`;
const NOFEED_HOST = `rede-social-nofeed-${RUN}.localhost`;
const SUSPENDED_HOST = `rede-social-susp-${RUN}.localhost`;
const THROWAWAY_PASSWORD = 'Segredo123';

const tokens = {
  demoMember: '',
  labMember: '',
  demoAdmin: '',
  labAdmin: '',
  emptyMember: '',
  nofeedMember: '',
  blockedMember: '',
  superAdmin: '',
};
const tenantIds = { demo: '', lab: '', empty: '', nofeed: '', suspended: '' };
/** 04-10: the list/detail fixture, now FEED posts — the reference module that used to carry these
 * cases was deleted with D-19, and the gate keeps every one of them against a real module. */
const itemIds = { demo: [] as string[], lab: [] as string[] };
const throwawayUsers: string[] = [];
let blockedUserId = '';

/** Phase 3 fixtures: a ready image and a ready video on EACH side, so every negative has a control. */
const assets = {
  demoImage: '',
  labImage: '',
  demoVideo: '',
  labVideo: '',
  /** 05-09: a perfectly usable COVER on each side — the cover gate's negative and its control. */
  demoCover: '',
  labCover: '',
};
const mediaAssetIds: string[] = [];
/** Communities the 05-09 cover case creates; removed BEFORE the assets they point at. */
const coverCommunityIds: string[] = [];
const displayNames = { demo: '', lab: '' };
const membershipIds = { demo: '', lab: '' };

/**
 * 04-08 fixtures: one live post on EACH side plus one of the demo's own that is then removed. The
 * captions are deliberately identical across the two tenants (TENANT-05 adjacency), so a leak that
 * matched on content rather than on `tenant_id` could not pass by looking plausible.
 */
const SHARED_CAPTION = 'Aviso da comunidade sobre o encontro.';
const postIds = { demo: '', lab: '', demoRemoved: '' };

/** 05.3-02: the Reels lanes read, named once — case b9 probes it and f2's host-mismatch loop walks it. */
const REELS_LANES_PATH = '/v1/feed/video-communities';

const request = (path: string, token?: string, headers: Record<string, string> = {}) =>
  api.request(path, {
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
  });

const code = async (res: Response) => ((await res.json()) as Envelope).error.code;

async function tenantIdBySlug(slug: string): Promise<string> {
  const [row] = await adminSql<{ id: string }[]>`
    select id from public.tenants where slug = ${slug}`;
  if (!row) throw new Error(`tenant ${slug} is not seeded — run pnpm db:seed first`);
  return row.id;
}

async function throwawayMember(tenantId: string, email: string): Promise<string> {
  const { data, error } = await authAdmin().createUser({
    email,
    password: THROWAWAY_PASSWORD,
    email_confirm: true,
    user_metadata: { name: 'Isolamento' },
  });
  if (error || !data.user) throw new Error(`createUser failed for ${email}: ${error?.message}`);
  throwawayUsers.push(data.user.id);
  await adminSql`
    insert into public.memberships (tenant_id, user_id, role, status)
    values (${tenantId}::uuid, ${data.user.id}::uuid, 'member', 'active')`;
  return signInAs(email, THROWAWAY_PASSWORD);
}

/**
 * A READY video in a known state, written directly (the `media-playback.test.ts` fixture). The
 * ingest path is 03-06's subject and is proved end to end there; what matters here is what the
 * playback endpoint does to a row, which does not depend on how the row got there.
 */
async function seedVideo(tenantId: string, email: string, filename: string): Promise<string> {
  const [row] = await adminSql<{ id: string }[]>`
    insert into public.media_assets
      (tenant_id, owner_user_id, kind, purpose, status, provider, provider_asset_id, playback_id,
       mime, bytes, duration_seconds, aspect_ratio, filename, ready_at)
    select ${tenantId}::uuid, u.id, 'video', 'post', 'ready', 'fake',
           ${`fake-iso-${crypto.randomUUID()}`}, ${`fake-playback-iso-${filename}`},
           'video/mp4', 1048576, 12, '16:9', ${filename}, now()
      from public.users u where u.email = ${email}
    returning id`;
  if (!row) throw new Error(`could not seed a video for ${email}`);
  mediaAssetIds.push(row.id);
  return row.id;
}

/**
 * A READY COVER image, written directly in the `seedVideo` shape (05-09).
 *
 * The cover gate's negative is only meaningful beside an asset that is perfectly usable AS A COVER,
 * so this fixture carries the exact tuple the service accepts — `kind = 'image'`,
 * `purpose = 'cover'`, `status = 'ready'` — plus a non-empty `variant_widths`, which is what the
 * community projection hands `MediaImage` as its `srcSet` ladder. A refusal can then only be about
 * WHOSE asset it is.
 */
async function seedCover(tenantId: string, email: string, filename: string): Promise<string> {
  const [row] = await adminSql<{ id: string }[]>`
    insert into public.media_assets
      (tenant_id, owner_user_id, kind, purpose, status, provider, mime, bytes, width, height,
       variant_widths, filename, ready_at)
    select ${tenantId}::uuid, u.id, 'image', 'cover', 'ready', 'supabase',
           'image/webp', 262144, 1600, 700, '{320,640,960,1280}'::int[], ${filename}, now()
      from public.users u where u.email = ${email}
    returning id`;
  if (!row) throw new Error(`could not seed a cover for ${email}`);
  mediaAssetIds.push(row.id);
  return row.id;
}

/**
 * A READY STORY image, written directly in the `seedCover` shape (05.1-01): the exact tuple
 * `publishStory` accepts — `kind = 'image'`, `purpose = 'story'`, `status = 'ready'` — so a refused
 * publish can only be about the community it names, never about the asset.
 */
async function seedStoryImage(tenantId: string, email: string): Promise<string> {
  const [row] = await adminSql<{ id: string }[]>`
    insert into public.media_assets
      (tenant_id, owner_user_id, kind, purpose, status, provider, mime, bytes, width, height,
       variant_widths, filename, ready_at)
    select ${tenantId}::uuid, u.id, 'image', 'story', 'ready', 'supabase',
           'image/webp', 262144, 1080, 1920, '{640,1080}'::int[], 'story.webp', now()
      from public.users u where u.email = ${email}
    returning id`;
  if (!row) throw new Error(`could not seed a story image for ${email}`);
  mediaAssetIds.push(row.id);
  return row.id;
}

/**
 * Service-key Storage client for fixture cleanup only (direct deletes from `storage.objects` are
 * refused — the 02-13 finding). Built here like `authAdmin()` rather than importing
 * `@rede-social/core/server/supabase-admin`, which Biome confines to the kernel's admin lane.
 */
function storageAdmin() {
  return createClient(process.env.SUPABASE_URL ?? '', process.env.SUPABASE_SERVICE_KEY ?? '', {
    auth: { persistSession: false, autoRefreshToken: false },
  }).storage;
}

async function removeMediaObjects(tenantId: string, assetId: string): Promise<void> {
  const rows = await adminSql<{ name: string }[]>`
    select name from storage.objects
     where bucket_id = 'media' and name like ${`${tenantId}/media/${assetId}/%`}`;
  if (rows.length === 0) return;
  await storageAdmin()
    .from('media')
    .remove(rows.map((row) => row.name));
}

/** A post written straight through the admin connection; `removed` sets the soft-delete stamp. */
async function seedPost(tenantId: string, caption: string, removed = false): Promise<string> {
  const [row] = await adminSql<{ id: string }[]>`
    insert into public.feed_posts (tenant_id, author_user_id, caption, deleted_at)
    select ${tenantId}::uuid, u.id, ${caption},
           ${removed ? new Date().toISOString() : null}::timestamptz
      from public.users u
      join public.memberships m on m.user_id = u.id
     where m.tenant_id = ${tenantId}::uuid and m.role = 'admin_tenant'
     limit 1
    returning id`;
  if (!row) throw new Error(`could not seed a feed post in ${tenantId}`);
  return row.id;
}

async function displayNameOf(tenantId: string, email: string): Promise<string> {
  const [row] = await adminSql<{ display_name: string }[]>`
    select p.display_name from public.member_profiles p
      join public.users u on u.id = p.user_id
     where p.tenant_id = ${tenantId}::uuid and u.email = ${email}`;
  if (!row) throw new Error(`${email} has no profile in ${tenantId}`);
  return row.display_name;
}

async function membershipIdOf(tenantId: string, email: string): Promise<string> {
  const [row] = await adminSql<{ id: string }[]>`
    select m.id from public.memberships m
      join public.users u on u.id = m.user_id
     where m.tenant_id = ${tenantId}::uuid and u.email = ${email}`;
  if (!row) throw new Error(`${email} is not a member of ${tenantId}`);
  return row.id;
}

/** The voice sweeps drive a real recording through the real ffmpeg; without it they skip with this message (pgTAP 236 and 240 cover the gate). */
const hasFfmpeg = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0;
if (!hasFfmpeg) console.warn('isolation: ffmpeg is not on PATH; the direct voice sweep is skipped');

/* ── 08-10: the sweeps' shared shapes ───────────────────────────────────────────────────────── */

/** Any method, any host, an optional JSON body: the one request shape every 08-10 sweep uses. */
const send = (method: string, path: string, token: string, host: string, body?: unknown) =>
  api.request(path, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      [TENANT_HOST_HEADER]: host,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

/** `requestId` identifies the CALL, not the row — stripping it makes two refusals comparable (case q). */
function sansRequestId(raw: string): string {
  const { requestId: _requestId, ...error } = (JSON.parse(raw) as Envelope)
    .error as Envelope['error'] & { requestId?: string };
  return JSON.stringify({ error });
}

/** One bare NOT_FOUND (D-23): no `details` key at all. Returns the raw body for further needles. */
async function expectBareNotFound(res: Response, label: string): Promise<string> {
  const text = await res.text();
  expect(res.status, `${label}: ${text}`).toBe(404);
  const body = JSON.parse(text) as Envelope;
  expect(body.error.code, label).toBe('NOT_FOUND');
  expect(Object.hasOwn(body.error, 'details'), label).toBe(false);
  return text;
}

/** A session presented on another tenant's registered host is refused before any read (D-23). */
async function expectHostRefused(res: Response, label: string): Promise<void> {
  expect(res.status, label).toBe(403);
  expect(await code(res), label).toBe('TENANT_HOST_MISMATCH');
}

/** The database clock: every "since" below compares against `created_on`/`created_at` it wrote. */
async function dbNow(): Promise<Date> {
  const [row] = await adminSql<{ now: Date }[]>`select now() as now`;
  return row?.now ?? new Date();
}

/**
 * The jobs a sweep's writes queued for these tenants are CLOSED, not run (the admin-branding
 * precedent): a later suite that plays the worker for rede-demo must not inherit a fan-out about a
 * post, story or event this file already deleted. Matched by `tenantId` in the payload or by the
 * singleton key (the icon derivation keys on the tenant id).
 */
async function closeJobsSince(since: Date, tenants: string[]): Promise<void> {
  await adminSql`
    update pgboss.job set state = 'completed', completed_on = now()
     where state = 'created' and created_on >= ${since}
       and (data->>'tenantId' = any(${tenants}::text[]) or singleton_key = any(${tenants}::text[]))`;
}

/** A READY image of `purpose`, written directly (the `seedCover` shape, any purpose). */
async function seedReadyImage(
  tenantId: string,
  email: string,
  purpose: 'post' | 'cover',
): Promise<string> {
  const [row] = await adminSql<{ id: string }[]>`
    insert into public.media_assets
      (tenant_id, owner_user_id, kind, purpose, status, provider, mime, bytes, width, height,
       variant_widths, filename, ready_at)
    select ${tenantId}::uuid, u.id, 'image', ${purpose}, 'ready', 'supabase',
           'image/webp', 262144, 1600, 900, '{320,640,960,1280}'::int[], 'varredura.webp', now()
      from public.users u where u.email = ${email}
    returning id`;
  if (!row) throw new Error(`could not seed a ${purpose} image for ${email}`);
  mediaAssetIds.push(row.id);
  return row.id;
}

/** A live STORY of 24 h, written directly (the `stories.test.ts` fixture), image from `seedStoryImage`. */
async function seedLiveStory(tenantId: string, email: string): Promise<string> {
  const assetId = await seedStoryImage(tenantId, email);
  const [row] = await adminSql<{ id: string }[]>`
    insert into public.stories
      (tenant_id, author_user_id, media_asset_id, media_kind, caption, published_at, expires_at)
    select ${tenantId}::uuid, u.id, ${assetId}::uuid, 'image', ${`Varredura 08-10 ${RUN}`},
           now(), now() + interval '24 hours'
      from public.users u where u.email = ${email}
    returning id::text as id`;
  if (!row) throw new Error(`could not seed a story for ${email}`);
  return row.id;
}

async function userIdOf(email: string): Promise<string> {
  const [row] = await adminSql<{ id: string }[]>`
    select id::text as id from public.users where email = ${email}`;
  if (!row) throw new Error(`${email} is not seeded`);
  return row.id;
}

// quick 261019-jia: the dashboard reads the tenant-local YESTERDAY, and a member row only exists for
// an active member who joined before the start of the tenant-local today. The seed (and CI, which
// seeds right before the run) writes every membership and post TODAY, so on a same-day seed the two
// 08.7 dashboard sweeps below would see no member row and no content item. They craft their own
// aged rows instead of leaning on the seed's age: members joined 40 days ago, plus a post and a story.
const DASH_FIXTURE_BASE = 'iso87';
const DASH_FIXTURE = `${DASH_FIXTURE_BASE}-${RUN}`;

async function agedDashboardMember(host: keyof typeof HOSTS, name: string) {
  const member = await insertMembershipAt({
    prefix: `${DASH_FIXTURE}-${name}`,
    host,
    daysAgo: 40,
    localTime: '10:00',
  });
  return { ...member, token: await signInAs(member.email, SEED_PASSWORD) };
}

/** A ROOT comment written directly, on a post or on a story (exactly one target). */
async function seedComment(
  tenantId: string,
  target: { postId: string } | { storyId: string },
  authorUserId: string,
): Promise<string> {
  const postId = 'postId' in target ? target.postId : null;
  const storyId = 'storyId' in target ? target.storyId : null;
  const [row] = await adminSql<{ id: string }[]>`
    insert into public.feed_comments (tenant_id, post_id, story_id, author_user_id, body)
    values (${tenantId}::uuid, ${postId}::uuid, ${storyId}::uuid, ${authorUserId}::uuid,
            'Comentário de varredura.')
    returning id::text as id`;
  if (!row) throw new Error(`could not seed a comment in ${tenantId}`);
  return row.id;
}

beforeAll(async () => {
  // Leftovers of a crashed run (every `iso87-` identity of an earlier RUN).
  await removeDashboardFixtures(DASH_FIXTURE_BASE);
  if (!SEED_PASSWORD) throw new Error('SEED_PASSWORD is required (same value as `pnpm db:seed`)');
  if (!SUPER_ADMIN_PASSWORD) {
    throw new Error('SUPER_ADMIN_PASSWORD is required (same value as `pnpm db:seed`)');
  }

  tenantIds.demo = await tenantIdBySlug('rede-demo');
  tenantIds.lab = await tenantIdBySlug('rede-lab');

  // Identical-looking content on both sides (TENANT-05 adjacency).
  itemIds.demo = [
    await seedPost(tenantIds.demo, SHARED_TITLE),
    await seedPost(tenantIds.demo, SHARED_TITLE),
  ];
  itemIds.lab = [
    await seedPost(tenantIds.lab, SHARED_TITLE),
    await seedPost(tenantIds.lab, SHARED_TITLE),
  ];

  // A third tenant with the module ENABLED and zero rows: "empty" must be 200 [], never 404/500.
  const [empty] = await adminSql<{ id: string }[]>`
    insert into public.tenants (slug, display_name, rules_text, rules_version)
    values (${EMPTY_SLUG}, 'Comunidade Vazia', 'Regras de teste.', 1)
    returning id`;
  tenantIds.empty = empty?.id ?? '';
  await adminSql`
    insert into public.tenant_modules (tenant_id, module_key, enabled)
    values (${tenantIds.empty}::uuid, 'feed', true)`;
  await adminSql`
    insert into public.tenant_domains (tenant_id, host, is_primary, verified_at)
    values (${tenantIds.empty}::uuid, ${EMPTY_HOST}, true, now())`;

  // A fourth tenant with the module explicitly DISABLED. 04-10 needed this: until then the
  // disabled-module case rode on rede-lab, which does NOT have the reference module but DOES have
  // the feed (D-17). "Not here" must still answer 404 MODULE_DISABLED rather than 403.
  const [nofeed] = await adminSql<{ id: string }[]>`
    insert into public.tenants (slug, display_name, rules_text, rules_version)
    values (${NOFEED_SLUG}, 'Comunidade Sem Feed', 'Regras de teste.', 1)
    returning id`;
  tenantIds.nofeed = nofeed?.id ?? '';
  await adminSql`
    insert into public.tenant_modules (tenant_id, module_key, enabled)
    values (${tenantIds.nofeed}::uuid, 'feed', false)`;
  await adminSql`
    insert into public.tenant_domains (tenant_id, host, is_primary, verified_at)
    values (${tenantIds.nofeed}::uuid, ${NOFEED_HOST}, true, now())`;

  // A SUSPENDED tenant with a verified host: the public host lookup STILL resolves it, carrying
  // status 'suspended' so the "indisponível" screen is branded (D-32); members are refused by requireAuth.
  const [suspended] = await adminSql<{ id: string }[]>`
    insert into public.tenants (slug, display_name, rules_text, rules_version, status)
    values (${SUSPENDED_SLUG}, 'Comunidade Suspensa', 'Regras de teste.', 1, 'suspended')
    returning id`;
  tenantIds.suspended = suspended?.id ?? '';
  await adminSql`
    insert into public.tenant_domains (tenant_id, host, is_primary, verified_at)
    values (${tenantIds.suspended}::uuid, ${SUSPENDED_HOST}, true, now())`;

  tokens.demoMember = await signInAs('member@rede-demo.local', SEED_PASSWORD);
  tokens.labMember = await signInAs('member@rede-lab.local', SEED_PASSWORD);
  tokens.demoAdmin = await signInAs('admin@rede-demo.local', SEED_PASSWORD);
  tokens.labAdmin = await signInAs('admin@rede-lab.local', SEED_PASSWORD);
  tokens.superAdmin = await signInAs(SUPER_ADMIN_EMAIL, SUPER_ADMIN_PASSWORD);
  tokens.emptyMember = await throwawayMember(tenantIds.empty, `member@${EMPTY_SLUG}.local`);
  tokens.nofeedMember = await throwawayMember(tenantIds.nofeed, `member@${NOFEED_SLUG}.local`);
  tokens.blockedMember = await throwawayMember(tenantIds.demo, `blocked-${RUN}@rede-demo.local`);
  blockedUserId = throwawayUsers[throwawayUsers.length - 1] ?? '';

  for (const id of [tenantIds.demo, tenantIds.lab, tenantIds.empty, tenantIds.nofeed]) {
    moduleFlags.invalidate(id);
  }

  // Phase 3 fixtures. A REAL upload on each side (start -> PUT straight to Storage -> complete ->
  // the worker derives the ladder), so the signed-URL case runs against objects that really exist.
  assets.demoImage = await uploadAvatar(tokens.demoMember);
  assets.labImage = await uploadAvatar(tokens.labMember);
  mediaAssetIds.push(assets.demoImage, assets.labImage);
  assets.demoVideo = await seedVideo(
    tenantIds.demo,
    'admin@rede-demo.local',
    'privado-da-demo.mp4',
  );
  assets.labVideo = await seedVideo(tenantIds.lab, 'admin@rede-lab.local', 'privado-do-lab.mp4');
  // 05-09: one usable cover on each side. Same filename on both, so a leak that matched on content
  // rather than on `tenant_id` could not pass by looking plausible (the adjacency rule).
  assets.demoCover = await seedCover(tenantIds.demo, 'admin@rede-demo.local', 'capa.webp');
  assets.labCover = await seedCover(tenantIds.lab, 'admin@rede-lab.local', 'capa.webp');

  displayNames.demo = await displayNameOf(tenantIds.demo, 'member@rede-demo.local');
  displayNames.lab = await displayNameOf(tenantIds.lab, 'member@rede-lab.local');
  membershipIds.demo = await membershipIdOf(tenantIds.demo, 'member@rede-demo.local');
  membershipIds.lab = await membershipIdOf(tenantIds.lab, 'member@rede-lab.local');

  // Phase 4 (04-08): the post-detail route FEED-07's share link points at.
  postIds.demo = await seedPost(tenantIds.demo, SHARED_CAPTION);
  postIds.lab = await seedPost(tenantIds.lab, SHARED_CAPTION);
  postIds.demoRemoved = await seedPost(tenantIds.demo, SHARED_CAPTION, true);
});

afterAll(async () => {
  for (const [tenantId, assetId] of [
    [tenantIds.demo, assets.demoImage],
    [tenantIds.lab, assets.labImage],
  ] as const) {
    if (assetId) await removeMediaObjects(tenantId, assetId);
  }
  // 05-09: anything pointing AT a fixture asset goes first. The id list rather than the name is the
  // arbiter, so a run that crashed mid-case — leaving behind a community the fix will later refuse
  // to create at all — still cleans up instead of failing the delete below on the foreign key.
  const fixtureAssets = [...new Set(mediaAssetIds)].filter(Boolean);
  if (fixtureAssets.length > 0) {
    await adminSql`
      delete from public.communities where cover_asset_id = any(${fixtureAssets}::uuid[])`;
  }
  if (coverCommunityIds.length > 0) {
    await adminSql`delete from public.communities where id = any(${coverCommunityIds}::uuid[])`;
  }

  // `uploadAvatar` only creates the asset — no profile row points at it here — so the rows can be
  // deleted outright once their objects are gone.
  for (const id of fixtureAssets) {
    await adminSql`delete from public.media_assets where id = ${id}::uuid`;
  }

  const posts = [
    postIds.demo,
    postIds.lab,
    postIds.demoRemoved,
    ...itemIds.demo,
    ...itemIds.lab,
  ].filter(Boolean);
  if (posts.length > 0) {
    await adminSql`delete from public.feed_posts where id = any(${posts}::uuid[])`;
  }
  for (const userId of throwawayUsers) await authAdmin().deleteUser(userId);
  await adminSql`
    delete from public.tenants
     where slug in (${EMPTY_SLUG}, ${NOFEED_SLUG}, ${SUSPENDED_SLUG})`;
  await removeDashboardFixtures(DASH_FIXTURE);
  await stopBoss();
  await adminSql.end();
  await sqlClient.end();
});

describe('TENANT-05 — the two-tenant isolation gate', () => {
  it('a. list: a rede-demo member gets rede-demo ids only, never a rede-lab id', async () => {
    const res = await request('/v1/feed', tokens.demoMember, {
      [TENANT_HOST_HEADER]: HOSTS.demo,
    });
    expect(res.status).toBe(200);

    const { items } = (await res.json()) as { items: { id: string; caption: string }[] };
    const ids = new Set(items.map((i) => i.id));
    // Newest first, so the fixture rows lead the first page.
    for (const id of itemIds.demo) expect(ids.has(id)).toBe(true);
    for (const id of itemIds.lab) expect(ids.has(id)).toBe(false);
    // Adjacency: both tenants have rows with this exact caption, so the caption proves nothing —
    // which ids come back is what must hold.
    expect(items.filter((i) => i.caption === SHARED_TITLE)).toHaveLength(itemIds.demo.length);
  });

  it("b. detail: the other tenant's id is 404 NOT_FOUND, never 403", async () => {
    for (const labId of itemIds.lab) {
      const res = await request(`/v1/feed/posts/${labId}`, tokens.demoMember, {
        [TENANT_HOST_HEADER]: HOSTS.demo,
      });
      // 404, not 403: a 403 would confirm the row exists somewhere.
      expect(res.status).toBe(404);
      expect(await code(res)).toBe('NOT_FOUND');
    }
    // Positive control (T-03-56): the SAME shape of request against the tenant's own rows is 200,
    // so the 404s above are isolation and not a globally broken route.
    for (const demoId of itemIds.demo) {
      const own = await request(`/v1/feed/posts/${demoId}`, tokens.demoMember, {
        [TENANT_HOST_HEADER]: HOSTS.demo,
      });
      expect(own.status).toBe(200);
    }
  });

  it("b2. communities: the other tenant's community id is 404 NOT_FOUND with no details (05-01)", async () => {
    // The lab community ids come from the DATABASE rather than from the lab's own API: `communities`
    // is disabled for rede-lab in the seed (D-17 gives it feed + events), and the point of this case
    // is the DEMO session's answer, not the lab's.
    const labCommunities = await adminSql<{ id: string }[]>`
      select id from public.communities where tenant_id = ${tenantIds.lab}::uuid`;
    expect(labCommunities.length).toBeGreaterThan(0);

    for (const row of labCommunities) {
      const res = await request(`/v1/communities/${row.id}`, tokens.demoMember, {
        [TENANT_HOST_HEADER]: HOSTS.demo,
      });
      // 404, not 403: a 403 would confirm the row exists somewhere (D-23, T-05-02).
      expect(res.status).toBe(404);
      const body = (await res.json()) as Envelope;
      expect(body.error.code).toBe('NOT_FOUND');
      // No `details` key at all — the absence IS the existence-oracle control, so a status-only
      // assertion would not cover it.
      expect(Object.hasOwn(body.error, 'details')).toBe(false);
    }

    // Positive control (T-03-56) IN THE SAME TEST: the demo session really can read its OWN
    // communities, by list and by id — so the 404s above are isolation, not a broken route.
    const list = await request('/v1/communities', tokens.demoMember, {
      [TENANT_HOST_HEADER]: HOSTS.demo,
    });
    expect(list.status).toBe(200);
    const { items } = (await list.json()) as { items: { id: string }[] };
    expect(items.length).toBeGreaterThan(0);
    for (const item of items) {
      expect(labCommunities.map((row) => row.id)).not.toContain(item.id);
      const own = await request(`/v1/communities/${item.id}`, tokens.demoMember, {
        [TENANT_HOST_HEADER]: HOSTS.demo,
      });
      expect(own.status).toBe(200);
    }
  });

  it("b3. stories: the other tenant's story id is 404 NOT_FOUND with no details (05-05)", async () => {
    // The lab story ids come from the DATABASE rather than from the lab's own API: `stories` is
    // disabled for rede-lab in the seed (D-17 gives it feed + events), and the point of this case
    // is the DEMO session's answer, not the lab's.
    //
    // A story is the shortest-lived row in the product, and that is exactly why it is here: "it
    // expires in a day anyway" is not isolation, and an EXPIRED story of another tenant must answer
    // the same 404 an active one does — the seed gives the lab both, so this loop covers both.
    const labStories = await adminSql<{ id: string }[]>`
      select id from public.stories where tenant_id = ${tenantIds.lab}::uuid`;
    expect(labStories.length).toBeGreaterThan(0);

    for (const row of labStories) {
      const res = await request(`/v1/stories/${row.id}`, tokens.demoMember, {
        [TENANT_HOST_HEADER]: HOSTS.demo,
      });
      // 404, not 403: a 403 would confirm the row exists somewhere (D-23, T-05-30).
      expect(res.status).toBe(404);
      const body = (await res.json()) as Envelope;
      expect(body.error.code).toBe('NOT_FOUND');
      // No `details` key at all — the absence IS the existence-oracle control, so a status-only
      // assertion would not cover it.
      expect(Object.hasOwn(body.error, 'details')).toBe(false);
    }

    // Positive control (T-03-56) IN THE SAME TEST: the demo session really can read its OWN
    // stories, by strip and by id — so the 404s above are isolation, not a broken route.
    const list = await request('/v1/stories', tokens.demoMember, {
      [TENANT_HOST_HEADER]: HOSTS.demo,
    });
    expect(list.status).toBe(200);
    const { items } = (await list.json()) as { items: { id: string }[] };
    expect(items.length).toBeGreaterThan(0);
    for (const item of items) {
      expect(labStories.map((row) => row.id)).not.toContain(item.id);
      const own = await request(`/v1/stories/${item.id}`, tokens.demoMember, {
        [TENANT_HOST_HEADER]: HOSTS.demo,
      });
      expect(own.status).toBe(200);
    }
  });

  // b4 was 05-08's community pins, retired with the pin model in 05.2-11 (HIGHLIGHT-05, D-116); its
  // crossings are b7's highlight crossings now. 06-01 reuses the free letter for events.
  it("b4. events: the other tenant's events never reach a demo list, and a demo session on the lab host is refused (06-01)", async () => {
    // Both sides from the DATABASE: `events` is enabled for rede-lab too (D-17), so the lab has its
    // own seeded events with titles IDENTICAL to the demo's (§(j) adjacency) — which is why every
    // assertion below compares ids, never titles. The detail route is 06-03's, so its cross-tenant
    // 404 is asserted there and again below (06-03); this case owns the LIST and the detail.
    const labEvents = await adminSql<{ id: string }[]>`
      select id from public.events where tenant_id = ${tenantIds.lab}::uuid`;
    const demoEvents = await adminSql<{ id: string }[]>`
      select id from public.events where tenant_id = ${tenantIds.demo}::uuid`;
    expect(labEvents.length).toBeGreaterThan(0);
    expect(demoEvents.length).toBeGreaterThan(0);
    const labIds = labEvents.map((row) => row.id);

    const seen: string[] = [];
    for (const period of ['upcoming', 'past']) {
      let cursor: string | null = null;
      for (let guard = 0; guard < 40; guard++) {
        const query: string = cursor
          ? `?period=${period}&limit=25&cursor=${encodeURIComponent(cursor)}`
          : `?period=${period}&limit=25`;
        const res = await request(`/v1/events${query}`, tokens.demoMember, {
          [TENANT_HOST_HEADER]: HOSTS.demo,
        });
        expect(res.status).toBe(200);
        const body = (await res.json()) as { items: { id: string }[]; nextCursor: string | null };
        seen.push(...body.items.map((item) => item.id));
        cursor = body.nextCursor;
        if (cursor === null) break;
      }
    }
    for (const id of labIds) expect(seen).not.toContain(id);

    // Positive control IN THE SAME TEST: the demo member's two lists DO contain the demo tenant's own
    // seeded events, so the absences above are isolation, not an empty or broken route.
    for (const row of demoEvents) expect(seen).toContain(row.id);

    // …and the same session presented on the lab's registered host is refused before any read.
    const mismatch = await request('/v1/events', tokens.demoMember, {
      [TENANT_HOST_HEADER]: HOSTS.lab,
    });
    expect(mismatch.status).toBe(403);
    expect(await code(mismatch)).toBe('TENANT_HOST_MISMATCH');

    // 06-03: the DETAIL route. A lab event id read by the demo member is ONE bare 404 with no
    // details (D-23), exactly like an unknown id, and answering it is the same bare 404 with nothing
    // written; the demo member's own event is 200 (the positive control, in the same test).
    for (const id of labIds.slice(0, 2)) {
      const foreign = await request(`/v1/events/${id}`, tokens.demoMember, {
        [TENANT_HOST_HEADER]: HOSTS.demo,
      });
      expect(foreign.status).toBe(404);
      const text = await foreign.text();
      const body = JSON.parse(text) as Envelope;
      expect(body.error.code).toBe('NOT_FOUND');
      expect(body.error.details).toBeUndefined();
      expect(text).not.toContain(id);

      const answer = await api.request(`/v1/events/${id}/rsvp`, {
        method: 'PUT',
        headers: {
          authorization: `Bearer ${tokens.demoMember}`,
          [TENANT_HOST_HEADER]: HOSTS.demo,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ answer: 'going' }),
      });
      expect(answer.status).toBe(404);
      expect(((await answer.json()) as Envelope).error.details).toBeUndefined();

      // 06-05: the in-person CHECK-IN, with the lab event's REAL code (read through adminSql): the
      // SECURITY DEFINER function filters by the caller's tenant, so the answer is the same bare 404
      // as an unknown id, and neither an attendance nor a guess counter is written on the lab's side.
      const [secret] = await adminSql<{ checkin_code: string }[]>`
        select checkin_code from public.event_secrets where event_id = ${id}::uuid`;
      const labRows = async () => {
        const [row] = await adminSql<{ n: number }[]>`
          select (select count(*)::int from public.event_attendances where event_id = ${id}::uuid)
               + (select count(*)::int from public.event_checkin_attempts where event_id = ${id}::uuid) as n`;
        return row?.n ?? 0;
      };
      const labBefore = await labRows();
      const checkIn = await api.request(`/v1/events/${id}/check-in`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${tokens.demoMember}`,
          [TENANT_HOST_HEADER]: HOSTS.demo,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ code: secret?.checkin_code ?? 'K7QM' }),
      });
      expect(checkIn.status).toBe(404);
      expect(((await checkIn.json()) as Envelope).error.details).toBeUndefined();
      expect(await labRows()).toBe(labBefore);

      // 06-06: the online ENTER. Whatever the lab event's format, the demo lane gets the same bare
      // 404 as an unknown id: no meeting URL in the body and nothing written on the lab's side.
      const entered = await api.request(`/v1/events/${id}/enter`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${tokens.demoMember}`,
          [TENANT_HOST_HEADER]: HOSTS.demo,
        },
      });
      expect(entered.status).toBe(404);
      const enteredText = await entered.text();
      expect((JSON.parse(enteredText) as Envelope).error.details).toBeUndefined();
      expect(enteredText).not.toContain('meet.example.test');
      expect(await labRows()).toBe(labBefore);
    }

    // 06-05: the check-in POST presented on the lab's registered host is refused before any read
    // (f2's host-mismatch loop is GET-only).
    const hostMismatch = await api.request(`/v1/events/${demoEvents[0]?.id ?? ''}/check-in`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${tokens.demoMember}`,
        [TENANT_HOST_HEADER]: HOSTS.lab,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ code: 'K7QM' }),
    });
    expect(hostMismatch.status).toBe(403);
    expect(await code(hostMismatch)).toBe('TENANT_HOST_MISMATCH');
    // 06-06: …and so is the enter POST.
    const enterMismatch = await api.request(`/v1/events/${demoEvents[0]?.id ?? ''}/enter`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${tokens.demoMember}`,
        [TENANT_HOST_HEADER]: HOSTS.lab,
      },
    });
    expect(enterMismatch.status).toBe(403);
    expect(await code(enterMismatch)).toBe('TENANT_HOST_MISMATCH');
    const [written] = await adminSql<{ n: number }[]>`
      select count(*)::int as n from public.event_attendances a
        join public.users u on u.id = a.user_id
       where a.tenant_id = ${tenantIds.lab}::uuid and u.email = 'member@rede-demo.local'`;
    expect(written?.n).toBe(0);
    const own = await request(`/v1/events/${demoEvents[0]?.id ?? ''}`, tokens.demoMember, {
      [TENANT_HOST_HEADER]: HOSTS.demo,
    });
    expect(own.status).toBe(200);
  });

  it("b5. covers: a demo admin cannot point a community at the lab's asset, and learns nothing by trying (05-09)", async () => {
    // GAP 1 of 05-VERIFICATION.md. `cover_asset_id` is the one Phase 5 write that took a
    // client-supplied id straight into SQL: the single-column foreign key cannot save it, because
    // referential integrity runs as the TABLE OWNER and therefore bypasses RLS. So a foreign id
    // PERSISTED, and the 23503-vs-201 split (random uuid -> unhandled 500; real foreign id -> 201)
    // was a working cross-tenant existence oracle over an enumerable uuid space.
    //
    // Both halves are asserted here: the id must not be written, AND the two refusals must be one
    // answer. The second is the part a status-only assertion would miss.
    const write = (path: string, method: string, body: unknown) =>
      api.request(path, {
        method,
        headers: {
          authorization: `Bearer ${tokens.demoAdmin}`,
          'content-type': 'application/json',
          [TENANT_HOST_HEADER]: HOSTS.demo,
        },
        body: JSON.stringify(body),
      });

    // The PATCH target, created through the API carrying the DEMO cover — so the "it did not move"
    // assertion below compares a real id against a real id rather than null against null.
    const mine = await write('/v1/communities', 'POST', {
      name: 'Comunidade de isolamento 05-09',
      coverAssetId: assets.demoCover,
    });
    expect(mine.status).toBe(201);
    const own = (await mine.json()) as { id: string; coverAssetId: string | null };
    coverCommunityIds.push(own.id);
    expect(own.coverAssetId).toBe(assets.demoCover);

    // 1. A CREATE naming the lab's cover.
    const foreign = await write('/v1/communities', 'POST', {
      name: 'Comunidade com capa do lab',
      coverAssetId: assets.labCover,
    });
    expect(foreign.status).toBe(404);
    const foreignText = await foreign.text();
    const foreignBody = JSON.parse(foreignText) as Envelope;
    expect(foreignBody.error.code).toBe('NOT_FOUND');
    // No `details` key at all — the absence IS the existence-oracle control.
    expect(Object.hasOwn(foreignBody.error, 'details')).toBe(false);

    // 2. The same create with a uuid that names NOTHING. The assertion is an EQUALITY between the
    // two bodies rather than two checks against a literal: a future extra key, a different message
    // or even a different key ORDER is exactly the change that turns a 404 back into an oracle.
    const unknown = await write('/v1/communities', 'POST', {
      name: 'Comunidade com capa inexistente',
      coverAssetId: crypto.randomUUID(),
    });
    expect(unknown.status).toBe(404);
    const unknownText = await unknown.text();
    // `requestId` is the ONE field that legitimately differs between two requests — it identifies
    // the call, not the row — and stripping it is what makes the rest meaningful (the case q rule).
    const withoutRequestId = (raw: string) => {
      const parsed = JSON.parse(raw) as Envelope;
      const { requestId: _requestId, ...error } = parsed.error as Envelope['error'] & {
        requestId?: string;
      };
      return JSON.stringify({ error });
    };
    expect(withoutRequestId(unknownText)).toEqual(withoutRequestId(foreignText));

    // 3. The refusal names nothing about the other organisation — not its slug, not its id, not the
    // asset id it was asked about.
    for (const needle of ['rede-demo', 'rede-lab', tenantIds.lab, assets.labCover]) {
      expect(foreignText).not.toContain(needle);
    }

    // 4. An UPDATE pointing an existing community at the lab's cover takes the same answer, and the
    // stored value does not move.
    const patched = await write(`/v1/communities/${own.id}`, 'PATCH', {
      coverAssetId: assets.labCover,
    });
    expect(patched.status).toBe(404);
    expect(((await patched.json()) as Envelope).error.code).toBe('NOT_FOUND');
    const [stored] = await adminSql<{ cover_asset_id: string | null }[]>`
      select cover_asset_id from public.communities where id = ${own.id}::uuid`;
    expect(stored?.cover_asset_id).toBe(assets.demoCover);

    // 5. Nothing was written on the create side either: no demo community points at the lab's asset.
    const leaked = await adminSql<{ id: string }[]>`
      select id from public.communities where cover_asset_id = ${assets.labCover}::uuid`;
    expect(leaked).toHaveLength(0);

    // 6. The lab's own row is untouched by any of it.
    const [labAsset] = await adminSql<{ deleted_at: string | null; tenant_id: string }[]>`
      select deleted_at, tenant_id from public.media_assets where id = ${assets.labCover}::uuid`;
    expect(labAsset?.deleted_at).toBeNull();
    expect(labAsset?.tenant_id).toBe(tenantIds.lab);

    // Positive control (T-03-56) IN THE SAME TEST: the demo admin really can use ITS OWN cover, so
    // the 404s above are isolation rather than a route that refuses every cover.
    const control = await write('/v1/communities', 'POST', {
      name: 'Comunidade com capa propria',
      coverAssetId: assets.demoCover,
    });
    expect(control.status).toBe(201);
    const controlBody = (await control.json()) as { id: string; coverAssetId: string | null };
    coverCommunityIds.push(controlBody.id);
    expect(controlBody.coverAssetId).toBe(assets.demoCover);
  });

  it("b6. born in a highlight: a demo admin cannot publish a story into the lab's highlight (05.2-11, D-113; was 05.1-01's born-attached pin)", async () => {
    // `POST /v1/stories` takes a client-supplied `highlightId` and writes the story AND its item row
    // in the SAME transaction. A foreign id must neither persist nor be distinguishable from an id
    // that names nothing: the demo lane resolves the highlight with the tenant predicate under RLS,
    // so a lab highlight produces no row to refuse — the same bare 404 an unknown uuid gets (D-23).
    //
    // 05.2-11 retired the pin model, and with it 05.1's `communityId` destination this case used to
    // probe; the one publish-time destination that remains is the highlight, so the case probes it.
    const [labRow] = await adminSql<{ id: string }[]>`
      select id from public.story_highlights
       where tenant_id = ${tenantIds.lab}::uuid and community_id is null and title = 'Bastidores'`;
    const [demoRow] = await adminSql<{ id: string }[]>`
      select id from public.story_highlights
       where tenant_id = ${tenantIds.demo}::uuid and community_id is null and title = 'Bastidores'`;
    const labHighlight = labRow?.id ?? '';
    const demoHighlight = demoRow?.id ?? '';
    // The SEEDED highlights are the fixture — a missing one means the seed is stale.
    expect([labHighlight, demoHighlight].every(Boolean)).toBe(true);

    const assetId = await seedStoryImage(tenantIds.demo, 'admin@rede-demo.local');
    const caption = `Isolamento 05.2 ${RUN}`;
    const controlCaption = `Isolamento 05.2 controle ${RUN}`;
    const publish = (highlightId: string, text: string) =>
      api.request('/v1/stories', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${tokens.demoAdmin}`,
          'content-type': 'application/json',
          [TENANT_HOST_HEADER]: HOSTS.demo,
        },
        body: JSON.stringify({
          mediaAssetId: assetId,
          mediaKind: 'image',
          caption: text,
          highlightId,
        }),
      });
    const labItems = async () => {
      const [row] = await adminSql<{ n: number }[]>`
        select count(*)::int as n from public.story_highlight_items
         where highlight_id = ${labHighlight}::uuid`;
      return row?.n ?? 0;
    };

    try {
      const itemsBefore = await labItems();

      const res = await publish(labHighlight, caption);
      expect(res.status).toBe(404);
      const text = await res.text();
      const body = JSON.parse(text) as Envelope;
      expect(body.error.code).toBe('NOT_FOUND');
      // No `details` key at all — the absence IS the existence-oracle control.
      expect(Object.hasOwn(body.error, 'details')).toBe(false);
      for (const needle of ['rede-lab', tenantIds.lab, labHighlight]) {
        expect(text).not.toContain(needle);
      }

      // Nothing was written on either side: no demo story with that caption, no new lab item.
      const [written] = await adminSql<{ n: number }[]>`
        select count(*)::int as n from public.stories where caption = ${caption}`;
      expect(written?.n).toBe(0);
      expect(await labItems()).toBe(itemsBefore);

      // Positive control (T-03-56) IN THE SAME TEST: the identical publish naming a highlight this
      // lane CAN see succeeds, so the 404 above is isolation rather than a broken route.
      const control = await publish(demoHighlight, controlCaption);
      expect(control.status).toBe(201);
      const story = (await control.json()) as { id: string; highlightCount: number };
      expect(story.highlightCount).toBe(1);
    } finally {
      // The stories go before the asset they point at; their item rows cascade with them.
      await adminSql`
        delete from public.stories where caption in (${caption}, ${controlCaption})`;
    }
  });

  it("b7. highlights: the lab's highlight, story and community ids are each the bare 404 through every highlight route (05.2-01)", async () => {
    // A highlight item is the row that lets a story OUTLIVE its 24 h, on Início and on a community
    // page — so a leak here would be permanent, not a day long (T-05.2-02). Every id the four routes
    // take is probed from the DEMO admin, the session most likely to succeed by accident: the
    // service resolves each id in-lane with an explicit tenant predicate under RLS and inserts by
    // insert-select, so a foreign id produces no row to act on rather than a refused one.
    //
    // Named b7 because b6 was taken (05.1-01's born-attached publish, now the highlight publish).
    const [labHighlight] = await adminSql<{ id: string }[]>`
      select id from public.story_highlights
       where tenant_id = ${tenantIds.lab}::uuid and community_id is null and title = 'Bastidores'`;
    const [demoHighlight] = await adminSql<{ id: string }[]>`
      select id from public.story_highlights
       where tenant_id = ${tenantIds.demo}::uuid and community_id is null and title = 'Bastidores'`;
    const [labStory] = await adminSql<{ id: string }[]>`
      select id from public.stories
       where tenant_id = ${tenantIds.lab}::uuid and deleted_at is null limit 1`;
    const [demoStory] = await adminSql<{ id: string }[]>`
      select id from public.stories
       where tenant_id = ${tenantIds.demo}::uuid and deleted_at is null limit 1`;
    const [labCommunity] = await adminSql<{ id: string }[]>`
      select id from public.communities
       where tenant_id = ${tenantIds.lab}::uuid and deleted_at is null and status = 'active' limit 1`;
    const ids = {
      labHighlight: labHighlight?.id ?? '',
      demoHighlight: demoHighlight?.id ?? '',
      labStory: labStory?.id ?? '',
      demoStory: demoStory?.id ?? '',
      labCommunity: labCommunity?.id ?? '',
    };
    // The SEEDED highlights are the fixture (scripts/seed.ts `SEED_HIGHLIGHT_IDS`) — a missing one
    // means the seed is stale, not that isolation holds.
    for (const [name, id] of Object.entries(ids)) expect(id, `seeded ${name}`).not.toBe('');

    const call = (path: string, method = 'GET', body?: unknown) =>
      api.request(`/v1/stories/highlights${path}`, {
        method,
        headers: {
          authorization: `Bearer ${tokens.demoAdmin}`,
          ...(body ? { 'content-type': 'application/json' } : {}),
          [TENANT_HOST_HEADER]: HOSTS.demo,
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    // `requestId` identifies the CALL, not the row — stripping it is what makes two refusals
    // comparable (the case q rule).
    const withoutRequestId = (raw: string) => {
      const { requestId: _requestId, ...error } = (JSON.parse(raw) as Envelope)
        .error as Envelope['error'] & {
        requestId?: string;
      };
      return JSON.stringify({ error });
    };
    const title = `Isolamento ${String(RUN).slice(-4)}`;
    const labItems = async () => {
      const [row] = await adminSql<{ n: number }[]>`
        select count(*)::int as n from public.story_highlight_items
         where highlight_id = ${ids.labHighlight}::uuid`;
      return row?.n ?? 0;
    };
    const demoItemsOfLabStory = async () => {
      const [row] = await adminSql<{ n: number }[]>`
        select count(*)::int as n from public.story_highlight_items
         where story_id = ${ids.labStory}::uuid and tenant_id = ${tenantIds.demo}::uuid`;
      return row?.n ?? 0;
    };

    const labItemsBefore = await labItems();
    // The one answer every crossing must produce, measured against an id that names NOTHING.
    const unknown = await call(`/${crypto.randomUUID()}`);
    expect(unknown.status).toBe(404);
    const unknownText = await unknown.text();

    const crossings: [string, string, string, unknown?][] = [
      ['GET the lab highlight', `/${ids.labHighlight}`, 'GET'],
      [
        'PUT a demo story into the lab highlight',
        `/${ids.labHighlight}/stories/${ids.demoStory}`,
        'PUT',
      ],
      [
        'PUT a lab story into the demo highlight',
        `/${ids.demoHighlight}/stories/${ids.labStory}`,
        'PUT',
      ],
      ['GET the lab community row', `?communityId=${ids.labCommunity}`, 'GET'],
      [
        'POST a highlight into the lab community',
        '',
        'POST',
        { communityId: ids.labCommunity, title },
      ],
    ];
    for (const [label, path, method, body] of crossings) {
      const res = await call(path, method, body);
      expect(res.status, label).toBe(404);
      const text = await res.text();
      const parsed = JSON.parse(text) as Envelope;
      expect(parsed.error.code, label).toBe('NOT_FOUND');
      // No `details` key at all — the absence IS the existence-oracle control.
      expect(Object.hasOwn(parsed.error, 'details'), label).toBe(false);
      expect(withoutRequestId(text), label).toEqual(withoutRequestId(unknownText));
      for (const needle of ['rede-lab', tenantIds.lab, ids.labHighlight, ids.labCommunity]) {
        expect(text, label).not.toContain(needle);
      }
    }

    // Nothing was written in EITHER tenant: no item under the lab highlight, no demo item naming the
    // lab story, and no highlight carrying this case's title anywhere.
    expect(await labItems()).toBe(labItemsBefore);
    expect(await demoItemsOfLabStory()).toBe(0);
    const [written] = await adminSql<{ n: number }[]>`
      select count(*)::int as n from public.story_highlights where title = ${title}`;
    expect(written?.n).toBe(0);

    // Positive control (T-03-56) IN THE SAME TEST: the demo lane really does read its OWN seeded
    // highlight — so the 404s above are isolation, not a route that 404s for everybody.
    const own = await call(`/${ids.demoHighlight}`);
    expect(own.status).toBe(200);
    const detail = (await own.json()) as { highlight: { id: string }; items: { id: string }[] };
    expect(detail.highlight.id).toBe(ids.demoHighlight);
    expect(detail.items.length).toBeGreaterThan(0);
    for (const item of detail.items) expect(item.id).not.toBe(ids.labStory);
  });

  it("b8. seen state: a demo session posting the lab's story id to /v1/stories/views writes nothing in either tenant, and the lab member's own flag is untouched (05.2-10)", async () => {
    // `story_views` is behavioural data about members (HIGHLIGHT-06): a crossing here would either
    // write a row in another organisation's lane or let one member's viewing mark another's ring.
    // The write inserts by SELECTING the story in the caller's lane, so a foreign id produces no row
    // — and the answer is the same 204 a valid id gets, so nothing is learned either (T-05.2-46/47).
    //
    // Named b8: 05.1-01's born-attached case and 05.2-01's highlight case hold the two letters before it. f2's host-mismatch loop is GET-only, so
    // the POST route is covered here plus `requireAuth`'s host check.
    const userId = async (email: string) => {
      const [row] = await adminSql<{ id: string }[]>`
        select id::text from public.users where email = ${email} limit 1`;
      return row?.id ?? '';
    };
    const demoMemberId = await userId('member@rede-demo.local');
    const labMemberId = await userId('member@rede-lab.local');
    // A live, ready ORGANIZATION story (the strip's rows; 10-10 seeds a member story that the strip never lists)
    // of each tenant that its own member has NOT seen yet (the seed marks one).
    const unseenStory = async (tenantId: string, memberId: string) => {
      const [row] = await adminSql<{ id: string }[]>`
        select s.id::text from public.stories s
          join public.media_assets a on a.id = s.media_asset_id
         where s.tenant_id = ${tenantId}::uuid and s.deleted_at is null
           and s.visibility = 'tenant'
           and s.expires_at > now() and a.status = 'ready'
           and not exists (select 1 from public.story_views v
                            where v.story_id = s.id and v.user_id = ${memberId}::uuid)
         order by s.published_at desc limit 1`;
      return row?.id ?? '';
    };
    const labStory = await unseenStory(tenantIds.lab, labMemberId);
    const demoStory = await unseenStory(tenantIds.demo, demoMemberId);
    for (const [name, value] of Object.entries({
      demoMemberId,
      labMemberId,
      labStory,
      demoStory,
    })) {
      expect(value, `seeded ${name}`).not.toBe('');
    }

    const views = async (tenantId: string) => {
      const [row] = await adminSql<{ n: number }[]>`
        select count(*)::int as n from public.story_views where tenant_id = ${tenantId}::uuid`;
      return row?.n ?? 0;
    };
    const markSeen = (storyIds: string[]) =>
      api.request('/v1/stories/views', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${tokens.demoMember}`,
          'content-type': 'application/json',
          [TENANT_HOST_HEADER]: HOSTS.demo,
        },
        body: JSON.stringify({ storyIds }),
      });

    const demoBefore = await views(tenantIds.demo);
    const labBefore = await views(tenantIds.lab);
    try {
      const crossing = await markSeen([labStory]);
      expect(crossing.status).toBe(204);
      expect(await crossing.text()).toBe('');
      expect(await views(tenantIds.demo)).toBe(demoBefore);
      expect(await views(tenantIds.lab)).toBe(labBefore);

      // Positive control IN THE SAME TEST: the demo member's own story IS recorded — so the silence
      // above is isolation, not a route that writes nothing for everybody.
      const own = await markSeen([demoStory]);
      expect(own.status).toBe(204);
      expect(await views(tenantIds.demo)).toBe(demoBefore + 1);
      expect(await views(tenantIds.lab)).toBe(labBefore);
      const [row] = await adminSql<{ n: number }[]>`
        select count(*)::int as n from public.story_views
         where tenant_id = ${tenantIds.demo}::uuid and user_id = ${demoMemberId}::uuid
           and story_id = ${demoStory}::uuid`;
      expect(row?.n).toBe(1);

      // The lab member's OWN read still reports the story unseen: the crossing marked nothing for
      // anyone. The lab ships with stories OFF, so it is switched on for this read only.
      await adminSql`
        insert into public.tenant_modules (tenant_id, module_key, enabled)
        values (${tenantIds.lab}::uuid, 'stories', true)
        on conflict (tenant_id, module_key) do update set enabled = true`;
      moduleFlags.invalidate(tenantIds.lab);
      const strip = await request('/v1/stories?limit=25', tokens.labMember, {
        [TENANT_HOST_HEADER]: HOSTS.lab,
      });
      expect(strip.status).toBe(200);
      const page = (await strip.json()) as { items: { id: string; viewerSeen: boolean }[] };
      expect(page.items.find((story) => story.id === labStory)?.viewerSeen).toBe(false);
    } finally {
      await adminSql`
        update public.tenant_modules set enabled = false
         where tenant_id = ${tenantIds.lab}::uuid and module_key = 'stories'`;
      moduleFlags.invalidate(tenantIds.lab);
      // Leave the seed's seen state exactly as it was (the e2e ring reads it).
      await adminSql`
        delete from public.story_views
         where user_id = ${demoMemberId}::uuid and story_id = ${demoStory}::uuid`;
    }
  });

  it("b9. reels: the lab's community is the bare 404 through the video filter and never a demo lane (05.3-02)", async () => {
    // REELS-04's lanes read NAMES communities, so a crossing here would print another
    // organisation's community name in a member's Reels row (T-05.3-06). The fixture is the
    // strongest one available: a lab community that IS a lane for the lab (it holds a READY video
    // and the lab has communities on), so its absence from the demo's answer can only be isolation.
    //
    // Fresh communities on both sides, never seeded ones: deleting a post recomputes its
    // container's `last_activity_at`, and the seeded order is pinned by communities.test.
    const adminOf = async (tenantId: string) => {
      const [row] = await adminSql<{ id: string }[]>`
        select m.user_id::text as id from public.memberships m
         where m.tenant_id = ${tenantId}::uuid and m.role = 'admin_tenant' limit 1`;
      return row?.id ?? '';
    };
    const freshCommunity = async (tenantId: string, name: string) => {
      const [row] = await adminSql<{ id: string }[]>`
        insert into public.communities (tenant_id, created_by_user_id, name, slug)
        values (${tenantId}::uuid, ${await adminOf(tenantId)}::uuid, ${name},
                ${`reels-isolamento-${crypto.randomUUID().slice(0, 8)}`})
        returning id::text`;
      if (!row) throw new Error(`could not create a community in ${tenantId}`);
      return row.id;
    };
    /** A post whose video is READY, inside `communityId` (the ready-video fragment's exact shape). */
    const readyVideoPost = async (tenantId: string, communityId: string, assetId: string) => {
      const [row] = await adminSql<{ id: string }[]>`
        insert into public.feed_posts (tenant_id, author_user_id, caption, media_kind, community_id)
        values (${tenantId}::uuid, ${await adminOf(tenantId)}::uuid, ${SHARED_CAPTION}, 'video',
                ${communityId}::uuid)
        returning id::text`;
      if (!row) throw new Error(`could not seed a video post in ${tenantId}`);
      await adminSql`
        insert into public.feed_post_media
          (tenant_id, post_id, post_media_kind, media_asset_id, kind, position)
        values (${tenantId}::uuid, ${row.id}::uuid, 'video', ${assetId}::uuid, 'video', 0)`;
      return row.id;
    };
    const [labFlag] = await adminSql<{ enabled: boolean }[]>`
      select enabled from public.tenant_modules
       where tenant_id = ${tenantIds.lab}::uuid and module_key = 'communities'`;

    const name = `Reels isolamento ${String(RUN).slice(-4)}`;
    const communities: string[] = [];
    const posts: string[] = [];
    try {
      await adminSql`
        insert into public.tenant_modules (tenant_id, module_key, enabled)
        values (${tenantIds.lab}::uuid, 'communities', true)
        on conflict (tenant_id, module_key) do update set enabled = true`;
      moduleFlags.invalidate(tenantIds.lab);

      // The SAME community name on both sides (the adjacency rule): only the id can tell them apart.
      const labCommunity = await freshCommunity(tenantIds.lab, name);
      const demoCommunity = await freshCommunity(tenantIds.demo, name);
      communities.push(labCommunity, demoCommunity);
      const labAsset = await seedVideo(tenantIds.lab, 'admin@rede-lab.local', 'reel-do-lab.mp4');
      const demoAsset = await seedVideo(
        tenantIds.demo,
        'admin@rede-demo.local',
        'reel-da-demo.mp4',
      );
      const labPost = await readyVideoPost(tenantIds.lab, labCommunity, labAsset);
      posts.push(labPost, await readyVideoPost(tenantIds.demo, demoCommunity, demoAsset));

      const lanes = async (token: string, host: string) => {
        const res = await request(REELS_LANES_PATH, token, {
          [TENANT_HOST_HEADER]: host,
        });
        expect(res.status).toBe(200);
        return {
          text: await res.clone().text(),
          ids: ((await res.json()) as { items: { id: string }[] }).items.map((i) => i.id),
        };
      };

      // The fixture is real: for the LAB member, the lab community IS a lane.
      expect((await lanes(tokens.labMember, HOSTS.lab)).ids).toContain(labCommunity);

      // 1. The video filter on the lab's community: the SAME bare 404 an id naming nothing gets.
      const withoutRequestId = (raw: string) => {
        const { requestId: _requestId, ...error } = (JSON.parse(raw) as Envelope)
          .error as Envelope['error'] & { requestId?: string };
        return JSON.stringify({ error });
      };
      const unknown = await request(
        `/v1/feed?media=video&communityId=${crypto.randomUUID()}`,
        tokens.demoMember,
        { [TENANT_HOST_HEADER]: HOSTS.demo },
      );
      expect(unknown.status).toBe(404);
      const unknownText = await unknown.text();
      const foreign = await request(
        `/v1/feed?media=video&communityId=${labCommunity}`,
        tokens.demoMember,
        { [TENANT_HOST_HEADER]: HOSTS.demo },
      );
      expect(foreign.status).toBe(404);
      const foreignText = await foreign.text();
      const envelope = JSON.parse(foreignText) as Envelope;
      expect(envelope.error.code).toBe('NOT_FOUND');
      expect(Object.hasOwn(envelope.error, 'details')).toBe(false);
      expect(withoutRequestId(foreignText)).toEqual(withoutRequestId(unknownText));
      for (const needle of [labCommunity, labPost, tenantIds.lab, 'rede-lab']) {
        expect(foreignText).not.toContain(needle);
      }

      // 2. The demo lanes never name a lab community — this one or any other.
      const labCommunityIds = (
        await adminSql<{ id: string }[]>`
          select id::text from public.communities where tenant_id = ${tenantIds.lab}::uuid`
      ).map((row) => row.id);
      const demoLanes = await lanes(tokens.demoMember, HOSTS.demo);
      for (const id of labCommunityIds) expect(demoLanes.ids).not.toContain(id);
      expect(demoLanes.text).not.toContain(labPost);

      // Positive control IN THE SAME TEST: the demo's own community answers 200 through BOTH reads —
      // so the answers above are isolation, not routes that are empty or 404 for everybody.
      expect(demoLanes.ids).toContain(demoCommunity);
      const own = await request(
        `/v1/feed?media=video&communityId=${demoCommunity}`,
        tokens.demoMember,
        { [TENANT_HOST_HEADER]: HOSTS.demo },
      );
      expect(own.status).toBe(200);
      const ownIds = ((await own.json()) as { items: { id: string }[] }).items.map((i) => i.id);
      expect(ownIds).toEqual([posts[1]]);
    } finally {
      if (posts.length > 0) {
        await adminSql`delete from public.feed_posts where id = any(${posts}::uuid[])`;
      }
      if (communities.length > 0) {
        await adminSql`delete from public.communities where id = any(${communities}::uuid[])`;
      }
      // The lab's row goes back EXACTLY as found: absent stays absent (communities.test deletes it).
      if (labFlag) {
        await adminSql`
          update public.tenant_modules set enabled = ${labFlag.enabled}
           where tenant_id = ${tenantIds.lab}::uuid and module_key = 'communities'`;
      } else {
        await adminSql`
          delete from public.tenant_modules
           where tenant_id = ${tenantIds.lab}::uuid and module_key = 'communities'`;
      }
      moduleFlags.invalidate(tenantIds.lab);
    }
  });

  it("b10. notifications: a lab member's row never reaches a demo member's walk, and a demo session on the lab host is refused (07-01)", async () => {
    // The table is OWNER-scoped (T-07-03): a row reaches only its recipient, in its tenant. The
    // fixture is adjacent on purpose: the demo row and the lab row carry the SAME kind, dedupe key
    // and subject, so only the ids can tell them apart. rede-lab has notifications OFF in the seed,
    // so it is turned on for this case (the lab row is then a live, readable row for its own member,
    // the strongest negative) and restored in `finally`.
    const userIdOf = async (email: string) => {
      const [row] = await adminSql<
        { id: string }[]
      >`select id::text as id from auth.users where email = ${email}`;
      return row?.id ?? '';
    };
    const demoUser = await userIdOf('member@rede-demo.local');
    const labUser = await userIdOf('member@rede-lab.local');
    const subject = '0b100000-0000-4000-8000-000000000001';
    const dedupe = `isolation.b10:${RUN}`;
    const [labFlag] = await adminSql<{ enabled: boolean }[]>`
      select enabled from public.tenant_modules
       where tenant_id = ${tenantIds.lab}::uuid and module_key = 'notifications'`;
    const inserted: string[] = [];
    try {
      await adminSql`
        insert into public.tenant_modules (tenant_id, module_key, enabled)
        values (${tenantIds.lab}::uuid, 'notifications', true)
        on conflict (tenant_id, module_key) do update set enabled = true`;
      moduleFlags.invalidate(tenantIds.lab);
      const rows = await adminSql<{ id: string; tenant_id: string }[]>`
        insert into public.notifications
          (tenant_id, user_id, kind, dedupe_key, subject_type, subject_id, read_at)
        values
          (${tenantIds.demo}::uuid, ${demoUser}::uuid, 'feed.post', ${dedupe}, 'post', ${subject}::uuid, null),
          (${tenantIds.lab}::uuid, ${labUser}::uuid, 'feed.post', ${dedupe}, 'post', ${subject}::uuid, null),
          (${tenantIds.lab}::uuid, ${labUser}::uuid, 'feed.post', ${`${dedupe}:read`}, 'post', ${subject}::uuid, now())
        returning id::text as id, tenant_id::text as tenant_id`;
      inserted.push(...rows.map((row) => row.id));
      const demoRow = rows.find((row) => row.tenant_id === tenantIds.demo)?.id;
      const labRows = rows.filter((row) => row.tenant_id === tenantIds.lab).map((row) => row.id);

      /** Every id of one section, walked with the returned cursors at limit 1. */
      const walk = async (token: string, host: string, section: 'unread' | 'read') => {
        const seen: string[] = [];
        let cursor: string | null = null;
        for (let guard = 0; guard < 200; guard++) {
          const query: string = cursor
            ? `?section=${section}&limit=1&cursor=${encodeURIComponent(cursor)}`
            : `?section=${section}&limit=1`;
          const res = await request(`/v1/notifications${query}`, token, {
            [TENANT_HOST_HEADER]: host,
          });
          expect(res.status).toBe(200);
          const body = (await res.json()) as { items: { id: string }[]; nextCursor: string | null };
          seen.push(...body.items.map((item) => item.id));
          cursor = body.nextCursor;
          if (cursor === null) break;
        }
        return seen;
      };

      const demoSeen = [
        ...(await walk(tokens.demoMember, HOSTS.demo, 'unread')),
        ...(await walk(tokens.demoMember, HOSTS.demo, 'read')),
      ];
      // Positive control: the demo member reaches its OWN row, so the negative below is not vacuous.
      expect(demoSeen).toContain(demoRow);
      for (const id of labRows) expect(demoSeen).not.toContain(id);

      // …and the lab member, symmetrically, reaches its own rows and never the demo one.
      const labSeen = [
        ...(await walk(tokens.labMember, HOSTS.lab, 'unread')),
        ...(await walk(tokens.labMember, HOSTS.lab, 'read')),
      ];
      for (const id of labRows) expect(labSeen).toContain(id);
      expect(labSeen).not.toContain(demoRow);

      // A demo session presented on the lab's registered host is refused before any read (D-23).
      const mismatch = await request('/v1/notifications', tokens.demoMember, {
        [TENANT_HOST_HEADER]: HOSTS.lab,
      });
      expect(mismatch.status).toBe(403);
      expect(await code(mismatch)).toBe('TENANT_HOST_MISMATCH');
    } finally {
      if (inserted.length > 0) {
        await adminSql`delete from public.notifications where id = any(${inserted}::uuid[])`;
      }
      // The lab's row goes back EXACTLY as found (the seed keeps notifications off for rede-lab).
      if (labFlag) {
        await adminSql`
          update public.tenant_modules set enabled = ${labFlag.enabled}
           where tenant_id = ${tenantIds.lab}::uuid and module_key = 'notifications'`;
      } else {
        await adminSql`
          delete from public.tenant_modules
           where tenant_id = ${tenantIds.lab}::uuid and module_key = 'notifications'`;
      }
      moduleFlags.invalidate(tenantIds.lab);
    }
  });

  it("b11. push subscriptions: a demo member cannot forget a lab member's device, and a demo session on the lab host is refused (07-06)", async () => {
    // `push_subscriptions` is OWNER-scoped and tenant-ANDed (T-07-36). The fixture is adjacent on
    // purpose: the demo and lab devices carry the SAME endpoint string (uniqueness is per tenant), so
    // only the tenant and the owner can tell them apart. rede-lab has notifications OFF in the seed,
    // so it is turned on for this case (the lab member saves through the real route) and restored in
    // `finally`.
    const { createECDH, randomBytes } = await import('node:crypto');
    const keys = () => {
      const ecdh = createECDH('prime256v1');
      ecdh.generateKeys();
      return {
        p256dh: ecdh.getPublicKey().toString('base64url'),
        auth: randomBytes(16).toString('base64url'),
      };
    };
    const push = (method: 'POST' | 'DELETE', token: string, host: string, body: object) =>
      api.request('/v1/notifications/push-subscriptions', {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
          [TENANT_HOST_HEADER]: host,
        },
        body: JSON.stringify(body),
      });
    const endpoint = `https://push.fake.test/sub/isolation-b11-${RUN}`;
    const rowsFor = () =>
      adminSql<{ tenant_id: string }[]>`
        select tenant_id::text as tenant_id from public.push_subscriptions
         where endpoint = ${endpoint} order by tenant_id`;
    const [labFlag] = await adminSql<{ enabled: boolean }[]>`
      select enabled from public.tenant_modules
       where tenant_id = ${tenantIds.lab}::uuid and module_key = 'notifications'`;
    try {
      await adminSql`
        insert into public.tenant_modules (tenant_id, module_key, enabled)
        values (${tenantIds.lab}::uuid, 'notifications', true)
        on conflict (tenant_id, module_key) do update set enabled = true`;
      moduleFlags.invalidate(tenantIds.lab);

      expect(
        (await push('POST', tokens.labMember, HOSTS.lab, { endpoint, keys: keys() })).status,
      ).toBe(204);
      expect(
        (await push('POST', tokens.demoMember, HOSTS.demo, { endpoint, keys: keys() })).status,
      ).toBe(204);
      // Adjacency: the same endpoint is a separate row per tenant; the demo save moved nothing.
      expect((await rowsFor()).map((row) => row.tenant_id).sort()).toEqual(
        [tenantIds.demo, tenantIds.lab].sort(),
      );

      // The demo member forgets "the lab's" endpoint: 204 (no oracle), and the lab row still exists.
      await adminSql`
        delete from public.push_subscriptions
         where tenant_id = ${tenantIds.demo}::uuid and endpoint = ${endpoint}`;
      expect((await push('DELETE', tokens.demoMember, HOSTS.demo, { endpoint })).status).toBe(204);
      expect((await rowsFor()).map((row) => row.tenant_id)).toEqual([tenantIds.lab]);

      // Positive control: the demo member deleting its OWN device removes exactly that row.
      expect(
        (await push('POST', tokens.demoMember, HOSTS.demo, { endpoint, keys: keys() })).status,
      ).toBe(204);
      expect((await push('DELETE', tokens.demoMember, HOSTS.demo, { endpoint })).status).toBe(204);
      expect((await rowsFor()).map((row) => row.tenant_id)).toEqual([tenantIds.lab]);

      // A demo session presented on the lab's registered host is refused before any write (D-23).
      const mismatch = await push('POST', tokens.demoMember, HOSTS.lab, { endpoint, keys: keys() });
      expect(mismatch.status).toBe(403);
      expect(await code(mismatch)).toBe('TENANT_HOST_MISMATCH');
      const mismatchDelete = await push('DELETE', tokens.demoMember, HOSTS.lab, { endpoint });
      expect(mismatchDelete.status).toBe(403);
      expect((await rowsFor()).map((row) => row.tenant_id)).toEqual([tenantIds.lab]);
    } finally {
      await adminSql`delete from public.push_subscriptions where endpoint = ${endpoint}`;
      if (labFlag) {
        await adminSql`
          update public.tenant_modules set enabled = ${labFlag.enabled}
           where tenant_id = ${tenantIds.lab}::uuid and module_key = 'notifications'`;
      } else {
        await adminSql`
          delete from public.tenant_modules
           where tenant_id = ${tenantIds.lab}::uuid and module_key = 'notifications'`;
      }
      moduleFlags.invalidate(tenantIds.lab);
    }
  });

  it("b12. chat: a lab member's thread is a bare 404 to demo members and demo staff, a second demo member cannot read the first's, and a demo session on the lab host is refused (07-08)", async () => {
    // Support threads are the first data private between members of the SAME tenant (T-07-50), on
    // top of the tenant boundary (T-07-51). The seeded demo thread (`SEED_SUPPORT_CONVERSATION_ID`,
    // `member@rede-demo.local`) is the positive control; the lab thread is written here with the
    // SAME first body (adjacency). rede-lab has `chat` OFF in the seed, so it is turned on for this
    // case (the lab thread is then live and readable by its own member, the strongest negative) and
    // restored in `finally`.
    const seeded = '1d000000-0000-4000-8000-000000000001';
    const labConversation = '0b120000-0000-4000-8000-000000000001';
    const [labUser] = await adminSql<{ id: string }[]>`
      select id::text as id from auth.users where email = 'member@rede-lab.local'`;
    const demoSupport = await signInAs('support@rede-demo.local', SEED_PASSWORD);
    const demoSecond = await signInAs('joao.goncalves@rede-demo.local', SEED_PASSWORD);
    const [labFlag] = await adminSql<{ enabled: boolean }[]>`
      select enabled from public.tenant_modules
       where tenant_id = ${tenantIds.lab}::uuid and module_key = 'chat'`;
    const messages = (token: string, host: string, id: string) =>
      request(`/v1/chat/conversations/${id}/messages`, token, { [TENANT_HOST_HEADER]: host });
    /** One bare NOT_FOUND: no details, nothing that tells "another tenant's" from "unknown". */
    const expectBare404 = async (res: Response) => {
      expect(res.status).toBe(404);
      const body = (await res.json()) as Envelope;
      expect(body.error.code).toBe('NOT_FOUND');
      expect(body.error).not.toHaveProperty('details');
    };
    try {
      await adminSql`
        insert into public.tenant_modules (tenant_id, module_key, enabled)
        values (${tenantIds.lab}::uuid, 'chat', true)
        on conflict (tenant_id, module_key) do update set enabled = true`;
      moduleFlags.invalidate(tenantIds.lab);
      await adminSql`
        insert into public.chat_conversations (id, tenant_id, kind, created_by_user_id)
        values (${labConversation}::uuid, ${tenantIds.lab}::uuid, 'support', ${labUser?.id ?? ''}::uuid)`;
      await adminSql`
        insert into public.chat_participants (conversation_id, tenant_id, user_id, role)
        values (${labConversation}::uuid, ${tenantIds.lab}::uuid, ${labUser?.id ?? ''}::uuid, 'member')`;
      await adminSql`
        insert into public.chat_messages (tenant_id, conversation_id, author_user_id, author_side, body)
        values (${tenantIds.lab}::uuid, ${labConversation}::uuid, ${labUser?.id ?? ''}::uuid, 'member',
                'Oi, preciso de ajuda com meu cadastro.')`;

      // Positive controls: the demo member and the demo support user read the seeded demo thread,
      // and the lab member reads its own.
      const own = await messages(tokens.demoMember, HOSTS.demo, seeded);
      expect(own.status).toBe(200);
      expect(((await own.json()) as { items: unknown[] }).items.length).toBeGreaterThan(0);
      expect((await messages(demoSupport, HOSTS.demo, seeded)).status).toBe(200);
      expect((await messages(tokens.labMember, HOSTS.lab, labConversation)).status).toBe(200);

      // T-07-51: the lab thread through a demo lane is the bare 404, for a member and for staff.
      await expectBare404(await messages(tokens.demoMember, HOSTS.demo, labConversation));
      await expectBare404(await messages(demoSupport, HOSTS.demo, labConversation));

      // T-07-50: a SECOND demo member reading the first member's thread is the same bare 404.
      await expectBare404(await messages(demoSecond, HOSTS.demo, seeded));

      // A demo session presented on the lab's registered host is refused before any read (D-23).
      const mismatch = await messages(tokens.demoMember, HOSTS.lab, labConversation);
      expect(mismatch.status).toBe(403);
      expect(await code(mismatch)).toBe('TENANT_HOST_MISMATCH');
    } finally {
      await adminSql`delete from public.chat_conversations where id = ${labConversation}::uuid`;
      if (labFlag) {
        await adminSql`
          update public.tenant_modules set enabled = ${labFlag.enabled}
           where tenant_id = ${tenantIds.lab}::uuid and module_key = 'chat'`;
      } else {
        await adminSql`
          delete from public.tenant_modules
           where tenant_id = ${tenantIds.lab}::uuid and module_key = 'chat'`;
      }
      moduleFlags.invalidate(tenantIds.lab);
    }
  });

  it("chat cases: a lab member's cases are invisible to demo lanes and the other way round, my cases lists a member's own cases only, each negative beside its positive control (12.4-06, CASE-23)", async () => {
    // The member side of a support case (D-803, D-804): `GET /v1/chat/support/cases`, the member `case` of
    // `GET /v1/chat/support` and of `GET /v1/chat/conversations/{id}`, and the first message carrying a category and
    // a subject. rede-lab has `chat` OFF in the seed, so it is turned on here and restored in `finally`.
    const labClosed = '0b140000-0000-4000-8000-000000000001';
    const labActive = '0b140000-0000-4000-8000-000000000002';
    const [labUser] = await adminSql<{ id: string }[]>`
      select id::text as id from auth.users where email = 'member@rede-lab.local'`;
    const labUserId = labUser?.id ?? '';
    const [labFlag] = await adminSql<{ enabled: boolean }[]>`
      select enabled from public.tenant_modules
       where tenant_id = ${tenantIds.lab}::uuid and module_key = 'chat'`;
    const asHost = (token: string, host: string, path: string, init: RequestInit = {}) =>
      api.request(path, {
        ...init,
        headers: {
          authorization: `Bearer ${token}`,
          [TENANT_HOST_HEADER]: host,
          ...((init.headers as Record<string, string> | undefined) ?? {}),
        },
      });
    const myCases = async (token: string, host: string) => {
      const res = await asHost(token, host, '/v1/chat/support/cases');
      expect(res.status).toBe(200);
      return (await res.json()) as {
        current: { id: string } | null;
        items: { id: string }[];
        total: number;
        nextCursor: string | null;
      };
    };
    const detail = (token: string, host: string, id: string) =>
      asHost(token, host, `/v1/chat/conversations/${id}`);
    const expectBare404 = async (res: Response) => {
      expect(res.status).toBe(404);
      const body = (await res.json()) as Envelope;
      expect(body.error.code).toBe('NOT_FOUND');
      expect(body.error).not.toHaveProperty('details');
    };
    const bystanderEmail = (tenant: 'demo' | 'lab') =>
      `cases-${tenant}-${RUN}@rede-${tenant}.local`;
    let demoConversation = '';
    try {
      await adminSql`
        insert into public.tenant_modules (tenant_id, module_key, enabled)
        values (${tenantIds.lab}::uuid, 'chat', true)
        on conflict (tenant_id, module_key) do update set enabled = true`;
      moduleFlags.invalidate(tenantIds.lab);

      // The lab member's two cases: a closed one, then an active one (one active case per member).
      for (const id of [labClosed, labActive]) {
        await adminSql`
          insert into public.chat_conversations (id, tenant_id, kind, created_by_user_id)
          values (${id}::uuid, ${tenantIds.lab}::uuid, 'support', ${labUserId}::uuid)`;
        await adminSql`
          insert into public.chat_participants (conversation_id, tenant_id, user_id, role)
          values (${id}::uuid, ${tenantIds.lab}::uuid, ${labUserId}::uuid, 'member')`;
        await adminSql`
          insert into public.chat_messages (tenant_id, conversation_id, author_user_id, author_side, body)
          values (${tenantIds.lab}::uuid, ${id}::uuid, ${labUserId}::uuid, 'member',
                  'Oi, preciso de ajuda com meu cadastro.')`;
        if (id === labClosed) {
          await adminSql`
            update public.chat_conversations
               set state = 'closed', closed_at = now(), staff_last_read_seq = last_seq
             where id = ${labClosed}::uuid`;
        }
      }

      // A demo member opens a case with a category and a subject; two bystanders (one per tenant) have none.
      const demoMember = await throwawayMember(
        tenantIds.demo,
        bystanderEmail('demo').replace('cases-', 'owner-'),
      );
      const demoBystander = await throwawayMember(tenantIds.demo, bystanderEmail('demo'));
      const labBystander = await throwawayMember(tenantIds.lab, bystanderEmail('lab'));
      const sent = await asHost(demoMember, HOSTS.demo, '/v1/chat/support/messages', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          body: 'Oi, preciso de ajuda com meu cadastro.',
          category: 'account',
          subject: 'Cadastro',
        }),
      });
      expect(sent.status).toBe(201);
      demoConversation = ((await sent.json()) as { conversationId: string }).conversationId;

      // Positive controls: each member lists their own cases on their own host.
      const labList = await myCases(tokens.labMember, HOSTS.lab);
      expect(labList.current?.id).toBe(labActive);
      expect(labList.items.map((card) => card.id)).toEqual([labClosed]);
      expect(labList.total).toBe(1);
      const demoList = await myCases(demoMember, HOSTS.demo);
      expect(demoList.current?.id).toBe(demoConversation);
      expect(demoList.items).toEqual([]);
      const own = await asHost(demoMember, HOSTS.demo, '/v1/chat/support');
      expect(((await own.json()) as { case: { id: string; category: string } }).case).toMatchObject(
        { id: demoConversation, category: 'account' },
      );
      const closedOwn = await detail(tokens.labMember, HOSTS.lab, labClosed);
      expect(closedOwn.status).toBe(200);
      expect(((await closedOwn.json()) as { case: { state: string } }).case.state).toBe('closed');

      // No lane lists another tenant's cases: a lab bystander and a demo bystander read an empty list while
      // both tenants have cases, and a list never names the other tenant's ids.
      const empty = { current: null, items: [], total: 0, nextCursor: null };
      expect(await myCases(labBystander, HOSTS.lab)).toEqual(empty);
      expect(await myCases(demoBystander, HOSTS.demo)).toEqual(empty);
      expect(JSON.stringify(demoList)).not.toContain(labActive);
      expect(JSON.stringify(demoList)).not.toContain(labClosed);
      expect(JSON.stringify(labList)).not.toContain(demoConversation);

      // The detail of a case that is not the caller's is one bare 404: another tenant's, another member's.
      await expectBare404(await detail(demoMember, HOSTS.demo, labClosed));
      await expectBare404(await detail(demoMember, HOSTS.demo, labActive));
      await expectBare404(await detail(tokens.labMember, HOSTS.lab, demoConversation));
      await expectBare404(await detail(demoBystander, HOSTS.demo, demoConversation));
      await expectBare404(await detail(labBystander, HOSTS.lab, labActive));

      // A demo session on the lab's registered host is refused before any read or write (D-23).
      for (const [path, init] of [
        ['/v1/chat/support/cases', {}],
        ['/v1/chat/support', {}],
        [
          '/v1/chat/support/messages',
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ body: 'Oi.', category: 'payment', subject: 'Outro' }),
          },
        ],
      ] as const) {
        const refused = await asHost(demoMember, HOSTS.lab, path, init);
        expect(refused.status).toBe(403);
        expect(await code(refused)).toBe('TENANT_HOST_MISMATCH');
      }
      const [count] = await adminSql<{ n: number }[]>`
        select count(*)::int as n from public.chat_conversations
         where kind = 'support' and tenant_id = ${tenantIds.demo}::uuid
           and id = ${demoConversation}::uuid`;
      expect(count?.n).toBe(1);
    } finally {
      await adminSql`
        delete from public.chat_conversations where id in (${labClosed}::uuid, ${labActive}::uuid)`;
      if (demoConversation) {
        await adminSql`delete from public.chat_conversations where id = ${demoConversation}::uuid`;
      }
      if (labFlag) {
        await adminSql`
          update public.tenant_modules set enabled = ${labFlag.enabled}
           where tenant_id = ${tenantIds.lab}::uuid and module_key = 'chat'`;
      } else {
        await adminSql`
          delete from public.tenant_modules
           where tenant_id = ${tenantIds.lab}::uuid and module_key = 'chat'`;
      }
      moduleFlags.invalidate(tenantIds.lab);
    }
  });

  it("chat staff cases: tenant B's staff lists none of tenant A's cases, roster or history under any tab or filter, each negative beside its positive control, and a member reads neither the roster nor a history (12.4-07, CASE-23)", async () => {
    // The team's side of a support case: `GET /v1/chat/inbox` (every tab and filter), `GET /v1/chat/staff` and
    // `GET /v1/chat/conversations/{id}/case/history`. rede-lab has `chat` OFF in the seed, so it is turned on here and
    // restored in `finally`.
    const labOpen = '0b150000-0000-4000-8000-000000000001';
    const labClosed = '0b150000-0000-4000-8000-000000000002';
    const [labUser] = await adminSql<{ id: string }[]>`
      select id::text as id from auth.users where email = 'member@rede-lab.local'`;
    const labUserId = labUser?.id ?? '';
    const staffIds = await adminSql<{ email: string; id: string }[]>`
      select email, id::text as id from auth.users
       where email in ('admin@rede-demo.local', 'support@rede-demo.local', 'admin@rede-lab.local')`;
    const idOf = (email: string) => staffIds.find((row) => row.email === email)?.id ?? '';
    const [labFlag] = await adminSql<{ enabled: boolean }[]>`
      select enabled from public.tenant_modules
       where tenant_id = ${tenantIds.lab}::uuid and module_key = 'chat'`;
    const asHost = (token: string, host: string, path: string, init: RequestInit = {}) =>
      api.request(path, {
        ...init,
        headers: {
          authorization: `Bearer ${token}`,
          [TENANT_HOST_HEADER]: host,
          ...((init.headers as Record<string, string> | undefined) ?? {}),
        },
      });
    /** Every conversation id of one inbox view, walked with `limit=1` so the keyset is part of the proof. */
    const inboxIds = async (token: string, host: string, query: string) => {
      const found: string[] = [];
      let cursor: string | null = null;
      for (let page = 0; page < 200; page += 1) {
        const qs = new URLSearchParams(query);
        qs.set('limit', '1');
        if (cursor) qs.set('cursor', cursor);
        const res = await asHost(token, host, `/v1/chat/inbox?${qs.toString()}`);
        expect(res.status).toBe(200);
        const body = (await res.json()) as {
          items: { conversationId: string }[];
          nextCursor: string | null;
        };
        found.push(...body.items.map((item) => item.conversationId));
        cursor = body.nextCursor;
        if (!cursor) return found;
      }
      throw new Error('inbox walk did not end');
    };
    const expectBare404 = async (res: Response) => {
      expect(res.status).toBe(404);
      const body = (await res.json()) as Envelope;
      expect(body.error.code).toBe('NOT_FOUND');
      expect(body.error).not.toHaveProperty('details');
    };
    let demoOpen = '';
    let demoClosed = '';
    try {
      await adminSql`
        insert into public.tenant_modules (tenant_id, module_key, enabled)
        values (${tenantIds.lab}::uuid, 'chat', true)
        on conflict (tenant_id, module_key) do update set enabled = true`;
      moduleFlags.invalidate(tenantIds.lab);

      // The lab member's two cases (one active, one closed); the lab inbox then has rows of its own.
      for (const id of [labClosed, labOpen]) {
        await adminSql`
          insert into public.chat_conversations (id, tenant_id, kind, created_by_user_id)
          values (${id}::uuid, ${tenantIds.lab}::uuid, 'support', ${labUserId}::uuid)`;
        await adminSql`
          insert into public.chat_participants (conversation_id, tenant_id, user_id, role)
          values (${id}::uuid, ${tenantIds.lab}::uuid, ${labUserId}::uuid, 'member')`;
        await adminSql`
          insert into public.chat_messages (tenant_id, conversation_id, author_user_id, author_side, body)
          values (${tenantIds.lab}::uuid, ${id}::uuid, ${labUserId}::uuid, 'member', 'Oi, laboratório.')`;
        if (id === labClosed) {
          await adminSql`
            update public.chat_conversations
               set state = 'closed', closed_at = now(), staff_last_read_seq = last_seq
             where id = ${labClosed}::uuid`;
        }
      }
      // The demo member's two cases, written through the API (one closed after the fact).
      const send = async (token: string) => {
        const res = await asHost(token, HOSTS.demo, '/v1/chat/support/messages', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ body: 'Oi, preciso de ajuda com meu cadastro.' }),
        });
        expect(res.status).toBe(201);
        return ((await res.json()) as { conversationId: string }).conversationId;
      };
      const demoOwner = await throwawayMember(
        tenantIds.demo,
        `staffiso-open-${RUN}@rede-demo.local`,
      );
      const demoOther = await throwawayMember(
        tenantIds.demo,
        `staffiso-closed-${RUN}@rede-demo.local`,
      );
      demoOpen = await send(demoOwner);
      demoClosed = await send(demoOther);
      await adminSql`
        update public.chat_conversations
           set state = 'closed', closed_at = now(), staff_last_read_seq = last_seq
         where id = ${demoClosed}::uuid`;

      // Positive controls: each team lists its own cases under the matching tab, on its own host.
      expect(await inboxIds(tokens.demoAdmin, HOSTS.demo, '')).toContain(demoOpen);
      expect(await inboxIds(tokens.demoAdmin, HOSTS.demo, 'tab=closed')).toContain(demoClosed);
      expect(await inboxIds(tokens.labAdmin, HOSTS.lab, '')).toContain(labOpen);
      expect(await inboxIds(tokens.labAdmin, HOSTS.lab, 'tab=closed')).toContain(labClosed);

      // Negatives: under every tab and every filter, neither team lists a row of the other tenant.
      const views = [
        '',
        'tab=open',
        'tab=resolved',
        'tab=closed',
        'owner=none',
        'owner=me',
        'priority=normal',
        'awaiting=1',
        'tab=closed&owner=none&priority=normal',
      ];
      for (const view of views) {
        const lab = await inboxIds(tokens.labAdmin, HOSTS.lab, view);
        const demo = await inboxIds(tokens.demoAdmin, HOSTS.demo, view);
        expect(lab, `lab ${view}`).not.toContain(demoOpen);
        expect(lab, `lab ${view}`).not.toContain(demoClosed);
        expect(demo, `demo ${view}`).not.toContain(labOpen);
        expect(demo, `demo ${view}`).not.toContain(labClosed);
      }

      // The roster: each team lists its own staff and never the other's.
      const roster = async (token: string, host: string) => {
        const res = await asHost(token, host, '/v1/chat/staff');
        expect(res.status).toBe(200);
        return ((await res.json()) as { items: { userId: string }[] }).items.map(
          (item) => item.userId,
        );
      };
      const demoRoster = await roster(tokens.demoAdmin, HOSTS.demo);
      const labRoster = await roster(tokens.labAdmin, HOSTS.lab);
      expect(demoRoster).toEqual(
        expect.arrayContaining([idOf('admin@rede-demo.local'), idOf('support@rede-demo.local')]),
      );
      expect(labRoster).toContain(idOf('admin@rede-lab.local'));
      expect(demoRoster).not.toContain(idOf('admin@rede-lab.local'));
      expect(labRoster).not.toContain(idOf('admin@rede-demo.local'));
      expect(labRoster).not.toContain(idOf('support@rede-demo.local'));

      // The history: each team reads its own case; the other tenant's id is a bare 404.
      const history = (token: string, host: string, id: string) =>
        asHost(token, host, `/v1/chat/conversations/${id}/case/history`);
      const demoHistory = await history(tokens.demoAdmin, HOSTS.demo, demoOpen);
      expect(demoHistory.status).toBe(200);
      expect(
        ((await demoHistory.json()) as { events: { kind: string }[] }).events.map((e) => e.kind),
      ).toContain('opened');
      expect((await history(tokens.labAdmin, HOSTS.lab, labOpen)).status).toBe(200);
      await expectBare404(await history(tokens.labAdmin, HOSTS.lab, demoOpen));
      await expectBare404(await history(tokens.labAdmin, HOSTS.lab, demoClosed));
      await expectBare404(await history(tokens.demoAdmin, HOSTS.demo, labOpen));
      await expectBare404(await history(tokens.demoAdmin, HOSTS.demo, labClosed));

      // A member reads neither the roster nor a history, not even of their own case (T-12.4-31).
      for (const [token, host, own] of [
        [demoOwner, HOSTS.demo, demoOpen],
        [tokens.labMember, HOSTS.lab, labOpen],
      ] as const) {
        const refusedRoster = await asHost(token, host, '/v1/chat/staff');
        expect(refusedRoster.status).toBe(403);
        expect(await code(refusedRoster)).toBe('FORBIDDEN');
        const refusedHistory = await history(token, host, own);
        expect(refusedHistory.status).toBe(403);
        expect(await code(refusedHistory)).toBe('FORBIDDEN');
      }

      // A demo session on the lab's registered host is refused before any read (D-23).
      for (const path of [
        '/v1/chat/inbox',
        '/v1/chat/inbox?tab=closed',
        '/v1/chat/staff',
        `/v1/chat/conversations/${demoOpen}/case/history`,
      ]) {
        const refused = await asHost(tokens.demoAdmin, HOSTS.lab, path);
        expect(refused.status).toBe(403);
        expect(await code(refused)).toBe('TENANT_HOST_MISMATCH');
      }
    } finally {
      await adminSql`
        delete from public.chat_conversations where id in (${labClosed}::uuid, ${labOpen}::uuid)`;
      for (const id of [demoOpen, demoClosed]) {
        if (id) await adminSql`delete from public.chat_conversations where id = ${id}::uuid`;
      }
      if (labFlag) {
        await adminSql`
          update public.tenant_modules set enabled = ${labFlag.enabled}
           where tenant_id = ${tenantIds.lab}::uuid and module_key = 'chat'`;
      } else {
        await adminSql`
          delete from public.tenant_modules
           where tenant_id = ${tenantIds.lab}::uuid and module_key = 'chat'`;
      }
      moduleFlags.invalidate(tenantIds.lab);
    }
  });

  it("chat case actions: tenant B's staff and admin get the same bare 404 on tenant A's VALID case id as on a random uuid on every case write route and the history, nothing is written, and tenant A's own admin acts on the same id (12.4-08, CASE-23, T-12.4-37)", async () => {
    // The team's write API of a support case: take, resolve, close, reopen, assign, the edit and (for the 404 shape) the
    // history. rede-lab has `chat` OFF in the seed, so it is turned on here and restored in `finally`.
    const [flag] = await adminSql<{ enabled: boolean }[]>`
      select enabled from public.tenant_modules
       where tenant_id = ${tenantIds.lab}::uuid and module_key = 'chat'`;
    const staffIds = await adminSql<{ email: string; id: string }[]>`
      select email, id::text as id from auth.users
       where email in ('admin@rede-demo.local', 'support@rede-demo.local')`;
    const idOf = (email: string) => staffIds.find((row) => row.email === email)?.id ?? '';
    const asHost = (token: string, host: string, path: string, init: RequestInit = {}) =>
      api.request(path, {
        ...init,
        headers: {
          authorization: `Bearer ${token}`,
          [TENANT_HOST_HEADER]: host,
          ...(init.body ? { 'content-type': 'application/json' } : {}),
          ...((init.headers as Record<string, string> | undefined) ?? {}),
        },
      });
    /** The refusal without its per-request id, so two refusals compare byte for byte. */
    const shapeOf = async (res: Response) => {
      const body = (await res.json()) as Envelope & { error: { requestId?: string } };
      const { requestId: _requestId, ...error } = body.error;
      return { status: res.status, error };
    };
    type RouteCall = { name: string; path: (id: string) => string; method: string; body: unknown };
    const assignee = idOf('support@rede-demo.local');
    const calls: RouteCall[] = [
      ...(['take', 'resolve', 'close', 'reopen'] as const).map((action) => ({
        name: action,
        path: (id: string) => `/v1/chat/conversations/${id}/case/${action}`,
        method: 'POST',
        body: { expectedState: 'open' },
      })),
      {
        name: 'assign',
        path: (id) => `/v1/chat/conversations/${id}/case/assign`,
        method: 'POST',
        body: { expectedState: 'open', assigneeUserId: assignee },
      },
      {
        name: 'PATCH',
        path: (id) => `/v1/chat/conversations/${id}/case`,
        method: 'PATCH',
        body: { expectedState: 'open', priority: 'high' },
      },
    ];
    const call = (token: string, host: string, route: RouteCall, id: string) =>
      asHost(token, host, route.path(id), {
        method: route.method,
        body: JSON.stringify(route.body),
      });
    const labSupport = await signInAs('support@rede-lab.local', SEED_PASSWORD);
    let demoCase = '';
    try {
      await adminSql`
        insert into public.tenant_modules (tenant_id, module_key, enabled)
        values (${tenantIds.lab}::uuid, 'chat', true)
        on conflict (tenant_id, module_key) do update set enabled = true`;
      moduleFlags.invalidate(tenantIds.lab);

      const owner = await throwawayMember(tenantIds.demo, `caseact-${RUN}@rede-demo.local`);
      const sent = await asHost(owner, HOSTS.demo, '/v1/chat/support/messages', {
        method: 'POST',
        body: JSON.stringify({ body: 'Oi, preciso de ajuda com meu cadastro.' }),
      });
      expect(sent.status).toBe(201);
      demoCase = ((await sent.json()) as { conversationId: string }).conversationId;
      const snapshot = async () => {
        const [row] = await adminSql<{ state: string; owner: string | null; events: number }[]>`
          select c.state, c.owner_user_id::text as owner,
                 (select count(*)::int from public.chat_case_events e where e.conversation_id = c.id) as events
            from public.chat_conversations c where c.id = ${demoCase}::uuid`;
        return row;
      };
      const before = await snapshot();
      expect(before).toMatchObject({ state: 'open', owner: null, events: 1 });

      // Negatives: the lab admin and the lab support lane ask every route about the demo case and about a random uuid,
      // and the two answers are identical (the assign route is the admin's: the support lane is refused by permission).
      for (const [lane, token] of [
        ['admin', tokens.labAdmin],
        ['support', labSupport],
      ] as const) {
        for (const route of calls) {
          if (route.name === 'assign' && lane === 'support') continue;
          const foreign = await shapeOf(await call(token, HOSTS.lab, route, demoCase));
          const unknown = await shapeOf(await call(token, HOSTS.lab, route, crypto.randomUUID()));
          expect(foreign, `${lane} ${route.name}`).toEqual(unknown);
          expect(foreign.status, `${lane} ${route.name}`).toBe(404);
          expect(foreign.error.code).toBe('NOT_FOUND');
          expect(foreign.error).not.toHaveProperty('details');
        }
        const history = await shapeOf(
          await asHost(token, HOSTS.lab, `/v1/chat/conversations/${demoCase}/case/history`),
        );
        expect(history.status).toBe(404);
      }
      expect(await snapshot()).toEqual(before);

      // A demo session on the lab's registered host is refused before any lookup (D-23).
      for (const route of calls) {
        const refused = await call(tokens.demoAdmin, HOSTS.lab, route, demoCase);
        expect(refused.status, route.name).toBe(403);
        expect(await code(refused)).toBe('TENANT_HOST_MISMATCH');
      }
      expect(await snapshot()).toEqual(before);

      // Positive controls: the demo admin runs every route on the SAME id on the demo host.
      const run = async (route: RouteCall, body: unknown) => {
        const res = await asHost(tokens.demoAdmin, HOSTS.demo, route.path(demoCase), {
          method: route.method,
          body: JSON.stringify(body),
        });
        expect(res.status, route.name).toBe(200);
      };
      const named = (name: string) => calls.find((route) => route.name === name) as RouteCall;
      await run(named('PATCH'), { expectedState: 'open', priority: 'high' });
      await run(named('take'), { expectedState: 'open' });
      await run(named('assign'), {
        expectedState: 'in_progress',
        expectedOwnerId: idOf('admin@rede-demo.local'),
        assigneeUserId: assignee,
      });
      await run(named('resolve'), { expectedState: 'in_progress' });
      await run(named('reopen'), { expectedState: 'resolved' });
      await run(named('close'), { expectedState: 'open' });
      expect((await snapshot())?.state).toBe('closed');
    } finally {
      if (demoCase) {
        await adminSql`delete from public.chat_conversations where id = ${demoCase}::uuid`;
      }
      if (flag) {
        await adminSql`
          update public.tenant_modules set enabled = ${flag.enabled}
           where tenant_id = ${tenantIds.lab}::uuid and module_key = 'chat'`;
      } else {
        await adminSql`
          delete from public.tenant_modules
           where tenant_id = ${tenantIds.lab}::uuid and module_key = 'chat'`;
      }
      moduleFlags.invalidate(tenantIds.lab);
    }
  });

  it("chat voice: tenant B's member cannot send tenant A's recording (the same voice_invalid as an unknown id), nothing is created, tenant A's own member sends it, the staff route refuses tenant B's staff and a member beside its positive controls, and the wrong host is refused (12.5-05, 12.5-06, VOICE-34, T-12.5-15, T-12.5-20, T-12.5-21)", async () => {
    // `POST /v1/chat/support/voice-messages`. rede-lab has `chat` OFF in the seed, so it is turned on here and restored
    // in `finally`. The recordings are written directly in the `seedVideo` shape: what matters is what the route does
    // with an id from the other tenant, not how a take becomes ready (plan 02 proves that end to end).
    const asHost = (token: string, host: string, mediaId: string) =>
      api.request('/v1/chat/support/voice-messages', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          [TENANT_HOST_HEADER]: host,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ mediaId }),
      });
    const readyTake = async (tenantId: string, ownerId: string) => {
      const [row] = await adminSql<{ id: string }[]>`
        insert into public.media_assets
          (tenant_id, owner_user_id, kind, purpose, status, mime, bytes, duration_seconds, ready_at)
        values (${tenantId}::uuid, ${ownerId}::uuid, 'audio', 'voice', 'ready', 'audio/mp4', 1000, 2, now())
        returning id::text as id`;
      if (!row) throw new Error('could not seed a voice take');
      return row.id;
    };
    const bodyOf = async (res: Response) => {
      const { error } = (await res.json()) as Envelope & { error: { requestId?: string } };
      const { requestId: _requestId, ...rest } = error;
      return rest;
    };
    const [labUser] = await adminSql<{ id: string }[]>`
      select id::text as id from auth.users where email = 'member@rede-lab.local'`;
    const labUserId = labUser?.id ?? '';
    const [labFlag] = await adminSql<{ enabled: boolean }[]>`
      select enabled from public.tenant_modules
       where tenant_id = ${tenantIds.lab}::uuid and module_key = 'chat'`;
    const demoEmail = `voiceiso-${RUN}@rede-demo.local`;
    let demoTake = '';
    let labTake = '';
    let demoOwnerId = '';
    let demoStaffTake = '';
    let labStaffTake = '';
    try {
      await adminSql`
        insert into public.tenant_modules (tenant_id, module_key, enabled)
        values (${tenantIds.lab}::uuid, 'chat', true)
        on conflict (tenant_id, module_key) do update set enabled = true`;
      moduleFlags.invalidate(tenantIds.lab);
      const demoToken = await throwawayMember(tenantIds.demo, demoEmail);
      demoOwnerId = throwawayUsers[throwawayUsers.length - 1] ?? '';
      demoTake = await readyTake(tenantIds.demo, demoOwnerId);
      labTake = await readyTake(tenantIds.lab, labUserId);
      const unknown = '7d4d70f2-82b2-4b4c-9f5e-5d5f7d2e3c33';

      // Negative: tenant B's member names tenant A's ready recording, and an unknown id for comparison.
      const foreign = await asHost(tokens.labMember, HOSTS.lab, demoTake);
      const random = await asHost(tokens.labMember, HOSTS.lab, unknown);
      expect(foreign.status).toBe(400);
      expect(random.status).toBe(400);
      expect(await bodyOf(foreign)).toEqual(await bodyOf(random));
      // And the other way round: tenant A's member names tenant B's recording.
      const reverse = await asHost(demoToken, HOSTS.demo, labTake);
      expect(reverse.status).toBe(400);
      expect(((await reverse.json()) as Envelope).error.details).toEqual({ chat: 'voice_invalid' });
      const [created] = await adminSql<{ n: number }[]>`
        select count(*)::int as n from public.chat_conversations
         where created_by_user_id in (${labUserId}::uuid, ${demoOwnerId}::uuid)`;
      expect(created?.n).toBe(0);

      // The wrong host: tenant A's session on tenant B's host is refused before the route.
      const wrongHost = await asHost(demoToken, HOSTS.lab, demoTake);
      expect(wrongHost.status).toBe(403);
      expect(await code(wrongHost)).toBe('TENANT_HOST_MISMATCH');

      // Positive controls beside every negative: each member sends THEIR OWN recording on THEIR OWN host.
      const own = await asHost(demoToken, HOSTS.demo, demoTake);
      expect(own.status).toBe(201);
      const ownBody = (await own.json()) as {
        conversationId: string;
        message: { voice?: { mediaId: string } };
      };
      expect(ownBody.message.voice?.mediaId).toBe(demoTake);
      const labOwn = await asHost(tokens.labMember, HOSTS.lab, labTake);
      expect(labOwn.status).toBe(201);
      const labConversationId = ((await labOwn.json()) as { conversationId: string })
        .conversationId;

      // The STAFF route (`POST /v1/chat/conversations/{id}/voice-messages`, 12.5-06): each tenant's admin owns a
      // ready take of their own; every negative runs BEFORE the positive controls below spend a take.
      const [staffUsers] = await adminSql<{ demo: string; lab: string }[]>`
        select (select id::text from auth.users where email = 'admin@rede-demo.local') as demo,
               (select id::text from auth.users where email = 'admin@rede-lab.local') as lab`;
      demoStaffTake = await readyTake(tenantIds.demo, staffUsers?.demo ?? '');
      labStaffTake = await readyTake(tenantIds.lab, staffUsers?.lab ?? '');
      const staffReply = (token: string, host: string, conversationId: string, mediaId: string) =>
        api.request(`/v1/chat/conversations/${conversationId}/voice-messages`, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${token}`,
            [TENANT_HOST_HEADER]: host,
            'content-type': 'application/json',
          },
          body: JSON.stringify({ mediaId }),
        });
      const messagesIn = async (conversationId: string) => {
        const [row] = await adminSql<{ n: number }[]>`
          select count(*)::int as n from public.chat_messages where conversation_id = ${conversationId}::uuid`;
        return row?.n ?? 0;
      };
      const demoBefore = await messagesIn(ownBody.conversationId);
      const labBefore = await messagesIn(labConversationId);

      // Tenant B's staff on tenant A's conversation id is the bare 404 of an unknown id.
      const foreignConversation = await staffReply(
        tokens.labAdmin,
        HOSTS.lab,
        ownBody.conversationId,
        labStaffTake,
      );
      const unknownConversation = await staffReply(
        tokens.labAdmin,
        HOSTS.lab,
        '8e5e81a3-93c3-4c5d-a06f-6e6a8e3f4d44',
        labStaffTake,
      );
      expect(foreignConversation.status).toBe(404);
      expect(unknownConversation.status).toBe(404);
      expect(await bodyOf(foreignConversation)).toEqual(await bodyOf(unknownConversation));
      // Tenant B's staff names tenant A's asset on tenant B's own conversation: the same voice_invalid as an unknown id.
      const foreignAsset = await staffReply(
        tokens.labAdmin,
        HOSTS.lab,
        labConversationId,
        demoStaffTake,
      );
      const unknownAsset = await staffReply(tokens.labAdmin, HOSTS.lab, labConversationId, unknown);
      expect(foreignAsset.status).toBe(400);
      expect(unknownAsset.status).toBe(400);
      expect(((await foreignAsset.clone().json()) as Envelope).error.details).toEqual({
        chat: 'voice_invalid',
      });
      expect(await bodyOf(foreignAsset)).toEqual(await bodyOf(unknownAsset));
      // Tenant A's staff names tenant B's asset (the other way round).
      const reverseAsset = await staffReply(
        tokens.demoAdmin,
        HOSTS.demo,
        ownBody.conversationId,
        labStaffTake,
      );
      expect(reverseAsset.status).toBe(400);
      expect(((await reverseAsset.json()) as Envelope).error.details).toEqual({
        chat: 'voice_invalid',
      });
      // A member of the conversation holds no chat.support: 403.
      const memberOnStaffRoute = await staffReply(
        demoToken,
        HOSTS.demo,
        ownBody.conversationId,
        demoStaffTake,
      );
      expect(memberOnStaffRoute.status).toBe(403);
      // The wrong host: tenant A's staff on tenant B's host is refused before the route.
      const staffWrongHost = await staffReply(
        tokens.demoAdmin,
        HOSTS.lab,
        ownBody.conversationId,
        demoStaffTake,
      );
      expect(staffWrongHost.status).toBe(403);
      expect(await code(staffWrongHost)).toBe('TENANT_HOST_MISMATCH');
      expect(await messagesIn(ownBody.conversationId)).toBe(demoBefore);
      expect(await messagesIn(labConversationId)).toBe(labBefore);

      // Positive controls beside every staff negative: each tenant's staff sends THEIR OWN take on THEIR OWN host.
      const demoStaffOwn = await staffReply(
        tokens.demoAdmin,
        HOSTS.demo,
        ownBody.conversationId,
        demoStaffTake,
      );
      expect(demoStaffOwn.status).toBe(201);
      const demoStaffBody = (await demoStaffOwn.json()) as {
        message: { side: string; voice?: { mediaId: string } };
      };
      expect(demoStaffBody.message.side).toBe('staff');
      expect(demoStaffBody.message.voice?.mediaId).toBe(demoStaffTake);
      expect(
        (await staffReply(tokens.labAdmin, HOSTS.lab, labConversationId, labStaffTake)).status,
      ).toBe(201);
    } finally {
      await adminSql`
        delete from public.chat_conversations
         where created_by_user_id in (${labUserId}::uuid, ${demoOwnerId || labUserId}::uuid)`;
      for (const id of [demoTake, labTake, demoStaffTake, labStaffTake]) {
        if (id) await adminSql`delete from public.media_assets where id = ${id}::uuid`;
      }
      if (labFlag) {
        await adminSql`
          update public.tenant_modules set enabled = ${labFlag.enabled}
           where tenant_id = ${tenantIds.lab}::uuid and module_key = 'chat'`;
      } else {
        await adminSql`
          delete from public.tenant_modules
           where tenant_id = ${tenantIds.lab}::uuid and module_key = 'chat'`;
      }
      moduleFlags.invalidate(tenantIds.lab);
    }
  });

  it('phase 7 sweep: every Phase 7 route answers a demo session about its own tenant only, each block beside its positive control (07-11, TENANT-05)', async () => {
    // The route inventory this case closes (07-11). "b10/b11/b12" = already covered by that case;
    // "sweep" = asserted below. Every negative sits beside a demo positive control in this test, and
    // every route family is also refused on the lab's registered host (403 TENANT_HOST_MISMATCH).
    //
    // | Route                                              | Covered by   | Negative asserted here                         |
    // |----------------------------------------------------|--------------|------------------------------------------------|
    // | GET    /v1/notifications (unread + read sections)  | b10          | —                                              |
    // | POST   /v1/notifications/seen                       | sweep        | the lab row keeps seen_at null                 |
    // | POST   /v1/notifications/read-all                   | sweep        | the lab row keeps read_at null                 |
    // | POST   /v1/notifications/{id}/read                  | sweep        | the lab id is a bare 404, the lab row unread   |
    // | POST   /v1/notifications/push-subscriptions         | b11          | —                                              |
    // | DELETE /v1/notifications/push-subscriptions         | b11          | —                                              |
    // | GET    /v1/me/counters                              | sweep        | lab rows never move the demo member's counters |
    // | GET    /v1/chat/support                             | sweep        | the demo member's own thread, never the lab's  |
    // | POST   /v1/chat/support/messages                    | sweep        | creates a DEMO thread; the lab thread untouched|
    // | GET    /v1/chat/conversations/{id}                  | sweep        | bare 404 for a demo member and demo staff      |
    // | GET    /v1/chat/conversations/{id}/messages         | b12 + sweep  | bare 404 (b12); staff lane re-asserted here     |
    // | POST   /v1/chat/conversations/{id}/messages         | sweep        | bare 404 for demo staff, 403 for a member      |
    // | POST   /v1/chat/conversations/{id}/read             | sweep        | bare 404 for a demo member and demo staff      |
    // | GET    /v1/chat/inbox                               | sweep        | a full demo staff walk never lists the lab one |
    // | GET    /v1/feed/comments/{id}/thread                | sweep        | the lab comment id is a bare 404               |
    //
    // Realtime topics (`tenant:<t>:user:<u>`, `tenant:<t>:conv:<c>`, `tenant:<t>:support-inbox`) keep
    // their cross-tenant negatives in `realtime.test.ts` (07-03, 07-08); the tables in
    // `supabase/tests/020-tenant-isolation.sql`.
    //
    // A THROWAWAY demo member carries the demo side, so marking everything read or seen, and opening
    // a support thread, never disturbs the seeded rows later files count. rede-lab has
    // `notifications` and `chat` OFF in the seed: both are turned on here (the lab rows are then
    // live and readable by their own users, the strongest negative) and restored in `finally`.
    const labConversation = '0b130000-0000-4000-8000-000000000001';
    const sweepEmail = `sweep-${RUN}@rede-demo.local`;
    const sweepMember = await throwawayMember(tenantIds.demo, sweepEmail);
    const sweepUser = throwawayUsers[throwawayUsers.length - 1] ?? '';
    const [labUser] = await adminSql<{ id: string }[]>`
      select id::text as id from auth.users where email = 'member@rede-lab.local'`;
    const labUserId = labUser?.id ?? '';
    const demoSupport = await signInAs('support@rede-demo.local', SEED_PASSWORD);
    const labSupport = await signInAs('support@rede-lab.local', SEED_PASSWORD);
    const subject = '0b130000-0000-4000-8000-0000000000aa';
    const dedupe = `isolation.sweep:${RUN}`;

    const call = (
      method: 'GET' | 'POST',
      path: string,
      token: string,
      host: string,
      body?: object,
    ) =>
      api.request(path, {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          [TENANT_HOST_HEADER]: host,
          ...(body ? { 'content-type': 'application/json' } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    /** One bare NOT_FOUND: no details, nothing that tells "another tenant's" from "unknown". */
    const expectBare404 = async (res: Response) => {
      expect(res.status).toBe(404);
      const body = (await res.json()) as Envelope;
      expect(body.error.code).toBe('NOT_FOUND');
      expect(body.error).not.toHaveProperty('details');
    };
    const expectHostMismatch = async (res: Response) => {
      expect(res.status).toBe(403);
      expect(await code(res)).toBe('TENANT_HOST_MISMATCH');
    };
    const counters = async (token: string, host: string) => {
      const res = await call('GET', '/v1/me/counters', token, host);
      expect(res.status).toBe(200);
      return (await res.json()) as {
        unreadNotifications: number;
        unreadConversations: number;
        conversationsBadge: string;
      };
    };
    const labRow = async (id: string) => {
      const [row] = await adminSql<{ read_at: string | null; seen_at: string | null }[]>`
        select read_at::text, seen_at::text from public.notifications where id = ${id}::uuid`;
      return row;
    };

    const flagsBefore = await adminSql<{ module_key: string; enabled: boolean }[]>`
      select module_key, enabled from public.tenant_modules
       where tenant_id = ${tenantIds.lab}::uuid and module_key in ('notifications', 'chat')`;
    const insertedNotifications: string[] = [];
    const commentIds: string[] = [];
    let sweepConversation = '';
    try {
      await adminSql`
        insert into public.tenant_modules (tenant_id, module_key, enabled)
        values (${tenantIds.lab}::uuid, 'notifications', true), (${tenantIds.lab}::uuid, 'chat', true)
        on conflict (tenant_id, module_key) do update set enabled = true`;
      moduleFlags.invalidate(tenantIds.lab);

      // ── /v1/me/counters: the demo member's own numbers, which a lab row never moves ──────────
      const demoCountersBefore = await counters(sweepMember, HOSTS.demo);
      const labCountersBefore = await counters(tokens.labMember, HOSTS.lab);

      // Adjacent notification rows: the SAME kind, dedupe key and subject on both sides.
      const [labNotification] = await adminSql<{ id: string }[]>`
        insert into public.notifications
          (tenant_id, user_id, kind, dedupe_key, subject_type, subject_id)
        values (${tenantIds.lab}::uuid, ${labUserId}::uuid, 'feed.post', ${dedupe}, 'post', ${subject}::uuid)
        returning id::text as id`;
      const labNotificationId = labNotification?.id ?? '';
      insertedNotifications.push(labNotificationId);
      // A lab support thread with a message from the lab member: live in the lab inbox.
      await adminSql`
        insert into public.chat_conversations (id, tenant_id, kind, created_by_user_id)
        values (${labConversation}::uuid, ${tenantIds.lab}::uuid, 'support', ${labUserId}::uuid)`;
      await adminSql`
        insert into public.chat_participants (conversation_id, tenant_id, user_id, role)
        values (${labConversation}::uuid, ${tenantIds.lab}::uuid, ${labUserId}::uuid, 'member')`;
      await adminSql`
        insert into public.chat_messages (tenant_id, conversation_id, author_user_id, author_side, body)
        values (${tenantIds.lab}::uuid, ${labConversation}::uuid, ${labUserId}::uuid, 'member',
                'Oi, preciso de ajuda com meu cadastro.')`;

      // The lab rows never reach the demo member's counters…
      expect(await counters(sweepMember, HOSTS.demo)).toEqual(demoCountersBefore);
      // …while the lab member's own counter moved (positive control: the counter is not dead).
      const labCountersAfter = await counters(tokens.labMember, HOSTS.lab);
      expect(labCountersAfter.unreadNotifications).toBe(labCountersBefore.unreadNotifications + 1);
      // …and a DEMO row for the demo member does move its own counter.
      const [demoNotification] = await adminSql<{ id: string }[]>`
        insert into public.notifications
          (tenant_id, user_id, kind, dedupe_key, subject_type, subject_id)
        values (${tenantIds.demo}::uuid, ${sweepUser}::uuid, 'feed.post', ${dedupe}, 'post', ${subject}::uuid)
        returning id::text as id`;
      const demoNotificationId = demoNotification?.id ?? '';
      insertedNotifications.push(demoNotificationId);
      expect((await counters(sweepMember, HOSTS.demo)).unreadNotifications).toBe(
        demoCountersBefore.unreadNotifications + 1,
      );
      await expectHostMismatch(await call('GET', '/v1/me/counters', sweepMember, HOSTS.lab));

      // ── /v1/notifications/{id}/read, /seen, /read-all ────────────────────────────────────────
      await expectBare404(
        await call('POST', `/v1/notifications/${labNotificationId}/read`, sweepMember, HOSTS.demo),
      );
      expect((await labRow(labNotificationId))?.read_at).toBeNull();
      // Positive control: the demo member's own row reads.
      const ownRead = await call(
        'POST',
        `/v1/notifications/${demoNotificationId}/read`,
        sweepMember,
        HOSTS.demo,
      );
      expect(ownRead.status).toBe(204);
      expect((await labRow(demoNotificationId))?.read_at).not.toBeNull();
      // A second unread demo row, so /seen and /read-all have something of their own to change.
      const [demoSecond] = await adminSql<{ id: string }[]>`
        insert into public.notifications
          (tenant_id, user_id, kind, dedupe_key, subject_type, subject_id)
        values (${tenantIds.demo}::uuid, ${sweepUser}::uuid, 'feed.post', ${`${dedupe}:2`}, 'post', ${subject}::uuid)
        returning id::text as id`;
      const demoSecondId = demoSecond?.id ?? '';
      insertedNotifications.push(demoSecondId);
      expect((await call('POST', '/v1/notifications/seen', sweepMember, HOSTS.demo)).status).toBe(
        204,
      );
      expect((await labRow(demoSecondId))?.seen_at).not.toBeNull();
      expect((await labRow(labNotificationId))?.seen_at).toBeNull();
      expect(
        (await call('POST', '/v1/notifications/read-all', sweepMember, HOSTS.demo)).status,
      ).toBe(204);
      expect((await labRow(demoSecondId))?.read_at).not.toBeNull();
      expect((await labRow(labNotificationId))?.read_at).toBeNull();
      await expectHostMismatch(
        await call('POST', '/v1/notifications/read-all', sweepMember, HOSTS.lab),
      );
      await expectHostMismatch(
        await call('POST', `/v1/notifications/${labNotificationId}/read`, sweepMember, HOSTS.lab),
      );
      expect((await labRow(labNotificationId))?.read_at).toBeNull();

      // ── /v1/chat/support and /v1/chat/support/messages ──────────────────────────────────────
      // Before its first message the demo member has no thread (D-220), and never the lab's.
      const before = await call('GET', '/v1/chat/support', sweepMember, HOSTS.demo);
      expect(before.status).toBe(200);
      expect(((await before.json()) as { conversation: unknown }).conversation).toBeNull();
      const sent = await call('POST', '/v1/chat/support/messages', sweepMember, HOSTS.demo, {
        body: 'Oi, preciso de ajuda com meu cadastro.',
      });
      expect(sent.status).toBe(201);
      sweepConversation = ((await sent.json()) as { conversationId: string }).conversationId;
      expect(sweepConversation).not.toBe(labConversation);
      const [created] = await adminSql<{ tenant_id: string }[]>`
        select tenant_id::text as tenant_id from public.chat_conversations
         where id = ${sweepConversation}::uuid`;
      expect(created?.tenant_id).toBe(tenantIds.demo);
      const after = await call('GET', '/v1/chat/support', sweepMember, HOSTS.demo);
      expect(((await after.json()) as { conversation: { id: string } }).conversation.id).toBe(
        sweepConversation,
      );
      await expectHostMismatch(await call('GET', '/v1/chat/support', sweepMember, HOSTS.lab));
      await expectHostMismatch(
        await call('POST', '/v1/chat/support/messages', sweepMember, HOSTS.lab, { body: 'Oi.' }),
      );

      // ── /v1/chat/conversations/{id} (detail) ─────────────────────────────────────────────────
      const conversation = (id: string) => `/v1/chat/conversations/${id}`;
      expect(
        (await call('GET', conversation(sweepConversation), sweepMember, HOSTS.demo)).status,
      ).toBe(200);
      expect(
        (await call('GET', conversation(sweepConversation), demoSupport, HOSTS.demo)).status,
      ).toBe(200);
      expect(
        (await call('GET', conversation(labConversation), tokens.labMember, HOSTS.lab)).status,
      ).toBe(200);
      await expectBare404(
        await call('GET', conversation(labConversation), sweepMember, HOSTS.demo),
      );
      await expectBare404(
        await call('GET', conversation(labConversation), demoSupport, HOSTS.demo),
      );
      await expectHostMismatch(
        await call('GET', conversation(labConversation), demoSupport, HOSTS.lab),
      );

      // ── /v1/chat/conversations/{id}/messages (GET + POST) ────────────────────────────────────
      const messagesPath = (id: string) => `${conversation(id)}/messages`;
      expect(
        (await call('GET', messagesPath(sweepConversation), demoSupport, HOSTS.demo)).status,
      ).toBe(200);
      await expectBare404(
        await call('GET', messagesPath(labConversation), demoSupport, HOSTS.demo),
      );
      // Positive control: demo staff reply to the demo thread.
      const reply = await call('POST', messagesPath(sweepConversation), demoSupport, HOSTS.demo, {
        body: 'Olá! Já vamos te ajudar.',
      });
      expect(reply.status).toBe(201);
      // Demo staff replying into the lab thread: the bare 404, and nothing is written there.
      await expectBare404(
        await call('POST', messagesPath(labConversation), demoSupport, HOSTS.demo, {
          body: 'Olá! Já vamos te ajudar.',
        }),
      );
      // A member never replies through the staff lane: FORBIDDEN before any lookup, whatever the id.
      const memberReply = await call(
        'POST',
        messagesPath(labConversation),
        sweepMember,
        HOSTS.demo,
        {
          body: 'Olá.',
        },
      );
      expect(memberReply.status).toBe(403);
      const [labMessages] = await adminSql<{ n: number }[]>`
        select count(*)::int as n from public.chat_messages where conversation_id = ${labConversation}::uuid`;
      expect(labMessages?.n).toBe(1);
      await expectHostMismatch(
        await call('POST', messagesPath(labConversation), demoSupport, HOSTS.lab, { body: 'Olá.' }),
      );

      // ── /v1/chat/conversations/{id}/read ─────────────────────────────────────────────────────
      const readPath = (id: string) => `${conversation(id)}/read`;
      const labReadPositions = () =>
        adminSql<{ staff: string; member: string }[]>`
          select c.staff_last_read_seq::text as staff, p.last_read_seq::text as member
            from public.chat_conversations c
            join public.chat_participants p on p.conversation_id = c.id
           where c.id = ${labConversation}::uuid`;
      const labPositionsBefore = await labReadPositions();
      expect(labPositionsBefore).toHaveLength(1);
      expect(
        (await call('POST', readPath(sweepConversation), sweepMember, HOSTS.demo, { seq: 1 }))
          .status,
      ).toBe(204);
      expect(
        (await call('POST', readPath(sweepConversation), demoSupport, HOSTS.demo, { seq: 1 }))
          .status,
      ).toBe(204);
      await expectBare404(
        await call('POST', readPath(labConversation), sweepMember, HOSTS.demo, { seq: 1 }),
      );
      await expectBare404(
        await call('POST', readPath(labConversation), demoSupport, HOSTS.demo, { seq: 1 }),
      );
      expect(await labReadPositions()).toEqual(labPositionsBefore);
      await expectHostMismatch(
        await call('POST', readPath(labConversation), demoSupport, HOSTS.lab, { seq: 1 }),
      );

      // ── /v1/chat/inbox: a full demo staff walk never lists the lab thread ──────────────────────
      const walkInbox = async (token: string, host: string) => {
        const seen: string[] = [];
        let cursor: string | null = null;
        for (let guard = 0; guard < 200; guard++) {
          const query: string = cursor
            ? `?limit=5&cursor=${encodeURIComponent(cursor)}`
            : '?limit=5';
          const res = await call('GET', `/v1/chat/inbox${query}`, token, host);
          expect(res.status).toBe(200);
          const body = (await res.json()) as {
            items: { conversationId: string }[];
            nextCursor: string | null;
          };
          seen.push(...body.items.map((item) => item.conversationId));
          cursor = body.nextCursor;
          if (cursor === null) break;
        }
        return seen;
      };
      const demoInbox = await walkInbox(demoSupport, HOSTS.demo);
      expect(demoInbox).toContain(sweepConversation);
      expect(demoInbox).not.toContain(labConversation);
      const labInbox = await walkInbox(labSupport, HOSTS.lab);
      expect(labInbox).toContain(labConversation);
      expect(labInbox).not.toContain(sweepConversation);
      await expectHostMismatch(await call('GET', '/v1/chat/inbox', demoSupport, HOSTS.lab));

      // ── /v1/feed/comments/{id}/thread ────────────────────────────────────────────────────────
      const commentOn = async (tenantId: string, postId: string) => {
        const [row] = await adminSql<{ id: string }[]>`
          insert into public.feed_comments (tenant_id, post_id, author_user_id, body, depth, parent_id, parent_depth)
          select ${tenantId}::uuid, ${postId}::uuid, m.user_id, 'Comentário de teste.', 0, null, null
            from public.memberships m
           where m.tenant_id = ${tenantId}::uuid and m.role = 'admin_tenant'
           limit 1
          returning id::text as id`;
        if (!row) throw new Error(`could not seed a comment in ${tenantId}`);
        commentIds.push(row.id);
        return row.id;
      };
      const demoComment = await commentOn(tenantIds.demo, postIds.demo);
      const labComment = await commentOn(tenantIds.lab, postIds.lab);
      const thread = (id: string) => `/v1/feed/comments/${id}/thread`;
      const ownThread = await call('GET', thread(demoComment), tokens.demoMember, HOSTS.demo);
      expect(ownThread.status).toBe(200);
      expect(((await ownThread.json()) as { targetId: string }).targetId).toBe(demoComment);
      expect((await call('GET', thread(labComment), tokens.labMember, HOSTS.lab)).status).toBe(200);
      await expectBare404(await call('GET', thread(labComment), tokens.demoMember, HOSTS.demo));
      await expectHostMismatch(await call('GET', thread(labComment), tokens.demoMember, HOSTS.lab));
    } finally {
      if (commentIds.length > 0) {
        await adminSql`delete from public.feed_comments where id = any(${commentIds}::uuid[])`;
      }
      await adminSql`delete from public.chat_conversations where id = ${labConversation}::uuid`;
      if (sweepConversation) {
        await adminSql`delete from public.chat_conversations where id = ${sweepConversation}::uuid`;
      }
      if (insertedNotifications.length > 0) {
        await adminSql`
          delete from public.notifications where id = any(${insertedNotifications}::uuid[])`;
      }
      await adminSql`delete from public.notifications where user_id = ${sweepUser}::uuid`;
      // The lab's rows go back EXACTLY as found (the seed keeps both modules off for rede-lab).
      for (const key of ['notifications', 'chat'] as const) {
        const found = flagsBefore.find((row) => row.module_key === key);
        if (found) {
          await adminSql`
            update public.tenant_modules set enabled = ${found.enabled}
             where tenant_id = ${tenantIds.lab}::uuid and module_key = ${key}`;
        } else {
          await adminSql`
            delete from public.tenant_modules
             where tenant_id = ${tenantIds.lab}::uuid and module_key = ${key}`;
        }
      }
      moduleFlags.invalidate(tenantIds.lab);
    }
  });

  it('phase 08.2 sweep: store — a rede-lab session cannot buy, see or link a rede-demo product, and a rede-demo session on the lab host is refused, each beside its positive control (08.2-01, STORE-21)', async () => {
    // | Route                                          | Negative asserted here                                    |
    // |------------------------------------------------|-----------------------------------------------------------|
    // | POST /v1/store/products                        | the lab admin linking a demo community: 400 community_invalid, nothing written |
    // | POST /v1/store/products/{productId}/purchase   | the demo product id from a lab session: bare 404, nothing written |
    // | GET /v1/store/products                         | the lab list never carries the demo product (08.2-05)     |
    // | GET /v1/store/products/{productId}             | the demo product id from a lab session: bare 404          |
    // | GET /v1/store/community-access                 | the lab map never carries the demo community               |
    // | GET /v1/store/communities/{communityId}/access | the demo community id from a lab session: bare 404        |
    // | PATCH /v1/store/products/{productId}           | the demo product from the lab admin: bare 404; a demo community in the lab product: 400 community_invalid |
    // | PUT /v1/store/products/{productId}/status      | the demo product from the lab admin: bare 404             |
    // | POST /v1/store/products/lock-preview           | a demo productId: bare 404; a demo community id: dropped  |
    // | GET /v1/store/products/{productId}/buyers      | the demo product from the lab admin: bare 404 (08.2-06)   |
    // | POST /v1/store/products/{productId}/grants     | a grant on the demo product, or of the lab product to a demo membership: bare 404 |
    // | DELETE …/{productId}/entitlements/{id}         | the demo entitlement under either product: bare 404       |
    // | every route                                    | a demo session on the lab host: 403 TENANT_HOST_MISMATCH  |
    //
    // Both seed tenants get `store` ON for the case (the seed leaves it off) and their rows go back in
    // `finally`. The two products share a name and a price (TENANT-05 adjacency): only ids tell them
    // apart. The tables keep their cross-tenant negatives in `supabase/tests/020-tenant-isolation.sql`.
    const name = `st-iso-${RUN}`;
    const restoreDemo = await withStoreEnabled('demo');
    const restoreLab = await withStoreEnabled('lab');
    const productIds: string[] = [];
    let demoCommunity = '';
    let labCommunity = '';
    let labFresh = '';
    const call = (path: string, token: string, host: string, body: object) =>
      api.request(path, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          [TENANT_HOST_HEADER]: host,
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
      });
    try {
      // Positive controls: each admin creates its own product on its own host.
      const communityRes = await call('/v1/communities', tokens.demoAdmin, HOSTS.demo, { name });
      expect(communityRes.status).toBe(201);
      demoCommunity = ((await communityRes.json()) as { id: string }).id;
      const demoRes = await call('/v1/store/products', tokens.demoAdmin, HOSTS.demo, {
        name,
        priceCents: 1990,
        communityIds: [demoCommunity],
      });
      expect(demoRes.status).toBe(201);
      const demoProduct = ((await demoRes.json()) as { id: string }).id;
      productIds.push(demoProduct);
      const labRes = await call('/v1/store/products', tokens.labAdmin, HOSTS.lab, {
        name,
        priceCents: 1990,
      });
      expect(labRes.status).toBe(201);
      const labBody = await labRes.text();
      const labProduct = (JSON.parse(labBody) as { id: string }).id;
      productIds.push(labProduct);
      expect(labBody).not.toContain(demoProduct);

      // The lab admin cannot link the demo community (T-08.2-16): one 400, nothing written.
      const linkRes = await call('/v1/store/products', tokens.labAdmin, HOSTS.lab, {
        name,
        priceCents: 1990,
        communityIds: [demoCommunity],
      });
      expect(linkRes.status).toBe(400);
      expect(((await linkRes.json()) as Envelope).error.details).toEqual({
        store: 'community_invalid',
      });
      const [labCount] = await adminSql<{ n: number }[]>`
        select count(*)::int as n from public.store_products
         where tenant_id = ${tenantIds.lab}::uuid and name = ${name}`;
      expect(labCount?.n).toBe(1);

      // The lab member cannot buy the demo product: the unknown 404, bare, and nothing written.
      const foreignBuy = await call(
        `/v1/store/products/${demoProduct}/purchase`,
        tokens.labMember,
        HOSTS.lab,
        { expectedAmountCents: 1990 },
      );
      expect(foreignBuy.status).toBe(404);
      const foreignBody = (await foreignBuy.json()) as Envelope;
      expect(foreignBody.error.code).toBe('NOT_FOUND');
      expect(foreignBody.error).not.toHaveProperty('details');
      const [demoOrders] = await adminSql<{ n: number }[]>`
        select count(*)::int as n from public.store_orders where product_id = ${demoProduct}::uuid`;
      expect(demoOrders?.n).toBe(0);
      // …while buying its own works, and that answer never names the demo product.
      const ownBuy = await call(
        `/v1/store/products/${labProduct}/purchase`,
        tokens.labMember,
        HOSTS.lab,
        { expectedAmountCents: 1990 },
      );
      expect(ownBuy.status).toBe(200);
      expect(await ownBuy.text()).not.toContain(demoProduct);

      // A demo session on the lab host is refused before any store code runs.
      for (const [path, body] of [
        ['/v1/store/products', { name, priceCents: 1990 }],
        [`/v1/store/products/${labProduct}/purchase`, { expectedAmountCents: 1990 }],
      ] as const) {
        const res = await call(path, tokens.demoMember, HOSTS.lab, body);
        expect(res.status).toBe(403);
        expect(await code(res)).toBe('TENANT_HOST_MISMATCH');
      }

      // 08.2-05 reads. The lab community the lab product will gate (the positive control's link).
      // The lab seed has the communities module off, so the row is written through the admin
      // connection: the store reads community rows by SQL whatever that module's flag says.
      const [labRow] = await adminSql<{ id: string }[]>`
        insert into public.communities (tenant_id, created_by_user_id, name, slug)
        select ${tenantIds.lab}::uuid, m.user_id, ${name}, ${name}
          from public.memberships m
         where m.tenant_id = ${tenantIds.lab}::uuid and m.role = 'admin_tenant'
         limit 1
        returning id::text as id`;
      labCommunity = labRow?.id ?? '';
      expect(labCommunity).not.toBe('');
      await adminSql`
        insert into public.store_product_communities (tenant_id, product_id, community_id)
        values (${tenantIds.lab}::uuid, ${labProduct}::uuid, ${labCommunity}::uuid)`;
      const read = (path: string, token: string, host: string) =>
        api.request(path, {
          headers: { authorization: `Bearer ${token}`, [TENANT_HOST_HEADER]: host },
        });
      // The demo product and the demo community are the bare 404 from a lab session (D-23)…
      for (const path of [
        `/v1/store/products/${demoProduct}`,
        `/v1/store/communities/${demoCommunity}/access`,
      ]) {
        for (const token of [tokens.labMember, tokens.labAdmin]) {
          const res = await read(path, token, HOSTS.lab);
          expect(res.status).toBe(404);
          const body = (await res.json()) as Envelope;
          expect(body.error.code).toBe('NOT_FOUND');
          expect(body.error).not.toHaveProperty('details');
        }
      }
      // …while the lab's own product and community answer, and never name a demo id.
      const ownProduct = await read(
        `/v1/store/products/${labProduct}`,
        tokens.labMember,
        HOSTS.lab,
      );
      expect(ownProduct.status).toBe(200);
      const ownCommunity = await read(
        `/v1/store/communities/${labCommunity}/access`,
        tokens.labAdmin,
        HOSTS.lab,
      );
      expect(ownCommunity.status).toBe(200);
      const ownAccess = await ownCommunity.text();
      expect(JSON.parse(ownAccess)).toMatchObject({ communityId: labCommunity, gated: true });
      for (const path of [
        '/v1/store/products?filter=all',
        '/v1/store/products?filter=owned',
        '/v1/store/products?filter=archived',
        '/v1/store/community-access',
      ]) {
        const res = await read(path, tokens.labAdmin, HOSTS.lab);
        expect(res.status).toBe(200);
        const text = await res.text();
        expect(text).not.toContain(demoProduct);
        expect(text).not.toContain(demoCommunity);
      }
      const labMap = (await (
        await read('/v1/store/community-access', tokens.labMember, HOSTS.lab)
      ).json()) as { items: { communityId: string }[] };
      expect(labMap.items.map((item) => item.communityId)).toContain(labCommunity);
      expect(labMap.items.map((item) => item.communityId)).not.toContain(demoCommunity);
      const labAll = (await (
        await read('/v1/store/products?filter=all', tokens.labMember, HOSTS.lab)
      ).json()) as { items: { id: string }[] };
      expect(labAll.items.map((item) => item.id)).toContain(labProduct);
      // The positive control on the demo side: its own session reads its own product and community.
      const demoRead = await read(
        `/v1/store/products/${demoProduct}`,
        tokens.demoMember,
        HOSTS.demo,
      );
      expect(demoRead.status).toBe(200);
      const demoMap = (await (
        await read('/v1/store/community-access', tokens.demoMember, HOSTS.demo)
      ).json()) as { items: { communityId: string }[] };
      expect(demoMap.items.map((item) => item.communityId)).toContain(demoCommunity);
      // Every read route: a demo session on the lab host is refused.
      for (const path of [
        '/v1/store/products',
        `/v1/store/products/${labProduct}`,
        '/v1/store/community-access',
        `/v1/store/communities/${labCommunity}/access`,
      ]) {
        const res = await read(path, tokens.demoMember, HOSTS.lab);
        expect(res.status).toBe(403);
        expect(await code(res)).toBe('TENANT_HOST_MISMATCH');
      }

      // 08.2-05 admin writes. The lab admin cannot patch, archive or preview with a demo id.
      const send = (method: string, path: string, token: string, host: string, body: object) =>
        api.request(path, {
          method,
          headers: {
            authorization: `Bearer ${token}`,
            [TENANT_HOST_HEADER]: host,
            'content-type': 'application/json',
          },
          body: JSON.stringify(body),
        });
      const demoBefore = await adminSql<{ name: string; status: string; price_cents: number }[]>`
        select name, status, price_cents from public.store_products where id = ${demoProduct}::uuid`;
      for (const [method, path, body] of [
        ['PATCH', `/v1/store/products/${demoProduct}`, { name: 'tomado', priceCents: 1 }],
        ['PUT', `/v1/store/products/${demoProduct}/status`, { status: 'archived' }],
        [
          'POST',
          '/v1/store/products/lock-preview',
          { productId: demoProduct, communityIds: [labCommunity] },
        ],
      ] as const) {
        const res = await send(method, path, tokens.labAdmin, HOSTS.lab, body);
        expect(res.status).toBe(404);
        const envelope = (await res.json()) as Envelope;
        expect(envelope.error.code).toBe('NOT_FOUND');
        expect(envelope.error).not.toHaveProperty('details');
      }
      const demoAfter = await adminSql<{ name: string; status: string; price_cents: number }[]>`
        select name, status, price_cents from public.store_products where id = ${demoProduct}::uuid`;
      expect(demoAfter).toEqual(demoBefore);
      // A demo community in the lab product's links: one 400, the lab links unchanged.
      const foreignLink = await send(
        'PATCH',
        `/v1/store/products/${labProduct}`,
        tokens.labAdmin,
        HOSTS.lab,
        { communityIds: [demoCommunity] },
      );
      expect(foreignLink.status).toBe(400);
      expect(((await foreignLink.json()) as Envelope).error.details).toEqual({
        store: 'community_invalid',
      });
      const [labLinks] = await adminSql<{ ids: string[] }[]>`
        select coalesce(array_agg(community_id::text), '{}') as ids
          from public.store_product_communities where product_id = ${labProduct}::uuid`;
      expect(labLinks?.ids).toEqual([labCommunity]);
      // A demo community id in a preview is dropped (never counted, never named); a fresh lab
      // community beside it is the positive control.
      const [freshRow] = await adminSql<{ id: string }[]>`
        insert into public.communities (tenant_id, created_by_user_id, name, slug)
        select ${tenantIds.lab}::uuid, m.user_id, ${name}, ${`${name}-livre`}
          from public.memberships m
         where m.tenant_id = ${tenantIds.lab}::uuid and m.role = 'admin_tenant'
         limit 1
        returning id::text as id`;
      labFresh = freshRow?.id ?? '';
      const preview = await send(
        'POST',
        '/v1/store/products/lock-preview',
        tokens.labAdmin,
        HOSTS.lab,
        { communityIds: [demoCommunity, labFresh] },
      );
      expect(preview.status).toBe(200);
      const previewText = await preview.text();
      expect(previewText).not.toContain(demoCommunity);
      const previewBody = JSON.parse(previewText) as { items: { communityId: string }[] };
      expect(previewBody.items.map((item) => item.communityId)).toEqual([labFresh]);
      // Positive controls: the lab admin patches and re-sets the status of its own product.
      const ownPatch = await send(
        'PATCH',
        `/v1/store/products/${labProduct}`,
        tokens.labAdmin,
        HOSTS.lab,
        {
          name,
        },
      );
      expect(ownPatch.status).toBe(200);
      expect(await ownPatch.text()).not.toContain(demoProduct);
      const ownStatus = await send(
        'PUT',
        `/v1/store/products/${labProduct}/status`,
        tokens.labAdmin,
        HOSTS.lab,
        { status: 'active' },
      );
      expect(ownStatus.status).toBe(200);
      // Every write route: a demo session on the lab host is refused before any store code runs.
      for (const [method, path, body] of [
        ['PATCH', `/v1/store/products/${labProduct}`, { name }],
        ['PUT', `/v1/store/products/${labProduct}/status`, { status: 'archived' }],
        ['POST', '/v1/store/products/lock-preview', { communityIds: [labFresh] }],
      ] as const) {
        const res = await send(method, path, tokens.demoAdmin, HOSTS.lab, body);
        expect(res.status).toBe(403);
        expect(await code(res)).toBe('TENANT_HOST_MISMATCH');
      }
      // Positive control: the same demo member buys the demo product on its own host.
      const demoBuy = await call(
        `/v1/store/products/${demoProduct}/purchase`,
        tokens.demoMember,
        HOSTS.demo,
        { expectedAmountCents: 1990 },
      );
      expect(demoBuy.status).toBe(200);
      const demoBought = (await demoBuy.json()) as { communities: { id: string }[] };
      expect(demoBought.communities.map((c) => c.id)).toEqual([demoCommunity]);

      // 08.2-06 buyers, grant and revoke (D-359, D-360, T-08.2-06, T-08.2-07). The demo member now
      // holds the demo product and the lab member holds the lab product (both bought above).
      const membershipOf = async (tenantId: string, email: string) => {
        const [row] = await adminSql<{ id: string }[]>`
          select m.id::text as id from public.memberships m
           where m.tenant_id = ${tenantId}::uuid and m.user_id = ${await userIdOf(email)}::uuid`;
        return row?.id ?? '';
      };
      const activeOf = async (productId: string) =>
        adminSql<{ id: string; user_id: string; source: string }[]>`
          select id::text as id, user_id::text as user_id, source from public.store_entitlements
           where product_id = ${productId}::uuid and status = 'active' order by id`;
      const demoMemberMembership = await membershipOf(tenantIds.demo, 'member@rede-demo.local');
      const labMemberMembership = await membershipOf(tenantIds.lab, 'member@rede-lab.local');
      const [demoHolding] = await activeOf(demoProduct);
      const demoEntitlement = demoHolding?.id ?? '';
      expect(demoEntitlement).not.toBe('');
      const [labHolding] = await activeOf(labProduct);
      const labEntitlement = labHolding?.id ?? '';
      expect(labEntitlement).not.toBe('');
      const demoLedgerBefore = await activeOf(demoProduct);
      const labLedgerBefore = await activeOf(labProduct);
      // The lab admin: the demo product's buyers, a grant on it, a revoke of its entitlement, a grant
      // of the lab product to the DEMO membership, and the demo entitlement under the lab product's
      // path are all the bare 404 (never a 403 or an empty page that would confirm the id).
      for (const [method, path, body] of [
        ['GET', `/v1/store/products/${demoProduct}/buyers`, undefined],
        ['POST', `/v1/store/products/${demoProduct}/grants`, { membershipId: labMemberMembership }],
        ['DELETE', `/v1/store/products/${demoProduct}/entitlements/${demoEntitlement}`, undefined],
        ['POST', `/v1/store/products/${labProduct}/grants`, { membershipId: demoMemberMembership }],
        ['DELETE', `/v1/store/products/${labProduct}/entitlements/${demoEntitlement}`, undefined],
      ] as const) {
        const res = await api.request(path, {
          method,
          headers: {
            authorization: `Bearer ${tokens.labAdmin}`,
            [TENANT_HOST_HEADER]: HOSTS.lab,
            ...(body ? { 'content-type': 'application/json' } : {}),
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
        });
        expect(res.status).toBe(404);
        const envelope = (await res.json()) as Envelope;
        expect(envelope.error.code).toBe('NOT_FOUND');
        expect(envelope.error).not.toHaveProperty('details');
      }
      // Nothing moved on either side.
      expect(await activeOf(demoProduct)).toEqual(demoLedgerBefore);
      expect(await activeOf(labProduct)).toEqual(labLedgerBefore);
      // Positive controls: the lab admin lists its own buyers (no demo id anywhere in the answer),
      // revokes its member's purchase and grants the product back to the same membership.
      const labBuyers = await read(
        `/v1/store/products/${labProduct}/buyers`,
        tokens.labAdmin,
        HOSTS.lab,
      );
      expect(labBuyers.status).toBe(200);
      const labBuyersText = await labBuyers.text();
      for (const leak of [demoProduct, demoEntitlement, demoMemberMembership, demoCommunity]) {
        expect(labBuyersText).not.toContain(leak);
      }
      expect(
        (JSON.parse(labBuyersText) as { items: { entitlementId: string }[] }).items.map(
          (item) => item.entitlementId,
        ),
      ).toEqual([labEntitlement]);
      const labRevoke = await api.request(
        `/v1/store/products/${labProduct}/entitlements/${labEntitlement}`,
        {
          method: 'DELETE',
          headers: { authorization: `Bearer ${tokens.labAdmin}`, [TENANT_HOST_HEADER]: HOSTS.lab },
        },
      );
      expect(labRevoke.status).toBe(200);
      expect(await labRevoke.json()).toEqual({ outcome: 'revoked' });
      const labGrant = await call(
        `/v1/store/products/${labProduct}/grants`,
        tokens.labAdmin,
        HOSTS.lab,
        { membershipId: labMemberMembership },
      );
      expect(labGrant.status).toBe(200);
      const labGranted = (await labGrant.json()) as { outcome: string; entitlementId: string };
      expect(labGranted.outcome).toBe('granted');
      expect(labGranted.entitlementId).not.toBe(demoEntitlement);
      // The demo admin reads its own buyers on its own host.
      const demoBuyers = await read(
        `/v1/store/products/${demoProduct}/buyers`,
        tokens.demoAdmin,
        HOSTS.demo,
      );
      expect(demoBuyers.status).toBe(200);
      expect(
        ((await demoBuyers.json()) as { items: { entitlementId: string }[] }).items.map(
          (item) => item.entitlementId,
        ),
      ).toEqual([demoEntitlement]);
      // The three routes: a demo session on the lab host is refused before any store code runs.
      for (const [method, path, body] of [
        ['GET', `/v1/store/products/${labProduct}/buyers`, undefined],
        ['POST', `/v1/store/products/${labProduct}/grants`, { membershipId: labMemberMembership }],
        [
          'DELETE',
          `/v1/store/products/${labProduct}/entitlements/${labGranted.entitlementId}`,
          undefined,
        ],
      ] as const) {
        const res = await api.request(path, {
          method,
          headers: {
            authorization: `Bearer ${tokens.demoAdmin}`,
            [TENANT_HOST_HEADER]: HOSTS.lab,
            ...(body ? { 'content-type': 'application/json' } : {}),
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
        });
        expect(res.status).toBe(403);
        expect(await code(res)).toBe('TENANT_HOST_MISMATCH');
      }
    } finally {
      if (productIds.length > 0) {
        await adminSql`delete from public.store_entitlements where product_id = any(${productIds}::uuid[])`;
        await adminSql`delete from public.store_orders where product_id = any(${productIds}::uuid[])`;
        await adminSql`delete from public.store_products where id = any(${productIds}::uuid[])`;
      }
      await adminSql`delete from public.store_products where name = ${name}`;
      if (demoCommunity)
        await adminSql`delete from public.communities where id = ${demoCommunity}::uuid`;
      if (labCommunity)
        await adminSql`delete from public.communities where id = ${labCommunity}::uuid`;
      if (labFresh) await adminSql`delete from public.communities where id = ${labFresh}::uuid`;
      await restoreLab();
      await restoreDemo();
    }
  });

  it('phase 08.3 sweep: courses — a rede-lab admin cannot read, list, edit, publish or extend a rede-demo course or category, a rede-demo lesson asset, product, cover or category is refused by name in its own rows, and a rede-demo session on the lab host is refused, cannot edit, remove or reorder a rede-demo module or lesson, attach a rede-demo attachment or open a rede-demo material, read, edit or cancel a rede-demo live or gate and replay its own live with a rede-demo product or lesson, each beside its positive control (08.3-01, 08.3-04, 08.3-05, 08.3-10, 08.3-11, COURSE-13)', async () => {
    // | Route                                        | Negative asserted here                                              |
    // |----------------------------------------------|---------------------------------------------------------------------|
    // | POST /v1/courses                             | the lab admin's answer never names a demo id (links are the product route's, 08.4) |
    // | GET /v1/courses/{courseId}                   | the demo course id from the lab admin: bare 404                      |
    // | POST /v1/courses/{courseId}/modules          | the demo course id from the lab admin: bare 404, nothing written     |
    // | POST /v1/courses/modules/{moduleId}/lessons  | the demo module id from the lab admin: bare 404, nothing written; a demo `lesson` asset id in the lab's OWN module: 400 video_invalid, nothing written |
    // | PUT /v1/courses/{courseId}/status            | publishing the demo course from the lab admin: bare 404, the demo row unchanged |
    // | GET /v1/courses                              | the lab admin's catalogue never names a demo course (08.3-04)        |
    // | PATCH /v1/courses/{courseId}                 | the demo course id from the lab admin: bare 404, nothing written; the old product link key on the lab's own course: 400, no link row (08.4, D-418); a demo COVER on the lab's own course: 400 cover_invalid (08.3-04, T-08.3-02) |
    // | GET /v1/courses/categories                   | the lab admin's list never names a demo category (08.3-04)          |
    // | POST /v1/courses/categories                  | the same name in both tenants is two rows; a demo cover on the lab's category: 400 cover_invalid |
    // | PATCH /v1/courses/categories/{categoryId}    | the demo category id from the lab admin: bare 404, nothing written  |
    // | DELETE /v1/courses/categories/{categoryId}   | the demo category id from the lab admin: bare 404, the row stays    |
    // | every route                                  | a demo session on the lab host: 403 TENANT_HOST_MISMATCH            |
    //
    // Both seed tenants get `courses` ON for the case (the seed leaves it off) and their rows go back
    // in `finally`. The two courses share a title and an instructor (TENANT-05 adjacency): only ids
    // tell them apart. The tables keep their cross-tenant negatives in
    // `supabase/tests/020-tenant-isolation.sql` and the gate's in `190-courses.sql`.
    const title = `cr-iso-${RUN}`;
    const restoreDemo = await withModuleEnabled('demo', 'courses');
    const restoreLab = await withModuleEnabled('lab', 'courses');
    const courseIds: string[] = [];
    const categoryIds: string[] = [];
    const productIds: string[] = [];
    const assetIds: string[] = [];
    const trackIds: string[] = [];
    const liveIds: string[] = [];
    let demoLessonAsset = '';
    const send = (method: string, path: string, token: string, host: string, body?: object) =>
      api.request(path, {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          [TENANT_HOST_HEADER]: host,
          ...(body ? { 'content-type': 'application/json' } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    const expectBare404 = async (res: Response) => {
      expect(res.status).toBe(404);
      const body = (await res.json()) as Envelope;
      expect(body.error.code).toBe('NOT_FOUND');
      expect(body.error).not.toHaveProperty('details');
    };
    const courseBody = { title, instructorName: 'Instrutora' };
    /** The 08.3 product link key the course and live routes refuse since 08.4 (D-418). */
    const STALE_LINK_KEY = 'productIds';
    try {
      // Positive controls: each admin creates its own course, module and lesson on its own host.
      const demoRes = await send('POST', '/v1/courses', tokens.demoAdmin, HOSTS.demo, courseBody);
      expect(demoRes.status).toBe(201);
      const demoCourse = ((await demoRes.json()) as { id: string }).id;
      courseIds.push(demoCourse);
      const labRes = await send('POST', '/v1/courses', tokens.labAdmin, HOSTS.lab, courseBody);
      expect(labRes.status).toBe(201);
      const labText = await labRes.text();
      const labCourse = (JSON.parse(labText) as { id: string }).id;
      courseIds.push(labCourse);
      expect(labText).not.toContain(demoCourse);

      const demoModuleRes = await send(
        'POST',
        `/v1/courses/${demoCourse}/modules`,
        tokens.demoAdmin,
        HOSTS.demo,
        { title },
      );
      expect(demoModuleRes.status).toBe(201);
      const demoModule = ((await demoModuleRes.json()) as { id: string }).id;
      const labModuleRes = await send(
        'POST',
        `/v1/courses/${labCourse}/modules`,
        tokens.labAdmin,
        HOSTS.lab,
        { title },
      );
      expect(labModuleRes.status).toBe(201);
      const labModule = ((await labModuleRes.json()) as { id: string }).id;

      // A rede-demo `lesson` video asset (pending, the fake provider's shape) the lab must not use.
      const [assetRow] = await adminSql<{ id: string }[]>`
        insert into public.media_assets
               (tenant_id, owner_user_id, kind, purpose, status, provider, mime, bytes, filename)
        select ${tenantIds.demo}::uuid, m.user_id, 'video', 'lesson', 'pending', 'fake',
               'video/mp4', 1, ${`${title}.mp4`}
          from public.memberships m
         where m.tenant_id = ${tenantIds.demo}::uuid and m.role = 'admin_tenant'
         limit 1
        returning id::text as id`;
      demoLessonAsset = assetRow?.id ?? '';
      expect(demoLessonAsset).not.toBe('');

      // Reads: the demo course from a lab session is the bare 404 (D-23); its own answers.
      await expectBare404(
        await send('GET', `/v1/courses/${demoCourse}`, tokens.labAdmin, HOSTS.lab),
      );
      const ownRead = await send('GET', `/v1/courses/${labCourse}`, tokens.labAdmin, HOSTS.lab);
      expect(ownRead.status).toBe(200);
      const ownReadText = await ownRead.text();
      expect(ownReadText).not.toContain(demoCourse);
      expect(ownReadText).not.toContain(demoModule);
      expect(ownReadText).not.toContain(demoLessonAsset);
      const demoRead = await send('GET', `/v1/courses/${demoCourse}`, tokens.demoAdmin, HOSTS.demo);
      expect(demoRead.status).toBe(200);

      // Writes under the demo course from the lab admin: bare 404s, and nothing written.
      const demoBefore = await adminSql<{ status: string; updated_at: string }[]>`
        select status, updated_at::text as updated_at from public.courses
         where id = ${demoCourse}::uuid`;
      await expectBare404(
        await send('POST', `/v1/courses/${demoCourse}/modules`, tokens.labAdmin, HOSTS.lab, {
          title,
        }),
      );
      await expectBare404(
        await send(
          'POST',
          `/v1/courses/modules/${demoModule}/lessons`,
          tokens.labAdmin,
          HOSTS.lab,
          { title },
        ),
      );
      await expectBare404(
        await send('PUT', `/v1/courses/${demoCourse}/status`, tokens.labAdmin, HOSTS.lab, {
          status: 'published',
        }),
      );
      const demoAfter = await adminSql<{ status: string; updated_at: string }[]>`
        select status, updated_at::text as updated_at from public.courses
         where id = ${demoCourse}::uuid`;
      expect(demoAfter).toEqual(demoBefore);
      expect(demoAfter[0]?.status).toBe('draft');
      const [demoModules] = await adminSql<{ n: number }[]>`
        select count(*)::int as n from public.course_modules where course_id = ${demoCourse}::uuid`;
      expect(demoModules?.n).toBe(1);
      const [demoLessons] = await adminSql<{ n: number }[]>`
        select count(*)::int as n from public.course_lessons where course_id = ${demoCourse}::uuid`;
      expect(demoLessons?.n).toBe(0);

      // The demo lesson asset in the lab's OWN module (T-08.3-02): refused by NAME, nothing written.
      const foreignVideo = await send(
        'POST',
        `/v1/courses/modules/${labModule}/lessons`,
        tokens.labAdmin,
        HOSTS.lab,
        { title, videoAssetId: demoLessonAsset },
      );
      expect(foreignVideo.status).toBe(400);
      expect(((await foreignVideo.json()) as Envelope).error.details).toEqual({
        courses: 'video_invalid',
      });
      const [labLessons] = await adminSql<{ n: number }[]>`
        select count(*)::int as n from public.course_lessons where course_id = ${labCourse}::uuid`;
      expect(labLessons?.n).toBe(0);
      // …while a practice lesson in its own module is the positive control, naming no demo id.
      const ownLesson = await send(
        'POST',
        `/v1/courses/modules/${labModule}/lessons`,
        tokens.labAdmin,
        HOSTS.lab,
        { title },
      );
      expect(ownLesson.status).toBe(201);
      const ownLessonText = await ownLesson.text();
      expect(ownLessonText).not.toContain(demoModule);
      const labLesson = (JSON.parse(ownLessonText) as { id: string }).id;
      const ownPublish = await send(
        'PUT',
        `/v1/courses/${labCourse}/status`,
        tokens.labAdmin,
        HOSTS.lab,
        { status: 'published' },
      );
      expect(ownPublish.status).toBe(200);
      expect(((await ownPublish.json()) as { status: string }).status).toBe('published');

      // ── 08.3-04: the catalogue, the course edit and the categories ─────────────────────────────
      // The lab admin's catalogue lists its own (published) course and never a demo one.
      const labList = await send(
        'GET',
        '/v1/courses?filter=all&limit=50',
        tokens.labAdmin,
        HOSTS.lab,
      );
      expect(labList.status).toBe(200);
      const labListText = await labList.text();
      expect(labListText).toContain(labCourse);
      expect(labListText).not.toContain(demoCourse);
      for (const filter of ['draft', 'published', 'archived']) {
        const page = await send(
          'GET',
          `/v1/courses?filter=${filter}&limit=50`,
          tokens.labAdmin,
          HOSTS.lab,
        );
        expect(page.status).toBe(200);
        expect(await page.text()).not.toContain(demoCourse);
      }

      // PATCH of the demo course from the lab admin: bare 404, the demo row unchanged; its own 200.
      const editBefore = await adminSql<{ title: string; updated_at: string }[]>`
        select title, updated_at::text as updated_at from public.courses
         where id = ${demoCourse}::uuid`;
      await expectBare404(
        await send('PATCH', `/v1/courses/${demoCourse}`, tokens.labAdmin, HOSTS.lab, {
          title: `${title} edit`,
        }),
      );
      const editAfter = await adminSql<{ title: string; updated_at: string }[]>`
        select title, updated_at::text as updated_at from public.courses
         where id = ${demoCourse}::uuid`;
      expect(editAfter).toEqual(editBefore);
      const ownEdit = await send('PATCH', `/v1/courses/${labCourse}`, tokens.labAdmin, HOSTS.lab, {
        title: `${title} edit`,
      });
      expect(ownEdit.status).toBe(200);
      expect(((await ownEdit.json()) as { title: string }).title).toBe(`${title} edit`);

      // Categories: the same name in both tenants is two rows; the lab list never names the demo
      // one; PATCH and DELETE of the demo category from the lab admin are the bare 404.
      const demoCategoryRes = await send(
        'POST',
        '/v1/courses/categories',
        tokens.demoAdmin,
        HOSTS.demo,
        { name: title },
      );
      expect(demoCategoryRes.status).toBe(201);
      const demoCategory = ((await demoCategoryRes.json()) as { id: string }).id;
      categoryIds.push(demoCategory);
      const labCategoryRes = await send(
        'POST',
        '/v1/courses/categories',
        tokens.labAdmin,
        HOSTS.lab,
        { name: title },
      );
      expect(labCategoryRes.status).toBe(201);
      const labCategory = ((await labCategoryRes.json()) as { id: string }).id;
      categoryIds.push(labCategory);
      expect(labCategory).not.toBe(demoCategory);
      const labCategories = await send('GET', '/v1/courses/categories', tokens.labAdmin, HOSTS.lab);
      expect(labCategories.status).toBe(200);
      const labCategoriesText = await labCategories.text();
      expect(labCategoriesText).toContain(labCategory);
      expect(labCategoriesText).not.toContain(demoCategory);
      await expectBare404(
        await send('PATCH', `/v1/courses/categories/${demoCategory}`, tokens.labAdmin, HOSTS.lab, {
          name: `${title} edit`,
        }),
      );
      await expectBare404(
        await send('DELETE', `/v1/courses/categories/${demoCategory}`, tokens.labAdmin, HOSTS.lab),
      );
      const [demoCategoryRow] = await adminSql<{ name: string }[]>`
        select name from public.course_categories where id = ${demoCategory}::uuid`;
      expect(demoCategoryRow?.name).toBe(title);
      const ownCategoryEdit = await send(
        'PATCH',
        `/v1/courses/categories/${labCategory}`,
        tokens.labAdmin,
        HOSTS.lab,
        { name: `${title} edit` },
      );
      expect(ownCategoryEdit.status).toBe(200);
      // A demo category on the lab's own course is refused by name (`category_invalid`).
      const foreignCategory = await send(
        'PATCH',
        `/v1/courses/${labCourse}`,
        tokens.labAdmin,
        HOSTS.lab,
        { categoryId: demoCategory },
      );
      expect(foreignCategory.status).toBe(400);
      expect(((await foreignCategory.json()) as Envelope).error.details).toEqual({
        courses: 'category_invalid',
      });

      // Products (08.4, D-418): the course routes no longer write a product link — the old key on
      // the lab's OWN course is a 400 (alone: patch_empty; beside a field: the issues list) and
      // writes no `store_product_courses` row. The cross-tenant link refusals now live with their
      // only writer, in `phase 08.4 sweep: product course and live links`.
      for (const [tenantId, name] of [
        [tenantIds.demo, `${title} demo`],
        [tenantIds.lab, `${title} lab`],
      ] as const) {
        const [product] = await adminSql<{ id: string }[]>`
          insert into public.store_products (tenant_id, created_by_user_id, name, price_cents)
          select ${tenantId}::uuid, m.user_id, ${name}, 990
            from public.memberships m
           where m.tenant_id = ${tenantId}::uuid and m.role = 'admin_tenant'
           limit 1
          returning id::text as id`;
        productIds.push(product?.id ?? '');
      }
      const [demoProduct, labProduct] = productIds;
      for (const body of [
        { [STALE_LINK_KEY]: [labProduct, demoProduct] },
        { title, [STALE_LINK_KEY]: [labProduct] },
      ]) {
        const refused = await send(
          'PATCH',
          `/v1/courses/${labCourse}`,
          tokens.labAdmin,
          HOSTS.lab,
          body,
        );
        expect(refused.status).toBe(400);
        const refusedText = await refused.text();
        expect(refusedText).not.toContain(demoProduct);
        expect((JSON.parse(refusedText) as Envelope).error.code).toBe('VALIDATION_FAILED');
      }
      const [noLinks] = await adminSql<{ n: number }[]>`
        select count(*)::int as n from public.store_product_courses where course_id = ${labCourse}::uuid`;
      expect(noLinks?.n).toBe(0);

      // Covers (T-08.3-02): a demo cover on the lab's course or category is 400 cover_invalid by
      // name; the lab's own cover attaches to both.
      for (const tenantId of [tenantIds.demo, tenantIds.lab]) {
        const [asset] = await adminSql<{ id: string }[]>`
          insert into public.media_assets
            (tenant_id, owner_user_id, kind, purpose, status, provider, mime, bytes, width, height,
             variant_widths, filename, ready_at)
          select ${tenantId}::uuid, m.user_id, 'image', 'cover', 'ready', 'supabase', 'image/webp',
                 262144, 1600, 700, '{320,640,960,1280}'::int[], ${`${title}-cover.webp`}, now()
            from public.memberships m
           where m.tenant_id = ${tenantId}::uuid and m.role = 'admin_tenant'
           limit 1
          returning id::text as id`;
        assetIds.push(asset?.id ?? '');
      }
      const [demoCover, labCover] = assetIds;
      for (const path of [`/v1/courses/${labCourse}`, `/v1/courses/categories/${labCategory}`]) {
        const foreignCover = await send('PATCH', path, tokens.labAdmin, HOSTS.lab, {
          coverAssetId: demoCover,
        });
        expect(foreignCover.status, path).toBe(400);
        expect(((await foreignCover.json()) as Envelope).error.details).toEqual({
          courses: 'cover_invalid',
        });
        const ownCover = await send('PATCH', path, tokens.labAdmin, HOSTS.lab, {
          coverAssetId: labCover,
        });
        expect(ownCover.status, path).toBe(200);
        expect(((await ownCover.json()) as { coverAssetId: string }).coverAssetId).toBe(labCover);
      }
      const foreignPhoto = await send(
        'PATCH',
        `/v1/courses/${labCourse}`,
        tokens.labAdmin,
        HOSTS.lab,
        {
          instructorPhotoAssetId: demoCover,
        },
      );
      expect(foreignPhoto.status).toBe(400);
      expect(((await foreignPhoto.json()) as Envelope).error.details).toEqual({
        courses: 'photo_invalid',
      });

      // ── 08.3-05: modules, lessons and materials ────────────────────────────────────────────────
      // | PATCH /v1/courses/modules/{moduleId}                 | the demo module from the lab admin: bare 404, the row unchanged |
      // | DELETE /v1/courses/modules/{moduleId}                | the demo module from the lab admin: bare 404, the row stays live |
      // | PUT /v1/courses/{courseId}/modules/order             | the demo course from the lab admin: bare 404 (decided before any set is read); the demo module id in the lab's OWN course: 409 order_stale — neither tells which |
      // | GET /v1/courses/lessons/{lessonId}                   | the demo lesson from the lab admin: bare 404 |
      // | PATCH /v1/courses/lessons/{lessonId}                 | the demo lesson from the lab admin: bare 404, the row unchanged |
      // | DELETE /v1/courses/lessons/{lessonId}                | the demo lesson from the lab admin: bare 404, the row stays live |
      // | PUT /v1/courses/modules/{moduleId}/lessons/order     | the demo module from the lab admin: bare 404; the demo lesson id in the lab's OWN module: 409 order_stale |
      // | PUT /v1/courses/lessons/{lessonId}/materials         | the demo lesson from the lab admin: bare 404; a demo ATTACHMENT in the lab's OWN lesson: bare 404, nothing written |
      // | GET …/lessons/{lessonId}/materials/{materialId}/url  | the demo material from the lab admin (under the demo lesson, and under the lab's own lesson): bare 404 |
      // | GET /v1/media/{assetId}                              | the demo lesson asset from the lab admin: bare 404 (the lab media routes resolve the id under the lab) |
      const demoLessonRes = await send(
        'POST',
        `/v1/courses/modules/${demoModule}/lessons`,
        tokens.demoAdmin,
        HOSTS.demo,
        { title },
      );
      expect(demoLessonRes.status).toBe(201);
      const demoLesson = ((await demoLessonRes.json()) as { id: string }).id;

      // Modules: edit, remove, reorder.
      const moduleBefore = await adminSql<{ title: string; deleted: boolean; position: number }[]>`
        select title, deleted_at is not null as deleted, position from public.course_modules
         where id = ${demoModule}::uuid`;
      await expectBare404(
        await send('PATCH', `/v1/courses/modules/${demoModule}`, tokens.labAdmin, HOSTS.lab, {
          title: `${title} edit`,
        }),
      );
      await expectBare404(
        await send('DELETE', `/v1/courses/modules/${demoModule}`, tokens.labAdmin, HOSTS.lab),
      );
      await expectBare404(
        await send('PUT', `/v1/courses/${demoCourse}/modules/order`, tokens.labAdmin, HOSTS.lab, {
          ids: [demoModule],
        }),
      );
      const staleModules = await send(
        'PUT',
        `/v1/courses/${labCourse}/modules/order`,
        tokens.labAdmin,
        HOSTS.lab,
        { ids: [demoModule] },
      );
      expect(staleModules.status).toBe(409);
      expect(((await staleModules.json()) as Envelope).error.details).toEqual({
        courses: 'order_stale',
      });
      const staleMixed = await send(
        'PUT',
        `/v1/courses/${labCourse}/modules/order`,
        tokens.labAdmin,
        HOSTS.lab,
        { ids: [labModule, demoModule] },
      );
      expect(staleMixed.status).toBe(409);
      expect(
        await adminSql<{ title: string; deleted: boolean; position: number }[]>`
          select title, deleted_at is not null as deleted, position from public.course_modules
           where id = ${demoModule}::uuid`,
      ).toEqual(moduleBefore);
      const ownModuleEdit = await send(
        'PATCH',
        `/v1/courses/modules/${labModule}`,
        tokens.labAdmin,
        HOSTS.lab,
        { title: `${title} edit` },
      );
      expect(ownModuleEdit.status).toBe(200);
      const ownModulesOrder = await send(
        'PUT',
        `/v1/courses/${labCourse}/modules/order`,
        tokens.labAdmin,
        HOSTS.lab,
        { ids: [labModule] },
      );
      expect(ownModulesOrder.status).toBe(200);
      expect(await ownModulesOrder.text()).not.toContain(demoModule);

      // Lessons: read, edit, remove, reorder.
      const lessonBefore = await adminSql<{ title: string; deleted: boolean; is_free: boolean }[]>`
        select title, deleted_at is not null as deleted, is_free from public.course_lessons
         where id = ${demoLesson}::uuid`;
      await expectBare404(
        await send('GET', `/v1/courses/lessons/${demoLesson}`, tokens.labAdmin, HOSTS.lab),
      );
      await expectBare404(
        await send('PATCH', `/v1/courses/lessons/${demoLesson}`, tokens.labAdmin, HOSTS.lab, {
          isFree: true,
        }),
      );
      await expectBare404(
        await send('DELETE', `/v1/courses/lessons/${demoLesson}`, tokens.labAdmin, HOSTS.lab),
      );
      await expectBare404(
        await send(
          'PUT',
          `/v1/courses/modules/${demoModule}/lessons/order`,
          tokens.labAdmin,
          HOSTS.lab,
          { ids: [demoLesson] },
        ),
      );
      const staleLessons = await send(
        'PUT',
        `/v1/courses/modules/${labModule}/lessons/order`,
        tokens.labAdmin,
        HOSTS.lab,
        { ids: [demoLesson] },
      );
      expect(staleLessons.status).toBe(409);
      expect(((await staleLessons.json()) as Envelope).error.details).toEqual({
        courses: 'order_stale',
      });
      expect(
        await adminSql<{ title: string; deleted: boolean; is_free: boolean }[]>`
          select title, deleted_at is not null as deleted, is_free from public.course_lessons
           where id = ${demoLesson}::uuid`,
      ).toEqual(lessonBefore);
      const ownLessonRead = await send(
        'GET',
        `/v1/courses/lessons/${labLesson}`,
        tokens.labAdmin,
        HOSTS.lab,
      );
      expect(ownLessonRead.status).toBe(200);
      const ownLessonReadText = await ownLessonRead.text();
      expect(ownLessonReadText).toContain(labLesson);
      expect(ownLessonReadText).not.toContain(demoCourse);
      expect(ownLessonReadText).not.toContain(demoLesson);
      const ownLessonEdit = await send(
        'PATCH',
        `/v1/courses/lessons/${labLesson}`,
        tokens.labAdmin,
        HOSTS.lab,
        { isFree: true },
      );
      expect(ownLessonEdit.status).toBe(200);
      const ownLessonsOrder = await send(
        'PUT',
        `/v1/courses/modules/${labModule}/lessons/order`,
        tokens.labAdmin,
        HOSTS.lab,
        { ids: [labLesson] },
      );
      expect(ownLessonsOrder.status).toBe(200);

      // Materials (T-08.3-02, T-08.3-06): a demo attachment is a seeded ready row; the lab's is a
      // real upload through the broker so its object exists for the signed open.
      const [demoAttachmentRow] = await adminSql<{ id: string }[]>`
        insert into public.media_assets
          (tenant_id, owner_user_id, kind, purpose, status, provider, mime, bytes, filename, ready_at)
        select ${tenantIds.demo}::uuid, m.user_id, 'file', 'attachment', 'ready', 'supabase',
               'application/pdf', 64, ${`${title}.pdf`}, now()
          from public.memberships m
         where m.tenant_id = ${tenantIds.demo}::uuid and m.role = 'admin_tenant'
         limit 1
        returning id::text as id`;
      const demoAttachment = demoAttachmentRow?.id ?? '';
      assetIds.push(demoAttachment);
      const pdfBytes = Buffer.from('%PDF-1.7\n1 0 obj << >> endobj\n%%EOF\n');
      const labStart = await send('POST', '/v1/media/uploads', tokens.labAdmin, HOSTS.lab, {
        kind: 'file',
        purpose: 'attachment',
        mime: 'application/pdf',
        size: pdfBytes.length,
        filename: `${title}.pdf`,
      });
      expect(labStart.status).toBe(201);
      const labUpload = (await labStart.json()) as { assetId: string; signedUrl: string };
      assetIds.push(labUpload.assetId);
      const labPut = await fetch(labUpload.signedUrl, {
        method: 'PUT',
        body: new Uint8Array(pdfBytes),
        headers: { 'content-type': 'application/pdf', 'x-upsert': 'false' },
      });
      expect(labPut.ok).toBe(true);
      const labComplete = await send(
        'POST',
        `/v1/media/uploads/${labUpload.assetId}/complete`,
        tokens.labAdmin,
        HOSTS.lab,
      );
      expect(labComplete.status).toBe(200);

      // The demo admin attaches its own material (the row the lab must not open).
      const demoMaterials = await send(
        'PUT',
        `/v1/courses/lessons/${demoLesson}/materials`,
        tokens.demoAdmin,
        HOSTS.demo,
        { assetIds: [demoAttachment] },
      );
      expect(demoMaterials.status).toBe(200);
      const demoMaterial = ((await demoMaterials.json()) as { materials: { id: string }[] })
        .materials[0]?.id;
      expect(demoMaterial).toBeDefined();
      // The lab admin: the demo lesson is the bare 404; a demo attachment in its OWN lesson is the
      // bare 404 with nothing written; its own attachment attaches.
      await expectBare404(
        await send(
          'PUT',
          `/v1/courses/lessons/${demoLesson}/materials`,
          tokens.labAdmin,
          HOSTS.lab,
          { assetIds: [] },
        ),
      );
      await expectBare404(
        await send(
          'PUT',
          `/v1/courses/lessons/${labLesson}/materials`,
          tokens.labAdmin,
          HOSTS.lab,
          { assetIds: [demoAttachment] },
        ),
      );
      await expectBare404(
        await send(
          'PUT',
          `/v1/courses/lessons/${labLesson}/materials`,
          tokens.labAdmin,
          HOSTS.lab,
          { assetIds: [labUpload.assetId, demoAttachment] },
        ),
      );
      const [labMaterialCount] = await adminSql<{ n: number }[]>`
        select count(*)::int as n from public.course_lesson_materials
         where lesson_id = ${labLesson}::uuid`;
      expect(labMaterialCount?.n).toBe(0);
      const [demoMaterialCount] = await adminSql<{ n: number }[]>`
        select count(*)::int as n from public.course_lesson_materials
         where lesson_id = ${demoLesson}::uuid`;
      expect(demoMaterialCount?.n).toBe(1);
      const ownMaterials = await send(
        'PUT',
        `/v1/courses/lessons/${labLesson}/materials`,
        tokens.labAdmin,
        HOSTS.lab,
        { assetIds: [labUpload.assetId] },
      );
      expect(ownMaterials.status).toBe(200);
      const ownMaterialsText = await ownMaterials.text();
      expect(ownMaterialsText).not.toContain(demoAttachment);
      const labMaterial = (JSON.parse(ownMaterialsText) as { materials: { id: string }[] })
        .materials[0]?.id;
      expect(labMaterial).toBeDefined();
      // The signed open: the demo material under its lesson, and under the lab's own lesson, is the
      // bare 404 from the lab admin; the lab's own material opens with no-store.
      await expectBare404(
        await send(
          'GET',
          `/v1/courses/lessons/${demoLesson}/materials/${demoMaterial}/url`,
          tokens.labAdmin,
          HOSTS.lab,
        ),
      );
      await expectBare404(
        await send(
          'GET',
          `/v1/courses/lessons/${labLesson}/materials/${demoMaterial}/url`,
          tokens.labAdmin,
          HOSTS.lab,
        ),
      );
      const ownUrl = await send(
        'GET',
        `/v1/courses/lessons/${labLesson}/materials/${labMaterial}/url`,
        tokens.labAdmin,
        HOSTS.lab,
      );
      expect(ownUrl.status).toBe(200);
      expect(ownUrl.headers.get('cache-control')).toBe('no-store');
      const ownUrlBody = (await ownUrl.json()) as { url: string };
      expect(ownUrlBody.url).toContain('token=');
      expect(ownUrlBody.url).toContain(`/${tenantIds.lab}/media/${labUpload.assetId}/original`);
      expect(ownUrlBody.url).not.toContain(tenantIds.demo);
      // The demo lesson asset from the lab media routes: the id resolves under the lab, nothing exists.
      await expectBare404(
        await send('GET', `/v1/media/${demoLessonAsset}`, tokens.labAdmin, HOSTS.lab),
      );
      await expectBare404(
        await send('GET', `/v1/media/${demoAttachment}`, tokens.labAdmin, HOSTS.lab),
      );

      // ── 08.3-10: tracks (D-415, COURSE-10) ─────────────────────────────────────────────────────
      // | GET /v1/courses/tracks                       | the lab admin's list never names a demo track                        |
      // | POST /v1/courses/tracks                      | a demo cover on the lab's track: 400 cover_invalid by name           |
      // | GET /v1/courses/tracks/{trackId}             | the demo track id from the lab admin: bare 404                       |
      // | PATCH /v1/courses/tracks/{trackId}           | the demo track id from the lab admin: bare 404, the row unchanged    |
      // | PUT /v1/courses/tracks/{trackId}/status      | archiving the demo track from the lab admin: bare 404, still active  |
      // | PUT /v1/courses/tracks/{trackId}/order       | the demo track id from the lab admin: bare 404 (decided first); a PUBLISHED demo course in the lab's OWN track: 400 course_invalid, nothing written |
      const publishedDemoRes = await send('POST', '/v1/courses', tokens.demoAdmin, HOSTS.demo, {
        ...courseBody,
        title: `${title} trilha`,
      });
      expect(publishedDemoRes.status).toBe(201);
      const publishedDemo = ((await publishedDemoRes.json()) as { id: string }).id;
      courseIds.push(publishedDemo);
      // A course with no lesson publishes at once (P12 (4)); the lab's own published course is
      // the positive control of the link.
      expect(
        (
          await send('PUT', `/v1/courses/${publishedDemo}/status`, tokens.demoAdmin, HOSTS.demo, {
            status: 'published',
          })
        ).status,
      ).toBe(200);
      const publishedLabRes = await send('POST', '/v1/courses', tokens.labAdmin, HOSTS.lab, {
        ...courseBody,
        title: `${title} trilha`,
      });
      expect(publishedLabRes.status).toBe(201);
      const publishedLab = ((await publishedLabRes.json()) as { id: string }).id;
      courseIds.push(publishedLab);
      expect(
        (
          await send('PUT', `/v1/courses/${publishedLab}/status`, tokens.labAdmin, HOSTS.lab, {
            status: 'published',
          })
        ).status,
      ).toBe(200);

      const demoTrackRes = await send('POST', '/v1/courses/tracks', tokens.demoAdmin, HOSTS.demo, {
        title,
      });
      expect(demoTrackRes.status).toBe(201);
      const demoTrack = ((await demoTrackRes.json()) as { id: string }).id;
      trackIds.push(demoTrack);
      const labTrackRes = await send('POST', '/v1/courses/tracks', tokens.labAdmin, HOSTS.lab, {
        title,
      });
      expect(labTrackRes.status).toBe(201);
      const labTrackText = await labTrackRes.text();
      const labTrack = (JSON.parse(labTrackText) as { id: string }).id;
      trackIds.push(labTrack);
      expect(labTrackText).not.toContain(demoTrack);
      // The demo track gets its published course (the demo positive control).
      const demoLinked = await send(
        'PUT',
        `/v1/courses/tracks/${demoTrack}/order`,
        tokens.demoAdmin,
        HOSTS.demo,
        { ids: [publishedDemo] },
      );
      expect(demoLinked.status).toBe(200);
      expect(((await demoLinked.json()) as { courseCount: number }).courseCount).toBe(1);

      // The lab's list never names a demo track; the lab's own track is in it.
      for (const filter of ['active', 'archived']) {
        const labTracks = await send(
          'GET',
          `/v1/courses/tracks?filter=${filter}&limit=50`,
          tokens.labAdmin,
          HOSTS.lab,
        );
        expect(labTracks.status).toBe(200);
        const text = await labTracks.text();
        expect(text).not.toContain(demoTrack);
        expect(text).not.toContain(publishedDemo);
        if (filter === 'active') expect(text).toContain(labTrack);
      }
      // Read, edit, archive and order the demo track from the lab admin: ONE bare 404 each, the
      // demo row and its link untouched.
      const trackBefore = await adminSql<{ title: string; status: string; updated_at: string }[]>`
        select title, status, updated_at::text as updated_at from public.course_tracks
         where id = ${demoTrack}::uuid`;
      const linkBefore = await adminSql<{ course_id: string; position: number }[]>`
        select course_id::text as course_id, position from public.course_track_courses
         where track_id = ${demoTrack}::uuid`;
      await expectBare404(
        await send('GET', `/v1/courses/tracks/${demoTrack}`, tokens.labAdmin, HOSTS.lab),
      );
      await expectBare404(
        await send('PATCH', `/v1/courses/tracks/${demoTrack}`, tokens.labAdmin, HOSTS.lab, {
          title: 'tomada',
        }),
      );
      await expectBare404(
        await send('PUT', `/v1/courses/tracks/${demoTrack}/status`, tokens.labAdmin, HOSTS.lab, {
          status: 'archived',
        }),
      );
      await expectBare404(
        await send('PUT', `/v1/courses/tracks/${demoTrack}/order`, tokens.labAdmin, HOSTS.lab, {
          ids: [],
        }),
      );
      await expectBare404(
        await send('PUT', `/v1/courses/tracks/${demoTrack}/order`, tokens.labAdmin, HOSTS.lab, {
          ids: [publishedLab],
        }),
      );
      expect(
        await adminSql<{ title: string; status: string; updated_at: string }[]>`
          select title, status, updated_at::text as updated_at from public.course_tracks
           where id = ${demoTrack}::uuid`,
      ).toEqual(trackBefore);
      expect(
        await adminSql<{ course_id: string; position: number }[]>`
          select course_id::text as course_id, position from public.course_track_courses
           where track_id = ${demoTrack}::uuid`,
      ).toEqual(linkBefore);
      // The published demo course in the lab's OWN track (T-08.3-02): refused by NAME, the same code
      // a draft of the lab's own would get, nothing written; alone and beside the lab's own course.
      for (const ids of [[publishedDemo], [publishedLab, publishedDemo]]) {
        const foreignLink = await send(
          'PUT',
          `/v1/courses/tracks/${labTrack}/order`,
          tokens.labAdmin,
          HOSTS.lab,
          { ids },
        );
        expect(foreignLink.status).toBe(400);
        expect(((await foreignLink.json()) as Envelope).error.details).toEqual({
          courses: 'course_invalid',
        });
      }
      expect(
        (
          await adminSql<{ n: number }[]>`
            select count(*)::int as n from public.course_track_courses
             where track_id = ${labTrack}::uuid`
        )[0]?.n,
      ).toBe(0);
      // The demo cover (seeded above) on the lab's track: 400 cover_invalid by name, on create and on edit.
      const coverCreate = await send('POST', '/v1/courses/tracks', tokens.labAdmin, HOSTS.lab, {
        title,
        coverAssetId: demoCover,
      });
      expect(coverCreate.status).toBe(400);
      expect(((await coverCreate.json()) as Envelope).error.details).toEqual({
        courses: 'cover_invalid',
      });
      const coverPatch = await send(
        'PATCH',
        `/v1/courses/tracks/${labTrack}`,
        tokens.labAdmin,
        HOSTS.lab,
        { coverAssetId: demoCover },
      );
      expect(coverPatch.status).toBe(400);
      expect(((await coverPatch.json()) as Envelope).error.details).toEqual({
        courses: 'cover_invalid',
      });
      // The lab positive control: its own published course links, reads back with its status,
      // edits and archives on its own host — and the answers never name a demo id.
      const ownLink = await send(
        'PUT',
        `/v1/courses/tracks/${labTrack}/order`,
        tokens.labAdmin,
        HOSTS.lab,
        { ids: [publishedLab] },
      );
      expect(ownLink.status).toBe(200);
      const ownLinkText = await ownLink.text();
      expect(ownLinkText).toContain(publishedLab);
      expect(ownLinkText).not.toContain(publishedDemo);
      expect(ownLinkText).not.toContain(demoTrack);
      const ownTrackRead = await send(
        'GET',
        `/v1/courses/tracks/${labTrack}`,
        tokens.labAdmin,
        HOSTS.lab,
      );
      expect(ownTrackRead.status).toBe(200);
      const ownTrack = (await ownTrackRead.json()) as {
        courses: { id: string; status: string }[];
        courseCount: number;
      };
      expect(ownTrack.courses.map((c) => [c.id, c.status])).toEqual([[publishedLab, 'published']]);
      expect(ownTrack.courseCount).toBe(1);
      expect(
        (
          await send('PATCH', `/v1/courses/tracks/${labTrack}`, tokens.labAdmin, HOSTS.lab, {
            audience: 'Para quem está começando',
          })
        ).status,
      ).toBe(200);
      const ownArchive = await send(
        'PUT',
        `/v1/courses/tracks/${labTrack}/status`,
        tokens.labAdmin,
        HOSTS.lab,
        { status: 'archived' },
      );
      expect(ownArchive.status).toBe(200);
      expect(((await ownArchive.json()) as { status: string }).status).toBe('archived');

      // ── 08.3-11: lives (D-416, COURSE-11) ──────────────────────────────────────────────────────
      // | GET /v1/courses/lives                        | the lab admin's agenda never names a demo live, in either bucket     |
      // | POST /v1/courses/lives                       | the old product link key on the lab's live: 400, no row (08.4, D-418); a demo cover: 400 cover_invalid |
      // | GET /v1/courses/lives/{liveId}               | the demo live id from the lab admin: bare 404                        |
      // | PATCH /v1/courses/lives/{liveId}             | the demo live id from the lab admin: bare 404, the row unchanged; the old product link key on the lab's OWN live: 400, no link row (08.4); a demo LESSON (replay) in it: 400 by name, nothing written |
      // | POST /v1/courses/lives/{liveId}/cancel       | cancelling the demo live from the lab admin: bare 404, still scheduled |
      // | GET /v1/courses/lessons                      | the lab admin's picker never names a demo lesson or course          |
      const liveBody = {
        title,
        startsAt: new Date(Date.now() + 86_400_000).toISOString(),
        durationMin: 60,
        externalUrl: 'https://youtu.be/isolamento',
      };
      const demoLiveRes = await send(
        'POST',
        '/v1/courses/lives',
        tokens.demoAdmin,
        HOSTS.demo,
        liveBody,
      );
      expect(demoLiveRes.status).toBe(201);
      const demoLive = ((await demoLiveRes.json()) as { id: string }).id;
      liveIds.push(demoLive);
      // The lab's own live has ENDED, so a replay is settable on it (the positive control below).
      const labLiveRes = await send('POST', '/v1/courses/lives', tokens.labAdmin, HOSTS.lab, {
        ...liveBody,
        startsAt: new Date(Date.now() - 3 * 3_600_000).toISOString(),
      });
      expect(labLiveRes.status).toBe(201);
      const labLiveText = await labLiveRes.text();
      const labLive = (JSON.parse(labLiveText) as { id: string; status: string }).id;
      liveIds.push(labLive);
      expect(labLiveText).not.toContain(demoLive);
      expect((JSON.parse(labLiveText) as { status: string }).status).toBe('recorded');
      // The lab's agenda never names a demo live (either bucket); its own live is under past.
      for (const filter of ['upcoming', 'past']) {
        const labLives = await send(
          'GET',
          `/v1/courses/lives?filter=${filter}&limit=50`,
          tokens.labAdmin,
          HOSTS.lab,
        );
        expect(labLives.status).toBe(200);
        const text = await labLives.text();
        expect(text).not.toContain(demoLive);
        if (filter === 'past') expect(text).toContain(labLive);
      }
      // Read, edit and cancel the demo live from the lab admin: ONE bare 404 each, the row untouched.
      const liveBefore = await adminSql<
        { title: string; cancelled_at: string | null; updated_at: string }[]
      >`
        select title, cancelled_at::text as cancelled_at, updated_at::text as updated_at
          from public.course_lives where id = ${demoLive}::uuid`;
      await expectBare404(
        await send('GET', `/v1/courses/lives/${demoLive}`, tokens.labAdmin, HOSTS.lab),
      );
      await expectBare404(
        await send('PATCH', `/v1/courses/lives/${demoLive}`, tokens.labAdmin, HOSTS.lab, {
          title: 'tomada',
        }),
      );
      await expectBare404(
        await send('POST', `/v1/courses/lives/${demoLive}/cancel`, tokens.labAdmin, HOSTS.lab),
      );
      expect(
        await adminSql<{ title: string; cancelled_at: string | null; updated_at: string }[]>`
          select title, cancelled_at::text as cancelled_at, updated_at::text as updated_at
            from public.course_lives where id = ${demoLive}::uuid`,
      ).toEqual(liveBefore);
      // The old product link key on the lab's OWN live (08.4, D-418): 400 on create (no row) and on
      // edit (no link row); the demo cover: 400 cover_invalid.
      const [livesBefore] = await adminSql<{ n: number }[]>`
        select count(*)::int as n from public.course_lives where tenant_id = ${tenantIds.lab}::uuid`;
      const foreignGateCreate = await send(
        'POST',
        '/v1/courses/lives',
        tokens.labAdmin,
        HOSTS.lab,
        { ...liveBody, [STALE_LINK_KEY]: [labProduct, demoProduct] },
      );
      expect(foreignGateCreate.status).toBe(400);
      expect(((await foreignGateCreate.json()) as Envelope).error.code).toBe('VALIDATION_FAILED');
      expect(
        (
          await adminSql<{ n: number }[]>`
            select count(*)::int as n from public.course_lives where tenant_id = ${tenantIds.lab}::uuid`
        )[0]?.n,
      ).toBe(livesBefore?.n);
      const foreignGatePatch = await send(
        'PATCH',
        `/v1/courses/lives/${labLive}`,
        tokens.labAdmin,
        HOSTS.lab,
        { [STALE_LINK_KEY]: [labProduct] },
      );
      expect(foreignGatePatch.status).toBe(400);
      expect(((await foreignGatePatch.json()) as Envelope).error.details).toEqual({
        courses: 'patch_empty',
      });
      const foreignCover = await send('POST', '/v1/courses/lives', tokens.labAdmin, HOSTS.lab, {
        ...liveBody,
        coverAssetId: demoCover,
      });
      expect(foreignCover.status).toBe(400);
      expect(((await foreignCover.json()) as Envelope).error.details).toEqual({
        courses: 'cover_invalid',
      });
      // The demo lesson as the lab's replay (T-08.3-02): 400 lesson_invalid by NAME — the same code
      // an unknown id gets, never a 404 that would confirm the lesson exists; nothing written.
      for (const replayLessonId of [demoLesson, crypto.randomUUID()]) {
        const foreignReplay = await send(
          'PATCH',
          `/v1/courses/lives/${labLive}`,
          tokens.labAdmin,
          HOSTS.lab,
          { replayLessonId },
        );
        expect(foreignReplay.status).toBe(400);
        expect(((await foreignReplay.json()) as Envelope).error.details).toEqual({
          courses: 'lesson_invalid',
        });
      }
      expect(
        (
          await adminSql<{ replay_lesson_id: string | null; n: number }[]>`
            select v.replay_lesson_id::text as replay_lesson_id,
                   (select count(*)::int from public.store_product_lives where live_id = v.id) as n
              from public.course_lives v where v.id = ${labLive}::uuid`
        )[0],
      ).toEqual({ replay_lesson_id: null, n: 0 });
      // The lab's picker never names a demo lesson or course; its own lesson is in it.
      const labPicker = await send('GET', '/v1/courses/lessons', tokens.labAdmin, HOSTS.lab);
      expect(labPicker.status).toBe(200);
      const labPickerText = await labPicker.text();
      expect(labPickerText).not.toContain(demoLesson);
      expect(labPickerText).not.toContain(demoCourse);
      expect(labPickerText).toContain(labLesson);
      // The lab positive control: its own lesson replays, it cancels — and the answers never name a
      // demo id (its own product links through the product route, in the 08.4 sweep).
      const ownLive = await send(
        'PATCH',
        `/v1/courses/lives/${labLive}`,
        tokens.labAdmin,
        HOSTS.lab,
        { replayLessonId: labLesson },
      );
      expect(ownLive.status).toBe(200);
      const ownLiveText = await ownLive.text();
      expect(ownLiveText).toContain(labLesson);
      expect(ownLiveText).not.toContain(demoProduct);
      expect(ownLiveText).not.toContain(demoLesson);
      expect(ownLiveText).not.toContain(demoLive);
      const ownCancel = await send(
        'POST',
        `/v1/courses/lives/${labLive}/cancel`,
        tokens.labAdmin,
        HOSTS.lab,
      );
      expect(ownCancel.status).toBe(200);
      expect(((await ownCancel.json()) as { status: string }).status).toBe('cancelled');
      // The demo live is still scheduled, never linked to a lab product and unreplayed.
      const demoLiveRead = await send(
        'GET',
        `/v1/courses/lives/${demoLive}`,
        tokens.demoAdmin,
        HOSTS.demo,
      );
      expect(demoLiveRead.status).toBe(200);
      const demoLiveText = await demoLiveRead.text();
      expect((JSON.parse(demoLiveText) as { status: string }).status).toBe('scheduled');
      expect(demoLiveText).not.toContain(labProduct);
      expect(demoLiveText).not.toContain(labLesson);

      // Every route: a demo session on the lab host is refused before any courses code runs.
      for (const [method, path, body] of [
        ['POST', '/v1/courses', courseBody],
        ['GET', '/v1/courses', undefined],
        ['GET', `/v1/courses/${labCourse}`, undefined],
        ['PATCH', `/v1/courses/${labCourse}`, { title }],
        ['POST', `/v1/courses/${labCourse}/modules`, { title }],
        ['POST', `/v1/courses/modules/${labModule}/lessons`, { title }],
        ['PUT', `/v1/courses/${labCourse}/status`, { status: 'draft' }],
        ['GET', '/v1/courses/categories', undefined],
        ['POST', '/v1/courses/categories', { name: title }],
        ['PATCH', `/v1/courses/categories/${labCategory}`, { name: title }],
        ['DELETE', `/v1/courses/categories/${labCategory}`, undefined],
        ['PATCH', `/v1/courses/modules/${labModule}`, { title }],
        ['DELETE', `/v1/courses/modules/${labModule}`, undefined],
        ['PUT', `/v1/courses/${labCourse}/modules/order`, { ids: [labModule] }],
        ['GET', `/v1/courses/lessons/${labLesson}`, undefined],
        ['PATCH', `/v1/courses/lessons/${labLesson}`, { isFree: false }],
        ['DELETE', `/v1/courses/lessons/${labLesson}`, undefined],
        ['PUT', `/v1/courses/modules/${labModule}/lessons/order`, { ids: [labLesson] }],
        ['PUT', `/v1/courses/lessons/${labLesson}/materials`, { assetIds: [] }],
        ['GET', `/v1/courses/lessons/${labLesson}/materials/${labMaterial}/url`, undefined],
        ['GET', '/v1/courses/tracks', undefined],
        ['POST', '/v1/courses/tracks', { title }],
        ['GET', `/v1/courses/tracks/${labTrack}`, undefined],
        ['PATCH', `/v1/courses/tracks/${labTrack}`, { title }],
        ['PUT', `/v1/courses/tracks/${labTrack}/status`, { status: 'active' }],
        ['PUT', `/v1/courses/tracks/${labTrack}/order`, { ids: [] }],
        ['GET', '/v1/courses/lives', undefined],
        ['POST', '/v1/courses/lives', liveBody],
        ['GET', `/v1/courses/lives/${labLive}`, undefined],
        ['PATCH', `/v1/courses/lives/${labLive}`, { title }],
        ['POST', `/v1/courses/lives/${labLive}/cancel`, undefined],
        ['GET', '/v1/courses/lessons', undefined],
      ] as const) {
        const res = await send(method, path, tokens.demoAdmin, HOSTS.lab, body);
        expect(res.status, `${method} ${path}`).toBe(403);
        expect(await code(res)).toBe('TENANT_HOST_MISMATCH');
      }
    } finally {
      if (liveIds.length > 0) {
        // The store link rows cascade with their live; a replay points at a lesson WITHOUT a cascade,
        // so lives go before the courses.
        await adminSql`delete from public.course_lives where id = any(${liveIds}::uuid[])`;
      }
      if (trackIds.length > 0) {
        // The link rows cascade with their track.
        await adminSql`delete from public.course_tracks where id = any(${trackIds}::uuid[])`;
      }
      if (courseIds.length > 0) {
        // Modules, lessons and store link rows cascade with their course.
        await adminSql`delete from public.courses where id = any(${courseIds}::uuid[])`;
      }
      if (categoryIds.length > 0) {
        await adminSql`delete from public.course_categories where id = any(${categoryIds}::uuid[])`;
      }
      if (productIds.length > 0) {
        await adminSql`delete from public.store_products where id = any(${productIds}::uuid[])`;
      }
      if (assetIds.length > 0) {
        await adminSql`delete from public.media_assets where id = any(${assetIds}::uuid[])`;
      }
      if (demoLessonAsset) {
        await adminSql`delete from public.media_assets where id = ${demoLessonAsset}::uuid`;
      }
      await restoreLab();
      await restoreDemo();
    }
  });

  it('phase 08.4 sweep: product course and live links — a rede-lab admin cannot link a rede-demo course or live to its own product, cannot edit a rede-demo product, and a rede-demo session on the lab host is refused, each beside its positive control (08.4-03, STORE-22, SC 3)', async () => {
    // | Route                                          | Negative asserted here                                    |
    // |------------------------------------------------|-----------------------------------------------------------|
    // | PATCH /v1/store/products/{productId}           | a demo course / live id in the lab's OWN product: 400 course_invalid / live_invalid, no row; the demo product from the lab admin: bare 404, no row (08.4, D-418) |
    // | POST /v1/store/products                        | a demo course id in a new lab product: 400 course_invalid, no product |
    // | every route                                    | a demo session on the lab host: 403 TENANT_HOST_MISMATCH  |
    //
    // No route was added in 08.4: the inventory keeps pointing these routes at the 08.2 sweep. Both
    // seed tenants get `store` and `courses` ON for the case and their rows go back in `finally`.
    // The pgTAP side lives in `supabase/tests/020-tenant-isolation.sql` (store link tables).
    const name = `st-iso84-${RUN}`;
    const restores = [
      await withModuleEnabled('demo', 'store'),
      await withModuleEnabled('lab', 'store'),
      await withModuleEnabled('demo', 'courses'),
      await withModuleEnabled('lab', 'courses'),
    ];
    const productIds: string[] = [];
    const courseIds: string[] = [];
    const liveIds: string[] = [];
    const send = (method: string, path: string, token: string, host: string, body?: object) =>
      api.request(path, {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          [TENANT_HOST_HEADER]: host,
          ...(body ? { 'content-type': 'application/json' } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    const created = async (res: Response | Promise<Response>, into: string[]) => {
      const answer = await res;
      expect(answer.status).toBe(201);
      const id = ((await answer.json()) as { id: string }).id;
      into.push(id);
      return id;
    };
    const liveBody = {
      title: name,
      startsAt: new Date(Date.now() + 86_400_000).toISOString(),
      durationMin: 60,
      externalUrl: 'https://youtu.be/isolamento-084',
    };
    const linkRows = async (productId: string) =>
      adminSql<{ kind: string; id: string }[]>`
        select 'course' as kind, course_id::text as id from public.store_product_courses
         where product_id = ${productId}::uuid
        union all
        select 'live' as kind, live_id::text as id from public.store_product_lives
         where product_id = ${productId}::uuid
        order by kind, id`;
    try {
      // Fixtures: each tenant's own product, course and live, created by its own admin on its host.
      const demoProduct = await created(
        send('POST', '/v1/store/products', tokens.demoAdmin, HOSTS.demo, { name, priceCents: 990 }),
        productIds,
      );
      const labProduct = await created(
        send('POST', '/v1/store/products', tokens.labAdmin, HOSTS.lab, { name, priceCents: 990 }),
        productIds,
      );
      const courseBody = { title: name, instructorName: 'Instrutora' };
      const demoCourse = await created(
        send('POST', '/v1/courses', tokens.demoAdmin, HOSTS.demo, courseBody),
        courseIds,
      );
      const labCourse = await created(
        send('POST', '/v1/courses', tokens.labAdmin, HOSTS.lab, courseBody),
        courseIds,
      );
      const demoLive = await created(
        send('POST', '/v1/courses/lives', tokens.demoAdmin, HOSTS.demo, liveBody),
        liveIds,
      );
      const labLive = await created(
        send('POST', '/v1/courses/lives', tokens.labAdmin, HOSTS.lab, liveBody),
        liveIds,
      );

      // Positive control: the lab admin links its OWN course and live to its OWN product.
      const own = await send(
        'PATCH',
        `/v1/store/products/${labProduct}`,
        tokens.labAdmin,
        HOSTS.lab,
        {
          courseIds: [labCourse],
          liveIds: [labLive],
        },
      );
      expect(own.status).toBe(200);
      const ownText = await own.text();
      expect(ownText).toContain(labCourse);
      expect(ownText).toContain(labLive);
      expect(ownText).not.toContain(demoCourse);
      expect(ownText).not.toContain(demoLive);
      const labRows = await linkRows(labProduct);
      expect(labRows).toEqual([
        { kind: 'course', id: labCourse },
        { kind: 'live', id: labLive },
      ]);

      // Negatives: a demo course or live in the lab's own product is 400 by NAME (the code an unknown
      // id gets), the lab product's rows unchanged, and no row anywhere names the demo ids.
      for (const [body, issue] of [
        [{ courseIds: [labCourse, demoCourse] }, 'course_invalid'],
        [{ liveIds: [labLive, demoLive] }, 'live_invalid'],
      ] as const) {
        const refused = await send(
          'PATCH',
          `/v1/store/products/${labProduct}`,
          tokens.labAdmin,
          HOSTS.lab,
          body,
        );
        expect(refused.status).toBe(400);
        expect(((await refused.json()) as Envelope).error.details).toEqual({ store: issue });
        expect(await linkRows(labProduct)).toEqual(labRows);
      }
      const refusedCreate = await send('POST', '/v1/store/products', tokens.labAdmin, HOSTS.lab, {
        name: `${name} recusado`,
        priceCents: 990,
        courseIds: [demoCourse],
      });
      expect(refusedCreate.status).toBe(400);
      expect(((await refusedCreate.json()) as Envelope).error.details).toEqual({
        store: 'course_invalid',
      });
      const [refusedProducts] = await adminSql<{ n: number }[]>`
        select count(*)::int as n from public.store_products where name = ${`${name} recusado`}`;
      expect(refusedProducts?.n).toBe(0);

      // The lab admin editing the DEMO product (even with its own ids): the bare 404, no row.
      const foreignEdit = await send(
        'PATCH',
        `/v1/store/products/${demoProduct}`,
        tokens.labAdmin,
        HOSTS.lab,
        { courseIds: [labCourse], liveIds: [labLive] },
      );
      expect(foreignEdit.status).toBe(404);
      const foreignBody = (await foreignEdit.json()) as Envelope;
      expect(foreignBody.error.code).toBe('NOT_FOUND');
      expect(foreignBody.error).not.toHaveProperty('details');
      expect(await linkRows(demoProduct)).toEqual([]);
      const [demoNamed] = await adminSql<{ n: number }[]>`
        select (select count(*)::int from public.store_product_courses
                 where course_id = ${demoCourse}::uuid)
             + (select count(*)::int from public.store_product_lives
                 where live_id = ${demoLive}::uuid) as n`;
      expect(demoNamed?.n).toBe(0);

      // The demo positive control on its own host: the demo admin links its own course and live.
      const demoOwn = await send(
        'PATCH',
        `/v1/store/products/${demoProduct}`,
        tokens.demoAdmin,
        HOSTS.demo,
        { courseIds: [demoCourse], liveIds: [demoLive] },
      );
      expect(demoOwn.status).toBe(200);
      const demoOwnText = await demoOwn.text();
      expect(demoOwnText).not.toContain(labCourse);
      expect(demoOwnText).not.toContain(labLive);

      // A demo session on the lab host is refused before any store code runs.
      for (const [method, path, body] of [
        ['PATCH', `/v1/store/products/${labProduct}`, { courseIds: [labCourse] }],
        ['PATCH', `/v1/store/products/${labProduct}`, { liveIds: [labLive] }],
        ['POST', '/v1/store/products', { name, priceCents: 990, courseIds: [labCourse] }],
        ['GET', `/v1/store/products/${labProduct}`, undefined],
      ] as const) {
        const res = await send(method, path, tokens.demoAdmin, HOSTS.lab, body);
        expect(res.status, `${method} ${path}`).toBe(403);
        expect(await code(res)).toBe('TENANT_HOST_MISMATCH');
      }
      expect(await linkRows(labProduct)).toEqual(labRows);
    } finally {
      // The link rows cascade with either side.
      if (liveIds.length > 0) {
        await adminSql`delete from public.course_lives where id = any(${liveIds}::uuid[])`;
      }
      if (courseIds.length > 0) {
        await adminSql`delete from public.courses where id = any(${courseIds}::uuid[])`;
      }
      if (productIds.length > 0) {
        await adminSql`delete from public.store_products where id = any(${productIds}::uuid[])`;
      }
      for (const restore of restores.reverse()) await restore();
    }
  });

  it('phase 08.5 sweep: courses learn — a rede-lab member gets the bare 404 for a rede-demo course, lesson, progress write, material URL and live, and lists none of rede-demo’s courses or lives; a rede-demo session on the lab host is refused; each beside the rede-demo member own read, write, URL, catalogue, agenda and live (08.5-01, 08.5-03, 08.5-04, COURSE-26)', async () => {
    // | Route                                                       | Negative asserted here                                       |
    // |-------------------------------------------------------------|--------------------------------------------------------------|
    // | GET /v1/courses/learn/courses/{courseId}                    | a demo course id from a lab member (courses ON in lab): bare 404 NOT_FOUND, no title |
    // | GET /v1/courses/learn/lessons/{lessonId}                    | a demo free and paid lesson id from a lab member: bare 404 NOT_FOUND, no title |
    // | PUT /v1/courses/learn/lessons/{lessonId}/progress           | a demo free and paid lesson id from a lab member: bare 404, zero progress rows written (EP-37) |
    // | GET /v1/courses/learn/lessons/{lessonId}/materials/{id}/url | a demo lesson and material id from a lab member: bare 404, no URL (EP-37) |
    // | GET /v1/courses/learn/courses                               | the lab member's catalogue lists no demo course id, no demo title (08.5-04) |
    // | GET /v1/courses/learn/lives                                 | the lab member's agenda lists no demo live id, no demo title (08.5-04) |
    // | GET /v1/courses/learn/lives/{liveId}                        | a demo live id (inside its join window) from a lab member: bare 404, no joinUrl, no link (08.5-04) |
    // | all seven                                                   | a demo session on the lab host: 403 TENANT_HOST_MISMATCH     |
    //
    // Both seed tenants get `store` and `courses` ON for the case (so the lab 404 is the service's
    // `NOT_FOUND`, never `MODULE_DISABLED`) and their rows go back in `finally`. The pgTAP side
    // lives in `supabase/tests/195-courses-member.sql` §7 and `160-shared-identity.sql`.
    const prefix = `iso85-${RUN}`;
    const restores = [
      await withModuleEnabled('demo', 'store'),
      await withModuleEnabled('lab', 'store'),
      await withModuleEnabled('demo', 'courses'),
      await withModuleEnabled('lab', 'courses'),
    ];
    try {
      await removeLearnFixture('iso85-');
      const demo = await buildLearnFixture({ prefix, adminToken: tokens.demoAdmin, host: 'demo' });
      const coursePath = `/v1/courses/learn/courses/${demo.courseId}`;
      const lessonPaths = [demo.freeLessonId, demo.paidLessonId].map(
        (lessonId) => `/v1/courses/learn/lessons/${lessonId}`,
      );
      const progressPaths = lessonPaths.map((path) => `${path}/progress`);
      const detail = await learnRequest(
        'GET',
        `/v1/courses/lessons/${demo.freeLessonId}`,
        tokens.demoAdmin,
        HOSTS.demo,
      );
      expect(detail.status).toBe(200);
      const materialId = ((await detail.json()) as { materials: { id: string }[] }).materials[0]
        ?.id;
      expect(materialId).toBeTruthy();
      const urlPath = `/v1/courses/learn/lessons/${demo.freeLessonId}/materials/${materialId}/url`;
      const demoProgressRows = async () => {
        const [row] = await adminSql<{ n: number }[]>`
          select count(*)::int as n from public.course_lesson_progress
           where tenant_id = ${demo.tenantId}::uuid
             and lesson_id in (${demo.freeLessonId}::uuid, ${demo.paidLessonId}::uuid)`;
        return row?.n ?? -1;
      };

      // Positive control: the demo member reads the demo course and its free lesson on its host.
      const own = await learnRequest('GET', coursePath, tokens.demoMember, HOSTS.demo);
      expect(own.status).toBe(200);
      expect(await own.text()).toContain(`${prefix} curso`);
      const ownLesson = await learnRequest(
        'GET',
        lessonPaths[0] ?? '',
        tokens.demoMember,
        HOSTS.demo,
      );
      expect(ownLesson.status).toBe(200);

      // The lab member asking for the demo ids on its own host: the bare 404, nothing named.
      for (const path of [coursePath, ...lessonPaths]) {
        const res = await learnRequest('GET', path, tokens.labMember, HOSTS.lab);
        expect(res.status, path).toBe(404);
        const raw = await res.text();
        expect(raw).not.toContain(prefix);
        const body = JSON.parse(raw) as Envelope;
        expect(body.error.code).toBe('NOT_FOUND');
        expect(body.error).not.toHaveProperty('details');
      }

      // A demo session on the lab host is refused before any courses code runs.
      for (const path of [coursePath, ...lessonPaths]) {
        const res = await learnRequest('GET', path, tokens.demoMember, HOSTS.lab);
        expect(res.status, path).toBe(403);
        expect(await code(res)).toBe('TENANT_HOST_MISMATCH');
      }

      // 08.5-03 member writes (EP-37). The lab member's progress write on the demo lessons and its
      // material URL on the demo material: the bare 404, nothing named, nothing written.
      for (const path of progressPaths) {
        for (const body of [{ positionSeconds: 30 }, { completed: true }]) {
          const res = await learnRequest('PUT', path, tokens.labMember, HOSTS.lab, body);
          expect(res.status, path).toBe(404);
          const raw = await res.text();
          expect(raw).not.toContain(prefix);
          const envelope = JSON.parse(raw) as Envelope;
          expect(envelope.error.code).toBe('NOT_FOUND');
          expect(envelope.error).not.toHaveProperty('details');
        }
      }
      const labUrl = await learnRequest('GET', urlPath, tokens.labMember, HOSTS.lab);
      expect(labUrl.status).toBe(404);
      const labUrlRaw = await labUrl.text();
      expect(labUrlRaw).not.toContain('token=');
      expect((JSON.parse(labUrlRaw) as Envelope).error).not.toHaveProperty('details');
      expect(await demoProgressRows()).toBe(0);

      // A demo session on the lab host is refused on both write-side routes, and writes nothing.
      for (const [method, path, body] of [
        ['PUT', progressPaths[0] ?? '', { completed: true }],
        ['GET', urlPath, undefined],
      ] as const) {
        const res = await learnRequest(method, path, tokens.demoMember, HOSTS.lab, body);
        expect(res.status, path).toBe(403);
        expect(await code(res)).toBe('TENANT_HOST_MISMATCH');
      }
      expect(await demoProgressRows()).toBe(0);

      // Positive controls: the demo member writes its own progress on the free lesson and opens its
      // material on its own host.
      const ownWrite = await learnRequest(
        'PUT',
        progressPaths[0] ?? '',
        tokens.demoMember,
        HOSTS.demo,
        {
          completed: true,
        },
      );
      expect(ownWrite.status).toBe(200);
      expect(
        ((await ownWrite.json()) as { completedAt: string | null }).completedAt,
      ).not.toBeNull();
      expect(await demoProgressRows()).toBe(1);
      const ownUrl = await learnRequest('GET', urlPath, tokens.demoMember, HOSTS.demo);
      expect(ownUrl.status).toBe(200);
      expect(ownUrl.headers.get('cache-control')).toBe('no-store');
      expect(((await ownUrl.json()) as { url: string }).url).toContain('token=');

      // 08.5-04 catalogue and lives. A demo live starting in 5 minutes: inside its join window, so
      // the demo member's own page carries the link and the lab member must never see it.
      const roomLink = `https://meet.example.com/${prefix}-sala`;
      const [demoLive] = await adminSql<{ id: string }[]>`
        insert into public.course_lives
               (tenant_id, created_by_user_id, title, starts_at, duration_min, external_url)
        select m.tenant_id, m.user_id, ${`${prefix} live`}, now() + interval '5 minutes', 60,
               ${roomLink}
          from public.memberships m
         where m.tenant_id = ${demo.tenantId}::uuid and m.role = 'admin_tenant'
         order by m.joined_at
         fetch first 1 rows only
        returning id::text as id`;
      const livePath = `/v1/courses/learn/lives/${demoLive?.id}`;
      const listPaths = ['/v1/courses/learn/courses?limit=50', '/v1/courses/learn/lives'];

      // The lab member's catalogue and agenda name nothing of rede-demo.
      for (const path of listPaths) {
        const res = await learnRequest('GET', path, tokens.labMember, HOSTS.lab);
        expect(res.status, path).toBe(200);
        const raw = await res.text();
        expect(raw).not.toContain(prefix);
        expect(raw).not.toContain(demo.courseId);
        expect(raw).not.toContain(demoLive?.id ?? 'never');
      }
      // The lab member asking for the demo live: the bare 404, no link anywhere in the body.
      const labLive = await learnRequest('GET', livePath, tokens.labMember, HOSTS.lab);
      expect(labLive.status).toBe(404);
      const labLiveRaw = await labLive.text();
      expect(labLiveRaw).not.toContain('joinUrl');
      expect(labLiveRaw).not.toContain(roomLink);
      expect(labLiveRaw).not.toContain(prefix);
      const labLiveBody = JSON.parse(labLiveRaw) as Envelope;
      expect(labLiveBody.error.code).toBe('NOT_FOUND');
      expect(labLiveBody.error).not.toHaveProperty('details');

      // A demo session on the lab host is refused on the three routes.
      for (const path of [...listPaths, livePath]) {
        const res = await learnRequest('GET', path, tokens.demoMember, HOSTS.lab);
        expect(res.status, path).toBe(403);
        expect(await code(res)).toBe('TENANT_HOST_MISMATCH');
      }

      // Positive controls: the demo member's own catalogue, agenda and live page on its host.
      const ownCatalogue = await learnRequest(
        'GET',
        listPaths[0] ?? '',
        tokens.demoMember,
        HOSTS.demo,
      );
      expect(ownCatalogue.status).toBe(200);
      expect(await ownCatalogue.text()).toContain(demo.courseId);
      const ownAgenda = await learnRequest(
        'GET',
        listPaths[1] ?? '',
        tokens.demoMember,
        HOSTS.demo,
      );
      expect(ownAgenda.status).toBe(200);
      expect(await ownAgenda.text()).toContain(demoLive?.id ?? 'never');
      const ownLive = await learnRequest('GET', livePath, tokens.demoMember, HOSTS.demo);
      expect(ownLive.status).toBe(200);
      expect(((await ownLive.json()) as { joinUrl: string | null }).joinUrl).toBe(roomLink);
    } finally {
      await adminSql`delete from public.course_lives where title like ${'iso85-%'}`;
      await removeLearnFixture('iso85-');
      for (const restore of restores.reverse()) await restore();
    }
  });

  it('phase 08.6 sweep: courses member area — a rede-lab member’s overview names no rede-demo course, lesson, track, live or category id; a rede-demo session on the lab host is refused; beside the rede-demo member’s own overview (08.6-01, 08.6-03, 08.6-04, COURSE-51)', async () => {
    // | Route                          | Negative asserted here                                              |
    // |--------------------------------|---------------------------------------------------------------------|
    // | GET /v1/courses/learn/overview | the lab member's overview (courses ON in lab) names no demo course id, lesson id or title |
    // | GET /v1/courses/learn/overview | 08.6-03: nor the demo track, live (or its room link) or category id  |
    // | GET /v1/courses/learn/overview | a demo session on the lab host: 403 TENANT_HOST_MISMATCH             |
    // | GET /v1/courses/learn/tracks   | 08.6-04: the lab member's tracks name no demo track or course id; wrong host 403 |
    // | GET /v1/courses/learn/progress | 08.6-04: the lab member's progress names no demo course id; wrong host 403 |
    // | GET|PUT|DELETE …/lives/{liveId}/reminder | 08.6-05 (EP-70): the lab member's bare 404 on a demo live id, nothing written; wrong host 403 |
    //
    // Both seed tenants get `store` and `courses` ON for the case (the fixture links a product, and
    // the lab answer must be the service's, never `MODULE_DISABLED`); their rows go back in
    // `finally`. The pgTAP side (the projection and streak tenant pin, the shared identity) lives in
    // `supabase/tests/196-courses-member-area.sql` and `160-shared-identity.sql`.
    const prefix = `iso86-${RUN}`;
    const restores = [
      await withModuleEnabled('demo', 'store'),
      await withModuleEnabled('lab', 'store'),
      await withModuleEnabled('demo', 'courses'),
      await withModuleEnabled('lab', 'courses'),
    ];
    try {
      await adminSql`delete from public.course_tracks where title like ${'iso86-%'}`;
      await adminSql`delete from public.course_lives where title like ${'iso86-%'}`;
      await removeLearnFixture('iso86-');
      await adminSql`delete from public.course_categories where name like ${'iso86-%'}`;
      const demo = await buildLearnFixture({
        prefix,
        adminToken: tokens.demoAdmin,
        host: 'demo',
        materials: false,
      });
      const path = '/v1/courses/learn/overview';

      // 08.6-03: a demo track over the fixture course, a scheduled demo live and a demo category
      // holding the fixture course — every overview section has a demo row to leak.
      const [demoTrack] = await adminSql<{ id: string }[]>`
        insert into public.course_tracks (tenant_id, title)
        values (${demo.tenantId}::uuid, ${`${prefix} trilha`})
        returning id::text as id`;
      await adminSql`
        insert into public.course_track_courses (tenant_id, track_id, course_id, position)
        values (${demo.tenantId}::uuid, ${demoTrack?.id ?? ''}::uuid, ${demo.courseId}::uuid, 0)`;
      const roomLink = `https://meet.example.com/${prefix}-sala`;
      const [demoLive] = await adminSql<{ id: string }[]>`
        insert into public.course_lives
               (tenant_id, created_by_user_id, title, starts_at, duration_min, external_url)
        select m.tenant_id, m.user_id, ${`${prefix} live`}, now() + interval '1 day', 60,
               ${roomLink}
          from public.memberships m
         where m.tenant_id = ${demo.tenantId}::uuid and m.role = 'admin_tenant'
         order by m.joined_at
         fetch first 1 rows only
        returning id::text as id`;
      const [demoCategory] = await adminSql<{ id: string }[]>`
        insert into public.course_categories (tenant_id, name)
        values (${demo.tenantId}::uuid, ${`${prefix} categoria`})
        returning id::text as id`;
      await adminSql`
        update public.courses set category_id = ${demoCategory?.id ?? ''}::uuid
         where id = ${demo.courseId}::uuid`;
      const sectionIds = [
        demoTrack?.id ?? 'never',
        demoLive?.id ?? 'never',
        demoCategory?.id ?? 'never',
      ];

      // Positive control: the demo member's own overview on its host has a hero and names the demo
      // track, live and category (never the room link).
      const own = await learnRequest('GET', path, tokens.demoMember, HOSTS.demo);
      expect(own.status).toBe(200);
      expect(own.headers.get('cache-control')).toBe('no-store');
      const ownRaw = await own.text();
      const ownBody = JSON.parse(ownRaw) as { hero?: { courseId: string } };
      expect(ownBody.hero).toBeDefined();
      for (const id of sectionIds) expect(ownRaw).toContain(id);
      expect(ownRaw).not.toContain(roomLink);

      // The lab member's overview on its own host names nothing of rede-demo.
      const lab = await learnRequest('GET', path, tokens.labMember, HOSTS.lab);
      expect(lab.status).toBe(200);
      const labRaw = await lab.text();
      for (const leak of [
        prefix,
        demo.courseId,
        demo.freeLessonId,
        demo.paidLessonId,
        ...sectionIds,
        roomLink,
      ]) {
        expect(labRaw).not.toContain(leak);
      }

      // A demo session on the lab host is refused before any courses code runs.
      const wrongHost = await learnRequest('GET', path, tokens.demoMember, HOSTS.lab);
      expect(wrongHost.status).toBe(403);
      expect(await code(wrongHost)).toBe('TENANT_HOST_MISMATCH');

      // 08.6-04: the member's Trilhas. Positive control: the demo member's own tracks name the demo
      // track and its course; the lab member's name neither; a demo session on the lab host is 403.
      const tracksPath = '/v1/courses/learn/tracks';
      const ownTracks = await learnRequest('GET', tracksPath, tokens.demoMember, HOSTS.demo);
      expect(ownTracks.status).toBe(200);
      expect(ownTracks.headers.get('cache-control')).toBe('no-store');
      const ownTracksRaw = await ownTracks.text();
      expect(ownTracksRaw).toContain(demoTrack?.id ?? 'never');
      expect(ownTracksRaw).toContain(demo.courseId);
      const labTracks = await learnRequest('GET', tracksPath, tokens.labMember, HOSTS.lab);
      expect(labTracks.status).toBe(200);
      const labTracksRaw = await labTracks.text();
      for (const leak of [prefix, demo.courseId, demoTrack?.id ?? 'never']) {
        expect(labTracksRaw).not.toContain(leak);
      }
      const wrongHostTracks = await learnRequest('GET', tracksPath, tokens.demoMember, HOSTS.lab);
      expect(wrongHostTracks.status).toBe(403);
      expect(await code(wrongHostTracks)).toBe('TENANT_HOST_MISMATCH');

      // 08.6-04: the caller's own progress. Positive control: after the demo member records the
      // fixture's free lesson (D-429: a non-buyer may), its own progress names the demo course;
      // the lab member's progress names nothing of rede-demo; a demo session on the lab host is 403.
      const progressPath = '/v1/courses/learn/progress';
      const recorded = await learnRequest(
        'PUT',
        `/v1/courses/learn/lessons/${demo.freeLessonId}/progress`,
        tokens.demoMember,
        HOSTS.demo,
        { completed: true },
      );
      expect(recorded.status).toBe(200);
      const ownProgress = await learnRequest('GET', progressPath, tokens.demoMember, HOSTS.demo);
      expect(ownProgress.status).toBe(200);
      expect(ownProgress.headers.get('cache-control')).toBe('no-store');
      expect(await ownProgress.text()).toContain(demo.courseId);
      const labProgress = await learnRequest('GET', progressPath, tokens.labMember, HOSTS.lab);
      expect(labProgress.status).toBe(200);
      const labProgressRaw = await labProgress.text();
      for (const leak of [prefix, demo.courseId]) expect(labProgressRaw).not.toContain(leak);
      const wrongHostProgress = await learnRequest(
        'GET',
        progressPath,
        tokens.demoMember,
        HOSTS.lab,
      );
      expect(wrongHostProgress.status).toBe(403);
      expect(await code(wrongHostProgress)).toBe('TENANT_HOST_MISMATCH');

      // 08.6-05 (EP-70): the live reminder routes. Positive control: the demo member reads, turns
      // on and turns off its own reminder on the demo live (200). The lab member gets the bare 404
      // on all three verbs for the demo live id and writes nothing; a demo session on the lab host
      // is refused before any courses code runs.
      const reminderPath = `/v1/courses/learn/lives/${demoLive?.id ?? 'never'}/reminder`;
      const reminderRows = async () => {
        const [row] = await adminSql<{ n: number }[]>`
          select count(*)::int as n from public.course_live_reminders
           where live_id = ${demoLive?.id ?? ''}::uuid`;
        return row?.n ?? 0;
      };
      for (const [method, on] of [
        ['GET', false],
        ['PUT', true],
        ['GET', true],
        ['DELETE', false],
      ] as const) {
        const own = await learnRequest(method, reminderPath, tokens.demoMember, HOSTS.demo);
        expect(own.status, `own ${method}`).toBe(200);
        expect(own.headers.get('cache-control')).toBe('no-store');
        expect(await own.json()).toEqual({ on });
      }
      for (const method of ['GET', 'PUT', 'DELETE']) {
        const lab = await learnRequest(method, reminderPath, tokens.labMember, HOSTS.lab);
        expect(lab.status, `lab ${method}`).toBe(404);
        const labBody = (await lab.json()) as { error: { code: string; details?: unknown } };
        expect(labBody.error.code).toBe('NOT_FOUND');
        expect(labBody.error.details).toBeUndefined();
        const wrongHostReminder = await learnRequest(
          method,
          reminderPath,
          tokens.demoMember,
          HOSTS.lab,
        );
        expect(wrongHostReminder.status, `wrong host ${method}`).toBe(403);
        expect(await code(wrongHostReminder)).toBe('TENANT_HOST_MISMATCH');
      }
      expect(await reminderRows()).toBe(0);
    } finally {
      await adminSql`delete from pgboss.job where name = 'courses.live_reminder' and data->>'liveId' in (
        select id::text from public.course_lives where title like ${'iso86-%'})`;
      await adminSql`delete from public.course_tracks where title like ${'iso86-%'}`;
      await adminSql`delete from public.course_lives where title like ${'iso86-%'}`;
      await removeLearnFixture('iso86-');
      await adminSql`delete from public.course_categories where name like ${'iso86-%'}`;
      for (const restore of restores.reverse()) await restore();
    }
  });

  it('phase 08.6 sweep: courses live reactivation — a rede-lab admin gets the bare 404 on a rede-demo live’s reactivation read and write and changes nothing; a rede-demo admin on the lab host is refused; beside the rede-demo admin’s own read and reactivation (08.6-06, D-452, COURSE-43, COURSE-51)', async () => {
    // | Route                                    | Negative asserted here                                  |
    // |------------------------------------------|---------------------------------------------------------|
    // | GET  /v1/courses/lives/{id}/reactivation | the lab admin (courses ON in lab): bare 404 on a demo live id |
    // | POST /v1/courses/lives/{id}/reactivate   | the lab admin: bare 404, the demo live stays cancelled, no job |
    // | both                                     | a demo admin on the lab host: 403 TENANT_HOST_MISMATCH  |
    const prefix = `iso866-${RUN}`;
    const restores = [
      await withModuleEnabled('demo', 'courses'),
      await withModuleEnabled('lab', 'courses'),
    ];
    const sweepLives = async () => {
      await adminSql`
        delete from pgboss.job
         where (name = 'courses.live_reminder' or name = 'notifications.fanout')
           and coalesce(data->>'liveId', data->'payload'->>'liveId') in (
             select id::text from public.course_lives where title like ${'iso866-%'})`;
      await adminSql`
        delete from public.notifications
         where subject_id in (select id from public.course_lives where title like ${'iso866-%'})`;
      await adminSql`delete from public.course_lives where title like ${'iso866-%'}`;
    };
    try {
      await sweepLives();
      // A cancelled rede-demo live whose start is still ahead: reactivatable by its own admin.
      const [demoLive] = await adminSql<{ id: string }[]>`
        insert into public.course_lives
               (tenant_id, created_by_user_id, title, starts_at, duration_min, external_url,
                cancelled_at)
        select m.tenant_id, m.user_id, ${`${prefix} live`}, now() + interval '1 day', 60,
               ${`https://meet.example.com/${prefix}`}, now()
          from public.memberships m
          join public.tenants t on t.id = m.tenant_id
         where t.slug = 'rede-demo' and m.role = 'admin_tenant'
         order by m.joined_at
         fetch first 1 rows only
        returning id::text as id`;
      const liveId = demoLive?.id ?? '';
      const readPath = `/v1/courses/lives/${liveId}/reactivation`;
      const writePath = `/v1/courses/lives/${liveId}/reactivate`;
      const stillCancelled = async () => {
        const [row] = await adminSql<{ cancelled: boolean }[]>`
          select cancelled_at is not null as cancelled from public.course_lives
           where id = ${liveId}::uuid`;
        return row?.cancelled;
      };
      const reminderJobs = async () => {
        const [row] = await adminSql<{ n: number }[]>`
          select count(*)::int as n from pgboss.job
           where name = 'courses.live_reminder' and data->>'liveId' = ${liveId}`;
        return row?.n;
      };

      for (const [method, path] of [
        ['GET', readPath],
        ['POST', writePath],
      ] as const) {
        const lab = await learnRequest(method, path, tokens.labAdmin, HOSTS.lab);
        expect(lab.status, `lab ${method}`).toBe(404);
        const labBody = (await lab.json()) as { error: { code: string; details?: unknown } };
        expect(labBody.error.code).toBe('NOT_FOUND');
        expect(labBody.error.details).toBeUndefined();
        const wrongHost = await learnRequest(method, path, tokens.demoAdmin, HOSTS.lab);
        expect(wrongHost.status, `wrong host ${method}`).toBe(403);
        expect(await code(wrongHost)).toBe('TENANT_HOST_MISMATCH');
      }
      expect(await stillCancelled()).toBe(true);
      expect(await reminderJobs()).toBe(0);

      // Positive control: the rede-demo admin's own read and reactivation.
      const own = await learnRequest('GET', readPath, tokens.demoAdmin, HOSTS.demo);
      expect(own.status).toBe(200);
      expect(own.headers.get('cache-control')).toBe('no-store');
      expect(await own.json()).toEqual({ reactivatable: true });
      const reactivated = await learnRequest('POST', writePath, tokens.demoAdmin, HOSTS.demo);
      expect(reactivated.status).toBe(200);
      expect(await reactivated.json()).toMatchObject({ id: liveId, cancelledAt: null });
      expect(await stillCancelled()).toBe(false);
    } finally {
      await sweepLives();
      for (const restore of restores.reverse()) await restore();
    }
  });

  it('08.1 join sweep: the identity lane answers a rede-demo session about the HOST community only, beside its positive control, and writes nothing without valid consents (08.1-01, D-302, D-309)', async () => {
    const demoUserId = await userIdOf('member@rede-demo.local');
    const leaks = [tenantIds.demo, 'rede-demo', 'Rede Demo'];
    const labMemberships = async () => {
      const [row] = await adminSql<{ n: number }[]>`
        select count(*)::int as n from public.memberships
         where tenant_id = ${tenantIds.lab}::uuid and user_id = ${demoUserId}::uuid`;
      return row?.n ?? -1;
    };

    // Positive control: on its own host the seed member is a member.
    const own = await request('/v1/join/state', tokens.demoMember, {
      [TENANT_HOST_HEADER]: HOSTS.demo,
    });
    expect(own.status).toBe(200);
    expect(await own.json()).toEqual({ state: 'member' });

    // On the lab host: exactly one enum value about the lab community, nothing about rede-demo.
    const foreign = await request('/v1/join/state', tokens.demoMember, {
      [TENANT_HOST_HEADER]: HOSTS.lab,
    });
    expect(foreign.status).toBe(200);
    const foreignText = await foreign.text();
    expect(JSON.parse(foreignText)).toEqual({ state: 'joinable' });
    for (const leak of leaks) expect(foreignText).not.toContain(leak);

    // A host that is not a tenant host has no community to ask about.
    const generic = await request('/v1/join/state', tokens.demoMember, {
      [TENANT_HOST_HEADER]: 'localhost',
    });
    expect(generic.status).toBe(404);

    // The write refuses stale consents BEFORE any write, and its body names nothing of rede-demo.
    const [lab] = await adminSql<{ rules_version: number }[]>`
      select rules_version from public.tenants where id = ${tenantIds.lab}::uuid`;
    const before = await labMemberships();
    const stale = await api.request('/v1/join', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${tokens.demoMember}`,
        [TENANT_HOST_HEADER]: HOSTS.lab,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        name: 'Varredura',
        consents: {
          tenantRulesVersion: (lab?.rules_version ?? 1) + 1000,
          platformTermsVersion: PLATFORM_TERMS_VERSION,
        },
      }),
    });
    expect(stale.status).toBe(400);
    const staleText = await stale.text();
    expect((JSON.parse(staleText) as Envelope).error.details).toEqual({ consents: 'stale' });
    for (const leak of leaks) expect(staleText).not.toContain(leak);
    expect(before).toBe(0);
    expect(await labMemberships()).toBe(0);

    // 08.1-03 (D-308, D-309): the picker list. On a generic host it lists the seed member's OWN
    // community only; on the lab host it is the bare 404 and its body names nothing of rede-demo.
    const listed = await request('/v1/join/communities', tokens.demoMember, {
      [TENANT_HOST_HEADER]: 'localhost',
    });
    expect(listed.status).toBe(200);
    expect(await listed.json()).toEqual({
      communities: [{ slug: 'rede-demo', displayName: 'Rede Demo' }],
    });
    const hidden = await request('/v1/join/communities', tokens.demoMember, {
      [TENANT_HOST_HEADER]: HOSTS.lab,
    });
    expect(hidden.status).toBe(404);
    const hiddenText = await hidden.text();
    for (const leak of leaks) expect(hiddenText).not.toContain(leak);
  });

  it('phase 08.7 sweep: dashboard owner — a rede-lab admin’s overview names no rede-demo membership or tenant id and counts only rede-lab members, its Membros answer names no rede-demo community or event id, its band lists and member detail on rede-demo ids are the bare 404; a rede-demo session on the lab host is refused; beside the rede-demo admin’s own answers (08.7-01, 08.7-02, 08.7-04, D-462, INSIGHT-06, INSIGHT-08, INSIGHT-09, INSIGHT-18)', async () => {
    // | Route                             | Negative asserted here                                          |
    // |-----------------------------------|-----------------------------------------------------------------|
    // | GET /v1/dashboard/owner/overview  | the lab admin's answer names no rede-demo membership or tenant id, and its count is the lab count |
    // | GET /v1/dashboard/owner/overview  | a rede-demo admin session on the lab host: 403 TENANT_HOST_MISMATCH |
    // | GET /v1/dashboard/owner/overview  | the lab overview's alerts name no rede-demo event id, and no support alert (chat off) (08.7-12) |
    // | GET /v1/dashboard/owner/members   | the lab admin's answer names no rede-demo community, event, membership or tenant id |
    // | GET /v1/dashboard/owner/members   | a rede-demo admin session on the lab host: 403 TENANT_HOST_MISMATCH |
    // | GET …/owner/members/bands/:band   | the lab admin on a rede-demo community / event `scopeId`: the bare 404 (lab communities on for the call) |
    // | GET …/owner/members/:membershipId | the lab admin on a rede-demo membership id: the bare 404, the same body as a random uuid |
    // | GET …/:membershipId/lists/:list   | the lab admin on a rede-demo membership id: the bare 404 |
    // | GET /v1/dashboard/owner/content   | the lab admin's answer names no rede-demo post, story or tenant id |
    // | GET …/owner/content/items/:itemId (+ /people/:who) | the lab admin on a rede-demo post or story id: the bare 404 |
    // | GET …/owner/content/interactions, …/unanswered | the lab admin's lists name no rede-demo post, story, membership or tenant id |
    // | GET /v1/dashboard/owner/events    | the lab admin's answer names no rede-demo event or tenant id (08.7-08) |
    // | GET /v1/dashboard/owner/finance   | the lab admin's answer (store on for the call) names no rede-demo product, post, event, membership or tenant id (08.7-09) |
    // | GET …/owner/finance/products/:productId, …/buyers/:list | the lab admin on a rede-demo product id: the bare 404; its buyers list names no rede-demo id (08.7-09) |
    // | GET /v1/dashboard/owner/support   | the lab admin's answer (chat on for the call) names no rede-demo staff, conversation, membership or tenant id (08.7-11) |
    // | both                              | a rede-demo admin session on the lab host: 403 TENANT_HOST_MISMATCH |
    //
    // Both seed tenants get a snapshot of their tenant-local yesterday, built by the real job body.
    // The pgTAP side (the admin-only policies, the builder's tenant pin, the shared identity) lives
    // in `supabase/tests/198-dashboard.sql`, `020-tenant-isolation.sql` and `160-shared-identity.sql`.
    const path = '/v1/dashboard/owner/overview';
    try {
      // quick 261019-jia: aged members of both tenants, a demo post (D-3) and a demo story (D-2) by
      // the first demo member, each liked by the second, all before the builds below.
      const demoAuthor = await agedDashboardMember('demo', 'owner-demo-a');
      const demoLiker = await agedDashboardMember('demo', 'owner-demo-b');
      await agedDashboardMember('lab', 'owner-lab-a');
      const agedPost = await insertPostAt({
        tenantId: tenantIds.demo,
        authorUserId: demoAuthor.userId,
        k: 3,
        localTime: '10:00',
        caption: 'Aviso do painel',
      });
      const agedStory = await insertStoryAt({
        tenantId: tenantIds.demo,
        authorUserId: demoAuthor.userId,
        k: 2,
        localTime: '20:00',
      });
      await insertLikeAt({
        tenantId: tenantIds.demo,
        userId: demoLiker.userId,
        postId: agedPost,
        k: 3,
        localTime: '11:00',
      });
      await insertLikeAt({
        tenantId: tenantIds.demo,
        userId: demoLiker.userId,
        storyId: agedStory,
        k: 2,
        localTime: '22:00',
      });
      expect(await rebuildDashboard(tenantIds.demo)).toBe('built');
      expect(await rebuildDashboard(tenantIds.lab)).toBe('built');

      // Positive control: the demo admin's own overview on its host is ready.
      const own = await request(path, tokens.demoAdmin, { [TENANT_HOST_HEADER]: HOSTS.demo });
      expect(own.status).toBe(200);
      expect(own.headers.get('cache-control')).toBe('no-store');
      const ownBody = (await own.json()) as { state: string; members?: { count: number } };
      expect(ownBody.state).toBe('ready');

      // The lab admin's overview on its own host: its own tenant's count, nothing of rede-demo.
      const lab = await request(path, tokens.labAdmin, { [TENANT_HOST_HEADER]: HOSTS.lab });
      expect(lab.status).toBe(200);
      const labRaw = await lab.text();
      const labBody = JSON.parse(labRaw) as {
        state: string;
        snapshot: { windows: { untilAt: string } };
        members: { count: number };
      };
      expect(labBody.state).toBe('ready');
      const [labCount] = await adminSql<{ n: number }[]>`
        select count(*)::int as n from public.memberships m
         where m.tenant_id = ${tenantIds.lab}::uuid and m.role = 'member' and m.status = 'active'
           and m.blocked_at is null and m.deleted_at is null
           and m.joined_at < ${labBody.snapshot.windows.untilAt}::timestamptz`;
      expect(labBody.members.count).toBe(labCount?.n);
      expect(labBody.members.count).toBeGreaterThan(0);
      const demoMemberships = await adminSql<{ id: string }[]>`
        select id::text as id from public.memberships where tenant_id = ${tenantIds.demo}::uuid`;
      expect(demoMemberships.length).toBeGreaterThan(0);
      for (const leak of [tenantIds.demo, ...demoMemberships.map((row) => row.id)]) {
        expect(labRaw).not.toContain(leak);
      }
      // 08.7-12 (T-08.7-01): the lab overview's alerts are read from the lab's own payload — no
      // rede-demo event id anywhere in the answer, and an `event_soon` names a lab event only.
      const demoEventIds = await adminSql<{ id: string }[]>`
        select id::text as id from public.events where tenant_id = ${tenantIds.demo}::uuid`;
      for (const leak of demoEventIds.map((row) => row.id)) expect(labRaw).not.toContain(leak);
      const labAlerts = (JSON.parse(labRaw) as { alerts?: { kind: string; eventId?: string }[] })
        .alerts;
      expect(Array.isArray(labAlerts)).toBe(true);
      const labEventIds = (
        await adminSql<{ id: string }[]>`
          select id::text as id from public.events where tenant_id = ${tenantIds.lab}::uuid`
      ).map((row) => row.id);
      for (const alert of labAlerts ?? []) {
        if (alert.kind === 'event_soon') expect(labEventIds).toContain(alert.eventId);
        // rede-lab has chat off: no support alert can reach its bell.
        expect(alert.kind).not.toBe('support_waiting');
      }

      // A demo session on the lab host is refused before any dashboard code runs.
      const wrongHost = await request(path, tokens.demoAdmin, { [TENANT_HOST_HEADER]: HOSTS.lab });
      expect(wrongHost.status).toBe(403);
      expect(await code(wrongHost)).toBe('TENANT_HOST_MISMATCH');

      // 08.7-02: the Membros answer. Positive control: the demo admin's own answer is ready.
      const membersPath = '/v1/dashboard/owner/members';
      const ownMembers = await request(membersPath, tokens.demoAdmin, {
        [TENANT_HOST_HEADER]: HOSTS.demo,
      });
      expect(ownMembers.status).toBe(200);
      expect(((await ownMembers.json()) as { state: string }).state).toBe('ready');

      // The lab admin's answer names no rede-demo community, event, membership or tenant id.
      const labMembers = await request(membersPath, tokens.labAdmin, {
        [TENANT_HOST_HEADER]: HOSTS.lab,
      });
      expect(labMembers.status).toBe(200);
      const labMembersRaw = await labMembers.text();
      expect((JSON.parse(labMembersRaw) as { state: string }).state).toBe('ready');
      const demoScopes = await adminSql<{ id: string }[]>`
        select id::text as id from public.communities where tenant_id = ${tenantIds.demo}::uuid
        union all
        select id::text from public.events where tenant_id = ${tenantIds.demo}::uuid`;
      expect(demoScopes.length).toBeGreaterThan(0);
      for (const leak of [
        tenantIds.demo,
        ...demoScopes.map((row) => row.id),
        ...demoMemberships.map((row) => row.id),
      ]) {
        expect(labMembersRaw).not.toContain(leak);
      }

      const wrongHostMembers = await request(membersPath, tokens.demoAdmin, {
        [TENANT_HOST_HEADER]: HOSTS.lab,
      });
      expect(wrongHostMembers.status).toBe(403);
      expect(await code(wrongHostMembers)).toBe('TENANT_HOST_MISMATCH');

      // 08.7-06: the Conteúdo answer. Positive control: the demo admin's own answer is ready.
      const contentPath = '/v1/dashboard/owner/content';
      const ownContent = await request(contentPath, tokens.demoAdmin, {
        [TENANT_HOST_HEADER]: HOSTS.demo,
      });
      expect(ownContent.status).toBe(200);
      expect(ownContent.headers.get('cache-control')).toBe('no-store');
      expect(((await ownContent.json()) as { state: string }).state).toBe('ready');

      // The lab admin's answer names no rede-demo post, story or tenant id.
      const labContent = await request(contentPath, tokens.labAdmin, {
        [TENANT_HOST_HEADER]: HOSTS.lab,
      });
      expect(labContent.status).toBe(200);
      const labContentRaw = await labContent.text();
      expect((JSON.parse(labContentRaw) as { state: string }).state).toBe('ready');
      const demoPublications = await adminSql<{ id: string }[]>`
        select id::text as id from public.feed_posts where tenant_id = ${tenantIds.demo}::uuid
        union all
        select id::text from public.stories where tenant_id = ${tenantIds.demo}::uuid`;
      expect(demoPublications.length).toBeGreaterThan(0);
      for (const leak of [tenantIds.demo, ...demoPublications.map((row) => row.id)]) {
        expect(labContentRaw).not.toContain(leak);
      }
      const wrongHostContent = await request(contentPath, tokens.demoAdmin, {
        [TENANT_HOST_HEADER]: HOSTS.lab,
      });
      expect(wrongHostContent.status).toBe(403);
      expect(await code(wrongHostContent)).toBe('TENANT_HOST_MISMATCH');

      // 08.7-08: the Eventos answer (both seed tenants have `events` on). Positive control: the
      // demo admin's own answer is ready and lists rede-demo's own events.
      const eventsPath = '/v1/dashboard/owner/events';
      const ownEvents = await request(eventsPath, tokens.demoAdmin, {
        [TENANT_HOST_HEADER]: HOSTS.demo,
      });
      expect(ownEvents.status).toBe(200);
      expect(ownEvents.headers.get('cache-control')).toBe('no-store');
      const ownEventsBody = (await ownEvents.json()) as {
        state: string;
        upcoming: { id: string }[];
        past: { id: string }[];
      };
      expect(ownEventsBody.state).toBe('ready');
      expect(ownEventsBody.upcoming.length + ownEventsBody.past.length).toBeGreaterThan(0);
      // The lab admin's answer names no rede-demo event or tenant id.
      const labEvents = await request(eventsPath, tokens.labAdmin, {
        [TENANT_HOST_HEADER]: HOSTS.lab,
      });
      expect(labEvents.status).toBe(200);
      const labEventsRaw = await labEvents.text();
      expect((JSON.parse(labEventsRaw) as { state: string }).state).toBe('ready');
      const demoEvents = await adminSql<{ id: string }[]>`
        select id::text as id from public.events where tenant_id = ${tenantIds.demo}::uuid`;
      expect(demoEvents.length).toBeGreaterThan(0);
      for (const leak of [tenantIds.demo, ...demoEvents.map((row) => row.id)]) {
        expect(labEventsRaw).not.toContain(leak);
      }
      const wrongHostEvents = await request(eventsPath, tokens.demoAdmin, {
        [TENANT_HOST_HEADER]: HOSTS.lab,
      });
      expect(wrongHostEvents.status).toBe(403);
      expect(await code(wrongHostEvents)).toBe('TENANT_HOST_MISMATCH');

      // 08.7-09: the Financeiro answer. The seed ships with `store` OFF (STORE-01), so both tenants
      // get it for these reads only (with it off the route is 404 MODULE_DISABLED before any read).
      const financePath = '/v1/dashboard/owner/finance';
      const restoreDemoStore = await withStoreEnabled('demo');
      const restoreLabStore = await withStoreEnabled('lab');
      try {
        // Positive control: the demo admin's own answer is ready.
        const ownFinance = await request(financePath, tokens.demoAdmin, {
          [TENANT_HOST_HEADER]: HOSTS.demo,
        });
        expect(ownFinance.status).toBe(200);
        expect(ownFinance.headers.get('cache-control')).toBe('no-store');
        expect(((await ownFinance.json()) as { state: string }).state).toBe('ready');
        // The lab admin's answer names nothing of rede-demo.
        const labFinance = await request(financePath, tokens.labAdmin, {
          [TENANT_HOST_HEADER]: HOSTS.lab,
        });
        expect(labFinance.status).toBe(200);
        const labFinanceRaw = await labFinance.text();
        expect((JSON.parse(labFinanceRaw) as { state: string }).state).toBe('ready');
        const demoFinanceIds = await adminSql<{ id: string }[]>`
          select id::text as id from public.store_products where tenant_id = ${tenantIds.demo}::uuid
          union all
          select id::text from public.feed_posts where tenant_id = ${tenantIds.demo}::uuid
          union all
          select id::text from public.events where tenant_id = ${tenantIds.demo}::uuid`;
        for (const leak of [
          tenantIds.demo,
          ...demoFinanceIds.map((row) => row.id),
          ...demoMemberships.map((row) => row.id),
        ]) {
          expect(labFinanceRaw).not.toContain(leak);
        }
        const wrongHostFinance = await request(financePath, tokens.demoAdmin, {
          [TENANT_HOST_HEADER]: HOSTS.lab,
        });
        expect(wrongHostFinance.status).toBe(403);
        expect(await code(wrongHostFinance)).toBe('TENANT_HOST_MISMATCH');

        // 08.7-09 Task 2: a rede-demo product in the demo build. Positive controls: the demo
        // admin's product detail and its buyers list are 200; the lab admin on that id is the bare
        // 404, and the lab admin's own buyers list names nothing of rede-demo.
        const demoProduct = await insertFixtureProduct(tenantIds.demo);
        try {
          // A build counts the products that existed at its untilAt: date it before the window.
          await adminSql`
            update public.store_products set created_at = now() - interval '10 days'
             where id = ${demoProduct}::uuid`;
          expect(await rebuildDashboard(tenantIds.demo)).toBe('built');
          const productReads = [
            `${financePath}/products/${demoProduct}`,
            `${financePath}/buyers/product?productId=${demoProduct}`,
          ];
          for (const read of productReads) {
            const res = await request(read, tokens.demoAdmin, { [TENANT_HOST_HEADER]: HOSTS.demo });
            expect(res.status).toBe(200);
            expect(res.headers.get('cache-control')).toBe('no-store');
          }
          for (const read of productReads) {
            const res = await request(read, tokens.labAdmin, { [TENANT_HOST_HEADER]: HOSTS.lab });
            expect(res.status).toBe(404);
            const raw = await res.text();
            const body = JSON.parse(raw) as { error: Record<string, unknown> };
            expect(Object.keys(body.error).sort()).toEqual(['code', 'message', 'requestId']);
            expect(body.error.code).toBe('NOT_FOUND');
            expect(raw).not.toContain(tenantIds.demo);
          }
          const labBuyers = await request(`${financePath}/buyers/lifetime`, tokens.labAdmin, {
            [TENANT_HOST_HEADER]: HOSTS.lab,
          });
          expect(labBuyers.status).toBe(200);
          const labBuyersRaw = await labBuyers.text();
          for (const leak of [
            tenantIds.demo,
            demoProduct,
            ...demoMemberships.map((row) => row.id),
          ]) {
            expect(labBuyersRaw).not.toContain(leak);
          }
          for (const read of [...productReads, `${financePath}/buyers/lifetime`]) {
            const res = await request(read, tokens.demoAdmin, { [TENANT_HOST_HEADER]: HOSTS.lab });
            expect(res.status).toBe(403);
            expect(await code(res)).toBe('TENANT_HOST_MISMATCH');
          }
        } finally {
          await removeFixtureProduct(demoProduct);
        }
      } finally {
        await restoreLabStore();
        await restoreDemoStore();
      }

      // 08.7-11: the Atendimento answer. rede-demo has `chat` on; rede-lab ships with it off, so it
      // is ON for these reads only (with it off the route is 404 MODULE_DISABLED before any read).
      // Positive control: the demo admin's own answer is ready and names rede-demo's own staff.
      const supportPath = '/v1/dashboard/owner/support';
      const [labChat] = await adminSql<{ enabled: boolean }[]>`
        select enabled from public.tenant_modules
         where tenant_id = ${tenantIds.lab}::uuid and module_key = 'chat'`;
      await adminSql`
        insert into public.tenant_modules (tenant_id, module_key, enabled)
        values (${tenantIds.lab}::uuid, 'chat', true)
        on conflict (tenant_id, module_key) do update set enabled = true, updated_at = now()`;
      moduleFlags.invalidate(tenantIds.lab);
      try {
        const ownSupport = await request(supportPath, tokens.demoAdmin, {
          [TENANT_HOST_HEADER]: HOSTS.demo,
        });
        expect(ownSupport.status).toBe(200);
        expect(ownSupport.headers.get('cache-control')).toBe('no-store');
        expect(((await ownSupport.json()) as { state: string }).state).toBe('ready');
        // The lab admin's answer names no rede-demo staff, conversation, membership or tenant id.
        const labSupport = await request(supportPath, tokens.labAdmin, {
          [TENANT_HOST_HEADER]: HOSTS.lab,
        });
        expect(labSupport.status).toBe(200);
        const labSupportRaw = await labSupport.text();
        expect((JSON.parse(labSupportRaw) as { state: string }).state).toBe('ready');
        const demoSupportIds = await adminSql<{ id: string }[]>`
          select user_id::text as id from public.memberships
           where tenant_id = ${tenantIds.demo}::uuid and role in ('admin_tenant', 'support_tenant')
          union all
          select id::text from public.chat_conversations where tenant_id = ${tenantIds.demo}::uuid`;
        for (const leak of [
          tenantIds.demo,
          ...demoSupportIds.map((row) => row.id),
          ...demoMemberships.map((row) => row.id),
        ]) {
          expect(labSupportRaw).not.toContain(leak);
        }
        const wrongHostSupport = await request(supportPath, tokens.demoAdmin, {
          [TENANT_HOST_HEADER]: HOSTS.lab,
        });
        expect(wrongHostSupport.status).toBe(403);
        expect(await code(wrongHostSupport)).toBe('TENANT_HOST_MISMATCH');
      } finally {
        if (labChat) {
          await adminSql`
            update public.tenant_modules set enabled = ${labChat.enabled}, updated_at = now()
             where tenant_id = ${tenantIds.lab}::uuid and module_key = 'chat'`;
        } else {
          await adminSql`
            delete from public.tenant_modules
             where tenant_id = ${tenantIds.lab}::uuid and module_key = 'chat'`;
        }
        moduleFlags.invalidate(tenantIds.lab);
      }

      // 08.7-06 Task 2: a demo post and a demo story of the demo build (positive controls: the demo
      // admin's detail and people list are 200), then the lab admin on those ids (bare 404) and the
      // lab admin's own interactions and unanswered lists (no demo id).
      const demoContent = (await (
        await request(contentPath, tokens.demoAdmin, { [TENANT_HOST_HEADER]: HOSTS.demo })
      ).json()) as { items: { id: string; kind: string }[] };
      const demoPost = demoContent.items.find((item) => item.kind !== 'story');
      const demoStory = demoContent.items.find((item) => item.kind === 'story');
      expect(demoPost && demoStory).toBeTruthy();
      const contentReads = [demoPost?.id, demoStory?.id].flatMap((id) => [
        `${contentPath}/items/${id}`,
        `${contentPath}/items/${id}/people/likes`,
      ]);
      for (const read of contentReads) {
        const res = await request(read, tokens.demoAdmin, { [TENANT_HOST_HEADER]: HOSTS.demo });
        expect(res.status).toBe(200);
        expect(res.headers.get('cache-control')).toBe('no-store');
      }
      for (const read of contentReads) {
        const res = await request(read, tokens.labAdmin, { [TENANT_HOST_HEADER]: HOSTS.lab });
        expect(res.status).toBe(404);
        const raw = await res.text();
        const body = JSON.parse(raw) as { error: Record<string, unknown> };
        expect(Object.keys(body.error).sort()).toEqual(['code', 'message', 'requestId']);
        expect(body.error.code).toBe('NOT_FOUND');
        expect(raw).not.toContain(tenantIds.demo);
      }
      for (const list of [`${contentPath}/interactions`, `${contentPath}/unanswered`]) {
        const own = await request(list, tokens.demoAdmin, { [TENANT_HOST_HEADER]: HOSTS.demo });
        expect(own.status).toBe(200);
        const lab = await request(list, tokens.labAdmin, { [TENANT_HOST_HEADER]: HOSTS.lab });
        expect(lab.status).toBe(200);
        const raw = await lab.text();
        for (const leak of [
          tenantIds.demo,
          ...demoPublications.map((row) => row.id),
          ...demoMemberships.map((row) => row.id),
        ]) {
          expect(raw).not.toContain(leak);
        }
      }
      for (const read of [
        ...contentReads,
        `${contentPath}/interactions`,
        `${contentPath}/unanswered`,
      ]) {
        const res = await request(read, tokens.demoAdmin, { [TENANT_HOST_HEADER]: HOSTS.lab });
        expect(res.status).toBe(403);
        expect(await code(res)).toBe('TENANT_HOST_MISMATCH');
      }

      // 08.7-04: the named lists. Positive controls: the demo admin's band lists in the three
      // scopes and a demo member's detail are 200 on the demo host.
      const [demoCommunity] = await adminSql<{ id: string }[]>`
        select id::text as id from public.communities
         where tenant_id = ${tenantIds.demo}::uuid and status = 'active' and deleted_at is null
         order by id limit 1`;
      const [demoEvent] = await adminSql<{ id: string }[]>`
        select id::text as id from public.events
         where tenant_id = ${tenantIds.demo}::uuid and deleted_at is null order by id limit 1`;
      const [demoMemberRow] = await adminSql<{ id: string }[]>`
        select membership_id::text as id from public.dashboard_member_snapshots
         where tenant_id = ${tenantIds.demo}::uuid order by membership_id limit 1`;
      expect(demoCommunity && demoEvent && demoMemberRow).toBeTruthy();
      const bands = '/v1/dashboard/owner/members/bands/inactive';
      const demoReads = [
        bands,
        `${bands}?scope=community&scopeId=${demoCommunity?.id}`,
        `${bands}?scope=event&scopeId=${demoEvent?.id}`,
        `/v1/dashboard/owner/members/${demoMemberRow?.id}`,
        `/v1/dashboard/owner/members/${demoMemberRow?.id}/lists/likes`,
      ];
      for (const read of demoReads) {
        const res = await request(read, tokens.demoAdmin, { [TENANT_HOST_HEADER]: HOSTS.demo });
        expect(res.status).toBe(200);
        expect(res.headers.get('cache-control')).toBe('no-store');
      }

      // The lab admin on rede-demo ids: the bare 404, `{ error: { code, message, requestId } }`
      // only, naming nothing of rede-demo. The lab ships with communities OFF (that would be
      // MODULE_DISABLED), so it is switched on for these reads only.
      const bare = async (res: Response) => {
        expect(res.status).toBe(404);
        const raw = await res.text();
        const body = JSON.parse(raw) as Envelope & { error: Record<string, unknown> };
        expect(Object.keys(body.error).sort()).toEqual(['code', 'message', 'requestId']);
        expect(body.error.code).toBe('NOT_FOUND');
        for (const leak of [tenantIds.demo, ...demoScopes.map((row) => row.id)]) {
          expect(raw).not.toContain(leak);
        }
      };
      await adminSql`
        insert into public.tenant_modules (tenant_id, module_key, enabled)
        values (${tenantIds.lab}::uuid, 'communities', true)
        on conflict (tenant_id, module_key) do update set enabled = true`;
      moduleFlags.invalidate(tenantIds.lab);
      try {
        for (const read of demoReads.slice(1)) {
          await bare(await request(read, tokens.labAdmin, { [TENANT_HOST_HEADER]: HOSTS.lab }));
        }
      } finally {
        await adminSql`
          update public.tenant_modules set enabled = false
           where tenant_id = ${tenantIds.lab}::uuid and module_key = 'communities'`;
        moduleFlags.invalidate(tenantIds.lab);
      }
      // The same body as an unknown uuid on the lab's own tenant.
      await bare(
        await request(
          '/v1/dashboard/owner/members/00000000-0000-4000-8000-00000000abcd',
          tokens.labAdmin,
          {
            [TENANT_HOST_HEADER]: HOSTS.lab,
          },
        ),
      );
      for (const read of demoReads) {
        const res = await request(read, tokens.demoAdmin, { [TENANT_HOST_HEADER]: HOSTS.lab });
        expect(res.status).toBe(403);
        expect(await code(res)).toBe('TENANT_HOST_MISMATCH');
      }
    } finally {
      await adminSql`
        delete from public.dashboard_snapshots
         where tenant_id in (${tenantIds.demo}::uuid, ${tenantIds.lab}::uuid)`;
      await adminSql`
        delete from public.dashboard_member_snapshots
         where tenant_id in (${tenantIds.demo}::uuid, ${tenantIds.lab}::uuid)`;
      await removeDashboardFixtures(DASH_FIXTURE);
    }
  });

  it('phase 08.7 sweep: dashboard activity — a rede-lab member reads only their own member row, naming no rede-demo membership, user or tenant id; a rede-demo session on the lab host is refused; beside the rede-demo member’s own read (08.7-03, D-463, T-08.7-09, INSIGHT-18)', async () => {
    // | Route                      | Negative asserted here                                              |
    // |----------------------------|---------------------------------------------------------------------|
    // | GET /v1/dashboard/activity | the lab member's answer is their own lab row: no rede-demo id, numbers equal to that row |
    // | GET /v1/dashboard/activity | a rede-demo member session on the lab host: 403 TENANT_HOST_MISMATCH |
    //
    // The route takes no parameter; the pgTAP side (a member lane sees only its own member row, a
    // shared identity's activity stays in its tenant) lives in `198-dashboard.sql` §8 and
    // `160-shared-identity.sql` fact 8.
    const path = '/v1/dashboard/activity';
    try {
      // quick 261019-jia: this sweep's own aged members (see agedDashboardMember).
      const demoActor = await agedDashboardMember('demo', 'activity-demo');
      const labActor = await agedDashboardMember('lab', 'activity-lab');
      expect(await rebuildDashboard(tenantIds.demo)).toBe('built');
      expect(await rebuildDashboard(tenantIds.lab)).toBe('built');

      // Positive control: the demo member's own read on its host is ready.
      const own = await request(path, demoActor.token, { [TENANT_HOST_HEADER]: HOSTS.demo });
      expect(own.status).toBe(200);
      expect(own.headers.get('cache-control')).toBe('no-store');
      expect(((await own.json()) as { state: string }).state).toBe('ready');

      // The lab member's read: their own lab row's numbers, nothing of rede-demo.
      const lab = await request(path, labActor.token, { [TENANT_HOST_HEADER]: HOSTS.lab });
      expect(lab.status).toBe(200);
      const labRaw = await lab.text();
      const labBody = JSON.parse(labRaw) as {
        state: string;
        likes: unknown;
        comments: unknown;
        weekStreak: number;
      };
      expect(labBody.state).toBe('ready');
      const [labRow] = await adminSql<
        { activity: { likes: unknown; comments: unknown; weekStreak: number } }[]
      >`
        select s.activity from public.dashboard_member_snapshots s
          join public.users u on u.id = s.user_id
         where s.tenant_id = ${tenantIds.lab}::uuid and u.email = ${labActor.email}`;
      expect(labRow).toBeDefined();
      expect(labBody.likes).toEqual(labRow?.activity.likes);
      expect(labBody.comments).toEqual(labRow?.activity.comments);
      expect(labBody.weekStreak).toBe(labRow?.activity.weekStreak);
      const demoIds = await adminSql<{ id: string }[]>`
        select id::text as id from public.memberships where tenant_id = ${tenantIds.demo}::uuid
        union all
        select user_id::text from public.memberships
         where tenant_id = ${tenantIds.demo}::uuid
           and user_id not in (select user_id from public.memberships where tenant_id = ${tenantIds.lab}::uuid)
        union all
        select id::text from public.communities where tenant_id = ${tenantIds.demo}::uuid`;
      expect(demoIds.length).toBeGreaterThan(0);
      for (const leak of [tenantIds.demo, ...demoIds.map((row) => row.id)]) {
        expect(labRaw).not.toContain(leak);
      }

      // A demo session on the lab host is refused before any dashboard code runs.
      const wrongHost = await request(path, tokens.demoMember, { [TENANT_HOST_HEADER]: HOSTS.lab });
      expect(wrongHost.status).toBe(403);
      expect(await code(wrongHost)).toBe('TENANT_HOST_MISMATCH');
    } finally {
      await adminSql`
        delete from public.dashboard_snapshots
         where tenant_id in (${tenantIds.demo}::uuid, ${tenantIds.lab}::uuid)`;
      await adminSql`
        delete from public.dashboard_member_snapshots
         where tenant_id in (${tenantIds.demo}::uuid, ${tenantIds.lab}::uuid)`;
      await removeDashboardFixtures(DASH_FIXTURE);
    }
  });

  it('phase 09 sweep: social follows — a rede-lab member follows within rede-lab (200), gets the bare 404 for a rede-demo membership on every route that names one, reads lists and counts that name nothing of rede-demo, and a session on the other host is refused on all six routes, each beside its positive control (09-02, FOLLOW-01..04, SOCIAL-10, T-09-03, T-09-04)', async () => {
    // | Route                                   | Negative asserted here                                          |
    // |-----------------------------------------|-----------------------------------------------------------------|
    // | PUT /v1/social/follows/{membershipId}   | a rede-demo membership id from a lab member: bare 404, no details |
    // | DELETE /v1/social/follows/{membershipId}| a rede-demo id: 200 following false (the caller's own row, nothing of demo touched) |
    // | POST /v1/social/follows/state           | a rede-demo id answers following false (no existence signal)   |
    // | GET /v1/social/me/followers|following   | the raw body names no rede-demo membership, user or tenant id  |
    // | GET /v1/social/members/{membershipId}   | a rede-demo id: bare 404; the counts of a lab member name no demo id |
    // | every route above                       | a session of the other tenant on this host: 403 TENANT_HOST_MISMATCH |
    //
    // `social` is ON for BOTH tenants for the case (it is OFF for rede-demo in the seed); both rows go
    // back in `finally`. The follows the case writes (lab member -> alvaro, demo member -> iris) are
    // removed by their follower in `finally` too, so the seeded graph the other suites read is intact.
    const restoreDemo = await withSocialEnabled('demo');
    const restoreLab = await withSocialEnabled('lab');
    const emailId = async (email: string) => {
      const [row] = await adminSql<{ user_id: string; id: string }[]>`
        select m.user_id, m.id from public.memberships m
          join public.users u on u.id = m.user_id
         where u.email = ${email}`;
      if (!row) throw new Error(`${email} is not seeded`);
      return { userId: row.user_id, membershipId: row.id };
    };
    const labMember = await emailId('member@rede-lab.local');
    const demoMember = await emailId('member@rede-demo.local');
    const alvaro = await emailId('alvaro.pinheiro@rede-lab.local');
    const iris = await emailId('iris.munoz@rede-demo.local');
    const six = (membershipId: string) =>
      [
        ['PUT', `/v1/social/follows/${membershipId}`],
        ['DELETE', `/v1/social/follows/${membershipId}`],
        ['GET', `/v1/social/members/${membershipId}`],
      ] as const;
    try {
      // Positive controls, one per tenant, on each tenant's own host.
      const labFollow = await send(
        'PUT',
        `/v1/social/follows/${alvaro.membershipId}`,
        tokens.labMember,
        HOSTS.lab,
      );
      expect(labFollow.status).toBe(200);
      expect(await labFollow.json()).toEqual({ following: true, followerCount: 1 });
      const demoFollow = await send(
        'PUT',
        `/v1/social/follows/${iris.membershipId}`,
        tokens.demoMember,
        HOSTS.demo,
      );
      expect(demoFollow.status).toBe(200);
      expect(await demoFollow.json()).toEqual({ following: true, followerCount: 1 });

      // The lab member names a rede-demo membership: the bare 404 on PUT and on the social read.
      for (const [method, path] of [
        six(demoMember.membershipId)[0],
        six(demoMember.membershipId)[2],
      ]) {
        const res = await send(method, path, tokens.labMember, HOSTS.lab);
        expect(res.status, `${method} ${path}`).toBe(404);
        const raw = await res.text();
        expect((JSON.parse(raw) as Envelope).error.details).toBeUndefined();
        expect((JSON.parse(raw) as Envelope).error.code).toBe('NOT_FOUND');
        expect(raw).not.toContain('rede-demo');
      }
      const iris404 = await send(
        'PUT',
        `/v1/social/follows/${iris.membershipId}`,
        tokens.labMember,
        HOSTS.lab,
      );
      expect(iris404.status).toBe(404);

      // DELETE of a rede-demo id from the lab: nothing existed, 200 following false, no demo row touched.
      const labDelete = await send(
        'DELETE',
        `/v1/social/follows/${iris.membershipId}`,
        tokens.labMember,
        HOSTS.lab,
      );
      expect(labDelete.status).toBe(200);
      expect(await labDelete.json()).toEqual({ following: false, followerCount: 0 });
      const [stillThere] = await adminSql<{ n: number }[]>`
        select count(*)::int as n from public.social_follows
         where follower_user_id = ${demoMember.userId}::uuid and followee_user_id = ${iris.userId}::uuid`;
      expect(stillThere?.n).toBe(1);

      // The batch state: the lab member's own followee is true, a rede-demo id is false.
      const state = await send('POST', '/v1/social/follows/state', tokens.labMember, HOSTS.lab, {
        membershipIds: [alvaro.membershipId, demoMember.membershipId, iris.membershipId],
      });
      expect(state.status).toBe(200);
      expect(
        ((await state.json()) as { items: { following: boolean }[] }).items.map((i) => i.following),
      ).toEqual([true, false, false]);

      // Lists and counts: every id and name of rede-demo, searched in the raw bodies.
      const demoIds = await adminSql<{ id: string }[]>`
        select id::text as id from public.memberships where tenant_id = ${tenantIds.demo}::uuid
        union all
        select user_id::text from public.memberships
         where tenant_id = ${tenantIds.demo}::uuid
           and user_id not in (select user_id from public.memberships where tenant_id = ${tenantIds.lab}::uuid)`;
      expect(demoIds.length).toBeGreaterThan(0);
      const labRaw = [
        await (await send('GET', '/v1/social/me/followers', tokens.labMember, HOSTS.lab)).text(),
        await (await send('GET', '/v1/social/me/following', tokens.labMember, HOSTS.lab)).text(),
        await (
          await send(
            'GET',
            `/v1/social/members/${alvaro.membershipId}`,
            tokens.labMember,
            HOSTS.lab,
          )
        ).text(),
      ];
      expect(labRaw[1]).toContain(alvaro.membershipId); // the lab member's own followee (control)
      for (const raw of labRaw) {
        for (const leak of [tenantIds.demo, ...demoIds.map((row) => row.id)]) {
          expect(raw).not.toContain(leak);
        }
        expect(raw).not.toContain('Íris');
      }
      // …and the reverse: the demo member's lists name no rede-lab id.
      const labIds = await adminSql<{ id: string }[]>`
        select id::text as id from public.memberships where tenant_id = ${tenantIds.lab}::uuid`;
      const demoRaw = [
        await (await send('GET', '/v1/social/me/followers', tokens.demoMember, HOSTS.demo)).text(),
        await (await send('GET', '/v1/social/me/following', tokens.demoMember, HOSTS.demo)).text(),
      ];
      expect(demoRaw[1]).toContain(iris.membershipId); // control
      for (const raw of demoRaw) {
        for (const leak of [tenantIds.lab, ...labIds.map((row) => row.id)]) {
          expect(raw).not.toContain(leak);
        }
      }
      // The demo member cannot reach the lab graph: alvaro is the bare 404 on the demo host.
      const reverse = await send(
        'GET',
        `/v1/social/members/${alvaro.membershipId}`,
        tokens.demoMember,
        HOSTS.demo,
      );
      expect(reverse.status).toBe(404);

      // The wrong host: a lab session on the demo host and a demo session on the lab host, all six routes.
      const sixRoutes = (membershipId: string): [string, string, unknown?][] => [
        ['PUT', `/v1/social/follows/${membershipId}`],
        ['DELETE', `/v1/social/follows/${membershipId}`],
        ['POST', '/v1/social/follows/state', { membershipIds: [membershipId] }],
        ['GET', '/v1/social/me/followers'],
        ['GET', '/v1/social/me/following'],
        ['GET', `/v1/social/members/${membershipId}`],
      ];
      for (const [method, path, body] of sixRoutes(alvaro.membershipId)) {
        const res = await send(method, path, tokens.labMember, HOSTS.demo, body);
        expect(res.status, `lab on demo: ${method} ${path}`).toBe(403);
        expect(await code(res)).toBe('TENANT_HOST_MISMATCH');
      }
      for (const [method, path, body] of sixRoutes(iris.membershipId)) {
        const res = await send(method, path, tokens.demoMember, HOSTS.lab, body);
        expect(res.status, `demo on lab: ${method} ${path}`).toBe(403);
        expect(await code(res)).toBe('TENANT_HOST_MISMATCH');
      }

      // The lab's own follow still answers 200 beside all of the above (positive control, last).
      const again = await send(
        'PUT',
        `/v1/social/follows/${alvaro.membershipId}`,
        tokens.labMember,
        HOSTS.lab,
      );
      expect(again.status).toBe(200);
    } finally {
      await adminSql`
        delete from public.social_follows
         where (follower_user_id = ${labMember.userId}::uuid and followee_user_id = ${alvaro.userId}::uuid)
            or (follower_user_id = ${demoMember.userId}::uuid and followee_user_id = ${iris.userId}::uuid)`;
      await restoreLab();
      await restoreDemo();
    }
  });

  it('phase 09 sweep: feed social gate — a rede-lab member cannot read, like, comment on, list the comments of, or get playback for a rede-demo member post (bare 404 each), a rede-demo session on the lab host is refused with TENANT_HOST_MISMATCH, and the lab follower’s 200 sits beside them as the positive control (09-05, SOCIAL-06, SOCIAL-10, T-09-09, T-09-14, T-09-16, T-09-17)', async () => {
    // | Route                                       | Negative asserted here                                       |
    // |---------------------------------------------|--------------------------------------------------------------|
    // | GET /v1/feed/posts/{postId}                 | a rede-demo member post from a lab member: bare 404, no body leak |
    // | POST|DELETE /v1/feed/posts/{postId}/like    | a rede-demo member post: bare 404                            |
    // | GET|POST /v1/feed/posts/{postId}/comments   | a rede-demo member post: bare 404; nothing is written        |
    // | POST|DELETE /v1/feed/comments/{id}/like     | a rede-demo comment: bare 404                                |
    // | GET /v1/feed/comments/{id}/replies|thread   | a rede-demo comment: bare 404                                |
    // | GET /v1/media/{assetId}/playback            | a video only a rede-demo member post carries: bare 404       |
    // | every route above                           | a rede-demo session on the lab host: 403 TENANT_HOST_MISMATCH |
    //
    // `social` is ON for BOTH tenants for the case; the rows go back in `finally`. Positive controls:
    // the lab follower (alvaro follows helena in the seed) reads the lab post, comments on it and gets
    // playback tokens for the lab video; the lab stranger (member@rede-lab.local) meets the locked
    // answer (403 follow_required) for the LAB post, which is exactly what the demo post must never
    // be for him. Every fixture carries the case's prefix and is removed in `finally`.
    const tag = `iso09-5-${RUN}`;
    const restoreDemo = await withSocialEnabled('demo');
    const restoreLab = await withSocialEnabled('lab');
    const userOf = async (email: string) => {
      const [row] = await adminSql<
        { id: string }[]
      >`select id from public.users where email = ${email}`;
      if (!row) throw new Error(`${email} is not seeded`);
      return row.id;
    };
    const iris = await userOf('iris.munoz@rede-demo.local');
    const helena = await userOf('helena.kuster@rede-lab.local');
    const alvaroToken = await signInAs('alvaro.pinheiro@rede-lab.local', SEED_PASSWORD);
    const video = async (tenantId: string, ownerId: string) => {
      const [row] = await adminSql<{ id: string }[]>`
        insert into public.media_assets
          (tenant_id, owner_user_id, kind, purpose, status, provider, provider_asset_id, playback_id,
           mime, bytes, duration_seconds, aspect_ratio, filename, ready_at)
        values (${tenantId}::uuid, ${ownerId}::uuid, 'video', 'post', 'ready', 'fake',
                ${`fake-${crypto.randomUUID()}`}, ${`pb-${crypto.randomUUID()}`},
                'video/mp4', 1048576, 15, '9:16', ${`${tag}.mp4`}, now())
        returning id`;
      return row?.id ?? '';
    };
    const memberPost = async (tenantId: string, authorId: string, assetId: string) => {
      const [post] = await adminSql<{ id: string }[]>`
        insert into public.feed_posts (tenant_id, author_user_id, caption, visibility, media_kind)
        values (${tenantId}::uuid, ${authorId}::uuid, ${`${tag} post`}, 'followers', 'video')
        returning id`;
      const postId = post?.id ?? '';
      await adminSql`
        insert into public.feed_post_media
          (tenant_id, post_id, post_media_kind, media_asset_id, kind, position)
        values (${tenantId}::uuid, ${postId}::uuid, 'video', ${assetId}::uuid, 'video', 0)`;
      const [comment] = await adminSql<{ id: string }[]>`
        insert into public.feed_comments (tenant_id, post_id, author_user_id, body, depth, parent_id, parent_depth, parent_target_kind)
        values (${tenantId}::uuid, ${postId}::uuid, ${authorId}::uuid, ${`${tag} comentario`}, 0, null, null, null)
        returning id`;
      const [reply] = await adminSql<{ id: string }[]>`
        insert into public.feed_comments (tenant_id, post_id, author_user_id, body, depth, parent_id, parent_depth, parent_target_kind)
        values (${tenantId}::uuid, ${postId}::uuid, ${authorId}::uuid, ${`${tag} resposta`}, 1, ${comment?.id ?? null}::uuid, 0, 'post')
        returning id`;
      return { postId, commentId: comment?.id ?? '', replyId: reply?.id ?? '' };
    };
    const sweepFixtures = async () => {
      await adminSql`delete from public.feed_posts where caption like ${`${tag}%`}`;
      await adminSql`delete from public.media_assets where filename = ${`${tag}.mp4`}`;
    };
    await sweepFixtures();
    try {
      const demoAsset = await video(tenantIds.demo, iris);
      const labAsset = await video(tenantIds.lab, helena);
      const demoFx = await memberPost(tenantIds.demo, iris, demoAsset);
      const labFx = await memberPost(tenantIds.lab, helena, labAsset);
      const countRows = async () => {
        const [row] = await adminSql<{ comments: number; likes: number }[]>`
          select (select count(*)::int from public.feed_comments where body like ${`${tag}%`}) as comments,
                 (select count(*)::int from public.feed_likes
                   where post_id in (${demoFx.postId}::uuid, ${labFx.postId}::uuid)) as likes`;
        return row;
      };
      const before = await countRows();

      // Positive controls on the LAB: the follower reads, comments and gets playback; the stranger meets the lock.
      const control = await send('GET', `/v1/feed/posts/${labFx.postId}`, alvaroToken, HOSTS.lab);
      expect(control.status).toBe(200);
      const controlComment = await send(
        'POST',
        `/v1/feed/posts/${labFx.postId}/comments`,
        alvaroToken,
        HOSTS.lab,
        { body: `${tag} do seguidor` },
      );
      expect(controlComment.status).toBe(201);
      const controlPlayback = await send(
        'GET',
        `/v1/media/${labAsset}/playback`,
        alvaroToken,
        HOSTS.lab,
      );
      expect(controlPlayback.status).toBe(200);
      const lock = await send('GET', `/v1/feed/posts/${labFx.postId}`, tokens.labMember, HOSTS.lab);
      expect(lock.status).toBe(403);
      expect(((await lock.json()) as Envelope).error.details).toMatchObject({
        access: 'follow_required',
      });
      const strangerPlayback = await send(
        'GET',
        `/v1/media/${labAsset}/playback`,
        tokens.labMember,
        HOSTS.lab,
      );
      expect(strangerPlayback.status).toBe(404);

      // The negatives: a lab member (the stranger AND the follower) on every demo id.
      const demoRoutes: [string, string, unknown?][] = [
        ['GET', `/v1/feed/posts/${demoFx.postId}`],
        ['POST', `/v1/feed/posts/${demoFx.postId}/like`],
        ['DELETE', `/v1/feed/posts/${demoFx.postId}/like`],
        ['GET', `/v1/feed/posts/${demoFx.postId}/comments`],
        ['POST', `/v1/feed/posts/${demoFx.postId}/comments`, { body: `${tag} invasor` }],
        ['POST', `/v1/feed/comments/${demoFx.commentId}/like`],
        ['DELETE', `/v1/feed/comments/${demoFx.commentId}/like`],
        ['GET', `/v1/feed/comments/${demoFx.commentId}/replies`],
        ['GET', `/v1/feed/comments/${demoFx.replyId}/thread`],
        ['GET', `/v1/media/${demoAsset}/playback`],
      ];
      for (const token of [tokens.labMember, alvaroToken]) {
        for (const [method, path, body] of demoRoutes) {
          const res = await send(method, path, token, HOSTS.lab, body);
          const raw = await res.text();
          expect(res.status, `lab on demo id: ${method} ${path}`).toBe(404);
          const parsed = JSON.parse(raw) as Envelope;
          expect(parsed.error.code, `${method} ${path}`).toBe('NOT_FOUND');
          expect(parsed.error.details, `${method} ${path}`).toBeUndefined();
          expect(raw).not.toContain('follow_required');
          expect(raw).not.toContain(`${tag} post`);
          expect(raw).not.toContain(`${tag} comentario`);
        }
      }
      // The demo post is untouched by all of the above (nothing written, nothing counted).
      const after = await countRows();
      expect(after?.likes).toBe(before?.likes);
      expect(after?.comments).toBe((before?.comments ?? 0) + 1); // only the positive control's comment

      // The wrong host: a demo session on the lab host, on the lab post and on a demo id alike.
      for (const [method, path, body] of [
        ['GET', `/v1/feed/posts/${labFx.postId}`],
        ['POST', `/v1/feed/posts/${labFx.postId}/like`],
        ['GET', `/v1/feed/posts/${labFx.postId}/comments`],
        ['GET', `/v1/feed/posts/${demoFx.postId}`],
        ['GET', `/v1/media/${labAsset}/playback`],
      ] as [string, string, unknown?][]) {
        const res = await send(method, path, tokens.demoMember, HOSTS.lab, body);
        expect(res.status, `demo on lab: ${method} ${path}`).toBe(403);
        expect(await code(res)).toBe('TENANT_HOST_MISMATCH');
      }

      // The positive control, last: the lab follower still reads the lab post.
      const last = await send('GET', `/v1/feed/posts/${labFx.postId}`, alvaroToken, HOSTS.lab);
      expect(last.status).toBe(200);
    } finally {
      await sweepFixtures();
      await restoreLab();
      await restoreDemo();
    }
  });

  it('phase 09 sweep: explorar and directory — a rede-lab member’s Explorar, Reels “Todos”, post reads and member directory name nothing of rede-demo (and the reverse), a rede-demo member cannot read a rede-lab member post by id, and a session on the other host is refused with TENANT_HOST_MISMATCH on the scope read, the Reels read and the directory, each beside its positive control (09-13, SOCIAL-10, T-09-07)', async () => {
    // | Route                                 | Negative asserted here                                              |
    // |---------------------------------------|---------------------------------------------------------------------|
    // | GET /v1/feed?scope=explorar           | the lab follower's page lists his followee's lab post and no demo post; the demo member's the reverse |
    // | GET /v1/feed?media=video (Reels Todos)| the lab follower's page lists the lab member video and no demo video; the demo member's the reverse |
    // | GET /v1/feed/posts/{postId}           | a demo member post from a lab member (and the reverse): bare 404, no details |
    // | GET /v1/members?limit=50              | the lab directory names no demo membership, user, tenant id or display name; the demo directory names no lab one |
    // | the three reads above                 | a session of the other tenant on this host: 403 TENANT_HOST_MISMATCH |
    //
    // `social` is ON for BOTH tenants for the case (it is OFF for rede-demo in the seed); both rows go
    // back in `finally`. The demo member follows iris so that the demo side has its own positive
    // control; the seeded lab edge (alvaro -> helena) is read, never written. Every fixture carries the
    // case's prefix and is removed in `finally`, so files running in parallel never see its rows.
    const tag = `iso09-13-${RUN}`;
    const restoreDemo = await withSocialEnabled('demo');
    const restoreLab = await withSocialEnabled('lab');
    const person = async (email: string) => {
      const [row] = await adminSql<{ user_id: string; id: string }[]>`
        select m.user_id, m.id from public.memberships m
          join public.users u on u.id = m.user_id
         where u.email = ${email} and m.deleted_at is null`;
      if (!row) throw new Error(`${email} is not seeded`);
      return { userId: row.user_id, membershipId: row.id };
    };
    const iris = await person('iris.munoz@rede-demo.local');
    const demoMember = await person('member@rede-demo.local');
    const helena = await person('helena.kuster@rede-lab.local');
    const alvaro = await person('alvaro.pinheiro@rede-lab.local');
    const alvaroToken = await signInAs('alvaro.pinheiro@rede-lab.local', SEED_PASSWORD);
    const [seededEdge] = await adminSql<{ n: number }[]>`
      select count(*)::int as n from public.social_follows
       where follower_user_id = ${alvaro.userId}::uuid and followee_user_id = ${helena.userId}::uuid`;
    expect(seededEdge?.n, 'the seed makes alvaro follow helena').toBe(1);

    const video = async (tenantId: string, ownerId: string) => {
      const [row] = await adminSql<{ id: string }[]>`
        insert into public.media_assets
          (tenant_id, owner_user_id, kind, purpose, status, provider, provider_asset_id, playback_id,
           mime, bytes, duration_seconds, aspect_ratio, filename, ready_at)
        values (${tenantId}::uuid, ${ownerId}::uuid, 'video', 'post', 'ready', 'fake',
                ${`fake-${crypto.randomUUID()}`}, ${`pb-${crypto.randomUUID()}`},
                'video/mp4', 1048576, 15, '9:16', ${`${tag}.mp4`}, now())
        returning id`;
      return row?.id ?? '';
    };
    const textPost = async (tenantId: string, authorId: string, label: string) => {
      const [post] = await adminSql<{ id: string }[]>`
        insert into public.feed_posts (tenant_id, author_user_id, caption, visibility)
        values (${tenantId}::uuid, ${authorId}::uuid, ${`${tag} ${label}`}, 'followers')
        returning id`;
      return post?.id ?? '';
    };
    const videoPost = async (tenantId: string, authorId: string, label: string) => {
      const assetId = await video(tenantId, authorId);
      const [post] = await adminSql<{ id: string }[]>`
        insert into public.feed_posts (tenant_id, author_user_id, caption, visibility, media_kind)
        values (${tenantId}::uuid, ${authorId}::uuid, ${`${tag} ${label}`}, 'followers', 'video')
        returning id`;
      const postId = post?.id ?? '';
      await adminSql`
        insert into public.feed_post_media
          (tenant_id, post_id, post_media_kind, media_asset_id, kind, position)
        values (${tenantId}::uuid, ${postId}::uuid, 'video', ${assetId}::uuid, 'video', 0)`;
      return postId;
    };
    const sweepFixtures = async () => {
      await adminSql`delete from public.feed_posts where caption like ${`${tag}%`}`;
      await adminSql`delete from public.media_assets where filename = ${`${tag}.mp4`}`;
      await adminSql`
        delete from public.social_follows
         where follower_user_id = ${demoMember.userId}::uuid and followee_user_id = ${iris.userId}::uuid`;
    };
    const idsOf = async (res: Response) =>
      ((await res.json()) as { items: { id: string }[] }).items.map((item) => item.id);
    const directory = async (token: string, host: string) => {
      const res = await send('GET', '/v1/members?limit=50', token, host);
      expect(res.status, `directory on ${host}`).toBe(200);
      const raw = await res.text();
      return {
        raw,
        ids: (JSON.parse(raw) as { items: { membershipId: string }[] }).items.map(
          (item) => item.membershipId,
        ),
      };
    };
    await sweepFixtures();
    try {
      const demoText = await textPost(tenantIds.demo, iris.userId, 'post demo');
      const labText = await textPost(tenantIds.lab, helena.userId, 'post lab');
      const demoVideo = await videoPost(tenantIds.demo, iris.userId, 'video demo');
      const labVideo = await videoPost(tenantIds.lab, helena.userId, 'video lab');
      await adminSql`
        insert into public.social_follows (tenant_id, follower_user_id, followee_user_id)
        values (${tenantIds.demo}::uuid, ${demoMember.userId}::uuid, ${iris.userId}::uuid)
        on conflict do nothing`;

      // Explorar: each follower reads his own tenant's posts (the positive control) and none of the other's.
      const labExplorar = await send(
        'GET',
        '/v1/feed?scope=explorar&limit=25',
        alvaroToken,
        HOSTS.lab,
      );
      expect(labExplorar.status).toBe(200);
      const labExplorarIds = await idsOf(labExplorar);
      expect(labExplorarIds).toEqual(expect.arrayContaining([labText, labVideo]));
      expect(labExplorarIds).not.toContain(demoText);
      expect(labExplorarIds).not.toContain(demoVideo);

      const demoExplorar = await send(
        'GET',
        '/v1/feed?scope=explorar&limit=25',
        tokens.demoMember,
        HOSTS.demo,
      );
      expect(demoExplorar.status).toBe(200);
      const demoExplorarIds = await idsOf(demoExplorar);
      expect(demoExplorarIds).toEqual(expect.arrayContaining([demoText, demoVideo]));
      expect(demoExplorarIds).not.toContain(labText);
      expect(demoExplorarIds).not.toContain(labVideo);

      // …and a lab stranger (no edge to helena) reads neither lab member post: following, not tenancy, gates it.
      const strangerExplorar = await idsOf(
        await send('GET', '/v1/feed?scope=explorar&limit=25', tokens.labMember, HOSTS.lab),
      );
      expect(strangerExplorar).not.toContain(labText);
      expect(strangerExplorar).not.toContain(demoText);

      // Reels 'Todos' (the video page): the followee's video for the follower, the other tenant's for nobody.
      const labReels = await send('GET', '/v1/feed?media=video&limit=25', alvaroToken, HOSTS.lab);
      expect(labReels.status).toBe(200);
      const labReelsIds = await idsOf(labReels);
      expect(labReelsIds).toContain(labVideo);
      expect(labReelsIds).not.toContain(demoVideo);
      const demoReels = await send(
        'GET',
        '/v1/feed?media=video&limit=25',
        tokens.demoMember,
        HOSTS.demo,
      );
      expect(demoReels.status).toBe(200);
      const demoReelsIds = await idsOf(demoReels);
      expect(demoReelsIds).toContain(demoVideo);
      expect(demoReelsIds).not.toContain(labVideo);

      // Post reads by id: own tenant 200 (follower), the other tenant's member post a bare 404.
      const own = await send('GET', `/v1/feed/posts/${labText}`, alvaroToken, HOSTS.lab);
      expect(own.status).toBe(200);
      const demoOwn = await send(
        'GET',
        `/v1/feed/posts/${demoText}`,
        tokens.demoMember,
        HOSTS.demo,
      );
      expect(demoOwn.status).toBe(200);
      for (const [token, host, postId, label] of [
        [alvaroToken, HOSTS.lab, demoText, 'lab on a demo member post'],
        [alvaroToken, HOSTS.lab, demoVideo, 'lab on a demo member video'],
        [tokens.demoMember, HOSTS.demo, labText, 'demo on a lab member post'],
        [tokens.demoMember, HOSTS.demo, labVideo, 'demo on a lab member video'],
      ] as const) {
        const res = await send('GET', `/v1/feed/posts/${postId}`, token, host);
        const raw = await res.text();
        expect(res.status, label).toBe(404);
        const parsed = JSON.parse(raw) as Envelope;
        expect(parsed.error.code, label).toBe('NOT_FOUND');
        expect(parsed.error.details, label).toBeUndefined();
        expect(raw, label).not.toContain('follow_required');
        expect(raw, label).not.toContain(tag);
      }

      // The directory: each side lists its own members (control) and names nothing of the other.
      const labDirectory = await directory(alvaroToken, HOSTS.lab);
      expect(labDirectory.ids).toEqual(expect.arrayContaining([helena.membershipId]));
      const demoDirectory = await directory(tokens.demoMember, HOSTS.demo);
      expect(demoDirectory.ids).toEqual(expect.arrayContaining([iris.membershipId]));
      const demoNames = await adminSql<{ needle: string }[]>`
        select m.id::text as needle from public.memberships m where m.tenant_id = ${tenantIds.demo}::uuid
        union all
        select p.display_name from public.member_profiles p
         where p.tenant_id = ${tenantIds.demo}::uuid and length(p.display_name) > 4
        union all select ${tenantIds.demo}`;
      const labNames = await adminSql<{ needle: string }[]>`
        select m.id::text as needle from public.memberships m where m.tenant_id = ${tenantIds.lab}::uuid
        union all
        select p.display_name from public.member_profiles p
         where p.tenant_id = ${tenantIds.lab}::uuid and length(p.display_name) > 4
        union all select ${tenantIds.lab}`;
      const labOnly = new Set(labNames.map((row) => row.needle));
      const demoOnly = new Set(demoNames.map((row) => row.needle));
      for (const row of demoNames) {
        if (labOnly.has(row.needle)) continue; // a name both tenants happen to share proves nothing
        expect(labDirectory.raw, `lab directory names ${row.needle}`).not.toContain(row.needle);
      }
      for (const row of labNames) {
        if (demoOnly.has(row.needle)) continue;
        expect(demoDirectory.raw, `demo directory names ${row.needle}`).not.toContain(row.needle);
      }

      // The wrong host: the other tenant's session on the scope read, the Reels read and the directory.
      for (const path of [
        '/v1/feed?scope=explorar',
        '/v1/feed?media=video',
        '/v1/members?limit=50',
      ]) {
        const labOnDemo = await send('GET', path, alvaroToken, HOSTS.demo);
        expect(labOnDemo.status, `lab on demo: ${path}`).toBe(403);
        expect(await code(labOnDemo)).toBe('TENANT_HOST_MISMATCH');
        const demoOnLab = await send('GET', path, tokens.demoMember, HOSTS.lab);
        expect(demoOnLab.status, `demo on lab: ${path}`).toBe(403);
        expect(await code(demoOnLab)).toBe('TENANT_HOST_MISMATCH');
      }

      // The positive control, last: the follower still reads his followee in Explorar.
      const last = await send('GET', '/v1/feed?scope=explorar&limit=25', alvaroToken, HOSTS.lab);
      expect(last.status).toBe(200);
      expect(await idsOf(last)).toContain(labText);
    } finally {
      await sweepFixtures();
      await restoreLab();
      await restoreDemo();
    }
  });

  it('phase 09.1 sweep: payments admin — a rede-lab admin’s overview names no rede-demo product id, webhook URL or integration, the gate preview counts only rede-lab members, and a rede-lab admin on the rede-demo host is refused with TENANT_HOST_MISMATCH on every payments route, a rede-demo access or store product id from a rede-lab admin is the bare 404 and changes nothing, and a rede-demo gateway product id cannot be registered by rede-lab, each beside the rede-lab admin’s own call (09.1-09, PAY-01, PAY-29, T-09.1-40, T-09.1-41, T-09.1-42)', async () => {
    // | Route                          | Negative asserted here                                                        |
    // |--------------------------------|-------------------------------------------------------------------------------|
    // | GET /v1/payments/overview      | no rede-demo access product id, integration id, gateway product id or webhook handle |
    // | GET /v1/payments/gate/preview  | the count is the rede-lab figure (computed here from rows), not the rede-demo one |
    // | PUT /v1/payments/integration   | on the demo host with a lab admin: 403 TENANT_HOST_MISMATCH, nothing written  |
    // | PUT /v1/payments/gate          | on the demo host with a lab admin: 403 TENANT_HOST_MISMATCH, nothing written  |
    // | POST /v1/payments/access-products | on the demo host with a lab admin: 403, nothing written; the lab admin's own registration answers 201 |
    // | the routes                     | the lab admin's own call answers 200 beside each refusal                      |
    //
    // `payments` is ON for BOTH tenants for the case and both rows go back in `finally`. The demo side
    // carries an integration and an access product of its own; the lab side starts empty.
    const prior = new Map<string, { enabled: boolean; settings: Record<string, unknown> } | null>();
    for (const tenantId of [tenantIds.demo, tenantIds.lab]) {
      const [row] = await adminSql<{ enabled: boolean; settings: Record<string, unknown> }[]>`
        select enabled, settings from public.tenant_modules
         where tenant_id = ${tenantId}::uuid and module_key = 'payments'`;
      prior.set(tenantId, row ?? null);
      await setPaymentsRow(tenantId, { enabled: true, settings: {} });
      moduleFlags.invalidate(tenantId);
    }
    const sweepFixtures = async () => {
      for (const tenantId of [tenantIds.demo, tenantIds.lab]) {
        await removePaymentMappings(tenantId);
        await removePaymentIntegrations(tenantId);
      }
    };
    await sweepFixtures();
    const restoreDemoStore = await withStoreEnabled('demo');
    try {
      const demoIntegration = await seedPaymentIntegration(tenantIds.demo);
      const demoStoreRes = await send('POST', '/v1/store/products', tokens.demoAdmin, HOSTS.demo, {
        name: `iso0919-${RUN}`,
        priceCents: 1000,
        communityIds: [],
      });
      expect(demoStoreRes.status).toBe(201);
      const demoStoreProduct = ((await demoStoreRes.json()) as { id: string }).id;
      const demoProduct = await seedPaymentMapping(tenantIds.demo, {
        kind: 'access',
        name: 'Acesso da demo',
        externalProductId: `iso0919-demo-${RUN}`,
        checkoutUrl: 'https://pay.example.com/demo-checkout',
      });
      const [demoRow] = await adminSql<{ id: string }[]>`
        select id::text as id from public.payment_products
         where tenant_id = ${tenantIds.demo}::uuid and kind = 'access'`;
      expect(demoRow?.id).toBe(demoProduct.id);

      // Positive control first: the lab admin's own overview answers 200 and describes the lab.
      const own = await send('GET', '/v1/payments/overview', tokens.labAdmin, HOSTS.lab);
      expect(own.status).toBe(200);
      const ownRaw = await own.text();
      const ownBody = JSON.parse(ownRaw) as {
        integration: { connected: boolean; provider: string };
        accessProducts: { id: string }[];
      };
      expect(ownBody.integration.connected).toBe(false);
      expect(ownBody.accessProducts).toEqual([]);
      expect(ownRaw).not.toContain(demoProduct.id);
      expect(ownRaw).not.toContain(demoIntegration.id);
      expect(ownRaw).not.toContain(`iso0919-demo-${RUN}`);
      expect(ownRaw).not.toContain('demo-checkout');

      // …and the demo admin's overview is the demo's (the control on the other side).
      const demoOwn = await send('GET', '/v1/payments/overview', tokens.demoAdmin, HOSTS.demo);
      expect(demoOwn.status).toBe(200);
      const demoRaw = await demoOwn.text();
      expect(demoRaw).toContain(demoProduct.id);
      expect(demoRaw).toContain(demoIntegration.id);

      // The preview is the lab figure: members of rede-lab with no access row of any kind.
      const [labExpected] = await adminSql<{ n: number }[]>`
        select count(*)::int as n
          from public.memberships m join public.users u on u.id = m.user_id
         where m.tenant_id = ${tenantIds.lab}::uuid
           and m.role = 'member' and m.status = 'active'
           and m.blocked_at is null and m.deleted_at is null
           and not exists (select 1 from public.access_grants g
                            where g.tenant_id = m.tenant_id and g.email = lower(btrim(u.email)))`;
      // …and the gateway-cut figure, from rows of the lab tenant only (an independent predicate).
      const [labCutRow] = await adminSql<{ n: number }[]>`
        select count(*)::int as n
          from public.memberships m join public.users u on u.id = m.user_id
         where m.tenant_id = ${tenantIds.lab}::uuid
           and m.role = 'member' and m.status = 'active'
           and m.blocked_at is null and m.deleted_at is null
           and exists (select 1 from public.access_grants g
                        where g.tenant_id = m.tenant_id and g.email = lower(btrim(u.email))
                          and g.source = 'gateway' and g.status = 'inactive')
           and not exists (select 1 from public.access_grants g
                            where g.tenant_id = m.tenant_id and g.email = lower(btrim(u.email))
                              and g.source = 'gateway' and g.status = 'active')
           and not exists (select 1 from public.access_grants g
                            where g.tenant_id = m.tenant_id and g.email = lower(btrim(u.email))
                              and g.source = 'manual' and g.status = 'blocked')`;
      const labCut = labCutRow?.n;
      const labPreview = await send('GET', '/v1/payments/gate/preview', tokens.labAdmin, HOSTS.lab);
      expect(labPreview.status).toBe(200);
      expect(await labPreview.json()).toEqual({ count: labExpected?.n, gatewayCut: labCut });

      // T-09.1-101: a gateway `inactive` row of the OTHER tenant for the e-mail of a live lab member
      // changes neither of the lab's figures (the positive control is the equality just above).
      const [labMember] = await adminSql<{ email: string }[]>`
        select lower(btrim(u.email)) as email
          from public.memberships m join public.users u on u.id = m.user_id
         where m.tenant_id = ${tenantIds.lab}::uuid
           and m.role = 'member' and m.status = 'active'
           and m.blocked_at is null and m.deleted_at is null
         limit 1`;
      expect(labMember?.email).toBeTruthy();
      const foreignRef = `iso0921-${RUN}`;
      await adminSql`
        insert into public.access_grants (tenant_id, email, source, status, provider, external_ref)
        values (${tenantIds.demo}::uuid, ${labMember?.email ?? ''}, 'gateway', 'inactive', 'fake', ${foreignRef})`;
      try {
        const again = await send('GET', '/v1/payments/gate/preview', tokens.labAdmin, HOSTS.lab);
        expect(again.status).toBe(200);
        expect(await again.json()).toEqual({ count: labExpected?.n, gatewayCut: labCut });
      } finally {
        await adminSql`
          delete from public.access_grants
           where tenant_id = ${tenantIds.demo}::uuid and external_ref = ${foreignRef}`;
      }

      // The lab admin on the DEMO host is refused on all four routes; the lab admin's own calls
      // (the controls) answer beside each refusal, and the refusals write nothing.
      const wrongHost = [
        ['GET', '/v1/payments/overview', undefined],
        ['PUT', '/v1/payments/integration', { token: 'must-not-be-saved' }],
        ['GET', '/v1/payments/gate/preview', undefined],
        ['PUT', '/v1/payments/gate', { required: false }],
        ['POST', '/v1/payments/access-products', { name: 'Nao', externalProductId: 'iso-no' }],
        ['PATCH', `/v1/payments/access-products/${demoProduct.id}`, { name: 'Nao' }],
        ['DELETE', `/v1/payments/access-products/${demoProduct.id}`, undefined],
        ['GET', `/v1/payments/store-products/${demoStoreProduct}`, undefined],
        ['PUT', `/v1/payments/store-products/${demoStoreProduct}`, { externalProductId: 'iso-no' }],
        ['DELETE', `/v1/payments/store-products/${demoStoreProduct}`, undefined],
      ] as const;
      for (const [method, path, body] of wrongHost) {
        const refused = await send(method, path, tokens.labAdmin, HOSTS.demo, body);
        expect(refused.status, `${method} ${path} on the demo host`).toBe(403);
        expect(((await refused.json()) as Envelope).error.code).toBe('TENANT_HOST_MISMATCH');
      }
      const [demoIntegrations] = await adminSql<{ n: number }[]>`
        select count(*)::int as n from public.payment_integrations
         where tenant_id = ${tenantIds.demo}::uuid`;
      expect(demoIntegrations?.n).toBe(1);
      const controls = [
        ['GET', '/v1/payments/overview', undefined],
        ['PUT', '/v1/payments/integration', { token: 'lab-own-token' }],
        ['GET', '/v1/payments/gate/preview', undefined],
        ['PUT', '/v1/payments/gate', { required: false }],
      ] as const;
      for (const [method, path, body] of controls) {
        const ok = await send(method, path, tokens.labAdmin, HOSTS.lab, body);
        expect(ok.status, `${method} ${path} on its own host`).toBe(200);
      }
      const labProduct = await send(
        'POST',
        '/v1/payments/access-products',
        tokens.labAdmin,
        HOSTS.lab,
        { name: 'Acesso do lab', externalProductId: `iso0919-lab-${RUN}` },
      );
      expect(labProduct.status).toBe(201);
      const demoProducts = await adminSql<{ id: string }[]>`
        select id::text as id from public.payment_products
         where tenant_id = ${tenantIds.demo}::uuid and kind = 'access'`;
      expect(demoProducts.map((row) => row.id)).toEqual([demoProduct.id]);
      const labProductId = ((await labProduct.json()) as { id: string }).id;

      // A rede-demo access product id from a rede-lab admin: the bare 404 on PATCH and DELETE, and the
      // demo row is exactly what it was (re-read with the admin connection).
      const demoBefore = await adminSql`
        select id::text as id, name, external_product_id, checkout_url, updated_at
          from public.payment_products where id = ${demoProduct.id}::uuid`;
      for (const [method, body] of [
        ['PATCH', { name: 'Invadido', checkoutUrl: 'https://evil.example.com/x' }],
        ['DELETE', undefined],
      ] as const) {
        const res = await send(
          method,
          `/v1/payments/access-products/${demoProduct.id}`,
          tokens.labAdmin,
          HOSTS.lab,
          body,
        );
        expect(res.status, `${method} a demo access product`).toBe(404);
        const envelope = (await res.json()) as Envelope;
        expect(envelope.error.code).toBe('NOT_FOUND');
        expect(envelope.error).not.toHaveProperty('details');
      }
      const demoAfter = await adminSql`
        select id::text as id, name, external_product_id, checkout_url, updated_at
          from public.payment_products where id = ${demoProduct.id}::uuid`;
      expect(demoAfter).toEqual(demoBefore);
      // The lab admin's own product answers beside the refusals.
      const patched = await send(
        'PATCH',
        `/v1/payments/access-products/${labProductId}`,
        tokens.labAdmin,
        HOSTS.lab,
        { name: 'Acesso do lab 2' },
      );
      expect(patched.status).toBe(200);

      // A rede-demo STORE product id from a rede-lab admin: the bare 404 on GET, PUT and DELETE.
      for (const method of ['GET', 'PUT', 'DELETE'] as const) {
        const res = await send(
          method,
          `/v1/payments/store-products/${demoStoreProduct}`,
          tokens.labAdmin,
          HOSTS.lab,
          method === 'PUT' ? { externalProductId: `iso0919-store-${RUN}` } : undefined,
        );
        expect(res.status, `${method} a demo store product`).toBe(404);
        const envelope = (await res.json()) as Envelope;
        expect(envelope.error.code).toBe('NOT_FOUND');
        expect(envelope.error).not.toHaveProperty('details');
      }
      const [mapped] = await adminSql<{ n: number }[]>`
        select count(*)::int as n from public.payment_products
         where kind = 'store_product' and target_id = ${demoStoreProduct}::uuid`;
      expect(mapped?.n).toBe(0);
      // The demo admin maps its own store product (the control on the demo side).
      const demoMapped = await send(
        'PUT',
        `/v1/payments/store-products/${demoStoreProduct}`,
        tokens.demoAdmin,
        HOSTS.demo,
        { externalProductId: `iso0919-store-${RUN}` },
      );
      expect(demoMapped.status).toBe(200);

      // A rede-demo gateway product id cannot be registered by rede-lab, and the refusal names no tenant.
      // The uniqueness is per provider, so the demo product is registered under the provider the lab
      // admin's own registrations use (its overview names it).
      const labProvider = ownBody.integration.provider;
      await seedPaymentMapping(tenantIds.demo, {
        kind: 'access',
        name: 'Acesso da demo, mesmo gateway',
        provider: labProvider,
        externalProductId: `iso0919-taken-${RUN}`,
      });
      const taken = await send('POST', '/v1/payments/access-products', tokens.labAdmin, HOSTS.lab, {
        name: 'Roubado',
        externalProductId: `iso0919-taken-${RUN}`,
      });
      expect(taken.status).toBe(409);
      const takenRaw = await taken.text();
      expect((JSON.parse(takenRaw) as Envelope).error.details).toEqual({
        payments: 'gateway_product_taken',
      });
      expect(takenRaw).not.toMatch(/rede-demo|Rede Demo/i);
      expect(takenRaw).not.toContain(tenantIds.demo);
      // The save wrote the LAB integration and left the demo's untouched.
      const [labIntegrations] = await adminSql<{ n: number }[]>`
        select count(*)::int as n from public.payment_integrations
         where tenant_id = ${tenantIds.lab}::uuid`;
      expect(labIntegrations?.n).toBe(1);
      const [demoUntouched] = await adminSql<{ id: string }[]>`
        select id::text as id from public.payment_integrations
         where tenant_id = ${tenantIds.demo}::uuid`;
      expect(demoUntouched?.id).toBe(demoIntegration.id);
    } finally {
      await sweepFixtures();
      await adminSql`delete from public.store_products where name = ${`iso0919-${RUN}`}`;
      await restoreDemoStore();
      for (const tenantId of [tenantIds.demo, tenantIds.lab]) {
        const before = prior.get(tenantId);
        if (before) {
          await setPaymentsRow(tenantId, { enabled: before.enabled, settings: before.settings });
        } else {
          await adminSql`
            delete from public.tenant_modules
             where tenant_id = ${tenantId}::uuid and module_key = 'payments'`;
        }
        moduleFlags.invalidate(tenantId);
      }
    }
  });

  it('phase 09.1 sweep: payments access and events — an e-mail released in rede-demo never appears in a rede-lab admin’s Acessos list, a block, unblock, release or remove-release by a rede-lab admin for an e-mail that also has rede-demo rows changes only rede-lab’s rows, and a rede-lab admin on the rede-demo host is refused with TENANT_HOST_MISMATCH on every access route, a rede-lab admin’s Eventos list names no rede-demo event, e-mail or product, a rede-demo event id from a rede-lab admin is the bare 404 on Liberar manualmente and writes no entitlement, and the rede-lab admin’s own waiting event releases beside it, each beside the rede-lab admin’s own answer (09.1-10, PAY-21, PAY-22, PAY-29, T-09.1-46, T-09.1-47, T-09.1-48)', async () => {
    // | Route                                   | Negative asserted here                                                     |
    // |-----------------------------------------|----------------------------------------------------------------------------|
    // | GET /v1/payments/accesses               | the lab list names no e-mail that only rede-demo holds, nor the demo tenant |
    // | POST /v1/payments/accesses/release      | a lab release for an e-mail that has demo rows writes ONE lab row only      |
    // | POST /v1/payments/accesses/block        | a lab block writes ONE lab row; the demo rows are byte-identical            |
    // | POST /v1/payments/accesses/unblock      | a lab unblock deletes the LAB block, never the demo one (404 when lab has none) |
    // | POST /v1/payments/accesses/remove-release | removes the LAB release only                                              |
    // | the five routes                         | on the demo host with a lab admin: 403 TENANT_HOST_MISMATCH, nothing written |
    // | GET /v1/payments/events                 | the lab list names no demo event id, e-mail or product name                 |
    // | POST /v1/payments/events/:id/grant      | a demo event id from a lab admin: bare 404, no entitlement, row untouched; the lab event grants beside it |
    //
    // `payments` is ON for BOTH tenants for the case (the gate stays off) and both rows go back in
    // `finally`. The access rows carry the `iso1019` prefix and are swept by it.
    const prior = new Map<string, { enabled: boolean; settings: Record<string, unknown> } | null>();
    for (const tenantId of [tenantIds.demo, tenantIds.lab]) {
      const [row] = await adminSql<{ enabled: boolean; settings: Record<string, unknown> }[]>`
        select enabled, settings from public.tenant_modules
         where tenant_id = ${tenantId}::uuid and module_key = 'payments'`;
      prior.set(tenantId, row ?? null);
      await setPaymentsRow(tenantId, { enabled: true, settings: {} });
      moduleFlags.invalidate(tenantId);
    }
    const sweepFixtures = async () => {
      await adminSql`delete from public.access_grants where email like ${`iso1019-${RUN}-%`}`;
      await adminSql`
        delete from public.store_entitlements
         where product_id in (select id from public.store_products where name like ${`iso1019-${RUN}%`})`;
      for (const tenantId of [tenantIds.demo, tenantIds.lab]) {
        await removePaymentMappings(tenantId);
        await removePaymentIntegrations(tenantId);
      }
      await adminSql`delete from public.store_products where name like ${`iso1019-${RUN}%`}`;
    };
    await sweepFixtures();
    const restoreStores = [await withStoreEnabled('demo'), await withStoreEnabled('lab')];
    try {
      const shared = `iso1019-${RUN}-shared@iso.test`;
      const demoOnly = `iso1019-${RUN}-demoonly@iso.test`;
      const rowsOfTenant = (tenantId: string, email: string) =>
        adminSql`
          select id::text as id, source, status, created_by_user_id::text as created_by,
                 updated_at::text as updated_at
            from public.access_grants
           where tenant_id = ${tenantId}::uuid and email = ${email}
           order by source, status`;
      // rede-demo holds a release AND a block for the shared address, and a release for its own.
      await adminSql`
        insert into public.access_grants (tenant_id, email, source, status)
        values (${tenantIds.demo}::uuid, ${shared}, 'manual', 'active'),
               (${tenantIds.demo}::uuid, ${shared}, 'manual', 'blocked'),
               (${tenantIds.demo}::uuid, ${demoOnly}, 'manual', 'active')`;
      const demoBefore = {
        shared: await rowsOfTenant(tenantIds.demo, shared),
        only: await rowsOfTenant(tenantIds.demo, demoOnly),
      };

      // Positive control first: the lab admin's list answers 200 and, before any lab write, is empty of
      // the iso addresses; the demo admin's own list names its rows.
      const query = `?q=${encodeURIComponent(`iso1019-${RUN}`)}&limit=50`;
      const labFirst = await send(
        'GET',
        `/v1/payments/accesses${query}`,
        tokens.labAdmin,
        HOSTS.lab,
      );
      expect(labFirst.status).toBe(200);
      const labFirstRaw = await labFirst.text();
      expect((JSON.parse(labFirstRaw) as { items: unknown[] }).items).toEqual([]);
      expect(labFirstRaw).not.toContain(demoOnly);
      expect(labFirstRaw).not.toContain(shared);
      const demoOwn = await send(
        'GET',
        `/v1/payments/accesses${query}`,
        tokens.demoAdmin,
        HOSTS.demo,
      );
      expect(demoOwn.status).toBe(200);
      const demoOwnItems = ((await demoOwn.json()) as { items: { id: string; state: string }[] })
        .items;
      expect(demoOwnItems.map((item) => item.id).sort()).toEqual([demoOnly, shared].sort());
      expect(demoOwnItems.find((item) => item.id === shared)?.state).toBe('blocked');

      // The lab admin writes for the SHARED address: only lab rows move.
      const action = (name: string, who = tokens.labAdmin, host = HOSTS.lab) =>
        send('POST', `/v1/payments/accesses/${name}`, who, host, { email: shared });
      const released = await action('release');
      expect(released.status).toBe(200);
      expect(((await released.json()) as { access: { state: string } }).access.state).toBe(
        'active',
      );
      expect(
        (await rowsOfTenant(tenantIds.lab, shared)).map((row) => `${row.source}:${row.status}`),
      ).toEqual(['manual:active']);
      const blocked = await action('block');
      expect(blocked.status).toBe(200);
      const unblocked = await action('unblock');
      expect(unblocked.status).toBe(200);
      // The demo block survived the lab unblock, and the lab list shows the lab release as active.
      expect(((await unblocked.json()) as { access: { state: string } }).access.state).toBe(
        'active',
      );
      const removed = await action('remove-release');
      expect(removed.status).toBe(200);
      expect(((await removed.json()) as { access: unknown }).access).toBeNull();
      expect(await rowsOfTenant(tenantIds.lab, shared)).toEqual([]);
      // Lab now holds nothing for the address, while demo holds a block: the lab unblock is the bare 404.
      await expectBareNotFound(await action('unblock'), 'lab unblock with only a demo block');
      await expectBareNotFound(
        await action('remove-release'),
        'lab remove-release with only demo rows',
      );
      expect(await rowsOfTenant(tenantIds.demo, shared)).toEqual(demoBefore.shared);
      expect(await rowsOfTenant(tenantIds.demo, demoOnly)).toEqual(demoBefore.only);

      // The lab admin on the DEMO host is refused on all five routes, and nothing is written.
      const wrongHost = [
        ['GET', `/v1/payments/accesses${query}`, undefined],
        ['POST', '/v1/payments/accesses/release', { email: `iso1019-${RUN}-nope@iso.test` }],
        ['POST', '/v1/payments/accesses/block', { email: `iso1019-${RUN}-nope@iso.test` }],
        ['POST', '/v1/payments/accesses/unblock', { email: shared }],
        ['POST', '/v1/payments/accesses/remove-release', { email: shared }],
      ] as const;
      for (const [method, path, body] of wrongHost) {
        const refused = await send(method, path, tokens.labAdmin, HOSTS.demo, body);
        expect(refused.status, `${method} ${path} on the demo host`).toBe(403);
        expect(((await refused.json()) as Envelope).error.code).toBe('TENANT_HOST_MISMATCH');
      }
      expect(await rowsOfTenant(tenantIds.demo, shared)).toEqual(demoBefore.shared);
      const [nope] = await adminSql<{ n: number }[]>`
        select count(*)::int as n from public.access_grants
         where email = ${`iso1019-${RUN}-nope@iso.test`}`;
      expect(nope?.n).toBe(0);

      // ── Eventos: the list and "Liberar manualmente" (PAY-21, T-09.1-48) ──────────────────────────
      const newProduct = async (token: string, host: string, name: string) => {
        const res = await send('POST', '/v1/store/products', token, host, {
          name,
          priceCents: 1000,
          communityIds: [],
        });
        expect(res.status).toBe(201);
        return ((await res.json()) as { id: string }).id;
      };
      const demoProductName = `iso1019-${RUN}-demo-curso`;
      const labProductName = `iso1019-${RUN}-lab-curso`;
      const demoStore = await newProduct(tokens.demoAdmin, HOSTS.demo, demoProductName);
      const labStore = await newProduct(tokens.labAdmin, HOSTS.lab, labProductName);
      const demoGateway = await seedPaymentIntegration(tenantIds.demo);
      const labGateway = await seedPaymentIntegration(tenantIds.lab);
      const demoMapping = await seedPaymentMapping(tenantIds.demo, {
        kind: 'store_product',
        targetId: demoStore,
        externalProductId: `iso1019-demo-${RUN}`,
      });
      const labMapping = await seedPaymentMapping(tenantIds.lab, {
        kind: 'store_product',
        targetId: labStore,
        externalProductId: `iso1019-lab-${RUN}`,
      });
      const waiting = async (
        tenantId: string,
        integrationId: string,
        mappingId: string,
        email: string,
        gatewayProduct: string,
      ) => {
        const [row] = await adminSql<{ id: string }[]>`
          insert into public.payment_events
                 (tenant_id, integration_id, provider, dedupe_key, type, effect, email,
                  external_product_id, state, mapping_id)
          values (${tenantId}::uuid, ${integrationId}::uuid, 'fake', ${crypto.randomUUID()},
                  'purchase_approved', 'grant', ${email}, ${gatewayProduct}, 'no_membership',
                  ${mappingId}::uuid)
          returning id::text as id`;
        return row?.id ?? '';
      };
      const demoEvent = await waiting(
        tenantIds.demo,
        demoGateway.id,
        demoMapping.id,
        'member@rede-demo.local',
        `iso1019-demo-${RUN}`,
      );
      const labEvent = await waiting(
        tenantIds.lab,
        labGateway.id,
        labMapping.id,
        'member@rede-lab.local',
        `iso1019-lab-${RUN}`,
      );
      const eventFacts = (id: string) =>
        adminSql`
          select state, outcome, applied_at from public.payment_events where id = ${id}::uuid`;
      const entitlementsOf = (productId: string) =>
        adminSql`select id from public.store_entitlements where product_id = ${productId}::uuid`;

      // The lab list names its own event and nothing of the demo; the demo admin's list is the control.
      const labEvents = await send('GET', '/v1/payments/events', tokens.labAdmin, HOSTS.lab);
      expect(labEvents.status).toBe(200);
      const labEventsRaw = await labEvents.text();
      expect(labEventsRaw).toContain(labEvent);
      expect(labEventsRaw).toContain(labProductName);
      expect(labEventsRaw).not.toContain(demoEvent);
      expect(labEventsRaw).not.toContain(demoProductName);
      expect(labEventsRaw).not.toContain('member@rede-demo.local');
      expect(labEventsRaw).not.toContain(`iso1019-demo-${RUN}`);
      const demoEvents = await send('GET', '/v1/payments/events', tokens.demoAdmin, HOSTS.demo);
      expect(demoEvents.status).toBe(200);
      const demoEventsRaw = await demoEvents.text();
      expect(demoEventsRaw).toContain(demoEvent);
      expect(demoEventsRaw).not.toContain(labEvent);
      expect(demoEventsRaw).not.toContain(labProductName);

      // A demo event id from the lab admin: the bare 404, no entitlement, the row untouched.
      const demoBeforeGrant = await eventFacts(demoEvent);
      const foreign = await send(
        'POST',
        `/v1/payments/events/${demoEvent}/grant`,
        tokens.labAdmin,
        HOSTS.lab,
      );
      await expectBareNotFound(foreign, 'a demo event id from a lab admin');
      expect(await eventFacts(demoEvent)).toEqual(demoBeforeGrant);
      expect(await entitlementsOf(demoStore)).toEqual([]);

      // The lab admin's own waiting event releases beside it.
      const own = await send(
        'POST',
        `/v1/payments/events/${labEvent}/grant`,
        tokens.labAdmin,
        HOSTS.lab,
      );
      expect(own.status).toBe(200);
      expect(await own.json()).toMatchObject({ id: labEvent, state: 'applied' });
      expect(await entitlementsOf(labStore)).toHaveLength(1);
      expect(await entitlementsOf(demoStore)).toEqual([]);

      // The lab admin on the DEMO host is refused on both routes.
      for (const [method, path] of [
        ['GET', '/v1/payments/events'],
        ['POST', `/v1/payments/events/${demoEvent}/grant`],
      ] as const) {
        const refused = await send(method, path, tokens.labAdmin, HOSTS.demo);
        expect(refused.status, `${method} ${path} on the demo host`).toBe(403);
        expect(((await refused.json()) as Envelope).error.code).toBe('TENANT_HOST_MISMATCH');
      }
      expect(await eventFacts(demoEvent)).toEqual(demoBeforeGrant);
    } finally {
      await sweepFixtures();
      for (const restore of restoreStores) await restore();
      for (const tenantId of [tenantIds.demo, tenantIds.lab]) {
        const before = prior.get(tenantId);
        if (before) {
          await setPaymentsRow(tenantId, { enabled: before.enabled, settings: before.settings });
        } else {
          await adminSql`
            delete from public.tenant_modules
             where tenant_id = ${tenantId}::uuid and module_key = 'payments'`;
        }
        moduleFlags.invalidate(tenantId);
      }
    }
  });

  it('phase 09.1 sweep: member reads — a rede-lab member’s subscription answer names only rede-lab (its tenant name and its own stored link, never a rede-demo product or link), a rede-demo session on the rede-lab host is refused with TENANT_HOST_MISMATCH, and the join state of a rede-demo member for the rede-lab host names no rede-demo community, each beside the rede-lab member’s own answer (09.1-10, PAY-10, PAY-15, D-302, T-09.1-51)', async () => {
    // | Route                          | Negative asserted here                                                      |
    // |--------------------------------|-----------------------------------------------------------------------------|
    // | GET /v1/me/subscription        | the lab answer carries the lab name and link, no demo name, product or link  |
    // | GET /v1/me/subscription        | a demo session on the lab host: 403 TENANT_HOST_MISMATCH                     |
    // | GET /v1/join/state             | a demo-only person asking the lab host reads access_required with the LAB link and no demo name |
    // | GET /v1/public/tenants/:slug   | the lab record carries the lab link only                                     |
    //
    // `payments` is ON for BOTH tenants with the gate ON in both; each tenant registers an access product
    // with its own link. Rows go back in `finally`.
    const prior = new Map<string, { enabled: boolean; settings: Record<string, unknown> } | null>();
    for (const tenantId of [tenantIds.demo, tenantIds.lab]) {
      const [row] = await adminSql<{ enabled: boolean; settings: Record<string, unknown> }[]>`
        select enabled, settings from public.tenant_modules
         where tenant_id = ${tenantId}::uuid and module_key = 'payments'`;
      prior.set(tenantId, row ?? null);
      await setPaymentsRow(tenantId, { enabled: true, settings: { gate: true } });
      moduleFlags.invalidate(tenantId);
    }
    const sweepFixtures = async () => {
      for (const tenantId of [tenantIds.demo, tenantIds.lab]) await removePaymentMappings(tenantId);
      await removeIdentitiesByPrefix(`iso1019m-${RUN}`);
    };
    await sweepFixtures();
    try {
      const labLink = `https://pay.example.com/iso1019-lab-${RUN}`;
      const demoLink = `https://pay.example.com/iso1019-demo-${RUN}`;
      await seedPaymentMapping(tenantIds.lab, {
        kind: 'access',
        name: `iso1019 plano lab ${RUN}`,
        externalProductId: `iso1019-lab-${RUN}`,
        checkoutUrl: labLink,
      });
      await seedPaymentMapping(tenantIds.demo, {
        kind: 'access',
        name: `iso1019 plano demo ${RUN}`,
        externalProductId: `iso1019-demo-${RUN}`,
        checkoutUrl: demoLink,
      });
      const [names] = await adminSql<{ lab: string; demo: string }[]>`
        select (select display_name from public.tenants where id = ${tenantIds.lab}::uuid) as lab,
               (select display_name from public.tenants where id = ${tenantIds.demo}::uuid) as demo`;

      // Positive controls first: each member reads its own tenant.
      const own = await send('GET', '/v1/me/subscription', tokens.labMember, HOSTS.lab);
      expect(own.status).toBe(200);
      const ownRaw = await own.text();
      expect(JSON.parse(ownRaw)).toEqual({ tenantName: names?.lab, checkoutUrl: labLink });
      expect(ownRaw).not.toContain(demoLink);
      expect(ownRaw).not.toContain(`iso1019 plano demo ${RUN}`);
      expect(ownRaw).not.toContain(names?.demo ?? '');
      const demoOwn = await send('GET', '/v1/me/subscription', tokens.demoMember, HOSTS.demo);
      expect(demoOwn.status).toBe(200);
      expect(await demoOwn.json()).toEqual({ tenantName: names?.demo, checkoutUrl: demoLink });

      // A rede-demo session on the rede-lab host is the host mismatch (and the reverse).
      const demoOnLab = await send('GET', '/v1/me/subscription', tokens.demoMember, HOSTS.lab);
      expect(demoOnLab.status).toBe(403);
      expect(((await demoOnLab.json()) as Envelope).error.code).toBe('TENANT_HOST_MISMATCH');
      const labOnDemo = await send('GET', '/v1/me/subscription', tokens.labMember, HOSTS.demo);
      expect(labOnDemo.status).toBe(403);
      expect(((await labOnDemo.json()) as Envelope).error.code).toBe('TENANT_HOST_MISMATCH');

      // A person who belongs only to rede-demo asks the rede-lab host: the state is the host's, with the
      // host's link, and nothing of the demo community.
      const created = await createSharedIdentity({
        prefix: `iso1019m-${RUN}`,
        memberships: [{ host: 'demo' }],
      });
      const token = await signInAs(created.email, created.password);
      const state = await send('GET', '/v1/join/state', token, HOSTS.lab);
      expect(state.status).toBe(200);
      const stateRaw = await state.text();
      expect(JSON.parse(stateRaw)).toEqual({
        state: 'access_required',
        accessCheckoutUrl: labLink,
      });
      expect(stateRaw).not.toContain(demoLink);
      expect(stateRaw).not.toContain(names?.demo ?? '');
      expect(stateRaw).not.toMatch(/rede-demo/i);
      // …and a rede-lab-only person asking the rede-demo host reads the demo link, never the lab one.
      const labOnly = await createSharedIdentity({
        prefix: `iso1019m-${RUN}`,
        memberships: [{ host: 'lab' }],
      });
      const labOnlyToken = await signInAs(labOnly.email, labOnly.password);
      // The harness grants every throwaway an access in rede-demo (the coarse sign-in hook needs one):
      // take it away AFTER the sign-in so the demo gate has no row for this person.
      await adminSql`
        delete from public.access_grants
         where tenant_id = ${tenantIds.demo}::uuid and email = ${labOnly.email}`;
      const labOnlyState = await send('GET', '/v1/join/state', labOnlyToken, HOSTS.demo);
      expect(JSON.parse(await labOnlyState.text())).toEqual({
        state: 'access_required',
        accessCheckoutUrl: demoLink,
      });

      // The public records carry their own link only.
      const publicLab = await api.request('/v1/public/tenants/rede-lab');
      const publicLabRaw = await publicLab.text();
      expect(JSON.parse(publicLabRaw)).toMatchObject({ accessCheckoutUrl: labLink });
      expect(publicLabRaw).not.toContain(demoLink);
    } finally {
      await sweepFixtures();
      for (const tenantId of [tenantIds.demo, tenantIds.lab]) {
        const before = prior.get(tenantId);
        if (before) {
          await setPaymentsRow(tenantId, { enabled: before.enabled, settings: before.settings });
        } else {
          await adminSql`
            delete from public.tenant_modules
             where tenant_id = ${tenantId}::uuid and module_key = 'payments'`;
        }
        moduleFlags.invalidate(tenantId);
      }
    }
  });

  it('phase 10.1 sweep: event products — a foreign event id is the bare 404 with no body detail on the read, the link and the removal of a rede-lab admin and changes nothing in rede-demo, the wrong host is TENANT_HOST_MISMATCH on all three, and the rede-lab admin’s own event links, reads and unlinks beside each refusal (10.1-06, TICK-01, TICK-21, T-10.1-02, T-10.1-13)', async () => {
    // | Route                                       | Negative asserted here                                              |
    // |---------------------------------------------|---------------------------------------------------------------------|
    // | GET /v1/payments/event-products/:eventId    | a rede-demo event id from a rede-lab admin: bare 404, names no product |
    // | PUT /v1/payments/event-products/:eventId    | the same id: bare 404, no mapping written, no central route left behind |
    // | DELETE /v1/payments/event-products/:eventId | the same id: bare 404, the rede-demo mapping is byte-identical      |
    // | the three routes                            | on the demo host with a lab admin: 403 TENANT_HOST_MISMATCH         |
    // | the three routes                            | the lab admin's own event answers 200 beside each refusal           |
    //
    // `payments` is ON for BOTH tenants for the case and both rows go back in `finally`. The events carry
    // the `iso101` prefix and are swept by it.
    const prior = new Map<string, { enabled: boolean; settings: Record<string, unknown> } | null>();
    for (const tenantId of [tenantIds.demo, tenantIds.lab]) {
      const [row] = await adminSql<{ enabled: boolean; settings: Record<string, unknown> }[]>`
        select enabled, settings from public.tenant_modules
         where tenant_id = ${tenantId}::uuid and module_key = 'payments'`;
      prior.set(tenantId, row ?? null);
      await setPaymentsRow(tenantId, { enabled: true, settings: {} });
      moduleFlags.invalidate(tenantId);
    }
    const sweepFixtures = async () => {
      await removeTicketEvents(`iso101-${RUN}`);
      for (const tenantId of [tenantIds.demo, tenantIds.lab]) {
        await removePaymentMappings(tenantId);
        await removePaymentIntegrations(tenantId);
      }
    };
    await sweepFixtures();
    try {
      await seedPaymentIntegration(tenantIds.demo);
      await seedPaymentIntegration(tenantIds.lab);
      const demoEvent = await ticketEvent(tenantIds.demo, { title: `iso101-${RUN}-demo` });
      const labEvent = await ticketEvent(tenantIds.lab, { title: `iso101-${RUN}-lab` });
      const demoMapping = await ticketMapping(tenantIds.demo, demoEvent);
      const demoRow = () =>
        adminSql`
          select id, tenant_id, event_id, provider, external_product_id, checkout_url, updated_at
            from public.payment_products where kind = 'event' and event_id = ${demoEvent}::uuid`;
      const demoBefore = JSON.stringify(await demoRow());
      const route = `/v1/payments/event-products/${demoEvent}`;
      const ownRoute = `/v1/payments/event-products/${labEvent}`;
      const body = {
        externalProductId: `iso101-${RUN}-new`,
        checkoutUrl: `https://pay.example.com/iso101-${RUN}`,
      };

      // Positive control first: the lab admin's own event answers 200 on the read.
      const own = await send('GET', ownRoute, tokens.labAdmin, HOSTS.lab);
      expect(own.status).toBe(200);
      expect(await own.json()).toMatchObject({ mapping: null, soldCount: 0, locked: false });

      // The foreign event id is the bare 404 on all three, and the answer names nothing of rede-demo.
      for (const [method, requestBody] of [
        ['GET', undefined],
        ['PUT', body],
        ['DELETE', undefined],
      ] as const) {
        const res = await send(method, route, tokens.labAdmin, HOSTS.lab, requestBody);
        expect(res.status, method).toBe(404);
        const raw = await res.text();
        const envelope = JSON.parse(raw) as Envelope;
        expect(envelope.error.code, method).toBe('NOT_FOUND');
        expect(envelope.error.details, method).toBeUndefined();
        expect(raw, method).not.toContain(demoMapping.externalProductId);
        expect(raw, method).not.toContain(demoEvent);
      }
      // Nothing was written: the rede-demo mapping is byte-identical and the refused PUT left no route.
      expect(JSON.stringify(await demoRow())).toBe(demoBefore);
      const [routes] = await adminSql<{ n: number }[]>`
        select count(*)::int as n from platform.payment_product_routes
         where external_product_id = ${body.externalProductId}`;
      expect(routes?.n).toBe(0);

      // The wrong host is the host mismatch on all three (a lab admin on the demo host).
      for (const [method, requestBody] of [
        ['GET', undefined],
        ['PUT', body],
        ['DELETE', undefined],
      ] as const) {
        const res = await send(method, route, tokens.labAdmin, HOSTS.demo, requestBody);
        expect(res.status, method).toBe(403);
        expect(((await res.json()) as Envelope).error.code, method).toBe('TENANT_HOST_MISMATCH');
      }
      expect(JSON.stringify(await demoRow())).toBe(demoBefore);

      // Beside each refusal, the lab admin's own event links, reads back and unlinks.
      const linked = await send('PUT', ownRoute, tokens.labAdmin, HOSTS.lab, body);
      expect(linked.status).toBe(200);
      expect(await linked.json()).toMatchObject(body);
      const read = await send('GET', ownRoute, tokens.labAdmin, HOSTS.lab);
      expect((await read.json()) as { mapping: unknown }).toMatchObject({ mapping: body });
      const removed = await send('DELETE', ownRoute, tokens.labAdmin, HOSTS.lab);
      expect(removed.status).toBe(200);
      expect(JSON.stringify(await demoRow())).toBe(demoBefore);
    } finally {
      await sweepFixtures();
      for (const tenantId of [tenantIds.demo, tenantIds.lab]) {
        const before = prior.get(tenantId);
        if (before) {
          await setPaymentsRow(tenantId, { enabled: before.enabled, settings: before.settings });
        } else {
          await adminSql`
            delete from public.tenant_modules
             where tenant_id = ${tenantId}::uuid and module_key = 'payments'`;
        }
        moduleFlags.invalidate(tenantId);
      }
    }
  });

  it('phase 10.1 sweep: event courtesy — a foreign event, member or attendance id is the bare 404 with an empty body on the release, the removal and the holders read, nothing changes in rede-demo, the wrong host is TENANT_HOST_MISMATCH on all three, and the rede-lab admin’s own release, read and removal answer beside each refusal (10.1-07, TICK-10, TICK-21, T-10.1-12, T-10.1-13)', async () => {
    // | Route                                          | Negative asserted here                                         |
    // |------------------------------------------------|----------------------------------------------------------------|
    // | POST /v1/events/:eventId/courtesy              | a rede-demo event id; a rede-demo membership id on a lab event; |
    // |                                                | a rede-demo attendance id on a lab event: bare 404, no row      |
    // | DELETE /v1/events/:eventId/courtesy/:attendance| a rede-demo row through the lab event id and through its own     |
    // |                                                | event id: bare 404, the rede-demo row is byte-identical         |
    // | GET /v1/events/:eventId/courtesy/holders       | a rede-demo event id: bare 404 (never an empty list)            |
    // | the three routes                               | lab admin on the demo host: 403 TENANT_HOST_MISMATCH            |
    // | the three routes                               | the lab admin's own event answers 200 / 204 beside each refusal |
    //
    // The events carry the `iso101c` prefix and are swept by it; the mappings go with `removePaymentMappings`.
    const PREFIX101C = `iso101c-${RUN}`;
    const sweepFixtures = async () => {
      await removeTicketEvents(PREFIX101C);
      for (const tenantId of [tenantIds.demo, tenantIds.lab]) await removePaymentMappings(tenantId);
    };
    const membershipOf = async (email: string, tenantId: string) => {
      const [row] = await adminSql<{ id: string; user_id: string }[]>`
        select m.id::text as id, m.user_id::text as user_id
          from public.memberships m join public.users u on u.id = m.user_id
         where u.email = ${email} and m.tenant_id = ${tenantId}::uuid`;
      if (!row) throw new Error(`no membership for ${email}`);
      return row;
    };
    await sweepFixtures();
    try {
      const demoMember = await membershipOf('member@rede-demo.local', tenantIds.demo);
      const labMember = await membershipOf('member@rede-lab.local', tenantIds.lab);
      const demoEvent = await ticketEvent(tenantIds.demo, { title: `${PREFIX101C}-demo` });
      const labEvent = await ticketEvent(tenantIds.lab, { title: `${PREFIX101C}-lab` });
      await ticketMapping(tenantIds.demo, demoEvent);
      await ticketMapping(tenantIds.lab, labEvent);
      const [demoRowId] = await adminSql<{ id: string }[]>`
        insert into public.event_attendances (tenant_id, event_id, user_id, status, responded_at, origin)
        values (${tenantIds.demo}::uuid, ${demoEvent}::uuid, ${demoMember.user_id}::uuid, 'going',
                now(), 'courtesy')
        returning id::text as id`;
      const demoAttendance = demoRowId?.id ?? '';
      const demoRows = () =>
        adminSql`
          select id, tenant_id, event_id, user_id, status, origin, order_ref, responded_at, updated_at
            from public.event_attendances where event_id = ${demoEvent}::uuid`;
      const demoBefore = JSON.stringify(await demoRows());
      const labRows = () =>
        adminSql<{ n: number }[]>`
          select count(*)::int as n from public.event_attendances where event_id = ${labEvent}::uuid`;

      const grant = (eventId: string, body: unknown, host = HOSTS.lab) =>
        send('POST', `/v1/events/${eventId}/courtesy`, tokens.labAdmin, host, body);
      const holders = (eventId: string, ids: string[], host = HOSTS.lab) =>
        send(
          'GET',
          `/v1/events/${eventId}/courtesy/holders?membershipIds=${ids.join(',')}`,
          tokens.labAdmin,
          host,
        );
      const remove = (eventId: string, attendanceId: string, host = HOSTS.lab) =>
        send('DELETE', `/v1/events/${eventId}/courtesy/${attendanceId}`, tokens.labAdmin, host);

      // Positive controls first: the lab admin's own event answers on the read and the release.
      const ownHolders = await holders(labEvent, [labMember.id]);
      expect(ownHolders.status).toBe(200);
      expect(await ownHolders.json()).toEqual({ holders: [] });

      // A foreign event id is the bare 404 on all three, with an empty body detail.
      for (const [label, res] of [
        ['grant', await grant(demoEvent, { membershipId: labMember.id })],
        ['holders', await holders(demoEvent, [labMember.id])],
        ['remove', await remove(demoEvent, demoAttendance)],
      ] as const) {
        const raw = await expectBareNotFound(res, label);
        expect(raw, label).not.toContain(demoMember.id);
        expect(raw, label).not.toContain(demoAttendance);
      }
      // A foreign membership id and a foreign attendance id on the lab admin's OWN event.
      await expectBareNotFound(
        await grant(labEvent, { membershipId: demoMember.id }),
        'foreign member',
      );
      await expectBareNotFound(
        await grant(labEvent, { attendanceId: demoAttendance }),
        'foreign attendance (grant)',
      );
      await expectBareNotFound(
        await remove(labEvent, demoAttendance),
        'foreign attendance through the lab event',
      );
      // The rede-demo rows are byte-identical and the lab event holds no row.
      expect(JSON.stringify(await demoRows())).toBe(demoBefore);
      expect((await labRows())[0]?.n).toBe(0);

      // The wrong host is the host mismatch on all three (a lab admin on the demo host).
      for (const [label, res] of [
        ['grant', await grant(demoEvent, { membershipId: demoMember.id }, HOSTS.demo)],
        ['holders', await holders(demoEvent, [demoMember.id], HOSTS.demo)],
        ['remove', await remove(demoEvent, demoAttendance, HOSTS.demo)],
      ] as const) {
        expect(res.status, label).toBe(403);
        expect(((await res.json()) as Envelope).error.code, label).toBe('TENANT_HOST_MISMATCH');
      }
      expect(JSON.stringify(await demoRows())).toBe(demoBefore);

      // Beside each refusal, the lab admin's own event releases, reads back and removes a courtesy.
      const released = await grant(labEvent, { membershipId: labMember.id });
      expect(released.status).toBe(200);
      expect(await released.json()).toEqual({ outcome: 'granted' });
      const read = await holders(labEvent, [labMember.id, demoMember.id]);
      expect(await read.json()).toEqual({ holders: [labMember.id] });
      const [labAttendance] = await adminSql<{ id: string }[]>`
        select id::text as id from public.event_attendances
         where event_id = ${labEvent}::uuid and user_id = ${labMember.user_id}::uuid`;
      const removed = await remove(labEvent, labAttendance?.id ?? '');
      expect(removed.status).toBe(204);
      expect((await labRows())[0]?.n).toBe(0);
      expect(JSON.stringify(await demoRows())).toBe(demoBefore);
    } finally {
      await sweepFixtures();
    }
  });

  it('phase 12 sweep: profile form member — a rede-lab member on the rede-demo host is refused with TENANT_HOST_MISMATCH on the read, the save and the dismissal, a rede-demo question id in her save is unknown_question and writes nothing in either tenant, and her read names no rede-demo question, each beside her own rede-lab answer (12-06, PFORM-07, PFORM-08, T-12-14)', async () => {
    // | Route                                   | Negative asserted here                                                  |
    // |-----------------------------------------|-------------------------------------------------------------------------|
    // | GET  /v1/me/profile-form                | lab member on the demo host: 403 TENANT_HOST_MISMATCH; the lab read names |
    // |                                         | the lab question only, never the demo one (same title, different id)     |
    // | PUT  /v1/me/profile-form/answers        | demo host: 403; a demo question id in a lab save: unknown_question, no   |
    // |                                         | row in either tenant; the lab save of the lab id is 200 beside it        |
    // | POST /v1/me/profile-form/dismiss-notice | demo host: 403; the lab call is 200                                      |
    const PREFIX12 = `iso1206-${RUN}`;
    const TITLE12 = `${PREFIX12} `;
    const prior = new Map<string, boolean | null>();
    for (const tenantId of [tenantIds.demo, tenantIds.lab]) {
      const [row] = await adminSql<{ enabled: boolean }[]>`
        select enabled from public.tenant_modules
         where tenant_id = ${tenantId}::uuid and module_key = 'profile_form'`;
      prior.set(tenantId, row?.enabled ?? null);
      await adminSql`
        insert into public.tenant_modules (tenant_id, module_key, enabled)
        values (${tenantId}::uuid, 'profile_form', true)
        on conflict (tenant_id, module_key) do update set enabled = true, updated_at = now()`;
      moduleFlags.invalidate(tenantId);
    }
    const sweep12 = async () => {
      await removeProfileFormByPrefix(TITLE12);
      await removeIdentitiesByPrefix(PREFIX12);
    };
    await sweep12();
    try {
      const [creator] = await adminSql<{ user_id: string }[]>`
        select user_id::text as user_id from public.memberships
         where tenant_id = ${tenantIds.lab}::uuid and role = 'admin_tenant' and deleted_at is null
         limit 1`;
      if (!creator) throw new Error('the lab tenant has no admin to author the fixture question');
      // The SAME title in both tenants (adjacency): only the id can tell them apart.
      const labQuestion = await seedProfileFormQuestion({
        tenantId: tenantIds.lab,
        adminUserId: creator.user_id,
        title: `${TITLE12}Mesmo título`,
      });
      const demoQuestion = await seedProfileFormQuestion({
        tenantId: tenantIds.demo,
        adminUserId: creator.user_id,
        title: `${TITLE12}Mesmo título`,
      });
      const identity = await createSharedIdentity({
        prefix: PREFIX12,
        memberships: [{ host: 'lab', role: 'member', status: 'active' }],
      });
      const token = await signInAs(identity.email, identity.password);
      const call = (method: string, path: string, host: string, body?: unknown) =>
        api.request(path, {
          method,
          headers: {
            authorization: `Bearer ${token}`,
            [TENANT_HOST_HEADER]: host,
            ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });
      const rowsOf = async (questionId: string) => {
        const [row] = await adminSql<{ n: number }[]>`
          select count(*)::int as n from public.profile_form_answers where question_id = ${questionId}::uuid`;
        return row?.n ?? 0;
      };

      // Positive control: the lab member reads her own form, which names the lab question only.
      const read = await call('GET', '/v1/me/profile-form', HOSTS.lab);
      expect(read.status).toBe(200);
      const form = (await read.json()) as { formEtag: string; questions: { id: string }[] };
      expect(form.questions.map((q) => q.id)).toEqual([labQuestion]);
      expect(JSON.stringify(form)).not.toContain(demoQuestion);

      // The wrong host: all three routes refuse before anything runs.
      for (const [method, path, body] of [
        ['GET', '/v1/me/profile-form', undefined],
        ['PUT', '/v1/me/profile-form/answers', { formEtag: form.formEtag, answers: {} }],
        ['POST', '/v1/me/profile-form/dismiss-notice', undefined],
      ] as const) {
        const res = await call(method, path, HOSTS.demo, body);
        expect(res.status, `${method} ${path}`).toBe(403);
        expect(await code(res), `${method} ${path}`).toBe('TENANT_HOST_MISMATCH');
      }

      // A demo question id in a lab save is unknown, and writes nothing in either tenant.
      const crossed = await call('PUT', '/v1/me/profile-form/answers', HOSTS.lab, {
        formEtag: form.formEtag,
        answers: { [labQuestion]: 'valido', [demoQuestion]: 'x' },
      });
      expect(crossed.status).toBe(400);
      expect(((await crossed.json()) as Envelope).error.details).toEqual({
        profileForm: 'answers_invalid',
        errors: { [demoQuestion]: 'unknown_question' },
      });
      expect(await rowsOf(labQuestion)).toBe(0);
      expect(await rowsOf(demoQuestion)).toBe(0);

      // 12.1-11 (T-12.1-10): a rede-demo STEP id in a rede-lab save is 400 unknown_step and writes nothing in
      // either tenant, beside her own rede-lab step id, which is accepted.
      const [demoStep] = await adminSql<{ step_id: string }[]>`
        select step_id::text as step_id from public.profile_form_questions
         where id = ${demoQuestion}::uuid`;
      const [labStep] = await adminSql<{ step_id: string }[]>`
        select step_id::text as step_id from public.profile_form_questions
         where id = ${labQuestion}::uuid`;
      if (!demoStep || !labStep) throw new Error('the fixture questions have no step');
      const foreignStep = await call('PUT', '/v1/me/profile-form/answers', HOSTS.lab, {
        formEtag: form.formEtag,
        stepId: demoStep.step_id,
        answers: { [labQuestion]: 'valido' },
      });
      expect(foreignStep.status).toBe(400);
      expect(((await foreignStep.json()) as Envelope).error.details).toEqual({
        profileForm: 'unknown_step',
      });
      expect(await rowsOf(labQuestion)).toBe(0);
      expect(await rowsOf(demoQuestion)).toBe(0);
      const ownStep = await call('PUT', '/v1/me/profile-form/answers', HOSTS.lab, {
        formEtag: form.formEtag,
        stepId: labStep.step_id,
        answers: { [labQuestion]: 'valido' },
      });
      expect(ownStep.status).toBe(200);
      expect(await ownStep.json()).toEqual({ missingRequired: 0, missingQuestionIds: [] });
      expect(await rowsOf(demoQuestion)).toBe(0);

      // Positive control: her own id saves, and the dismissal answers.
      const own = await call('PUT', '/v1/me/profile-form/answers', HOSTS.lab, {
        formEtag: form.formEtag,
        answers: { [labQuestion]: 'valido' },
      });
      expect(own.status).toBe(200);
      expect(await rowsOf(labQuestion)).toBe(1);
      expect(await rowsOf(demoQuestion)).toBe(0);
      const dismissed = await call('POST', '/v1/me/profile-form/dismiss-notice', HOSTS.lab);
      expect(dismissed.status).toBe(200);
    } finally {
      await sweep12();
      for (const [tenantId, enabled] of prior) {
        if (enabled === null) {
          await adminSql`
            delete from public.tenant_modules
             where tenant_id = ${tenantId}::uuid and module_key = 'profile_form'`;
        } else {
          await adminSql`
            update public.tenant_modules set enabled = ${enabled}
             where tenant_id = ${tenantId}::uuid and module_key = 'profile_form'`;
        }
        moduleFlags.invalidate(tenantId);
      }
    }
  });

  it('phase 12 sweep: profile form answers — a rede-lab session never reads a rede-demo member’s answers and a rede-demo session never reads a rede-lab member’s, the wrong host is TENANT_HOST_MISMATCH and the foreign id is the bare 404 for member and staff alike, each beside its same-tenant positive control (12-07, PFORM-08, PFORM-18, PFORM-19, T-12-17, T-12-18)', async () => {
    // | Route                                          | Negative asserted here                                           |
    // |------------------------------------------------|------------------------------------------------------------------|
    // | GET /v1/members/{id}/profile-answers (member)  | demo member asking a lab member id: bare 404, no lab question id |
    // |                                                | or value in the body; lab member on the demo host: 403           |
    // | GET /v1/members/{id}/profile-answers (staff)   | lab admin asking a demo member id: the same bare 404             |
    // Both tenants get the SAME question title; only the id and the value tell them apart.
    const PREFIX12 = `iso1207-${RUN}`;
    const TITLE12 = `${PREFIX12} `;
    const prior = new Map<string, boolean | null>();
    for (const tenantId of [tenantIds.demo, tenantIds.lab]) {
      const [row] = await adminSql<{ enabled: boolean }[]>`
        select enabled from public.tenant_modules
         where tenant_id = ${tenantId}::uuid and module_key = 'profile_form'`;
      prior.set(tenantId, row?.enabled ?? null);
      await adminSql`
        insert into public.tenant_modules (tenant_id, module_key, enabled)
        values (${tenantId}::uuid, 'profile_form', true)
        on conflict (tenant_id, module_key) do update set enabled = true, updated_at = now()`;
      moduleFlags.invalidate(tenantId);
    }
    const sweep12 = async () => {
      await removeProfileFormByPrefix(TITLE12);
      await removeIdentitiesByPrefix(PREFIX12);
    };
    await sweep12();
    try {
      const [creator] = await adminSql<{ user_id: string }[]>`
        select user_id::text as user_id from public.memberships
         where tenant_id = ${tenantIds.lab}::uuid and role = 'admin_tenant' and deleted_at is null
         limit 1`;
      if (!creator) throw new Error('the lab tenant has no admin to author the fixture question');
      const labQuestion = await seedProfileFormQuestion({
        tenantId: tenantIds.lab,
        adminUserId: creator.user_id,
        title: `${TITLE12}Mesmo título`,
        showOnProfile: true,
      });
      const demoQuestion = await seedProfileFormQuestion({
        tenantId: tenantIds.demo,
        adminUserId: creator.user_id,
        title: `${TITLE12}Mesmo título`,
        showOnProfile: true,
      });
      const make = async (host: 'lab' | 'demo', role: 'member' | 'admin_tenant') => {
        const identity = await createSharedIdentity({
          prefix: PREFIX12,
          memberships: [{ host, role, status: 'active' }],
        });
        const [row] = await adminSql<{ id: string }[]>`
          select id::text as id from public.memberships
           where user_id = ${identity.userId}::uuid and deleted_at is null`;
        return {
          ...identity,
          membershipId: row?.id ?? '',
          token: await signInAs(identity.email, identity.password),
        };
      };
      const labOwner = await make('lab', 'member');
      const labViewer = await make('lab', 'member');
      const labAdmin = await make('lab', 'admin_tenant');
      const demoOwner = await make('demo', 'member');
      const demoViewer = await make('demo', 'member');
      await seedProfileFormAnswer({
        tenantId: tenantIds.lab,
        questionId: labQuestion,
        userId: labOwner.userId,
        value: 'RESPOSTA-LAB',
      });
      await seedProfileFormAnswer({
        tenantId: tenantIds.demo,
        questionId: demoQuestion,
        userId: demoOwner.userId,
        value: 'RESPOSTA-DEMO',
      });
      const ask = (who: { token: string }, membershipId: string, host: string) =>
        api.request(`/v1/members/${membershipId}/profile-answers`, {
          headers: { authorization: `Bearer ${who.token}`, [TENANT_HOST_HEADER]: host },
        });

      // Positive controls: each tenant reads its own member, and only its own answer.
      const labRead = await ask(labViewer, labOwner.membershipId, HOSTS.lab);
      expect(labRead.status).toBe(200);
      const labText = await labRead.text();
      expect(labText).toContain(labQuestion);
      expect(labText).toContain('RESPOSTA-LAB');
      expect(labText).not.toContain(demoQuestion);
      expect(labText).not.toContain('RESPOSTA-DEMO');
      const demoRead = await ask(demoViewer, demoOwner.membershipId, HOSTS.demo);
      expect(demoRead.status).toBe(200);
      const demoText = await demoRead.text();
      expect(demoText).toContain('RESPOSTA-DEMO');
      expect(demoText).not.toContain('RESPOSTA-LAB');
      const staffRead = await ask(labAdmin, labOwner.membershipId, HOSTS.lab);
      expect(staffRead.status).toBe(200);
      expect(((await staffRead.json()) as { kind: string }).kind).toBe('staff');

      // The wrong host refuses before anything runs, in both directions.
      for (const [who, id, host] of [
        [labViewer, labOwner.membershipId, HOSTS.demo],
        [demoViewer, demoOwner.membershipId, HOSTS.lab],
        [labAdmin, labOwner.membershipId, HOSTS.demo],
      ] as const) {
        const res = await ask(who, id, host);
        expect(res.status).toBe(403);
        expect(await code(res)).toBe('TENANT_HOST_MISMATCH');
      }

      // The foreign id on the caller's own host is the bare 404 for member and staff alike, naming nothing.
      const crossed = [
        await ask(demoViewer, labOwner.membershipId, HOSTS.demo),
        await ask(labViewer, demoOwner.membershipId, HOSTS.lab),
        await ask(labAdmin, demoOwner.membershipId, HOSTS.lab),
      ];
      const texts: string[] = [];
      for (const res of crossed) {
        expect(res.status).toBe(404);
        const text = await res.text();
        expect(JSON.parse(text)).toMatchObject({ error: { code: 'NOT_FOUND' } });
        expect(text).not.toContain('RESPOSTA');
        expect(text).not.toContain(labQuestion);
        expect(text).not.toContain(demoQuestion);
        texts.push(text.replace(/"requestId":"[^"]*"/, ''));
      }
      expect(new Set(texts).size).toBe(1);
    } finally {
      await sweep12();
      for (const [tenantId, enabled] of prior) {
        if (enabled === null) {
          await adminSql`
            delete from public.tenant_modules
             where tenant_id = ${tenantId}::uuid and module_key = 'profile_form'`;
        } else {
          await adminSql`
            update public.tenant_modules set enabled = ${enabled}
             where tenant_id = ${tenantId}::uuid and module_key = 'profile_form'`;
        }
        moduleFlags.invalidate(tenantId);
      }
    }
  });

  it('phase 12 sweep: profile form admin — a rede-demo admin on the rede-lab host is refused with TENANT_HOST_MISMATCH on the list, the create, the edit and the reorder, his own list names no rede-lab question, a rede-lab question id in his edit is the bare 404 and in his reorder is order_mismatch, and nothing of rede-lab changes, each beside the rede-lab admin’s own positive control (12-08, PFORM-01, PFORM-02, PFORM-17, T-12-19)', async () => {
    // | Route                                  | Negative asserted here                                              |
    // |----------------------------------------|---------------------------------------------------------------------|
    // | GET   /v1/profile_form/questions       | demo admin on the lab host: 403 TENANT_HOST_MISMATCH; his own list  |
    // |                                        | (same title in both tenants) names the demo question only           |
    // | POST  /v1/profile_form/questions       | lab host: 403, no row; on his own host the row lands in demo only   |
    // | PATCH /v1/profile_form/questions/{id}  | lab host: 403; a lab id on the demo host: the bare 404, lab row     |
    // |                                        | unchanged (title and revision)                                      |
    // | PUT   /v1/profile_form/order           | lab host: 403; lab ids on the demo host: 409 order_mismatch, lab    |
    // |                                        | positions unchanged                                                 |
    const PREFIX12 = `iso1208-${RUN}`;
    const TITLE12 = `${PREFIX12} `;
    const prior = new Map<string, boolean | null>();
    for (const tenantId of [tenantIds.demo, tenantIds.lab]) {
      const [row] = await adminSql<{ enabled: boolean }[]>`
        select enabled from public.tenant_modules
         where tenant_id = ${tenantId}::uuid and module_key = 'profile_form'`;
      prior.set(tenantId, row?.enabled ?? null);
      await adminSql`
        insert into public.tenant_modules (tenant_id, module_key, enabled)
        values (${tenantId}::uuid, 'profile_form', true)
        on conflict (tenant_id, module_key) do update set enabled = true, updated_at = now()`;
      moduleFlags.invalidate(tenantId);
    }
    const sweep12 = async () => {
      await removeProfileFormByPrefix(TITLE12);
      await removeIdentitiesByPrefix(PREFIX12);
    };
    await sweep12();
    try {
      const make = async (host: 'lab' | 'demo') => {
        const identity = await createSharedIdentity({
          prefix: PREFIX12,
          memberships: [{ host, role: 'admin_tenant', status: 'active' }],
        });
        return { ...identity, token: await signInAs(identity.email, identity.password) };
      };
      const labAdmin = await make('lab');
      const demoAdmin = await make('demo');
      // The SAME title in both tenants (adjacency): only the id can tell them apart.
      const labA = await seedProfileFormQuestion({
        tenantId: tenantIds.lab,
        adminUserId: labAdmin.userId,
        title: `${TITLE12}Mesmo título`,
        position: 1,
      });
      const labB = await seedProfileFormQuestion({
        tenantId: tenantIds.lab,
        adminUserId: labAdmin.userId,
        title: `${TITLE12}Outro título`,
        position: 2,
      });
      const demoQuestion = await seedProfileFormQuestion({
        tenantId: tenantIds.demo,
        adminUserId: demoAdmin.userId,
        title: `${TITLE12}Mesmo título`,
        position: 1,
      });
      const send = (
        who: { token: string },
        method: string,
        path: string,
        host: string,
        body?: unknown,
      ) =>
        api.request(path, {
          method,
          headers: {
            authorization: `Bearer ${who.token}`,
            [TENANT_HOST_HEADER]: host,
            ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });
      const labState = async () =>
        adminSql<{ id: string; title: string; position: number; revision: number }[]>`
          select id::text as id, title, position, revision from public.profile_form_questions
           where tenant_id = ${tenantIds.lab}::uuid and title like ${`${TITLE12}%`}
           order by position, id`;
      const before = await labState();

      // Positive controls: each admin reads his own list, and only his own question.
      const labList = await send(labAdmin, 'GET', '/v1/profile_form/questions', HOSTS.lab);
      expect(labList.status).toBe(200);
      const labText = await labList.text();
      expect(labText).toContain(labA);
      expect(labText).not.toContain(demoQuestion);
      const demoList = await send(demoAdmin, 'GET', '/v1/profile_form/questions', HOSTS.demo);
      expect(demoList.status).toBe(200);
      const demoText = await demoList.text();
      expect(demoText).toContain(demoQuestion);
      expect(demoText).not.toContain(labA);
      expect(demoText).not.toContain(labB);

      // The wrong host refuses before anything runs, on all four routes.
      for (const [method, path, body] of [
        ['GET', '/v1/profile_form/questions', undefined],
        ['POST', '/v1/profile_form/questions', { type: 'short_text', title: `${TITLE12}intruso` }],
        [
          'PATCH',
          `/v1/profile_form/questions/${labA}`,
          { revision: 1, title: `${TITLE12}sequestrada` },
        ],
        ['PUT', '/v1/profile_form/order', { ids: [labB, labA] }],
      ] as const) {
        const res = await send(demoAdmin, method, path, HOSTS.lab, body);
        expect(res.status, `${method} ${path}`).toBe(403);
        expect(await code(res), `${method} ${path}`).toBe('TENANT_HOST_MISMATCH');
      }
      expect(await labState()).toEqual(before);

      // A lab question id on the demo host is the bare 404 (no details), and the lab row is untouched.
      const foreign = await send(
        demoAdmin,
        'PATCH',
        `/v1/profile_form/questions/${labA}`,
        HOSTS.demo,
        { revision: 1, title: `${TITLE12}sequestrada` },
      );
      expect(foreign.status).toBe(404);
      const foreignBody = (await foreign.json()) as Envelope;
      expect(foreignBody.error.code).toBe('NOT_FOUND');
      expect(foreignBody.error.details).toBeUndefined();
      expect(JSON.stringify(foreignBody)).not.toContain(labA);

      // Lab ids in a demo reorder are a set mismatch, which renumbers nothing in either tenant.
      const crossed = await send(demoAdmin, 'PUT', '/v1/profile_form/order', HOSTS.demo, {
        ids: [labB, labA],
      });
      expect(crossed.status).toBe(409);
      expect(((await crossed.json()) as Envelope).error.details).toEqual({
        profileForm: 'order_mismatch',
      });
      const mixed = await send(demoAdmin, 'PUT', '/v1/profile_form/order', HOSTS.demo, {
        ids: [demoQuestion, labA],
      });
      expect(mixed.status).toBe(409);
      expect(await labState()).toEqual(before);

      // A create on his own host lands in demo and nowhere else.
      const made = await send(demoAdmin, 'POST', '/v1/profile_form/questions', HOSTS.demo, {
        type: 'short_text',
        title: `${TITLE12}criada no demo`,
      });
      expect(made.status).toBe(201);
      const [landed] = await adminSql<{ tenant_id: string }[]>`
        select tenant_id::text as tenant_id from public.profile_form_questions
         where title = ${`${TITLE12}criada no demo`}`;
      expect(landed?.tenant_id).toBe(tenantIds.demo);
      expect(await labState()).toEqual(before);

      // Positive controls: the lab admin edits and reorders his own.
      const own = await send(labAdmin, 'PATCH', `/v1/profile_form/questions/${labA}`, HOSTS.lab, {
        revision: 1,
        title: `${TITLE12}editada no lab`,
      });
      expect(own.status).toBe(200);
      const reordered = await send(labAdmin, 'PUT', '/v1/profile_form/order', HOSTS.lab, {
        ids: [labB, labA],
      });
      expect(reordered.status).toBe(200);
      const created = await send(labAdmin, 'POST', '/v1/profile_form/questions', HOSTS.lab, {
        type: 'short_text',
        title: `${TITLE12}criada no lab`,
      });
      expect(created.status).toBe(201);
    } finally {
      await sweep12();
      for (const [tenantId, enabled] of prior) {
        if (enabled === null) {
          await adminSql`
            delete from public.tenant_modules
             where tenant_id = ${tenantId}::uuid and module_key = 'profile_form'`;
        } else {
          await adminSql`
            update public.tenant_modules set enabled = ${enabled}
             where tenant_id = ${tenantId}::uuid and module_key = 'profile_form'`;
        }
        moduleFlags.invalidate(tenantId);
      }
    }
  });

  it('phase 12 sweep: profile form lifecycle — a rede-demo admin on the rede-lab host is refused with TENANT_HOST_MISMATCH on all seven lifecycle routes, a rede-lab question id on the rede-demo host is the bare 404 on archive, reactivate, delete, replace and impact and changes nothing in rede-lab, his archived list and summary name and count nothing of rede-lab, each beside the rede-lab admin’s own positive control (12-09, PFORM-03, PFORM-17, PFORM-23, T-12-22, T-12-23)', async () => {
    // | Route                                          | Negative asserted here                                          |
    // |------------------------------------------------|-----------------------------------------------------------------|
    // | GET  /v1/profile_form/archived                 | lab host: 403; his own list names no lab question               |
    // | POST /v1/profile_form/questions/{id}/archive   | lab host: 403; a lab id on the demo host: bare 404, lab intact  |
    // | POST /v1/profile_form/questions/{id}/reactivate| same, for an archived lab question                              |
    // | DELETE /v1/profile_form/questions/{id}         | same: the lab row still exists                                  |
    // | POST /v1/profile_form/questions/replace        | lab host: 403; `replaces` = a lab id: bare 404, nothing created |
    // | GET  /v1/profile_form/summary                  | lab host: 403; his totals count demo members only               |
    // | GET  /v1/profile_form/impact                   | lab host: 403; a lab questionId on the demo host: bare 404      |
    const PREFIX12 = `iso1209-${RUN}`;
    const TITLE12 = `${PREFIX12} `;
    const prior = new Map<string, boolean | null>();
    for (const tenantId of [tenantIds.demo, tenantIds.lab]) {
      const [row] = await adminSql<{ enabled: boolean }[]>`
        select enabled from public.tenant_modules
         where tenant_id = ${tenantId}::uuid and module_key = 'profile_form'`;
      prior.set(tenantId, row?.enabled ?? null);
      await adminSql`
        insert into public.tenant_modules (tenant_id, module_key, enabled)
        values (${tenantId}::uuid, 'profile_form', true)
        on conflict (tenant_id, module_key) do update set enabled = true, updated_at = now()`;
      moduleFlags.invalidate(tenantId);
    }
    const sweep12 = async () => {
      await removeProfileFormByPrefix(TITLE12);
      await removeIdentitiesByPrefix(PREFIX12);
    };
    await sweep12();
    try {
      const make = async (host: 'lab' | 'demo') => {
        const identity = await createSharedIdentity({
          prefix: PREFIX12,
          memberships: [{ host, role: 'admin_tenant', status: 'active' }],
        });
        return { ...identity, token: await signInAs(identity.email, identity.password) };
      };
      const labAdmin = await make('lab');
      const demoAdmin = await make('demo');
      const labActive = await seedProfileFormQuestion({
        tenantId: tenantIds.lab,
        adminUserId: labAdmin.userId,
        title: `${TITLE12}lab ativa`,
        position: 1,
        required: true,
      });
      const labArchived = await seedProfileFormQuestion({
        tenantId: tenantIds.lab,
        adminUserId: labAdmin.userId,
        title: `${TITLE12}lab arquivada`,
        archived: true,
      });
      const labSpare = await seedProfileFormQuestion({
        tenantId: tenantIds.lab,
        adminUserId: labAdmin.userId,
        title: `${TITLE12}lab sobra`,
        position: 2,
      });
      const demoQuestion = await seedProfileFormQuestion({
        tenantId: tenantIds.demo,
        adminUserId: demoAdmin.userId,
        title: `${TITLE12}demo ativa`,
        position: 1,
      });
      const send = (
        who: { token: string },
        method: string,
        path: string,
        host: string,
        body?: unknown,
      ) =>
        api.request(path, {
          method,
          headers: {
            authorization: `Bearer ${who.token}`,
            [TENANT_HOST_HEADER]: host,
            ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });
      const labState = async () =>
        adminSql<
          { id: string; title: string; position: number; revision: number; archived: boolean }[]
        >`
          select id::text as id, title, position, revision, archived_at is not null as archived
            from public.profile_form_questions
           where tenant_id = ${tenantIds.lab}::uuid and title like ${`${TITLE12}%`}
           order by title, id`;
      const before = await labState();
      const replaceBody = (replaces: string) => ({
        replaces,
        type: 'short_text',
        title: `${TITLE12}substituta`,
      });
      const memberCount = async (tenantId: string) => {
        const [row] = await adminSql<{ n: number }[]>`
          select count(*)::int as n from public.memberships
           where tenant_id = ${tenantId}::uuid and role = 'member' and status = 'active'
             and blocked_at is null and deleted_at is null`;
        return row?.n ?? 0;
      };

      // The wrong host refuses before anything runs, on all seven routes.
      for (const [method, path, body] of [
        ['GET', '/v1/profile_form/archived', undefined],
        ['POST', `/v1/profile_form/questions/${labActive}/archive`, undefined],
        ['POST', `/v1/profile_form/questions/${labArchived}/reactivate`, undefined],
        ['DELETE', `/v1/profile_form/questions/${labSpare}`, undefined],
        ['POST', '/v1/profile_form/questions/replace', replaceBody(labActive)],
        ['GET', '/v1/profile_form/summary', undefined],
        ['GET', `/v1/profile_form/impact?change=make_required&questionId=${labSpare}`, undefined],
      ] as const) {
        const res = await send(demoAdmin, method, path, HOSTS.lab, body);
        expect(res.status, `${method} ${path}`).toBe(403);
        expect(await code(res), `${method} ${path}`).toBe('TENANT_HOST_MISMATCH');
      }
      expect(await labState()).toEqual(before);

      // A lab question id on the demo host is the bare 404 (no details, the id never echoed).
      for (const [method, path, body] of [
        ['POST', `/v1/profile_form/questions/${labActive}/archive`, undefined],
        ['POST', `/v1/profile_form/questions/${labArchived}/reactivate`, undefined],
        ['DELETE', `/v1/profile_form/questions/${labSpare}`, undefined],
        ['POST', '/v1/profile_form/questions/replace', replaceBody(labActive)],
        ['GET', `/v1/profile_form/impact?change=reactivate&questionId=${labArchived}`, undefined],
        ['GET', `/v1/profile_form/impact?change=make_required&questionId=${labSpare}`, undefined],
      ] as const) {
        const res = await send(demoAdmin, method, path, HOSTS.demo, body);
        expect(res.status, `${method} ${path}`).toBe(404);
        const payload = (await res.json()) as Envelope;
        expect(payload.error.code, `${method} ${path}`).toBe('NOT_FOUND');
        expect(payload.error.details, `${method} ${path}`).toBeUndefined();
        expect(JSON.stringify(payload), `${method} ${path}`).not.toContain(labActive);
      }
      // Nothing of rede-lab changed, and the failed replace created nothing anywhere.
      expect(await labState()).toEqual(before);
      const [substitutes] = await adminSql<{ n: number }[]>`
        select count(*)::int as n from public.profile_form_questions
         where title = ${`${TITLE12}substituta`}`;
      expect(substitutes?.n).toBe(0);

      // His own archived list and summary name and count nothing of rede-lab.
      const demoArchived = await send(demoAdmin, 'GET', '/v1/profile_form/archived', HOSTS.demo);
      expect(demoArchived.status).toBe(200);
      const demoArchivedText = await demoArchived.text();
      expect(demoArchivedText).not.toContain(labArchived);
      const demoSummary = await send(demoAdmin, 'GET', '/v1/profile_form/summary', HOSTS.demo);
      expect(demoSummary.status).toBe(200);
      const demoNumbers = (await demoSummary.json()) as {
        total: number;
        complete: number;
        hasRequired: boolean;
      };
      expect(demoNumbers.total).toBe(await memberCount(tenantIds.demo));
      // The lab has a REQUIRED question; the demo has none, so the flag cannot have come from the lab.
      expect(demoNumbers.hasRequired).toBe(false);
      expect(demoNumbers.complete).toBe(demoNumbers.total);

      // Positive controls: the lab admin runs the whole lifecycle on his own tenant.
      const labSummary = await send(labAdmin, 'GET', '/v1/profile_form/summary', HOSTS.lab);
      expect(labSummary.status).toBe(200);
      const labNumbers = (await labSummary.json()) as { total: number; hasRequired: boolean };
      expect(labNumbers.total).toBe(await memberCount(tenantIds.lab));
      expect(labNumbers.hasRequired).toBe(true);
      const labArchivedList = await send(labAdmin, 'GET', '/v1/profile_form/archived', HOSTS.lab);
      expect(labArchivedList.status).toBe(200);
      const labArchivedText = await labArchivedList.text();
      expect(labArchivedText).toContain(labArchived);
      expect(labArchivedText).not.toContain(demoQuestion);
      const impact = await send(
        labAdmin,
        'GET',
        `/v1/profile_form/impact?change=make_required&questionId=${labSpare}`,
        HOSTS.lab,
      );
      expect(impact.status).toBe(200);
      expect(
        (
          await send(
            labAdmin,
            'POST',
            `/v1/profile_form/questions/${labArchived}/reactivate`,
            HOSTS.lab,
          )
        ).status,
      ).toBe(200);
      expect(
        (
          await send(
            labAdmin,
            'POST',
            `/v1/profile_form/questions/${labArchived}/archive`,
            HOSTS.lab,
          )
        ).status,
      ).toBe(200);
      expect(
        (
          await send(
            labAdmin,
            'POST',
            '/v1/profile_form/questions/replace',
            HOSTS.lab,
            replaceBody(labActive),
          )
        ).status,
      ).toBe(201);
      expect(
        (await send(labAdmin, 'DELETE', `/v1/profile_form/questions/${labSpare}`, HOSTS.lab))
          .status,
      ).toBe(200);
      expect(
        (
          await adminSql<{ n: number }[]>`
        select count(*)::int as n from public.profile_form_questions
         where tenant_id = ${tenantIds.demo}::uuid and title like ${`${TITLE12}%`}`
        )[0]?.n,
      ).toBe(1);
    } finally {
      await sweep12();
      for (const [tenantId, enabled] of prior) {
        if (enabled === null) {
          await adminSql`
            delete from public.tenant_modules
             where tenant_id = ${tenantId}::uuid and module_key = 'profile_form'`;
        } else {
          await adminSql`
            update public.tenant_modules set enabled = ${enabled}
             where tenant_id = ${tenantId}::uuid and module_key = 'profile_form'`;
        }
        moduleFlags.invalidate(tenantId);
      }
    }
  });

  it('phase 12 sweep: profile form export — a rede-demo admin receives no rede-lab member or answer and the rede-lab admin none of rede-demo’s, a rede-demo admin on the rede-lab host is refused with TENANT_HOST_MISMATCH and writes no log row, each beside its same-tenant positive control (12-10, PFORM-08, PFORM-21, T-12-25)', async () => {
    // | Route                          | Negative asserted here                                                  |
    // |--------------------------------|-------------------------------------------------------------------------|
    // | GET /v1/profile_form/export    | demo admin on the lab host: 403 TENANT_HOST_MISMATCH, no log row; his   |
    // |                                | own file (same question title in both tenants) holds the demo member    |
    // |                                | and answer only, the lab admin's file the lab member and answer only    |
    //
    // The exporters are the SEEDED admins: the audit row is append-only and a throwaway admin would orphan it.
    const PREFIX12 = `iso1210-${RUN}`;
    const TITLE12 = `${PREFIX12} `;
    const prior = new Map<string, boolean | null>();
    for (const tenantId of [tenantIds.demo, tenantIds.lab]) {
      const [row] = await adminSql<{ enabled: boolean }[]>`
        select enabled from public.tenant_modules
         where tenant_id = ${tenantId}::uuid and module_key = 'profile_form'`;
      prior.set(tenantId, row?.enabled ?? null);
      await adminSql`
        insert into public.tenant_modules (tenant_id, module_key, enabled)
        values (${tenantId}::uuid, 'profile_form', true)
        on conflict (tenant_id, module_key) do update set enabled = true, updated_at = now()`;
      moduleFlags.invalidate(tenantId);
    }
    const sweep12 = async () => {
      await removeProfileFormByPrefix(TITLE12);
      await removeIdentitiesByPrefix(PREFIX12);
    };
    await sweep12();
    try {
      const seeded = async (email: string) => {
        const [row] = await adminSql<{ id: string }[]>`
          select id::text as id from auth.users where email = ${email}`;
        return { userId: row?.id ?? '', token: await signInAs(email, SEED_PASSWORD) };
      };
      const labAdmin = await seeded('admin@rede-lab.local');
      const demoAdmin = await seeded('admin@rede-demo.local');
      const labMember = await createSharedIdentity({
        prefix: PREFIX12,
        memberships: [{ host: 'lab', role: 'member', status: 'active' }],
      });
      const demoMember = await createSharedIdentity({
        prefix: PREFIX12,
        memberships: [{ host: 'demo', role: 'member', status: 'active' }],
      });
      const labQuestion = await seedProfileFormQuestion({
        tenantId: tenantIds.lab,
        adminUserId: labAdmin.userId,
        title: `${TITLE12}Mesmo título`,
        position: 1,
      });
      const demoQuestion = await seedProfileFormQuestion({
        tenantId: tenantIds.demo,
        adminUserId: demoAdmin.userId,
        title: `${TITLE12}Mesmo título`,
        position: 1,
      });
      await seedProfileFormAnswer({
        tenantId: tenantIds.lab,
        questionId: labQuestion,
        userId: labMember.userId,
        value: `${PREFIX12}-resposta-lab`,
      });
      await seedProfileFormAnswer({
        tenantId: tenantIds.demo,
        questionId: demoQuestion,
        userId: demoMember.userId,
        value: `${PREFIX12}-resposta-demo`,
      });
      const send = (who: { token: string }, host: string) =>
        api.request('/v1/profile_form/export', {
          method: 'GET',
          headers: { authorization: `Bearer ${who.token}`, [TENANT_HOST_HEADER]: host },
        });
      const logRows = async (userId: string) =>
        (
          await adminSql<{ n: number }[]>`
            select count(*)::int as n from public.moderation_log
             where action = 'profile_form_exported' and actor_user_id = ${userId}::uuid`
        )[0]?.n ?? 0;

      // The wrong host refuses before anything runs: no file, no audit row.
      const demoRowsBefore = await logRows(demoAdmin.userId);
      const refused = await send(demoAdmin, HOSTS.lab);
      expect(refused.status).toBe(403);
      expect(await code(refused)).toBe('TENANT_HOST_MISMATCH');
      expect(await logRows(demoAdmin.userId)).toBe(demoRowsBefore);

      // Positive controls: each admin's own file holds his tenant's member and answer, and nothing of the other.
      const demoOwn = await send(demoAdmin, HOSTS.demo);
      expect(demoOwn.status).toBe(200);
      const demoFile = await demoOwn.text();
      expect(demoFile).toContain(demoMember.email);
      expect(demoFile).toContain(`${PREFIX12}-resposta-demo`);
      expect(demoFile).not.toContain(labMember.email);
      expect(demoFile).not.toContain(`${PREFIX12}-resposta-lab`);
      expect(await logRows(demoAdmin.userId)).toBe(demoRowsBefore + 1);

      const labOwn = await send(labAdmin, HOSTS.lab);
      expect(labOwn.status).toBe(200);
      const labFile = await labOwn.text();
      expect(labFile).toContain(labMember.email);
      expect(labFile).toContain(`${PREFIX12}-resposta-lab`);
      expect(labFile).not.toContain(demoMember.email);
      expect(labFile).not.toContain(`${PREFIX12}-resposta-demo`);
    } finally {
      await sweep12();
      for (const [tenantId, enabled] of prior) {
        if (enabled === null) {
          await adminSql`
            delete from public.tenant_modules
             where tenant_id = ${tenantId}::uuid and module_key = 'profile_form'`;
        } else {
          await adminSql`
            update public.tenant_modules set enabled = ${enabled}
             where tenant_id = ${tenantId}::uuid and module_key = 'profile_form'`;
        }
        moduleFlags.invalidate(tenantId);
      }
    }
  });

  it('phase 12.1 sweep: profile form steps — a rede-demo admin on the rede-lab host is refused with TENANT_HOST_MISMATCH on the step create, rename and delete, his own list names no rede-lab step, a rede-lab step id on the rede-demo host is the bare 404 on rename and delete, and nothing of rede-lab changes; a layout, a legacy order body, a move or a create naming the other tenant’s question or step is order_mismatch or unknown_step and changes nothing in either tenant; each beside the admin’s own positive control (12.1-08, 12.1-09, PFORM-27, T-12.1-10)', async () => {
    // | Route                                 | Negative asserted here                                              |
    // |---------------------------------------|---------------------------------------------------------------------|
    // | POST   /v1/profile_form/steps         | lab host with a demo session: 403 TENANT_HOST_MISMATCH, no row; on  |
    // |                                       | his own host the row lands in demo only                             |
    // | PATCH  /v1/profile_form/steps/{id}    | lab host: 403; a lab step id on the demo host: the bare 404, the    |
    // |                                       | lab row unchanged (title and revision)                              |
    // | DELETE /v1/profile_form/steps/{id}    | lab host: 403; a lab step id on the demo host: the bare 404, the    |
    // |                                       | lab step still there                                                |
    // The list (GET /v1/profile_form/questions) of the demo admin names no lab step.
    const PREFIX121 = `iso1208s-${RUN}`;
    const TITLE121 = `${PREFIX121} `;
    const prior = new Map<string, boolean | null>();
    for (const tenantId of [tenantIds.demo, tenantIds.lab]) {
      const [row] = await adminSql<{ enabled: boolean }[]>`
        select enabled from public.tenant_modules
         where tenant_id = ${tenantId}::uuid and module_key = 'profile_form'`;
      prior.set(tenantId, row?.enabled ?? null);
      await adminSql`
        insert into public.tenant_modules (tenant_id, module_key, enabled)
        values (${tenantId}::uuid, 'profile_form', true)
        on conflict (tenant_id, module_key) do update set enabled = true, updated_at = now()`;
      moduleFlags.invalidate(tenantId);
    }
    const sweep121 = async () => {
      await removeProfileFormByPrefix(TITLE121);
      await removeIdentitiesByPrefix(PREFIX121);
    };
    await sweep121();
    try {
      const make = async (host: 'lab' | 'demo') => {
        const identity = await createSharedIdentity({
          prefix: PREFIX121,
          memberships: [{ host, role: 'admin_tenant', status: 'active' }],
        });
        return { ...identity, token: await signInAs(identity.email, identity.password) };
      };
      const labAdmin = await make('lab');
      const demoAdmin = await make('demo');
      // The SAME title in both tenants (adjacency): only the id can tell them apart.
      const labA = await seedProfileFormStep({
        tenantId: tenantIds.lab,
        title: `${TITLE121}Mesmo título`,
        position: 1,
      });
      const labB = await seedProfileFormStep({
        tenantId: tenantIds.lab,
        title: `${TITLE121}Outro título`,
        position: 2,
      });
      const demoStep = await seedProfileFormStep({
        tenantId: tenantIds.demo,
        title: `${TITLE121}Mesmo título`,
        position: 1,
      });
      const send = (
        who: { token: string },
        method: string,
        path: string,
        host: string,
        body?: unknown,
      ) =>
        api.request(path, {
          method,
          headers: {
            authorization: `Bearer ${who.token}`,
            [TENANT_HOST_HEADER]: host,
            ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });
      const labState = async () =>
        adminSql<{ id: string; title: string; position: number; revision: number }[]>`
          select id::text as id, title, position, revision from public.profile_form_steps
           where tenant_id = ${tenantIds.lab}::uuid and title like ${`${TITLE121}%`}
           order by position, id`;
      const before = await labState();
      expect(before.map((row) => row.id)).toEqual([labA, labB]);

      // Positive controls: each admin reads his own list, and only his own step.
      const labList = await send(labAdmin, 'GET', '/v1/profile_form/questions', HOSTS.lab);
      expect(labList.status).toBe(200);
      const labText = await labList.text();
      expect(labText).toContain(labA);
      expect(labText).not.toContain(demoStep);
      const demoList = await send(demoAdmin, 'GET', '/v1/profile_form/questions', HOSTS.demo);
      expect(demoList.status).toBe(200);
      const demoText = await demoList.text();
      expect(demoText).toContain(demoStep);
      expect(demoText).not.toContain(labA);
      expect(demoText).not.toContain(labB);

      // The wrong host refuses before anything runs, on all three routes.
      for (const [method, path, body] of [
        ['POST', '/v1/profile_form/steps', { title: `${TITLE121}intruso` }],
        [
          'PATCH',
          `/v1/profile_form/steps/${labA}`,
          { revision: 1, title: `${TITLE121}sequestrada` },
        ],
        ['DELETE', `/v1/profile_form/steps/${labB}`, undefined],
      ] as const) {
        const res = await send(demoAdmin, method, path, HOSTS.lab, body);
        expect(res.status, `${method} ${path}`).toBe(403);
        expect(await code(res), `${method} ${path}`).toBe('TENANT_HOST_MISMATCH');
      }
      expect(await labState()).toEqual(before);

      // A lab step id on the demo host is the bare 404 (no details), and the lab rows are untouched.
      for (const [method, path, body] of [
        [
          'PATCH',
          `/v1/profile_form/steps/${labA}`,
          { revision: 1, title: `${TITLE121}sequestrada` },
        ],
        ['DELETE', `/v1/profile_form/steps/${labB}`, undefined],
      ] as const) {
        const foreign = await send(demoAdmin, method, path, HOSTS.demo, body);
        expect(foreign.status, `${method} ${path}`).toBe(404);
        const foreignBody = (await foreign.json()) as Envelope;
        expect(foreignBody.error.code).toBe('NOT_FOUND');
        expect(foreignBody.error.details).toBeUndefined();
        expect(JSON.stringify(foreignBody)).not.toContain(labA);
        expect(JSON.stringify(foreignBody)).not.toContain(labB);
      }
      expect(await labState()).toEqual(before);

      // A create on his own host lands in demo and nowhere else.
      const made = await send(demoAdmin, 'POST', '/v1/profile_form/steps', HOSTS.demo, {
        title: `${TITLE121}criada no demo`,
      });
      expect(made.status).toBe(201);
      const [landed] = await adminSql<{ tenant_id: string }[]>`
        select tenant_id::text as tenant_id from public.profile_form_steps
         where title = ${`${TITLE121}criada no demo`}`;
      expect(landed?.tenant_id).toBe(tenantIds.demo);
      expect(await labState()).toEqual(before);

      // 12.1-09 (T-12.1-10, T-12.1-01): the layout negatives. A rede-lab question and a rede-demo question,
      // each in its own step; no layout, move or create of one admin may reach the other tenant.
      const labQuestion = await seedProfileFormQuestion({
        tenantId: tenantIds.lab,
        adminUserId: labAdmin.userId,
        title: `${TITLE121}pergunta lab`,
        stepId: labA,
        position: 1,
      });
      const demoQuestion = await seedProfileFormQuestion({
        tenantId: tenantIds.demo,
        adminUserId: demoAdmin.userId,
        title: `${TITLE121}pergunta demo`,
        stepId: demoStep,
        position: 1,
      });
      const questionState = async (tenantId: string) =>
        adminSql<{ id: string; step_id: string; position: number; revision: number }[]>`
          select id::text as id, step_id::text as step_id, position, revision
            from public.profile_form_questions
           where tenant_id = ${tenantId}::uuid and title like ${`${TITLE121}%`}
           order by position, id`;
      const layoutBefore = {
        lab: await questionState(tenantIds.lab),
        demo: await questionState(tenantIds.demo),
      };
      const stepsBefore = await labState();
      const mismatch = async (res: Response, label: string) => {
        expect(res.status, label).toBe(409);
        expect(((await res.json()) as Envelope).error.details, label).toEqual({
          profileForm: 'order_mismatch',
        });
      };
      // A rede-demo question id inside a rede-lab layout, and a rede-demo step id as a step of it.
      await mismatch(
        await send(labAdmin, 'PUT', '/v1/profile_form/order', HOSTS.lab, {
          steps: [
            { id: labA, questionIds: [labQuestion, demoQuestion] },
            { id: labB, questionIds: [] },
          ],
        }),
        'lab layout naming a demo question',
      );
      await mismatch(
        await send(labAdmin, 'PUT', '/v1/profile_form/order', HOSTS.lab, {
          steps: [
            { id: labA, questionIds: [labQuestion] },
            { id: labB, questionIds: [] },
            { id: demoStep, questionIds: [] },
          ],
        }),
        'lab layout naming a demo step',
      );
      // The legacy body with a demo id on a two-step lab tenant is the same refusal.
      await mismatch(
        await send(labAdmin, 'PUT', '/v1/profile_form/order', HOSTS.lab, {
          ids: [labQuestion, demoQuestion],
        }),
        'lab legacy body naming a demo question',
      );
      // And the other way round: a rede-lab question id inside a rede-demo layout.
      await mismatch(
        await send(demoAdmin, 'PUT', '/v1/profile_form/order', HOSTS.demo, {
          steps: [{ id: demoStep, questionIds: [demoQuestion, labQuestion] }],
        }),
        'demo layout naming a lab question',
      );
      // A move into, and a create in, a step that belongs to the other tenant: 400 unknown_step.
      for (const [who, host, questionId, foreignStep] of [
        [labAdmin, HOSTS.lab, labQuestion, demoStep],
        [demoAdmin, HOSTS.demo, demoQuestion, labA],
      ] as const) {
        const moved = await send(who, 'PATCH', `/v1/profile_form/questions/${questionId}`, host, {
          revision: 1,
          stepId: foreignStep,
        });
        expect(moved.status).toBe(400);
        expect(((await moved.json()) as Envelope).error.details).toEqual({
          profileForm: 'unknown_step',
        });
        const createdIn = await send(who, 'POST', '/v1/profile_form/questions', host, {
          type: 'short_text',
          title: `${TITLE121}intrusa`,
          stepId: foreignStep,
        });
        expect(createdIn.status).toBe(400);
        expect(((await createdIn.json()) as Envelope).error.details).toEqual({
          profileForm: 'unknown_step',
        });
      }
      // A rede-lab question id on the rede-demo host is the bare 404 on an edit.
      const foreignEdit = await send(
        demoAdmin,
        'PATCH',
        `/v1/profile_form/questions/${labQuestion}`,
        HOSTS.demo,
        { revision: 1, stepId: demoStep },
      );
      expect(foreignEdit.status).toBe(404);
      expect(((await foreignEdit.json()) as Envelope).error.details).toBeUndefined();
      // Nothing of either tenant moved.
      expect(await questionState(tenantIds.lab)).toEqual(layoutBefore.lab);
      expect(await questionState(tenantIds.demo)).toEqual(layoutBefore.demo);
      expect(await labState()).toEqual(stepsBefore);

      // Same-tenant positive controls: each admin lays out and moves his own.
      const labLayout = await send(labAdmin, 'PUT', '/v1/profile_form/order', HOSTS.lab, {
        steps: [
          { id: labA, questionIds: [labQuestion] },
          { id: labB, questionIds: [] },
        ],
      });
      expect(labLayout.status).toBe(200);
      const demoSteps = (
        (await (await send(demoAdmin, 'GET', '/v1/profile_form/questions', HOSTS.demo)).json()) as {
          steps: { id: string }[];
        }
      ).steps;
      const demoSecond = demoSteps.find((step) => step.id !== demoStep)?.id ?? '';
      expect(demoSecond).not.toBe('');
      const demoMove = await send(
        demoAdmin,
        'PATCH',
        `/v1/profile_form/questions/${demoQuestion}`,
        HOSTS.demo,
        { revision: 1, stepId: demoSecond },
      );
      expect(demoMove.status).toBe(200);
      expect((await questionState(tenantIds.lab)).map((row) => row.step_id)).toEqual([labA]);

      // Positive controls: the lab admin renames and deletes his own, and creates one.
      const own = await send(labAdmin, 'PATCH', `/v1/profile_form/steps/${labA}`, HOSTS.lab, {
        revision: 1,
        title: `${TITLE121}renomeada no lab`,
      });
      expect(own.status).toBe(200);
      const removed = await send(labAdmin, 'DELETE', `/v1/profile_form/steps/${labB}`, HOSTS.lab);
      expect(removed.status).toBe(200);
      const created = await send(labAdmin, 'POST', '/v1/profile_form/steps', HOSTS.lab, {
        title: `${TITLE121}criada no lab`,
      });
      expect(created.status).toBe(201);
    } finally {
      await sweep121();
      for (const [tenantId, enabled] of prior) {
        if (enabled === null) {
          await adminSql`
            delete from public.tenant_modules
             where tenant_id = ${tenantId}::uuid and module_key = 'profile_form'`;
        } else {
          await adminSql`
            update public.tenant_modules set enabled = ${enabled}
             where tenant_id = ${tenantId}::uuid and module_key = 'profile_form'`;
        }
        moduleFlags.invalidate(tenantId);
      }
    }
  });

  it('phase 12.2 sweep: profile form branches — a rede-demo admin on the rede-lab host is refused with TENANT_HOST_MISMATCH on all five branch routes, a rede-lab branch id on the rede-demo host is the bare 404 on the edit, the undo, the archive and the reactivate and changes nothing in rede-lab, a rede-lab opener id in his create body is condition_invalid and writes nothing, and his own list names no rede-lab branch, each beside the rede-lab admin’s own positive control (12.2-08, PFORM-43, PFORM-48, T-12.2-01)', async () => {
    // | Route                                       | Negative asserted here                                         |
    // |---------------------------------------------|----------------------------------------------------------------|
    // | POST /v1/profile_form/branches              | lab host with a demo session: 403 TENANT_HOST_MISMATCH, no row;|
    // |                                             | a lab opener id on the demo host: 409 condition_invalid, no row|
    // | PATCH /v1/profile_form/branches/{id}        | lab host: 403; a lab id on the demo host: the bare 404, lab    |
    // |                                             | row unchanged (revision, name, values)                         |
    // | POST /v1/profile_form/branches/{id}/undo    | same: the lab branch and its question still stand              |
    // | POST /v1/profile_form/branches/{id}/archive | same: nothing archived in the lab                              |
    // | POST /v1/profile_form/branches/{id}/reactivate | same: the archived lab branch stays archived                |
    const PREFIX122 = `iso1208b-${RUN}`;
    const TITLE122 = `${PREFIX122} `;
    const prior = new Map<string, boolean | null>();
    for (const tenantId of [tenantIds.demo, tenantIds.lab]) {
      const [row] = await adminSql<{ enabled: boolean }[]>`
        select enabled from public.tenant_modules
         where tenant_id = ${tenantId}::uuid and module_key = 'profile_form'`;
      prior.set(tenantId, row?.enabled ?? null);
      await adminSql`
        insert into public.tenant_modules (tenant_id, module_key, enabled)
        values (${tenantId}::uuid, 'profile_form', true)
        on conflict (tenant_id, module_key) do update set enabled = true, updated_at = now()`;
      moduleFlags.invalidate(tenantId);
    }
    const sweep122 = async () => {
      await removeProfileFormByPrefix(TITLE122);
      await removeIdentitiesByPrefix(PREFIX122);
    };
    await sweep122();
    try {
      const make = async (host: 'lab' | 'demo') => {
        const identity = await createSharedIdentity({
          prefix: PREFIX122,
          memberships: [{ host, role: 'admin_tenant', status: 'active' }],
        });
        return { ...identity, token: await signInAs(identity.email, identity.password) };
      };
      const labAdmin = await make('lab');
      const demoAdmin = await make('demo');
      const labOptionId = crypto.randomUUID();
      const demoOptionId = crypto.randomUUID();
      const labOpener = await seedProfileFormQuestion({
        tenantId: tenantIds.lab,
        adminUserId: labAdmin.userId,
        title: `${TITLE122}Abridor lab`,
        type: 'single_choice',
        options: [{ id: labOptionId, label: 'Sim' }, { label: 'Não' }],
        position: 1,
      });
      const demoOpener = await seedProfileFormQuestion({
        tenantId: tenantIds.demo,
        adminUserId: demoAdmin.userId,
        title: `${TITLE122}Abridor demo`,
        type: 'single_choice',
        options: [{ id: demoOptionId, label: 'Sim' }, { label: 'Não' }],
        position: 1,
      });
      // The lab already has three branches: one with a question (undo and archive), one for the edit and one
      // archived with its question (reactivate). The demo tenant has none of its own yet.
      const labHolding = await seedProfileFormBranch({
        tenantId: tenantIds.lab,
        openerQuestionId: labOpener,
        values: [labOptionId],
        name: 'Ramo do lab',
      });
      const labMember = await seedProfileFormQuestion({
        tenantId: tenantIds.lab,
        adminUserId: labAdmin.userId,
        title: `${TITLE122}Membro lab`,
        position: 2,
        branchId: labHolding,
      });
      const labEditable = await seedProfileFormBranch({
        tenantId: tenantIds.lab,
        openerQuestionId: labOpener,
        values: [labOptionId],
      });
      const labSleeping = await seedProfileFormBranch({
        tenantId: tenantIds.lab,
        openerQuestionId: labOpener,
        values: [labOptionId],
        archived: true,
      });
      const labSleepingMember = await seedProfileFormQuestion({
        tenantId: tenantIds.lab,
        adminUserId: labAdmin.userId,
        title: `${TITLE122}Membro dormindo`,
        position: 3,
        branchId: labSleeping,
        archived: true,
      });
      const send = (
        who: { token: string },
        method: string,
        path: string,
        host: string,
        body?: unknown,
      ) =>
        api.request(path, {
          method,
          headers: {
            authorization: `Bearer ${who.token}`,
            [TENANT_HOST_HEADER]: host,
            ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });
      const branchRows = async () =>
        adminSql<
          {
            tenant_id: string;
            id: string;
            revision: number;
            name: string | null;
            open_values: string[];
            archived_at: Date | null;
          }[]
        >`
          select tenant_id::text as tenant_id, id::text as id, revision, name, open_values, archived_at
            from public.profile_form_branches
           where opener_question_id in (${labOpener}::uuid, ${demoOpener}::uuid)
           order by id`;
      const labQuestionRows = async () =>
        adminSql<
          { id: string; branch_id: string | null; archived_at: Date | null; revision: number }[]
        >`
          select id::text as id, branch_id::text as branch_id, archived_at, revision
            from public.profile_form_questions
           where id in (${labMember}::uuid, ${labSleepingMember}::uuid)
           order by id`;
      const seeded = await branchRows();
      expect(seeded).toHaveLength(3);
      const questionsBefore = await labQuestionRows();

      // The wrong host refuses before anything runs, on all five routes.
      for (const [method, path, body] of [
        [
          'POST',
          '/v1/profile_form/branches',
          { openerQuestionId: labOpener, values: [labOptionId] },
        ],
        ['PATCH', `/v1/profile_form/branches/${labEditable}`, { revision: 1, name: 'sequestrado' }],
        ['POST', `/v1/profile_form/branches/${labHolding}/undo`, undefined],
        ['POST', `/v1/profile_form/branches/${labHolding}/archive`, undefined],
        ['POST', `/v1/profile_form/branches/${labSleeping}/reactivate`, undefined],
      ] as const) {
        const res = await send(demoAdmin, method, path, HOSTS.lab, body);
        expect(res.status, `${method} ${path}`).toBe(403);
        expect(await code(res), `${method} ${path}`).toBe('TENANT_HOST_MISMATCH');
      }
      expect(await branchRows()).toEqual(seeded);
      expect(await labQuestionRows()).toEqual(questionsBefore);

      // A lab branch id on the demo host is the bare 404 on the four id routes, and the lab rows are untouched.
      for (const [method, path, body] of [
        ['PATCH', `/v1/profile_form/branches/${labEditable}`, { revision: 1, name: 'sequestrado' }],
        ['POST', `/v1/profile_form/branches/${labHolding}/undo`, undefined],
        ['POST', `/v1/profile_form/branches/${labHolding}/archive`, undefined],
        ['POST', `/v1/profile_form/branches/${labSleeping}/reactivate`, undefined],
      ] as const) {
        const res = await send(demoAdmin, method, path, HOSTS.demo, body);
        expect(res.status, `${method} ${path}`).toBe(404);
        const text = await res.text();
        const envelope = JSON.parse(text) as Envelope;
        expect(envelope.error.code, `${method} ${path}`).toBe('NOT_FOUND');
        expect(envelope.error.details, `${method} ${path}`).toBeUndefined();
        expect(text).not.toContain(labHolding);
        expect(text).not.toContain(labEditable);
        expect(text).not.toContain(labSleeping);
      }
      expect(await branchRows()).toEqual(seeded);
      expect(await labQuestionRows()).toEqual(questionsBefore);

      // A lab opener id on the demo host is a refused opener, exactly like a missing one, and writes nothing.
      const foreign = await send(demoAdmin, 'POST', '/v1/profile_form/branches', HOSTS.demo, {
        openerQuestionId: labOpener,
        values: [labOptionId],
      });
      expect(foreign.status).toBe(409);
      const foreignBody = (await foreign.json()) as Envelope;
      expect(foreignBody.error.details).toEqual({ profileForm: 'condition_invalid' });
      expect(JSON.stringify(foreignBody)).not.toContain(labOpener);
      expect(await branchRows()).toEqual(seeded);

      // Positive controls: the demo admin branches his own opener, and the lab admin edits, archives,
      // reactivates and undoes his own; the row lands in the caller's tenant only.
      const demoMade = await send(demoAdmin, 'POST', '/v1/profile_form/branches', HOSTS.demo, {
        openerQuestionId: demoOpener,
        values: [demoOptionId],
      });
      expect(demoMade.status).toBe(201);
      const demoBranch = (await demoMade.json()) as { id: string };
      const labMade = await send(labAdmin, 'POST', '/v1/profile_form/branches', HOSTS.lab, {
        openerQuestionId: labOpener,
        values: [labOptionId],
      });
      expect(labMade.status).toBe(201);
      const labCreated = (await labMade.json()) as { id: string };
      const landed = await branchRows();
      expect(landed.find((row) => row.id === demoBranch.id)?.tenant_id).toBe(tenantIds.demo);
      expect(landed.find((row) => row.id === labCreated.id)?.tenant_id).toBe(tenantIds.lab);

      const edited = await send(
        labAdmin,
        'PATCH',
        `/v1/profile_form/branches/${labEditable}`,
        HOSTS.lab,
        { revision: 1, name: 'Editado no lab' },
      );
      expect(edited.status).toBe(200);
      expect(
        (await send(labAdmin, 'POST', `/v1/profile_form/branches/${labHolding}/archive`, HOSTS.lab))
          .status,
      ).toBe(200);
      expect(
        (
          await send(
            labAdmin,
            'POST',
            `/v1/profile_form/branches/${labSleeping}/reactivate`,
            HOSTS.lab,
          )
        ).status,
      ).toBe(200);
      const undone = await send(
        labAdmin,
        'POST',
        `/v1/profile_form/branches/${labEditable}/undo`,
        HOSTS.lab,
      );
      expect(undone.status).toBe(200);

      // His own list names his branch and no lab branch.
      const demoList = await send(demoAdmin, 'GET', '/v1/profile_form/questions', HOSTS.demo);
      expect(demoList.status).toBe(200);
      const demoText = await demoList.text();
      expect(demoText).toContain(demoBranch.id);
      for (const labId of [labHolding, labEditable, labSleeping, labCreated.id]) {
        expect(demoText).not.toContain(labId);
      }
    } finally {
      await sweep122();
      for (const [tenantId, enabled] of prior) {
        if (enabled === null) {
          await adminSql`
            delete from public.tenant_modules
             where tenant_id = ${tenantId}::uuid and module_key = 'profile_form'`;
        } else {
          await adminSql`
            update public.tenant_modules set enabled = ${enabled}
             where tenant_id = ${tenantId}::uuid and module_key = 'profile_form'`;
        }
        moduleFlags.invalidate(tenantId);
      }
    }
  });

  it('phase 12.3 sweep: store front — a rede-lab member’s front names no rede-demo category, promo or featured product, a rede-lab admin cannot give a product a rede-demo category slug on create or edit, and a rede-demo session on the rede-lab host is refused, each beside its same-tenant positive control (12.3-11, NOVF-05, NOVF-09, NOVF-11, T-12.3-03)', async () => {
    // | Route                          | Negative asserted here                                                      |
    // |--------------------------------|-----------------------------------------------------------------------------|
    // | GET  /v1/store/front           | the lab member's answer lists no demo-only category and names no demo promo  |
    // |                                | or featured id; a demo member on the lab host: 403 TENANT_HOST_MISMATCH      |
    // | POST /v1/store/products        | a demo-only slug from the lab admin: 400 category_invalid, nothing written;  |
    // |                                | a slug both tenants hold ("livros") lands on the LAB's own category row      |
    // | PATCH /v1/store/products/{id}  | the same demo-only slug in a lab edit: 400, the stored category is unchanged |
    //
    // Both seed tenants get `store` ON for the case and their rows go back in `finally`. Each tenant
    // gets ONE category the other lacks, written through the admin connection (the writes of the
    // categories are plan 12's routes). The built-in eight exist in both, so "livros" is the adjacency.
    const name = `st-iso123-${RUN}`;
    const demoOnly = 'iso123-demo-only';
    const labOnly = 'iso123-lab-only';
    const restoreDemo = await withStoreEnabled('demo');
    const restoreLab = await withStoreEnabled('lab');
    const front = (token: string, host: string) => send('GET', '/v1/store/front', token, host);
    type Front = {
      categories: { id: string }[];
      promoProductId: string | null;
      featuredProductIds: string[];
    };
    const sweepFront = async () => {
      await adminSql`delete from public.store_front where tenant_id in (${tenantIds.demo}::uuid, ${tenantIds.lab}::uuid)`;
      await adminSql`delete from public.store_products where name = ${name}`;
      await adminSql`delete from public.store_categories where tenant_id in (${tenantIds.demo}::uuid, ${tenantIds.lab}::uuid)`;
    };
    try {
      await sweepFront();
      // Positive controls: each tenant's first read seeds and answers its own eight.
      const demoFirst = await front(tokens.demoMember, HOSTS.demo);
      const labFirst = await front(tokens.labMember, HOSTS.lab);
      expect(demoFirst.status).toBe(200);
      expect(labFirst.status).toBe(200);
      expect(((await demoFirst.json()) as Front).categories).toHaveLength(8);
      expect(((await labFirst.json()) as Front).categories).toHaveLength(8);

      for (const [tenantId, slug] of [
        [tenantIds.demo, demoOnly],
        [tenantIds.lab, labOnly],
      ] as const) {
        await adminSql`
          insert into public.store_categories (tenant_id, slug, name, icon, position)
          values (${tenantId}::uuid, ${slug}, ${slug}, 'tag', 20)`;
      }
      const demoProduct = await send('POST', '/v1/store/products', tokens.demoAdmin, HOSTS.demo, {
        name,
        priceCents: 990,
        category: demoOnly,
      });
      expect(demoProduct.status).toBe(201);
      const demoProductId = ((await demoProduct.json()) as { id: string; category?: string }).id;
      await adminSql`
        update public.store_front
           set promo_product_id = ${demoProductId}::uuid,
               featured_product_ids = ${`{${demoProductId}}`}::uuid[]
         where tenant_id = ${tenantIds.demo}::uuid`;

      // The demo read names its own extras; the lab read names nothing of demo (the negative).
      const demoRead = (await (await front(tokens.demoMember, HOSTS.demo)).json()) as Front;
      expect(demoRead.categories.map((category) => category.id)).toContain(demoOnly);
      expect(demoRead.promoProductId).toBe(demoProductId);
      expect(demoRead.featuredProductIds).toEqual([demoProductId]);
      const labRaw = await (await front(tokens.labMember, HOSTS.lab)).text();
      const labRead = JSON.parse(labRaw) as Front;
      expect(labRead.categories.map((category) => category.id)).toContain(labOnly);
      expect(labRead.categories.map((category) => category.id)).not.toContain(demoOnly);
      expect(labRead.promoProductId).toBeNull();
      expect(labRead.featuredProductIds).toEqual([]);
      expect(labRaw).not.toContain(demoProductId);

      // The demo session on the lab host is refused before any store code runs.
      await expectHostRefused(await front(tokens.demoMember, HOSTS.lab), 'front on the lab host');
      await expectHostRefused(
        await send('POST', '/v1/store/products', tokens.demoAdmin, HOSTS.lab, {
          name,
          priceCents: 990,
        }),
        'create on the lab host',
      );

      // A demo-only slug from the lab admin: 400 category_invalid, nothing written. Beside it the
      // lab admin's own slug is accepted (the positive control).
      const foreign = await send('POST', '/v1/store/products', tokens.labAdmin, HOSTS.lab, {
        name,
        priceCents: 990,
        category: demoOnly,
      });
      expect(foreign.status).toBe(400);
      expect(((await foreign.json()) as Envelope).error.details).toEqual({
        store: 'category_invalid',
      });
      const [none] = await adminSql<{ n: number }[]>`
        select count(*)::int as n from public.store_products
         where tenant_id = ${tenantIds.lab}::uuid and name = ${name}`;
      expect(none?.n).toBe(0);
      const own = await send('POST', '/v1/store/products', tokens.labAdmin, HOSTS.lab, {
        name,
        priceCents: 990,
        category: labOnly,
      });
      expect(own.status).toBe(201);
      const labProductId = ((await own.json()) as { id: string; category?: string }).id;

      // Edit: the demo-only slug is refused and the stored category stays the lab's own.
      const foreignEdit = await send(
        'PATCH',
        `/v1/store/products/${labProductId}`,
        tokens.labAdmin,
        HOSTS.lab,
        { category: demoOnly },
      );
      expect(foreignEdit.status).toBe(400);
      expect(((await foreignEdit.json()) as Envelope).error.details).toEqual({
        store: 'category_invalid',
      });
      // Adjacency: a slug both tenants hold resolves to the LAB's own row, never the demo's.
      const shared = await send(
        'PATCH',
        `/v1/store/products/${labProductId}`,
        tokens.labAdmin,
        HOSTS.lab,
        { category: 'livros' },
      );
      expect(shared.status).toBe(200);
      const [owner] = await adminSql<{ tenant_id: string }[]>`
        select c.tenant_id::text as tenant_id
          from public.store_products p
          join public.store_categories c on c.id = p.category_id
         where p.id = ${labProductId}::uuid`;
      expect(owner?.tenant_id).toBe(tenantIds.lab);
    } finally {
      await sweepFront();
      await restoreLab();
      await restoreDemo();
    }
  });

  it('phase 12.3 sweep: store front writes — a rede-lab admin cannot save a rede-demo product as the promo (400 promo_invalid, nothing written), a rede-demo admin on the rede-lab host is refused, and a member or support session is 403, each beside the same-tenant admin positive control (12.3-12, NOVF-05, T-12.3-02, T-12.3-03)', async () => {
    // | Route                     | Negative asserted here                                                     |
    // |---------------------------|----------------------------------------------------------------------------|
    // | PUT /v1/store/categories | a lab admin naming a demo slug: category_invalid, both lists unchanged;   |
    // |                           | the demo admin on the lab host, a member and support: refused              |
    // | PUT /v1/store/front/featured | the same four negatives with featured_invalid and the stored list unchanged |
    // | PUT /v1/store/front/promo | a lab admin naming a demo product: 400 promo_invalid, the lab row is not    |
    // |                           | written; a demo admin on the lab host: 403 TENANT_HOST_MISMATCH; a demo     |
    // |                           | member and support session: 403                                             |
    const name = `st-iso124-${RUN}`;
    const restoreDemo = await withStoreEnabled('demo');
    const restoreLab = await withStoreEnabled('lab');
    const sweepWrites = async () => {
      await adminSql`delete from public.store_front where tenant_id in (${tenantIds.demo}::uuid, ${tenantIds.lab}::uuid)`;
      await adminSql`delete from public.store_products where name = ${name}`;
      await adminSql`delete from public.store_categories where tenant_id in (${tenantIds.demo}::uuid, ${tenantIds.lab}::uuid)`;
    };
    const storedPromo = async (tenantId: string) => {
      const [row] = await adminSql<{ promo: string | null }[]>`
        select promo_product_id::text as promo from public.store_front where tenant_id = ${tenantId}::uuid`;
      return row === undefined ? 'no-row' : row.promo;
    };
    try {
      await sweepWrites();
      const demoProduct = await send('POST', '/v1/store/products', tokens.demoAdmin, HOSTS.demo, {
        name,
        priceCents: 990,
      });
      expect(demoProduct.status).toBe(201);
      const demoProductId = ((await demoProduct.json()) as { id: string }).id;
      const labProduct = await send('POST', '/v1/store/products', tokens.labAdmin, HOSTS.lab, {
        name,
        priceCents: 990,
      });
      expect(labProduct.status).toBe(201);
      const labProductId = ((await labProduct.json()) as { id: string }).id;

      // Positive controls: each admin saves their OWN product as the promo.
      const demoOwn = await send('PUT', '/v1/store/front/promo', tokens.demoAdmin, HOSTS.demo, {
        productId: demoProductId,
      });
      expect(demoOwn.status).toBe(200);
      expect(((await demoOwn.json()) as { promoProductId: string | null }).promoProductId).toBe(
        demoProductId,
      );

      // The lab admin names the demo product: the same code as an unknown id, nothing written for lab.
      const lookBefore = await storedPromo(tenantIds.lab);
      const foreign = await send('PUT', '/v1/store/front/promo', tokens.labAdmin, HOSTS.lab, {
        productId: demoProductId,
      });
      expect(foreign.status).toBe(400);
      expect(((await foreign.json()) as Envelope).error.details).toEqual({
        store: 'promo_invalid',
      });
      expect(await storedPromo(tenantIds.lab)).toBe(lookBefore);
      expect(await storedPromo(tenantIds.demo)).toBe(demoProductId);
      const labOwn = await send('PUT', '/v1/store/front/promo', tokens.labAdmin, HOSTS.lab, {
        productId: labProductId,
      });
      expect(labOwn.status).toBe(200);
      expect(await storedPromo(tenantIds.lab)).toBe(labProductId);

      // A demo session on the lab host is refused before any store code runs; the lab promo holds.
      await expectHostRefused(
        await send('PUT', '/v1/store/front/promo', tokens.demoAdmin, HOSTS.lab, {
          productId: null,
        }),
        'promo on the lab host',
      );
      expect(await storedPromo(tenantIds.lab)).toBe(labProductId);

      // Member and support: 403, the demo promo is unchanged.
      const demoSupport = await signInAs('support@rede-demo.local', SEED_PASSWORD);
      for (const token of [tokens.demoMember, demoSupport]) {
        const res = await send('PUT', '/v1/store/front/promo', token, HOSTS.demo, {
          productId: null,
        });
        expect(res.status).toBe(403);
        expect(await storedPromo(tenantIds.demo)).toBe(demoProductId);
      }

      // The featured list: the same negatives, each beside its own-tenant positive control.
      const storedFeatured = async (tenantId: string) => {
        const [row] = await adminSql<{ ids: string[] }[]>`
          select featured_product_ids::text[] as ids from public.store_front
           where tenant_id = ${tenantId}::uuid`;
        return row?.ids ?? [];
      };
      const demoList = await send('PUT', '/v1/store/front/featured', tokens.demoAdmin, HOSTS.demo, {
        productIds: [demoProductId],
      });
      expect(demoList.status).toBe(200);
      expect(await storedFeatured(tenantIds.demo)).toEqual([demoProductId]);
      const foreignList = await send(
        'PUT',
        '/v1/store/front/featured',
        tokens.labAdmin,
        HOSTS.lab,
        {
          productIds: [labProductId, demoProductId],
        },
      );
      expect(foreignList.status).toBe(400);
      expect(((await foreignList.json()) as Envelope).error.details).toEqual({
        store: 'featured_invalid',
      });
      expect(await storedFeatured(tenantIds.lab)).toEqual([]);
      const labList = await send('PUT', '/v1/store/front/featured', tokens.labAdmin, HOSTS.lab, {
        productIds: [labProductId],
      });
      expect(labList.status).toBe(200);
      expect(await storedFeatured(tenantIds.lab)).toEqual([labProductId]);
      await expectHostRefused(
        await send('PUT', '/v1/store/front/featured', tokens.demoAdmin, HOSTS.lab, {
          productIds: [],
        }),
        'featured on the lab host',
      );
      expect(await storedFeatured(tenantIds.lab)).toEqual([labProductId]);
      for (const token of [tokens.demoMember, demoSupport]) {
        const res = await send('PUT', '/v1/store/front/featured', token, HOSTS.demo, {
          productIds: [],
        });
        expect(res.status).toBe(403);
        expect(await storedFeatured(tenantIds.demo)).toEqual([demoProductId]);
      }

      // The categories: a lab admin's whole-list save touches the lab's rows only, a demo-only slug is
      // category_invalid for the lab, a demo admin on the lab host is refused, member and support are 403.
      const storedSlugs = async (tenantId: string) =>
        (
          await adminSql<{ slug: string }[]>`
            select slug from public.store_categories where tenant_id = ${tenantId}::uuid
             order by position, slug`
        ).map((row) => row.slug);
      await adminSql`
        insert into public.store_categories (tenant_id, slug, name, icon, position)
        values (${tenantIds.demo}::uuid, 'iso124-demo-only', 'Demo so', 'tag', 20)`;
      const demoSlugs = await storedSlugs(tenantIds.demo);
      const labCategories = await send('PUT', '/v1/store/categories', tokens.labAdmin, HOSTS.lab, {
        categories: [{ name: 'Lab so', icon: 'tag' }],
      });
      expect(labCategories.status).toBe(200);
      expect(await storedSlugs(tenantIds.lab)).toEqual(['lab-so']);
      expect(await storedSlugs(tenantIds.demo)).toEqual(demoSlugs);
      const labForeign = await send('PUT', '/v1/store/categories', tokens.labAdmin, HOSTS.lab, {
        categories: [{ id: 'iso124-demo-only', name: 'Demo so', icon: 'tag' }],
      });
      expect(labForeign.status).toBe(400);
      expect(((await labForeign.json()) as Envelope).error.details).toEqual({
        store: 'category_invalid',
      });
      expect(await storedSlugs(tenantIds.lab)).toEqual(['lab-so']);
      expect(await storedSlugs(tenantIds.demo)).toEqual(demoSlugs);
      await expectHostRefused(
        await send('PUT', '/v1/store/categories', tokens.demoAdmin, HOSTS.lab, { categories: [] }),
        'categories on the lab host',
      );
      expect(await storedSlugs(tenantIds.lab)).toEqual(['lab-so']);
      for (const token of [tokens.demoMember, demoSupport]) {
        const res = await send('PUT', '/v1/store/categories', token, HOSTS.demo, {
          categories: [],
        });
        expect(res.status).toBe(403);
        expect(await storedSlugs(tenantIds.demo)).toEqual(demoSlugs);
      }
      // The demo admin's own save is the positive control: its list changes, the lab's does not.
      const demoSave = await send('PUT', '/v1/store/categories', tokens.demoAdmin, HOSTS.demo, {
        categories: [{ id: 'iso124-demo-only', name: 'Demo so', icon: 'tag' }],
      });
      expect(demoSave.status).toBe(200);
      expect(await storedSlugs(tenantIds.demo)).toEqual(['iso124-demo-only']);
      expect(await storedSlugs(tenantIds.lab)).toEqual(['lab-so']);
    } finally {
      await sweepWrites();
      await restoreLab();
      await restoreDemo();
    }
  });

  it('phase 12.3 sweep: phone menu — a rede-demo admin saves and clears the rede-demo menu only, a rede-demo session on the rede-lab host is refused, a member or support session is 403, and each tenant bootstrap carries its own menu, each beside the same-tenant admin positive control (12.3-15, NOVF-10, NOVF-11, T-12.3-02)', async () => {
    // | Route                                | Negative asserted here                                        |
    // |--------------------------------------|---------------------------------------------------------------|
    // | PUT /v1/admin/branding/phone-menu    | the demo admin on the lab host: 403 TENANT_HOST_MISMATCH and   |
    // |                                      | the lab menu holds; member and support: 403; the lab admin's   |
    // |                                      | save never reaches the demo row                                |
    // | DELETE /v1/admin/branding/phone-menu | the same host and role refusals; the lab clear leaves the demo |
    // |                                      | menu stored                                                   |
    const demoMenu = { bar: ['home', 'courses', 'store'], top: ['chat'], hidden: ['events'] };
    const labMenu = { bar: ['home', 'tracks'], top: [], hidden: ['store'] };
    const stored = async (tenantId: string): Promise<unknown> => {
      const [row] = await adminSql<{ menu: unknown }[]>`
        select branding->'phoneMenu' as menu from public.tenants where id = ${tenantId}::uuid`;
      return row?.menu ?? null;
    };
    const sweepMenus = async () => {
      await adminSql`
        update public.tenants set branding = branding - 'phoneMenu'
         where id in (${tenantIds.demo}::uuid, ${tenantIds.lab}::uuid)`;
    };
    const menuOf = async (token: string, host: string) =>
      (
        (await (await send('GET', '/v1/me/bootstrap', token, host)).json()) as {
          tenant: { branding: { phoneMenu?: unknown } };
        }
      ).tenant.branding.phoneMenu;
    try {
      await sweepMenus();
      // Positive controls: each admin saves their OWN menu and the other tenant's row is untouched.
      const demoSave = await send(
        'PUT',
        '/v1/admin/branding/phone-menu',
        tokens.demoAdmin,
        HOSTS.demo,
        demoMenu,
      );
      expect(demoSave.status).toBe(200);
      expect(await stored(tenantIds.demo)).toEqual(demoMenu);
      expect(await stored(tenantIds.lab)).toBeNull();
      const labSave = await send(
        'PUT',
        '/v1/admin/branding/phone-menu',
        tokens.labAdmin,
        HOSTS.lab,
        labMenu,
      );
      expect(labSave.status).toBe(200);
      expect(await stored(tenantIds.lab)).toEqual(labMenu);
      expect(await stored(tenantIds.demo)).toEqual(demoMenu);

      // Each tenant's bootstrap carries its own menu.
      expect(await menuOf(tokens.demoMember, HOSTS.demo)).toEqual(demoMenu);
      expect(await menuOf(tokens.labAdmin, HOSTS.lab)).toEqual(labMenu);

      // A demo session on the lab host is refused before any branding code runs; the lab menu holds.
      await expectHostRefused(
        await send('PUT', '/v1/admin/branding/phone-menu', tokens.demoAdmin, HOSTS.lab, demoMenu),
        'phone menu save on the lab host',
      );
      await expectHostRefused(
        await send('DELETE', '/v1/admin/branding/phone-menu', tokens.demoAdmin, HOSTS.lab),
        'phone menu clear on the lab host',
      );
      expect(await stored(tenantIds.lab)).toEqual(labMenu);

      // Member and support: 403 on both routes; the demo menu holds.
      const demoSupport = await signInAs('support@rede-demo.local', SEED_PASSWORD);
      for (const token of [tokens.demoMember, demoSupport]) {
        const put = await send('PUT', '/v1/admin/branding/phone-menu', token, HOSTS.demo, labMenu);
        expect(put.status).toBe(403);
        const del = await send('DELETE', '/v1/admin/branding/phone-menu', token, HOSTS.demo);
        expect(del.status).toBe(403);
        expect(await stored(tenantIds.demo)).toEqual(demoMenu);
      }

      // The lab admin's clear is the positive control of the delete: the lab goes back to the shell
      // menu and the demo menu stays.
      const labClear = await send(
        'DELETE',
        '/v1/admin/branding/phone-menu',
        tokens.labAdmin,
        HOSTS.lab,
      );
      expect(labClear.status).toBe(200);
      expect(await stored(tenantIds.lab)).toBeNull();
      expect(await stored(tenantIds.demo)).toEqual(demoMenu);
      expect(await menuOf(tokens.demoMember, HOSTS.demo)).toEqual(demoMenu);
    } finally {
      await sweepMenus();
    }
  });

  it('phase 08.5 sweep: store course and live access — a rede-lab member lists none of rede-demo’s courses or lives, gets the bare 404 for a rede-demo course, live and product read, and a rede-demo session on the lab host is refused on all four access routes, each beside its positive control (08.5-05, STORE-23, T-08.5-25)', async () => {
    // | Route                                       | Negative asserted here                                     |
    // |---------------------------------------------|------------------------------------------------------------|
    // | GET /v1/store/course-access                 | the lab member's list names no demo course                 |
    // | GET /v1/store/courses/{courseId}/access     | a demo course id from the lab member: bare 404             |
    // | GET /v1/store/live-access                   | the lab member's list names no demo live                   |
    // | GET /v1/store/lives/{liveId}/access         | a demo live id from the lab member: bare 404               |
    // | GET /v1/store/products/{productId}          | a demo product from the lab member: bare 404 (08.2 rule, re-asserted: the detail now names courses and lives) |
    // | every route above                           | a demo session on the lab host: 403 TENANT_HOST_MISMATCH   |
    //
    // Both seed tenants get `store` and `courses` ON for the case; their rows go back in `finally`.
    const name = `st-iso85-${RUN}`;
    const restores = [
      await withModuleEnabled('demo', 'store'),
      await withModuleEnabled('lab', 'store'),
      await withModuleEnabled('demo', 'courses'),
      await withModuleEnabled('lab', 'courses'),
    ];
    const productIds: string[] = [];
    const courseIds: string[] = [];
    const liveIds: string[] = [];
    const send = (path: string, token: string, host: string, method = 'GET', body?: object) =>
      api.request(path, {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          [TENANT_HOST_HEADER]: host,
          ...(body ? { 'content-type': 'application/json' } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    const created = async (res: Response | Promise<Response>, into: string[]) => {
      const answer = await res;
      expect(answer.status).toBe(201);
      const id = ((await answer.json()) as { id: string }).id;
      into.push(id);
      return id;
    };
    const bare404 = async (res: Response) => {
      expect(res.status).toBe(404);
      const body = (await res.json()) as Envelope;
      expect(body.error.code).toBe('NOT_FOUND');
      expect(body.error).not.toHaveProperty('details');
    };
    /** One tenant's published course, live and the product linking both, by its own admin. */
    const fixture = async (token: string, host: string) => {
      const courseId = await created(
        send('/v1/courses', token, host, 'POST', { title: name, instructorName: 'Instrutora' }),
        courseIds,
      );
      await adminSql`
        update public.courses set status = 'published', published_at = now()
         where id = ${courseId}::uuid`;
      const liveId = await created(
        send('/v1/courses/lives', token, host, 'POST', {
          title: name,
          startsAt: new Date(Date.now() + 86_400_000).toISOString(),
          durationMin: 60,
          externalUrl: 'https://youtu.be/isolamento-085',
        }),
        liveIds,
      );
      const productId = await created(
        send('/v1/store/products', token, host, 'POST', {
          name,
          priceCents: 990,
          courseIds: [courseId],
          liveIds: [liveId],
        }),
        productIds,
      );
      return { courseId, liveId, productId };
    };
    try {
      const demo = await fixture(tokens.demoAdmin, HOSTS.demo);
      const lab = await fixture(tokens.labAdmin, HOSTS.lab);
      const demoIds = [demo.courseId, demo.liveId, demo.productId];

      // Positive control (lab): the lab member's lists and single reads answer its OWN rows, locked.
      const labCourses = await send('/v1/store/course-access', tokens.labMember, HOSTS.lab);
      expect(labCourses.status).toBe(200);
      const labCoursesText = await labCourses.text();
      expect(labCoursesText).toContain(lab.courseId);
      const labLives = await send('/v1/store/live-access', tokens.labMember, HOSTS.lab);
      expect(labLives.status).toBe(200);
      const labLivesText = await labLives.text();
      expect(labLivesText).toContain(lab.liveId);
      for (const path of [
        `/v1/store/courses/${lab.courseId}/access`,
        `/v1/store/lives/${lab.liveId}/access`,
      ]) {
        const own = await send(path, tokens.labMember, HOSTS.lab);
        expect(own.status, path).toBe(200);
        expect(((await own.json()) as { locked: boolean }).locked).toBe(true);
      }
      const labDetail = await send(
        `/v1/store/products/${lab.productId}`,
        tokens.labMember,
        HOSTS.lab,
      );
      expect(labDetail.status).toBe(200);
      const labDetailBody = (await labDetail.json()) as {
        unlockedCourses: { id: string }[];
        unlockedLives: { id: string }[];
      };
      expect(labDetailBody.unlockedCourses.map((c) => c.id)).toEqual([lab.courseId]);
      expect(labDetailBody.unlockedLives.map((l) => l.id)).toEqual([lab.liveId]);

      // Negatives: the lab lists name nothing of rede-demo; demo ids are the bare 404.
      for (const leak of demoIds) {
        expect(labCoursesText).not.toContain(leak);
        expect(labLivesText).not.toContain(leak);
        expect(JSON.stringify(labDetailBody)).not.toContain(leak);
      }
      for (const path of [
        `/v1/store/courses/${demo.courseId}/access`,
        `/v1/store/lives/${demo.liveId}/access`,
        `/v1/store/products/${demo.productId}`,
      ]) {
        await bare404(await send(path, tokens.labMember, HOSTS.lab));
      }

      // Positive control (demo): the demo member reads its own rows on its own host.
      const demoCourses = await (
        await send('/v1/store/course-access', tokens.demoMember, HOSTS.demo)
      ).text();
      expect(demoCourses).toContain(demo.courseId);
      expect(demoCourses).not.toContain(lab.courseId);
      const demoLives = await (
        await send('/v1/store/live-access', tokens.demoMember, HOSTS.demo)
      ).text();
      expect(demoLives).toContain(demo.liveId);
      expect(demoLives).not.toContain(lab.liveId);
      for (const path of [
        `/v1/store/courses/${demo.courseId}/access`,
        `/v1/store/lives/${demo.liveId}/access`,
        `/v1/store/products/${demo.productId}`,
      ]) {
        expect((await send(path, tokens.demoMember, HOSTS.demo)).status, path).toBe(200);
      }

      // A demo session on the lab host is refused before any store code runs.
      for (const path of [
        '/v1/store/course-access',
        `/v1/store/courses/${lab.courseId}/access`,
        '/v1/store/live-access',
        `/v1/store/lives/${lab.liveId}/access`,
        `/v1/store/products/${lab.productId}`,
      ]) {
        const res = await send(path, tokens.demoMember, HOSTS.lab);
        expect(res.status, path).toBe(403);
        expect(await code(res)).toBe('TENANT_HOST_MISMATCH');
      }
    } finally {
      // Products first (their links cascade), then the lives and courses.
      if (productIds.length > 0) {
        await adminSql`delete from public.store_products where id = any(${productIds}::uuid[])`;
      }
      if (liveIds.length > 0) {
        await adminSql`delete from public.course_lives where id = any(${liveIds}::uuid[])`;
      }
      if (courseIds.length > 0) {
        await adminSql`delete from public.courses where id = any(${courseIds}::uuid[])`;
      }
      for (const restore of restores.reverse()) await restore();
    }
  });

  it('phase 8 sweep: every Phase 8 route answers a demo admin about its own tenant only, each block beside its positive control (08-10, TENANT-05)', async () => {
    // The Phase 8 route inventory (08-10, `tests/isolation-inventory.ts`). Every row is asserted
    // below: the rede-lab id (or the rede-lab row) through the demo admin's lane, beside the demo
    // positive control in the same test, and every route again on the lab's registered host
    // (403 TENANT_HOST_MISMATCH, the "hosts" block).
    //
    // | Route                                                | Negative asserted here                                   |
    // |------------------------------------------------------|----------------------------------------------------------|
    // | GET    /v1/admin/moderation-log                      | a full walk never lists a lab row; the sweep's rows do    |
    // | GET    /v1/admin/members                             | a full walk never lists a lab membership                  |
    // | GET    /v1/admin/members/{id}                        | a lab membership id is the bare 404 (= unknown id)        |
    // | POST   /v1/admin/members/{id}/block                  | bare 404, the lab row byte-identical                      |
    // | POST   /v1/admin/members/{id}/unblock                | bare 404, the lab row byte-identical                      |
    // | PUT    /v1/admin/members/{id}/role                   | bare 404, the lab row byte-identical                      |
    // | DELETE /v1/feed/comments/{id}                        | a lab comment is the bare 404 and stays live              |
    // | DELETE /v1/stories/{id}/comments/{id}                | a lab story comment is the bare 404 and stays live        |
    // | GET    /v1/admin/branding                            | names the demo brand only                                 |
    // | PUT    /v1/admin/branding/colors                     | rede-lab's tenant row unchanged (snapshot)                |
    // | POST   /v1/admin/branding/uploads                    | minted under the demo prefix; lab row unchanged           |
    // | POST   /v1/admin/branding/uploads/{uploadId}/complete| a lab uploadId is the same 404 an unknown one gets        |
    // | DELETE /v1/admin/branding/icon                       | rede-lab's tenant row unchanged (snapshot)                |
    // | PATCH  /v1/admin/tenant                              | rede-lab's display name unchanged (snapshot)              |
    // | GET    /v1/admin/rules                               | answers the demo text and version only                    |
    // | PUT    /v1/admin/rules                               | rede-lab's rules text and version unchanged (snapshot)    |
    //
    // Then the 08-01 assumption-delta invariant: no `moderation_log` row anywhere names an actor or a
    // target membership of ANOTHER tenant, and every row this sweep wrote is anchored in its own.
    //
    // A THROWAWAY demo member is the subject of every demo-side write (block, unblock, role, the
    // removed comments), so the seeded rows later files count are never touched. rede-demo's tenant
    // row (brand, name, rules) is snapshotted and written back in `finally`, its added Storage
    // objects removed and the icon derivations it queued closed.
    const sweepStart = await dbNow();
    const asDemoAdmin = (method: string, path: string, body?: unknown) =>
      send(method, path, tokens.demoAdmin, HOSTS.demo, body);

    const subjectEmail = `varredura8-${RUN}@rede-demo.local`;
    await throwawayMember(tenantIds.demo, subjectEmail);
    const subjectUser = throwawayUsers[throwawayUsers.length - 1] ?? '';
    const demoSubject = await membershipIdOf(tenantIds.demo, subjectEmail);
    const labAdminMembership = await membershipIdOf(tenantIds.lab, 'admin@rede-lab.local');
    const labMemberMembership = membershipIds.lab;
    const labAdminUser = await userIdOf('admin@rede-lab.local');
    const labMemberUser = await userIdOf('member@rede-lab.local');

    type Settings = {
      display_name: string;
      branding: Record<string, unknown>;
      rules_text: string;
      rules_version: number;
    };
    const settingsOf = async (tenantId: string): Promise<Settings> => {
      const [row] = await adminSql<Settings[]>`
        select display_name, branding, rules_text, rules_version
          from public.tenants where id = ${tenantId}::uuid`;
      if (!row) throw new Error(`tenant ${tenantId} not found`);
      return row;
    };
    const membershipRow = async (id: string) => {
      const [row] = await adminSql<{ row: unknown }[]>`
        select to_jsonb(m) as row from public.memberships m where m.id = ${id}::uuid`;
      return row?.row;
    };
    const commentRow = async (id: string) => {
      const [row] = await adminSql<{ deleted_at: string | null; tenant_id: string }[]>`
        select deleted_at::text, tenant_id::text from public.feed_comments where id = ${id}::uuid`;
      return row;
    };
    const brandingObjects = async (tenantId: string) =>
      (
        await adminSql<{ name: string }[]>`
          select name from storage.objects
           where bucket_id = 'branding' and name like ${`${tenantId}/%`}`
      ).map((row) => row.name);

    const labSettingsBefore = await settingsOf(tenantIds.lab);
    const demoSettingsBefore = await settingsOf(tenantIds.demo);
    const labMembershipBefore = await membershipRow(labMemberMembership);
    const objectsBefore = {
      demo: new Set(await brandingObjects(tenantIds.demo)),
      lab: new Set(await brandingObjects(tenantIds.lab)),
    };

    // ONE rede-lab log row, through the admin SQL lane (the log is append-only for every lane, but
    // INSERT is not refused to the owner) — the row the demo admin must never be shown.
    const [labLog] = await adminSql<{ id: string }[]>`
      insert into public.moderation_log
        (tenant_id, action, actor_user_id, actor_membership_id, target_user_id, target_membership_id,
         reason)
      values (${tenantIds.lab}::uuid, 'member_blocked', ${labAdminUser}::uuid,
              ${labAdminMembership}::uuid, ${labMemberUser}::uuid, ${labMemberMembership}::uuid,
              ${`Varredura 08-10 ${RUN}`})
      returning id::text as id`;
    const labLogId = labLog?.id ?? '';
    expect(labLogId).not.toBe('');

    const commentIds: string[] = [];
    const storyIds: string[] = [];
    try {
      // ── /v1/admin/members/{id} (read, block, unblock, role): lab id = unknown id, bare 404 ──────
      const memberCalls = (id: string) =>
        [
          ['read', 'GET', `/v1/admin/members/${id}`, undefined],
          ['block', 'POST', `/v1/admin/members/${id}/block`, { reason: 'Isolamento 08-10' }],
          ['unblock', 'POST', `/v1/admin/members/${id}/unblock`, {}],
          ['role', 'PUT', `/v1/admin/members/${id}/role`, { role: 'support_tenant' }],
        ] as const;
      const unknownMembership = crypto.randomUUID();
      const foreignCalls = memberCalls(labMemberMembership);
      for (const [index, [label, method, path, body]] of memberCalls(unknownMembership).entries()) {
        const unknownText = await expectBareNotFound(
          await asDemoAdmin(method, path, body),
          `members ${label} (unknown id)`,
        );
        const foreign = foreignCalls[index];
        if (!foreign) throw new Error('member call table out of step');
        const foreignText = await expectBareNotFound(
          await asDemoAdmin(foreign[1], foreign[2], foreign[3]),
          `members ${label} (lab id)`,
        );
        expect(sansRequestId(foreignText), label).toEqual(sansRequestId(unknownText));
        for (const needle of [tenantIds.lab, 'rede-lab', 'member@rede-lab.local']) {
          expect(foreignText, label).not.toContain(needle);
        }
      }
      expect(await membershipRow(labMemberMembership)).toEqual(labMembershipBefore);

      // Positive control: the same four calls on the demo subject succeed.
      const ownRead = await asDemoAdmin('GET', `/v1/admin/members/${demoSubject}`);
      expect(ownRead.status).toBe(200);
      expect(((await ownRead.json()) as { membershipId: string }).membershipId).toBe(demoSubject);
      const blocked = await asDemoAdmin('POST', `/v1/admin/members/${demoSubject}/block`, {
        reason: 'Isolamento 08-10',
      });
      expect(blocked.status).toBe(200);
      expect(((await blocked.json()) as { status: string }).status).toBe('blocked');
      const unblocked = await asDemoAdmin('POST', `/v1/admin/members/${demoSubject}/unblock`, {});
      expect(unblocked.status).toBe(200);
      expect(((await unblocked.json()) as { status: string }).status).toBe('active');
      for (const role of ['support_tenant', 'member'] as const) {
        const changed = await asDemoAdmin('PUT', `/v1/admin/members/${demoSubject}/role`, { role });
        expect(changed.status, role).toBe(200);
        expect(((await changed.json()) as { role: string }).role).toBe(role);
      }
      expect(await membershipRow(labMemberMembership)).toEqual(labMembershipBefore);

      // ── GET /v1/admin/members: a full walk lists the demo subject and never a lab membership ───
      const listedMembers: string[] = [];
      let memberCursor: string | null = null;
      for (let guard = 0; guard < 100; guard++) {
        const query: string = memberCursor
          ? `?limit=50&cursor=${encodeURIComponent(memberCursor)}`
          : '?limit=50';
        const res = await asDemoAdmin('GET', `/v1/admin/members${query}`);
        expect(res.status).toBe(200);
        const page = (await res.json()) as {
          items: { membershipId: string }[];
          nextCursor: string | null;
        };
        listedMembers.push(...page.items.map((item) => item.membershipId));
        memberCursor = page.nextCursor;
        if (memberCursor === null) break;
      }
      expect(listedMembers).toContain(demoSubject);
      expect(listedMembers).toContain(membershipIds.demo);
      const labMemberships = await adminSql<{ id: string }[]>`
        select id::text as id from public.memberships where tenant_id = ${tenantIds.lab}::uuid`;
      expect(labMemberships.length).toBeGreaterThan(0);
      for (const row of labMemberships) expect(listedMembers).not.toContain(row.id);

      // ── DELETE /v1/feed/comments/{id}: the lab comment is the bare 404 and stays live ──────────
      const labFeedComment = await seedComment(
        tenantIds.lab,
        { postId: postIds.lab },
        labMemberUser,
      );
      const demoFeedComment = await seedComment(
        tenantIds.demo,
        { postId: postIds.demo },
        subjectUser,
      );
      commentIds.push(labFeedComment, demoFeedComment);
      const unknownFeed = await expectBareNotFound(
        await asDemoAdmin('DELETE', `/v1/feed/comments/${crypto.randomUUID()}`),
        'feed comment (unknown id)',
      );
      const foreignFeed = await expectBareNotFound(
        await asDemoAdmin('DELETE', `/v1/feed/comments/${labFeedComment}`),
        'feed comment (lab id)',
      );
      expect(sansRequestId(foreignFeed)).toEqual(sansRequestId(unknownFeed));
      expect((await commentRow(labFeedComment))?.deleted_at).toBeNull();
      // Positive control: the demo admin removes the demo subject's comment.
      const ownFeed = await asDemoAdmin('DELETE', `/v1/feed/comments/${demoFeedComment}`);
      expect(ownFeed.status).toBe(200);
      expect((await commentRow(demoFeedComment))?.deleted_at).not.toBeNull();

      // ── DELETE /v1/stories/{id}/comments/{id}: same, on two fresh live stories ────────────────
      const demoStory = await seedLiveStory(tenantIds.demo, 'admin@rede-demo.local');
      const labStory = await seedLiveStory(tenantIds.lab, 'admin@rede-lab.local');
      storyIds.push(demoStory, labStory);
      const labStoryComment = await seedComment(
        tenantIds.lab,
        { storyId: labStory },
        labMemberUser,
      );
      const demoStoryComment = await seedComment(
        tenantIds.demo,
        { storyId: demoStory },
        subjectUser,
      );
      commentIds.push(labStoryComment, demoStoryComment);
      const unknownStoryComment = await expectBareNotFound(
        await asDemoAdmin('DELETE', `/v1/stories/${demoStory}/comments/${crypto.randomUUID()}`),
        'story comment (unknown id)',
      );
      for (const [label, path] of [
        ['lab story, lab comment', `/v1/stories/${labStory}/comments/${labStoryComment}`],
        ['demo story, lab comment', `/v1/stories/${demoStory}/comments/${labStoryComment}`],
      ] as const) {
        const text = await expectBareNotFound(await asDemoAdmin('DELETE', path), label);
        expect(sansRequestId(text), label).toEqual(sansRequestId(unknownStoryComment));
      }
      expect((await commentRow(labStoryComment))?.deleted_at).toBeNull();
      const ownStoryComment = await asDemoAdmin(
        'DELETE',
        `/v1/stories/${demoStory}/comments/${demoStoryComment}`,
      );
      expect(ownStoryComment.status).toBe(204);
      expect((await commentRow(demoStoryComment))?.deleted_at).not.toBeNull();

      // ── GET /v1/admin/moderation-log: the sweep's demo rows appear, a lab row never does ───────
      const loggedIds: string[] = [];
      let logCursor: string | null = null;
      for (let guard = 0; guard < 200; guard++) {
        const query: string = logCursor
          ? `?limit=50&cursor=${encodeURIComponent(logCursor)}`
          : '?limit=50';
        const res = await asDemoAdmin('GET', `/v1/admin/moderation-log${query}`);
        expect(res.status).toBe(200);
        const page = (await res.json()) as { items: { id: string }[]; nextCursor: string | null };
        loggedIds.push(...page.items.map((item) => item.id));
        logCursor = page.nextCursor;
        if (logCursor === null) break;
      }
      // Positive control: block, unblock, two role changes and two comment removals — six rows.
      const sweepRows = await adminSql<{ id: string }[]>`
        select id::text as id from public.moderation_log
         where tenant_id = ${tenantIds.demo}::uuid and created_at >= ${sweepStart}`;
      expect(sweepRows).toHaveLength(6);
      for (const row of sweepRows) expect(loggedIds).toContain(row.id);
      const labLogRows = await adminSql<{ id: string }[]>`
        select id::text as id from public.moderation_log where tenant_id = ${tenantIds.lab}::uuid`;
      expect(labLogRows.map((row) => row.id)).toContain(labLogId);
      for (const row of labLogRows) expect(loggedIds).not.toContain(row.id);

      // ── Tenant settings: brand, name and rules move rede-demo only ─────────────────────────────
      const brand = await asDemoAdmin('GET', '/v1/admin/branding');
      expect(brand.status).toBe(200);
      const brandText = await brand.text();
      expect(
        (JSON.parse(brandText) as { tenant: { displayName: string } }).tenant.displayName,
      ).toBe(demoSettingsBefore.display_name);
      for (const needle of [tenantIds.lab, labSettingsBefore.display_name]) {
        expect(brandText).not.toContain(needle);
      }

      const colours = await asDemoAdmin('PUT', '/v1/admin/branding/colors', {
        primary: '#9d174d',
        secondary: '#f9a8d4',
        confirmLowContrast: true,
      });
      expect(colours.status).toBe(200);
      expect(
        ((await settingsOf(tenantIds.demo)).branding.colors as { primary?: string }).primary,
      ).toBe('#9d174d');

      // A real PNG, rendered through the kernel (the api package has no `sharp` of its own).
      const { deriveIconSet } = await import('@rede-social/core/server/branding/icons');
      const png = (
        await deriveIconSet(
          Buffer.from(
            '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="120" viewBox="0 0 300 120"><rect width="300" height="120" rx="12" fill="#9d174d"/></svg>',
          ),
          { primaryHex: '#9d174d', mime: 'image/svg+xml' },
        )
      ).i512;
      const putBytes = async (signedUrl: string) => {
        const put = await fetch(signedUrl, {
          method: 'PUT',
          body: new Uint8Array(png),
          headers: { 'content-type': 'image/png', 'x-upsert': 'false' },
        });
        expect(put.ok).toBe(true);
      };
      const uploadBody = { kind: 'logo', mime: 'image/png', size: png.length };

      // The LAB upload is started through the PLATFORM route as the super admin, and its bytes
      // really land under rede-lab's prefix: the strongest negative the complete route can face.
      const labStart = await api.request(`/v1/platform/tenants/${tenantIds.lab}/branding/uploads`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${tokens.superAdmin}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify(uploadBody),
      });
      expect(labStart.status).toBe(201);
      const labUpload = (await labStart.json()) as {
        uploadId: string;
        signedUrl: string;
        path: string;
      };
      expect(labUpload.path.startsWith(`${tenantIds.lab}/`)).toBe(true);
      await putBytes(labUpload.signedUrl);

      const demoStart = await asDemoAdmin('POST', '/v1/admin/branding/uploads', uploadBody);
      expect(demoStart.status).toBe(201);
      const demoUpload = (await demoStart.json()) as {
        uploadId: string;
        signedUrl: string;
        path: string;
      };
      expect(demoUpload.path.startsWith(`${tenantIds.demo}/`)).toBe(true);
      await putBytes(demoUpload.signedUrl);

      const foreignComplete = await asDemoAdmin(
        'POST',
        `/v1/admin/branding/uploads/${labUpload.uploadId}/complete`,
      );
      const unknownComplete = await asDemoAdmin(
        'POST',
        `/v1/admin/branding/uploads/logo-${crypto.randomUUID()}.png/complete`,
      );
      expect(foreignComplete.status).toBe(404);
      expect(unknownComplete.status).toBe(404);
      const foreignCompleteText = await foreignComplete.text();
      expect(sansRequestId(foreignCompleteText)).toEqual(
        sansRequestId(await unknownComplete.text()),
      );
      expect(foreignCompleteText).not.toContain(tenantIds.lab);
      // The lab object is untouched: never recorded on either side, never removed.
      expect(await brandingObjects(tenantIds.lab)).toContain(labUpload.path);
      // Positive control: the demo's own upload completes and becomes the demo logo.
      const ownComplete = await asDemoAdmin(
        'POST',
        `/v1/admin/branding/uploads/${demoUpload.uploadId}/complete`,
      );
      expect(ownComplete.status).toBe(200);
      const completed = (await ownComplete.json()) as {
        tenant: { branding: { logoUrl: string | null } };
      };
      expect(completed.tenant.branding.logoUrl?.endsWith(demoUpload.path)).toBe(true);

      expect((await asDemoAdmin('DELETE', '/v1/admin/branding/icon')).status).toBe(200);

      const renamed = await asDemoAdmin('PATCH', '/v1/admin/tenant', {
        displayName: 'Rede Demo Varredura',
      });
      expect(renamed.status).toBe(200);
      expect((await settingsOf(tenantIds.demo)).display_name).toBe('Rede Demo Varredura');

      const rules = await asDemoAdmin('GET', '/v1/admin/rules');
      expect(rules.status).toBe(200);
      expect(await rules.json()).toEqual({
        rulesText: demoSettingsBefore.rules_text,
        rulesVersion: demoSettingsBefore.rules_version,
      });
      const saved = await asDemoAdmin('PUT', '/v1/admin/rules', {
        rulesText: `${demoSettingsBefore.rules_text}\n\nVarredura 08-10.`,
      });
      expect(saved.status).toBe(200);
      expect(((await saved.json()) as { rulesVersion: number }).rulesVersion).toBe(
        demoSettingsBefore.rules_version + 1,
      );

      // Every write above moved rede-demo, and rede-lab's tenant row is exactly as it was.
      expect(await settingsOf(tenantIds.lab)).toEqual(labSettingsBefore);

      // ── Hosts: every Phase 8 route, demo admin on the lab's registered host ────────────────────
      for (const [method, path, body] of [
        ['GET', '/v1/admin/moderation-log', undefined],
        ['GET', '/v1/admin/members', undefined],
        ['GET', `/v1/admin/members/${demoSubject}`, undefined],
        ['POST', `/v1/admin/members/${labMemberMembership}/block`, {}],
        ['POST', `/v1/admin/members/${labMemberMembership}/unblock`, {}],
        ['PUT', `/v1/admin/members/${labMemberMembership}/role`, { role: 'support_tenant' }],
        ['GET', '/v1/admin/branding', undefined],
        ['PUT', '/v1/admin/branding/colors', { primary: '#b91c1c', secondary: '#fca5a5' }],
        ['POST', '/v1/admin/branding/uploads', uploadBody],
        ['POST', `/v1/admin/branding/uploads/${labUpload.uploadId}/complete`, undefined],
        ['DELETE', '/v1/admin/branding/icon', undefined],
        ['PATCH', '/v1/admin/tenant', { displayName: 'Invadido' }],
        ['GET', '/v1/admin/rules', undefined],
        ['PUT', '/v1/admin/rules', { rulesText: 'Invadido.' }],
        ['DELETE', `/v1/feed/comments/${labFeedComment}`, undefined],
        ['DELETE', `/v1/stories/${labStory}/comments/${labStoryComment}`, undefined],
      ] as const) {
        await expectHostRefused(
          await send(method, path, tokens.demoAdmin, HOSTS.lab, body),
          `${method} ${path}`,
        );
      }
      expect(await settingsOf(tenantIds.lab)).toEqual(labSettingsBefore);
      expect(await membershipRow(labMemberMembership)).toEqual(labMembershipBefore);
      expect((await commentRow(labFeedComment))?.deleted_at).toBeNull();
      expect((await commentRow(labStoryComment))?.deleted_at).toBeNull();

      // ── The 08-01 assumption-delta invariant, over the WHOLE table ────────────────────────────
      // No row anywhere names an actor or a target membership that belongs to ANOTHER tenant. A
      // membership that no longer exists (an auth user deleted by a fixture's cleanup, which
      // cascades) cannot belong to another tenant either, so it does not count against the row.
      const crossed = await adminSql<{ id: string }[]>`
        select l.id::text as id from public.moderation_log l
         where exists (select 1 from public.memberships m
                        where m.id = l.actor_membership_id and m.tenant_id <> l.tenant_id)
            or exists (select 1 from public.memberships m
                        where m.id = l.target_membership_id and m.tenant_id <> l.tenant_id)`;
      expect(crossed).toEqual([]);
      // …and every row this sweep wrote (both tenants) is anchored in memberships of its own tenant.
      const unanchored = await adminSql<{ id: string }[]>`
        select l.id::text as id from public.moderation_log l
         where (l.created_at >= ${sweepStart} or l.id = ${labLogId}::uuid)
           and not (exists (select 1 from public.memberships m
                             where m.id = l.actor_membership_id and m.tenant_id = l.tenant_id)
                and exists (select 1 from public.memberships m
                             where m.id = l.target_membership_id and m.tenant_id = l.tenant_id))`;
      expect(unanchored).toEqual([]);
    } finally {
      if (commentIds.length > 0) {
        await adminSql`delete from public.feed_comments where id = any(${commentIds}::uuid[])`;
      }
      if (storyIds.length > 0) {
        await adminSql`delete from public.stories where id = any(${storyIds}::uuid[])`;
      }
      // rede-demo's tenant row goes back exactly as found (brand, name, rules and version).
      await adminSql`
        update public.tenants
           set display_name = ${demoSettingsBefore.display_name},
               branding = ${adminSql.json(demoSettingsBefore.branding as never)},
               rules_text = ${demoSettingsBefore.rules_text},
               rules_version = ${demoSettingsBefore.rules_version}
         where id = ${tenantIds.demo}::uuid`;
      for (const key of ['demo', 'lab'] as const) {
        const added = (await brandingObjects(tenantIds[key])).filter(
          (name) => !objectsBefore[key].has(name),
        );
        if (added.length > 0) await storageAdmin().from('branding').remove(added);
      }
      await closeJobsSince(sweepStart, [tenantIds.demo, tenantIds.lab]);
    }
  });

  /*
   * 08-10 — the INVENTORY SWEEPS. Building `tests/isolation-inventory.ts` from `app.routes` found
   * pre-Phase-8 routes whose cross-tenant proof lived only in their own feature suite (or nowhere):
   * mostly the writes and the manage-only reads that f2's GET-only loop never reached. Each sweep
   * below closes one family, in the same shape as the phase sweeps: the rede-lab id through the demo
   * lane is the bare 404 an unknown id gets, the lab's rows are byte-identical afterwards, the demo
   * positive control succeeds IN THE SAME TEST, and every route is refused on the lab's host.
   */

  it("inventory sweep: me and media — the caller's own profile, nudge, invite answer and asset reads, never another tenant's (08-10)", async () => {
    // | Route                               | Negative asserted here                                     |
    // |-------------------------------------|------------------------------------------------------------|
    // | GET  /v1/me/profile                 | each member reads its OWN membership's profile; lab host 403 |
    // | POST /v1/me/profile/dismiss-nudge   | the lab member's profile row is byte-identical; lab host 403 |
    // | POST /v1/me/accept-invite           | answers rede-demo only (already_active); lab host 403       |
    // | GET  /v1/me/invite                  | one boolean about the caller's own identity; lab host 403   |
    // | GET  /v1/media                      | a full admin walk never lists a lab asset; lab host 403     |
    // | GET  /v1/media/{assetId}            | a lab asset id is the bare 404 (= unknown id); lab host 403 |
    for (const [token, host, membershipId] of [
      [tokens.demoMember, HOSTS.demo, membershipIds.demo],
      [tokens.labMember, HOSTS.lab, membershipIds.lab],
    ] as const) {
      const res = await send('GET', '/v1/me/profile', token, host);
      expect(res.status).toBe(200);
      expect(((await res.json()) as { membershipId: string }).membershipId).toBe(membershipId);
    }
    await expectHostRefused(
      await send('GET', '/v1/me/profile', tokens.demoMember, HOSTS.lab),
      'GET /v1/me/profile',
    );

    // The nudge: a throwaway demo member dismisses its own; the lab member's row never moves.
    const labProfile = async () => {
      const [row] = await adminSql<{ row: unknown }[]>`
        select to_jsonb(p) as row from public.member_profiles p
         where p.membership_id = ${membershipIds.lab}::uuid`;
      return row?.row;
    };
    const labProfileBefore = await labProfile();
    expect(labProfileBefore).toBeTruthy();
    const nudgeEmail = `nudge-${RUN}@rede-demo.local`;
    const nudgeToken = await throwawayMember(tenantIds.demo, nudgeEmail);
    const nudgeMembership = await membershipIdOf(tenantIds.demo, nudgeEmail);
    await expectHostRefused(
      await send('POST', '/v1/me/profile/dismiss-nudge', nudgeToken, HOSTS.lab),
      'POST /v1/me/profile/dismiss-nudge',
    );
    const dismissed = await send('POST', '/v1/me/profile/dismiss-nudge', nudgeToken, HOSTS.demo);
    expect(dismissed.status).toBe(200);
    const nudged = (await dismissed.json()) as { membershipId: string; needsNudge: boolean };
    expect(nudged.membershipId).toBe(nudgeMembership);
    expect(nudged.needsNudge).toBe(false);
    expect(await labProfile()).toEqual(labProfileBefore);

    // The invite answer: the tenant is the membership's, never the request's. An already-active
    // demo member replaying it learns about rede-demo only and writes nothing.
    const [demoRules] = await adminSql<{ rules_version: number }[]>`
      select rules_version from public.tenants where id = ${tenantIds.demo}::uuid`;
    const consents = {
      rulesVersion: demoRules?.rules_version ?? 1,
      termsVersion: PLATFORM_TERMS_VERSION,
    };
    const consentRows = async () => {
      const [row] = await adminSql<{ n: number }[]>`
        select count(*)::int as n from public.consent_records
         where tenant_id in (${tenantIds.demo}::uuid, ${tenantIds.lab}::uuid)`;
      return row?.n ?? 0;
    };
    const consentsBefore = await consentRows();
    await expectHostRefused(
      await send('POST', '/v1/me/accept-invite', tokens.demoMember, HOSTS.lab, consents),
      'POST /v1/me/accept-invite',
    );
    const replay = await send(
      'POST',
      '/v1/me/accept-invite',
      tokens.demoMember,
      HOSTS.demo,
      consents,
    );
    expect(replay.status).toBe(200);
    expect(await replay.json()).toEqual({ tenantSlug: 'rede-demo', landing: '/inicio' });
    expect(await consentRows()).toBe(consentsBefore);

    // The accept screen's question (08.1-06, D-314): a fact about the caller's OWN identity only
    // (one boolean, no tenant row); the seeded member has a password. The lab host refuses it.
    await expectHostRefused(
      await send('GET', '/v1/me/invite', tokens.demoMember, HOSTS.lab),
      'GET /v1/me/invite',
    );
    const inviteContext = await send('GET', '/v1/me/invite', tokens.demoMember, HOSTS.demo);
    expect(inviteContext.status).toBe(200);
    expect(await inviteContext.json()).toEqual({ passwordRequired: false });

    // The asset list: a full walk by the demo admin lists the demo's assets and none of the lab's.
    const listedAssets: string[] = [];
    let cursor: string | null = null;
    for (let guard = 0; guard < 200; guard++) {
      const query: string = cursor ? `?limit=50&cursor=${encodeURIComponent(cursor)}` : '?limit=50';
      const res = await send('GET', `/v1/media${query}`, tokens.demoAdmin, HOSTS.demo);
      expect(res.status).toBe(200);
      const page = (await res.json()) as { items: { id: string }[]; nextCursor: string | null };
      listedAssets.push(...page.items.map((item) => item.id));
      cursor = page.nextCursor;
      if (cursor === null) break;
    }
    for (const id of [assets.demoVideo, assets.demoCover]) expect(listedAssets).toContain(id);
    const labAssets = await adminSql<{ id: string }[]>`
      select id::text as id from public.media_assets where tenant_id = ${tenantIds.lab}::uuid`;
    expect(labAssets.length).toBeGreaterThan(0);
    for (const row of labAssets) expect(listedAssets).not.toContain(row.id);
    await expectHostRefused(
      await send('GET', '/v1/media', tokens.demoAdmin, HOSTS.lab),
      'GET /v1/media',
    );

    // One asset: the lab's cover is the same bare 404 an unknown id gets; the demo's is 200.
    const unknownAsset = await expectBareNotFound(
      await send('GET', `/v1/media/${crypto.randomUUID()}`, tokens.demoAdmin, HOSTS.demo),
      'asset (unknown id)',
    );
    const foreignAsset = await expectBareNotFound(
      await send('GET', `/v1/media/${assets.labCover}`, tokens.demoAdmin, HOSTS.demo),
      'asset (lab id)',
    );
    expect(sansRequestId(foreignAsset)).toEqual(sansRequestId(unknownAsset));
    expect(foreignAsset).not.toContain(tenantIds.lab);
    const ownAsset = await send(
      'GET',
      `/v1/media/${assets.demoCover}`,
      tokens.demoAdmin,
      HOSTS.demo,
    );
    expect(ownAsset.status).toBe(200);
    expect(((await ownAsset.json()) as { id: string }).id).toBe(assets.demoCover);
    await expectHostRefused(
      await send('GET', `/v1/media/${assets.demoCover}`, tokens.demoAdmin, HOSTS.lab),
      'GET /v1/media/{assetId}',
    );
  });

  it('inventory sweep: feed — every post, like and comment route refuses the lab ids as the bare 404 beside its demo positive control (08-10)', async () => {
    // | Route                                      | Negative asserted here                               |
    // |--------------------------------------------|------------------------------------------------------|
    // | POST   /v1/feed/posts                      | a lab community is the bare 404, a lab image is the  |
    // |                                            | one `asset_not_usable` code with no id echoed back   |
    // | PATCH  /v1/feed/posts/{id}                 | lab post: bare 404, the lab row byte-identical       |
    // | DELETE /v1/feed/posts/{id}                 | lab post: bare 404, still live                       |
    // | POST   /v1/feed/posts/{id}/like            | lab post: bare 404, no like written                  |
    // | DELETE /v1/feed/posts/{id}/like            | lab post: bare 404                                   |
    // | GET    /v1/feed/posts/{id}/comments        | lab post: bare 404                                   |
    // | POST   /v1/feed/posts/{id}/comments        | lab post, or a lab parentId on a demo post: bare 404 |
    // | POST   /v1/feed/comments/{id}/like         | lab comment: bare 404                                |
    // | DELETE /v1/feed/comments/{id}/like         | lab comment: bare 404                                |
    // | GET    /v1/feed/comments/{id}/replies      | lab comment WITH a live lab reply: the same bare 404 |
    // |                                            | an unknown id gets (08.2, D-356: an invisible root   |
    // |                                            | is a 404); the demo's own reply is listed            |
    // Every one of them is also refused on the lab's registered host.
    const since = await dbNow();
    const labMemberUser = await userIdOf('member@rede-lab.local');
    const [labCommunityRow] = await adminSql<{ id: string }[]>`
      select id::text as id from public.communities
       where tenant_id = ${tenantIds.lab}::uuid and deleted_at is null limit 1`;
    const labCommunity = labCommunityRow?.id ?? '';
    expect(labCommunity).not.toBe('');
    const labImage = await seedReadyImage(tenantIds.lab, 'admin@rede-lab.local', 'post');
    const demoImage = await seedReadyImage(tenantIds.demo, 'admin@rede-demo.local', 'post');
    const labComment = await seedComment(tenantIds.lab, { postId: postIds.lab }, labMemberUser);
    // A live REPLY under the lab comment, so the replies read has a real lab row to (not) return.
    const [labReplyRow] = await adminSql<{ id: string }[]>`
      insert into public.feed_comments
        (tenant_id, post_id, author_user_id, body, depth, parent_id, parent_depth, parent_target_kind)
      values (${tenantIds.lab}::uuid, ${postIds.lab}::uuid, ${labMemberUser}::uuid,
              'Resposta de varredura.', 1, ${labComment}::uuid, 0, 'post')
      returning id::text as id`;
    const labReply = labReplyRow?.id ?? '';
    expect(labReply).not.toBe('');
    const createdPosts: string[] = [];
    const caption = `Varredura do feed ${RUN}`;

    const labTrace = async () => {
      const [row] = await adminSql<
        { post: unknown; comment: unknown; likes: number; comments: number }[]
      >`
        select (select to_jsonb(p) from public.feed_posts p where p.id = ${postIds.lab}::uuid) as post,
               (select to_jsonb(c) from public.feed_comments c where c.id = ${labComment}::uuid) as comment,
               (select count(*)::int from public.feed_likes l
                 where l.post_id = ${postIds.lab}::uuid or l.comment_id = ${labComment}::uuid) as likes,
               (select count(*)::int from public.feed_comments c
                 where c.post_id = ${postIds.lab}::uuid) as comments`;
      return row;
    };
    const asAdmin = (method: string, path: string, body?: unknown) =>
      send(method, path, tokens.demoAdmin, HOSTS.demo, body);
    const asMember = (method: string, path: string, body?: unknown) =>
      send(method, path, tokens.demoMember, HOSTS.demo, body);

    try {
      const before = await labTrace();

      // ── POST /v1/feed/posts ──────────────────────────────────────────────────────────────────
      const unknownCommunity = await expectBareNotFound(
        await asAdmin('POST', '/v1/feed/posts', { caption, communityId: crypto.randomUUID() }),
        'create into an unknown community',
      );
      const foreignCommunity = await expectBareNotFound(
        await asAdmin('POST', '/v1/feed/posts', { caption, communityId: labCommunity }),
        'create into the lab community',
      );
      expect(sansRequestId(foreignCommunity)).toEqual(sansRequestId(unknownCommunity));
      const foreignImage = await asAdmin('POST', '/v1/feed/posts', {
        caption,
        imageAssetIds: [labImage],
      });
      expect(foreignImage.status).toBe(400);
      const foreignImageText = await foreignImage.text();
      expect((JSON.parse(foreignImageText) as Envelope).error.details).toEqual({
        media: 'asset_not_usable',
      });
      expect(foreignImageText).not.toContain(labImage);
      const [refused] = await adminSql<{ n: number }[]>`
        select count(*)::int as n from public.feed_posts where caption = ${caption}`;
      expect(refused?.n).toBe(0);
      // Positive control: the demo's own image publishes, in the demo tenant.
      const created = await asAdmin('POST', '/v1/feed/posts', {
        caption,
        imageAssetIds: [demoImage],
      });
      expect(created.status).toBe(201);
      const ownPost = ((await created.json()) as { id: string }).id;
      createdPosts.push(ownPost);
      const [ownRow] = await adminSql<{ tenant_id: string }[]>`
        select tenant_id::text from public.feed_posts where id = ${ownPost}::uuid`;
      expect(ownRow?.tenant_id).toBe(tenantIds.demo);

      // ── The lab ids through every other feed route: one bare 404 each ────────────────────────
      const unknownPost = crypto.randomUUID();
      const unknownComment = crypto.randomUUID();
      const crossings = (post: string, comment: string) =>
        [
          ['edit post', 'admin', 'PATCH', `/v1/feed/posts/${post}`, { caption: 'Invadido.' }],
          ['delete post', 'admin', 'DELETE', `/v1/feed/posts/${post}`, undefined],
          ['like post', 'member', 'POST', `/v1/feed/posts/${post}/like`, undefined],
          ['unlike post', 'member', 'DELETE', `/v1/feed/posts/${post}/like`, undefined],
          ['list comments', 'member', 'GET', `/v1/feed/posts/${post}/comments`, undefined],
          ['comment', 'member', 'POST', `/v1/feed/posts/${post}/comments`, { body: 'Oi.' }],
          ['like comment', 'member', 'POST', `/v1/feed/comments/${comment}/like`, undefined],
          ['unlike comment', 'member', 'DELETE', `/v1/feed/comments/${comment}/like`, undefined],
          [
            'reply to a lab comment',
            'member',
            'POST',
            `/v1/feed/posts/${ownPost}/comments`,
            { body: 'Oi.', parentId: comment },
          ],
        ] as const;
      const unknownCalls = crossings(unknownPost, unknownComment);
      for (const [index, [label, who, method, path, body]] of crossings(
        postIds.lab,
        labComment,
      ).entries()) {
        const as = who === 'admin' ? asAdmin : asMember;
        const text = await expectBareNotFound(await as(method, path, body), label);
        const unknown = unknownCalls[index];
        if (!unknown) throw new Error('crossing table out of step');
        const unknownText = await expectBareNotFound(
          await as(unknown[2], unknown[3], unknown[4]),
          `${label} (unknown)`,
        );
        expect(sansRequestId(text), label).toEqual(sansRequestId(unknownText));
        for (const needle of [tenantIds.lab, postIds.lab, labComment]) {
          expect(text, label).not.toContain(needle);
        }
      }

      // ── Positive controls: the same routes on the demo's own post and comment ────────────────
      const edited = await asAdmin('PATCH', `/v1/feed/posts/${ownPost}`, {
        caption: `${caption} (editado)`,
      });
      expect(edited.status).toBe(200);
      const liked = await asMember('POST', `/v1/feed/posts/${ownPost}/like`);
      expect(liked.status).toBe(200);
      expect(((await liked.json()) as { liked: boolean }).liked).toBe(true);
      const unliked = await asMember('DELETE', `/v1/feed/posts/${ownPost}/like`);
      expect(((await unliked.json()) as { liked: boolean }).liked).toBe(false);
      const commented = await asMember('POST', `/v1/feed/posts/${ownPost}/comments`, {
        body: 'Comentário de controle.',
      });
      expect(commented.status).toBe(201);
      const ownComment = ((await commented.json()) as { id: string }).id;
      const listed = await asMember('GET', `/v1/feed/posts/${ownPost}/comments`);
      expect(listed.status).toBe(200);
      const listedIds = ((await listed.json()) as { items: { id: string }[] }).items.map(
        (item) => item.id,
      );
      expect(listedIds).toContain(ownComment);
      expect(listedIds).not.toContain(labComment);
      const commentLike = await asMember('POST', `/v1/feed/comments/${ownComment}/like`);
      expect(((await commentLike.json()) as { liked: boolean }).liked).toBe(true);
      const commentUnlike = await asMember('DELETE', `/v1/feed/comments/${ownComment}/like`);
      expect(((await commentUnlike.json()) as { liked: boolean }).liked).toBe(false);

      // ── Replies: an invisible root is ONE bare 404 (08.2, D-356, T-08.2-01) ──────────────────
      // Until 08.2 this route was 200-only (the oracle-free empty page). A root of a locked
      // community's post needed a refusal that is not an empty thread, and RLS cannot tell it from
      // an unknown or foreign id, so all three now take the same bare 404: still no oracle. The
      // lab comment HAS a live reply, and the demo lane gets exactly what an unknown id gets.
      const repliesOf = async (id: string) => {
        const res = await asMember('GET', `/v1/feed/comments/${id}/replies`);
        expect(res.status).toBe(200);
        return res.text();
      };
      const refusedReplies = async (id: string) => {
        const res = await asMember('GET', `/v1/feed/comments/${id}/replies`);
        const text = await res.text();
        expect(res.status).toBe(404);
        const body = JSON.parse(text) as Envelope;
        expect(body.error.code).toBe('NOT_FOUND');
        expect(body.error).not.toHaveProperty('details');
        return text;
      };
      const foreignReplies = await refusedReplies(labComment);
      await refusedReplies(crypto.randomUUID());
      expect(foreignReplies).not.toContain(labReply);
      const replied = await asMember('POST', `/v1/feed/posts/${ownPost}/comments`, {
        body: 'Resposta de controle.',
        parentId: ownComment,
      });
      expect(replied.status).toBe(201);
      const ownReply = ((await replied.json()) as { id: string }).id;
      expect(
        (JSON.parse(await repliesOf(ownComment)) as { items: { id: string }[] }).items.map(
          (item) => item.id,
        ),
      ).toEqual([ownReply]);

      // ── Hosts: every route of the family on the lab's registered host ────────────────────────
      for (const [method, path, body] of [
        ['POST', '/v1/feed/posts', { caption }],
        ['PATCH', `/v1/feed/posts/${ownPost}`, { caption: 'Invadido.' }],
        ['DELETE', `/v1/feed/posts/${ownPost}`, undefined],
        ['POST', `/v1/feed/posts/${ownPost}/like`, undefined],
        ['DELETE', `/v1/feed/posts/${ownPost}/like`, undefined],
        ['GET', `/v1/feed/posts/${ownPost}/comments`, undefined],
        ['POST', `/v1/feed/posts/${ownPost}/comments`, { body: 'Oi.' }],
        ['POST', `/v1/feed/comments/${ownComment}/like`, undefined],
        ['DELETE', `/v1/feed/comments/${ownComment}/like`, undefined],
        ['GET', `/v1/feed/comments/${ownComment}/replies`, undefined],
      ] as const) {
        await expectHostRefused(
          await send(method, path, tokens.demoAdmin, HOSTS.lab, body),
          `${method} ${path}`,
        );
      }

      // The delete last: the demo's own post goes, the lab's never moved.
      expect((await asAdmin('DELETE', `/v1/feed/posts/${ownPost}`)).status).toBe(200);
      expect(await labTrace()).toEqual(before);
    } finally {
      if (createdPosts.length > 0) {
        await adminSql`
          delete from public.notifications where subject_id = any(${createdPosts}::uuid[])`;
        await adminSql`delete from public.feed_posts where id = any(${createdPosts}::uuid[])`;
      }
      // The reply goes with its root (composite parent key, on delete cascade).
      await adminSql`delete from public.feed_comments where id = ${labComment}::uuid`;
      await closeJobsSince(since, [tenantIds.demo, tenantIds.lab]);
    }
  });

  it('inventory sweep: stories and communities — every curation, story and community write refuses the lab ids beside its demo positive control (08-10)', async () => {
    // | Route                                                   | Negative asserted here                    |
    // |---------------------------------------------------------|-------------------------------------------|
    // | GET    /v1/stories/mine                                 | a full walk never lists a lab story       |
    // | GET    /v1/stories/highlights/catalog                   | never lists a lab highlight               |
    // | PUT    /v1/stories/highlights/order                     | a lab community is the bare 404; a lab id |
    // |                                                         | in the set is `order_stale`, nothing moves|
    // | PATCH  /v1/stories/highlights/{id}                      | lab highlight: bare 404, title unchanged  |
    // | DELETE /v1/stories/highlights/{id}                      | lab highlight: bare 404, still there      |
    // | DELETE /v1/stories/highlights/{id}/stories/{storyId}    | a lab highlight or a lab story: bare 404  |
    // | DELETE /v1/stories/{id}                                 | lab story: bare 404, still live           |
    // | POST   /v1/stories/{id}/likes, DELETE …/likes           | lab story: bare 404, no like written      |
    // | GET    /v1/stories/{id}/comments, POST …/comments       | lab story: bare 404, nothing written      |
    // | GET    /v1/stories/{id}/highlights                      | lab story: bare 404                       |
    // | PATCH  /v1/communities/{id}                             | lab community: bare 404, row unchanged    |
    // | DELETE /v1/communities/{id}                             | lab community: bare 404, row unchanged    |
    // Every one of them is also refused on the lab's registered host.
    const since = await dbNow();
    const labMemberUser = await userIdOf('member@rede-lab.local');
    const [labHighlightRow] = await adminSql<{ id: string }[]>`
      select id::text as id from public.story_highlights
       where tenant_id = ${tenantIds.lab}::uuid and community_id is null and title = 'Bastidores'`;
    const [demoHighlightRow] = await adminSql<{ id: string }[]>`
      select id::text as id from public.story_highlights
       where tenant_id = ${tenantIds.demo}::uuid and community_id is null and title = 'Bastidores'`;
    const [labCommunityRow] = await adminSql<{ id: string }[]>`
      select id::text as id from public.communities
       where tenant_id = ${tenantIds.lab}::uuid and deleted_at is null limit 1`;
    const labHighlight = labHighlightRow?.id ?? '';
    const demoHighlight = demoHighlightRow?.id ?? '';
    const labCommunity = labCommunityRow?.id ?? '';
    for (const [name, id] of Object.entries({ labHighlight, demoHighlight, labCommunity })) {
      expect(id, `seeded ${name}`).not.toBe('');
    }
    const storyIds: string[] = [];
    const communityIds: string[] = [];
    let ownHighlight = '';

    const asAdmin = (method: string, path: string, body?: unknown) =>
      send(method, path, tokens.demoAdmin, HOSTS.demo, body);
    const asMember = (method: string, path: string, body?: unknown) =>
      send(method, path, tokens.demoMember, HOSTS.demo, body);

    try {
      const demoStory = await seedLiveStory(tenantIds.demo, 'admin@rede-demo.local');
      const labStory = await seedLiveStory(tenantIds.lab, 'admin@rede-lab.local');
      storyIds.push(demoStory, labStory);
      const labStoryComment = await seedComment(
        tenantIds.lab,
        { storyId: labStory },
        labMemberUser,
      );
      const [demoAdminUser] = await adminSql<{ id: string }[]>`
        select m.user_id::text as id from public.memberships m
         where m.tenant_id = ${tenantIds.demo}::uuid and m.role = 'admin_tenant' limit 1`;
      const [ownCommunityRow] = await adminSql<{ id: string }[]>`
        insert into public.communities (tenant_id, created_by_user_id, name, slug)
        values (${tenantIds.demo}::uuid, ${demoAdminUser?.id ?? ''}::uuid,
                ${`Varredura ${String(RUN).slice(-4)}`},
                ${`varredura-${crypto.randomUUID().slice(0, 8)}`})
        returning id::text as id`;
      const ownCommunity = ownCommunityRow?.id ?? '';
      communityIds.push(ownCommunity);

      const labTrace = async () => {
        const [row] = await adminSql<
          {
            story: unknown;
            highlights: unknown;
            items: number;
            social: number;
            community: unknown;
          }[]
        >`
          select (select to_jsonb(s) from public.stories s where s.id = ${labStory}::uuid) as story,
                 (select jsonb_agg(jsonb_build_object('id', h.id, 'title', h.title, 'position', h.position)
                                   order by h.id)
                    from public.story_highlights h where h.tenant_id = ${tenantIds.lab}::uuid) as highlights,
                 (select count(*)::int from public.story_highlight_items i
                   where i.tenant_id = ${tenantIds.lab}::uuid) as items,
                 (select count(*)::int from public.feed_comments c where c.story_id = ${labStory}::uuid)
                 + (select count(*)::int from public.feed_likes l where l.story_id = ${labStory}::uuid)
                   as social,
                 (select to_jsonb(c) from public.communities c where c.id = ${labCommunity}::uuid) as community`;
        return row;
      };
      const before = await labTrace();

      // ── GET /v1/stories/mine: a full walk lists the demo story and no lab story ───────────────
      const mine: string[] = [];
      let cursor: string | null = null;
      for (let guard = 0; guard < 100; guard++) {
        const query: string = cursor
          ? `?limit=50&cursor=${encodeURIComponent(cursor)}`
          : '?limit=50';
        const res = await asAdmin('GET', `/v1/stories/mine${query}`);
        expect(res.status).toBe(200);
        const page = (await res.json()) as { items: { id: string }[]; nextCursor: string | null };
        mine.push(...page.items.map((item) => item.id));
        cursor = page.nextCursor;
        if (cursor === null) break;
      }
      expect(mine).toContain(demoStory);
      const labStoryIds = await adminSql<{ id: string }[]>`
        select id::text as id from public.stories where tenant_id = ${tenantIds.lab}::uuid`;
      for (const row of labStoryIds) expect(mine).not.toContain(row.id);

      // ── Highlights: catalog, a throwaway demo highlight, the order ────────────────────────────
      const catalog = async () => {
        const res = await asAdmin('GET', '/v1/stories/highlights/catalog');
        expect(res.status).toBe(200);
        return ((await res.json()) as { items: { id: string; communityId: string | null }[] })
          .items;
      };
      const labHighlightIds = (
        await adminSql<{ id: string }[]>`
          select id::text as id from public.story_highlights where tenant_id = ${tenantIds.lab}::uuid`
      ).map((row) => row.id);
      const firstCatalog = await catalog();
      expect(firstCatalog.map((item) => item.id)).toContain(demoHighlight);
      for (const id of labHighlightIds)
        expect(firstCatalog.map((item) => item.id)).not.toContain(id);

      const createdHighlight = await asAdmin('POST', '/v1/stories/highlights', {
        title: `Varredura ${String(RUN).slice(-4)}`,
      });
      expect(createdHighlight.status).toBe(201);
      ownHighlight = ((await createdHighlight.json()) as { id: string }).id;

      const inicio = (await catalog())
        .filter((item) => item.communityId === null)
        .map((item) => item.id);
      expect(inicio).toContain(ownHighlight);
      const unknownPlace = await expectBareNotFound(
        await asAdmin('PUT', '/v1/stories/highlights/order', {
          communityId: crypto.randomUUID(),
          highlightIds: inicio,
        }),
        'order (unknown community)',
      );
      const foreignPlace = await expectBareNotFound(
        await asAdmin('PUT', '/v1/stories/highlights/order', {
          communityId: labCommunity,
          highlightIds: inicio,
        }),
        'order (lab community)',
      );
      expect(sansRequestId(foreignPlace)).toEqual(sansRequestId(unknownPlace));
      const staleSet = await asAdmin('PUT', '/v1/stories/highlights/order', {
        highlightIds: [...inicio.slice(0, -1), labHighlight],
      });
      expect(staleSet.status).toBe(400);
      const staleText = await staleSet.text();
      expect((JSON.parse(staleText) as Envelope).error.details).toEqual({
        highlight: 'order_stale',
      });
      expect(staleText).not.toContain(labHighlight);
      // Positive control: the demo's own full set, in its current order, is accepted.
      expect(
        (await asAdmin('PUT', '/v1/stories/highlights/order', { highlightIds: inicio })).status,
      ).toBe(200);

      // ── The lab ids through every other story / community route: one bare 404 each ───────────
      const unknownId = crypto.randomUUID();
      const crossings = (highlight: string, story: string, community: string) =>
        [
          [
            'rename highlight',
            'admin',
            'PATCH',
            `/v1/stories/highlights/${highlight}`,
            { title: 'Invadido' },
          ],
          ['remove highlight', 'admin', 'DELETE', `/v1/stories/highlights/${highlight}`, undefined],
          [
            'remove a story from a highlight',
            'admin',
            'DELETE',
            `/v1/stories/highlights/${highlight}/stories/${story}`,
            undefined,
          ],
          [
            'remove a lab story from the demo highlight',
            'admin',
            'DELETE',
            `/v1/stories/highlights/${ownHighlight}/stories/${story}`,
            undefined,
          ],
          ['delete story', 'admin', 'DELETE', `/v1/stories/${story}`, undefined],
          ['like story', 'member', 'POST', `/v1/stories/${story}/likes`, undefined],
          ['unlike story', 'member', 'DELETE', `/v1/stories/${story}/likes`, undefined],
          ['list story comments', 'member', 'GET', `/v1/stories/${story}/comments`, undefined],
          ['comment on story', 'member', 'POST', `/v1/stories/${story}/comments`, { body: 'Oi.' }],
          ['story highlights', 'admin', 'GET', `/v1/stories/${story}/highlights`, undefined],
          [
            'edit community',
            'admin',
            'PATCH',
            `/v1/communities/${community}`,
            { description: 'Invadida.' },
          ],
          // The lab community here is ACTIVE: a 409 `not_archived` would be an existence oracle, so
          // this crossing also proves the tenant check precedes the state check (09.3, T-09.3-26).
          ['delete community', 'admin', 'DELETE', `/v1/communities/${community}`, undefined],
        ] as const;
      const unknownCalls = crossings(unknownId, unknownId, unknownId);
      for (const [index, [label, who, method, path, body]] of crossings(
        labHighlight,
        labStory,
        labCommunity,
      ).entries()) {
        const as = who === 'admin' ? asAdmin : asMember;
        const text = await expectBareNotFound(await as(method, path, body), label);
        const unknown = unknownCalls[index];
        if (!unknown) throw new Error('crossing table out of step');
        const unknownText = await expectBareNotFound(
          await as(unknown[2], unknown[3], unknown[4]),
          `${label} (unknown)`,
        );
        expect(sansRequestId(text), label).toEqual(sansRequestId(unknownText));
        for (const needle of [tenantIds.lab, labHighlight, labStory, labCommunity]) {
          expect(text, label).not.toContain(needle);
        }
      }

      // ── Positive controls: the same routes on the demo's own rows ────────────────────────────
      expect(
        (await asAdmin('PATCH', `/v1/stories/highlights/${ownHighlight}`, { title: 'Varrido' }))
          .status,
      ).toBe(200);
      expect(
        (await asAdmin('PUT', `/v1/stories/highlights/${ownHighlight}/stories/${demoStory}`))
          .status,
      ).toBe(200);
      const storyHighlights = await asAdmin('GET', `/v1/stories/${demoStory}/highlights`);
      expect(storyHighlights.status).toBe(200);
      expect(((await storyHighlights.json()) as { highlightIds: string[] }).highlightIds).toContain(
        ownHighlight,
      );
      expect(
        (await asAdmin('DELETE', `/v1/stories/highlights/${ownHighlight}/stories/${demoStory}`))
          .status,
      ).toBe(200);
      const storyLike = await asMember('POST', `/v1/stories/${demoStory}/likes`);
      expect(((await storyLike.json()) as { liked: boolean }).liked).toBe(true);
      const storyUnlike = await asMember('DELETE', `/v1/stories/${demoStory}/likes`);
      expect(((await storyUnlike.json()) as { liked: boolean }).liked).toBe(false);
      const storyCommented = await asMember('POST', `/v1/stories/${demoStory}/comments`, {
        body: 'Comentário de controle.',
      });
      expect(storyCommented.status).toBe(201);
      const ownStoryComment = ((await storyCommented.json()) as { id: string }).id;
      const storyComments = await asMember('GET', `/v1/stories/${demoStory}/comments`);
      expect(storyComments.status).toBe(200);
      const storyCommentIds = (
        (await storyComments.json()) as { items: { id: string }[] }
      ).items.map((item) => item.id);
      expect(storyCommentIds).toContain(ownStoryComment);
      expect(storyCommentIds).not.toContain(labStoryComment);
      expect(
        (await asAdmin('PATCH', `/v1/communities/${ownCommunity}`, { description: 'Varrida.' }))
          .status,
      ).toBe(200);

      // ── Hosts: every route of the family on the lab's registered host ────────────────────────
      for (const [method, path, body] of [
        ['GET', '/v1/stories/mine', undefined],
        ['GET', '/v1/stories/highlights/catalog', undefined],
        ['PUT', '/v1/stories/highlights/order', { highlightIds: inicio }],
        ['PATCH', `/v1/stories/highlights/${ownHighlight}`, { title: 'Invadido' }],
        ['DELETE', `/v1/stories/highlights/${ownHighlight}`, undefined],
        ['DELETE', `/v1/stories/highlights/${ownHighlight}/stories/${demoStory}`, undefined],
        ['DELETE', `/v1/stories/${demoStory}`, undefined],
        ['POST', `/v1/stories/${demoStory}/likes`, undefined],
        ['DELETE', `/v1/stories/${demoStory}/likes`, undefined],
        ['GET', `/v1/stories/${demoStory}/comments`, undefined],
        ['POST', `/v1/stories/${demoStory}/comments`, { body: 'Oi.' }],
        ['GET', `/v1/stories/${demoStory}/highlights`, undefined],
        ['PATCH', `/v1/communities/${ownCommunity}`, { description: 'Invadida.' }],
        ['DELETE', `/v1/communities/${ownCommunity}`, undefined],
      ] as const) {
        await expectHostRefused(
          await send(method, path, tokens.demoAdmin, HOSTS.lab, body),
          `${method} ${path}`,
        );
      }

      // The two deletes last: the demo's own highlight and story go, the lab's never moved.
      expect((await asAdmin('DELETE', `/v1/stories/highlights/${ownHighlight}`)).status).toBe(204);
      ownHighlight = '';
      expect((await asAdmin('DELETE', `/v1/stories/${demoStory}`)).status).toBe(204);
      // Positive control for the community delete (09.3): the own community is archived first (only
      // an archived community deletes), then goes; it is the bare 404 afterwards.
      expect(
        (await asAdmin('PATCH', `/v1/communities/${ownCommunity}`, { status: 'archived' })).status,
      ).toBe(200);
      expect((await asAdmin('DELETE', `/v1/communities/${ownCommunity}`)).status).toBe(204);
      await expectBareNotFound(
        await asAdmin('GET', `/v1/communities/${ownCommunity}`),
        'community after delete',
      );
      expect(await labTrace()).toEqual(before);
    } finally {
      if (ownHighlight) {
        await adminSql`delete from public.story_highlights where id = ${ownHighlight}::uuid`;
      }
      if (storyIds.length > 0) {
        await adminSql`
          delete from public.notifications where subject_id = any(${storyIds}::uuid[])`;
        await adminSql`delete from public.feed_comments where story_id = any(${storyIds}::uuid[])`;
        await adminSql`delete from public.stories where id = any(${storyIds}::uuid[])`;
      }
      if (communityIds.length > 0) {
        await adminSql`delete from public.communities where id = any(${communityIds}::uuid[])`;
      }
      await closeJobsSince(since, [tenantIds.demo, tenantIds.lab]);
    }
  });

  it('inventory sweep: events — create, edit, status, attendance and the door code refuse the lab event beside the demo positive control (08-10)', async () => {
    // | Route                                        | Negative asserted here                              |
    // |----------------------------------------------|-----------------------------------------------------|
    // | GET   /v1/events/next                        | names a demo event, never a lab one                 |
    // | POST  /v1/events                             | a lab cover is the bare 404 (= unknown id), nothing |
    // |                                              | written                                             |
    // | GET   /v1/events/{id}/edit                   | lab event: bare 404, no URL or code in the body     |
    // | PUT   /v1/events/{id}                        | lab event: bare 404, the lab row byte-identical     |
    // | PATCH /v1/events/{id}                        | lab event: bare 404, still active                   |
    // | DELETE /v1/events/{id}                       | lab event: bare 404, still live                     |
    // | GET   /v1/events/{id}/attendance             | lab event: bare 404                                 |
    // | GET   /v1/events/{id}/attendance/summary     | lab event: bare 404, the lab code never printed     |
    // | POST  /v1/events/{id}/checkin-code           | lab event: bare 404, the lab code unchanged         |
    // Every one of them is also refused on the lab's registered host.
    const since = await dbNow();
    const labEvent = '0e000000-0000-4000-8000-000000000e01';
    const title = `Varredura de eventos ${RUN}`;
    const tenantDate = (offsetDays: number) =>
      new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Sao_Paulo',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date(Date.now() + offsetDays * 86_400_000));
    const date = tenantDate(5);
    const body = {
      title,
      description: 'Encontro de varredura.',
      format: 'in_person',
      venueName: 'Auditório da sede',
      address: 'Rua das Flores, 100',
      start: { date, time: '19:00' },
      end: { date, time: '21:00' },
    };
    const asAdmin = (method: string, path: string, payload?: unknown) =>
      send(method, path, tokens.demoAdmin, HOSTS.demo, payload);
    const labTrace = async () => {
      const [row] = await adminSql<{ event: unknown; secret: unknown; answers: number }[]>`
        select (select to_jsonb(e) from public.events e where e.id = ${labEvent}::uuid) as event,
               (select to_jsonb(s) from public.event_secrets s where s.event_id = ${labEvent}::uuid) as secret,
               (select count(*)::int from public.event_attendances a
                 where a.event_id = ${labEvent}::uuid) as answers`;
      return row;
    };
    const created: string[] = [];

    try {
      const before = await labTrace();
      expect(before?.event).toBeTruthy();
      const labCode = (before?.secret as { checkin_code?: string } | null)?.checkin_code ?? '';
      expect(labCode).not.toBe('');

      // ── GET /v1/events/next names a demo event ───────────────────────────────────────────────
      const next = await send('GET', '/v1/events/next', tokens.demoMember, HOSTS.demo);
      expect(next.status).toBe(200);
      const nextId = ((await next.json()) as { event: { id: string } | null }).event?.id ?? '';
      const [nextRow] = await adminSql<{ tenant_id: string }[]>`
        select tenant_id::text from public.events where id = ${nextId}::uuid`;
      expect(nextRow?.tenant_id).toBe(tenantIds.demo);

      // ── POST /v1/events: a lab cover is the bare 404 an unknown one gets, nothing written ─────
      const unknownCover = await expectBareNotFound(
        await asAdmin('POST', '/v1/events', { ...body, coverAssetId: crypto.randomUUID() }),
        'create with an unknown cover',
      );
      const foreignCover = await expectBareNotFound(
        await asAdmin('POST', '/v1/events', { ...body, coverAssetId: assets.labCover }),
        'create with the lab cover',
      );
      expect(sansRequestId(foreignCover)).toEqual(sansRequestId(unknownCover));
      expect(foreignCover).not.toContain(assets.labCover);
      const [refused] = await adminSql<{ n: number }[]>`
        select count(*)::int as n from public.events where title = ${title}`;
      expect(refused?.n).toBe(0);
      // Positive control: the same body with no cover publishes, in the demo tenant.
      const published = await asAdmin('POST', '/v1/events', body);
      expect(published.status).toBe(201);
      const ownEvent = ((await published.json()) as { id: string }).id;
      created.push(ownEvent);
      const [ownRow] = await adminSql<{ tenant_id: string }[]>`
        select tenant_id::text from public.events where id = ${ownEvent}::uuid`;
      expect(ownRow?.tenant_id).toBe(tenantIds.demo);

      // ── The lab event through every manage route: one bare 404 each ───────────────────────────
      const unknownEvent = crypto.randomUUID();
      const crossings = (id: string) =>
        [
          ['edit read', 'GET', `/v1/events/${id}/edit`, undefined],
          ['edit', 'PUT', `/v1/events/${id}`, body],
          ['cancel', 'PATCH', `/v1/events/${id}`, { status: 'cancelled' }],
          ['delete', 'DELETE', `/v1/events/${id}`, undefined],
          ['attendance', 'GET', `/v1/events/${id}/attendance`, undefined],
          ['summary', 'GET', `/v1/events/${id}/attendance/summary`, undefined],
          ['new door code', 'POST', `/v1/events/${id}/checkin-code`, undefined],
        ] as const;
      const unknownCalls = crossings(unknownEvent);
      for (const [index, [label, method, path, payload]] of crossings(labEvent).entries()) {
        const text = await expectBareNotFound(await asAdmin(method, path, payload), label);
        const unknown = unknownCalls[index];
        if (!unknown) throw new Error('crossing table out of step');
        const unknownText = await expectBareNotFound(
          await asAdmin(unknown[1], unknown[2], unknown[3]),
          `${label} (unknown)`,
        );
        expect(sansRequestId(text), label).toEqual(sansRequestId(unknownText));
        for (const needle of [tenantIds.lab, labEvent, labCode]) {
          expect(text, label).not.toContain(needle);
        }
      }

      // ── Positive controls: the same routes on the demo's own event ───────────────────────────
      expect((await asAdmin('GET', `/v1/events/${ownEvent}/edit`)).status).toBe(200);
      expect(
        (await asAdmin('PUT', `/v1/events/${ownEvent}`, { ...body, title: `${title} (editado)` }))
          .status,
      ).toBe(200);
      expect((await asAdmin('GET', `/v1/events/${ownEvent}/attendance`)).status).toBe(200);
      const summary = await asAdmin('GET', `/v1/events/${ownEvent}/attendance/summary`);
      expect(summary.status).toBe(200);
      const ownCode = ((await summary.json()) as { checkinCode: string | null }).checkinCode;
      expect(ownCode).toBeTruthy();
      const regenerated = await asAdmin('POST', `/v1/events/${ownEvent}/checkin-code`);
      expect(regenerated.status).toBe(200);
      expect(((await regenerated.json()) as { checkinCode: string }).checkinCode).not.toBe(ownCode);
      expect(
        (await asAdmin('PATCH', `/v1/events/${ownEvent}`, { status: 'cancelled' })).status,
      ).toBe(200);

      // ── Hosts: every route of the family on the lab's registered host ────────────────────────
      for (const [method, path, payload] of [
        ['GET', '/v1/events/next', undefined],
        ['POST', '/v1/events', body],
        ['GET', `/v1/events/${ownEvent}/edit`, undefined],
        ['PUT', `/v1/events/${ownEvent}`, body],
        ['PATCH', `/v1/events/${ownEvent}`, { status: 'active' }],
        ['DELETE', `/v1/events/${ownEvent}`, undefined],
        ['GET', `/v1/events/${ownEvent}/attendance`, undefined],
        ['GET', `/v1/events/${ownEvent}/attendance/summary`, undefined],
        ['POST', `/v1/events/${ownEvent}/checkin-code`, undefined],
      ] as const) {
        await expectHostRefused(
          await send(method, path, tokens.demoAdmin, HOSTS.lab, payload),
          `${method} ${path}`,
        );
      }
      // Positive control for the delete: the own event was cancelled above, and a cancelled event
      // deletes all the same (D-548). After it the edit read is the bare 404.
      expect((await asAdmin('DELETE', `/v1/events/${ownEvent}`)).status).toBe(204);
      await expectBareNotFound(
        await asAdmin('GET', `/v1/events/${ownEvent}/edit`),
        'edit read after delete',
      );
      expect(await labTrace()).toEqual(before);
    } finally {
      if (created.length > 0) {
        await adminSql`delete from public.notifications where subject_id = any(${created}::uuid[])`;
        await adminSql`delete from public.events where id = any(${created}::uuid[])`;
      }
      await closeJobsSince(since, [tenantIds.demo, tenantIds.lab]);
    }
  });

  it("inventory sweep: event photos and community order — the gallery, its add and remove, and the reorder refuse the lab's ids beside the demo positive control (FRONT-PENDENCIAS)", async () => {
    // | Route                                        | Negative asserted here                              |
    // |----------------------------------------------|-----------------------------------------------------|
    // | GET    /v1/events/{id}/photos                | lab event: bare 404 (= unknown id), no lab photo    |
    // | POST   /v1/events/{id}/photos                | lab event, or a lab asset on the demo event: bare   |
    // |                                              | 404 (= unknown id), nothing written                 |
    // | DELETE /v1/events/{id}/photos/{photoId}      | lab photo, via the lab event or the demo one: bare  |
    // |                                              | 404, the lab photo and its asset untouched          |
    // | PUT    /v1/communities/order                 | a lab community in the list is the same 409 an      |
    // |                                              | unknown id gets; the lab positions untouched        |
    // Every one of them is also refused on the lab's registered host.
    const since = await dbNow();
    const labEvent = '0e000000-0000-4000-8000-000000000e01';
    const seedPostImage = async (tenantId: string, email: string) => {
      const [row] = await adminSql<{ id: string }[]>`
        insert into public.media_assets
          (tenant_id, owner_user_id, kind, purpose, status, provider, mime, bytes, width, height,
           variant_widths, filename, ready_at)
        select ${tenantId}::uuid, u.id, 'image', 'post', 'ready', 'supabase',
               'image/webp', 262144, 1600, 1200, '{320,640,960,1280,1600}'::int[], 'foto.webp', now()
          from public.users u where u.email = ${email}
        returning id`;
      if (!row) throw new Error(`could not seed a post image for ${email}`);
      mediaAssetIds.push(row.id);
      return row.id;
    };
    const demoPhotoAsset = await seedPostImage(tenantIds.demo, 'admin@rede-demo.local');
    const labPhotoAsset = await seedPostImage(tenantIds.lab, 'admin@rede-lab.local');
    const [labPhotoRow] = await adminSql<{ id: string }[]>`
      insert into public.event_photos (tenant_id, event_id, media_asset_id, created_by_user_id)
      select ${tenantIds.lab}::uuid, ${labEvent}::uuid, ${labPhotoAsset}::uuid, u.id
        from public.users u where u.email = 'admin@rede-lab.local'
      returning id`;
    const labPhoto = labPhotoRow?.id ?? '';
    expect(labPhoto).not.toBe('');

    const tenantDate = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Sao_Paulo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(Date.now() + 5 * 86_400_000));
    const eventBody = {
      title: `Varredura de fotos ${RUN}`,
      description: 'Encontro de varredura.',
      format: 'in_person',
      venueName: 'Auditório da sede',
      address: 'Rua das Flores, 100',
      start: { date: tenantDate, time: '19:00' },
      end: { date: tenantDate, time: '21:00' },
    };
    const asAdmin = (method: string, path: string, payload?: unknown) =>
      send(method, path, tokens.demoAdmin, HOSTS.demo, payload);
    const labTrace = async () => {
      const [row] = await adminSql<{ photos: unknown; asset: unknown; positions: unknown }[]>`
        select (select jsonb_agg(to_jsonb(p) order by p.id) from public.event_photos p
                 where p.tenant_id = ${tenantIds.lab}::uuid) as photos,
               (select to_jsonb(a) from public.media_assets a where a.id = ${labPhotoAsset}::uuid) as asset,
               (select jsonb_agg(jsonb_build_array(c.id, c.position, c.updated_at) order by c.id)
                  from public.communities c where c.tenant_id = ${tenantIds.lab}::uuid) as positions`;
      return row;
    };
    const demoPositions = await adminSql<{ id: string; position: number }[]>`
      select id::text, position from public.communities where tenant_id = ${tenantIds.demo}::uuid`;
    const created: string[] = [];

    try {
      const before = await labTrace();

      // ── The demo's own event, and the lab ids through every photo route: one bare 404 each ────
      const published = await asAdmin('POST', '/v1/events', eventBody);
      expect(published.status).toBe(201);
      const ownEvent = ((await published.json()) as { id: string }).id;
      created.push(ownEvent);

      const unknownEvent = crypto.randomUUID();
      const crossings = [
        [
          'gallery of the lab event',
          ['GET', `/v1/events/${labEvent}/photos`, undefined],
          ['GET', `/v1/events/${unknownEvent}/photos`, undefined],
        ],
        [
          'add to the lab event',
          ['POST', `/v1/events/${labEvent}/photos`, { mediaAssetId: demoPhotoAsset }],
          ['POST', `/v1/events/${unknownEvent}/photos`, { mediaAssetId: demoPhotoAsset }],
        ],
        [
          'add a lab asset to the demo event',
          ['POST', `/v1/events/${ownEvent}/photos`, { mediaAssetId: labPhotoAsset }],
          ['POST', `/v1/events/${ownEvent}/photos`, { mediaAssetId: crypto.randomUUID() }],
        ],
        [
          'remove the lab photo through the lab event',
          ['DELETE', `/v1/events/${labEvent}/photos/${labPhoto}`, undefined],
          ['DELETE', `/v1/events/${unknownEvent}/photos/${crypto.randomUUID()}`, undefined],
        ],
        [
          'remove the lab photo through the demo event',
          ['DELETE', `/v1/events/${ownEvent}/photos/${labPhoto}`, undefined],
          ['DELETE', `/v1/events/${ownEvent}/photos/${crypto.randomUUID()}`, undefined],
        ],
      ] as const;
      for (const [label, [method, path, payload], [uMethod, uPath, uPayload]] of crossings) {
        const text = await expectBareNotFound(await asAdmin(method, path, payload), label);
        const unknownText = await expectBareNotFound(
          await asAdmin(uMethod, uPath, uPayload),
          `${label} (unknown)`,
        );
        expect(sansRequestId(text), label).toEqual(sansRequestId(unknownText));
        for (const needle of [tenantIds.lab, labPhoto, labPhotoAsset]) {
          expect(text, label).not.toContain(needle);
        }
      }
      // A member reads the gallery too: the lab event is the same bare 404 for them.
      await expectBareNotFound(
        await send('GET', `/v1/events/${labEvent}/photos`, tokens.demoMember, HOSTS.demo),
        'member gallery of the lab event',
      );
      const [written] = await adminSql<{ n: number }[]>`
        select count(*)::int as n from public.event_photos
         where media_asset_id = ${demoPhotoAsset}::uuid
            or (media_asset_id = ${labPhotoAsset}::uuid and event_id <> ${labEvent}::uuid)`;
      expect(written?.n).toBe(0);

      // ── Positive controls: the demo's own photo is added, listed and removed ─────────────────
      const added = await asAdmin('POST', `/v1/events/${ownEvent}/photos`, {
        mediaAssetId: demoPhotoAsset,
      });
      expect(added.status).toBe(201);
      const ownPhoto = ((await added.json()) as { id: string }).id;
      const gallery = await send(
        'GET',
        `/v1/events/${ownEvent}/photos`,
        tokens.demoMember,
        HOSTS.demo,
      );
      expect(gallery.status).toBe(200);
      const galleryText = await gallery.text();
      expect(galleryText).toContain(ownPhoto);
      for (const needle of [labPhoto, labPhotoAsset]) expect(galleryText).not.toContain(needle);
      expect((await asAdmin('DELETE', `/v1/events/${ownEvent}/photos/${ownPhoto}`)).status).toBe(
        204,
      );

      // ── PUT /v1/communities/order: a lab id is the same 409 an unknown one gets ──────────────
      const [labCommunity] = await adminSql<{ id: string }[]>`
        select id::text from public.communities
         where tenant_id = ${tenantIds.lab}::uuid and deleted_at is null and status = 'active'
         limit 1`;
      expect(labCommunity).toBeTruthy();
      const demoActive = (
        await adminSql<{ id: string }[]>`
          select id::text from public.communities
           where tenant_id = ${tenantIds.demo}::uuid and deleted_at is null and status = 'active'
           order by position asc, last_activity_at desc, id desc`
      ).map((row) => row.id);
      expect(demoActive.length).toBeGreaterThan(1);
      const withLab = await asAdmin('PUT', '/v1/communities/order', {
        ids: [...demoActive.slice(1), labCommunity?.id],
      });
      const withUnknown = await asAdmin('PUT', '/v1/communities/order', {
        ids: [...demoActive.slice(1), crypto.randomUUID()],
      });
      expect(withLab.status).toBe(409);
      expect(withUnknown.status).toBe(409);
      const withLabText = await withLab.text();
      expect(sansRequestId(withLabText)).toEqual(sansRequestId(await withUnknown.text()));
      expect(withLabText).not.toContain(labCommunity?.id ?? '');
      const labOnly = await asAdmin('PUT', '/v1/communities/order', { ids: [labCommunity?.id] });
      expect(labOnly.status).toBe(409);
      // Positive control: the demo's own list, reversed, is accepted and answered in that order.
      const reversed = [...demoActive].reverse();
      const reordered = await asAdmin('PUT', '/v1/communities/order', { ids: reversed });
      expect(reordered.status).toBe(200);
      const page = (await reordered.json()) as { items: { id: string }[] };
      expect(page.items.map((item) => item.id)).toEqual(reversed.slice(0, page.items.length));

      // ── Hosts: every route of the family on the lab's registered host ────────────────────────
      for (const [method, path, payload] of [
        ['GET', `/v1/events/${ownEvent}/photos`, undefined],
        ['POST', `/v1/events/${ownEvent}/photos`, { mediaAssetId: demoPhotoAsset }],
        ['DELETE', `/v1/events/${ownEvent}/photos/${crypto.randomUUID()}`, undefined],
        ['PUT', '/v1/communities/order', { ids: demoActive }],
      ] as const) {
        await expectHostRefused(
          await send(method, path, tokens.demoAdmin, HOSTS.lab, payload),
          `${method} ${path}`,
        );
      }
      expect(await labTrace()).toEqual(before);
    } finally {
      for (const row of demoPositions) {
        await adminSql`update public.communities set position = ${row.position}
                        where id = ${row.id}::uuid`;
      }
      await adminSql`delete from public.event_photos where id = ${labPhoto}::uuid`;
      if (created.length > 0) {
        await adminSql`delete from public.notifications where subject_id = any(${created}::uuid[])`;
        await adminSql`delete from public.events where id = any(${created}::uuid[])`;
      }
      await closeJobsSince(since, [tenantIds.demo, tenantIds.lab]);
    }
  });

  it('c. disabled: a tenant with the feed module off — read and write are both 404 MODULE_DISABLED', async () => {
    const list = await request('/v1/feed', tokens.nofeedMember, {
      [TENANT_HOST_HEADER]: NOFEED_HOST,
    });
    expect(list.status).toBe(404);
    expect(await code(list)).toBe('MODULE_DISABLED');

    const write = await api.request('/v1/feed/posts', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${tokens.nofeedMember}`,
        'content-type': 'application/json',
        [TENANT_HOST_HEADER]: NOFEED_HOST,
      },
      body: JSON.stringify({ caption: SHARED_TITLE }),
    });
    // MODULE_DISABLED wins over the permission check: "not here" never degrades into "not allowed",
    // which is what keeps a disabled module indistinguishable from one that was never bought.
    expect(write.status).toBe(404);
    expect(await code(write)).toBe('MODULE_DISABLED');
  });

  it('d. empty: a tenant with the module enabled and zero rows gets 200 { items: [] }', async () => {
    const res = await request('/v1/feed', tokens.emptyMember, {
      [TENANT_HOST_HEADER]: EMPTY_HOST,
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ items: [], nextCursor: null });
    // …while the other tenants demonstrably do have rows, so the empty answer is not a global outage.
    const demo = await request('/v1/feed', tokens.demoMember, {
      [TENANT_HOST_HEADER]: HOSTS.demo,
    });
    expect(((await demo.json()) as { items: unknown[] }).items.length).toBeGreaterThan(0);
  });

  it('e. blocked: a member blocked between two requests is refused on the very next one', async () => {
    const before = await request('/v1/feed', tokens.blockedMember, {
      [TENANT_HOST_HEADER]: HOSTS.demo,
    });
    expect(before.status).toBe(200);

    await adminSql`
      update public.memberships set status = 'blocked', blocked_at = now()
       where user_id = ${blockedUserId}::uuid`;

    // Same still-valid token: the membership is re-read per request, so there is no window (AUTH-06).
    const after = await request('/v1/feed', tokens.blockedMember, {
      [TENANT_HOST_HEADER]: HOSTS.demo,
    });
    expect(after.status).toBe(403);
    expect(await code(after)).toBe('MEMBERSHIP_BLOCKED');
  });

  it('f. the tenant comes from the membership: a cookie and an unknown host cannot change it (D-23)', async () => {
    const res = await request('/v1/me/bootstrap', tokens.demoMember, {
      cookie: 'tenant_slug=rede-lab',
      [TENANT_HOST_HEADER]: 'rede-lab.example',
    });
    expect(res.status).toBe(200);

    const body = (await res.json()) as BootstrapBody;
    // The request says rede-lab three ways; the membership says rede-demo. The membership wins.
    expect(body.tenant.slug).toBe('rede-demo');
    expect(body.tenant.id).toBe(tenantIds.demo);
  });

  it("f2. a session of tenant A presented on tenant B's REGISTERED host is 403, on every route (D-23)", async () => {
    // `/v1/communities` and `/v1/stories` join the loop for the reason SCHEMA-CONVENTIONS §(j)
    // rule 2 gives: every new endpoint adds a cross-tenant case here. The host check fires in
    // `requireAuth`, BEFORE `requireModule`, so the answer is the same 403 on a module the
    // session's tenant does have.
    for (const path of [
      '/v1/me/bootstrap',
      '/v1/feed',
      '/v1/communities',
      '/v1/stories',
      // 05-08: the Destaques read joins the loop for the SCHEMA-CONVENTIONS §(j) rule 2 reason —
      // every new endpoint adds a cross-tenant case here. It takes a query parameter, which is
      // exactly why it is worth including: the host check must fire before the parameter is read.
      // 05.2-01: the highlight row read joins the loop — SCHEMA-CONVENTIONS §(j) rule 2, every new
      // endpoint adds a cross-tenant case here. It resolves a place before it reads anything, and
      // the host check must refuse the session before that resolution ever runs.
      '/v1/stories/highlights',
      // 05.3-02: the Reels lanes read joins the loop — SCHEMA-CONVENTIONS §(j) rule 2, every new
      // endpoint adds a cross-tenant case here. It NAMES communities, so the host check must refuse
      // the session before a single name is read.
      REELS_LANES_PATH,
      // 06-01: the events list joins the loop — SCHEMA-CONVENTIONS §(j) rule 2.
      '/v1/events',
      // 06-03: the event detail joins it too (the demo's own seeded upcoming event).
      '/v1/events/0d000000-0000-4000-8000-000000000e01',
      // 06-04: the manage-only edit read joins it (the loop is GET-only; the PUT/PATCH cross-tenant
      // cases live in events-admin.test.ts case 9). The host check refuses before the permission.
      '/v1/events/0d000000-0000-4000-8000-000000000e01/edit',
      // 06-07: the admin-only attendance reads join it (the regeneration POST's cross-tenant cases,
      // and the lab-id bare 404s, live in events-attendance.test.ts). The host check refuses first.
      '/v1/events/0d000000-0000-4000-8000-000000000e01/attendance',
      '/v1/events/0d000000-0000-4000-8000-000000000e01/attendance/summary',
      // 06-08: the Início card's next-event read joins it — SCHEMA-CONVENTIONS §(j) rule 2. It
      // names the tenant's next event, so the host check must refuse the session before any read.
      '/v1/events/next',
    ]) {
      const res = await request(path, tokens.demoMember, { [TENANT_HOST_HEADER]: HOSTS.lab });
      expect(res.status).toBe(403);

      const text = await res.text();
      const envelope = JSON.parse(text) as Envelope;
      expect(envelope.error.code).toBe('TENANT_HOST_MISMATCH');
      // The refusal must not say which community lives at that address, nor leak a row.
      expect(envelope.error.details).toBeUndefined();
      for (const needle of ['rede-lab', 'Rede Lab', 'rede-demo', SHARED_TITLE]) {
        expect(text).not.toContain(needle);
      }
      for (const id of itemIds.lab) expect(text).not.toContain(id);
    }

    // Symmetric: the lab member on the demo host is refused the same way.
    const reverse = await request('/v1/me/bootstrap', tokens.labMember, {
      [TENANT_HOST_HEADER]: HOSTS.demo,
    });
    expect(reverse.status).toBe(403);
    expect(await code(reverse)).toBe('TENANT_HOST_MISMATCH');
  });

  it('g. the platform identity is not a member of anything: 403 NO_MEMBERSHIP off a tenant host', async () => {
    const res = await request('/v1/feed', tokens.superAdmin);
    expect(res.status).toBe(403);
    expect(await code(res)).toBe('NO_MEMBERSHIP');
  });

  it('g2. …and on a tenant host it is a host mismatch, not a membership answer (D-23)', async () => {
    const res = await request('/v1/feed', tokens.superAdmin, {
      [TENANT_HOST_HEADER]: HOSTS.demo,
    });
    expect(res.status).toBe(403);
    expect(await code(res)).toBe('TENANT_HOST_MISMATCH');
  });

  it('h. bootstrap is scoped to the tenant: rede-lab sees exactly [feed, reels, events, social]', async () => {
    const res = await request('/v1/me/bootstrap', tokens.labMember, {
      [TENANT_HOST_HEADER]: HOSTS.lab,
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as BootstrapBody;
    // D-17 pins rede-lab to feed + events, and 05.3-01 adds `reels`, on by default (D-122). Lab keeps
    // `communities`, `chat` and `notifications` OFF: that is its disabled-module role (modules.test
    // cases 4-8, 13). Case (c) uses its own no-feed tenant.
    // 09-01 (D-482): the seed also turns `social` on for the lab (rede-demo keeps it off), a
    // manifest without nav, so it sorts after every navigable module.
    // 12.8-05 (D-939): `feed` declares the lupa at nav order 8, so it now heads the list, ahead of
    // the Reels (30) and Eventos (40) tabs.
    expect(body.modules.map((m) => m.key)).toEqual(['feed', 'reels', 'events', 'social']);
    expect(body.tenant.id).toBe(tenantIds.lab);
  });

  it('i. the public host lookup answers about one tenant only; a suspended host answers with its status (D-20, D-32)', async () => {
    const lab = await api.request(
      `/v1/public/tenants/by-host?host=${encodeURIComponent(HOSTS.lab)}`,
    );
    expect(lab.status).toBe(200);
    const labText = await lab.text();
    // Brand and host facts (02-01); the exact key set is pinned in hosts.test.ts.
    expect(JSON.parse(labText)).toMatchObject({ slug: 'rede-lab', displayName: 'Rede Lab' });
    // Unauthenticated and pre-login: it may name the tenant on THIS host and nothing else.
    expect(labText).not.toContain('rede-demo');
    expect(labText).not.toContain('#7c3aed');

    // D-32: the public shell still resolves a suspended tenant's host — branded screen, no login.
    const suspended = await api.request(
      `/v1/public/tenants/by-host?host=${encodeURIComponent(SUSPENDED_HOST)}`,
    );
    expect(suspended.status).toBe(200);
    expect(await suspended.json()).toMatchObject({
      slug: SUSPENDED_SLUG,
      status: 'suspended',
    });
  });
});

/**
 * Phase 3's surface (03-08): the private `media` bucket, the video provider's playback tokens, the
 * member directory and the profile's avatar gate. Same question, same two communities, same
 * case-letter convention — and every negative carries its positive control in the SAME test, so a
 * globally broken route cannot make an isolation assertion pass vacuously (T-03-56).
 */
describe('TENANT-04 — the Phase 3 surface: media, playback, members, profile', () => {
  it("j. Storage signed URL: tenant B cannot obtain one for tenant A's object (criterion 4)", async () => {
    const foreign = await api.request(`/v1/media/${assets.demoImage}/w320`, {
      headers: { authorization: `Bearer ${tokens.labMember}` },
      redirect: 'manual',
    });
    // 404 with NO redirect: the key is built from the CALLER's own tenant id, so B's request
    // resolves under B's prefix, where nothing exists. Isolation is structural, not check-dependent.
    expect(foreign.status).toBe(404);
    expect(foreign.headers.get('location')).toBeNull();

    const body = JSON.stringify(await foreign.json());
    for (const needle of ['rede-demo', 'Rede Demo', tenantIds.demo, displayNames.demo]) {
      expect(body).not.toContain(needle);
    }

    // Positive control — each community really can reach its OWN asset, so the 404 above is about
    // the caller and not about a dead route.
    for (const [token, assetId, tenantId] of [
      [tokens.demoMember, assets.demoImage, tenantIds.demo],
      [tokens.labMember, assets.labImage, tenantIds.lab],
    ] as const) {
      const own = await api.request(`/v1/media/${assetId}/w320`, {
        headers: { authorization: `Bearer ${token}` },
        redirect: 'manual',
      });
      expect(own.status).toBe(302);
      expect(own.headers.get('location')).toContain(`${tenantId}/media/${assetId}/w320.webp`);
    }
  });

  it("poster sweep: tenant B cannot reach tenant A's video poster (bare 404, no Location), beside each owner's own 302 and a refused unauthenticated call (12.6-02, GRID-18, T-12.6-06)", async () => {
    // The same id from tenant B's session answers exactly like an id that names nothing: the tenant
    // lane makes the foreign row a miss, so there is no signed thumbnail to hand out.
    const foreign = await request(`/v1/media/${assets.demoVideo}/poster`, tokens.labAdmin);
    const unknown = await request(`/v1/media/${crypto.randomUUID()}/poster`, tokens.labAdmin);
    expect(foreign.status).toBe(404);
    expect(foreign.headers.get('location')).toBeNull();
    expect(unknown.status).toBe(404);
    const raw = await foreign.text();
    // Identical but for the per-request id.
    const withoutRequestId = (text: string) => text.replace(/"requestId":"[^"]*"/, '');
    expect(withoutRequestId(raw)).toBe(withoutRequestId(await unknown.text()));
    for (const needle of ['image.mux.com', 'token', 'fake-playback-iso-privado-da-demo.mp4']) {
      expect(raw).not.toContain(needle);
    }

    // Positive control: each community's own admin gets the token-only 302 for its own video.
    for (const [token, assetId] of [
      [tokens.demoAdmin, assets.demoVideo],
      [tokens.labAdmin, assets.labVideo],
    ] as const) {
      const own = await api.request(`/v1/media/${assetId}/poster`, {
        headers: { authorization: `Bearer ${token}` },
        redirect: 'manual',
      });
      expect(own.status).toBe(302);
      const url = new URL(own.headers.get('location') ?? '');
      expect(url.host).toBe('image.mux.com');
      expect([...url.searchParams.keys()]).toEqual(['token']);
    }

    // No session: refused before any lookup.
    expect((await request(`/v1/media/${assets.demoVideo}/poster`)).status).toBe(401);
  });

  it("k. playback token: tenant B's admin cannot mint one for tenant A's ready video", async () => {
    const foreign = await request(`/v1/media/${assets.demoVideo}/playback`, tokens.labAdmin);
    expect(foreign.status).toBe(404);

    const raw = await foreign.text();
    // Not just "no valid token" — the word `tokens` and the playback id must not appear at all.
    expect(raw).not.toContain('tokens');
    expect(raw).not.toContain('playbackId');
    expect(raw).not.toContain('fake-playback-iso-privado-da-demo.mp4');
    expect(raw).not.toContain('privado-da-demo');

    // Positive control — each community mints tokens for its own video.
    for (const [token, assetId] of [
      [tokens.demoAdmin, assets.demoVideo],
      [tokens.labAdmin, assets.labVideo],
    ] as const) {
      const own = await request(`/v1/media/${assetId}/playback`, token);
      expect(own.status).toBe(200);
      const payload = (await own.json()) as { tokens: { playback: string } };
      expect(payload.tokens.playback.length).toBeGreaterThan(0);
    }
  });

  it("l. completing tenant A's assetId from B takes the same 404 a nonexistent id gets", async () => {
    const res = await api.request(`/v1/media/uploads/${assets.demoImage}/complete`, {
      method: 'POST',
      headers: { authorization: `Bearer ${tokens.labMember}` },
    });
    expect(res.status).toBe(404);
    const { error } = (await res.json()) as Envelope;
    expect((error.details as { media?: string } | undefined)?.media).toBe('object_missing');
  });

  it("m. deleting tenant A's asset from B answers 404 and leaves A's row untouched", async () => {
    const res = await api.request(`/v1/media/${assets.demoImage}`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${tokens.labMember}` },
    });
    expect(res.status).toBe(404);

    const [row] = await adminSql<{ status: string; tenant_id: string }[]>`
      select status, tenant_id from public.media_assets where id = ${assets.demoImage}::uuid`;
    expect(row?.status).toBe('ready');
    expect(row?.tenant_id).toBe(tenantIds.demo);
  });

  it("n. the directory: B cannot open A's membershipId and never lists A's names", async () => {
    const detail = await request(`/v1/members/${membershipIds.demo}`, tokens.labMember);
    expect(detail.status).toBe(404);
    const refusal = JSON.stringify(await detail.json());
    expect(refusal).not.toContain('rede-demo');
    expect(refusal).not.toContain(displayNames.demo);

    // The LIST is staff-only since pendencias item 7, so B's directory is read by the lab admin.
    const list = await request('/v1/members?limit=50', tokens.labAdmin);
    expect(list.status).toBe(200);
    const listed = (await list.json()) as {
      items: { membershipId: string; displayName: string }[];
    };
    expect(listed.items.map((i) => i.membershipId)).not.toContain(membershipIds.demo);
    expect(listed.items.map((i) => i.displayName)).not.toContain(displayNames.demo);

    // Positive control — each community sees its own member in its own directory.
    expect(listed.items.map((i) => i.membershipId)).toContain(membershipIds.lab);
    const ownDetail = await request(`/v1/members/${membershipIds.demo}`, tokens.demoMember);
    expect(ownDetail.status).toBe(200);

    // …and the lab member's own list read is open since 09-02 (D-466: rede-lab has `social` ON), yet
    // it names nothing of rede-demo and still holds the lab member (a positive control); the demo
    // member, whose tenant has `social` OFF, is refused (403 FORBIDDEN, pendencias item 7).
    const memberList = await request('/v1/members?limit=50', tokens.labMember);
    expect(memberList.status).toBe(200);
    const memberListed = (await memberList.json()) as {
      items: { membershipId: string; displayName: string }[];
    };
    expect(memberListed.items.map((i) => i.membershipId)).toContain(membershipIds.lab);
    expect(memberListed.items.map((i) => i.membershipId)).not.toContain(membershipIds.demo);
    expect(memberListed.items.map((i) => i.displayName)).not.toContain(displayNames.demo);
    const demoMemberList = await request('/v1/members?limit=50', tokens.demoMember);
    expect(demoMemberList.status).toBe(403);
    expect(await code(demoMemberList)).toBe('FORBIDDEN');
  });

  it("o. the avatar gate: B cannot point its profile at A's asset (400 invalid, no oracle)", async () => {
    const res = await api.request('/v1/me/profile', {
      method: 'PATCH',
      headers: {
        authorization: `Bearer ${tokens.labMember}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ avatarAssetId: assets.demoImage }),
    });
    expect(res.status).toBe(400);
    const { error } = (await res.json()) as Envelope;
    expect(error.code).toBe('VALIDATION_FAILED');
    expect((error.details as { avatarAssetId?: string } | undefined)?.avatarAssetId).toBe(
      'invalid',
    );
    // The refusal names nothing about the other community, and A's asset is untouched by it.
    expect(JSON.stringify(error)).not.toContain('rede-demo');
    const [row] = await adminSql<{ deleted_at: string | null }[]>`
      select deleted_at from public.media_assets where id = ${assets.demoImage}::uuid`;
    expect(row?.deleted_at).toBeNull();

    // Positive control — B CAN point its profile at its own asset, then puts it back.
    const own = await api.request('/v1/me/profile', {
      method: 'PATCH',
      headers: {
        authorization: `Bearer ${tokens.labMember}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ avatarAssetId: assets.labImage }),
    });
    expect(own.status).toBe(200);
    await api.request('/v1/me/profile', {
      method: 'PATCH',
      headers: {
        authorization: `Bearer ${tokens.labMember}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ avatarAssetId: null }),
    });
  });

  /**
   * 04-08 / T-04-49. `/post/{id}` is the one URL this product hands a member to send OUTSIDE the
   * app, which makes its id space the most enumerable surface we have: anyone holding one link
   * holds a well-formed probe for every other post in every other community.
   *
   * The guarantee is therefore stronger than "B cannot read A's post". It is that B cannot LEARN
   * anything by asking — so the three ways of missing must be one answer, byte for byte:
   *
   *   1. a post of ANOTHER tenant (RLS never returns the row to this lane);
   *   2. a uuid that matches nothing at all;
   *   3. a post of the caller's OWN tenant carrying a soft-delete stamp.
   *
   * The assertion is an EQUALITY between the three response bodies rather than three separate
   * checks against a literal: a future `details` key, a different message, even a different key
   * ORDER would fail it, which is exactly the class of change that turns a 404 into an oracle.
   *
   * The positive control sits in the same test (the 03-08 rule): each community really can open its
   * own post, so a globally broken route could not certify this guarantee vacuously.
   */
  it('q. the post detail: cross-tenant, unknown and removed are ONE byte-identical 404 (T-04-49)', async () => {
    const foreign = await request(`/v1/feed/posts/${postIds.demo}`, tokens.labMember);
    const unknown = await request(`/v1/feed/posts/${crypto.randomUUID()}`, tokens.labMember);
    const removed = await request(`/v1/feed/posts/${postIds.demoRemoved}`, tokens.demoMember);

    for (const res of [foreign, unknown, removed]) expect(res.status).toBe(404);

    const bodies = await Promise.all([foreign.text(), unknown.text(), removed.text()]);
    // Byte-identical once the per-request correlation id is removed. `requestId` is the ONE field
    // that legitimately differs between two requests — it identifies the call, not the row — and
    // stripping it is what makes the rest of the comparison meaningful rather than always-false.
    // Everything else, including key order, must match: a future `details` key or a different
    // message on any one branch is exactly the change that turns a 404 into an oracle.
    const withoutRequestId = (raw: string) => {
      const parsed = JSON.parse(raw) as Envelope;
      const { requestId: _requestId, ...error } = parsed.error as Envelope['error'] & {
        requestId?: string;
      };
      return JSON.stringify({ error });
    };
    expect(withoutRequestId(bodies[1] as string)).toEqual(withoutRequestId(bodies[0] as string));
    expect(withoutRequestId(bodies[2] as string)).toEqual(withoutRequestId(bodies[0] as string));

    const envelope = JSON.parse(bodies[0] as string) as Envelope;
    expect(envelope.error.code).toBe('NOT_FOUND');
    expect('details' in envelope.error).toBe(false);
    // And it names nothing about the other community — not the tenant, not the caption, not the id.
    for (const needle of ['rede-demo', 'Rede Demo', tenantIds.demo, SHARED_CAPTION, postIds.demo]) {
      expect(bodies[0]).not.toContain(needle);
    }

    // Positive control — each community opens its OWN post, so the 404s above are about the caller.
    for (const [token, postId] of [
      [tokens.demoMember, postIds.demo],
      [tokens.labMember, postIds.lab],
    ] as const) {
      const own = await request(`/v1/feed/posts/${postId}`, token);
      expect(own.status).toBe(200);
      expect(((await own.json()) as { id: string }).id).toBe(postId);
    }
  });

  it('p. the platform identity has no membership: every Phase 3 route refuses it, never a 500 (Pitfall 8)', async () => {
    const uploads = await api.request('/v1/media/uploads', {
      method: 'POST',
      headers: { authorization: `Bearer ${tokens.superAdmin}`, 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'image', purpose: 'avatar', mime: 'image/jpeg', size: 1024 }),
    });
    expect(uploads.status).toBe(403);
    expect(await code(uploads)).toBe('NO_MEMBERSHIP');

    for (const path of ['/v1/members', '/v1/me/profile']) {
      const res = await request(path, tokens.superAdmin);
      expect(res.status, path).toBe(403);
      expect(await code(res), path).toBe('NO_MEMBERSHIP');
    }
  });

  it("storage sweep: every route that mints or serves a Storage URL refuses the other tenant's object, beside the owner's own positive control (08-10, T-03-56)", async () => {
    // The storage half of the 08-10 inventory. Two buckets (pgTAP 060 `branding`, 070 `media` pin
    // their policies inside Postgres); these are the API routes that MINT or SERVE a URL into them.
    // Each negative is the other tenant's id from a rede-demo session, answered exactly like an id
    // that names nothing; each positive control is the OWNER's same call, in the same test.
    //
    // | Route                                                        | Negative asserted here                         |
    // |--------------------------------------------------------------|------------------------------------------------|
    // | POST   /v1/media/uploads                                     | minted under the CALLER's prefix only; lab host 403 |
    // | POST   /v1/media/uploads/{assetId}/complete                  | lab upload: the unknown-id 404, lab row pending |
    // | GET    /v1/media/{assetId}/{variant}                         | lab image: the unknown-id 404, no Location      |
    // | GET    /v1/media/{assetId}/playback                          | lab video: bare 404, no token, no playback id   |
    // | DELETE /v1/media/{assetId}                                   | lab asset: bare 404, still live                 |
    // | POST   /v1/admin/branding/uploads                            | minted under the session tenant's prefix only   |
    // | POST   /v1/admin/branding/uploads/{uploadId}/complete        | lab upload: the unknown-id 404, nothing changes |
    // | POST   /v1/platform/tenants/{id}/branding/uploads            | minted under the PATH tenant's prefix only      |
    // | POST   /v1/platform/tenants/{id}/branding/uploads/{u}/complete | a lab upload under the demo id: unknown-id 404 |
    //
    // rede-lab's tenant row is the subject of two owner-side completes (its own logo), so it is
    // snapshotted and written back in `finally`, with every Storage object and job this case added.
    const since = await dbNow();
    type BrandRow = { display_name: string; branding: Record<string, unknown> };
    const brandRow = async (tenantId: string): Promise<BrandRow> => {
      const [row] = await adminSql<BrandRow[]>`
        select display_name, branding from public.tenants where id = ${tenantId}::uuid`;
      if (!row) throw new Error(`tenant ${tenantId} not found`);
      return row;
    };
    const objectsOf = async (bucket: string, tenantId: string) =>
      (
        await adminSql<{ name: string }[]>`
          select name from storage.objects
           where bucket_id = ${bucket} and name like ${`${tenantId}/%`}`
      ).map((row) => row.name);
    const brandBefore = {
      demo: await brandRow(tenantIds.demo),
      lab: await brandRow(tenantIds.lab),
    };
    const objectsBefore = {
      branding: {
        demo: new Set(await objectsOf('branding', tenantIds.demo)),
        lab: new Set(await objectsOf('branding', tenantIds.lab)),
      },
      media: {
        demo: new Set(await objectsOf('media', tenantIds.demo)),
        lab: new Set(await objectsOf('media', tenantIds.lab)),
      },
    };
    const startedAssets: string[] = [];

    const { encodeJpeg } = await import('@rede-social/core/server/media/variants');
    const { deriveIconSet } = await import('@rede-social/core/server/branding/icons');
    const jpeg = await encodeJpeg(
      Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="320" viewBox="0 0 320 320"><rect width="320" height="320" fill="#1d4ed8"/></svg>',
      ),
    );
    const png = (
      await deriveIconSet(
        Buffer.from(
          '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="120" viewBox="0 0 300 120"><rect width="300" height="120" rx="12" fill="#1d4ed8"/></svg>',
        ),
        { primaryHex: '#1d4ed8', mime: 'image/svg+xml' },
      )
    ).i512;
    const putTo = async (signedUrl: string, bytes: Buffer, mime: string) => {
      const put = await fetch(signedUrl, {
        method: 'PUT',
        body: new Uint8Array(bytes),
        headers: { 'content-type': mime, 'x-upsert': 'false' },
      });
      expect(put.ok).toBe(true);
    };
    const superAdmin = (method: string, path: string, body?: unknown) =>
      api.request(path, {
        method,
        headers: {
          authorization: `Bearer ${tokens.superAdmin}`,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });

    try {
      // ── POST /v1/media/uploads: the key is the CALLER's prefix, whoever asks ──────────────────
      const mediaStart = {
        kind: 'image',
        purpose: 'avatar',
        mime: 'image/jpeg',
        size: jpeg.length,
      };
      const starts = {} as Record<
        'demo' | 'lab',
        { assetId: string; signedUrl: string; path: string }
      >;
      for (const [key, token, host] of [
        ['demo', tokens.demoMember, HOSTS.demo],
        ['lab', tokens.labMember, HOSTS.lab],
      ] as const) {
        const res = await send('POST', '/v1/media/uploads', token, host, mediaStart);
        expect(res.status, key).toBe(201);
        const started = (await res.json()) as { assetId: string; signedUrl: string; path: string };
        startedAssets.push(started.assetId);
        expect(started.path).toBe(`${tenantIds[key]}/media/${started.assetId}/original`);
        starts[key] = started;
      }
      await expectHostRefused(
        await send('POST', '/v1/media/uploads', tokens.demoMember, HOSTS.lab, mediaStart),
        'POST /v1/media/uploads',
      );

      // ── POST /v1/media/uploads/{assetId}/complete: the lab's REAL upload from demo ─────────────
      await putTo(starts.lab.signedUrl, jpeg, 'image/jpeg');
      const foreignComplete = await send(
        'POST',
        `/v1/media/uploads/${starts.lab.assetId}/complete`,
        tokens.demoMember,
        HOSTS.demo,
      );
      const unknownComplete = await send(
        'POST',
        `/v1/media/uploads/${crypto.randomUUID()}/complete`,
        tokens.demoMember,
        HOSTS.demo,
      );
      expect(foreignComplete.status).toBe(404);
      expect(unknownComplete.status).toBe(404);
      const foreignCompleteText = await foreignComplete.text();
      expect(sansRequestId(foreignCompleteText)).toEqual(
        sansRequestId(await unknownComplete.text()),
      );
      expect(foreignCompleteText).not.toContain(tenantIds.lab);
      const [labPending] = await adminSql<{ status: string; tenant_id: string }[]>`
        select status, tenant_id::text from public.media_assets
         where id = ${starts.lab.assetId}::uuid`;
      expect(labPending).toEqual({ status: 'pending', tenant_id: tenantIds.lab });
      // Positive control: the OWNER completes the very same upload.
      const ownComplete = await send(
        'POST',
        `/v1/media/uploads/${starts.lab.assetId}/complete`,
        tokens.labMember,
        HOSTS.lab,
      );
      expect(ownComplete.status).toBe(200);
      await expectHostRefused(
        await send(
          'POST',
          `/v1/media/uploads/${starts.demo.assetId}/complete`,
          tokens.demoMember,
          HOSTS.lab,
        ),
        'POST /v1/media/uploads/{assetId}/complete',
      );

      // ── GET /v1/media/{assetId}/{variant}: the lab's ready image from demo ────────────────────
      const variant = (assetId: string, token: string, host: string) =>
        api.request(`/v1/media/${assetId}/w320`, {
          headers: { authorization: `Bearer ${token}`, [TENANT_HOST_HEADER]: host },
          redirect: 'manual',
        });
      const foreignVariant = await variant(assets.labImage, tokens.demoMember, HOSTS.demo);
      const unknownVariant = await variant(crypto.randomUUID(), tokens.demoMember, HOSTS.demo);
      expect(foreignVariant.status).toBe(404);
      expect(foreignVariant.headers.get('location')).toBeNull();
      expect(unknownVariant.status).toBe(404);
      expect(sansRequestId(await foreignVariant.text())).toEqual(
        sansRequestId(await unknownVariant.text()),
      );
      const ownVariant = await variant(assets.labImage, tokens.labMember, HOSTS.lab);
      expect(ownVariant.status).toBe(302);
      expect(ownVariant.headers.get('location')).toContain(
        `${tenantIds.lab}/media/${assets.labImage}/w320.webp`,
      );
      await expectHostRefused(
        await variant(assets.demoImage, tokens.demoMember, HOSTS.lab),
        'GET /v1/media/{assetId}/{variant}',
      );

      // ── GET /v1/media/{assetId}/playback: the lab's ready video from the demo admin ───────────
      const unknownPlayback = await expectBareNotFound(
        await send(
          'GET',
          `/v1/media/${crypto.randomUUID()}/playback`,
          tokens.demoAdmin,
          HOSTS.demo,
        ),
        'playback (unknown id)',
      );
      const foreignPlayback = await expectBareNotFound(
        await send('GET', `/v1/media/${assets.labVideo}/playback`, tokens.demoAdmin, HOSTS.demo),
        'playback (lab id)',
      );
      expect(sansRequestId(foreignPlayback)).toEqual(sansRequestId(unknownPlayback));
      for (const needle of ['tokens', 'playbackId', 'privado-do-lab']) {
        expect(foreignPlayback).not.toContain(needle);
      }
      const ownPlayback = await send(
        'GET',
        `/v1/media/${assets.labVideo}/playback`,
        tokens.labAdmin,
        HOSTS.lab,
      );
      expect(ownPlayback.status).toBe(200);
      await expectHostRefused(
        await send('GET', `/v1/media/${assets.demoVideo}/playback`, tokens.demoAdmin, HOSTS.lab),
        'GET /v1/media/{assetId}/playback',
      );

      // ── DELETE /v1/media/{assetId}: a fresh lab asset from demo, then the owner's delete ──────
      const labDoomed = await seedReadyImage(tenantIds.lab, 'admin@rede-lab.local', 'post');
      const unknownDelete = await expectBareNotFound(
        await send('DELETE', `/v1/media/${crypto.randomUUID()}`, tokens.demoAdmin, HOSTS.demo),
        'delete (unknown id)',
      );
      const foreignDelete = await expectBareNotFound(
        await send('DELETE', `/v1/media/${labDoomed}`, tokens.demoAdmin, HOSTS.demo),
        'delete (lab id)',
      );
      expect(sansRequestId(foreignDelete)).toEqual(sansRequestId(unknownDelete));
      const deletedAt = async () => {
        const [row] = await adminSql<{ deleted_at: string | null }[]>`
          select deleted_at::text from public.media_assets where id = ${labDoomed}::uuid`;
        return row?.deleted_at;
      };
      expect(await deletedAt()).toBeNull();
      await expectHostRefused(
        await send('DELETE', `/v1/media/${labDoomed}`, tokens.demoAdmin, HOSTS.lab),
        'DELETE /v1/media/{assetId}',
      );
      expect(
        (await send('DELETE', `/v1/media/${labDoomed}`, tokens.labAdmin, HOSTS.lab)).status,
      ).toBe(200);
      expect(await deletedAt()).not.toBeNull();

      // ── /v1/admin/branding/uploads: the lab ADMIN's upload, completed from demo ───────────────
      const brandUpload = { kind: 'logo', mime: 'image/png', size: png.length };
      const adminStart = async (token: string, host: string, tenantId: string) => {
        const res = await send('POST', '/v1/admin/branding/uploads', token, host, brandUpload);
        expect(res.status).toBe(201);
        const started = (await res.json()) as { uploadId: string; signedUrl: string; path: string };
        expect(started.path.startsWith(`${tenantId}/`)).toBe(true);
        return started;
      };
      const labAdminUpload = await adminStart(tokens.labAdmin, HOSTS.lab, tenantIds.lab);
      await adminStart(tokens.demoAdmin, HOSTS.demo, tenantIds.demo);
      await putTo(labAdminUpload.signedUrl, png, 'image/png');
      const foreignBrand = await send(
        'POST',
        `/v1/admin/branding/uploads/${labAdminUpload.uploadId}/complete`,
        tokens.demoAdmin,
        HOSTS.demo,
      );
      const unknownBrand = await send(
        'POST',
        `/v1/admin/branding/uploads/logo-${crypto.randomUUID()}.png/complete`,
        tokens.demoAdmin,
        HOSTS.demo,
      );
      expect(foreignBrand.status).toBe(404);
      expect(unknownBrand.status).toBe(404);
      const foreignBrandText = await foreignBrand.text();
      expect(sansRequestId(foreignBrandText)).toEqual(sansRequestId(await unknownBrand.text()));
      expect(foreignBrandText).not.toContain(tenantIds.lab);
      expect(await brandRow(tenantIds.demo)).toEqual(brandBefore.demo);
      expect(await brandRow(tenantIds.lab)).toEqual(brandBefore.lab);
      // Positive control: the lab admin completes its own upload on its own lane.
      const ownBrand = await send(
        'POST',
        `/v1/admin/branding/uploads/${labAdminUpload.uploadId}/complete`,
        tokens.labAdmin,
        HOSTS.lab,
      );
      expect(ownBrand.status).toBe(200);
      expect(
        (
          (await ownBrand.json()) as { tenant: { branding: { logoUrl: string | null } } }
        ).tenant.branding.logoUrl?.endsWith(labAdminUpload.path),
      ).toBe(true);
      expect(await brandRow(tenantIds.demo)).toEqual(brandBefore.demo);
      for (const [method, path, body] of [
        ['POST', '/v1/admin/branding/uploads', brandUpload],
        ['POST', `/v1/admin/branding/uploads/${labAdminUpload.uploadId}/complete`, undefined],
      ] as const) {
        await expectHostRefused(
          await send(method, path, tokens.demoAdmin, HOSTS.lab, body),
          `${method} ${path}`,
        );
      }

      // ── /v1/platform/tenants/{id}/branding/uploads: the PATH tenant is the prefix ─────────────
      const platformStart = async (tenantId: string) => {
        const res = await superAdmin(
          'POST',
          `/v1/platform/tenants/${tenantId}/branding/uploads`,
          brandUpload,
        );
        expect(res.status).toBe(201);
        const started = (await res.json()) as { uploadId: string; signedUrl: string; path: string };
        expect(started.path.startsWith(`${tenantId}/`)).toBe(true);
        return started;
      };
      const labPlatformUpload = await platformStart(tenantIds.lab);
      await platformStart(tenantIds.demo);
      await putTo(labPlatformUpload.signedUrl, png, 'image/png');
      const demoBrandMid = await brandRow(tenantIds.demo);
      const crossPath = await superAdmin(
        'POST',
        `/v1/platform/tenants/${tenantIds.demo}/branding/uploads/${labPlatformUpload.uploadId}/complete`,
      );
      const unknownPath = await superAdmin(
        'POST',
        `/v1/platform/tenants/${tenantIds.demo}/branding/uploads/logo-${crypto.randomUUID()}.png/complete`,
      );
      expect(crossPath.status).toBe(404);
      expect(unknownPath.status).toBe(404);
      expect(sansRequestId(await crossPath.text())).toEqual(
        sansRequestId(await unknownPath.text()),
      );
      expect(await brandRow(tenantIds.demo)).toEqual(demoBrandMid);
      // Positive control: the same upload completed under ITS OWN tenant id.
      const samePath = await superAdmin(
        'POST',
        `/v1/platform/tenants/${tenantIds.lab}/branding/uploads/${labPlatformUpload.uploadId}/complete`,
      );
      expect(samePath.status).toBe(200);
      expect(await brandRow(tenantIds.demo)).toEqual(brandBefore.demo);
    } finally {
      // rede-lab's brand goes back exactly as found; every object and job this case added goes.
      await adminSql`
        update public.tenants
           set display_name = ${brandBefore.lab.display_name},
               branding = ${adminSql.json(brandBefore.lab.branding as never)}
         where id = ${tenantIds.lab}::uuid`;
      for (const bucket of ['branding', 'media'] as const) {
        for (const key of ['demo', 'lab'] as const) {
          const added = (await objectsOf(bucket, tenantIds[key])).filter(
            (name) => !objectsBefore[bucket][key].has(name),
          );
          if (added.length > 0) await storageAdmin().from(bucket).remove(added);
        }
      }
      if (startedAssets.length > 0) {
        await adminSql`delete from public.media_assets where id = any(${startedAssets}::uuid[])`;
      }
      await closeJobsSince(since, [tenantIds.demo, tenantIds.lab]);
    }
  });
});

/*
 * ── 08.1-07 — SC 5: one identity in two tenants, one token, two hosts ───────────────────────────
 *
 * Everything above proves "a session of tenant A never reaches tenant B" with two DIFFERENT people.
 * 08.1 made one person able to belong to both (V2-PLAT-07), so the same question is asked again of
 * the hardest case: S is `member` of rede-demo ('S em Demo') and `admin_tenant` of rede-lab
 * ('S no Lab'), signs in ONCE, and presents that one token on both registered hosts. The host is the
 * only per-request tenant selector (D-307), so every case below compares what each host answers to
 * the SAME token: ids only, never contents (TENANT-05), and a positive control on the same host beside
 * every negative, so a route that answers 404 to everybody can never pass for an isolated one.
 *
 * Role per membership (D-304): the same token publishes on the lab host (admin there) and is refused
 * on the demo host (member there). A block in one tenant never touches the other membership.
 *
 * SC5 concurrency: every identity of this describe carries the `si-` prefix and is swept (with every
 * row it authored, `removeIdentitiesByPrefix`) in `beforeAll` and `afterAll`, so an interrupted run
 * leaves nothing that changes the next run's counts. The rede-lab modules this describe turns on
 * (communities, stories, notifications, chat: off in the seed) are restored exactly as found.
 *
 * Kept single-membership on purpose (08.1-RECONCILE "For 08.1-07"): case e's blocked fixture blocks
 * `where user_id = …` alone, which is only safe because that throwaway member has ONE membership.
 */
describe('shared identity (08.1)', () => {
  const SI_PREFIX = 'si';
  const S_DEMO_NAME = 'S em Demo';
  const S_LAB_NAME = 'S no Lab';
  const LAB_MODULES = ['communities', 'stories', 'notifications', 'chat'] as const;
  const s = { userId: '', email: '', token: '', demoMembership: '', labMembership: '' };
  let labFlagsBefore: { module_key: string; enabled: boolean }[] = [];
  let siSince = new Date();
  /** Every post a shared-identity case wrote or seeded (removed before the identity). */
  const siPosts: string[] = [];

  const asS = (method: string, path: string, host: string, body?: unknown) =>
    send(method, path, s.token, host, body);

  /** Every feed id one host answers S, walked to the end with the returned cursors. */
  const feedIds = async (host: string): Promise<string[]> => {
    const seen: string[] = [];
    let cursor: string | null = null;
    for (let guard = 0; guard < 200; guard++) {
      const query: string = cursor ? `?limit=25&cursor=${encodeURIComponent(cursor)}` : '?limit=25';
      const res = await asS('GET', `/v1/feed${query}`, host);
      expect(res.status, `feed on ${host}`).toBe(200);
      const page = (await res.json()) as { items: { id: string }[]; nextCursor: string | null };
      seen.push(...page.items.map((item) => item.id));
      cursor = page.nextCursor;
      if (cursor === null) break;
    }
    return seen;
  };

  beforeAll(async () => {
    // SC5 concurrency: the leftovers of an interrupted run go first, and nothing may survive.
    await removeIdentitiesByPrefix(SI_PREFIX);
    const [left] = await adminSql<{ n: number }[]>`
      select count(*)::int as n from auth.users where email like ${`${SI_PREFIX}-%`}`;
    expect(left?.n, 'no si- identity survives the sweep').toBe(0);
    siSince = await dbNow();

    labFlagsBefore = await adminSql<{ module_key: string; enabled: boolean }[]>`
      select module_key, enabled from public.tenant_modules
       where tenant_id = ${tenantIds.lab}::uuid and module_key = any(${[...LAB_MODULES]}::text[])`;
    for (const key of LAB_MODULES) {
      await adminSql`
        insert into public.tenant_modules (tenant_id, module_key, enabled)
        values (${tenantIds.lab}::uuid, ${key}, true)
        on conflict (tenant_id, module_key) do update set enabled = true`;
    }
    moduleFlags.invalidate(tenantIds.lab);

    const created = await createSharedIdentity({
      prefix: `${SI_PREFIX}-${RUN}`,
      memberships: [
        { host: 'demo', role: 'member', displayName: S_DEMO_NAME },
        { host: 'lab', role: 'admin_tenant', displayName: S_LAB_NAME },
      ],
    });
    s.userId = created.userId;
    s.email = created.email;
    s.token = await signInAs(created.email, created.password);
    s.demoMembership = await membershipIdOf(tenantIds.demo, created.email);
    s.labMembership = await membershipIdOf(tenantIds.lab, created.email);
  });

  afterAll(async () => {
    if (siPosts.length > 0) {
      await adminSql`delete from public.notifications where subject_id = any(${siPosts}::uuid[])`;
      await adminSql`delete from public.feed_posts where id = any(${siPosts}::uuid[])`;
    }
    await removeIdentitiesByPrefix(SI_PREFIX);
    for (const key of LAB_MODULES) {
      const found = labFlagsBefore.find((row) => row.module_key === key);
      if (found) {
        await adminSql`
          update public.tenant_modules set enabled = ${found.enabled}
           where tenant_id = ${tenantIds.lab}::uuid and module_key = ${key}`;
      } else {
        await adminSql`
          delete from public.tenant_modules
           where tenant_id = ${tenantIds.lab}::uuid and module_key = ${key}`;
      }
    }
    moduleFlags.invalidate(tenantIds.lab);
    await closeJobsSince(siSince, [tenantIds.demo, tenantIds.lab]);
  });

  it('shared identity tracer: one token reads and writes rede-demo on its host and rede-lab on its host, with the role and the name of each membership (SC 5, D-304, D-307)', async () => {
    // Fresh adjacent posts on both sides (the SAME caption), so the positive controls are known ids.
    const demoPost = await seedPost(tenantIds.demo, SHARED_TITLE);
    const labPost = await seedPost(tenantIds.lab, SHARED_TITLE);
    siPosts.push(demoPost, labPost);
    const labIds = (
      await adminSql<{ id: string }[]>`
        select id::text as id from public.feed_posts where tenant_id = ${tenantIds.lab}::uuid`
    ).map((row) => row.id);
    const demoIds = (
      await adminSql<{ id: string }[]>`
        select id::text as id from public.feed_posts where tenant_id = ${tenantIds.demo}::uuid`
    ).map((row) => row.id);
    expect(labIds).toContain(labPost);
    expect(demoIds).toContain(demoPost);

    // ── The demo host: rede-demo, as a member, named 'S em Demo' ───────────────────────────────
    const demoBoot = await asS('GET', '/v1/me/bootstrap', HOSTS.demo);
    expect(demoBoot.status).toBe(200);
    const demoBody = (await demoBoot.json()) as BootstrapBody & {
      user: { name: string };
      membership: { tenantId: string; role: string };
    };
    expect(demoBody.tenant.id).toBe(tenantIds.demo);
    expect(demoBody.membership.tenantId).toBe(tenantIds.demo);
    expect(demoBody.membership.role).toBe('member');
    expect(demoBody.user.name).toBe(S_DEMO_NAME);

    const demoFeed = await feedIds(HOSTS.demo);
    // Positive control: the demo post just seeded is there…
    expect(demoFeed).toContain(demoPost);
    // …and not one rede-lab id, the adjacent lab post included.
    for (const id of labIds) expect(demoFeed).not.toContain(id);

    // D-304: on this host S is a member, so the publish is refused and nothing is written anywhere.
    const caption = `${SHARED_CAPTION} (08.1-07 ${RUN})`;
    const refused = await asS('POST', '/v1/feed/posts', HOSTS.demo, { caption });
    expect(refused.status).toBe(403);
    const [refusedRows] = await adminSql<{ n: number }[]>`
      select count(*)::int as n from public.feed_posts where caption = ${caption}`;
    expect(refusedRows?.n).toBe(0);

    // ── The lab host: rede-lab, as an admin, named 'S no Lab' ──────────────────────────────────
    const labBoot = await asS('GET', '/v1/me/bootstrap', HOSTS.lab);
    expect(labBoot.status).toBe(200);
    const labBody = (await labBoot.json()) as BootstrapBody & {
      user: { name: string };
      membership: { tenantId: string; role: string };
    };
    expect(labBody.tenant.id).toBe(tenantIds.lab);
    expect(labBody.membership.tenantId).toBe(tenantIds.lab);
    expect(labBody.membership.role).toBe('admin_tenant');
    expect(labBody.user.name).toBe(S_LAB_NAME);

    // The same token publishes here, and the row lands in rede-lab.
    const published = await asS('POST', '/v1/feed/posts', HOSTS.lab, { caption });
    expect(published.status).toBe(201);
    const written = ((await published.json()) as { id: string }).id;
    siPosts.push(written);
    const [row] = await adminSql<{ tenant_id: string; author_user_id: string }[]>`
      select tenant_id::text, author_user_id::text from public.feed_posts where id = ${written}::uuid`;
    expect(row).toEqual({ tenant_id: tenantIds.lab, author_user_id: s.userId });

    const labFeed = await feedIds(HOSTS.lab);
    expect(labFeed).toContain(written);
    expect(labFeed).toContain(labPost);
    for (const id of demoIds) expect(labFeed).not.toContain(id);

    // ── Back on the demo host: S's own lab post never appears, and its id is the unknown 404 ────
    expect(await feedIds(HOSTS.demo)).not.toContain(written);
    const unknownText = await expectBareNotFound(
      await asS('GET', `/v1/feed/posts/${crypto.randomUUID()}`, HOSTS.demo),
      'demo host, unknown post',
    );
    const foreignText = await expectBareNotFound(
      await asS('GET', `/v1/feed/posts/${written}`, HOSTS.demo),
      "demo host, S's own lab post",
    );
    expect(sansRequestId(foreignText)).toEqual(sansRequestId(unknownText));
    for (const needle of [written, tenantIds.lab, 'rede-lab', S_LAB_NAME]) {
      expect(foreignText).not.toContain(needle);
    }
    // Positive control on the same host: the demo post opens.
    const ownDemo = await asS('GET', `/v1/feed/posts/${demoPost}`, HOSTS.demo);
    expect(ownDemo.status).toBe(200);
    expect(((await ownDemo.json()) as { id: string }).id).toBe(demoPost);

    // …and the reverse: the demo post on the lab host is the lab host's unknown 404.
    const labUnknown = await expectBareNotFound(
      await asS('GET', `/v1/feed/posts/${crypto.randomUUID()}`, HOSTS.lab),
      'lab host, unknown post',
    );
    const labForeign = await expectBareNotFound(
      await asS('GET', `/v1/feed/posts/${demoPost}`, HOSTS.lab),
      'lab host, the demo post',
    );
    expect(sansRequestId(labForeign)).toEqual(sansRequestId(labUnknown));
    const ownLab = await asS('GET', `/v1/feed/posts/${written}`, HOSTS.lab);
    expect(ownLab.status).toBe(200);
    // RESEARCH inventory row 24: the author join renders the lab membership's name in the lab lane.
    const ownLabBody = (await ownLab.json()) as { author?: { displayName?: string } };
    expect(JSON.stringify(ownLabBody)).toContain(S_LAB_NAME);
    expect(JSON.stringify(ownLabBody)).not.toContain(S_DEMO_NAME);
  });
  it('SC3 concurrency: 20 interleaved bootstraps of the same token, alternating the two hosts inside one Promise.all, each answer their own host and role', async () => {
    // Nothing may cache "the" membership of an identity across requests (D-307): each answer must be
    // the tenant of ITS host, whatever order the 20 requests interleave in.
    const hosts = Array.from({ length: 20 }, (_, index) =>
      index % 2 === 0 ? HOSTS.demo : HOSTS.lab,
    );
    const answers = await Promise.all(
      hosts.map(async (host) => {
        const res = await asS('GET', '/v1/me/bootstrap', host);
        return {
          host,
          status: res.status,
          body: (await res.json()) as BootstrapBody & {
            user: { name: string };
            membership: { tenantId: string; role: string };
          },
        };
      }),
    );
    for (const [index, answer] of answers.entries()) {
      const demo = answer.host === HOSTS.demo;
      expect(answer.status, `request ${index}`).toBe(200);
      expect(answer.body.tenant.slug, `request ${index}`).toBe(demo ? 'rede-demo' : 'rede-lab');
      expect(answer.body.membership.tenantId, `request ${index}`).toBe(
        demo ? tenantIds.demo : tenantIds.lab,
      );
      expect(answer.body.membership.role, `request ${index}`).toBe(
        demo ? 'member' : 'admin_tenant',
      );
      expect(answer.body.user.name, `request ${index}`).toBe(demo ? S_DEMO_NAME : S_LAB_NAME);
    }
  });

  it("SC5 concurrency: after the sweep exactly this run's si- identity exists, with its two memberships and nothing else", async () => {
    const identities = await adminSql<{ email: string }[]>`
      select email from auth.users where email like ${`${SI_PREFIX}-%`}`;
    expect(identities.map((row) => row.email)).toEqual([s.email]);
    const memberships = await adminSql<{ tenant_id: string; role: string }[]>`
      select tenant_id::text, role from public.memberships
       where user_id = ${s.userId}::uuid order by role`;
    expect(memberships).toEqual([
      { tenant_id: tenantIds.lab, role: 'admin_tenant' },
      { tenant_id: tenantIds.demo, role: 'member' },
    ]);
  });

  it('communities: each host lists and opens only its own communities, and the other tenant id is the unknown 404 (05-01)', async () => {
    const idsOf = async (tenantId: string) =>
      (
        await adminSql<{ id: string }[]>`
          select id::text as id from public.communities
           where tenant_id = ${tenantId}::uuid and deleted_at is null`
      ).map((row) => row.id);
    const demoIds = await idsOf(tenantIds.demo);
    const labIds = await idsOf(tenantIds.lab);
    expect(demoIds.length).toBeGreaterThan(0);
    expect(labIds.length).toBeGreaterThan(0);

    for (const [host, own, other] of [
      [HOSTS.demo, demoIds, labIds],
      [HOSTS.lab, labIds, demoIds],
    ] as const) {
      const list = await asS('GET', '/v1/communities', host);
      expect(list.status, host).toBe(200);
      const listed = ((await list.json()) as { items: { id: string }[] }).items.map((i) => i.id);
      // Positive control: the host's own communities are listed, and open.
      expect(listed.length, host).toBeGreaterThan(0);
      for (const id of listed) expect(own, host).toContain(id);
      const first = listed[0] ?? '';
      expect((await asS('GET', `/v1/communities/${first}`, host)).status, host).toBe(200);
      // The other tenant's ids: the bare 404 an id naming nothing gets.
      const unknown = await expectBareNotFound(
        await asS('GET', `/v1/communities/${crypto.randomUUID()}`, host),
        `${host} unknown community`,
      );
      for (const id of other) {
        const text = await expectBareNotFound(
          await asS('GET', `/v1/communities/${id}`, host),
          `${host} foreign community`,
        );
        expect(sansRequestId(text)).toEqual(sansRequestId(unknown));
      }
    }
  });

  it('stories and highlights: the strip, a story by id and the highlights of each host are that tenant only (05-05, 05.2-01)', async () => {
    const demoStory = await seedLiveStory(tenantIds.demo, 'admin@rede-demo.local');
    const labStory = await seedLiveStory(tenantIds.lab, 'admin@rede-lab.local');
    const storiesOf = async (tenantId: string) =>
      (
        await adminSql<{ id: string }[]>`
          select id::text as id from public.stories where tenant_id = ${tenantId}::uuid`
      ).map((row) => row.id);
    const highlightsOf = async (tenantId: string) =>
      (
        await adminSql<{ id: string }[]>`
          select id::text as id from public.story_highlights where tenant_id = ${tenantId}::uuid`
      ).map((row) => row.id);
    try {
      const fixtures = {
        demo: {
          story: demoStory,
          stories: await storiesOf(tenantIds.demo),
          highlights: await highlightsOf(tenantIds.demo),
        },
        lab: {
          story: labStory,
          stories: await storiesOf(tenantIds.lab),
          highlights: await highlightsOf(tenantIds.lab),
        },
      };
      expect(fixtures.lab.highlights.length).toBeGreaterThan(0);
      expect(fixtures.demo.highlights.length).toBeGreaterThan(0);

      for (const [host, own, other] of [
        [HOSTS.demo, fixtures.demo, fixtures.lab],
        [HOSTS.lab, fixtures.lab, fixtures.demo],
      ] as const) {
        const strip = await asS('GET', '/v1/stories', host);
        expect(strip.status, host).toBe(200);
        const stripIds = ((await strip.json()) as { items: { id: string }[] }).items.map(
          (item) => item.id,
        );
        expect(stripIds, `${host}: the fresh story is in the strip`).toContain(own.story);
        for (const id of other.stories) expect(stripIds, host).not.toContain(id);
        expect((await asS('GET', `/v1/stories/${own.story}`, host)).status, host).toBe(200);
        const unknownStory = await expectBareNotFound(
          await asS('GET', `/v1/stories/${crypto.randomUUID()}`, host),
          `${host} unknown story`,
        );
        const foreignStory = await expectBareNotFound(
          await asS('GET', `/v1/stories/${other.story}`, host),
          `${host} foreign story`,
        );
        expect(sansRequestId(foreignStory)).toEqual(sansRequestId(unknownStory));

        const highlights = await asS('GET', '/v1/stories/highlights', host);
        expect(highlights.status, host).toBe(200);
        const listed = ((await highlights.json()) as { items: { id: string }[] }).items.map(
          (item) => item.id,
        );
        expect(listed.length, `${host}: its own highlights are listed`).toBeGreaterThan(0);
        for (const id of listed) expect(own.highlights, host).toContain(id);
        const unknownHighlight = await expectBareNotFound(
          await asS('GET', `/v1/stories/highlights/${crypto.randomUUID()}`, host),
          `${host} unknown highlight`,
        );
        for (const id of other.highlights) {
          const text = await expectBareNotFound(
            await asS('GET', `/v1/stories/highlights/${id}`, host),
            `${host} foreign highlight`,
          );
          expect(sansRequestId(text)).toEqual(sansRequestId(unknownHighlight));
        }
      }
    } finally {
      await adminSql`delete from public.stories where id = any(${[demoStory, labStory]}::uuid[])`;
    }
  });

  it('reels: each host lanes name only its own communities, and the video filter on the other tenant community is the unknown 404 (05.3-02)', async () => {
    const demoAdmin = await userIdOf('admin@rede-demo.local');
    const labAdmin = await userIdOf('admin@rede-lab.local');
    const name = `Reels SI ${String(RUN).slice(-4)}`;
    const communities: string[] = [];
    const posts: string[] = [];
    const freshCommunity = async (tenantId: string, authorId: string) => {
      const [row] = await adminSql<{ id: string }[]>`
        insert into public.communities (tenant_id, created_by_user_id, name, slug)
        values (${tenantId}::uuid, ${authorId}::uuid, ${name},
                ${`reels-si-${crypto.randomUUID().slice(0, 8)}`})
        returning id::text`;
      if (!row) throw new Error(`could not create a community in ${tenantId}`);
      communities.push(row.id);
      return row.id;
    };
    const readyVideoPost = async (
      tenantId: string,
      authorId: string,
      communityId: string,
      email: string,
    ) => {
      const assetId = await seedVideo(tenantId, email, `reel-si-${tenantId.slice(0, 4)}.mp4`);
      const [row] = await adminSql<{ id: string }[]>`
        insert into public.feed_posts (tenant_id, author_user_id, caption, media_kind, community_id)
        values (${tenantId}::uuid, ${authorId}::uuid, ${SHARED_CAPTION}, 'video', ${communityId}::uuid)
        returning id::text`;
      if (!row) throw new Error(`could not seed a video post in ${tenantId}`);
      posts.push(row.id);
      await adminSql`
        insert into public.feed_post_media
          (tenant_id, post_id, post_media_kind, media_asset_id, kind, position)
        values (${tenantId}::uuid, ${row.id}::uuid, 'video', ${assetId}::uuid, 'video', 0)`;
      return row.id;
    };
    try {
      const demoCommunity = await freshCommunity(tenantIds.demo, demoAdmin);
      const labCommunity = await freshCommunity(tenantIds.lab, labAdmin);
      const demoPost = await readyVideoPost(
        tenantIds.demo,
        demoAdmin,
        demoCommunity,
        'admin@rede-demo.local',
      );
      const labPost = await readyVideoPost(
        tenantIds.lab,
        labAdmin,
        labCommunity,
        'admin@rede-lab.local',
      );
      const communitiesOf = async (tenantId: string) =>
        (
          await adminSql<{ id: string }[]>`
            select id::text as id from public.communities where tenant_id = ${tenantId}::uuid`
        ).map((row) => row.id);

      for (const [host, ownCommunity, ownPost, otherCommunity, otherTenant] of [
        [HOSTS.demo, demoCommunity, demoPost, labCommunity, tenantIds.lab],
        [HOSTS.lab, labCommunity, labPost, demoCommunity, tenantIds.demo],
      ] as const) {
        const lanes = await asS('GET', REELS_LANES_PATH, host);
        expect(lanes.status, host).toBe(200);
        const laneIds = ((await lanes.json()) as { items: { id: string }[] }).items.map(
          (item) => item.id,
        );
        expect(laneIds, `${host}: its own fresh lane`).toContain(ownCommunity);
        for (const id of await communitiesOf(otherTenant)) expect(laneIds, host).not.toContain(id);

        const own = await asS('GET', `/v1/feed?media=video&communityId=${ownCommunity}`, host);
        expect(own.status, host).toBe(200);
        expect(
          ((await own.json()) as { items: { id: string }[] }).items.map((item) => item.id),
        ).toEqual([ownPost]);
        const unknown = await expectBareNotFound(
          await asS('GET', `/v1/feed?media=video&communityId=${crypto.randomUUID()}`, host),
          `${host} unknown lane`,
        );
        const foreign = await expectBareNotFound(
          await asS('GET', `/v1/feed?media=video&communityId=${otherCommunity}`, host),
          `${host} foreign lane`,
        );
        expect(sansRequestId(foreign)).toEqual(sansRequestId(unknown));
      }
    } finally {
      if (posts.length > 0) {
        await adminSql`delete from public.feed_posts where id = any(${posts}::uuid[])`;
      }
      if (communities.length > 0) {
        await adminSql`delete from public.communities where id = any(${communities}::uuid[])`;
      }
    }
  });

  it("events: the lists, the detail, the RSVP and the check-in each land in the host's tenant, and the other tenant's event is the unknown 404 (06-01, 06-03, 06-05)", async () => {
    const since = await dbNow();
    const zone = 'America/Sao_Paulo';
    const localDate = (at: Date) =>
      new Intl.DateTimeFormat('en-CA', {
        timeZone: zone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(at);
    const localTime = (at: Date) =>
      new Intl.DateTimeFormat('en-GB', {
        timeZone: zone,
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }).format(at);
    // In the check-in window from now on: it opens one hour before the start and closes at the end.
    const start = new Date(Date.now() + 20 * 60_000);
    const end = new Date(Date.now() + 140 * 60_000);
    const body = {
      title: `Encontro SI ${RUN}`,
      description: 'Encontro da identidade compartilhada.',
      // FRONT-PENDENCIAS category capacity: ONE seat, which S's lab RSVP takes (the guard counts the
      // lab event's own confirmations; S's demo RSVP, in another tenant, never fills it).
      category: 'Workshop',
      capacity: 1,
      format: 'in_person',
      venueName: 'Auditório da sede',
      address: 'Rua das Flores, 100',
      start: { date: localDate(start), time: localTime(start) },
      end: { date: localDate(end), time: localTime(end) },
    };
    const created: string[] = [];
    const eventsOf = async (tenantId: string) =>
      (
        await adminSql<{ id: string }[]>`
          select id::text as id from public.events where tenant_id = ${tenantId}::uuid`
      ).map((row) => row.id);
    const walk = async (host: string) => {
      const seen: string[] = [];
      for (const period of ['upcoming', 'past']) {
        let cursor: string | null = null;
        for (let guard = 0; guard < 40; guard++) {
          const query: string = cursor
            ? `?period=${period}&limit=25&cursor=${encodeURIComponent(cursor)}`
            : `?period=${period}&limit=25`;
          const res = await asS('GET', `/v1/events${query}`, host);
          expect(res.status, host).toBe(200);
          const page = (await res.json()) as { items: { id: string }[]; nextCursor: string | null };
          seen.push(...page.items.map((item) => item.id));
          cursor = page.nextCursor;
          if (cursor === null) break;
        }
      }
      return seen;
    };
    const attendancesOfS = () =>
      adminSql<{ tenant_id: string; event_id: string; status: string }[]>`
        select tenant_id::text, event_id::text, status from public.event_attendances
         where user_id = ${s.userId}::uuid order by tenant_id, event_id`;
    try {
      // D-304: S publishes on the lab host (admin there) and is refused on the demo host (member).
      const refused = await asS('POST', '/v1/events', HOSTS.demo, body);
      expect(refused.status).toBe(403);
      const published = await asS('POST', '/v1/events', HOSTS.lab, body);
      expect(published.status).toBe(201);
      const labEvent = ((await published.json()) as { id: string }).id;
      created.push(labEvent);
      const [labRow] = await adminSql<{ tenant_id: string }[]>`
        select tenant_id::text from public.events where id = ${labEvent}::uuid`;
      expect(labRow?.tenant_id).toBe(tenantIds.lab);
      const summary = await asS('GET', `/v1/events/${labEvent}/attendance/summary`, HOSTS.lab);
      expect(summary.status).toBe(200);
      const labCode = ((await summary.json()) as { checkinCode: string | null }).checkinCode ?? '';
      expect(labCode).not.toBe('');
      const [demoUpcoming] = await adminSql<{ id: string }[]>`
        select id::text from public.events
         where tenant_id = ${tenantIds.demo}::uuid and status = 'active' and starts_at > now()
         order by starts_at limit 1`;
      const demoEvent = demoUpcoming?.id ?? '';
      expect(demoEvent).not.toBe('');

      // ── Lists: each host walks its own events and never the other's ───────────────────────────
      const demoSeen = await walk(HOSTS.demo);
      const labSeen = await walk(HOSTS.lab);
      expect(demoSeen).toContain(demoEvent);
      expect(labSeen).toContain(labEvent);
      for (const id of await eventsOf(tenantIds.lab)) expect(demoSeen).not.toContain(id);
      for (const id of await eventsOf(tenantIds.demo)) expect(labSeen).not.toContain(id);

      // ── Detail: the other tenant's event is the unknown 404 of the host ──────────────────────
      for (const [host, own, other] of [
        [HOSTS.demo, demoEvent, labEvent],
        [HOSTS.lab, labEvent, demoEvent],
      ] as const) {
        expect((await asS('GET', `/v1/events/${own}`, host)).status, host).toBe(200);
        const unknown = await expectBareNotFound(
          await asS('GET', `/v1/events/${crypto.randomUUID()}`, host),
          `${host} unknown event`,
        );
        const foreign = await expectBareNotFound(
          await asS('GET', `/v1/events/${other}`, host),
          `${host} foreign event`,
        );
        expect(sansRequestId(foreign)).toEqual(sansRequestId(unknown));
        expect(foreign).not.toContain(labCode);
      }

      // ── RSVP: the answer lands in the host's tenant; the other event is a bare 404 ───────────
      await expectBareNotFound(
        await asS('PUT', `/v1/events/${labEvent}/rsvp`, HOSTS.demo, { answer: 'going' }),
        'RSVP to the lab event on the demo host',
      );
      await expectBareNotFound(
        await asS('PUT', `/v1/events/${demoEvent}/rsvp`, HOSTS.lab, { answer: 'going' }),
        'RSVP to the demo event on the lab host',
      );
      expect(await attendancesOfS()).toEqual([]);
      expect(
        (await asS('PUT', `/v1/events/${demoEvent}/rsvp`, HOSTS.demo, { answer: 'going' })).status,
      ).toBe(200);
      expect(
        (await asS('PUT', `/v1/events/${labEvent}/rsvp`, HOSTS.lab, { answer: 'going' })).status,
      ).toBe(200);

      // ── Check-in with the lab's REAL code: refused on the demo host, recorded on the lab host ──
      const attemptsOfS = async () => {
        const [row] = await adminSql<{ n: number }[]>`
          select count(*)::int as n from public.event_checkin_attempts
           where user_id = ${s.userId}::uuid`;
        return row?.n ?? -1;
      };
      const attemptsBefore = await attemptsOfS();
      await expectBareNotFound(
        await asS('POST', `/v1/events/${labEvent}/check-in`, HOSTS.demo, { code: labCode }),
        'check-in to the lab event on the demo host',
      );
      expect(await attemptsOfS()).toBe(attemptsBefore);
      const checkedIn = await asS('POST', `/v1/events/${labEvent}/check-in`, HOSTS.lab, {
        code: labCode,
      });
      expect(checkedIn.status).toBe(200);

      const sortedRows = [
        { tenant_id: tenantIds.demo, event_id: demoEvent, status: 'going' },
        { tenant_id: tenantIds.lab, event_id: labEvent, status: 'checked_in' },
      ].sort((a, b) => (a.tenant_id < b.tenant_id ? -1 : a.tenant_id > b.tenant_id ? 1 : 0));
      expect(await attendancesOfS()).toEqual(sortedRows);

      // Event photos (FRONT-PENDENCIAS): the gallery of the other tenant's event is the unknown 404.
      expect((await asS('GET', `/v1/events/${labEvent}/photos`, HOSTS.lab)).status).toBe(200);
      const unknownGallery = await expectBareNotFound(
        await asS('GET', `/v1/events/${crypto.randomUUID()}/photos`, HOSTS.demo),
        'demo host, unknown gallery',
      );
      const foreignGallery = await expectBareNotFound(
        await asS('GET', `/v1/events/${labEvent}/photos`, HOSTS.demo),
        'demo host, the lab gallery',
      );
      expect(sansRequestId(foreignGallery)).toEqual(sansRequestId(unknownGallery));
    } finally {
      await adminSql`delete from public.event_attendances where user_id = ${s.userId}::uuid`;
      await adminSql`delete from public.event_checkin_attempts where user_id = ${s.userId}::uuid`;
      if (created.length > 0) {
        await adminSql`delete from public.notifications where subject_id = any(${created}::uuid[])`;
        await adminSql`delete from public.events where id = any(${created}::uuid[])`;
      }
      await closeJobsSince(since, [tenantIds.demo, tenantIds.lab]);
    }
  });

  it("notifications: S's lab notification never reaches the demo host, marking it read there changes nothing, and the reverse holds (07-01)", async () => {
    const subject = '0b181000-0000-4000-8000-0000000000aa';
    const dedupe = `isolation.si:${RUN}`;
    const rows = await adminSql<{ id: string; tenant_id: string }[]>`
      insert into public.notifications (tenant_id, user_id, kind, dedupe_key, subject_type, subject_id)
      values (${tenantIds.demo}::uuid, ${s.userId}::uuid, 'feed.post', ${dedupe}, 'post', ${subject}::uuid),
             (${tenantIds.lab}::uuid, ${s.userId}::uuid, 'feed.post', ${dedupe}, 'post', ${subject}::uuid)
      returning id::text as id, tenant_id::text as tenant_id`;
    const demoRow = rows.find((row) => row.tenant_id === tenantIds.demo)?.id ?? '';
    const labRow = rows.find((row) => row.tenant_id === tenantIds.lab)?.id ?? '';
    const readAt = async (id: string) => {
      const [row] = await adminSql<{ read_at: string | null }[]>`
        select read_at::text from public.notifications where id = ${id}::uuid`;
      return row?.read_at ?? null;
    };
    const walk = async (host: string) => {
      const seen: string[] = [];
      for (const section of ['unread', 'read'] as const) {
        let cursor: string | null = null;
        for (let guard = 0; guard < 50; guard++) {
          const query: string = cursor
            ? `?section=${section}&limit=20&cursor=${encodeURIComponent(cursor)}`
            : `?section=${section}&limit=20`;
          const res = await asS('GET', `/v1/notifications${query}`, host);
          expect(res.status, host).toBe(200);
          const page = (await res.json()) as { items: { id: string }[]; nextCursor: string | null };
          seen.push(...page.items.map((item) => item.id));
          cursor = page.nextCursor;
          if (cursor === null) break;
        }
      }
      return seen;
    };
    const unreadInDb = async (tenantId: string) => {
      const [row] = await adminSql<{ n: number }[]>`
        select count(*)::int as n from public.notifications
         where tenant_id = ${tenantId}::uuid and user_id = ${s.userId}::uuid and read_at is null`;
      return row?.n ?? -1;
    };
    try {
      const demoSeen = await walk(HOSTS.demo);
      const labSeen = await walk(HOSTS.lab);
      expect(demoSeen).toContain(demoRow);
      expect(demoSeen).not.toContain(labRow);
      expect(labSeen).toContain(labRow);
      expect(labSeen).not.toContain(demoRow);

      // The counters of each host count that tenant's rows only.
      for (const [host, tenantId] of [
        [HOSTS.demo, tenantIds.demo],
        [HOSTS.lab, tenantIds.lab],
      ] as const) {
        const counters = await asS('GET', '/v1/me/counters', host);
        expect(counters.status, host).toBe(200);
        expect(
          ((await counters.json()) as { unreadNotifications: number }).unreadNotifications,
          host,
        ).toBe(await unreadInDb(tenantId));
      }

      // Marking the lab row read on the demo host: the bare 404, and the lab row stays unread.
      const unknown = await expectBareNotFound(
        await asS('POST', `/v1/notifications/${crypto.randomUUID()}/read`, HOSTS.demo),
        'demo host, unknown notification',
      );
      const foreign = await expectBareNotFound(
        await asS('POST', `/v1/notifications/${labRow}/read`, HOSTS.demo),
        'demo host, the lab notification',
      );
      expect(sansRequestId(foreign)).toEqual(sansRequestId(unknown));
      expect(await readAt(labRow)).toBeNull();
      // read-all on the demo host reads the demo row and never the lab one.
      expect((await asS('POST', '/v1/notifications/read-all', HOSTS.demo)).status).toBe(204);
      expect(await readAt(demoRow)).not.toBeNull();
      expect(await readAt(labRow)).toBeNull();
      // Positive control: on its own host the lab row reads.
      expect((await asS('POST', `/v1/notifications/${labRow}/read`, HOSTS.lab)).status).toBe(204);
      expect(await readAt(labRow)).not.toBeNull();
    } finally {
      await adminSql`delete from public.notifications where id = any(${[demoRow, labRow]}::uuid[])`;
    }
  });

  it("chat: S's support thread on the demo host is invisible on the lab host, where S is staff, and a lab thread never reaches the demo host (07-08)", async () => {
    const labConversation = '0b181000-0000-4000-8000-000000000c01';
    const labMember = await userIdOf('member@rede-lab.local');
    const demoSupport = await signInAs('support@rede-demo.local', SEED_PASSWORD);
    let demoConversation = '';
    const walkInbox = async (token: string, host: string) => {
      const seen: string[] = [];
      let cursor: string | null = null;
      for (let guard = 0; guard < 200; guard++) {
        const query: string = cursor
          ? `?limit=20&cursor=${encodeURIComponent(cursor)}`
          : '?limit=20';
        const res = await send('GET', `/v1/chat/inbox${query}`, token, host);
        expect(res.status, host).toBe(200);
        const page = (await res.json()) as {
          items: { conversationId: string }[];
          nextCursor: string | null;
        };
        seen.push(...page.items.map((item) => item.conversationId));
        cursor = page.nextCursor;
        if (cursor === null) break;
      }
      return seen;
    };
    const messagesIn = async (id: string) => {
      const [row] = await adminSql<{ n: number }[]>`
        select count(*)::int as n from public.chat_messages where conversation_id = ${id}::uuid`;
      return row?.n ?? -1;
    };
    try {
      await adminSql`
        insert into public.chat_conversations (id, tenant_id, kind, created_by_user_id)
        values (${labConversation}::uuid, ${tenantIds.lab}::uuid, 'support', ${labMember}::uuid)`;
      await adminSql`
        insert into public.chat_participants (conversation_id, tenant_id, user_id, role)
        values (${labConversation}::uuid, ${tenantIds.lab}::uuid, ${labMember}::uuid, 'member')`;
      await adminSql`
        insert into public.chat_messages (tenant_id, conversation_id, author_user_id, author_side, body)
        values (${tenantIds.lab}::uuid, ${labConversation}::uuid, ${labMember}::uuid, 'member',
                'Oi, preciso de ajuda com meu cadastro.')`;

      // On the demo host S is a member: it opens its own support thread there (in rede-demo).
      const sent = await asS('POST', '/v1/chat/support/messages', HOSTS.demo, {
        body: 'Oi, preciso de ajuda com meu cadastro.',
      });
      expect(sent.status).toBe(201);
      demoConversation = ((await sent.json()) as { conversationId: string }).conversationId;
      const [created] = await adminSql<{ tenant_id: string }[]>`
        select tenant_id::text from public.chat_conversations where id = ${demoConversation}::uuid`;
      expect(created?.tenant_id).toBe(tenantIds.demo);
      // D-304: a member has no inbox on the demo host.
      expect((await asS('GET', '/v1/chat/inbox', HOSTS.demo)).status).toBe(403);

      // On the lab host S is staff: the lab inbox lists the lab thread and never S's demo thread.
      const labInbox = await walkInbox(s.token, HOSTS.lab);
      expect(labInbox).toContain(labConversation);
      expect(labInbox).not.toContain(demoConversation);
      // The demo staff inbox lists S's demo thread and never the lab one.
      const demoInbox = await walkInbox(demoSupport, HOSTS.demo);
      expect(demoInbox).toContain(demoConversation);
      expect(demoInbox).not.toContain(labConversation);

      // S's demo thread through S's lab (staff) lane: the unknown 404 every time, nothing written.
      const before = await messagesIn(demoConversation);
      for (const [label, method, path, payload] of [
        ['detail', 'GET', (id: string) => `/v1/chat/conversations/${id}`, undefined],
        ['messages', 'GET', (id: string) => `/v1/chat/conversations/${id}/messages`, undefined],
        [
          'staff reply',
          'POST',
          (id: string) => `/v1/chat/conversations/${id}/messages`,
          { body: 'Olá! Já vamos te ajudar.' },
        ],
        ['read', 'POST', (id: string) => `/v1/chat/conversations/${id}/read`, { seq: 1 }],
      ] as const) {
        const unknown = await expectBareNotFound(
          await asS(method, path(crypto.randomUUID()), HOSTS.lab, payload),
          `lab host ${label} (unknown)`,
        );
        const foreign = await expectBareNotFound(
          await asS(method, path(demoConversation), HOSTS.lab, payload),
          `lab host ${label} (S's demo thread)`,
        );
        expect(sansRequestId(foreign), label).toEqual(sansRequestId(unknown));
      }
      expect(await messagesIn(demoConversation)).toBe(before);
      // …while the lab thread opens and takes the staff reply on the lab host (positive control).
      expect(
        (await asS('GET', `/v1/chat/conversations/${labConversation}`, HOSTS.lab)).status,
      ).toBe(200);
      expect(
        (
          await asS('POST', `/v1/chat/conversations/${labConversation}/messages`, HOSTS.lab, {
            body: 'Olá! Já vamos te ajudar.',
          })
        ).status,
      ).toBe(201);
      // The lab thread on the demo host is the bare 404; S's own demo thread opens there.
      await expectBareNotFound(
        await asS('GET', `/v1/chat/conversations/${labConversation}`, HOSTS.demo),
        'demo host, the lab thread',
      );
      expect(
        (await asS('GET', `/v1/chat/conversations/${demoConversation}`, HOSTS.demo)).status,
      ).toBe(200);
      // The member-side support read of the lab host never names S's demo thread.
      const labSupport = await asS('GET', '/v1/chat/support', HOSTS.lab);
      expect(await labSupport.text()).not.toContain(demoConversation);
    } finally {
      await adminSql`delete from public.chat_conversations where id = ${labConversation}::uuid`;
      if (demoConversation) {
        await adminSql`delete from public.chat_conversations where id = ${demoConversation}::uuid`;
      }
    }
  });

  it("members directory and the D-309 admin view: rede-lab sees S as 'S no Lab' only, and searching rede-lab for 'S em Demo' finds nothing (03-03, ADMIN-02)", async () => {
    const directory = async (token: string, host: string, q?: string) => {
      const seen: { membershipId: string; displayName: string }[] = [];
      let cursor: string | null = null;
      for (let guard = 0; guard < 100; guard++) {
        const params = new URLSearchParams({ limit: '50' });
        if (q) params.set('q', q);
        if (cursor) params.set('cursor', cursor);
        const res = await send('GET', `/v1/members?${params.toString()}`, token, host);
        expect(res.status, host).toBe(200);
        const page = (await res.json()) as {
          items: { membershipId: string; displayName: string }[];
          nextCursor?: string | null;
        };
        seen.push(...page.items);
        cursor = page.nextCursor ?? null;
        if (cursor === null) break;
      }
      return seen;
    };
    const adminList = async (token: string, host: string, q: string) => {
      const res = await send(
        'GET',
        `/v1/admin/members?limit=50&q=${encodeURIComponent(q)}`,
        token,
        host,
      );
      expect(res.status, host).toBe(200);
      const text = await res.text();
      return {
        text,
        items: (
          JSON.parse(text) as {
            items: { membershipId: string; displayName: string | null; role: string }[];
          }
        ).items,
      };
    };

    // ── The member directory (PROF-02). It browses `member` rows only (D-47), so S, the lab's
    // ADMIN, is not browsable on the lab host and IS listed on the demo host, where S is a member. ──
    for (const token of [s.token, tokens.labAdmin]) {
      const all = await directory(token, HOSTS.lab);
      const ids = all.map((item) => item.membershipId);
      // Positive control: the seeded lab member is listed on the lab host.
      expect(ids).toContain(membershipIds.lab);
      expect(ids).not.toContain(s.demoMembership);
      expect(ids).not.toContain(s.labMembership);
      expect(all.map((item) => item.displayName)).not.toContain(S_DEMO_NAME);
      // Searching rede-lab for S's demo name finds nothing at all.
      const byDemoName = await directory(token, HOSTS.lab, S_DEMO_NAME);
      expect(byDemoName.map((item) => item.membershipId)).not.toContain(s.demoMembership);
      expect(byDemoName.map((item) => item.displayName)).not.toContain(S_DEMO_NAME);
    }
    // On the demo host S and the seeded demo member are `member`, and the directory is staff-only
    // (pendencias item 7): the SAME identity that lists on the lab host is refused here, because the
    // role is the membership of record on the host, never a claim the session carries across.
    for (const token of [s.token, tokens.demoMember]) {
      const refused = await send('GET', '/v1/members?limit=50', token, HOSTS.demo);
      expect(refused.status, HOSTS.demo).toBe(403);
      expect(await code(refused)).toBe('FORBIDDEN');
    }
    // …and the reverse on the demo host, read by the demo admin.
    for (const token of [tokens.demoAdmin]) {
      const all = await directory(token, HOSTS.demo);
      const ids = all.map((item) => item.membershipId);
      expect(ids).toContain(s.demoMembership);
      expect(all.find((item) => item.membershipId === s.demoMembership)?.displayName).toBe(
        S_DEMO_NAME,
      );
      expect(ids).not.toContain(s.labMembership);
      expect(all.map((item) => item.displayName)).not.toContain(S_LAB_NAME);
      expect(
        (await directory(token, HOSTS.demo, S_DEMO_NAME)).map((i) => i.membershipId),
      ).toContain(s.demoMembership);
      const byLabName = await directory(token, HOSTS.demo, S_LAB_NAME);
      expect(byLabName.map((item) => item.displayName)).not.toContain(S_LAB_NAME);
    }

    // ── The profile route: the other tenant's membership id is the unknown 404 ─────────────────
    for (const [host, own, other] of [
      [HOSTS.lab, s.labMembership, s.demoMembership],
      [HOSTS.demo, s.demoMembership, s.labMembership],
    ] as const) {
      const ownProfile = await send('GET', `/v1/members/${own}`, s.token, host);
      expect(ownProfile.status, host).toBe(200);
      expect(((await ownProfile.json()) as { displayName: string }).displayName).toBe(
        host === HOSTS.lab ? S_LAB_NAME : S_DEMO_NAME,
      );
      const unknown = await expectBareNotFound(
        await send('GET', `/v1/members/${crypto.randomUUID()}`, s.token, host),
        `${host} unknown member`,
      );
      const foreign = await expectBareNotFound(
        await send('GET', `/v1/members/${other}`, s.token, host),
        `${host} S's other membership`,
      );
      expect(sansRequestId(foreign)).toEqual(sansRequestId(unknown));
    }

    // ── D-309, ADMIN-02: the seeded lab admin's member list ─────────────────────────────────────
    // The e-mail is the ONE value both memberships share: the lab admin finds exactly the lab one.
    const byEmail = await adminList(tokens.labAdmin, HOSTS.lab, s.email);
    expect(byEmail.items).toEqual([
      expect.objectContaining({
        membershipId: s.labMembership,
        displayName: S_LAB_NAME,
        role: 'admin_tenant',
      }),
    ]);
    // (Not the slug 'rede-demo': the fixture's e-mail domain is `@rede-demo.local`, and the e-mail is
    // the identity's own, shared by design. The ids and the name are what would be the leak.)
    for (const needle of [s.demoMembership, S_DEMO_NAME, tenantIds.demo, 'Rede Demo']) {
      expect(byEmail.text).not.toContain(needle);
    }
    const byDemoName = await adminList(tokens.labAdmin, HOSTS.lab, S_DEMO_NAME);
    expect(byDemoName.items.map((item) => item.membershipId)).not.toContain(s.labMembership);
    expect(byDemoName.text).not.toContain(S_DEMO_NAME);
    // …and the demo admin finds exactly the demo one, as a member named 'S em Demo'.
    const demoByEmail = await adminList(tokens.demoAdmin, HOSTS.demo, s.email);
    expect(demoByEmail.items).toEqual([
      expect.objectContaining({
        membershipId: s.demoMembership,
        displayName: S_DEMO_NAME,
        role: 'member',
      }),
    ]);
    for (const needle of [s.labMembership, S_LAB_NAME, tenantIds.lab, 'rede-lab', 'Rede Lab']) {
      expect(demoByEmail.text).not.toContain(needle);
    }
  });

  it('profile: GET /v1/me/profile answers the host membership and its name, and an edit on the lab host leaves the demo profile untouched (D-310)', async () => {
    const profile = async (host: string) => {
      const res = await asS('GET', '/v1/me/profile', host);
      expect(res.status, host).toBe(200);
      return (await res.json()) as {
        membershipId: string;
        displayName: string;
        bio: string | null;
      };
    };
    const demoBefore = await profile(HOSTS.demo);
    expect(demoBefore.membershipId).toBe(s.demoMembership);
    expect(demoBefore.displayName).toBe(S_DEMO_NAME);
    const labBefore = await profile(HOSTS.lab);
    expect(labBefore.membershipId).toBe(s.labMembership);
    expect(labBefore.displayName).toBe(S_LAB_NAME);

    const bio = `Bio do Lab ${RUN}`;
    expect((await asS('PATCH', '/v1/me/profile', HOSTS.lab, { bio })).status).toBe(200);
    expect((await profile(HOSTS.lab)).bio).toBe(bio);
    expect(await profile(HOSTS.demo)).toEqual(demoBefore);
  });

  it("media: S's demo avatar and video are the unknown 404 through every media route of the lab host, and the lab video likewise on the demo host (03-08)", async () => {
    const avatar = await uploadAvatar(s.token, { host: HOSTS.demo });
    const demoVideo = await seedVideo(tenantIds.demo, s.email, 'video-da-si.mp4');
    try {
      const [row] = await adminSql<{ tenant_id: string; owner_user_id: string }[]>`
        select tenant_id::text, owner_user_id::text from public.media_assets where id = ${avatar}::uuid`;
      expect(row).toEqual({ tenant_id: tenantIds.demo, owner_user_id: s.userId });

      const variant = (assetId: string, host: string) =>
        api.request(`/v1/media/${assetId}/w320`, {
          headers: { authorization: `Bearer ${s.token}`, [TENANT_HOST_HEADER]: host },
          redirect: 'manual',
        });
      // Positive control: on the demo host the avatar's signed URL is minted under the demo prefix.
      const own = await variant(avatar, HOSTS.demo);
      expect(own.status).toBe(302);
      expect(own.headers.get('location')).toContain(`${tenantIds.demo}/media/${avatar}/w320.webp`);
      // On the lab host: the unknown-id 404 with no Location, no URL ever minted.
      const unknown = await variant(crypto.randomUUID(), HOSTS.lab);
      const foreign = await variant(avatar, HOSTS.lab);
      expect(foreign.status).toBe(404);
      expect(foreign.headers.get('location')).toBeNull();
      expect(sansRequestId(await foreign.text())).toEqual(sansRequestId(await unknown.text()));

      // Complete and delete from the lab host: the 404, and the demo row stays ready.
      expect((await asS('POST', `/v1/media/uploads/${avatar}/complete`, HOSTS.lab)).status).toBe(
        404,
      );
      expect((await asS('DELETE', `/v1/media/${avatar}`, HOSTS.lab)).status).toBe(404);
      const [still] = await adminSql<{ status: string }[]>`
        select status from public.media_assets where id = ${avatar}::uuid`;
      expect(still?.status).toBe('ready');

      // Playback: each video plays on its own host only.
      for (const [host, ownVideo, otherVideo] of [
        [HOSTS.demo, demoVideo, assets.labVideo],
        [HOSTS.lab, assets.labVideo, demoVideo],
      ] as const) {
        const ownPlayback = await asS('GET', `/v1/media/${ownVideo}/playback`, host);
        expect(ownPlayback.status, host).toBe(200);
        const unknownPlayback = await asS('GET', `/v1/media/${crypto.randomUUID()}/playback`, host);
        const foreignPlayback = await asS('GET', `/v1/media/${otherVideo}/playback`, host);
        expect(foreignPlayback.status, host).toBe(404);
        const raw = await foreignPlayback.text();
        expect(sansRequestId(raw)).toEqual(sansRequestId(await unknownPlayback.text()));
        expect(raw).not.toContain('tokens');
        expect(raw).not.toContain('playbackId');
      }
    } finally {
      await removeMediaObjects(tenantIds.demo, avatar);
    }
  });

  it("admin members (Phase 8): on the lab host S administers rede-lab only, S's demo membership is the unknown 404 there, and a lab block leaves S's demo access intact (D-304, D-309)", async () => {
    const membershipRow = async (id: string) => {
      const [row] = await adminSql<{ row: unknown }[]>`
        select to_jsonb(m) as row from public.memberships m where m.id = ${id}::uuid`;
      return row?.row;
    };
    const demoBefore = await membershipRow(s.demoMembership);
    const seededDemoBefore = await membershipRow(membershipIds.demo);
    const calls = (id: string) =>
      [
        ['read', 'GET', `/v1/admin/members/${id}`, undefined],
        ['block', 'POST', `/v1/admin/members/${id}/block`, { reason: 'Isolamento 08.1-07' }],
        ['unblock', 'POST', `/v1/admin/members/${id}/unblock`, {}],
        ['role', 'PUT', `/v1/admin/members/${id}/role`, { role: 'support_tenant' }],
      ] as const;
    const unknownCalls = calls(crypto.randomUUID());
    for (const target of [s.demoMembership, membershipIds.demo]) {
      for (const [index, [label, method, path, body]] of calls(target).entries()) {
        const unknown = unknownCalls[index];
        if (!unknown) throw new Error('call table out of step');
        const unknownText = await expectBareNotFound(
          await asS(unknown[1], unknown[2], HOSTS.lab, unknown[3]),
          `${label} (unknown)`,
        );
        const foreignText = await expectBareNotFound(
          await asS(method, path, HOSTS.lab, body),
          `${label} (a demo membership)`,
        );
        expect(sansRequestId(foreignText), label).toEqual(sansRequestId(unknownText));
      }
    }
    expect(await membershipRow(s.demoMembership)).toEqual(demoBefore);
    expect(await membershipRow(membershipIds.demo)).toEqual(seededDemoBefore);

    // The lab list: S is listed as the viewer, never one demo membership.
    const listed: { membershipId: string; isViewer: boolean }[] = [];
    let cursor: string | null = null;
    for (let guard = 0; guard < 100; guard++) {
      const query: string = cursor ? `?limit=50&cursor=${encodeURIComponent(cursor)}` : '?limit=50';
      const res = await asS('GET', `/v1/admin/members${query}`, HOSTS.lab);
      expect(res.status).toBe(200);
      const page = (await res.json()) as {
        items: { membershipId: string; isViewer: boolean }[];
        nextCursor: string | null;
      };
      listed.push(...page.items);
      cursor = page.nextCursor;
      if (cursor === null) break;
    }
    expect(listed.find((item) => item.membershipId === s.labMembership)?.isViewer).toBe(true);
    expect(listed.map((item) => item.membershipId)).toContain(membershipIds.lab);
    const demoMemberships = await adminSql<{ id: string }[]>`
      select id::text as id from public.memberships where tenant_id = ${tenantIds.demo}::uuid`;
    for (const row of demoMemberships) {
      expect(listed.map((item) => item.membershipId)).not.toContain(row.id);
    }
    // Positive control: S reads a lab membership on the lab host.
    expect((await asS('GET', `/v1/admin/members/${membershipIds.lab}`, HOSTS.lab)).status).toBe(
      200,
    );

    // D-304: on the demo host S is a member, so the admin lane refuses it outright.
    expect((await asS('GET', '/v1/admin/members', HOSTS.demo)).status).toBe(403);
    expect(
      (await asS('POST', `/v1/admin/members/${membershipIds.demo}/block`, HOSTS.demo, {})).status,
    ).toBe(403);
    expect(await membershipRow(membershipIds.demo)).toEqual(seededDemoBefore);

    // A block of S by the lab's own admin is felt on the lab host only.
    try {
      const blocked = await send(
        'POST',
        `/v1/admin/members/${s.labMembership}/block`,
        tokens.labAdmin,
        HOSTS.lab,
        { reason: 'Isolamento 08.1-07' },
      );
      expect(blocked.status).toBe(200);
      const labBoot = await asS('GET', '/v1/me/bootstrap', HOSTS.lab);
      expect(labBoot.status).toBe(403);
      expect(await code(labBoot)).toBe('MEMBERSHIP_BLOCKED');
      const demoBoot = await asS('GET', '/v1/me/bootstrap', HOSTS.demo);
      expect(demoBoot.status).toBe(200);
      expect(
        ((await demoBoot.json()) as { membership: { role: string; status: string } }).membership,
      ).toMatchObject({ role: 'member', status: 'active' });
      expect(await membershipRow(s.demoMembership)).toEqual(demoBefore);
    } finally {
      const unblocked = await send(
        'POST',
        `/v1/admin/members/${s.labMembership}/unblock`,
        tokens.labAdmin,
        HOSTS.lab,
        {},
      );
      expect(unblocked.status).toBe(200);
    }
    expect((await asS('GET', '/v1/me/bootstrap', HOSTS.lab)).status).toBe(200);
  });

  it('moderation (Phase 8): S moderating on the lab host never removes a demo comment nor sees a demo log row, and the demo host refuses S the moderation lane', async () => {
    const since = await dbNow();
    const labMember = await userIdOf('member@rede-lab.local');
    const demoMember = await userIdOf('member@rede-demo.local');
    const commentIds: string[] = [];
    const storyIds: string[] = [];
    const deletedAt = async (id: string) => {
      const [row] = await adminSql<{ deleted_at: string | null }[]>`
        select deleted_at::text from public.feed_comments where id = ${id}::uuid`;
      return row?.deleted_at ?? null;
    };
    try {
      const demoComment = await seedComment(tenantIds.demo, { postId: postIds.demo }, demoMember);
      const labComment = await seedComment(tenantIds.lab, { postId: postIds.lab }, labMember);
      const demoStory = await seedLiveStory(tenantIds.demo, 'admin@rede-demo.local');
      const labStory = await seedLiveStory(tenantIds.lab, 'admin@rede-lab.local');
      storyIds.push(demoStory, labStory);
      const demoStoryComment = await seedComment(
        tenantIds.demo,
        { storyId: demoStory },
        demoMember,
      );
      const labStoryComment = await seedComment(tenantIds.lab, { storyId: labStory }, labMember);
      commentIds.push(demoComment, labComment, demoStoryComment, labStoryComment);

      // The demo comments through S's lab (moderator) lane: the unknown 404, still live.
      const unknownFeed = await expectBareNotFound(
        await asS('DELETE', `/v1/feed/comments/${crypto.randomUUID()}`, HOSTS.lab),
        'lab host, unknown comment',
      );
      const foreignFeed = await expectBareNotFound(
        await asS('DELETE', `/v1/feed/comments/${demoComment}`, HOSTS.lab),
        'lab host, the demo comment',
      );
      expect(sansRequestId(foreignFeed)).toEqual(sansRequestId(unknownFeed));
      const unknownStory = await expectBareNotFound(
        await asS('DELETE', `/v1/stories/${labStory}/comments/${crypto.randomUUID()}`, HOSTS.lab),
        'lab host, unknown story comment',
      );
      for (const path of [
        `/v1/stories/${demoStory}/comments/${demoStoryComment}`,
        `/v1/stories/${labStory}/comments/${demoStoryComment}`,
      ]) {
        const text = await expectBareNotFound(await asS('DELETE', path, HOSTS.lab), path);
        expect(sansRequestId(text)).toEqual(sansRequestId(unknownStory));
      }
      expect(await deletedAt(demoComment)).toBeNull();
      expect(await deletedAt(demoStoryComment)).toBeNull();

      // D-304: on the demo host S is a member and cannot moderate another member's comment.
      const memberRemoval = await asS('DELETE', `/v1/feed/comments/${demoComment}`, HOSTS.demo);
      expect([403, 404]).toContain(memberRemoval.status);
      expect(await deletedAt(demoComment)).toBeNull();
      expect((await asS('GET', '/v1/admin/moderation-log', HOSTS.demo)).status).toBe(403);

      // Positive control: S removes the lab comments on the lab host.
      expect((await asS('DELETE', `/v1/feed/comments/${labComment}`, HOSTS.lab)).status).toBe(200);
      expect(
        (await asS('DELETE', `/v1/stories/${labStory}/comments/${labStoryComment}`, HOSTS.lab))
          .status,
      ).toBe(204);
      expect(await deletedAt(labComment)).not.toBeNull();
      expect(await deletedAt(labStoryComment)).not.toBeNull();

      // The lab log lists S's two removals and never a demo row.
      const logged: string[] = [];
      let cursor: string | null = null;
      for (let guard = 0; guard < 200; guard++) {
        const query: string = cursor
          ? `?limit=50&cursor=${encodeURIComponent(cursor)}`
          : '?limit=50';
        const res = await asS('GET', `/v1/admin/moderation-log${query}`, HOSTS.lab);
        expect(res.status).toBe(200);
        const page = (await res.json()) as { items: { id: string }[]; nextCursor: string | null };
        logged.push(...page.items.map((item) => item.id));
        cursor = page.nextCursor;
        if (cursor === null) break;
      }
      const written = await adminSql<{ id: string; tenant_id: string }[]>`
        select id::text, tenant_id::text from public.moderation_log
         where actor_membership_id = ${s.labMembership}::uuid and created_at >= ${since}`;
      expect(written).toHaveLength(2);
      for (const row of written) {
        expect(row.tenant_id).toBe(tenantIds.lab);
        expect(logged).toContain(row.id);
      }
      const demoLog = await adminSql<{ id: string }[]>`
        select id::text from public.moderation_log where tenant_id = ${tenantIds.demo}::uuid`;
      for (const row of demoLog) expect(logged).not.toContain(row.id);
    } finally {
      if (commentIds.length > 0) {
        await adminSql`delete from public.feed_comments where id = any(${commentIds}::uuid[])`;
      }
      if (storyIds.length > 0) {
        await adminSql`delete from public.stories where id = any(${storyIds}::uuid[])`;
      }
    }
  });

  it("tenant settings and community order (Phase 8): rules and the name saved on S's lab host move rede-lab only, a demo community is refused in the lab order, and the demo host refuses S every setting", async () => {
    type Settings = {
      display_name: string;
      branding: Record<string, unknown>;
      rules_text: string;
      rules_version: number;
    };
    const settingsOf = async (tenantId: string): Promise<Settings> => {
      const [row] = await adminSql<Settings[]>`
        select display_name, branding, rules_text, rules_version
          from public.tenants where id = ${tenantId}::uuid`;
      if (!row) throw new Error(`tenant ${tenantId} not found`);
      return row;
    };
    const demoBefore = await settingsOf(tenantIds.demo);
    const labBefore = await settingsOf(tenantIds.lab);
    const labPositions = await adminSql<{ id: string; position: number }[]>`
      select id::text, position from public.communities where tenant_id = ${tenantIds.lab}::uuid`;
    try {
      // ── The demo host: S is a member, every admin setting is refused and nothing moves ────────
      for (const [method, path, body] of [
        ['GET', '/v1/admin/branding', undefined],
        ['GET', '/v1/admin/rules', undefined],
        ['PUT', '/v1/admin/rules', { rulesText: 'Invadido.' }],
        ['PATCH', '/v1/admin/tenant', { displayName: 'Invadido' }],
        ['PUT', '/v1/admin/branding/colors', { primary: '#b91c1c', secondary: '#fca5a5' }],
      ] as const) {
        expect((await asS(method, path, HOSTS.demo, body)).status, `${method} ${path}`).toBe(403);
      }
      expect(await settingsOf(tenantIds.demo)).toEqual(demoBefore);

      // ── The lab host: S is the admin; reads name rede-lab, writes move rede-lab only ─────────
      const brand = await asS('GET', '/v1/admin/branding', HOSTS.lab);
      expect(brand.status).toBe(200);
      const brandText = await brand.text();
      expect(
        (JSON.parse(brandText) as { tenant: { displayName: string } }).tenant.displayName,
      ).toBe(labBefore.display_name);
      for (const needle of [tenantIds.demo, demoBefore.display_name]) {
        expect(brandText).not.toContain(needle);
      }
      const rules = await asS('GET', '/v1/admin/rules', HOSTS.lab);
      expect(await rules.json()).toEqual({
        rulesText: labBefore.rules_text,
        rulesVersion: labBefore.rules_version,
      });
      const saved = await asS('PUT', '/v1/admin/rules', HOSTS.lab, {
        rulesText: `${labBefore.rules_text}\n\nIdentidade compartilhada 08.1-07.`,
      });
      expect(saved.status).toBe(200);
      expect(((await saved.json()) as { rulesVersion: number }).rulesVersion).toBe(
        labBefore.rules_version + 1,
      );
      const renamed = await asS('PATCH', '/v1/admin/tenant', HOSTS.lab, {
        displayName: 'Rede Lab SI',
      });
      expect(renamed.status).toBe(200);
      expect((await settingsOf(tenantIds.lab)).display_name).toBe('Rede Lab SI');
      expect(await settingsOf(tenantIds.demo)).toEqual(demoBefore);

      // ── PUT /v1/communities/order: a demo community in the lab list is the unknown 409 ───────
      const [demoCommunity] = await adminSql<{ id: string }[]>`
        select id::text from public.communities
         where tenant_id = ${tenantIds.demo}::uuid and deleted_at is null and status = 'active'
         limit 1`;
      // 10-10: the order is the ORGANIZATION set (10-06); the seed's member community is not part of it.
      const labActive = (
        await adminSql<{ id: string }[]>`
          select id::text from public.communities
           where tenant_id = ${tenantIds.lab}::uuid and kind = 'organization'
             and deleted_at is null and status = 'active'
           order by position asc, last_activity_at desc, id desc`
      ).map((row) => row.id);
      expect(labActive.length).toBeGreaterThan(0);
      const withDemo = await asS('PUT', '/v1/communities/order', HOSTS.lab, {
        ids: [...labActive.slice(1), demoCommunity?.id],
      });
      const withUnknown = await asS('PUT', '/v1/communities/order', HOSTS.lab, {
        ids: [...labActive.slice(1), crypto.randomUUID()],
      });
      expect(withDemo.status).toBe(409);
      expect(withUnknown.status).toBe(409);
      expect(sansRequestId(await withDemo.text())).toEqual(sansRequestId(await withUnknown.text()));
      const reordered = await asS('PUT', '/v1/communities/order', HOSTS.lab, { ids: labActive });
      expect(reordered.status).toBe(200);
      expect(
        (await asS('PUT', '/v1/communities/order', HOSTS.demo, { ids: [demoCommunity?.id] }))
          .status,
      ).toBe(403);
    } finally {
      await adminSql`
        update public.tenants
           set display_name = ${labBefore.display_name},
               branding = ${adminSql.json(labBefore.branding as never)},
               rules_text = ${labBefore.rules_text},
               rules_version = ${labBefore.rules_version}
         where id = ${tenantIds.lab}::uuid`;
      for (const row of labPositions) {
        await adminSql`update public.communities set position = ${row.position}
                        where id = ${row.id}::uuid`;
      }
    }
  });

  /**
   * 08.2-06 (D-309, STORE-21, SC 8): the store across one identity T that is `member` of rede-demo
   * AND of rede-lab (S above is admin of lab, so it cannot prove "bought in one, nothing in the
   * other"). Each tenant gets the store ON (`withStoreEnabled`), a locked community with the SAME name
   * and the SAME two captions (P70) and a product of the same name and price; lab's communities
   * module is already on for the whole describe (its `beforeAll`, restored in its `afterAll`).
   */
  describe('08.2 store and the shared identity T', () => {
    const ST_PREFIX = 'st82';
    const NAME = `st82-${RUN}`;
    const t = { userId: '', token: '', demoMembership: '', labMembership: '' };
    const ids = {
      demoCommunity: '',
      labCommunity: '',
      demoProduct: '',
      labProduct: '',
      labLoose: '',
      demoPosts: [] as string[],
      labPosts: [] as string[],
    };
    const products: string[] = [];
    let restoreDemo: () => Promise<void> = async () => {};
    let restoreLab: () => Promise<void> = async () => {};

    const asT = (method: string, path: string, host: string, body?: unknown) =>
      send(method, path, t.token, host, body);

    /** A community post seeded as the tenant's admin, at a fixed age (newest last). */
    async function seedCommunityPost(
      tenantId: string,
      communityId: string,
      caption: string,
      age: string,
    ) {
      const [row] = await adminSql<{ id: string }[]>`
        insert into public.feed_posts (tenant_id, author_user_id, caption, community_id, created_at)
        select ${tenantId}::uuid, m.user_id, ${caption}, ${communityId}::uuid, now() - ${age}::interval
          from public.memberships m
         where m.tenant_id = ${tenantId}::uuid and m.role = 'admin_tenant'
         limit 1
        returning id::text as id`;
      if (!row) throw new Error(`could not seed a community post in ${tenantId}`);
      return row.id;
    }

    /** A product through the admin's own route on its own host, and its id. */
    async function createProductAs(
      token: string,
      host: string,
      name: string,
      priceCents: number,
      communityIds: string[],
    ) {
      const res = await send('POST', '/v1/store/products', token, host, {
        name,
        priceCents,
        communityIds,
      });
      expect(res.status).toBe(201);
      const id = ((await res.json()) as { id: string }).id;
      products.push(id);
      return id;
    }

    async function sweepStore(): Promise<void> {
      const named = adminSql`select id from public.store_products where name like ${'st82-%'}`;
      await adminSql`delete from public.store_entitlements where product_id in (${named})`;
      await adminSql`delete from public.store_orders where product_id in (${named})`;
      await adminSql`delete from public.store_products where name like ${'st82-%'}`;
      const communities = adminSql`select id from public.communities where name like ${'st82-%'}`;
      await adminSql`delete from public.feed_posts where community_id in (${communities})`;
      await adminSql`delete from public.communities where name like ${'st82-%'}`;
    }

    beforeAll(async () => {
      await sweepStore();
      await removeIdentitiesByPrefix(ST_PREFIX);
      restoreDemo = await withStoreEnabled('demo');
      restoreLab = await withStoreEnabled('lab');
      const created = await createSharedIdentity({
        prefix: ST_PREFIX,
        memberships: [
          { host: 'demo', role: 'member' },
          { host: 'lab', role: 'member' },
        ],
      });
      t.userId = created.userId;
      t.token = await signInAs(created.email, created.password);
      t.demoMembership = await membershipIdOf(tenantIds.demo, created.email);
      t.labMembership = await membershipIdOf(tenantIds.lab, created.email);

      // Adjacent fixtures (P70): the same community name, the same captions, the same product.
      for (const side of ['demo', 'lab'] as const) {
        const token = side === 'demo' ? tokens.demoAdmin : tokens.labAdmin;
        const res = await send('POST', '/v1/communities', token, HOSTS[side], { name: NAME });
        expect(res.status, `community on ${side}`).toBe(201);
        const communityId = ((await res.json()) as { id: string }).id;
        const tenantId = tenantIds[side];
        const older = await seedCommunityPost(tenantId, communityId, SHARED_TITLE, '2 hours');
        const newer = await seedCommunityPost(tenantId, communityId, SHARED_TITLE, '1 hour');
        const productId = await createProductAs(token, HOSTS[side], NAME, 1990, [communityId]);
        if (side === 'demo') {
          ids.demoCommunity = communityId;
          ids.demoPosts = [newer, older];
          ids.demoProduct = productId;
        } else {
          ids.labCommunity = communityId;
          ids.labPosts = [newer, older];
          ids.labProduct = productId;
        }
      }
      ids.labLoose = await createProductAs(tokens.labAdmin, HOSTS.lab, `${NAME}-avulso`, 500, []);
    });

    afterAll(async () => {
      await sweepStore();
      await removeIdentitiesByPrefix(ST_PREFIX);
      await restoreLab();
      await restoreDemo();
    });

    it('08.2 store: T buys in rede-demo and gains nothing in rede-lab (D-309): owned is empty on the lab host, no lab order or entitlement, the lab community stays sample-only, and no demo id reaches a lab answer', async () => {
      const bought = await asT(
        'POST',
        `/v1/store/products/${ids.demoProduct}/purchase`,
        HOSTS.demo,
        {
          expectedAmountCents: 1990,
        },
      );
      expect(bought.status).toBe(200);
      const [demoLedger] = await adminSql<{ order_id: string; entitlement_id: string }[]>`
        select o.id::text as order_id, e.id::text as entitlement_id
          from public.store_orders o join public.store_entitlements e on e.order_id = o.id
         where o.product_id = ${ids.demoProduct}::uuid and o.user_id = ${t.userId}::uuid`;
      expect(demoLedger).toBeDefined();

      // Positive control on the demo host: owned, and the demo community reads in full.
      const demoOwned = (await (
        await asT('GET', '/v1/store/products?filter=owned', HOSTS.demo)
      ).json()) as { items: { id: string }[] };
      expect(demoOwned.items.map((item) => item.id)).toEqual([ids.demoProduct]);
      const demoFeed = (await (
        await asT('GET', `/v1/feed?communityId=${ids.demoCommunity}`, HOSTS.demo)
      ).json()) as { items: { id: string }[] };
      expect(demoFeed.items.map((item) => item.id)).toEqual(ids.demoPosts);

      // The lab host: every answer, serialised, carries no demo id.
      const leaks = [
        ids.demoProduct,
        ids.demoCommunity,
        demoLedger?.order_id ?? 'x',
        demoLedger?.entitlement_id ?? 'x',
        t.demoMembership,
        ...ids.demoPosts,
      ];
      const labAnswers: Record<string, unknown> = {};
      for (const path of [
        '/v1/store/products?filter=owned',
        '/v1/store/products?filter=all',
        `/v1/store/products/${ids.labProduct}`,
        '/v1/store/community-access',
        `/v1/store/communities/${ids.labCommunity}/access`,
        `/v1/feed?communityId=${ids.labCommunity}`,
        '/v1/feed',
      ]) {
        const res = await asT('GET', path, HOSTS.lab);
        expect(res.status, path).toBe(200);
        const text = await res.text();
        for (const leak of leaks) expect(text, `${path} leaks ${leak}`).not.toContain(leak);
        labAnswers[path] = JSON.parse(text);
      }
      expect(labAnswers['/v1/store/products?filter=owned']).toEqual({
        items: [],
        nextCursor: null,
      });
      expect(labAnswers[`/v1/store/products/${ids.labProduct}`]).toMatchObject({ owned: false });
      expect(labAnswers[`/v1/store/communities/${ids.labCommunity}/access`]).toMatchObject({
        locked: true,
        gated: true,
      });
      const labMap = labAnswers['/v1/store/community-access'] as {
        items: { communityId: string; locked: boolean }[];
      };
      expect(labMap.items.find((item) => item.communityId === ids.labCommunity)?.locked).toBe(true);
      // The lab community answers only its sample: the newest lab post, marked, no cursor.
      const labPage = labAnswers[`/v1/feed?communityId=${ids.labCommunity}`] as {
        items: { id: string; access?: string }[];
        nextCursor: string | null;
      };
      expect(labPage.items.map((item) => [item.id, item.access])).toEqual([
        [ids.labPosts[0], 'sample'],
      ]);
      expect(labPage.nextCursor).toBeNull();
      // The demo product is the bare 404 on the lab host, and T holds nothing in rede-lab.
      const foreign = await asT('GET', `/v1/store/products/${ids.demoProduct}`, HOSTS.lab);
      expect(foreign.status).toBe(404);
      const foreignEnvelope = (await foreign.json()) as Envelope;
      expect(foreignEnvelope.error.code).toBe('NOT_FOUND');
      expect(foreignEnvelope.error).not.toHaveProperty('details');
      const [labLedger] = await adminSql<{ orders: number; entitlements: number }[]>`
        select (select count(*)::int from public.store_orders
                 where tenant_id = ${tenantIds.lab}::uuid and user_id = ${t.userId}::uuid) as orders,
               (select count(*)::int from public.store_entitlements
                 where tenant_id = ${tenantIds.lab}::uuid and user_id = ${t.userId}::uuid) as entitlements`;
      expect(labLedger).toEqual({ orders: 0, entitlements: 0 });
    });

    it("08.2 store: a rede-lab admin granting with T's rede-demo membership id gets the bare 404 and writes nothing; T's rede-lab membership id is granted (T-08.2-06)", async () => {
      const before = await adminSql<{ n: number }[]>`
        select count(*)::int as n from public.store_entitlements where user_id = ${t.userId}::uuid`;
      for (const productId of [ids.labProduct, ids.labLoose]) {
        const res = await send(
          'POST',
          `/v1/store/products/${productId}/grants`,
          tokens.labAdmin,
          HOSTS.lab,
          {
            membershipId: t.demoMembership,
          },
        );
        expect(res.status).toBe(404);
        const envelope = (await res.json()) as Envelope;
        expect(envelope.error.code).toBe('NOT_FOUND');
        expect(envelope.error).not.toHaveProperty('details');
      }
      const after = await adminSql<{ n: number }[]>`
        select count(*)::int as n from public.store_entitlements where user_id = ${t.userId}::uuid`;
      expect(after).toEqual(before);
      // The demo admin cannot grant the demo product to T's LAB membership either.
      const reverse = await send(
        'POST',
        `/v1/store/products/${ids.demoProduct}/grants`,
        tokens.demoAdmin,
        HOSTS.demo,
        { membershipId: t.labMembership },
      );
      expect(reverse.status).toBe(404);
      // Positive control: T's lab membership, on a lab product that opens no community.
      const granted = await send(
        'POST',
        `/v1/store/products/${ids.labLoose}/grants`,
        tokens.labAdmin,
        HOSTS.lab,
        {
          membershipId: t.labMembership,
        },
      );
      expect(granted.status).toBe(200);
      expect(((await granted.json()) as { outcome: string }).outcome).toBe('granted');
      const [row] = await adminSql<{ tenant_id: string; source: string }[]>`
        select tenant_id::text as tenant_id, source from public.store_entitlements
         where user_id = ${t.userId}::uuid and product_id = ${ids.labLoose}::uuid and status = 'active'`;
      expect(row).toEqual({ tenant_id: tenantIds.lab, source: 'grant' });
    });

    it('08.2 store: concurrent purchases by T in rede-demo and rede-lab, each on its own host, both succeed and write one order per tenant (P73)', async () => {
      const demoTwin = await createProductAs(tokens.demoAdmin, HOSTS.demo, `${NAME}-par`, 700, []);
      const labTwin = await createProductAs(tokens.labAdmin, HOSTS.lab, `${NAME}-par`, 700, []);
      const answers = await Promise.all([
        asT('POST', `/v1/store/products/${demoTwin}/purchase`, HOSTS.demo, {
          expectedAmountCents: 700,
        }),
        asT('POST', `/v1/store/products/${labTwin}/purchase`, HOSTS.lab, {
          expectedAmountCents: 700,
        }),
      ]);
      expect(answers.map((res) => res.status)).toEqual([200, 200]);
      const orders = await adminSql<{ tenant_id: string; product_id: string; status: string }[]>`
        select tenant_id::text as tenant_id, product_id::text as product_id, status
          from public.store_orders
         where user_id = ${t.userId}::uuid and product_id = any(${[demoTwin, labTwin]}::uuid[])
         order by tenant_id = ${tenantIds.lab}::uuid`;
      expect(orders).toEqual([
        { tenant_id: tenantIds.demo, product_id: demoTwin, status: 'paid' },
        { tenant_id: tenantIds.lab, product_id: labTwin, status: 'paid' },
      ]);
      const entitlements = await adminSql<{ tenant_id: string; product_id: string }[]>`
        select tenant_id::text as tenant_id, product_id::text as product_id
          from public.store_entitlements
         where user_id = ${t.userId}::uuid and product_id = any(${[demoTwin, labTwin]}::uuid[])
           and status = 'active'
         order by tenant_id = ${tenantIds.lab}::uuid`;
      expect(entitlements).toEqual([
        { tenant_id: tenantIds.demo, product_id: demoTwin },
        { tenant_id: tenantIds.lab, product_id: labTwin },
      ]);
    });
  });

  it("phase 13 sweep: account deletion — a member deletes only their own account in their own tenant; a session on another tenant's host is refused before any password check or write, the last-administrator read answers about the caller's own tenant, and every other member of both tenants is byte-identical (13-13, NATIVE-19, T-13-29)", async () => {
    // | Route                            | Negative asserted here                                                  |
    // |----------------------------------|-------------------------------------------------------------------------|
    // | POST /v1/me/account-deletion     | a demo session on the lab host: 403 TENANT_HOST_MISMATCH, row unchanged  |
    // | POST /v1/me/account-deletion     | a lab member's request touches no demo or other lab membership           |
    // | GET  /v1/me/account-deletion     | a demo admin on the lab host: 403; a lab admin reads the lab answer only |
    const tag = `iso1313-${RUN}`;
    const demoEmail = `${tag}-d@rede-demo.local`;
    const labEmail = `${tag}-l@rede-demo.local`;
    const demoToken = await throwawayMember(tenantIds.demo, demoEmail);
    const labToken = await throwawayMember(tenantIds.lab, labEmail);

    const tenantRows = async () => {
      const rows = await adminSql<{ row: unknown }[]>`
        select to_jsonb(m) as row from public.memberships m
         where m.tenant_id in (${tenantIds.demo}::uuid, ${tenantIds.lab}::uuid)
           and m.user_id not in (select id from public.users where email in (${labEmail}))
         order by m.id`;
      return rows.map((r) => r.row);
    };
    const labOwn = async () => {
      const [row] = await adminSql<{ deleted: boolean; requested: boolean }[]>`
        select m.deleted_at is not null as deleted, m.deletion_requested_at is not null as requested
          from public.memberships m join public.users u on u.id = m.user_id
         where u.email = ${labEmail} and m.tenant_id = ${tenantIds.lab}::uuid`;
      return row;
    };

    // The demo session on the lab host: refused before the password is even looked at.
    const before = await tenantRows();
    await expectHostRefused(
      await send('POST', '/v1/me/account-deletion', demoToken, HOSTS.lab, {
        password: THROWAWAY_PASSWORD,
      }),
      'POST /v1/me/account-deletion',
    );
    await expectHostRefused(
      await send('GET', '/v1/me/account-deletion', tokens.demoAdmin, HOSTS.lab),
      'GET /v1/me/account-deletion',
    );
    expect(await tenantRows()).toEqual(before);
    expect(await labOwn()).toEqual({ deleted: false, requested: false });

    // Positive controls: a lab admin reads the lab answer (two admins in the seed would be false, one is true;
    // either way a plain boolean), the lab member deletes THEIR OWN account on the lab host.
    const adminRead = await send('GET', '/v1/me/account-deletion', tokens.labAdmin, HOSTS.lab);
    expect(adminRead.status).toBe(200);
    expect(Object.keys((await adminRead.json()) as object)).toEqual(['isLastAdmin']);
    const memberRead = await send('GET', '/v1/me/account-deletion', labToken, HOSTS.lab);
    expect(await memberRead.json()).toEqual({ isLastAdmin: false });

    const done = await send('POST', '/v1/me/account-deletion', labToken, HOSTS.lab, {
      password: THROWAWAY_PASSWORD,
    });
    expect(done.status).toBe(200);
    expect(await labOwn()).toEqual({ deleted: true, requested: true });
    // Nobody else in either tenant moved by a byte (the demo throwaway included).
    expect(await tenantRows()).toEqual(before);
    // The demo throwaway is still a live member of the demo tenant.
    const stillIn = await send('GET', '/v1/me/profile', demoToken, HOSTS.demo);
    expect(stillIn.status).toBe(200);
  });

  it("phase 13 sweep: reports and blocks — a member of one tenant cannot report, list or resolve another tenant's report, every session on the other tenant's host is refused, and the same-tenant calls are the positive controls (13-14, NATIVE-31, T-13-32, T-13-33)", async () => {
    // | Route                               | Negative asserted here                                                |
    // |-------------------------------------|-----------------------------------------------------------------------|
    // | POST /v1/reports                    | a lab member reporting a demo comment: bare 404; demo on lab host: 403 |
    // | GET  /v1/admin/reports              | a lab admin lists none of the demo's reports; demo admin on lab: 403   |
    // | POST /v1/admin/reports/:id/resolve  | a lab admin: bare 404, the report stays open; demo admin on lab: 403   |
    const tag = `iso1314-${RUN}`;
    const since = await dbNow();
    const reporterToken = await throwawayMember(tenantIds.demo, `${tag}-r@rede-demo.local`);
    const [adminRow] = await adminSql<{ id: string }[]>`
      select id::text from public.users where email = 'admin@rede-demo.local'`;
    const [postRow] = await adminSql<{ id: string }[]>`
      insert into public.feed_posts (tenant_id, caption, author_user_id)
      values (${tenantIds.demo}::uuid, ${`Denuncia isolamento ${tag}`}, ${adminRow?.id ?? ''}::uuid)
      returning id`;
    const postId = postRow?.id ?? '';
    try {
      const commented = await send(
        'POST',
        `/v1/feed/posts/${postId}/comments`,
        tokens.demoMember,
        HOSTS.demo,
        {
          body: `Comentario ${tag}`,
        },
      );
      expect(commented.status).toBe(201);
      const commentId = ((await commented.json()) as { id: string }).id;
      const filed = { subjectType: 'post_comment', subjectId: commentId, reason: 'spam' };
      const reportState = async () => {
        const rows = await adminSql<{ id: string; status: string }[]>`
          select id::text, status from public.content_reports where subject_id = ${commentId}::uuid`;
        return rows;
      };

      // Negatives first: another tenant's member is the bare 404, a session on the wrong host is refused.
      await expectBareNotFound(
        await send('POST', '/v1/reports', tokens.labMember, HOSTS.lab, filed),
        'POST /v1/reports by a lab member',
      );
      await expectHostRefused(
        await send('POST', '/v1/reports', reporterToken, HOSTS.lab, filed),
        'POST /v1/reports on the lab host',
      );
      await expectHostRefused(
        await send('GET', '/v1/admin/reports', tokens.demoAdmin, HOSTS.lab),
        'GET /v1/admin/reports on the lab host',
      );
      expect(await reportState()).toEqual([]);

      // Positive control: the demo reporter files it, the demo admin lists it.
      const created = await send('POST', '/v1/reports', reporterToken, HOSTS.demo, filed);
      expect(created.status).toBe(201);
      const reportId = ((await created.json()) as { id: string }).id;
      const demoList = await send(
        'GET',
        '/v1/admin/reports?estado=todas',
        tokens.demoAdmin,
        HOSTS.demo,
      );
      expect(demoList.status).toBe(200);
      expect(
        ((await demoList.json()) as { items: { id: string }[] }).items.map((r) => r.id),
      ).toContain(reportId);

      // The lab admin lists none of it and cannot resolve it; the demo admin on the lab host is refused.
      const labList = await send(
        'GET',
        '/v1/admin/reports?estado=todas',
        tokens.labAdmin,
        HOSTS.lab,
      );
      expect(labList.status).toBe(200);
      expect(
        ((await labList.json()) as { items: { id: string }[] }).items.map((r) => r.id),
      ).not.toContain(reportId);
      await expectBareNotFound(
        await send('POST', `/v1/admin/reports/${reportId}/resolve`, tokens.labAdmin, HOSTS.lab, {
          resolution: 'dismiss',
        }),
        'POST /v1/admin/reports/:id/resolve by a lab admin',
      );
      await expectHostRefused(
        await send('POST', `/v1/admin/reports/${reportId}/resolve`, tokens.demoAdmin, HOSTS.lab, {
          resolution: 'dismiss',
        }),
        'POST /v1/admin/reports/:id/resolve on the lab host',
      );
      expect(await reportState()).toEqual([{ id: reportId, status: 'open' }]);

      // Positive control: the demo admin resolves it.
      const resolved = await send(
        'POST',
        `/v1/admin/reports/${reportId}/resolve`,
        tokens.demoAdmin,
        HOSTS.demo,
        {
          resolution: 'dismiss',
        },
      );
      expect(resolved.status).toBe(200);
      expect(await reportState()).toEqual([{ id: reportId, status: 'dismissed' }]);

      // Blocks (NATIVE-33): a block is the caller's own row in the caller's own tenant. The demo member is the
      // target; a lab member naming the same id is the same CANNOT_BLOCK an unknown id gets, lifts nothing, and
      // lists nothing; a session on the other host is refused on every block route.
      const [targetRow] = await adminSql<{ id: string }[]>`
        select id::text from public.users where email = 'member@rede-demo.local'`;
      const targetUser = targetRow?.id ?? '';
      const blockRows = async () =>
        adminSql<{ blocker: string }[]>`
          select blocker_user_id::text as blocker from public.member_blocks
           where blocked_user_id = ${targetUser}::uuid`;
      const refusedOwn = await send('POST', '/v1/blocks', tokens.labMember, HOSTS.lab, {
        userId: targetUser,
      });
      expect(refusedOwn.status).toBe(400);
      const refusedUnknown = await send('POST', '/v1/blocks', tokens.labMember, HOSTS.lab, {
        userId: crypto.randomUUID(),
      });
      expect(sansRequestId(await refusedOwn.text())).toBe(
        sansRequestId(await refusedUnknown.text()),
      );
      await expectHostRefused(
        await send('POST', '/v1/blocks', reporterToken, HOSTS.lab, { userId: targetUser }),
        'POST /v1/blocks on the lab host',
      );
      await expectHostRefused(
        await send('GET', '/v1/blocks', reporterToken, HOSTS.lab),
        'GET /v1/blocks on the lab host',
      );
      await expectHostRefused(
        await send('DELETE', `/v1/blocks/${targetUser}`, reporterToken, HOSTS.lab),
        'DELETE /v1/blocks/:userId on the lab host',
      );
      expect(await blockRows()).toEqual([]);

      // Positive control: the demo throwaway blocks the demo member; the lab sees and lifts nothing of it.
      const blocked = await send('POST', '/v1/blocks', reporterToken, HOSTS.demo, {
        userId: targetUser,
      });
      expect(blocked.status).toBe(200);
      expect(await blockRows()).toHaveLength(1);
      const labBlocks = await send('GET', '/v1/blocks', tokens.labMember, HOSTS.lab);
      expect(((await labBlocks.json()) as { items: unknown[] }).items).toEqual([]);
      const labLift = await send('DELETE', `/v1/blocks/${targetUser}`, tokens.labMember, HOSTS.lab);
      expect(await labLift.json()).toEqual({ changed: false });
      expect(await blockRows()).toHaveLength(1);
      const demoBlocks = await send('GET', '/v1/blocks', reporterToken, HOSTS.demo);
      expect(
        ((await demoBlocks.json()) as { items: { userId: string }[] }).items.map(
          (row) => row.userId,
        ),
      ).toEqual([targetUser]);
      const lifted = await send('DELETE', `/v1/blocks/${targetUser}`, reporterToken, HOSTS.demo);
      expect(await lifted.json()).toEqual({ changed: true });
      expect(await blockRows()).toEqual([]);
    } finally {
      await adminSql`delete from public.content_reports where subject_id in (
        select id from public.feed_comments where post_id = ${postId}::uuid)`;
      await adminSql`delete from public.notifications where subject_id = ${postId}::uuid`;
      await adminSql`delete from public.feed_posts where id = ${postId}::uuid`;
      await closeJobsSince(since, [tenantIds.demo, tenantIds.lab]);
    }
  });
});

/**
 * 10-08 (T-10-30, MSTORY-03/04, D-714, D-717): the Explorar story row's two reads, asked the isolation question
 * with a session of each tenant. Written BEFORE the two inventory entries of `isolation-inventory.ts`.
 */
describe('phase 10 sweep (10-08)', () => {
  it('phase 10 sweep: GET /v1/stories/authors and /authors/:membershipId answer each host its own member circles only, every negative beside its lab positive control (10-08)', async () => {
    const restores = [
      await withSocialEnabled('lab'),
      await withModuleEnabled('lab', 'stories'),
      await withSocialEnabled('demo'),
    ];
    const caption = `Varredura 10-08 ${RUN}`;
    try {
      const insertFollowersStory = async (tenantId: string, email: string): Promise<string> => {
        const assetId = await seedStoryImage(tenantId, email);
        const [row] = await adminSql<{ id: string }[]>`
          insert into public.stories
            (tenant_id, author_user_id, media_asset_id, media_kind, caption, visibility, published_at, expires_at)
          select ${tenantId}::uuid, u.id, ${assetId}::uuid, 'image', ${caption}, 'followers',
                 now() - interval '5 minutes', now() + interval '23 hours'
            from public.users u where u.email = ${email}
          returning id::text as id`;
        if (!row) throw new Error(`could not seed a member story for ${email}`);
        return row.id;
      };
      const labStory = await insertFollowersStory(tenantIds.lab, 'helena.kuster@rede-lab.local');
      const demoStory = await insertFollowersStory(tenantIds.demo, 'member@rede-demo.local');
      const labHelena = await membershipIdOf(tenantIds.lab, 'helena.kuster@rede-lab.local');
      const demoMember = await membershipIdOf(tenantIds.demo, 'member@rede-demo.local');

      // Positive controls: each tenant's moderator reads its OWN member circle and opens its group.
      const labRow = await send('GET', '/v1/stories/authors', tokens.labAdmin, HOSTS.lab);
      expect(labRow.status).toBe(200);
      const labItems = ((await labRow.json()) as { items: { membershipId: string }[] }).items;
      expect(labItems.map((item) => item.membershipId)).toContain(labHelena);
      const labGroup = await send(
        'GET',
        `/v1/stories/authors/${labHelena}`,
        tokens.labAdmin,
        HOSTS.lab,
      );
      expect(labGroup.status).toBe(200);
      expect(
        ((await labGroup.json()) as { items: { id: string }[] }).items.map((item) => item.id),
      ).toEqual([labStory]);
      const demoRow = await send('GET', '/v1/stories/authors', tokens.demoAdmin, HOSTS.demo);
      expect(demoRow.status).toBe(200);
      const demoItems = ((await demoRow.json()) as { items: { membershipId: string }[] }).items;
      expect(demoItems.map((item) => item.membershipId)).toContain(demoMember);

      // Negatives: tenant B's row never names tenant A's circle, and A's membership id is the bare 404 on B's host.
      expect(demoItems.map((item) => item.membershipId)).not.toContain(labHelena);
      expect(labItems.map((item) => item.membershipId)).not.toContain(demoMember);
      await expectBareNotFound(
        await send('GET', `/v1/stories/authors/${labHelena}`, tokens.demoAdmin, HOSTS.demo),
        'demo moderator, lab membership id',
      );
      await expectBareNotFound(
        await send('GET', `/v1/stories/authors/${labHelena}`, tokens.demoMember, HOSTS.demo),
        'demo member, lab membership id',
      );
      await expectBareNotFound(
        await send('GET', `/v1/stories/authors/${demoMember}`, tokens.labAdmin, HOSTS.lab),
        'lab moderator, demo membership id',
      );
      // A member who follows nobody reads an empty row, never the other tenant's circles.
      const demoPlain = await send('GET', '/v1/stories/authors', tokens.demoMember, HOSTS.demo);
      expect(demoPlain.status).toBe(200);
      expect(JSON.stringify(await demoPlain.json())).not.toContain(labHelena);

      // The wrong host: a session of one tenant on the other tenant's host is refused before any read.
      await expectHostRefused(
        await send('GET', '/v1/stories/authors', tokens.labAdmin, HOSTS.demo),
        'lab session on the demo host (row)',
      );
      await expectHostRefused(
        await send('GET', `/v1/stories/authors/${labHelena}`, tokens.labAdmin, HOSTS.demo),
        'lab session on the demo host (group)',
      );
      await expectHostRefused(
        await send('GET', '/v1/stories/authors', tokens.demoAdmin, HOSTS.lab),
        'demo session on the lab host (row)',
      );
      await expectHostRefused(
        await send('GET', `/v1/stories/authors/${demoMember}`, tokens.demoAdmin, HOSTS.lab),
        'demo session on the lab host (group)',
      );
      void demoStory;
    } finally {
      await adminSql`delete from public.stories where caption = ${caption}`;
      for (const restore of restores.reverse()) await restore();
    }
  });
});

/**
 * 10-10 (MPUB-07, T-10-37, D-701, D-706, D-713, D-716): the MEMBER-owned half of Phase 10, asked the isolation
 * question with a session of each tenant. Tenant A is rede-lab (`social` on in the seed, owner of the seeded member
 * community and member story written by `scripts/seed.ts`), tenant B is rede-demo (`social` switched on here).
 * Written BEFORE the inventory entries point at these titles, and every negative sits beside tenant A's positive
 * control and a wrong-host 403. Each crossing is also compared with the same call on an id that does not exist
 * anywhere: the two answers must be byte-identical apart from `requestId` (no existence oracle).
 */
const SEED_LAB_MEMBER_COMMUNITY = '0e000000-0000-4000-8000-0000000000f1';
const SEED_LAB_MEMBER_STORY = '0e000000-0000-4000-8000-0000000000f3';
const LAB_OWNER_EMAIL = 'member@rede-lab.local';

describe('phase 10 sweep (10-10)', () => {
  /** The three modules a member needs on BOTH tenants, put back by the returned function. */
  const withSocialModules = async () => {
    const restores = [
      await withSocialEnabled('lab'),
      await withCommunitiesEnabled('lab'),
      await withStoriesEnabled('lab'),
      await withSocialEnabled('demo'),
      await withCommunitiesEnabled('demo'),
      await withStoriesEnabled('demo'),
    ];
    return async () => {
      for (const restore of restores.reverse()) await restore();
    };
  };

  it('phase 10 sweep: member communities and their posts — a demo session cannot list, open, edit, delete or post into the lab member community, beside the lab positive controls and the wrong host (10-10)', async () => {
    const since = await dbNow();
    const restore = await withSocialModules();
    const tag = `Varredura 10-10 ${RUN}`;
    const communityIds: string[] = [];
    try {
      communityCreateLimiter.reset();
      const labOwner = await signInAs(LAB_OWNER_EMAIL, SEED_PASSWORD);
      const asLab = (method: string, path: string, body?: unknown, token = labOwner) =>
        send(method, path, token, HOSTS.lab, body);
      const asDemoMember = (method: string, path: string, body?: unknown) =>
        send(method, path, tokens.demoMember, HOSTS.demo, body);
      const asDemoAdmin = (method: string, path: string, body?: unknown) =>
        send(method, path, tokens.demoAdmin, HOSTS.demo, body);

      // The seed's member community: member kind, created by the lab member, in the lab.
      const [seeded] = await adminSql<{ tenant_id: string; kind: string; created_by: string }[]>`
        select tenant_id::text, kind, created_by_user_id::text as created_by
          from public.communities where id = ${SEED_LAB_MEMBER_COMMUNITY}::uuid and deleted_at is null`;
      expect(seeded, 'the seed carries the lab member community (pnpm db:seed)').toBeDefined();
      expect(seeded?.tenant_id).toBe(tenantIds.lab);
      expect(seeded?.kind).toBe('member');
      expect(seeded?.created_by).toBe(await userIdOf(LAB_OWNER_EMAIL));

      // Tenant A positive controls: the owner and the lab admin open the seeded community and list it.
      for (const [label, token] of [
        ['owner', labOwner],
        ['lab admin', tokens.labAdmin],
      ] as const) {
        const detail = await asLab(
          'GET',
          `/v1/communities/${SEED_LAB_MEMBER_COMMUNITY}`,
          undefined,
          token,
        );
        expect(detail.status, `${label} detail`).toBe(200);
        expect(((await detail.json()) as { kind: string }).kind).toBe('member');
      }
      const walk = async (token: string, host: string): Promise<string[]> => {
        const ids: string[] = [];
        let cursor: string | null = null;
        for (let guard = 0; guard < 50; guard++) {
          const query: string = cursor
            ? `?limit=25&cursor=${encodeURIComponent(cursor)}`
            : '?limit=25';
          const res = await send('GET', `/v1/communities${query}`, token, host);
          expect(res.status).toBe(200);
          const page = (await res.json()) as { items: { id: string }[]; nextCursor: string | null };
          ids.push(...page.items.map((item) => item.id));
          cursor = page.nextCursor;
          if (cursor === null) break;
        }
        return ids;
      };
      expect(await walk(labOwner, HOSTS.lab)).toContain(SEED_LAB_MEMBER_COMMUNITY);

      // The lab owner makes a throwaway member community through the API (POST positive control) and a post in it.
      const created = await asLab('POST', '/v1/communities', { name: `${tag} A` });
      expect(created.status).toBe(201);
      const labCommunity = ((await created.json()) as { id: string }).id;
      communityIds.push(labCommunity);
      const labPost = await asLab('POST', '/v1/feed/posts', {
        caption: `${tag} post A`,
        communityId: labCommunity,
      });
      expect(labPost.status).toBe(201);
      const labPostId = ((await labPost.json()) as { id: string }).id;

      // Tenant B's own member community (POST from a demo member: 201 on its own host) and its list.
      const demoCreated = await asDemoMember('POST', '/v1/communities', { name: `${tag} B` });
      expect(demoCreated.status).toBe(201);
      const demoCommunity = ((await demoCreated.json()) as { id: string }).id;
      communityIds.push(demoCommunity);
      const demoList = await walk(tokens.demoMember, HOSTS.demo);
      expect(demoList).toContain(demoCommunity);
      for (const id of [SEED_LAB_MEMBER_COMMUNITY, labCommunity]) {
        expect(demoList, 'a lab id in the demo list').not.toContain(id);
      }
      expect(await walk(labOwner, HOSTS.lab), 'the demo community in the lab list').not.toContain(
        demoCommunity,
      );
      expect(await walk(tokens.demoAdmin, HOSTS.demo)).not.toContain(SEED_LAB_MEMBER_COMMUNITY);

      // The crossings: every route, tenant B's two sessions, tenant A's ids, one bare 404 each, and the same
      // call on an id that exists nowhere answers the same bytes.
      const unknown = crypto.randomUUID();
      const crossings = (community: string) =>
        [
          ['detail', 'GET', `/v1/communities/${community}`, undefined],
          ['edit', 'PATCH', `/v1/communities/${community}`, { description: 'Invadida.' }],
          ['delete', 'DELETE', `/v1/communities/${community}`, undefined],
          [
            'post in it',
            'POST',
            '/v1/feed/posts',
            { caption: `${tag} intruso`, communityId: community },
          ],
        ] as const;
      for (const [who, as] of [
        ['demo member', asDemoMember],
        ['demo admin', asDemoAdmin],
      ] as const) {
        for (const community of [SEED_LAB_MEMBER_COMMUNITY, labCommunity]) {
          const calls = crossings(community);
          const unknownCalls = crossings(unknown);
          for (const [index, [label, method, path, body]] of calls.entries()) {
            const text = await expectBareNotFound(await as(method, path, body), `${who}: ${label}`);
            const other = unknownCalls[index];
            if (!other) throw new Error('crossing table out of step');
            const otherText = await expectBareNotFound(
              await as(other[1], other[2], other[3]),
              `${who}: ${label} (unknown id)`,
            );
            expect(sansRequestId(text), `${who}: ${label}`).toEqual(sansRequestId(otherText));
            for (const needle of [tenantIds.lab, community]) {
              expect(text, `${who}: ${label}`).not.toContain(needle);
            }
          }
        }
      }
      // PUT /v1/communities/order (the organization-only scope of 10-06): a lab member community, an unknown id and
      // the demo's OWN member community in an otherwise exact set are the same 409; the exact organization set is 200.
      const demoOrganization = (
        await adminSql<{ id: string }[]>`
          select id::text from public.communities
           where tenant_id = ${tenantIds.demo}::uuid and kind = 'organization'
             and deleted_at is null and status = 'active'
           order by position asc, last_activity_at desc, id desc`
      ).map((row) => row.id);
      expect(demoOrganization.length).toBeGreaterThan(1);
      const orderWith = (extra: string) =>
        asDemoAdmin('PUT', '/v1/communities/order', {
          ids: [...demoOrganization.slice(1), extra],
        });
      const orderLab = await orderWith(SEED_LAB_MEMBER_COMMUNITY);
      const orderUnknown = await orderWith(crypto.randomUUID());
      const orderOwnMember = await orderWith(demoCommunity);
      expect([orderLab.status, orderUnknown.status, orderOwnMember.status]).toEqual([
        409, 409, 409,
      ]);
      const orderLabText = await orderLab.text();
      expect(sansRequestId(orderLabText)).toEqual(sansRequestId(await orderUnknown.text()));
      expect(orderLabText).not.toContain(SEED_LAB_MEMBER_COMMUNITY);
      expect(
        (await asDemoAdmin('PUT', '/v1/communities/order', { ids: demoOrganization })).status,
      ).toBe(200);

      // Nothing moved or was written by any of them.
      const [after] = await adminSql<
        { description: string | null; status: string; posts: number }[]
      >`
        select c.description, c.status,
               (select count(*)::int from public.feed_posts p
                 where p.community_id = any(${[SEED_LAB_MEMBER_COMMUNITY, labCommunity]}::uuid[])
                   and p.deleted_at is null) as posts
          from public.communities c where c.id = ${labCommunity}::uuid`;
      expect(after?.description ?? '').not.toBe('Invadida.');
      expect(after?.status).toBe('active');
      expect(after?.posts).toBe(1);
      const [seedAfter] = await adminSql<{ description: string | null; status: string }[]>`
        select description, status from public.communities where id = ${SEED_LAB_MEMBER_COMMUNITY}::uuid`;
      expect(seedAfter?.description ?? '').not.toBe('Invadida.');
      expect(seedAfter?.status).toBe('active');

      // Positive controls for the same routes on tenant A's own rows (the 404s above are isolation).
      expect(
        (await asLab('PATCH', `/v1/communities/${labCommunity}`, { description: 'Minha.' })).status,
      ).toBe(200);
      expect((await asLab('GET', `/v1/feed/posts/${labPostId}`)).status).toBe(200);

      // The wrong host: a session of one tenant on the other tenant's registered host is refused before any read.
      for (const [method, path, body] of [
        ['GET', '/v1/communities?limit=25', undefined],
        ['GET', `/v1/communities/${SEED_LAB_MEMBER_COMMUNITY}`, undefined],
        ['POST', '/v1/communities', { name: `${tag} host` }],
        ['PATCH', `/v1/communities/${labCommunity}`, { description: 'Invadida.' }],
        ['DELETE', `/v1/communities/${labCommunity}`, undefined],
        ['POST', '/v1/feed/posts', { caption: `${tag} host`, communityId: labCommunity }],
      ] as const) {
        await expectHostRefused(
          await send(method, path, tokens.demoMember, HOSTS.lab, body),
          `demo member on the lab host: ${method} ${path}`,
        );
        await expectHostRefused(
          await send(method, path, labOwner, HOSTS.demo, body),
          `lab owner on the demo host: ${method} ${path}`,
        );
      }
      const [written] = await adminSql<{ n: number }[]>`
        select count(*)::int as n from public.communities where name like ${`${tag}%`}`;
      expect(written?.n, 'only the two controls exist').toBe(2);
    } finally {
      await adminSql`delete from public.feed_posts where caption like ${`${tag}%`}`;
      if (communityIds.length > 0) {
        await adminSql`delete from public.feed_posts where community_id = any(${communityIds}::uuid[])`;
        await adminSql`delete from public.communities where id = any(${communityIds}::uuid[])`;
      }
      await adminSql`delete from public.communities where name like ${`${tag}%`}`;
      await closeJobsSince(since, [tenantIds.demo, tenantIds.lab]);
      await restore();
    }
  });

  it('phase 10 sweep: member stories and highlights — a demo session cannot read, delete, highlight or list the lab member story and its community highlights, beside the lab positive controls and the wrong host (10-10)', async () => {
    const since = await dbNow();
    const restore = await withSocialModules();
    const tag = `Varredura 10-10 ${RUN} stories`;
    const communityIds: string[] = [];
    const storyIds: string[] = [];
    try {
      communityCreateLimiter.reset();
      storyPublishLimiter.reset();
      const labOwner = await signInAs(LAB_OWNER_EMAIL, SEED_PASSWORD);
      const asLab = (method: string, path: string, body?: unknown, token = labOwner) =>
        send(method, path, token, HOSTS.lab, body);
      const asDemoMember = (method: string, path: string, body?: unknown) =>
        send(method, path, tokens.demoMember, HOSTS.demo, body);
      const asDemoAdmin = (method: string, path: string, body?: unknown) =>
        send(method, path, tokens.demoAdmin, HOSTS.demo, body);

      const [seededStory] = await adminSql<{ tenant_id: string; visibility: string }[]>`
        select tenant_id::text, visibility from public.stories where id = ${SEED_LAB_MEMBER_STORY}::uuid`;
      expect(seededStory, 'the seed carries the lab member story (pnpm db:seed)').toBeDefined();
      expect(seededStory?.tenant_id).toBe(tenantIds.lab);
      expect(seededStory?.visibility).toBe('followers');

      // The lab owner: a throwaway community, then a member story naming a NEW highlight in it (the publish
      // destination of 10-09), through the real routes.
      const community = await asLab('POST', '/v1/communities', { name: `${tag} A` });
      expect(community.status).toBe(201);
      const labCommunity = ((await community.json()) as { id: string }).id;
      communityIds.push(labCommunity);
      const labAsset = await seedStoryImage(tenantIds.lab, LAB_OWNER_EMAIL);
      const published = await asLab('POST', '/v1/stories', {
        mediaAssetId: labAsset,
        mediaKind: 'image',
        caption: tag,
        newHighlight: { communityId: labCommunity, title: `${tag} destaque` },
      });
      expect(published.status).toBe(201);
      const labStory = ((await published.json()) as { id: string }).id;
      storyIds.push(labStory);
      const [highlightRow] = await adminSql<{ id: string }[]>`
        select id::text as id from public.story_highlights where community_id = ${labCommunity}::uuid`;
      const labHighlight = highlightRow?.id ?? '';
      expect(labHighlight).not.toBe('');

      // Tenant A's positive controls on every read and write of the crossing table below.
      expect((await asLab('GET', `/v1/stories/${labStory}`)).status).toBe(200);
      expect((await asLab('GET', `/v1/stories/${labStory}/highlights`)).status).toBe(200);
      expect(
        (await asLab('GET', `/v1/stories/highlights?communityId=${labCommunity}`)).status,
      ).toBe(200);
      expect((await asLab('GET', `/v1/stories/highlights/${labHighlight}`)).status).toBe(200);
      expect(
        (await asLab('PATCH', `/v1/stories/highlights/${labHighlight}`, { title: `${tag} novo` }))
          .status,
      ).toBe(200);
      const ownerMembership = await membershipIdOf(tenantIds.lab, LAB_OWNER_EMAIL);
      const adminGroup = await asLab(
        'GET',
        `/v1/stories/authors/${ownerMembership}`,
        undefined,
        tokens.labAdmin,
      );
      expect(adminGroup.status).toBe(200);
      expect(
        ((await adminGroup.json()) as { items: { id: string }[] }).items.map((item) => item.id),
      ).toEqual(expect.arrayContaining([SEED_LAB_MEMBER_STORY, labStory]));

      // GET /v1/stories/mine: the owner's history holds both lab member stories; a demo walk never lists one.
      const mineOf = async (as: typeof asLab): Promise<string[]> => {
        const ids: string[] = [];
        let cursor: string | null = null;
        for (let guard = 0; guard < 50; guard++) {
          const query: string = cursor
            ? `?limit=50&cursor=${encodeURIComponent(cursor)}`
            : '?limit=50';
          const res = await as('GET', `/v1/stories/mine${query}`);
          expect(res.status).toBe(200);
          const page = (await res.json()) as { items: { id: string }[]; nextCursor: string | null };
          ids.push(...page.items.map((item) => item.id));
          cursor = page.nextCursor;
          if (cursor === null) break;
        }
        return ids;
      };
      expect(await mineOf(asLab)).toEqual(
        expect.arrayContaining([SEED_LAB_MEMBER_STORY, labStory]),
      );
      for (const [who, as] of [
        ['demo member', asDemoMember],
        ['demo admin', asDemoAdmin],
      ] as const) {
        const mine = await mineOf(as);
        for (const id of [SEED_LAB_MEMBER_STORY, labStory]) {
          expect(mine, `${who}: a lab id in the history`).not.toContain(id);
        }
      }
      // The catalog: the owner's own community is offered with her highlight, and no demo catalog names it.
      const catalogOf = async (as: typeof asLab): Promise<string> => {
        const res = await as('GET', '/v1/stories/highlights/catalog');
        expect(res.status).toBe(200);
        return JSON.stringify(await res.json());
      };
      expect(await catalogOf(asLab)).toContain(labHighlight);
      for (const as of [asDemoMember, asDemoAdmin]) {
        const catalog = await catalogOf(as);
        expect(catalog).not.toContain(labHighlight);
        expect(catalog).not.toContain(labCommunity);
        expect(catalog).not.toContain(SEED_LAB_MEMBER_COMMUNITY);
      }
      // The owner reorders her own community's highlights: the positive control of the PUT crossing.
      expect(
        (
          await asLab('PUT', '/v1/stories/highlights/order', {
            communityId: labCommunity,
            highlightIds: [labHighlight],
          })
        ).status,
      ).toBe(200);
      // The authors read: the demo moderator and member never see the lab owner's circle.
      const demoCircle = await asDemoAdmin('GET', '/v1/stories/authors');
      expect(demoCircle.status).toBe(200);
      expect(JSON.stringify(await demoCircle.json())).not.toContain(ownerMembership);

      // A demo-side asset to attempt the publish crossing with.
      const demoAsset = await seedStoryImage(tenantIds.demo, 'member@rede-demo.local');
      const before = await adminSql<{ n: number }[]>`
        select (select count(*)::int from public.stories where tenant_id = ${tenantIds.lab}::uuid)
             + (select count(*)::int from public.story_highlights where tenant_id = ${tenantIds.lab}::uuid)
             + (select count(*)::int from public.story_highlight_items where tenant_id = ${tenantIds.lab}::uuid)
               as n`;

      const unknown = crypto.randomUUID();
      const crossings = (story: string, highlight: string, place: string) =>
        [
          ['story by id', 'GET', `/v1/stories/${story}`, undefined],
          ['delete story', 'DELETE', `/v1/stories/${story}`, undefined],
          ['story memberships', 'GET', `/v1/stories/${story}/highlights`, undefined],
          [
            'highlight row of a community',
            'GET',
            `/v1/stories/highlights?communityId=${place}`,
            undefined,
          ],
          ['highlight detail', 'GET', `/v1/stories/highlights/${highlight}`, undefined],
          [
            'create a highlight in it',
            'POST',
            '/v1/stories/highlights',
            { communityId: place, title: 'Invadido' },
          ],
          [
            'rename highlight',
            'PATCH',
            `/v1/stories/highlights/${highlight}`,
            { title: 'Invadido' },
          ],
          [
            'reorder the highlights of it',
            'PUT',
            '/v1/stories/highlights/order',
            { communityId: place, highlightIds: [highlight] },
          ],
          [
            'save a story in it',
            'PUT',
            `/v1/stories/highlights/${highlight}/stories/${story}`,
            undefined,
          ],
          [
            'take a story out',
            'DELETE',
            `/v1/stories/highlights/${highlight}/stories/${story}`,
            undefined,
          ],
          ['delete highlight', 'DELETE', `/v1/stories/highlights/${highlight}`, undefined],
          [
            'publish into it',
            'POST',
            '/v1/stories',
            {
              mediaAssetId: demoAsset,
              mediaKind: 'image',
              caption: `${tag} intruso`,
              highlightId: highlight,
            },
          ],
          [
            'publish with a new highlight in it',
            'POST',
            '/v1/stories',
            {
              mediaAssetId: demoAsset,
              mediaKind: 'image',
              caption: `${tag} intruso`,
              newHighlight: { communityId: place, title: 'Invadido' },
            },
          ],
        ] as const;
      for (const [who, as] of [
        ['demo member', asDemoMember],
        ['demo admin', asDemoAdmin],
      ] as const) {
        for (const story of [SEED_LAB_MEMBER_STORY, labStory]) {
          const place = story === labStory ? labCommunity : SEED_LAB_MEMBER_COMMUNITY;
          const highlight = story === labStory ? labHighlight : crypto.randomUUID();
          const calls = crossings(story, highlight, place);
          const unknownCalls = crossings(unknown, unknown, unknown);
          for (const [index, [label, method, path, body]] of calls.entries()) {
            const text = await expectBareNotFound(await as(method, path, body), `${who}: ${label}`);
            const other = unknownCalls[index];
            if (!other) throw new Error('crossing table out of step');
            const otherText = await expectBareNotFound(
              await as(other[1], other[2], other[3]),
              `${who}: ${label} (unknown id)`,
            );
            expect(sansRequestId(text), `${who}: ${label}`).toEqual(sansRequestId(otherText));
            for (const needle of [tenantIds.lab, story, place]) {
              expect(text, `${who}: ${label}`).not.toContain(needle);
            }
          }
        }
        // The member circle of the lab owner is the bare 404 on a demo host too.
        await expectBareNotFound(
          await as('GET', `/v1/stories/authors/${ownerMembership}`),
          `${who}: authors group`,
        );
      }
      // Nothing moved: the lab's stories, highlights and items are exactly what they were, no story was written.
      const afterRows = await adminSql<{ n: number }[]>`
        select (select count(*)::int from public.stories where tenant_id = ${tenantIds.lab}::uuid)
             + (select count(*)::int from public.story_highlights where tenant_id = ${tenantIds.lab}::uuid)
             + (select count(*)::int from public.story_highlight_items where tenant_id = ${tenantIds.lab}::uuid)
               as n`;
      expect(afterRows[0]?.n).toBe(before[0]?.n);
      const [intruder] = await adminSql<{ n: number }[]>`
        select count(*)::int as n from public.stories where caption = ${`${tag} intruso`}`;
      expect(intruder?.n, 'a refused publish writes nothing').toBe(0);
      const [renamed] = await adminSql<{ title: string }[]>`
        select title from public.story_highlights where id = ${labHighlight}::uuid`;
      expect(renamed?.title).toBe(`${tag} novo`);

      // Positive controls of the writes: the lab owner takes the story out of the highlight and deletes it.
      expect(
        (await asLab('DELETE', `/v1/stories/highlights/${labHighlight}/stories/${labStory}`))
          .status,
      ).toBe(200);
      expect((await asLab('DELETE', `/v1/stories/${labStory}`)).status).toBe(204);

      // The wrong host, both directions, on the family's routes.
      for (const [method, path, body] of [
        ['GET', '/v1/stories/mine', undefined],
        ['GET', '/v1/stories/highlights/catalog', undefined],
        [
          'PUT',
          '/v1/stories/highlights/order',
          { communityId: labCommunity, highlightIds: [labHighlight] },
        ],
        ['GET', `/v1/stories/${SEED_LAB_MEMBER_STORY}`, undefined],
        ['DELETE', `/v1/stories/${SEED_LAB_MEMBER_STORY}`, undefined],
        ['GET', `/v1/stories/${SEED_LAB_MEMBER_STORY}/highlights`, undefined],
        ['GET', `/v1/stories/highlights?communityId=${SEED_LAB_MEMBER_COMMUNITY}`, undefined],
        [
          'POST',
          '/v1/stories/highlights',
          { communityId: SEED_LAB_MEMBER_COMMUNITY, title: 'Invadido' },
        ],
        ['PATCH', `/v1/stories/highlights/${labHighlight}`, { title: 'Invadido' }],
        ['DELETE', `/v1/stories/highlights/${labHighlight}`, undefined],
        ['GET', `/v1/stories/authors/${ownerMembership}`, undefined],
        [
          'POST',
          '/v1/stories',
          {
            mediaAssetId: labAsset,
            mediaKind: 'image',
            caption: `${tag} host`,
            highlightId: labHighlight,
          },
        ],
      ] as const) {
        await expectHostRefused(
          await send(method, path, tokens.demoMember, HOSTS.lab, body),
          `demo member on the lab host: ${method} ${path}`,
        );
        await expectHostRefused(
          await send(method, path, labOwner, HOSTS.demo, body),
          `lab owner on the demo host: ${method} ${path}`,
        );
      }
      // The seeded rows never moved.
      const [seedStillThere] = await adminSql<{ n: number }[]>`
        select (select count(*)::int from public.stories where id = ${SEED_LAB_MEMBER_STORY}::uuid)
             + (select count(*)::int from public.communities where id = ${SEED_LAB_MEMBER_COMMUNITY}::uuid) as n`;
      expect(seedStillThere?.n).toBe(2);
    } finally {
      await adminSql`delete from public.stories where caption like ${`${tag}%`}`;
      if (storyIds.length > 0) {
        await adminSql`delete from public.stories where id = any(${storyIds}::uuid[])`;
      }
      if (communityIds.length > 0) {
        await adminSql`delete from public.story_highlights where community_id = any(${communityIds}::uuid[])`;
        await adminSql`delete from public.communities where id = any(${communityIds}::uuid[])`;
      }
      await closeJobsSince(since, [tenantIds.demo, tenantIds.lab]);
      await restore();
    }
  });
});

/**
 * 11-08 (CHAT-06, T-11-01, T-11-06): the direct conversation asked the isolation question. One throwaway identity holds a
 * membership in BOTH seed tenants (a shared identity, 08.1) and opens one conversation in each, with the seeded member
 * of that tenant. Tenant A is rede-demo, tenant B is rede-lab; `social` and `chat` are switched on for both for the span.
 * Written BEFORE the inventory entry points at this title, with every negative beside its positive control and the
 * wrong-host 403, and each crossing compared with the same call on an id that exists nowhere (no existence oracle).
 */
describe('phase 11 sweep (11-08)', () => {
  it('phase 11 sweep: direct chat — tenant B’s session cannot send to tenant A’s membership id nor read A’s conversation id, each a bare 404 identical to an unknown id, beside the positive controls and the wrong host (11-08)', async () => {
    const prefix = 'p11iso';
    await removeDirectRows([prefix]);
    const since = await dbNow();
    const restores = [
      await withDirectModules('demo', ['social', 'chat']),
      await withDirectModules('lab', ['social', 'chat']),
    ];
    resetDirectLimiters();
    try {
      const identity = await sharedDirectIdentity(prefix);
      const demoOther = await membershipIdOf(tenantIds.demo, 'member@rede-demo.local');
      const labOther = await membershipIdOf(tenantIds.lab, 'member@rede-lab.local');
      const path = '/v1/chat/direct/messages';
      const unknown = crypto.randomUUID();

      // Positive controls: the same shape inside each tenant is accepted, and creates one conversation per tenant.
      const inDemo = await send('POST', path, identity.demo.token, HOSTS.demo, {
        toMembershipId: demoOther,
        body: 'Oi, demo',
      });
      expect(inDemo.status).toBe(201);
      const demoConversation = ((await inDemo.json()) as { conversationId: string }).conversationId;
      const inLab = await send('POST', path, identity.lab.token, HOSTS.lab, {
        toMembershipId: labOther,
        body: 'Oi, lab',
      });
      expect(inLab.status).toBe(201);
      const labConversation = ((await inLab.json()) as { conversationId: string }).conversationId;
      expect(labConversation).not.toBe(demoConversation);
      const counts = await adminSql<{ tenant_id: string; n: number }[]>`
        select c.tenant_id::text, count(*)::int as n
          from public.chat_conversations c
         where c.kind = 'direct'
           and (c.direct_low_user_id = ${identity.userId}::uuid or c.direct_high_user_id = ${identity.userId}::uuid)
         group by c.tenant_id`;
      expect(counts.map((row) => row.n).sort()).toEqual([1, 1]);

      // Negatives, send: tenant B's session on tenant A's membership id (and the mirror) is the bare 404 of an unknown id.
      const unknownAnswer = sansRequestId(
        await expectBareNotFound(
          await send('POST', path, identity.lab.token, HOSTS.lab, {
            toMembershipId: unknown,
            body: 'Oi',
          }),
          'unknown id',
        ),
      );
      const labToDemo = await expectBareNotFound(
        await send('POST', path, identity.lab.token, HOSTS.lab, {
          toMembershipId: demoOther,
          body: 'Oi, atravessando',
        }),
        'lab session, demo membership id',
      );
      const demoToLab = await expectBareNotFound(
        await send('POST', path, identity.demo.token, HOSTS.demo, {
          toMembershipId: labOther,
          body: 'Oi, atravessando',
        }),
        'demo session, lab membership id',
      );
      expect(sansRequestId(labToDemo)).toBe(unknownAnswer);
      expect(sansRequestId(demoToLab)).toBe(unknownAnswer);

      // Negatives, read: tenant B's session on tenant A's conversation id is the bare 404 of an unknown id.
      for (const route of ['messages', ''] as const) {
        const suffix = route === '' ? '' : `/${route}`;
        const label = route === '' ? 'detail' : route;
        const unknownRead = sansRequestId(
          await expectBareNotFound(
            await send(
              'GET',
              `/v1/chat/conversations/${unknown}${suffix}`,
              identity.lab.token,
              HOSTS.lab,
            ),
            `unknown ${label}`,
          ),
        );
        const crossing = await expectBareNotFound(
          await send(
            'GET',
            `/v1/chat/conversations/${demoConversation}${suffix}`,
            identity.lab.token,
            HOSTS.lab,
          ),
          `lab session, demo conversation ${label}`,
        );
        expect(sansRequestId(crossing), label).toBe(unknownRead);
        // Positive control: the owning tenant's participant reads its own conversation.
        const own = await send(
          'GET',
          `/v1/chat/conversations/${demoConversation}${suffix}`,
          identity.demo.token,
          HOSTS.demo,
        );
        expect(own.status, `demo participant, own ${label}`).toBe(200);
      }
      // Nothing crossed: tenant A's conversation still holds its one message and tenant B's never got a second.
      const [held] = await adminSql<{ a: number; b: number }[]>`
        select (select count(*)::int from public.chat_messages where conversation_id = ${demoConversation}::uuid) as a,
               (select count(*)::int from public.chat_messages where conversation_id = ${labConversation}::uuid) as b`;
      expect(held).toEqual({ a: 1, b: 1 });

      // The wrong host: a session of one tenant on the other tenant's host is refused before any read.
      await expectHostRefused(
        await send('POST', path, tokens.demoMember, HOSTS.lab, {
          toMembershipId: labOther,
          body: 'Oi',
        }),
        'demo session on the lab host',
      );
      await expectHostRefused(
        await send('POST', path, tokens.labMember, HOSTS.demo, {
          toMembershipId: demoOther,
          body: 'Oi',
        }),
        'lab session on the demo host',
      );
    } finally {
      await removeDirectRows([prefix]);
      await closeJobsSince(since, [tenantIds.demo, tenantIds.lab]);
      for (const restore of restores.reverse()) await restore();
      resetDirectLimiters();
    }
  });

  it('phase 11 sweep: direct with — tenant B’s session on tenant A’s membership id is the bare 404 of an unknown id, beside each tenant’s own 200 and the wrong host (11-08)', async () => {
    const prefix = 'p11with';
    await removeDirectRows([prefix]);
    const restores = [
      await withDirectModules('demo', ['social', 'chat']),
      await withDirectModules('lab', ['social', 'chat']),
    ];
    resetDirectLimiters();
    try {
      const identity = await sharedDirectIdentity(prefix);
      const demoOther = await membershipIdOf(tenantIds.demo, 'member@rede-demo.local');
      const labOther = await membershipIdOf(tenantIds.lab, 'member@rede-lab.local');
      const withPath = (id: string) => `/v1/chat/direct/with/${id}`;

      // Positive controls: each tenant's own member answers 200 with that member's own name, on its own host.
      const demoRead = await send('GET', withPath(demoOther), identity.demo.token, HOSTS.demo);
      expect(demoRead.status).toBe(200);
      const demoAnswer = (await demoRead.json()) as {
        conversationId: string | null;
        other: { membershipId: string };
        composer: string;
      };
      expect(demoAnswer.other.membershipId).toBe(demoOther);
      expect(demoAnswer.conversationId).toBeNull();
      expect(demoAnswer.composer).toBe('open');
      const labRead = await send('GET', withPath(labOther), identity.lab.token, HOSTS.lab);
      expect(labRead.status).toBe(200);
      expect(
        ((await labRead.json()) as { other: { membershipId: string } }).other.membershipId,
      ).toBe(labOther);

      // Negatives: the other tenant's membership id is the bare 404 of an id that exists nowhere.
      const unknown = sansRequestId(
        await expectBareNotFound(
          await send('GET', withPath(crypto.randomUUID()), identity.lab.token, HOSTS.lab),
          'unknown id',
        ),
      );
      const labAskingDemo = await expectBareNotFound(
        await send('GET', withPath(demoOther), identity.lab.token, HOSTS.lab),
        'lab session, demo membership id',
      );
      const demoAskingLab = await expectBareNotFound(
        await send('GET', withPath(labOther), identity.demo.token, HOSTS.demo),
        'demo session, lab membership id',
      );
      expect(sansRequestId(labAskingDemo)).toBe(unknown);
      expect(sansRequestId(demoAskingLab)).toBe(unknown);
      // The negatives carry no name or id of the other tenant.
      for (const text of [labAskingDemo, demoAskingLab]) {
        expect(text).not.toContain(demoOther);
        expect(text).not.toContain(labOther);
      }

      // The wrong host: a session of one tenant on the other tenant's host is refused before any read.
      await expectHostRefused(
        await send('GET', withPath(labOther), tokens.demoMember, HOSTS.lab),
        'demo session on the lab host',
      );
      await expectHostRefused(
        await send('GET', withPath(demoOther), tokens.labMember, HOSTS.demo),
        'lab session on the demo host',
      );
    } finally {
      await removeDirectRows([prefix]);
      for (const restore of restores.reverse()) await restore();
      resetDirectLimiters();
    }
  });

  it('phase 11 sweep: direct list — a user with memberships in both tenants lists only the request tenant’s conversations, and tenant B’s session gets the bare 404 of an unknown id on tenant A’s conversation detail, beside each positive control and the wrong host (11-10)', async () => {
    const prefix = 'p11list';
    await removeDirectRows([prefix]);
    const restores = [
      await withDirectModules('demo', ['social', 'chat']),
      await withDirectModules('lab', ['social', 'chat']),
    ];
    resetDirectLimiters();
    try {
      const identity = await sharedDirectIdentity(prefix);
      const demoOther = await membershipIdOf(tenantIds.demo, 'member@rede-demo.local');
      const labOther = await membershipIdOf(tenantIds.lab, 'member@rede-lab.local');
      const sendPath = '/v1/chat/direct/messages';
      const inDemo = await send('POST', sendPath, identity.demo.token, HOSTS.demo, {
        toMembershipId: demoOther,
        body: 'Oi, demo',
      });
      expect(inDemo.status).toBe(201);
      const demoConversation = ((await inDemo.json()) as { conversationId: string }).conversationId;
      const inLab = await send('POST', sendPath, identity.lab.token, HOSTS.lab, {
        toMembershipId: labOther,
        body: 'Oi, lab',
      });
      expect(inLab.status).toBe(201);
      const labConversation = ((await inLab.json()) as { conversationId: string }).conversationId;

      // Positive controls: each host lists its own conversation, and only that one.
      type Listed = { rows: { conversationId: string }[] };
      const demoList = await send('GET', '/v1/chat/direct', identity.demo.token, HOSTS.demo);
      expect(demoList.status).toBe(200);
      const demoRows = ((await demoList.json()) as Listed).rows.map((row) => row.conversationId);
      expect(demoRows).toEqual([demoConversation]);
      const labList = await send('GET', '/v1/chat/direct', identity.lab.token, HOSTS.lab);
      expect(labList.status).toBe(200);
      const labRows = ((await labList.json()) as Listed).rows.map((row) => row.conversationId);
      expect(labRows).toEqual([labConversation]);
      // Positive control on the detail: the owning tenant's participant reads its own conversation.
      const ownDetail = await send(
        'GET',
        `/v1/chat/direct/${demoConversation}`,
        identity.demo.token,
        HOSTS.demo,
      );
      expect(ownDetail.status).toBe(200);

      // Negatives: tenant B's session on tenant A's conversation id is the bare 404 of an unknown id.
      const unknownAnswer = sansRequestId(
        await expectBareNotFound(
          await send(
            'GET',
            `/v1/chat/direct/${crypto.randomUUID()}`,
            identity.lab.token,
            HOSTS.lab,
          ),
          'unknown id',
        ),
      );
      const crossing = await expectBareNotFound(
        await send('GET', `/v1/chat/direct/${demoConversation}`, identity.lab.token, HOSTS.lab),
        'lab session, demo conversation detail',
      );
      expect(sansRequestId(crossing)).toBe(unknownAnswer);
      expect(crossing).not.toContain(demoConversation);

      // The wrong host: a session of one tenant on the other tenant's host is refused before any read.
      await expectHostRefused(
        await send('GET', '/v1/chat/direct', tokens.demoMember, HOSTS.lab),
        'demo session on the lab host, list',
      );
      await expectHostRefused(
        await send('GET', `/v1/chat/direct/${labConversation}`, tokens.labMember, HOSTS.demo),
        'lab session on the demo host, detail',
      );
    } finally {
      await removeDirectRows([prefix]);
      for (const restore of restores.reverse()) await restore();
      resetDirectLimiters();
    }
  });

  it('phase 11 sweep: direct voice — tenant B’s session cannot send a recording to tenant A’s membership id nor use tenant A’s recording, each the answer of an unknown id, beside the positive controls and the wrong host (11-12)', async ({
    skip,
  }) => {
    skip(!hasFfmpeg, 'ffmpeg is not on PATH (pgTAP 236 and 240 cover the gate)');
    const prefix = 'p11voice';
    await removeDirectRows([prefix]);
    const restores = [
      await withDirectModules('demo', ['social', 'chat']),
      await withDirectModules('lab', ['social', 'chat']),
    ];
    resetDirectLimiters();
    let identityId = '';
    try {
      const identity = await sharedDirectIdentity(prefix);
      identityId = identity.userId;
      const demoOther = await membershipIdOf(tenantIds.demo, 'member@rede-demo.local');
      const labOther = await membershipIdOf(tenantIds.lab, 'member@rede-lab.local');
      const path = '/v1/chat/direct/voice-messages';
      const demoTake = await readyVoiceAsset(identity.demo.token, 'voice-2s.webm', HOSTS.demo);
      const labTake = await readyVoiceAsset(identity.lab.token, 'voice-2s.webm', HOSTS.lab);
      const demoSpare = await readyVoiceAsset(identity.demo.token, 'voice-2s.mp4', HOSTS.demo);
      const labSpare = await readyVoiceAsset(identity.lab.token, 'voice-2s.mp4', HOSTS.lab);
      const unknown = crypto.randomUUID();

      // Positive controls: the same shape inside each tenant is accepted and stores one message per tenant.
      const inDemo = await send('POST', path, identity.demo.token, HOSTS.demo, {
        toMembershipId: demoOther,
        mediaId: demoTake,
      });
      expect(inDemo.status).toBe(201);
      const inLab = await send('POST', path, identity.lab.token, HOSTS.lab, {
        toMembershipId: labOther,
        mediaId: labTake,
      });
      expect(inLab.status).toBe(201);

      // Negatives, the target: tenant B's session on tenant A's membership id (and the mirror) is the bare 404 of an unknown id.
      const unknownTarget = sansRequestId(
        await expectBareNotFound(
          await send('POST', path, identity.lab.token, HOSTS.lab, {
            toMembershipId: unknown,
            mediaId: labSpare,
          }),
          'unknown membership id',
        ),
      );
      const labToDemo = await expectBareNotFound(
        await send('POST', path, identity.lab.token, HOSTS.lab, {
          toMembershipId: demoOther,
          mediaId: labSpare,
        }),
        'lab session, demo membership id',
      );
      const demoToLab = await expectBareNotFound(
        await send('POST', path, identity.demo.token, HOSTS.demo, {
          toMembershipId: labOther,
          mediaId: demoSpare,
        }),
        'demo session, lab membership id',
      );
      expect(sansRequestId(labToDemo)).toBe(unknownTarget);
      expect(sansRequestId(demoToLab)).toBe(unknownTarget);

      // Negatives, the recording: tenant A's take is the `voice_invalid` of an unknown asset for tenant B, and the mirror.
      const voiceInvalid = async (res: Response, label: string): Promise<string> => {
        const text = await res.text();
        expect(res.status, `${label}: ${text}`).toBe(400);
        const body = JSON.parse(text) as Envelope;
        expect(body.error.code, label).toBe('VALIDATION_FAILED');
        expect(body.error.details, label).toEqual({ chat: 'voice_invalid' });
        return sansRequestId(text);
      };
      const unknownAsset = await voiceInvalid(
        await send('POST', path, identity.lab.token, HOSTS.lab, {
          toMembershipId: labOther,
          mediaId: unknown,
        }),
        'unknown asset',
      );
      expect(
        await voiceInvalid(
          await send('POST', path, identity.lab.token, HOSTS.lab, {
            toMembershipId: labOther,
            mediaId: demoSpare,
          }),
          'lab session, demo recording',
        ),
      ).toBe(unknownAsset);
      expect(
        await voiceInvalid(
          await send('POST', path, identity.demo.token, HOSTS.demo, {
            toMembershipId: demoOther,
            mediaId: labSpare,
          }),
          'demo session, lab recording',
        ),
      ).toBe(unknownAsset);

      // Nothing crossed: each tenant holds exactly its own message and the spares were never stored.
      const [held] = await adminSql<{ taken: number; spare: number }[]>`
          select (select count(*)::int from public.chat_messages
                   where media_asset_id in (${demoTake}::uuid, ${labTake}::uuid)) as taken,
                 (select count(*)::int from public.chat_messages
                   where media_asset_id in (${demoSpare}::uuid, ${labSpare}::uuid)) as spare`;
      expect(held).toEqual({ taken: 2, spare: 0 });

      // The wrong host: a session of one tenant on the other tenant's host is refused before any read.
      await expectHostRefused(
        await send('POST', path, tokens.demoMember, HOSTS.lab, {
          toMembershipId: labOther,
          mediaId: labSpare,
        }),
        'demo session on the lab host',
      );
      await expectHostRefused(
        await send('POST', path, tokens.labMember, HOSTS.demo, {
          toMembershipId: demoOther,
          mediaId: demoSpare,
        }),
        'lab session on the demo host',
      );
    } finally {
      await removeVoiceRows(identityId ? [identityId] : []);
      await removeDirectRows([prefix]);
      for (const restore of restores.reverse()) await restore();
      resetDirectLimiters();
    }
  });
});

/**
 * 11-27 (D-733, T-11-34, T-11-01): the block and unblock by MEMBERSHIP id, asked the isolation question with a session
 * of each tenant. Written BEFORE the two inventory entries of `isolation-inventory.ts`.
 */
describe('phase 11 sweep (11-27)', () => {
  it('phase 11 sweep: block by membership — tenant B’s session on tenant A’s membership id is the CANNOT_BLOCK of an unknown id and blocks nobody, its unblock is the changed false of nobody, beside each tenant’s own 200 and the wrong host (11-27)', async () => {
    const prefix = 'p11blkm';
    await removeDirectRows([prefix]);
    try {
      const identity = await sharedDirectIdentity(prefix);
      const demoOther = await membershipIdOf(tenantIds.demo, 'member@rede-demo.local');
      const labOther = await membershipIdOf(tenantIds.lab, 'member@rede-lab.local');
      const blockPath = (membershipId: string) => `/v1/blocks/members/${membershipId}`;
      const blockRows = async () =>
        adminSql<{ tenant_id: string }[]>`
          select tenant_id::text from public.member_blocks
           where blocker_user_id = ${identity.userId}::uuid`;

      // Negatives first: the other tenant's membership id is the same 400 as an unknown one, on either lane.
      const refusal = async (res: Response, label: string): Promise<string> => {
        const text = await res.text();
        expect(res.status, `${label}: ${text}`).toBe(400);
        expect(JSON.parse(text).error.code, label).toBe('CANNOT_BLOCK');
        return sansRequestId(text);
      };
      const unknownAnswer = await refusal(
        await send('POST', blockPath(crypto.randomUUID()), identity.lab.token, HOSTS.lab),
        'unknown id',
      );
      expect(
        await refusal(
          await send('POST', blockPath(demoOther), identity.lab.token, HOSTS.lab),
          'lab session, demo membership id',
        ),
      ).toBe(unknownAnswer);
      expect(
        await refusal(
          await send('POST', blockPath(labOther), identity.demo.token, HOSTS.demo),
          'demo session, lab membership id',
        ),
      ).toBe(unknownAnswer);
      expect(await blockRows()).toEqual([]);

      // The wrong host: a session of one tenant on the other tenant's host is refused before any read.
      await expectHostRefused(
        await send('POST', blockPath(labOther), tokens.demoMember, HOSTS.lab),
        'POST block by membership, demo session on the lab host',
      );
      await expectHostRefused(
        await send('DELETE', blockPath(labOther), tokens.demoMember, HOSTS.lab),
        'DELETE block by membership, demo session on the lab host',
      );
      await expectHostRefused(
        await send('POST', blockPath(demoOther), tokens.labMember, HOSTS.demo),
        'POST block by membership, lab session on the demo host',
      );
      expect(await blockRows()).toEqual([]);

      // Positive controls: each tenant's own membership id blocks, in that tenant only.
      for (const [host, token, target] of [
        [HOSTS.demo, identity.demo.token, demoOther],
        [HOSTS.lab, identity.lab.token, labOther],
      ] as const) {
        const done = await send('POST', blockPath(target), token, host);
        expect(done.status, host).toBe(200);
        expect(await done.json(), host).toEqual({ changed: true });
      }
      expect((await blockRows()).map((row) => row.tenant_id).sort()).toEqual(
        [tenantIds.demo, tenantIds.lab].sort(),
      );

      // The unblock across the tenants lifts nothing and says the same as an unknown id.
      const unknownLift = await send(
        'DELETE',
        blockPath(crypto.randomUUID()),
        identity.lab.token,
        HOSTS.lab,
      );
      expect(await unknownLift.json()).toEqual({ changed: false });
      const crossLift = await send('DELETE', blockPath(demoOther), identity.lab.token, HOSTS.lab);
      expect(crossLift.status).toBe(200);
      expect(await crossLift.json()).toEqual({ changed: false });
      expect(await blockRows()).toHaveLength(2);

      // Each tenant lifts its own and only its own.
      const labLift = await send('DELETE', blockPath(labOther), identity.lab.token, HOSTS.lab);
      expect(await labLift.json()).toEqual({ changed: true });
      expect((await blockRows()).map((row) => row.tenant_id)).toEqual([tenantIds.demo]);
      const demoLift = await send('DELETE', blockPath(demoOther), identity.demo.token, HOSTS.demo);
      expect(await demoLift.json()).toEqual({ changed: true });
      expect(await blockRows()).toEqual([]);
    } finally {
      await removeDirectRows([prefix]);
    }
  });
});

describe('phase 11.1 sweep (11.1-09)', () => {
  it('phase 11.1 sweep: story highlight open-counts — the demo admin naming a lab community id gets no row for it beside the demo positive control, and the demo session on the lab host is refused (11.1-09)', async () => {
    const created: string[] = [];
    try {
      const labAdminUser = await userIdOf('admin@rede-lab.local');
      const [labCommunity] = await adminSql<{ id: string }[]>`
        insert into public.communities (tenant_id, name, slug, kind, status, created_by_user_id)
        values (${tenantIds.lab}::uuid, ${`p111-open-${RUN}`}, ${`p111-open-${RUN}`}, 'organization', 'active', ${labAdminUser}::uuid)
        returning id::text as id`;
      const labId = labCommunity?.id ?? '';
      expect(labId, 'throwaway lab community').not.toBe('');
      created.push(labId);
      const demoCreated = await send('POST', '/v1/communities', tokens.demoAdmin, HOSTS.demo, {
        name: `p111-open-${RUN}`,
      });
      expect(demoCreated.status).toBe(201);
      const demoId = ((await demoCreated.json()) as { id: string }).id;
      created.push(demoId);

      const counts = async (ids: string[], token: string, host: string) =>
        send(
          'GET',
          `/v1/stories/highlights/open-counts?communityIds=${ids.join(',')}`,
          token,
          host,
        );

      const res = await counts([labId, demoId], tokens.demoAdmin, HOSTS.demo);
      expect(res.status, await res.clone().text()).toBe(200);
      const items = ((await res.json()) as { items: { communityId: string }[] }).items;
      expect(items.map((item) => item.communityId)).toEqual([demoId]);

      await expectHostRefused(
        await counts([demoId], tokens.demoAdmin, HOSTS.lab),
        'open-counts, demo session on the lab host',
      );
      const asMember = await counts([demoId], tokens.demoMember, HOSTS.demo);
      expect(asMember.status, 'a member is refused').toBe(403);
    } finally {
      if (created.length > 0) {
        await adminSql`delete from public.communities where id = any (${created}::uuid[])`;
      }
    }
  });
});

describe('phase 12.6 sweep (12.6-05)', () => {
  it('author grid sweep: the count and the author list of another tenant’s membership id are the bare 404 of an unknown uuid beside their own-tenant positive control; the host mismatch is refused and an anonymous call is refused (GRID-16, TENANT-05)', async () => {
    const restoreDemo = await withSocialEnabled('demo');
    const restoreLab = await withSocialEnabled('lab');
    const caption = `Varredura da grade ${RUN}`;
    try {
      const labMemberUser = await userIdOf('member@rede-lab.local');
      const demoMemberUser = await userIdOf('member@rede-demo.local');
      await adminSql`
        insert into public.feed_posts (tenant_id, author_user_id, caption, visibility)
        values (${tenantIds.lab}::uuid, ${labMemberUser}::uuid, ${caption}, 'followers'),
               (${tenantIds.demo}::uuid, ${demoMemberUser}::uuid, ${caption}, 'followers')`;

      const countPath = (membershipId: string) => `/v1/feed/authors/${membershipId}/count`;
      const listPath = (membershipId: string) => `/v1/feed?authorId=${membershipId}`;
      const unknown = crypto.randomUUID();

      // The demo session on the demo host asking the LAB member's membership id: the bare 404 of an unknown uuid, on the
      // count route and on the author list alike.
      const unknownCount = sansRequestId(
        await expectBareNotFound(
          await send('GET', countPath(unknown), tokens.demoMember, HOSTS.demo),
          'unknown id, count',
        ),
      );
      const foreignCount = await expectBareNotFound(
        await send('GET', countPath(membershipIds.lab), tokens.demoMember, HOSTS.demo),
        'the lab membership id, count, as a demo member',
      );
      expect(sansRequestId(foreignCount)).toBe(unknownCount);
      const foreignList = await expectBareNotFound(
        await send('GET', listPath(membershipIds.lab), tokens.demoMember, HOSTS.demo),
        'the lab membership id, author list, as a demo member',
      );
      expect(sansRequestId(foreignList)).toBe(unknownCount);
      // The demo admin (a moderator in its own tenant) gets no privilege across the lane either.
      const foreignAdmin = await expectBareNotFound(
        await send('GET', countPath(membershipIds.lab), tokens.demoAdmin, HOSTS.demo),
        'the lab membership id, count, as the demo admin',
      );
      expect(sansRequestId(foreignAdmin)).toBe(unknownCount);
      // ...and the other way round.
      const reverse = await expectBareNotFound(
        await send('GET', countPath(membershipIds.demo), tokens.labMember, HOSTS.lab),
        'the demo membership id, count, as a lab member',
      );
      expect(sansRequestId(reverse)).toBe(unknownCount);
      for (const text of [foreignCount, foreignList, foreignAdmin, reverse]) {
        expect(text).not.toContain(caption);
        expect(text).not.toContain(membershipIds.lab);
        expect(text).not.toContain(membershipIds.demo);
      }

      // Positive control: each member reads their OWN membership id on their own host, and the count equals the list.
      for (const [token, host, membershipId, label] of [
        [tokens.demoMember, HOSTS.demo, membershipIds.demo, 'demo'],
        [tokens.labMember, HOSTS.lab, membershipIds.lab, 'lab'],
      ] as const) {
        const own = await send('GET', countPath(membershipId), token, host);
        expect(own.status, `${label} own count`).toBe(200);
        const { count } = (await own.json()) as { count: number };
        expect(count, `${label} own count is at least the swept post`).toBeGreaterThanOrEqual(1);
        const list = await send('GET', `${listPath(membershipId)}&limit=25`, token, host);
        expect(list.status, `${label} own list`).toBe(200);
        const page = (await list.json()) as {
          items: { caption: string }[];
          nextCursor: string | null;
        };
        expect(page.items.some((item) => item.caption === caption)).toBe(true);
        if (page.nextCursor === null)
          expect(count, `${label} count equals tiles`).toBe(page.items.length);
      }

      // A session presented on another tenant's registered host is refused before any read.
      await expectHostRefused(
        await send('GET', countPath(membershipIds.demo), tokens.demoMember, HOSTS.lab),
        'demo session on the lab host, count',
      );
      await expectHostRefused(
        await send('GET', countPath(membershipIds.lab), tokens.labMember, HOSTS.demo),
        'lab session on the demo host, count',
      );
      // An anonymous call is refused.
      const anonymous = await request(countPath(membershipIds.demo), undefined, {
        [TENANT_HOST_HEADER]: HOSTS.demo,
      });
      expect(anonymous.status).toBe(401);
    } finally {
      await adminSql`delete from public.feed_posts where caption = ${caption}`;
      await restoreLab();
      await restoreDemo();
    }
  });
});

describe('phase 12.7 sweep (12.7-02)', () => {
  it('pin sweep: another tenant’s post id is the bare 404 of an unknown uuid on the pin and the unpin route beside an own-tenant positive control, the lab row stays byte-identical, the host mismatch is refused and an anonymous call is refused (PIN-18, TENANT-05)', async () => {
    const restoreDemo = await withSocialEnabled('demo');
    const restoreLab = await withSocialEnabled('lab');
    const caption = `Varredura do fixar ${RUN}`;
    try {
      const labMemberUser = await userIdOf('member@rede-lab.local');
      const demoMemberUser = await userIdOf('member@rede-demo.local');
      const [labPost, demoPost] = await adminSql<{ id: string; tenant_id: string }[]>`
        insert into public.feed_posts (tenant_id, author_user_id, caption, visibility)
        values (${tenantIds.lab}::uuid, ${labMemberUser}::uuid, ${caption}, 'followers'),
               (${tenantIds.demo}::uuid, ${demoMemberUser}::uuid, ${caption}, 'followers')
        returning id::text as id, tenant_id::text as tenant_id`;
      const labId = labPost?.id ?? '';
      const demoId = demoPost?.id ?? '';
      expect(labId, 'throwaway lab post').not.toBe('');
      expect(demoId, 'throwaway demo post').not.toBe('');

      const pinPath = (postId: string) => `/v1/feed/posts/${postId}/pin`;
      const snapshot = async (postId: string): Promise<string> => {
        const [row] = await adminSql<{ row: string }[]>`
          select row_to_json(p)::text as row from public.feed_posts p where id = ${postId}::uuid`;
        return row?.row ?? '';
      };
      const labBefore = await snapshot(labId);
      const unknown = crypto.randomUUID();

      // The demo member and the demo admin naming the LAB post's id: the bare 404 of an unknown uuid, on both routes.
      const unknownPin = sansRequestId(
        await expectBareNotFound(
          await send('PUT', pinPath(unknown), tokens.demoMember, HOSTS.demo),
          'unknown id, pin',
        ),
      );
      const refused: string[] = [];
      for (const method of ['PUT', 'DELETE']) {
        for (const [token, who] of [
          [tokens.demoMember, 'demo member'],
          [tokens.demoAdmin, 'demo admin'],
        ] as const) {
          const text = await expectBareNotFound(
            await send(method, pinPath(labId), token, HOSTS.demo),
            `${method} the lab post as the ${who}`,
          );
          expect(sansRequestId(text), `${method} ${who}`).toBe(unknownPin);
          refused.push(text);
        }
      }
      const reverse = await expectBareNotFound(
        await send('PUT', pinPath(demoId), tokens.labMember, HOSTS.lab),
        'the demo post as a lab member',
      );
      expect(sansRequestId(reverse)).toBe(unknownPin);
      for (const text of [...refused, reverse]) {
        expect(text).not.toContain(caption);
        expect(text).not.toContain(labId);
        expect(text).not.toContain(demoId);
      }
      expect(await snapshot(labId), 'the lab row is byte-identical').toBe(labBefore);

      // Positive control: the demo member pins and unpins their OWN demo post with 200.
      const own = await send('PUT', pinPath(demoId), tokens.demoMember, HOSTS.demo);
      expect(own.status, `own pin -> ${await own.clone().text()}`).toBe(200);
      expect(await own.json()).toEqual({ pinned: true });
      const ownOff = await send('DELETE', pinPath(demoId), tokens.demoMember, HOSTS.demo);
      expect(ownOff.status).toBe(200);
      expect(await ownOff.json()).toEqual({ pinned: false });
      expect(await snapshot(labId), 'the lab row is still byte-identical').toBe(labBefore);

      // A session presented on another tenant's registered host is refused before any read.
      await expectHostRefused(
        await send('PUT', pinPath(demoId), tokens.demoMember, HOSTS.lab),
        'demo session on the lab host, pin',
      );
      await expectHostRefused(
        await send('DELETE', pinPath(labId), tokens.labMember, HOSTS.demo),
        'lab session on the demo host, unpin',
      );
      // An anonymous call is refused.
      for (const method of ['PUT', 'DELETE']) {
        const res = await api.request(pinPath(demoId), {
          method,
          headers: { [TENANT_HOST_HEADER]: HOSTS.demo },
        });
        expect(res.status, `anonymous ${method}`).toBe(401);
      }
    } finally {
      await adminSql`delete from public.feed_posts where caption = ${caption}`;
      await restoreLab();
      await restoreDemo();
    }
  });
});

describe('phase 12.8 sweep (12.8-04)', () => {
  it('phase 12.8 sweep: post search — a rede-lab member searching a term that exists only in rede-demo posts gets the 200 empty envelope of a term nobody wrote, and the demo member the same the other way round, a rede-demo session on the rede-lab host is refused with TENANT_HOST_MISMATCH beside the same session’s 200 on its own host, and two searches for ONE term fired at once by a demo and a lab session return disjoint id sets, each only its own tenant’s, each negative beside its positive control (12.8-04, SRCH-09, T-12.8-01)', async () => {
    const tag = RUN.toString(36);
    const demoOnly = `acao${tag}demo`;
    const labOnly = `acao${tag}lab`;
    const shared = `acao${tag}comum`;
    const nobody = `nunca${tag}escrito`;
    const prefix = `Varredura da busca ${tag} `;
    // The captions are accented and mixed-case; the searches are not, so the fold is in every read below.
    const caption = (term: string, side: string) =>
      `${prefix}${term.replace('acao', 'Ação')} ${side}`;
    try {
      const demoAuthor = await userIdOf('admin@rede-demo.local');
      const labAuthor = await userIdOf('admin@rede-lab.local');
      const rows = await adminSql<{ id: string; tenant_id: string; caption: string }[]>`
        insert into public.feed_posts (tenant_id, author_user_id, caption, visibility)
        values
          (${tenantIds.demo}::uuid, ${demoAuthor}::uuid, ${caption(demoOnly, 'so da rede demo')}, 'tenant'),
          (${tenantIds.lab}::uuid, ${labAuthor}::uuid, ${caption(labOnly, 'so da rede lab')}, 'tenant'),
          (${tenantIds.demo}::uuid, ${demoAuthor}::uuid, ${caption(shared, 'da rede demo')}, 'tenant'),
          (${tenantIds.lab}::uuid, ${labAuthor}::uuid, ${caption(shared, 'da rede lab')}, 'tenant')
        returning id::text as id, tenant_id::text as tenant_id, caption`;
      const idOf = (tenant: 'demo' | 'lab', term: string): string => {
        const row = rows.find(
          (r) =>
            r.tenant_id === tenantIds[tenant] && r.caption.includes(term.replace('acao', 'Ação')),
        );
        expect(row, `${tenant} post for ${term}`).toBeDefined();
        return row?.id ?? '';
      };
      const demoOnlyId = idOf('demo', demoOnly);
      const labOnlyId = idOf('lab', labOnly);
      const demoSharedId = idOf('demo', shared);
      const labSharedId = idOf('lab', shared);
      expect(
        new Set([demoOnlyId, labOnlyId, demoSharedId, labSharedId]).size,
        'four distinct fixture posts',
      ).toBe(4);

      const searchPath = (term: string) => `/v1/feed?q=${encodeURIComponent(term.toUpperCase())}`;
      type Page = { items: { id: string; caption: string }[]; nextCursor: string | null };
      const read = async (term: string, token: string, host: string, label: string) => {
        const res = await send('GET', searchPath(term), token, host);
        const text = await res.text();
        expect(res.status, `${label}: ${text}`).toBe(200);
        return { text, page: JSON.parse(text) as Page };
      };

      // The envelope a term nobody wrote gets, per tenant: the shape every refusal-by-absence must be identical to.
      const noMatchLab = await read(nobody, tokens.labMember, HOSTS.lab, 'no-match, lab member');
      const noMatchDemo = await read(
        nobody,
        tokens.demoMember,
        HOSTS.demo,
        'no-match, demo member',
      );
      expect(noMatchLab.page).toEqual({ items: [], nextCursor: null });
      expect(Object.keys(noMatchLab.page).sort()).toEqual(['items', 'nextCursor']);
      expect(noMatchDemo.text).toBe(noMatchLab.text);

      // Negative: the lab member searches the term only demo wrote, and the demo member the one only lab wrote.
      const labSeesDemo = await read(
        demoOnly,
        tokens.labMember,
        HOSTS.lab,
        'lab member, demo-only term',
      );
      expect(labSeesDemo.text, 'the lab page for a demo-only term is the no-match page').toBe(
        noMatchLab.text,
      );
      const demoSeesLab = await read(
        labOnly,
        tokens.demoMember,
        HOSTS.demo,
        'demo member, lab-only term',
      );
      expect(demoSeesLab.text, 'the demo page for a lab-only term is the no-match page').toBe(
        noMatchDemo.text,
      );
      // The refused page leaks neither id nor caption.
      for (const text of [labSeesDemo.text, demoSeesLab.text]) {
        expect(text).not.toContain(demoOnlyId);
        expect(text).not.toContain(labOnlyId);
        expect(text).not.toContain(prefix);
      }
      // The demo admin (a moderator in its own tenant) gets no privilege across the lane either.
      const adminSeesLab = await read(
        labOnly,
        tokens.demoAdmin,
        HOSTS.demo,
        'demo admin, lab-only term',
      );
      expect(adminSeesLab.text).toBe(noMatchDemo.text);

      // Positive controls, same block: each member finds the term their own tenant wrote, so the empty pages above are
      // the tenant boundary and not a search that finds nothing.
      const demoOwn = await read(
        demoOnly,
        tokens.demoMember,
        HOSTS.demo,
        'demo member, demo-only term',
      );
      expect(demoOwn.page.items.map((item) => item.id)).toEqual([demoOnlyId]);
      const labOwn = await read(labOnly, tokens.labMember, HOSTS.lab, 'lab member, lab-only term');
      expect(labOwn.page.items.map((item) => item.id)).toEqual([labOnlyId]);

      // A demo session presented on the lab host is refused before any read, beside the same session's 200 at home.
      await expectHostRefused(
        await send('GET', searchPath(demoOnly), tokens.demoMember, HOSTS.lab),
        'demo session on the lab host, search',
      );
      await expectHostRefused(
        await send('GET', searchPath(labOnly), tokens.labMember, HOSTS.demo),
        'lab session on the demo host, search',
      );
      expect((await send('GET', searchPath(demoOnly), tokens.demoMember, HOSTS.demo)).status).toBe(
        200,
      );
      expect((await send('GET', searchPath(labOnly), tokens.labMember, HOSTS.lab)).status).toBe(
        200,
      );
      // An anonymous call is refused.
      const anonymous = await request(searchPath(demoOnly), undefined, {
        [TENANT_HOST_HEADER]: HOSTS.demo,
      });
      expect(anonymous.status).toBe(401);

      // EDGE-SRCH-09: one term, two tenants, at the same instant. Each answer holds only its own tenant's post.
      for (let round = 0; round < 3; round++) {
        const [demoRun, labRun] = await Promise.all([
          read(shared, tokens.demoMember, HOSTS.demo, `parallel demo ${round}`),
          read(shared, tokens.labMember, HOSTS.lab, `parallel lab ${round}`),
        ]);
        const demoIds = demoRun.page.items.map((item) => item.id);
        const labIds = labRun.page.items.map((item) => item.id);
        // Not vacuous: each side found its own post of the shared term.
        expect(demoIds, `demo ids, round ${round}`).toEqual([demoSharedId]);
        expect(labIds, `lab ids, round ${round}`).toEqual([labSharedId]);
        expect(
          demoIds.filter((id) => labIds.includes(id)),
          `disjoint, round ${round}`,
        ).toEqual([]);
        expect(demoRun.text).not.toContain(labSharedId);
        expect(labRun.text).not.toContain(demoSharedId);
      }
    } finally {
      await adminSql`delete from public.feed_posts where caption like ${`${prefix}%`}`;
    }
  });
});
