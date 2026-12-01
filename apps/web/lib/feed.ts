import { ACCESS_REFUSALS } from '@rede-social/contracts/access';
import {
  COMMENTS_PAGE_SIZE,
  type CreatePost,
  commentPageSchema,
  commentSchema,
  commentThreadSchema,
  FEED_GRID_PAGE_SIZE,
  FEED_PAGE_SIZE,
  type FeedComment,
  type FeedCommentPage,
  type FeedCommentThread,
  type FeedPage,
  type FeedPinResult,
  type FeedPost,
  feedAuthorCountSchema,
  feedPageSchema,
  feedPinResultSchema,
  feedPostSchema,
  type LikeResult,
  likeResultSchema,
  type PostLockedAuthor,
  postLockedAuthorSchema,
  REPLIES_PAGE_SIZE,
  type UpdatePost,
} from '@rede-social/module-feed/contracts';
import { redirect } from 'next/navigation';
import { apiFetch } from '@/lib/api';
import { ApiClientError, bootstrapRedirectPath } from '@/lib/bootstrap';
import { isSearchableTerm } from '@/lib/search-term';

/**
 * The two access words the post read understands, found BY NAME in the shared list (09-11, UI-D-500,
 * R-P6). `ACCESS_REFUSALS[0]` has always been the community code, but a new word is only ever
 * appended and a position is never a meaning: looking each one up by value means a reordered list
 * can never swap `community_locked` and `follow_required`.
 */
const COMMUNITY_LOCKED = ACCESS_REFUSALS.find((word) => word === 'community_locked');
const FOLLOW_REQUIRED = ACCESS_REFUSALS.find((word) => word === 'follow_required');

/** A uuid-shaped id: the only community id a locked-post redirect may carry (T-08.2-40). */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The ONE feed fetch implementation (D-58, Pitfall 9). The `/inicio` home slot, 04-02's infinite
 * scroll sentinel, 04-05's composer redirect and 04-06's post page all read THIS — the 03-05
 * `getMembers` rule — so the page and its pagination can never disagree about the page size or the
 * tenant the request is scoped to.
 *
 * The browser never talks to Supabase for feed data: every read goes through `apiFetch` to the Hono
 * API, which re-verifies the token and re-reads the membership row on every request.
 */

/** Reads the envelope's error code without ever throwing on a non-JSON body. */
async function apiError(res: Response): Promise<ApiClientError> {
  let code = 'HTTP_ERROR';
  let details: Record<string, unknown> | undefined;
  try {
    const body = (await res.json()) as {
      error?: { code?: string; details?: Record<string, unknown> };
    };
    if (typeof body?.error?.code === 'string') code = body.error.code;
    details = body?.error?.details;
  } catch {
    // A non-JSON body keeps the generic code — every caller's refusal handling is the same.
  }
  return new ApiClientError(res.status, code, details);
}

/**
 * The query `/inicio` and the load-more action send; `cursor` is OPAQUE and forwarded verbatim.
 *
 * `communityId` (05-03, COMM-03) narrows the SAME endpoint to one community's posts — the same
 * projection, the same cursor envelope, the same page size. It is a parameter rather than a second
 * fetch function precisely so the merged feed and a community's own list cannot drift on any of the
 * three.
 *
 * `media: 'video'` (05.3-07, REELS-03) narrows the SAME endpoint to posts whose video is ready: it
 * is how Reels reads its pages. The same one-endpoint rule as `communityId` applies, so Reels and
 * Início share one projection, one cursor envelope and one fetch implementation.
 *
 * `scope: 'explorar'` (09-08, UI-D-493, EXPL-02) selects the member-post audience of the SAME endpoint:
 * the posts of the people the viewer follows and their own (a moderator: every live member post).
 * Explorar's first page and its sentinel call this one function with this one parameter, so they
 * cannot disagree about the page size or the audience. It is a filter, never an authorisation: the
 * database gate and the service predicate decide who sees what.
 *
 * `authorId` (12.6, D-898) narrows the SAME endpoint to one member's posts, the profile's publications
 * grid: the `author.membershipId` every post already carries. Like the three above it is a FILTER and
 * never an authorisation: the API decides, before any post is read, whether this viewer may open that
 * member's grid (open, locked behind a follow, hidden), whatever the id says.
 *
 * `q` (12.8, D-931, D-943) narrows the SAME endpoint to the posts whose legend contains a term. Like the
 * others it is a FILTER and never an authorisation: the API decides who sees what. The term travels in
 * the query string of `GET /v1/feed`, the residual the owner accepted in D-943, and is only ever set by
 * a caller that already checked `isSearchableTerm`.
 */
