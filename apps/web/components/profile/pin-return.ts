/**
 * The one-shot that carries "show the first square of the grid" from the post page back to the profile
 * after a pin or an unpin (12.7, D-922, UI-D-918, A-UI-9), in the pattern of `post-focus.ts`.
 *
 * The author pins or unpins on `/post/[postId]`, goes back to `/perfil`, and the profile re-reads the grid
 * (the action revalidates it). Without this the browser could restore a deep scroll offset taken before the
 * write, and the change the author just made, at the top of the grid, would be out of sight. The hook marks
 * the author's membership after a successful write; `ProfileGridHeading` consumes the mark on the next
 * profile mount and scrolls the grid section's top into view once, instantly.
 *
 * A module variable rather than a query parameter, so the URL stays exactly the profile's. The mark is for
 * ONE membership, is consumed once and goes stale after `STALE_AFTER_MS`: long enough to cover reading the
 * comments or changing one's mind before going back, short enough never to steal the scroll on a later
 * unrelated visit. The value is a planner decision the owner may overturn. A refused or failed write leaves
 * no mark, because nothing changed on the profile.
 */
const STALE_AFTER_MS = 60_000;

let pending: { membershipId: string; at: number } | null = null;

/** Called by the pin hook after a successful pin or unpin, with the author's own membership id. */
export function markGridScrollAfterPin(membershipId: string): void {
  pending = { membershipId, at: Date.now() };
}

/** Called by the grid heading on a profile mount: true exactly once, for the marked membership, while fresh. */
export function consumeGridScrollAfterPin(membershipId: string): boolean {
  if (pending === null || pending.membershipId !== membershipId) return false;
  const fresh = Date.now() - pending.at <= STALE_AFTER_MS;
  pending = null;
  return fresh;
}
