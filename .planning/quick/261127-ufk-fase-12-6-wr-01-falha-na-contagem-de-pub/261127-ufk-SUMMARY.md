---
phase: quick-261127-ufk
plan: 01
subsystem: web/social
tags: [phase-12.6, wr-01, social, profile, counts-row, degraded-state, quick]
requirements: [GRID-23]
key-files:
  modified:
    - apps/web/components/social/SocialProfileBlock.tsx
    - apps/web/components/social/SocialProfileBlock.test.tsx
    - .planning/phases/12.6-grade-de-publicacoes-no-perfil/12.6-REVIEW.md
    - .planning/phases/12.6-grade-de-publicacoes-no-perfil/12.6-UAT.md
    - .planning/phases/12.6-grade-de-publicacoes-no-perfil/12.6-VERIFICATION.md
    - .planning/phases/12.6-grade-de-publicacoes-no-perfil/12.6-MANUAL-PROOFS.md
commits: 1
plan_head_before: 4b87bf35
completed: 2026-11-27
status: complete
---

# Quick 261127-ufk: Phase 12.6 WR-01, a failed posts-count read no longer takes the social block down

One-line fix: the error row of `SocialProfileData` now fires on a failed SOCIAL read only; a failed COUNT read behaves like `absent` (no Publicações cell, everything else stays).

## What changed

Code commit: `b5575e31` (path-scoped to the two files, no trailer, not pushed).

- `SocialProfileBlock.tsx`: the condition `result.status === 'error' || postsResult?.status === 'error'` is now `result.status === 'error'`. The comment that credited the old behavior to a numbered planner decision now states the rule. The `postsCount` prop doc gained one clause. The two conditional spreads (`ok` -> postCount, `locked` -> postsLocked) are untouched, so a failed read never draws a digit or the lock glyph (D-902).
- `SocialProfileBlock.test.tsx`: Q4 rewritten (count error with social ok in member mode with chat: two cells, Seguir, Enviar mensagem link, no Publicações, no digit/lock group, no error row, count read still called); new Q4b (blocked target: Desbloquear plus two cells), Q4c (own profile: two list links, no button); new Q8 as `it.each` over the count answers ok, error, locked and absent with a failed social read (error row, retry link, no button, no message link, no cells). Header docblock updated.

## Red evidence (against the unchanged component)

Run of `components/social/SocialProfileBlock.test.tsx` before the fix: 3 failed, 36 passed (39).

- RED: `Q4 (WR-01): a failed count read drops the Publicações cell and the social block stays` (the error row replaced the block, so the follow zone and cells were missing; the exact assertion message of this one was not captured, only the test name).
- RED: `Q4b (WR-01): ... blocked target still leaves Desbloquear and the follower cells` (`getByRole('button', { name: 'Desbloquear Marcos' })` not found; the DOM printed was the error row).
- RED: `Q4c (WR-01): ... own profile leaves the two list links` (`expected [ '/perfil' ] to deeply equal [ '/perfil/seguidores', '/perfil/seguindo' ]`, the retry link was the only link).
- Q8 (all four count answers) was green before the fix, as the plan expected (social error already won); it is the regression guard.

## Green runs

- `vitest run components/social/SocialProfileBlock.test.tsx`: 1 file, 39/39 passed.
- `vitest run components/social components/profile`: 32 files, 503/503 passed.
- `pnpm --filter @rede-social/web exec tsc --noEmit`: exit 0, no output.
- `biome check` on the two touched files: no issues.
- `bash scripts/check-ui-literals.sh`: OK.
- `TURBO_CACHE=local:r pnpm boundaries`: no issues (2779 files, 20 packages).
- Done-criteria greps: `postsResult?.status === 'error'` outside comments = 0; "planner decision" = 0.
- Commit check: message has no Co-Authored-By; `git show --stat HEAD` lists exactly the two files (80 insertions, 11 deletions).
- Disk: Vite temp dirs removed after the runs (about 3.3 GiB free before, 4 GiB after the first clean); `apps/web/.next/cache` and `.next/dev` removed.

## Not run

- The whole web suite (free disk about 3.3 GiB, under the 6 GiB the plan requires).
- Playwright, including `apps/web/e2e/profile-grid.spec.ts` (it has no assertion on a count error, so no real-browser proof exists for this path).
- `pnpm verify`, pgTAP, supabase, docker, anything hosted, any push or deploy.
- `next typegen` (bare `tsc --noEmit` ran clean, so the package typecheck task was not needed).

## Files deliberately left unchanged

SocialCountsBlock.tsx and FollowCounts.tsx (a missing `posts` prop already gives the two-cell `grid-cols-2` row), OwnPostsCount.tsx (already returns null on a failed, absent or locked count), the two pages (they only mount the block and their tests stub it), the e2e spec, the pt-BR catalog (`social.counts.error` and `social.counts.retry` still used by the social-read failure).

## Documentation notes (uncommitted, for the orchestrator's docs commit)

Appended only dated "superseded / fixed by quick 261127-ufk, commit b5575e31" notes in: 12.6-REVIEW.md (status line under WR-01), 12.6-UAT.md (test 6 `expected:` parenthetical), 12.6-VERIFICATION.md (the P17-P24 human_verification string, the WR-01 bullet, the closing sentence), 12.6-MANUAL-PROOFS.md (P19 table row Proof cell, the P19 paragraph, the closing bullet). No result, status, `covered_digest` or ledger Status cell changed; P19 stays `pending`. STATE.md and ROADMAP.md were not touched.

## Deviations from Plan

None - plan executed as written. (The Q4 test also asserts that `getAuthorCount` was still called with the membership id, as the plan's behavior block asked.)

## Hand-off items

1. `12.6-VERIFICATION.md` covered_files include `SocialProfileBlock.tsx` and its test, so its `covered_digest` is now stale and was NOT re-attested.
2. `12.6-UI-SPEC.md` (UI-D-907 failure sentence, row E6) and the executed plans 12.6-06 and 12.6-08 still describe the counts error row on a count failure as designed behavior; left as history, a one-line note is Igor's call.
3. No e2e pins this path, so there is no real-browser proof of the new behavior.
4. The four 12.6 document edits and this SUMMARY are uncommitted, ready for the docs commit.
5. The skeleton still draws three cells and then two on a count failure; accepted by the review.

## Known Stubs

None.

## Threat Flags

None.

## Self-Check: PASSED

Commit `b5575e31` exists; both source files and the four documents carry the described changes.