export type FeedQueryInput = {
  cursor?: string;
  limit?: number;
  communityId?: string;
  media?: 'video';
  scope?: 'explorar';
  authorId?: string;
  q?: string;
};

/**
 * `GET /v1/feed` (FEED-02) and, with `communityId`, `GET /v1/feed?communityId=` (COMM-03).
 *
 * `limit` defaults to `FEED_PAGE_SIZE`; the API clamps it anyway. The cursor is passed through
 * untouched: its encoding is an implementation detail of the API, and nothing on the web side
 * parses, rebuilds or validates it.
 */
export async function getFeed(query: FeedQueryInput = {}): Promise<FeedPage> {
  const search = new URLSearchParams();
  if (query.cursor) search.set('cursor', query.cursor);
  search.set('limit', String(query.limit ?? FEED_PAGE_SIZE));
  if (query.communityId) search.set('communityId', query.communityId);
  if (query.media) search.set('media', query.media);
  if (query.scope) search.set('scope', query.scope);
  if (query.authorId) search.set('authorId', query.authorId);
  if (query.q) search.set('q', query.q);

  const res = await apiFetch(`/v1/feed?${search.toString()}`);
  if (!res.ok) throw await apiError(res);
  return feedPageSchema.parse(await res.json());
}

/**
 * One page of the feed, or `null` when the API could not answer — the widget then renders its own
 * error card (UI-SPEC E4/error) rather than taking the whole `/inicio` down. A refusal
 * `bootstrapRedirectPath` knows (401, blocked, suspended, host mismatch, no membership) becomes a
 * navigation, performed OUTSIDE the try/catch: `redirect()` throws in Next 16 and a catch would
 * swallow it.
 *
 * A 404 `MODULE_DISABLED` also lands here as `null`. It cannot happen through the home slot — a
 * module without an enabled flag never reaches `bootstrap.modules`, so its renderer is never called —
 * but a direct call during a flag flip must degrade to the error card, not to a crash.
 */
export async function loadFeed(query: FeedQueryInput = {}): Promise<FeedPage | null> {
  let path: string | null = null;
  let page: FeedPage | null = null;
  try {
    page = await getFeed(query);
  } catch (error) {
    if (error instanceof ApiClientError) path = bootstrapRedirectPath(error);
    if (!path) console.error('feed.list_failed', { error: String(error) });
  }

  if (path) redirect(path);
  return page;
}

/**
 * The four answers of a member's publications grid (12.6, GRID-21, D-909). The web NEVER infers
 * `locked` from a follow flag, a role or a permission: it comes only from the API's 403 whose
 * `details.access` is `follow_required`.
 *
 * - `open`: the first page (a 200), possibly with no items.
 * - `locked`: 403 `follow_required`, the lock block of the profile.
 * - `hidden`: 404, and 400 from an API older than this web (it does not know `authorId`): no grid.
 * - `unavailable`: a transport or 5xx failure, the section's own error row.
 */
export type ProfileGridResult =
  | { status: 'open'; page: FeedPage }
  | { status: 'locked' }
  | { status: 'hidden' }
  | { status: 'unavailable' };

/** The same four answers for the posts count of a profile (12.6, GRID-14, planner decision 4). */
export type AuthorCountResult =
  | { status: 'ok'; count: number }
  | { status: 'locked' }
  | { status: 'absent' }
  | { status: 'error' };

/**
 * `GET /v1/feed?authorId=&limit=24` (12.6, D-897, D-909) turned into the grid's four states. Never
 * throws to the screen. A refusal `bootstrapRedirectPath` knows becomes a navigation, performed
 * OUTSIDE the try/catch because `redirect()` throws in Next 16. A failure logs a code and the error
 * string only: a caption or a display name never reaches a log line.
 */
