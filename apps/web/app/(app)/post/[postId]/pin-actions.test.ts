import { revalidatePath } from 'next/cache';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { pinPost, unpinPost } from '@/lib/feed';
import { pinPostAction, unpinPostAction } from './pin-actions';

/**
 * 12.7 (PIN-21, PIN-23, D-916, D-922, D-924): the two server actions behind the post page's pin row.
 * The claims: a success answers `{ ok: true, pinned }` and re-reads BOTH the profile and the post's
 * own page; an id that is not a uuid never reaches the API; a failure revalidates nothing.
 */

vi.mock('@/lib/feed', () => ({ pinPost: vi.fn(), unpinPost: vi.fn() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

const POST_ID = '11111111-1111-4111-8111-111111111111';

const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);

beforeEach(() => {
  vi.mocked(pinPost).mockReset();
  vi.mocked(unpinPost).mockReset();
  vi.mocked(revalidatePath).mockClear();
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
