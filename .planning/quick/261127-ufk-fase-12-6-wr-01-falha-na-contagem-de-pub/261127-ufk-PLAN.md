---
phase: quick-261127-ufk
plan: 01
type: execute
wave: 1
depends_on: []
files_modified:
  - apps/web/components/social/SocialProfileBlock.tsx
  - apps/web/components/social/SocialProfileBlock.test.tsx
  - .planning/phases/12.6-grade-de-publicacoes-no-perfil/12.6-REVIEW.md
  - .planning/phases/12.6-grade-de-publicacoes-no-perfil/12.6-UAT.md
  - .planning/phases/12.6-grade-de-publicacoes-no-perfil/12.6-VERIFICATION.md
  - .planning/phases/12.6-grade-de-publicacoes-no-perfil/12.6-MANUAL-PROOFS.md
  - .planning/quick/261127-ufk-fase-12-6-wr-01-falha-na-contagem-de-pub/261127-ufk-SUMMARY.md
autonomous: true
requirements: [GRID-23]
tags: [phase-12.6, wr-01, social, profile, counts-row, degraded-state, quick]

must_haves:
  truths:
    - "BUG (WR-01 of 12.6-REVIEW.md). In SocialProfileData (apps/web/components/social/SocialProfileBlock.tsx) the error branch fires on `result.status === 'error' || postsResult?.status === 'error'`, so a failed posts-count read (getAuthorCount, apps/web/lib/feed.ts) while getSocialProfile answered `ok` replaces the whole block with the 'Não foi possível carregar os seguidores' row: the follower and following cells, Seguir, Enviar mensagem and Desbloquear vanish and the sentence blames followers that loaded."
    - "WANTED (decided by the owner, Igor, 2026-11-27). A failed COUNT read is treated exactly like the `absent` status: the block stays, the Publicações cell is simply not drawn (no postCount, no postsLocked passed down), and everything else works (follower and following cells, Seguir or Seguindo, Enviar mensagem, Desbloquear). The empty-cell skeleton shift (three skeleton cells, then two) is accepted per the review."
    - "A failed SOCIAL read (`result.status === 'error'`) keeps the existing error row with its retry link, byte for byte, whatever the count read answered (ok, error, locked or absent). `not-eligible`, the self checks in both modes and the `locked` / `ok` mapping of the count are untouched (D-902 [informational]: the lock glyph comes only from the API's `locked` answer, never from a failed read)."
    - "No new user-visible string and no catalog change: `social.counts.error` and `social.counts.retry` stay and are still used by the social-read failure path. Nothing is added that scripts/check-ui-literals.sh could flag. No new log line: getAuthorCount already logs `feed.author_count_failed`."
    - "Scope was read, not assumed. SocialCountsBlock.tsx passes `posts` to FollowCounts only when postsLocked or a numeric postCount arrives, and FollowCounts (packages/modules/social/ui/FollowCounts.tsx) sizes its grid from the cells it is given, so followers plus following alone is the shipped `grid-cols-2` row: neither file changes. OwnPostsCount.tsx (the admin's lone cell) already returns null for a locked, absent or failed read, so it already follows the new rule and does not change. apps/web/app/(app)/perfil/page.tsx and apps/web/app/(app)/membros/[membershipId]/page.tsx only mount SocialProfileBlock and their tests stub it, so neither carries the defect. apps/web/e2e/profile-grid.spec.ts has no assertion on a count error. The one defect lives in SocialProfileBlock.tsx and the one test that pins it is Q4 in SocialProfileBlock.test.tsx."
    - "The comment that credits the old behavior to an earlier numbered planner decision is rewritten to state the new rule; no comment in the file keeps crediting a numbered planner decision."
    - "Tests, one per failure mode, against the REAL pt-BR catalog: count error with social ok renders the follower and following cells, the follow control and the message link, no Publicações cell and no error row; the same on a blocked-by-viewer target (Desbloquear) and on the own profile (two link cells); social error still renders the error row and retry link for every count answer. Q4 is rewritten, not deleted. The new cases are seen RED against the unchanged component first."
    - "Records: the ledger row for this behavior is P19 in .planning/phases/12.6-grade-de-publicacoes-no-perfil/12.6-MANUAL-PROOFS.md (it sits in the 'P17 to P23 decisions you may overturn' list that 12.6-UAT.md test 6 and 12.6-VERIFICATION.md name as P17-P24). After the code commit the executor appends a dated 'fixed by quick 261127-ufk, commit <hash>' note under WR-01 in 12.6-REVIEW.md and adds one-line 'superseded by quick 261127-ufk' notes where the UAT test 6, the VERIFICATION and the ledger P19 state the old behavior (or WR-01 as open) as current. No result, status, covered_digest or ledger Status cell is changed; nothing is marked passed (only Igor flips a ledger row)."
    - "Because SocialProfileBlock.tsx and its test are in 12.6-VERIFICATION.md covered_files, the phase's verification digest is now stale. The executor does NOT re-attest and does NOT touch covered_digest or status; it reports the staleness to the orchestrator."
    - "Boundaries: no Playwright, no supabase, no pnpm db:*, no docker, no git push, nothing against a hosted project. Vitest runs only the touched file and the two component folders (disk is about 2.3 GiB), then the stale Vite temp dirs and apps/web/.next/cache and .next/dev are removed. Commits: path-scoped, NO Co-Authored-By or any other Claude trailer (public repo, project rule). Never stage anything under .claude/ or any unrelated untracked file."
  artifacts:
    - path: "apps/web/components/social/SocialProfileBlock.tsx"
      provides: "the error row fires on a failed social read only; a failed count read leaves the block with no Publicações cell; the comment states the rule"
    - path: "apps/web/components/social/SocialProfileBlock.test.tsx"
      provides: "Q4 rewritten as the count-error-with-social-ok case plus the blocker, own-profile and social-error-for-every-count-answer cases"
    - path: ".planning/phases/12.6-grade-de-publicacoes-no-perfil/12.6-REVIEW.md"
      provides: "dated 'fixed by quick 261127-ufk, commit <hash>' note under WR-01"
    - path: ".planning/quick/261127-ufk-fase-12-6-wr-01-falha-na-contagem-de-pub/261127-ufk-SUMMARY.md"
      provides: "what ran with real counts, what was not run, the commit hash, the red evidence by test name, the stale digest and the items left for Igor"
  key_links:
    - from: "apps/web/components/social/SocialProfileBlock.tsx SocialProfileData"
      to: "apps/web/components/social/SocialCountsBlock.tsx"
      via: "the two conditional spreads: postCount only when the count is `ok`, postsLocked only when it is `locked`; error, absent and not-asked pass neither"
    - from: "apps/web/components/social/SocialCountsBlock.tsx"
      to: "packages/modules/social/ui/FollowCounts.tsx"
      via: "no `posts` prop means a two-cell `grid-cols-2` row, the shipped row"