export async function loadProfileGrid(membershipId: string): Promise<ProfileGridResult> {
  let path: string | null = null;
  let result: ProfileGridResult = { status: 'unavailable' };
  try {
    const page = await getFeed({ authorId: membershipId, limit: FEED_GRID_PAGE_SIZE });
    result = { status: 'open', page };
  } catch (error) {
    if (error instanceof ApiClientError) {
      if (error.status === 403 && error.details?.access === FOLLOW_REQUIRED) {
        result = { status: 'locked' };
      } else if (error.status === 404 || error.status === 400) {
        result = { status: 'hidden' };
      } else {
        path = bootstrapRedirectPath(error);
        if (!path)
          console.error('feed.grid.load_failed', { status: error.status, code: error.code });
      }
    } else {
      console.error('feed.grid.load_failed', { error: String(error) });
    }
  }

  if (path) redirect(path);
  return result;
}

/**
 * The four answers of the search page (12.8, D-938, SRCH-18). The web NEVER decides an audience,
 * re-sorts or re-counts: it only draws what the API returned.
 *
 * - `ok`: page one (a 200), possibly with no items.
 * - `hint`: the term is not searchable (decided here, with no call) or the API refused it with a 400,
 *   which includes an API older than this web that does not know the key `q`.
 * - `absent`: 404, the module is off (or a flag flip).
 * - `unavailable`: a transport or 5xx failure.
 */
export type SearchPageResult =
  | { status: 'ok'; page: FeedPage }
  | { status: 'hint' }
  | { status: 'absent' }
  | { status: 'unavailable' };

/**
 * `GET /v1/feed?q=&limit=` (12.8, D-931, D-938) turned into the search page's four states. Never throws
 * to the page.
 *
 * - A term that is not searchable returns `hint` WITHOUT calling the API.
 * - A 400 is `hint`, never an error: it is a term the API refuses, or an API older than this web that
 *   does not know the key `q` and answers 400 on its strict query (SRCH-18).
 * - A 404 is `absent` (the module is off, or a flag flip).
 * - A refusal `bootstrapRedirectPath` knows becomes a navigation, performed OUTSIDE the try/catch
 *   because `redirect()` throws in Next 16.
 * - Any other failure is `unavailable`. The failure log carries `{ status, code }` or `{ kind }` only:
 *   never the term, a caption, the URL or `String(error)` (an error string can carry the request URL).
 */
export async function loadSearchPage(term: string): Promise<SearchPageResult> {
  if (!isSearchableTerm(term)) return { status: 'hint' };

  let path: string | null = null;
  let result: SearchPageResult = { status: 'unavailable' };
  try {
    const page = await getFeed({ q: term, limit: FEED_PAGE_SIZE });
    result = { status: 'ok', page };
  } catch (error) {
    if (error instanceof ApiClientError) {
      if (error.status === 400) {
        result = { status: 'hint' };
      } else if (error.status === 404) {
        result = { status: 'absent' };
      } else {
        path = bootstrapRedirectPath(error);
        if (!path)
          console.error('feed.search.load_failed', { status: error.status, code: error.code });
      }
    } else {
      console.error('feed.search.load_failed', { kind: 'unexpected' });
    }
  }

  if (path) redirect(path);
  return result;
}

/**
 * `GET /v1/feed/authors/{membershipId}/count` (12.6, GRID-14, D-910): the live posts count the counts
 * row shows as its third cell. It answers the list's refusals byte for byte, so the mapping mirrors
 * `loadProfileGrid`. An API older than the web has no such route and answers 404 (and 400 for a
 * path it cannot match): both are `absent`, which keeps today's two cells and is never an error
 * screen (GRID-27). Never throws; a session refusal is a navigation OUTSIDE the try/catch.
 */
export async function getAuthorCount(membershipId: string): Promise<AuthorCountResult> {
  let path: string | null = null;
  let result: AuthorCountResult = { status: 'error' };
  try {
    const res = await apiFetch(`/v1/feed/authors/${encodeURIComponent(membershipId)}/count`);
    if (res.ok) {
      result = { status: 'ok', count: feedAuthorCountSchema.parse(await res.json()).count };
    } else if (res.status === 404 || res.status === 400) {
      result = { status: 'absent' };
    } else {
      const error = await apiError(res);
      if (res.status === 403 && error.details?.access === FOLLOW_REQUIRED) {
        result = { status: 'locked' };
      } else {
        path = bootstrapRedirectPath(error);
        if (!path)
          console.error('feed.author_count_failed', { status: res.status, code: error.code });
      }
    }
  } catch (error) {
    console.error('feed.author_count_failed', { error: String(error) });
  }

  if (path) redirect(path);
  return result;
}

