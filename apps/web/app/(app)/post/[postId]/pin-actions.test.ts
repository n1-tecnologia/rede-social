import { readFileSync } from 'node:fs';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiClientError } from '@/lib/bootstrap';
import { pinPost, unpinPost } from '@/lib/feed';
import { pinPostAction, unpinPostAction } from './pin-actions';

/**
 * 12.7 (PIN-21, PIN-23, D-916, D-922, D-924): the two server actions behind the post page's pin row.
 * The claims: a success answers `{ ok: true, pinned }` and re-reads BOTH the profile and the post's
 * own page; an id that is not a uuid never reaches the API; a failure revalidates nothing.
 */

vi.mock('@/lib/api', () => ({ apiFetch: vi.fn() }));
vi.mock('@/lib/feed', () => ({ pinPost: vi.fn(), unpinPost: vi.fn() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', () => ({
  redirect: vi.fn((path: string) => {
    throw new Error(`redirect:${path}`);
  }),
}));

const POST_ID = '11111111-1111-4111-8111-111111111111';

const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);

beforeEach(() => {
  vi.mocked(pinPost).mockReset();
  vi.mocked(unpinPost).mockReset();
  vi.mocked(revalidatePath).mockClear();
  vi.mocked(redirect).mockClear();
  logged.mockClear();
});

