import { readdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getSortedRoutes } from 'next/dist/shared/lib/router/utils/sorted-routes';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiFetch } from '@/lib/api';
import { GET as variantGET } from '../[variant]/route';
import { GET } from './route';

/**
 * 12.6-02 (GRID-18, D-905): `GET /v1/media/{assetId}/poster`, the same-origin path a profile grid tile's
 * `<img>` goes through. Like the variant proxy it never reads the browser's headers, calls the API with
 * `redirect: 'manual'` and forwards ONLY the `location` and the API's `cache-control` of a 302.
 *
 *  - P1: a 302 is forwarded with its Location (signed token included, as a header only) and cache header;
 *  - P2: the API call is on the exact `/poster` path with `redirect: 'manual'`;
 *  - P3: a 404 passes through, a 5xx is 502, a thrown transport is 502, all `no-store`;
 *  - P4: a non-uuid asset is 404 with ZERO API calls;
 *  - P5 (assumption A4): the static `poster` segment resolves to THIS handler, not to `[variant]`.
 *
 * What is stubbed: the transport (`apiFetch`). What is real: the handler.
 */

vi.mock('@/lib/api', () => ({ apiFetch: vi.fn() }));

const ID = '0b000000-0000-4000-8000-0000000000c1';
const SIGNED = 'https://image.mux.com/pb1/thumbnail.jpg?token=jwt.signed.value';
const CACHE = 'private, max-age=1500';

const redirectAnswer = () =>
  new Response(null, { status: 302, headers: { location: SIGNED, 'cache-control': CACHE } });

const call = (assetId: string) =>
  GET(new Request(`http://web.test/v1/media/${assetId}/poster`), {
    params: Promise.resolve({ assetId }),
  });

beforeEach(() => {
  vi.resetAllMocks();
});

describe('GET /v1/media/{assetId}/poster', () => {
  it('P1 + P2: a 302 is forwarded with its Location and cache header, on the exact poster path', async () => {
    vi.mocked(apiFetch).mockResolvedValue(redirectAnswer());
    const res = await call(ID);
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(SIGNED);
    expect(res.headers.get('cache-control')).toBe(CACHE);
    expect(await res.text()).toBe('');
    expect(apiFetch).toHaveBeenCalledTimes(1);
    expect(vi.mocked(apiFetch).mock.calls[0]).toEqual([
      `/v1/media/${ID}/poster`,
      { redirect: 'manual' },
    ]);
  });

  it('a 302 without a cache-control keeps the answer private', async () => {
    vi.mocked(apiFetch).mockResolvedValue(
      new Response(null, { status: 302, headers: { location: SIGNED } }),
    );
    const res = await call(ID);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
  });

  it('P3: a 404 passes through unchanged and a 500 is 502, both no-store, no Location', async () => {
    vi.mocked(apiFetch).mockResolvedValue(new Response(null, { status: 404 }));
    const notFound = await call(ID);
    expect(notFound.status).toBe(404);
    expect(notFound.headers.get('cache-control')).toBe('no-store');
    expect(notFound.headers.get('location')).toBeNull();

    vi.mocked(apiFetch).mockResolvedValue(new Response(null, { status: 500 }));
    const failed = await call(ID);
    expect(failed.status).toBe(502);
    expect(failed.headers.get('cache-control')).toBe('no-store');
  });

  it('P3: a thrown transport is 502 no-store and the log line never carries the token', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(apiFetch).mockRejectedValue(new Error('connect ECONNREFUSED'));
    const res = await call(ID);
    expect(res.status).toBe(502);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(JSON.stringify(spy.mock.calls)).not.toContain('token=');
    spy.mockRestore();
  });

  it('P4: a non-uuid asset is 404 no-store with zero API calls', async () => {
    for (const assetId of ['not-a-uuid', '../poster', `${ID}x`]) {
      const res = await call(assetId);
      expect(res.status).toBe(404);
      expect(res.headers.get('cache-control')).toBe('no-store');
    }
    expect(apiFetch).not.toHaveBeenCalled();
  });
});

describe('route precedence: the static poster segment wins over [variant] (assumption A4)', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const assetDir = dirname(here);

  it('P5: both segments exist side by side under [assetId], and Next sorts the static one first', () => {
    const segments = readdirSync(assetDir);
    expect(segments).toContain('poster');
    expect(segments).toContain('[variant]');

    const routes = getSortedRoutes([
      '/v1/media/[assetId]/[variant]',
      '/v1/media/[assetId]/poster',
      '/v1/media/[assetId]',
    ]);
    expect(routes.indexOf('/v1/media/[assetId]/poster')).toBeLessThan(
      routes.indexOf('/v1/media/[assetId]/[variant]'),
    );
  });

  it('P5: the two modules are distinct handlers, and `poster` through [variant] would be a 404', async () => {
    expect(GET).not.toBe(variantGET);
    // Were the variant handler to receive `poster` it would refuse it without an API call: the segment is
    // outside the width ladder. That is exactly why the static route must win.
    const res = await variantGET(new Request(`http://web.test/v1/media/${ID}/poster`), {
      params: Promise.resolve({ assetId: ID, variant: 'poster' }),
    });
    expect(res.status).toBe(404);
    expect(apiFetch).not.toHaveBeenCalled();
  });
});