/**
 * The outcome of reading ONE post: the post, the "Siga para ver" answer (09-11, D-469: a member post
 * the caller may not read yet, with ONLY its author), a bare miss, or an answer we could not read.
 */
export type FeedPostResult =
  | { status: 'ok'; post: FeedPost }
  | { status: 'follow-required'; author: PostLockedAuthor }
  | { status: 'not-found' }
  | { status: 'error' };

/**
 * `GET /v1/feed/posts/{postId}` (FEED-07 groundwork).
 *
 * The API answers ONE indistinguishable bare 404 for every miss — unknown id, another tenant's post,
 * soft-deleted (D-23/T-04-01) — and a 400 for an id that is not a uuid at all. This helper collapses
 * ALL of them to a single `not-found`, so the screen renders one "Publicação não encontrada" for
 * every reason a member can fail to reach a post (UI-D-16).
 *
 * A transport or 5xx failure is `error`, which is a DIFFERENT screen: "Algo deu errado" must never be
 * mistaken for "this post is not in your community", nor the other way round.
 *
 * **The one 403 that is a screen of its own** (09-11, D-469, UI-D-499): `{ access: 'follow_required',
 * author }` means "this is a member's followers-only post and you do not follow its author". Its
 * `author` is parsed with the strict `postLockedAuthorSchema` (T-09-38); a body that does not parse
 * - a missing author, an extra key, an id that is not a uuid - is the standard `not-found`, so a
 * forged or malformed body can never draw the locked card. The word is matched by name, never by
 * position, and `community_locked` keeps its redirect untouched.
 */
export async function loadPost(postId: string): Promise<FeedPostResult> {
  let path: string | null = null;
  let result: FeedPostResult = { status: 'error' };
  try {
    const res = await apiFetch(`/v1/feed/posts/${encodeURIComponent(postId)}`);
    if (res.ok) {
      const post = feedPostSchema.parse(await res.json());
      // UI-D-376 (08.2-09): the SAMPLE of a locked community (`access: 'sample'`, only ever sent to a
      // viewer without access) lands on the same locked page as its hidden siblings: there it is
      // shown read-only with the way to the product, while this page would offer comments the API
      // refuses. One landing for every way a member meets content they do not hold.
      if (post.access === 'sample' && post.communityId !== null && UUID.test(post.communityId)) {
        path = `/comunidades/${post.communityId}?exclusivo=1`;
      } else {
        result = { status: 'ok', post };
      }
    } else if (res.status === 404 || res.status === 400) {
      result = { status: 'not-found' };
    } else {
      const error = await apiError(res);
      // STORE-17 / UI-D-376 (08.2-09): a share or a notification pointing at a post of a locked
      // community answers 403 `{ access: 'community_locked', communityId }` (08.2-03). It lands on
      // that community's locked page with the "you opened exclusive content" line; the hidden post
      // itself never renders. Only a uuid-shaped id is accepted, and the target is always this
      // origin's own `/comunidades/{id}` path (T-08.2-40).
      const lockedCommunity = error.details?.communityId;
      if (
        res.status === 403 &&
        error.details?.access === COMMUNITY_LOCKED &&
        typeof lockedCommunity === 'string' &&
        UUID.test(lockedCommunity)
      ) {
        path = `/comunidades/${lockedCommunity}?exclusivo=1`;
      } else if (res.status === 403 && error.details?.access === FOLLOW_REQUIRED) {
        const author = postLockedAuthorSchema.safeParse(error.details?.author);
        result = author.success
          ? { status: 'follow-required', author: author.data }
          : { status: 'not-found' };
      } else {
        path = bootstrapRedirectPath(error);
      }
      if (!path && result.status === 'error') {
        console.error('feed.read_failed', { status: res.status, code: error.code });
      }
    }
  } catch (error) {
    console.error('feed.read_failed', { error: String(error) });
  }

  if (path) redirect(path);
  return result;
}

