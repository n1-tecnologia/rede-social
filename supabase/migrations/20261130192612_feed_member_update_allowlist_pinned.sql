-- feed_member_update_allowlist_pinned (Phase 12.7, PIN-03; D-912, D-923) —
-- `app.feed_posts_member_update_guard()` re-created with `pinned_at` in the allow-list. HAND-WRITTEN
-- (`drizzle-kit generate --custom`); the schema file does not describe a function body.
--
-- WHY. The guard of `20261111144205_feed_member_update_allowlist.sql` is an ALLOW-LIST: any column it
-- does not name raises 42501 for a `member` claim. So a member author's own
-- `update feed_posts set pinned_at = ...` is refused while the staff lane, which the function returns
-- `new` for at once, works. A test run as an admin never shows it; this migration is the cost nobody sees.
--
-- THE RULE. The allow-list gains exactly ONE entry, `pinned_at`. Everything else is unchanged byte for
-- byte: the other-author check (on a post the member did NOT write only the two counters may move, so a
-- member writing another member's `pinned_at` is still refused), the frozen author, audience, community
-- and tenant check, and the soft-delete transition. Pinning never touches `edited_at`: the pin service
-- writes `pinned_at` alone.
--
-- SECURITY INVOKER (the default, said here on purpose), `language plpgsql`, `set search_path = ''`, fully
-- qualified names, no single-row pick clause: SAME signature and attributes as before, so the trigger
-- `feed_posts_member_update_guard` and its grants are untouched (`create or replace` keeps the OID).
-- Expand-only: one function body replaced, no table, no column, no row touched.

create or replace function app.feed_posts_member_update_guard() returns trigger
  language plpgsql set search_path = '' as $$
declare
  -- the columns `updatePost` writes, the counters other triggers move, and `pinned_at` (the pin service)
  v_allow constant text[] := array['caption', 'media_kind', 'link_preview_id', 'edited_at', 'like_count', 'comment_count', 'pinned_at'];
  -- the soft delete pair, judged as a transition below, never as two free columns
  v_delete constant text[] := array['deleted_at', 'deleted_by_user_id'];
begin
  if coalesce(app.tenant_role(), '') <> 'member' then
    return new;
  end if;

  if old.author_user_id is distinct from app.user_id()
     and (to_jsonb(new) - array['like_count', 'comment_count'])
         is distinct from (to_jsonb(old) - array['like_count', 'comment_count']) then
    raise exception 'a member may only move the counters of a post it did not write'
      using errcode = '42501';
  end if;

  if new.author_user_id is distinct from old.author_user_id
     or new.visibility is distinct from old.visibility
     or new.community_id is distinct from old.community_id
     or new.tenant_id is distinct from old.tenant_id then
    raise exception 'a member may not change the author, audience, community or tenant of a post'
      using errcode = '42501';
  end if;

  -- the allow-list: any column outside it (and outside the soft-delete pair) must be unchanged
  if (to_jsonb(new) - v_allow - v_delete) is distinct from (to_jsonb(old) - v_allow - v_delete) then
    raise exception 'a member author may change only the allow-listed columns of a post'
      using errcode = '42501';
  end if;

  -- the soft-delete pair: unchanged, or exactly the service's transition (live -> deleted by the caller)
  if (new.deleted_at is distinct from old.deleted_at
      or new.deleted_by_user_id is distinct from old.deleted_by_user_id)
     and not (old.deleted_at is null
              and new.deleted_at is not null
              and new.deleted_by_user_id is not distinct from app.user_id()) then
    raise exception 'a member author may change only the allow-listed columns of a post'
      using errcode = '42501';
  end if;

  return new;
end
$$;