---

<objective>
Fix WR-01 of the Phase 12.6 code review: a failed posts-count read must no longer take the whole social block of a profile down. Today the new, secondary count read (`getAuthorCount`) is a hard dependency of the old zone, so one transient 5xx on `/v1/feed/authors/{id}/count` removes the follower and following cells, Seguir, Enviar mensagem and Desbloquear, and the error sentence blames the followers.

Purpose: the owner decided (Igor, 2026-11-27) that a failed count read behaves like the `absent` status: the Publicações cell is not drawn and everything else works. Only a failed SOCIAL read keeps the error row with its retry link.

Output: a small change in `SocialProfileBlock.tsx`, the tests that pin the new behavior, and the dated notes in the 12.6 planning documents that still describe the old behavior. Single-component fix, so no tracer slice is needed (quick mode, one layer touched).
</objective>

<execution_context>
@/Users/igorvboas/Library/Developer/TRIA/rede_social/.claude/gsd-core/workflows/execute-plan.md
@/Users/igorvboas/Library/Developer/TRIA/rede_social/.claude/gsd-core/templates/summary.md
</execution_context>

<context>
@.planning/STATE.md
@.planning/phases/12.6-grade-de-publicacoes-no-perfil/12.6-REVIEW.md
@apps/web/components/social/SocialProfileBlock.tsx
@apps/web/components/social/SocialProfileBlock.test.tsx
@apps/web/components/social/SocialCountsBlock.tsx
@packages/modules/social/ui/FollowCounts.tsx
@apps/web/components/social/OwnPostsCount.tsx

