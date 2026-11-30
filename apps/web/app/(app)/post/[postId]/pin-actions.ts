'use server';

import type { FeedPinResult } from '@rede-social/module-feed/contracts';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { pinPost, unpinPost } from '@/lib/feed';

/**
 * 12.7 (PIN-21, D-922, D-924): the two server actions behind the post page's pin row.
 *
 *  1. **They take ONLY a post id.** A Server Function is a public POST endpoint, so the id is
 *     validated as a uuid before any request, and nothing else crosses from the client: no limit, no
 *     direction (the direction is which of the two actions is called), no role. The API re-authorizes
 *     every call with its own author predicate and is the only authorization.
 *  2. **The profile is re-read through `revalidatePath`.** The app holds no data cache (`apiFetch` is
 *     `no-store`), so the Router Cache is the only thing that can go stale, and `revalidatePath`
 *     inside a Server Function clears it. A follower's `/membros/[membershipId]` is not revalidated:
 *     it refetches on the follower's next navigation (`staleTimes.dynamic` is 0), which is the
 *     recorded, accepted edge.
 *  3. **The outcome is one of four shapes**, in `PinActionResult`; the screen turns each into a
 *     catalog key and never reads a raw refusal.
 *
 * A `'use server'` module may export only async functions and types, so the shared helpers below are
 * not exported.
 */

export type PinActionResult =
  | { ok: true; pinned: boolean }
  | { ok: false; code: 'limit'; limit: number }
  | { ok: false; code: 'not_found' | 'generic' };

/** The post id every pin action takes. A uuid or nothing. */
const postIdSchema = z.uuid();

async function run(
  postId: string,
  call: (id: string) => Promise<FeedPinResult>,
): Promise<PinActionResult> {
  const id = postIdSchema.safeParse(postId);
  if (!id.success) return { ok: false, code: 'not_found' };

  try {
    const outcome = await call(id.data);
    // The profile grid and the post's own page (a member may hold a share link to it) are re-read.
    revalidatePath('/perfil');
    revalidatePath(`/post/${id.data}`);
    return { ok: true, pinned: outcome.pinned };
  } catch (error) {
    console.error('feed.post.pin_failed', { error: String(error) });
    return { ok: false, code: 'generic' };
  }
}

/** Pin the caller's OWN post on their profile (the API caps the count and answers the limit). */
export async function pinPostAction(postId: string): Promise<PinActionResult> {
  return run(postId, pinPost);
}

/** Unpin the caller's OWN post. Idempotent at the API. */
export async function unpinPostAction(postId: string): Promise<PinActionResult> {
  return run(postId, unpinPost);
}
