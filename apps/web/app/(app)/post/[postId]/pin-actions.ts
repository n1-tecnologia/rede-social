'use server';

import { FEED_PIN_LIMIT_REACHED, type FeedPinResult } from '@rede-social/module-feed/contracts';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { ApiClientError, bootstrapRedirectPath } from '@/lib/bootstrap';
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
 *     catalog key and never reads a raw refusal. The typed limit refusal (400, `details.pin` is the
 *     contract's `limit_reached`) carries the SERVER's number, narrowed with `typeof` and never
 *     defaulted: the web holds no constant for the limit. A bare 404 (a post that is gone, not the
 *     caller's, not pinnable, or an API older than this web, which has no such route) is
 *     `not_found`; a refusal the bootstrap map knows (a lost session, a blocked membership) is a
 *     navigation; everything else is `generic`.
 *  4. **`redirect()` is called OUTSIDE the try/catch.** It throws in Next 16, and a catch would
 *     swallow the navigation.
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

/** The typed limit refusal's number, or null when the error is not that refusal. */
function limitOf(error: unknown): number | null {
  if (!(error instanceof ApiClientError) || error.status !== 400) return null;
  if (error.details?.pin !== FEED_PIN_LIMIT_REACHED) return null;
  const limit = error.details.limit;
  return typeof limit === 'number' ? limit : null;
}

async function run(
  postId: string,
  call: (id: string) => Promise<FeedPinResult>,
  failureEvent: 'feed.post.pin_failed' | 'feed.post.unpin_failed',
): Promise<PinActionResult> {
  const id = postIdSchema.safeParse(postId);
  if (!id.success) return { ok: false, code: 'not_found' };

  let refusal: string | null = null;
  let result: PinActionResult = { ok: false, code: 'generic' };
  try {
    const outcome = await call(id.data);
    // The profile grid and the post's own page (a member may hold a share link to it) are re-read.
    revalidatePath('/perfil');
    revalidatePath(`/post/${id.data}`);
    result = { ok: true, pinned: outcome.pinned };
  } catch (error) {
    const limit = limitOf(error);
    if (limit !== null) {
      result = { ok: false, code: 'limit', limit };
    } else if (error instanceof ApiClientError && error.status === 404) {
      result = { ok: false, code: 'not_found' };
    } else {
      if (error instanceof ApiClientError) refusal = bootstrapRedirectPath(error);
      // Shape only: the log carries the error string, never a caption, a name or a token.
      if (!refusal) console.error(failureEvent, { error: String(error) });
    }
  }

  if (refusal) redirect(refusal);
  return result;
}

/** Pin the caller's OWN post on their profile (the API caps the count and answers the limit). */
export async function pinPostAction(postId: string): Promise<PinActionResult> {
  return run(postId, pinPost, 'feed.post.pin_failed');
}

/** Unpin the caller's OWN post. Idempotent at the API. */
export async function unpinPostAction(postId: string): Promise<PinActionResult> {
  return run(postId, unpinPost, 'feed.post.unpin_failed');
}