Interfaces the executor needs (already read while planning, re-read the files before editing):

- `getAuthorCount(membershipId)` (apps/web/lib/feed.ts) never throws and answers one of `{ status: 'ok', count }`, `{ status: 'locked' }`, `{ status: 'absent' }`, `{ status: 'error' }`. It already logs `feed.author_count_failed` on a transport or 5xx failure.
- `SocialProfileData` (exported for the unit test) awaits `getSocialProfile`, `getTranslations('social')` and, only when its `postsCount` prop is true, `getAuthorCount`, in one `Promise.all`. It already maps `ok` to `postCount` and `locked` to `postsLocked: true` with two conditional spreads, and passes neither for `absent`, `error` or a count that was not asked for. So the only change needed is the condition of the error branch.
- In the test file, `getSocialProfile` and `getAuthorCount` are `vi.hoisted` mocks, `renderData(props)` calls `SocialProfileData` and renders the result, `profile(over)` builds an `ok` social answer (`followerCount` 3, `followingCount` 2, `self` false by default), and the `describe('SocialProfileData - the posts cell (12.6, D-910)')` block has a `rowCells(container)` helper returning `[number, label]` pairs per cell. The catalog is the real pt-BR one.
- Catalog sentences to assert against: 'Não foi possível carregar os seguidores.', 'Tentar novamente', 'Publicações', 'Seguidores', 'Seguindo', and the accessible names 'Seguir Marcos', 'Enviar mensagem para Marcos' (href `/conversas/com/<id>`), 'Desbloquear Marcos'.
</context>

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: A failed count read drops the Publicações cell and the social block stays (WR-01)</name>
  <files>apps/web/components/social/SocialProfileBlock.tsx, apps/web/components/social/SocialProfileBlock.test.tsx</files>
  <read_first>
    - apps/web/components/social/SocialProfileBlock.tsx (the error branch of SocialProfileData and the comment above it; the `postsCount` prop doc)
    - apps/web/components/social/SocialProfileBlock.test.tsx (Q1-Q7, R1-R2, B4, P6, the `rowCells` helper, `renderData`, `profile`)
    - apps/web/components/social/SocialCountsBlock.tsx and packages/modules/social/ui/FollowCounts.tsx (to confirm a missing `posts` prop gives the two-cell row)
  </read_first>
  <behavior>
    - Test Q4 (rewritten; WR-01, member mode, chat allowed): social `ok` with canFollow, canMessage true, count answers `error`, host passes `postsCount` and `canChat`. The row is exactly the two cells Seguidores 3 and Seguindo 2; the button 'Seguir Marcos' and the link 'Enviar mensagem para Marcos' (href to the conversation entry) are present; the text 'Publicações' is absent; no digit lock and no `group` role; 'Não foi possível' and the 'Tentar novamente' link are absent; `getAuthorCount` was still called with the membership id.
    - Test Q4b (blocker): social `ok` with blockedByViewer true, canFollow false, canMessage false, count `error`: the button 'Desbloquear Marcos' is present, the two follower cells are drawn, no error row, no Publicações.
    - Test Q4c (own profile): mode `own`, social `ok` with self true, count `error`, `retryHref` '/perfil': two link cells with hrefs '/perfil/seguidores' and '/perfil/seguindo', no 'Publicações', no error row, no button.
    - Test Q8 (social error wins; one case per count answer via it.each over ok with count 12, error, locked and absent): social `error` with `postsCount` true renders 'Não foi possível carregar os seguidores.', the 'Tentar novamente' link whose href is the `retryHref`, no button, no 'Enviar mensagem' link, no 'Publicações' and no follower cell.
    - Q1 to Q3, Q5 to Q7, R1, R2, B4 and P6 stay green unchanged (the absent path, the lock path, the parallel read, the skeleton and the plain social failure are the regression guard).
  </behavior>
  <action>
    Work test-first. Before touching the component, edit SocialProfileBlock.test.tsx: rewrite Q4 as described above (keep its place in the 'the posts cell (12.6, D-910)' describe and the `UIC-13` tag only if it still describes the degraded state; retitle it to say a failed count read leaves the social block and drops the cell, citing WR-01), add Q4b and Q4c next to it, and add Q8 (it.each) in the same describe. Use the existing `rowCells`, `renderData`, `profile` helpers and mocks; do not add new mocks. Update the file's header docblock sentence about a failed read to say that a failed SOCIAL read shows the inline error while a failed COUNT read alone never does (12.6, WR-01). Run only this file and confirm the new cases FAIL for the right reason against the unchanged component (Q4, Q4b, Q4c red because the error row replaces the block; Q8 for the `error` count answer may already be green since the social error wins today, which is fine, it is the guard for the fix). Record which test names were red, by name, for the SUMMARY; never fabricate counts.

    Then change SocialProfileBlock.tsx: make the error branch of `SocialProfileData` depend on the social read alone, by dropping the second operand of the `||` so the condition is only `result.status === 'error'`, per the owner's decision (WR-01 of the 12.6 review). Rewrite the comment above that branch, which today credits the old behavior to an earlier numbered decision taken by the planner of the phase, so it states the new rule in one or two lines: only the social read decides this row; a failed COUNT read is treated like an `absent` one, the Publicações cell is simply not drawn and the follower cells and the follow zone stay (12.6 WR-01, quick 261127-ufk); `getAuthorCount` already logs its own failure. Extend the doc of the `postsCount` prop by one clause so it says a failed count read also leaves today's two-cell row. Leave the two conditional spreads, the self checks, the skeleton and the exports exactly as they are. Do not edit SocialCountsBlock.tsx, FollowCounts.tsx, OwnPostsCount.tsx, the two pages, the e2e spec, the catalog or any other file. Add no string literal a user reads and no new key (D-902 [informational]: the lock stays driven only by the API's `locked` answer, so a failed read never draws the lock glyph or a digit).
  </action>
  <verify>
    <automated>cd /Users/igorvboas/Library/Developer/TRIA/rede_social && pnpm --filter @rede-social/web exec vitest run components/social/SocialProfileBlock.test.tsx</automated>
  </verify>
  <done>
    The touched test file passes in full, including the rewritten Q4 and the new Q4b, Q4c and Q8 cases; the new degraded-state cases were seen failing against the unchanged component first; in SocialProfileBlock.tsx `grep -v '^ *//' apps/web/components/social/SocialProfileBlock.tsx | grep -c "postsResult?.status === 'error'"` prints 0 and `grep -ci "planner decision" apps/web/components/social/SocialProfileBlock.tsx` prints 0; `git diff --stat` shows only the two named files changed.
  </done>
</task>

<task type="auto">
  <name>Task 2: Run the gates, clean the disk, make one atomic commit</name>
  <files>apps/web/components/social/SocialProfileBlock.tsx, apps/web/components/social/SocialProfileBlock.test.tsx</files>
  <read_first>
    - apps/web/package.json (scripts `typecheck` and `lint`)
    - scripts/check-ui-literals.sh header (what it scans)
  </read_first>
  <action>
    Check free disk first with `df -h /System/Volumes/Data`. The whole web suite is NOT run unless free space is above 6 GiB at that moment (it was about 2.3 GiB when planned); the folder runs below are the verification of record, and the SUMMARY states that the whole suite was not run.

    Run, in this order, from the repo root and stop at the first real failure to fix it inside the two touched files only:
    1. the two component folders: `pnpm --filter @rede-social/web exec vitest run components/social components/profile` (vitest takes the folder paths as filters; prefix `TURBO_CACHE=local:r` only if the command goes through turbo);
    2. the web typecheck: try `pnpm --filter @rede-social/web exec tsc --noEmit` first; if it fails only because generated route types are missing, run the package task `pnpm --filter @rede-social/web run typecheck` (it runs `next typegen` first). A type error in either touched file is a failure of this task;
    3. Biome on the two touched files: `pnpm --filter @rede-social/web exec biome check components/social/SocialProfileBlock.tsx components/social/SocialProfileBlock.test.tsx`;
    4. `bash scripts/check-ui-literals.sh`;
    5. `TURBO_CACHE=local:r pnpm boundaries`.

    After the last vitest run (and again after the typecheck if it ran `next typegen`) run the cleanup script `/private/tmp/claude-501/-Users-igorvboas-Library-Developer-TRIA-rede-social/1469c712-ddb2-4071-813d-9bcc6b088af8/scratchpad/clean-vite-tmp.sh` (harmless `rm ... Operation not permitted` lines are expected) and remove `apps/web/.next/cache` and `apps/web/.next/dev` if they exist.

    Then commit once, path-scoped, so nothing else that is staged or untracked can ride along: confirm `git diff --cached --name-only` is empty or unrelated, `git add` the two files by explicit path, and `git commit -m "<subject>" -- apps/web/components/social/SocialProfileBlock.tsx apps/web/components/social/SocialProfileBlock.test.tsx`. Subject: `fix(web): a failed posts-count read drops the Publicações cell and the social block stays (12.6 WR-01)`, with a short body naming the rule and quick 261127-ufk. The message carries NO Co-Authored-By line and no other Claude trailer. Never stage anything under .claude/ or any unrelated untracked file. Do not push. Note the short hash of this commit (`git rev-parse --short HEAD`) for the next task.
  </action>
  <verify>
    <automated>cd /Users/igorvboas/Library/Developer/TRIA/rede_social && pnpm --filter @rede-social/web exec vitest run components/social components/profile && bash scripts/check-ui-literals.sh && MSG="$(git log -1 --format=%B)" && ! printf '%s' "$MSG" | grep -q "Co-Authored-By"</automated>
  </verify>
  <done>
    The social and profile component folders pass; typecheck, Biome on the two files, check-ui-literals and `pnpm boundaries` pass (or, for the typecheck, the package task passes when the bare tsc cannot run for a reason outside the touched files, and the SUMMARY says so); the last command confirms the commit message has no trailer and `git show --stat HEAD` lists exactly the two files; the Vite temp dirs and `apps/web/.next/cache` / `.next/dev` are gone; nothing was pushed.
  </done>
</task>

<task type="auto">
  <name>Task 3: Record the fix in the 12.6 documents and write the SUMMARY (docs left uncommitted for the orchestrator)</name>
  <files>.planning/phases/12.6-grade-de-publicacoes-no-perfil/12.6-REVIEW.md, .planning/phases/12.6-grade-de-publicacoes-no-perfil/12.6-UAT.md, .planning/phases/12.6-grade-de-publicacoes-no-perfil/12.6-VERIFICATION.md, .planning/phases/12.6-grade-de-publicacoes-no-perfil/12.6-MANUAL-PROOFS.md, .planning/quick/261127-ufk-fase-12-6-wr-01-falha-na-contagem-de-pub/261127-ufk-SUMMARY.md</files>
  <read_first>
    - .planning/phases/12.6-grade-de-publicacoes-no-perfil/12.6-REVIEW.md (the WR-01 block and its Fix paragraph)
    - .planning/phases/12.6-grade-de-publicacoes-no-perfil/12.6-UAT.md (test 6)
    - .planning/phases/12.6-grade-de-publicacoes-no-perfil/12.6-VERIFICATION.md (the human_verification entry for P17-P24, the 'Code Review Findings Weighed' WR-01 bullet, the closing paragraph that says WR-01 is open)
    - .planning/phases/12.6-grade-de-publicacoes-no-perfil/12.6-MANUAL-PROOFS.md (row P19, the 'P17 to P23' list, the closing 'Nothing else changed' bullet)
  </read_first>
  <action>
    Use Edit (scoped replacements), never Write, on the four existing documents. Find each spot by its text, not by line number (line numbers drift). Every note is dated 2026-11-27, one line, and cites quick 261127-ufk and the short commit hash from Task 2. Do NOT commit these files: the orchestrator makes the docs commit. Do not touch STATE.md or ROADMAP.md.

    1. 12.6-REVIEW.md: directly under WR-01 (after its Fix paragraph, before the WR-02 heading) append a short status line: fixed by quick 261127-ufk, commit the hash; a failed count read now drops the Publicações cell like an absent one, the follower and following cells, Seguir, Enviar mensagem and Desbloquear stay, and a failed social read keeps the error row. Leave the rest of the review (including WR-02 and IN-01..IN-05) as it is.
    2. 12.6-UAT.md test 6: the `expected:` line says a failed count shows the counts error row. Add a parenthetical there that says it is superseded by quick 261127-ufk (a failed count now drops the Publicações cell and the block stays). Leave the `result:` line and every other line exactly as they are (the result records the owner's word at the time).
    3. 12.6-VERIFICATION.md, only where the old behavior or WR-01 is stated as current: (a) the human_verification entry for the P17-P24 decisions, a double-quoted YAML string: append a short bracketed clause inside the string, with no double quote characters in it, saying the failed-count wording is superseded by quick 261127-ufk; keep the line a valid quoted string; (b) the WR-01 bullet under 'Code Review Findings Weighed': add one indented line under it that says it is superseded, fixed by quick 261127-ufk, commit the hash; (c) the closing sentence that says WR-01 is open and unfixed: append a bracketed superseded note. Do not change `status`, `status_by_verifier`, `score`, `covered_files`, `covered_digest`, any result or any table cell.
    4. 12.6-MANUAL-PROOFS.md (the ledger row for this behavior is P19, the item the UAT and VERIFICATION name as P17-P24): in the P19 table row add a parenthetical to the Proof cell saying it is superseded by quick 261127-ufk, and in the 'P17 to P23' P19 paragraph add one superseded line (a count outage now drops the Publicações cell and keeps the follower cells and the follow zone; the counts error row shows only when the social read fails; commit the hash). In the closing 'Nothing else changed' bullet that says WR-01 is NOT fixed, append a bracketed note that it was fixed afterwards by quick 261127-ufk. Do NOT edit any Status cell or the front matter `status`, and do not write `passed` anywhere: only Igor flips a ledger row, and the note leaves P19 as `pending`.
    5. Verify after the edits that the VERIFICATION.md front matter still parses as a closed quoted string on the edited line (`sed -n` on that line shows it starts with its list marker and ends with a closing double quote) and that `git diff --stat` for the four documents shows only small insertions, no deletions of results or statuses.
    6. Write 261127-ufk-SUMMARY.md in the quick directory (the GSD summary shape the earlier quick tasks use): what changed and the commit hash; which new tests were seen red first, by name, and the real pass counts of each command that ran; what was NOT run (the whole web suite, Playwright including apps/web/e2e/profile-grid.spec.ts, `pnpm verify`, anything hosted, any push or deploy); the files deliberately left unchanged and why (SocialCountsBlock, FollowCounts, OwnPostsCount, the two pages, the e2e spec). Then the items for the orchestrator and Igor: (i) 12.6-VERIFICATION.md covered_files include SocialProfileBlock.tsx and its test, so its covered_digest is now stale and was NOT re-attested; (ii) the design contract 12.6-UI-SPEC.md (UI-D-907 failure sentence and the E6 row) and the executed plans 12.6-06 and 12.6-08 still describe the old counts error row as the designed behavior; they were left as history and may deserve a one-line note if Igor wants the contract amended; (iii) the e2e spec does not pin this path, so no real-browser proof exists; (iv) the docs edits of Task 3 are uncommitted and ready for the orchestrator's docs commit; (v) the skeleton still draws three cells and then two on a count failure, accepted by the review.
  </action>
  <verify>
    <automated>cd /Users/igorvboas/Library/Developer/TRIA/rede_social && D=.planning/phases/12.6-grade-de-publicacoes-no-perfil && for f in REVIEW UAT VERIFICATION MANUAL-PROOFS; do grep -q "261127-ufk" "$D/12.6-$f.md" || exit 1; done && grep -Fxq "result: pass (on Igor's word, 2026-11-27; accepted as written; WR-01 of the code review is NOT fixed and stays open)" "$D/12.6-UAT.md" && grep -Eq '^status: passed$' "$D/12.6-VERIFICATION.md" && grep -Fq 'covered_digest: "v1:sha256:cb486ee7885d1fd777416447b1d47abcd846d5143a9d98797d9d335207f4abce"' "$D/12.6-VERIFICATION.md" && grep -Eq '^\| P19 \|.*\| pending \|$' "$D/12.6-MANUAL-PROOFS.md" && test -s .planning/quick/261127-ufk-fase-12-6-wr-01-falha-na-contagem-de-pub/261127-ufk-SUMMARY.md</automated>
  </verify>
  <done>
    Each of the four documents carries at least one 261127-ufk note (the REVIEW one names the commit hash and sits under WR-01); the UAT `result:` line, the VERIFICATION `status` and `covered_digest`, and the P19 ledger row's `pending` Status cell are byte-identical to before (the verify command asserts each); no other result, status or digest changed (the executor reads `git diff` for these documents by eye and finds only appended notes and the in-place parentheticals); the SUMMARY exists with the real evidence and the five hand-off items; the docs are left uncommitted and the working tree shows no other file modified by this plan.
  </done>
</task>

</tasks>

<threat_model>
## Trust Boundaries

| Boundary | Description |
|----------|-------------|
| browser to Next server component | the profile route renders the social block on the server; the viewer's permissions come from the composed bootstrap, never from the client |
| Next server to API | `getSocialProfile` and `getAuthorCount` call the API, which re-authorizes every request (tenant, block, follow lock) and owns the facts that drive the follow zone and the lock |

## STRIDE Threat Register

| Threat ID | Category | Component | Severity | Disposition | Mitigation Plan |
|-----------|----------|-----------|----------|-------------|-----------------|
| T-quick-ufk-01 | Information disclosure | SocialProfileData count cell | high | mitigate | A failed count read must never draw a number or the lock glyph: the two spreads keep `postCount` only for `ok` and `postsLocked` only for the API's `locked` answer; Q4 asserts no digit and no `group` role on a count error. The lock is never inferred from `viewerFollows` or from a failure (D-902 [informational]) |
| T-quick-ufk-02 | Elevation of privilege | follow / message / unblock zone | medium | mitigate | The zone stays driven only by the social facts (`canFollow`, `canMessage`, `blockedByViewer`) and the viewer's composed `chat.direct`; the fix changes only which failure hides the block, so a failed count cannot grant a control the social read did not. The API still re-authorizes every follow, unblock and message |
| T-quick-ufk-03 | Denial of service | profile social zone | medium | mitigate | This is the defect: one failing secondary count route removed the primary follow controls. After the fix a count outage degrades to a missing cell; Q4, Q4b and Q4c pin that the controls survive it |
| T-quick-ufk-04 | Repudiation | count failure visibility | low | accept | A swallowed count failure is already logged by `getAuthorCount` (`feed.author_count_failed`), so no new log is added and nothing is silently lost |
| T-quick-ufk-05 | Spoofing | doc edits to a closed phase | low | accept | Notes in 12.6 documents never change a result, status or digest and mark nothing passed; the ledger Status stays `pending` for Igor |
</threat_model>

<verification>
- `pnpm --filter @rede-social/web exec vitest run components/social/SocialProfileBlock.test.tsx` passes, with the new degraded-state cases seen red against the unchanged component first.
- `pnpm --filter @rede-social/web exec vitest run components/social components/profile` passes (the whole web suite only if free disk is above 6 GiB at that moment).
- Web typecheck, Biome on the two touched files, `bash scripts/check-ui-literals.sh` and `TURBO_CACHE=local:r pnpm boundaries` pass.
- `git show --stat HEAD` lists exactly the two source files and the message has no trailer; nothing pushed.
- The four 12.6 documents carry their 261127-ufk notes and no result, status, digest or ledger Status cell changed.
</verification>

<success_criteria>
- A profile whose posts-count read fails while its social read succeeds still shows the follower and following cells, Seguir or Seguindo, Enviar mensagem and Desbloquear, with no Publicações cell and no error row, in member mode and on the own profile.
- A profile whose social read fails still shows the 'Não foi possível carregar os seguidores' row with its 'Tentar novamente' link, whatever the count answered.
- No new string, no catalog change, no change to any file beyond the two source files and the planning notes.
- The code and tests are one atomic commit with no Claude trailer; the documents are updated and left for the orchestrator's docs commit; the stale verification digest and the leftover UI-SPEC wording are reported, not silently fixed.
</success_criteria>

<output>
Create `.planning/quick/261127-ufk-fase-12-6-wr-01-falha-na-contagem-de-pub/261127-ufk-SUMMARY.md` when done
</output>
