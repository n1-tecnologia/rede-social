import { stopBoss } from '@rede-social/core/server/jobs/boss';
import { resetFakeVideoInternals } from '@rede-social/core/server/media/video/fake';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adminSql, api, SEED_PASSWORD, signInAs, uploadAvatar, withModuleEnabled } from './setup';

/**
 * GRID-18 and GRID-19 (12.6-02, D-905), against the live local stack through `VIDEO_PROVIDER=fake`.
 *
 * `GET /v1/media/{assetId}/poster` answers a token-only `302` to the provider's signed thumbnail for
 * a READY video the caller may read, behind exactly the gate playback has, and the same bare 404
 * for every other case (never a 409). Mux image billing and a real ready video's poster are the
 * owner's proofs (plan 11); the fake provider cannot prove them.
 */

const DEMO_ADMIN = 'admin@rede-demo.local';
const DEMO_MEMBER = 'member@rede-demo.local';
const LAB_ADMIN = 'admin@rede-lab.local';

let demoAdminToken = '';
let demoMemberToken = '';
let labAdminToken = '';
let demoTenantId = '';
let labTenantId = '';

const createdAssetIds: string[] = [];

type Envelope = { error: { code: string; message: string; details?: Record<string, unknown> } };

const authed = (token: string): Record<string, string> => ({ authorization: `Bearer ${token}` });

const getPoster = (assetId: string, token: string) =>
  api.request(`/v1/media/${assetId}/poster`, { headers: authed(token) });

/** A video asset in a KNOWN state, written directly (the ingest path is 03-06's subject). */
async function seedVideo(
  tenantId: string,
  email: string,
  values: {
    status: 'pending' | 'processing' | 'ready' | 'failed' | 'rejected';
    playbackId?: string | null;
  },
): Promise<string> {
  const rows = await adminSql<{ id: string }[]>`
    insert into public.media_assets
      (tenant_id, owner_user_id, kind, purpose, status, provider, provider_asset_id, playback_id,
       mime, bytes, duration_seconds, aspect_ratio, filename, ready_at)
    select ${tenantId}::uuid, u.id, 'video', 'post', ${values.status}, 'fake',
           ${`fake-${crypto.randomUUID()}`}, ${values.playbackId ?? null},
           'video/mp4', 1048576, 12, '16:9', 'poster.mp4',
           ${values.status === 'ready' ? new Date().toISOString() : null}::timestamptz
      from public.users u where u.email = ${email}
    returning id`;
  const id = rows[0]?.id;
  if (!id) throw new Error(`could not seed a video for ${email}`);
  createdAssetIds.push(id);
  return id;
}

async function cleanup(): Promise<void> {
  for (const id of [...new Set(createdAssetIds)]) {
    await adminSql`delete from public.feed_post_media where media_asset_id = ${id}::uuid`;
    await adminSql`delete from public.stories where media_asset_id = ${id}::uuid`;
    await adminSql`delete from public.media_assets where id = ${id}::uuid`;
  }
  createdAssetIds.length = 0;
}

beforeAll(async () => {
  if (!SEED_PASSWORD) throw new Error('SEED_PASSWORD is required (same value as `pnpm db:seed`)');
  [demoAdminToken, demoMemberToken, labAdminToken] = await Promise.all([
    signInAs(DEMO_ADMIN, SEED_PASSWORD),
    signInAs(DEMO_MEMBER, SEED_PASSWORD),
    signInAs(LAB_ADMIN, SEED_PASSWORD),
  ]);
  const tenants = await adminSql<{ id: string; slug: string }[]>`
    select id, slug from public.tenants where slug in ('rede-demo', 'rede-lab')`;
  demoTenantId = tenants.find((t) => t.slug === 'rede-demo')?.id ?? '';
  labTenantId = tenants.find((t) => t.slug === 'rede-lab')?.id ?? '';
  if (!demoTenantId || !labTenantId) throw new Error('the two seed tenants are not both present');
});

afterAll(async () => {
  await cleanup();
  resetFakeVideoInternals();
  await stopBoss();
  await adminSql.end();
});