describe('the success path', () => {
  it('S1: pinPostAction answers pinned true and revalidates the profile and the post page', async () => {
    vi.mocked(pinPost).mockResolvedValue({ pinned: true });
    await expect(pinPostAction(POST_ID)).resolves.toEqual({ ok: true, pinned: true });
    expect(pinPost).toHaveBeenCalledWith(POST_ID);
    expect(unpinPost).not.toHaveBeenCalled();
    expect(revalidatePath).toHaveBeenCalledTimes(2);
    expect(revalidatePath).toHaveBeenCalledWith('/perfil');
    expect(revalidatePath).toHaveBeenCalledWith(`/post/${POST_ID}`);
  });

  it('S2: unpinPostAction answers pinned false and revalidates the profile and the post page', async () => {
    vi.mocked(unpinPost).mockResolvedValue({ pinned: false });
    await expect(unpinPostAction(POST_ID)).resolves.toEqual({ ok: true, pinned: false });
    expect(unpinPost).toHaveBeenCalledWith(POST_ID);
    expect(pinPost).not.toHaveBeenCalled();
    expect(revalidatePath).toHaveBeenCalledTimes(2);
    expect(revalidatePath).toHaveBeenCalledWith('/perfil');
    expect(revalidatePath).toHaveBeenCalledWith(`/post/${POST_ID}`);
  });

  it('S3: an id that is not a uuid is not_found and makes no request, in both directions', async () => {
    await expect(pinPostAction('not-a-uuid')).resolves.toEqual({ ok: false, code: 'not_found' });
    await expect(unpinPostAction('../../x')).resolves.toEqual({ ok: false, code: 'not_found' });
    expect(pinPost).not.toHaveBeenCalled();
    expect(unpinPost).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('S4: a rejected call with no known refusal is the generic failure and revalidates nothing', async () => {
    vi.mocked(pinPost).mockRejectedValue(new Error('socket hang up'));
    vi.mocked(unpinPost).mockRejectedValue(new Error('socket hang up'));
    await expect(pinPostAction(POST_ID)).resolves.toEqual({ ok: false, code: 'generic' });
    await expect(unpinPostAction(POST_ID)).resolves.toEqual({ ok: false, code: 'generic' });
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});

/** Both directions run the same cases: the direction is which action is called, nothing else. */
const DIRECTIONS = [
  { name: 'pinPostAction', action: pinPostAction, client: pinPost, event: 'feed.post.pin_failed' },
  {
    name: 'unpinPostAction',
    action: unpinPostAction,
    client: unpinPost,
    event: 'feed.post.unpin_failed',
  },
] as const;

describe.each(DIRECTIONS)('$name - the refusal mapping', ({ action, client, event }) => {
  it('R1: the typed limit carries the SERVER number (3 and 5, so a hard-coded 3 fails)', async () => {
    for (const limit of [3, 5]) {
      vi.mocked(client).mockRejectedValueOnce(
        new ApiClientError(400, 'VALIDATION_FAILED', { pin: 'limit_reached', limit }),
      );
      await expect(action(POST_ID)).resolves.toEqual({ ok: false, code: 'limit', limit });
    }
    expect(revalidatePath).not.toHaveBeenCalled();
    expect(logged).not.toHaveBeenCalled();
  });

  it('R2: a 400 whose limit is a string, missing, or whose pin code differs is generic', async () => {
    const shapes: Array<Record<string, unknown> | undefined> = [
      { pin: 'limit_reached', limit: '3' },
      { pin: 'limit_reached' },
      { pin: 'other', limit: 3 },
      undefined,
    ];
    for (const details of shapes) {
      vi.mocked(client).mockRejectedValueOnce(
        new ApiClientError(400, 'VALIDATION_FAILED', details),
      );
      await expect(action(POST_ID)).resolves.toEqual({ ok: false, code: 'generic' });
    }
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('R3: a bare 404 is not_found and logs nothing', async () => {
    vi.mocked(client).mockRejectedValueOnce(new ApiClientError(404, 'NOT_FOUND'));
    await expect(action(POST_ID)).resolves.toEqual({ ok: false, code: 'not_found' });
    expect(revalidatePath).not.toHaveBeenCalled();
    expect(logged).not.toHaveBeenCalled();
  });

  it('R4: a refusal the bootstrap map knows redirects, and the redirect is not swallowed', async () => {
    vi.mocked(client).mockRejectedValueOnce(new ApiClientError(401, 'UNAUTHORIZED'));
    await expect(action(POST_ID)).rejects.toThrow('redirect:/entrar');
    expect(redirect).toHaveBeenCalledWith('/entrar');
    vi.mocked(client).mockRejectedValueOnce(new ApiClientError(403, 'TENANT_SUSPENDED'));
    await expect(action(POST_ID)).rejects.toThrow('redirect:/auth/suspended');
    expect(revalidatePath).not.toHaveBeenCalled();
    expect(logged).not.toHaveBeenCalled();
  });

  it('R5: an unknown 500 is generic and logs the error string only', async () => {
    const error = new ApiClientError(500, 'INTERNAL');
    vi.mocked(client).mockRejectedValueOnce(error);
    await expect(action(POST_ID)).resolves.toEqual({ ok: false, code: 'generic' });
    expect(logged).toHaveBeenCalledTimes(1);
    expect(logged).toHaveBeenCalledWith(event, { error: String(error) });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('R6: a non-API error is generic with the same log', async () => {
    const error = new Error('socket hang up');
    vi.mocked(client).mockRejectedValueOnce(error);
    await expect(action(POST_ID)).resolves.toEqual({ ok: false, code: 'generic' });
    expect(logged).toHaveBeenCalledWith(event, { error: String(error) });
    expect(redirect).not.toHaveBeenCalled();
  });
});

describe('the source of the action file', () => {
  const source = readFileSync(new URL('./pin-actions.ts', import.meta.url), 'utf8');
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

  it('G1: holds no numeric literal for the limit', () => {
    expect(code).not.toMatch(/limit\s*(?:[:=]|===?|!==?|[<>]=?)\s*\d/);
    // The only numbers in the file are the two HTTP statuses it reads.
    expect(
      [...code.matchAll(/\b\d+\b/g)].map((m) => m[0]).filter((n) => n !== '400' && n !== '404'),
    ).toEqual([]);
  });

  it('G2: calls redirect only after the try/catch, never inside it', () => {
    const closing = code.lastIndexOf('} catch');
    expect(closing).toBeGreaterThan(-1);
    expect(code).toContain('redirect(');
    const afterCatch = code.slice(closing);
    expect(afterCatch).toMatch(/\n {2}\}\n\n {2}if \(refusal\) redirect\(refusal\);/);
    expect(code.slice(0, closing)).not.toContain('redirect(');
  });

  it('G3: every log call interpolates only String(error)', () => {
    const calls = code.match(/console\.error\([^)]*\)[^;]*;/g) ?? [];
    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) expect(call).toMatch(/\{ error: String\(error\) \}/);
  });
});