/**
 * `POST` / `DELETE /v1/feed/posts/{postId}/like` (FEED-04).
 *
 * These are the ONLY feed mutation clients: the like server actions go through them exactly as the
 * page and the load-more action go through `getFeed`, so nothing in the feed opens a second request
 * path that could drift on the tenant header or on how a refusal is read.
 *
 * The toggle is IDEMPOTENT at the API: liking an already-liked post returns the same body with a
 * 200, never a 409, so a double tap that also lands as two taps cannot produce two rows. Both
 * helpers answer the CURRENT `{ liked, likeCount }` read back in the writing transaction, which is
 * the value that replaces the client's optimistic pair.
 */
async function toggleLike(postId: string, method: 'POST' | 'DELETE'): Promise<LikeResult> {
  const res = await apiFetch(`/v1/feed/posts/${encodeURIComponent(postId)}/like`, { method });
  if (!res.ok) throw await apiError(res);
  return likeResultSchema.parse(await res.json());
}

export async function likePost(postId: string): Promise<LikeResult> {
  return toggleLike(postId, 'POST');
}

export async function unlikePost(postId: string): Promise<LikeResult> {
  return toggleLike(postId, 'DELETE');
}

/* ── The admin write paths (FEED-01, FEED-03) ──────────────────────────────────────────────────── */

/**
 * `POST /v1/feed/posts` (FEED-01) — the composer's publish.
 *
 * Through the SAME `apiFetch` every read above uses, so the composer cannot drift on the tenant
 * header or on how a refusal is read. The body is already validated by `createPostSchema` in the
 * action; the API re-validates it independently, and the asset ids inside it are re-checked against
 * the caller's own tenant inside the writing transaction (T-04-56).
 */
export async function createPost(input: CreatePost): Promise<FeedPost> {
  const res = await apiFetch('/v1/feed/posts', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!res.ok) throw await apiError(res);
  return feedPostSchema.parse(await res.json());
}

/**
 * `PATCH /v1/feed/posts/{postId}` (FEED-03) — the edit screen's save.
 *
 * Every miss is the SAME bare 404 the detail read gives: someone else's post, an unknown id,
 * another tenant's, and — the race this predicate exists for — one that was soft-deleted between
 * the form loading and the save (T-04-57). The authority is the API's own `author_user_id`
 * predicate; nothing here decides it.
 */