describe('poster tracer — a ready video poster is a token-only 302 behind the playback gate', () => {
  it('a READY video the caller may read answers 302 with only a token in the Location', async () => {
    const assetId = await seedVideo(demoTenantId, DEMO_ADMIN, {
      status: 'ready',
      playbackId: 'fake-playback-poster-1',
    });

    const res = await getPoster(assetId, demoMemberToken);
    expect(res.status).toBe(302);
    expect(res.headers.get('cache-control')).toBe('private, max-age=1500');

    const location = res.headers.get('location') ?? '';
    const url = new URL(location);
    expect(url.host).toBe('image.mux.com');
    expect(url.pathname.endsWith('/thumbnail.jpg')).toBe(true);
    expect(url.pathname).toContain('fake-playback-poster-1');
    expect([...url.searchParams.keys()]).toEqual(['token']);
    expect((url.searchParams.get('token') ?? '').length).toBeGreaterThan(0);
    // No body detail: the redirect is the whole answer.
    expect(await res.text()).toBe('');
  });

  it('an unknown id, an image, and a video still processing take the SAME bare 404', async () => {
    const image = await uploadAvatar(demoAdminToken, { purpose: 'post' });
    const processing = await seedVideo(demoTenantId, DEMO_ADMIN, { status: 'processing' });
    const pending = await seedVideo(demoTenantId, DEMO_ADMIN, { status: 'pending' });
    const unknown = crypto.randomUUID();

    const bodies: string[] = [];
    for (const assetId of [unknown, image, processing, pending]) {
      const res = await getPoster(assetId, demoAdminToken);
      expect(res.status, assetId).toBe(404);
      const text = await res.text();
      const error = (JSON.parse(text) as Envelope).error;
      expect(error.code).toBe('NOT_FOUND');
      expect(error.details).toBeUndefined();
      bodies.push(JSON.stringify({ code: error.code, message: error.message }));
    }
    expect(new Set(bodies).size).toBe(1);
  });

  it('failed, rejected, and ready-without-playback, and a soft-deleted video are the same 404', async () => {
    const failed = await seedVideo(demoTenantId, DEMO_ADMIN, { status: 'failed' });
    const rejected = await seedVideo(demoTenantId, DEMO_ADMIN, { status: 'rejected' });
    const noPlayback = await seedVideo(demoTenantId, DEMO_ADMIN, {
      status: 'ready',
      playbackId: null,
    });
    const deleted = await seedVideo(demoTenantId, DEMO_ADMIN, {
      status: 'ready',
      playbackId: 'fake-playback-poster-deleted',
    });
    await adminSql`update public.media_assets set deleted_at = now() where id = ${deleted}::uuid`;

    for (const assetId of [failed, rejected, noPlayback, deleted]) {
      const res = await getPoster(assetId, demoAdminToken);
      expect(res.status, assetId).toBe(404);
      expect(((await res.json()) as Envelope).error.details).toBeUndefined();
    }
  });

  it("another tenant's ready video is the bare 404 beside the owner's 302", async () => {
    const labVideo = await seedVideo(labTenantId, LAB_ADMIN, {
      status: 'ready',
      playbackId: 'fake-playback-poster-lab',
    });
    expect((await getPoster(labVideo, labAdminToken)).status).toBe(302);
    expect((await getPoster(labVideo, demoAdminToken)).status).toBe(404);
  });

  it('an unauthenticated call is refused', async () => {
    const res = await api.request(`/v1/media/${crypto.randomUUID()}/poster`);
    expect(res.status).toBe(401);
  });

  it('a non-uuid id is a 400, not swallowed by the variant route', async () => {
    const res = await getPoster('not-a-uuid', demoAdminToken);
    expect(res.status).toBe(400);
  });
});

describe('poster gate — a hidden video poster is the playback 404 (T-12.6-05)', () => {
  const CAPTION = 'Teste 12.6-02 poster ';
  const restores: Array<() => Promise<void>> = [];
  let alvaroToken = '';
  let marcosToken = '';
  let helenaId = '';

  beforeAll(async () => {
    restores.push(await withModuleEnabled('lab', 'social'));
    [alvaroToken, marcosToken] = await Promise.all([
      signInAs('alvaro.pinheiro@rede-lab.local', SEED_PASSWORD),
      signInAs('marcos.vinicius@rede-lab.local', SEED_PASSWORD),
    ]);
    const [helena] = await adminSql<{ id: string }[]>`
      select id from public.users where email = 'helena.kuster@rede-lab.local'`;
    helenaId = helena?.id ?? '';
    await adminSql`delete from public.feed_posts where caption like ${`${CAPTION}%`}`;
  });

  afterAll(async () => {
    await adminSql`delete from public.feed_posts where caption like ${`${CAPTION}%`}`;
    for (const restore of restores.reverse()) await restore();
  });

  it('a stranger gets the bare 404 for a followers-only video; the follower gets the 302', async () => {
    const asset = await seedVideo(labTenantId, 'helena.kuster@rede-lab.local', {
      status: 'ready',
      playbackId: 'fake-playback-poster-followers',
    });
    const [post] = await adminSql<{ id: string }[]>`
      insert into public.feed_posts (tenant_id, author_user_id, caption, visibility, media_kind)
      values (${labTenantId}::uuid, ${helenaId}::uuid, ${`${CAPTION}followers`}, 'followers', 'video')
      returning id`;
    await adminSql`
      insert into public.feed_post_media (tenant_id, post_id, post_media_kind, media_asset_id, kind, position)
      values (${labTenantId}::uuid, ${post?.id ?? ''}::uuid, 'video', ${asset}::uuid, 'video', 0)`;

    const stranger = await getPoster(asset, marcosToken);
    expect(stranger.status).toBe(404);
    expect(((await stranger.json()) as Envelope).error.details).toBeUndefined();

    const follower = await getPoster(asset, alvaroToken);
    expect(follower.status).toBe(302);
    expect(follower.headers.get('location')).toContain('image.mux.com');
  });
});