export async function updatePost(postId: string, input: UpdatePost): Promise<FeedPost> {
  const res = await apiFetch(`/v1/feed/posts/${encodeURIComponent(postId)}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!res.ok) throw await apiError(res);
  return feedPostSchema.parse(await res.json());
}

/**
 * `DELETE /v1/feed/posts/{postId}` (FEED-03) — a SOFT delete; nothing is removed from the database.
 *
 * A repeat on an already-removed post answers the same bare 404 an unknown id gets, which is what
 * makes the menu's delete idempotent from the member's side: a double tap produces one stamp, one
 * event and one toast.
 */
export async function softDeletePost(postId: string): Promise<void> {
  const res = await apiFetch(`/v1/feed/posts/${encodeURIComponent(postId)}`, { method: 'DELETE' });
  if (!res.ok) throw await apiError(res);
}

/**
 * `PUT /v1/feed/posts/{postId}/pin` (12.7, PIN-21, D-924): pin the caller's OWN post on their profile.
 *
 * The write half of plan 12.7-02's routes. The success body is parsed with the module's own
 * `feedPinResultSchema`, never a hand-written copy. A refusal is thrown as the `ApiClientError` the
 * action reads: the typed limit is a 400 whose `details` hold `pin` and the server's `limit`, and
 * every other miss (not the caller's, gone, not pinnable, an API older than the web) is one bare 404.
 * `apiFetch` is `no-store`, so no data cache can hold a stale answer.
 */
export async function pinPost(postId: string): Promise<FeedPinResult> {
  const res = await apiFetch(`/v1/feed/posts/${encodeURIComponent(postId)}/pin`, {
    method: 'PUT',
  });
  if (!res.ok) throw await apiError(res);
  return feedPinResultSchema.parse(await res.json());
}

/**
 * `DELETE /v1/feed/posts/{postId}/pin` (12.7, PIN-21, D-924): the mirror of `pinPost`. Idempotent at
 * the API (an already-unpinned post answers `{ pinned: false }`), refused with the same bare 404.
 */
export async function unpinPost(postId: string): Promise<FeedPinResult> {
  const res = await apiFetch(`/v1/feed/posts/${encodeURIComponent(postId)}/pin`, {
    method: 'DELETE',
  });
  if (!res.ok) throw await apiError(res);
  return feedPinResultSchema.parse(await res.json());
}

/* ── Comments, replies and their writes (FEED-05, FEED-06, D-59..D-62) ──────────────────────────── */

/**
 * The comment clients (04-07). Same module, same `apiFetch`, same refusal reading as everything
 * above — the sheet over the feed and the inline list on `/post/[id]` are ONE implementation
 * (D-59), so giving them two request paths would reintroduce exactly the drift the component
 * structure removes.
 *
 * Every page here is parsed with the SAME contract schema the API answers with, so a field the API
 * stops sending (`authorRemoved`, say) fails loudly at the boundary instead of rendering as
 * `undefined` three components deeper.
 */

/** The query both comment lists send; `cursor` is OPAQUE and forwarded verbatim (03-03). */
export type CommentQueryInput = { cursor?: string; limit?: number };

function pageSearch(query: CommentQueryInput, fallbackLimit: number): string {
  const search = new URLSearchParams();
  if (query.cursor) search.set('cursor', query.cursor);
  search.set('limit', String(query.limit ?? fallbackLimit));
  return search.toString();
}

/**
 * `GET /v1/feed/posts/{postId}/comments` (D-62) — ROOT comments, newest first.
 *
 * Replies are deliberately NOT in this page: `replyCount` tells the toggle how many there are and
 * `getReplies` fetches them when the member expands that root (D-60). A foreign-tenant or removed
 * post answers the same bare 404 the detail read gives.
 */
export async function getComments(
  postId: string,
  query: CommentQueryInput = {},
): Promise<FeedCommentPage> {
  const res = await apiFetch(
    `/v1/feed/posts/${encodeURIComponent(postId)}/comments?${pageSearch(query, COMMENTS_PAGE_SIZE)}`,
  );
  if (!res.ok) throw await apiError(res);
  return commentPageSchema.parse(await res.json());
}

/**
 * `GET /v1/feed/comments/{commentId}/replies` (D-60, D-62) — ONE root's replies, OLDEST first.
 *
 * Its cursor is NOT interchangeable with the root list's: the two walk opposite directions over
 * different indexes, and feeding one to the other degrades to page 1 rather than erroring.
 */
export async function getReplies(
  commentId: string,
  query: CommentQueryInput = {},
): Promise<FeedCommentPage> {
  const res = await apiFetch(
    `/v1/feed/comments/${encodeURIComponent(commentId)}/replies?${pageSearch(query, REPLIES_PAGE_SIZE)}`,
  );
  if (!res.ok) throw await apiError(res);
  return commentPageSchema.parse(await res.json());
}

/**
 * `POST /v1/feed/posts/{postId}/comments` (FEED-05).
 *
 * `parentId` present means "this is a reply". Whether that parent may HAVE children is the
 * database's decision, not this function's: a reply to a reply comes back as a 400 carrying
 * `details.comment = 'reply_depth_exceeded'`, which the action maps to its own catalog key.
 */
export async function createComment(
  postId: string,
  body: string,
  parentId?: string,
): Promise<FeedComment> {
  const res = await apiFetch(`/v1/feed/posts/${encodeURIComponent(postId)}/comments`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(parentId ? { body, parentId } : { body }),
  });
  if (!res.ok) throw await apiError(res);
  return commentSchema.parse(await res.json());
}

/**
 * `DELETE /v1/feed/comments/{commentId}` (D-61) — a member removes their OWN comment or reply.
 *
 * The authority is in the API's own predicate (`author_user_id = caller`), so someone else's
 * comment, an unknown id and an already-removed one are ONE bare 404 (T-04-44). `canDelete` on the
 * row is a convenience for the UI; it is never what decides the outcome.
 */
export async function deleteComment(commentId: string): Promise<void> {
  const res = await apiFetch(`/v1/feed/comments/${encodeURIComponent(commentId)}`, {
    method: 'DELETE',
  });
  if (!res.ok) throw await apiError(res);
}

/**
 * `POST` / `DELETE /v1/feed/comments/{commentId}/like` (FEED-06) — the post toggle's twin.
 *
 * Idempotent at the API exactly as the post's is: a repeated like returns the same body with a 200,
 * never a 409, and both answer the CURRENT `{ liked, likeCount }` read back inside the writing
 * transaction — the value that replaces the row's optimistic pair.
 */
async function toggleCommentLike(
  commentId: string,
  method: 'POST' | 'DELETE',
): Promise<LikeResult> {
  const res = await apiFetch(`/v1/feed/comments/${encodeURIComponent(commentId)}/like`, { method });
  if (!res.ok) throw await apiError(res);
  return likeResultSchema.parse(await res.json());
}

export async function likeComment(commentId: string): Promise<LikeResult> {
  return toggleCommentLike(commentId, 'POST');
}

export async function unlikeComment(commentId: string): Promise<LikeResult> {
  return toggleCommentLike(commentId, 'DELETE');
}

/** One page of a post's root comments, or `null` when the API could not answer (UI-D-22). */
export type FeedCommentPageResult = FeedCommentPage | null;

/**
 * The post page's FIRST page of root comments (D-59, 04-08).
 *
 * `null` is "we could not read them", which the inline list renders as its own error-with-retry
 * WHERE THE ROWS WOULD BE — the post itself still renders in full above it (UI-SPEC E10/E13
 * partial: the card is never withheld behind its comments). A refusal `bootstrapRedirectPath` knows
 * becomes a navigation, performed OUTSIDE the try/catch because `redirect()` throws in Next 16.
 *
 * It goes through the SAME `getComments` the sheet uses: one implementation for both containers,
 * so the seeded page and the sheet's page can never disagree about ordering or page size.
 */
export async function loadPostComments(
  postId: string,
  query: CommentQueryInput = {},
): Promise<FeedCommentPageResult> {
  let path: string | null = null;
  let page: FeedCommentPage | null = null;
  try {
    page = await getComments(postId, query);
  } catch (error) {
    if (error instanceof ApiClientError) path = bootstrapRedirectPath(error);
    // Shape only: a comment body is member content and never reaches a log line (T-04-19/T-04-40).
    if (!path) console.error('feed.comments.load_failed', { error: String(error) });
  }

  if (path) redirect(path);
  return page;
}

/** The comment-thread read's three outcomes (07-04): pinned, gone, or unanswered. */
export type CommentThreadResult =
  | { status: 'ok'; thread: FeedCommentThread }
  | { status: 'not-found' }
  | { status: 'error' };

/**
 * `GET /v1/feed/comments/{commentId}/thread` (07-04, UI-D-254) — the root thread holding the comment
 * a notification tap named, for the post page's `?comentario=` highlight.
 *
 * The API answers ONE bare 404 for an unknown, foreign, deleted or story comment and a 400 for a
 * non-uuid; both are `not-found`, which the page turns into the "Este comentário não está mais
 * disponível." toast. A transport or 5xx failure is `error`: the page then renders the post plainly
 * with NO toast, because "we could not ask" is not "the comment is gone". A refusal
 * `bootstrapRedirectPath` knows becomes a navigation, OUTSIDE the try/catch (Next 16).
 */
export async function getCommentThread(commentId: string): Promise<CommentThreadResult> {
  let path: string | null = null;
  let result: CommentThreadResult = { status: 'error' };
  try {
    const res = await apiFetch(`/v1/feed/comments/${encodeURIComponent(commentId)}/thread`);
    if (res.ok) {
      result = { status: 'ok', thread: commentThreadSchema.parse(await res.json()) };
    } else if (res.status === 404 || res.status === 400) {
      result = { status: 'not-found' };
    } else {
      const error = await apiError(res);
      path = bootstrapRedirectPath(error);
      if (!path) console.error('feed.thread_failed', { status: res.status, code: error.code });
    }
  } catch (error) {
    console.error('feed.thread_failed', { error: String(error) });
  }

  if (path) redirect(path);
  return result;
}
