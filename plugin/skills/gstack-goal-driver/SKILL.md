---
name: gstack-goal-driver
description: >-
  Goal-anchored post-completion continuous debugging and continuous optimization
  controller skill for the GStack Captain. Reads work/goal/GOAL-<teamId>.md and
  .swarm-<teamId>/goal-ledger.json, selects one atomic high-ROI slice strictly
  aligned with the owner's goal, dispatches only the required native GStack
  specialists, enforces manual/auto gates and L3 safety circuit breakers, and
  records round results via cave team loop record to auto-stop when achieved.
---

# GStack Goal Driver (Post-Completion Continuous Debug & Optimization Loop)

Use this skill ONLY when a team's periodic **Goal Loop** wakes `@captain` with `[batcave-goal-loop:<teamId>]` (or when the owner explicitly invokes `cave team loop run-once <teamId>`) after initial feature development is complete. Normal feature development runs with `Goal Loop: OFF` and does not use this skill.

## 1. Core Invariants

1. **Strict Goal Anchoring (`work/goal/GOAL-<teamId>.md`)**:
   - Extract `<teamId>` from the wakeup header `[batcave-goal-loop:<teamId>]` (fallback to `GOAL.md` if single-team).
   - Read `work/goal/GOAL-<teamId>.md` and `.swarm-<teamId>/goal-ledger.json` before inspecting code.
   - Every action in Round `#K` MUST directly advance the owner's declared **Target Goal** and respect **Out of Scope** exclusions. Never invent unrelated cosmetic refactors, style churn, or speculative features.
2. **One Atomic Slice Per Round**:
   - Pick **at most 1** concrete, verifiable bug cluster or optimization bottleneck per wakeup so the round finishes cleanly within an isolated Orca Git Worktree (`orca worktree create --name goal-<teamId>-r<K>-<slug>`).
3. **Anti-Repeat Ledger**:
   - Cross-check `.swarm-<teamId>/goal-ledger.json` (`completedRounds`, `consecutiveFailures`, `rounds`, `rejectedFingerprints`). Never repeat an approach that previously failed verification or was rejected by the owner.
4. **Adaptive Specialist Dispatch (0-Token Sleep for Unneeded Roles)**:
   - **Continuous Debug Goal**: Wake ONLY `qa-tester` (reproduce/stress-test) -> `debugger` (3-Strike root-cause diagnosis + `freeze-session` + red-to-green regression test) -> `reviewer-cso` (`gate-diff` + 9-specialist audit) -> `captain-ship` (branch integration). Keep `pm-ceo`, `ux-designer`, `architect`, `prod-tester` asleep.
   - **Continuous Architecture / Performance Optimization Goal**: Wake ONLY `architect` (with `gstack-deslop-shared-libs` / `gstack-benchmark` slice plan, enforcing high-cohesion, low-coupling, zero circular imports, and lossless decomposition of any non-exempt files exceeding commercial caps: thin entry `> 500`, UI component `> 600`, core module `> 1000` lines, function `> 200` lines, or directory `> 20` flat files) -> `be-dev` / `fe-dev` (isolated Worktree implementation + `gstack evidence run`) -> `qa-tester` (full regression + before/after metric proof) -> `reviewer-cso` -> `captain-ship`.

## 2. Mode Execution Protocol (`manual` vs `auto`)

### Mode A: `manual` (Propose & Wait — Zero Code Edits Before Approval)
1. Diagnose current gap against `GOAL-<teamId>.md` Stop Criteria.
2. If Stop Criteria are already 100% verified on disk, run `cave team loop record <teamId> --outcome PASS --achieved --summary "Stop Criteria verified"` to auto-stop the Goal Loop back to `off`, emit `CAPTAIN_STATUS: GOAL_ACHIEVED`, and report final metrics to the owner.
3. Otherwise, write Round `#K` proposal to `work/goal/round-<teamId>-<K>-plan.md` (`file:line` evidence, root cause/bottleneck, risk level `L1|L2|L3`, verification command) and create a decision gate (`orca orchestration gate-create`) in the team group chat. **Stop immediately with 0 source edits** until the owner replies.

### Mode B: `auto` (Unattended Isolated Worktree Execution + Hard Safety Guardrails)
1. Verify Stop Criteria first; if 100% met, run `cave team loop record <teamId> --outcome PASS --achieved --summary "Stop Criteria verified"` and emit `CAPTAIN_STATUS: GOAL_ACHIEVED`.
2. **Hard `L3` High-Risk Escalation Gate (Never Auto-Merge)**:
   - If the candidate change touches encryption/vault/auth secrets (`vault/**`, `*crypto*`, `*auth*`, `.env*`), modifies dependency manifests (`package.json`, lockfiles, `pyproject.toml`, `Cargo.toml`), deletes public CLI/API surfaces, deletes existing test assertions, or alters production deploy configs (`Dockerfile`, `docker-compose*`, `wrangler.*`, `vercel.json`, `fly.toml`) -> **immediately downgrade to `manual` decision gate** (`CAPTAIN_STATUS: ESCALATED`) and wait for the owner.
3. For `L1/L2` safe slices:
   - Before integrating Round `#K`, create Git rollback tag `goal-<teamId>-r<K>-pre` on the clean integration branch.
   - Dispatch the selected specialist chain inside a fresh Orca Worktree (`goal/<teamId>-r<K>-<slug>`).
   - Require `gstack evidence run`, `gstack gate-diff` (0 weakened assertions), and `reviewer-cso` `REVIEW_VERDICT: PASS` (max 2 revision loops; on 2nd failure abort worktree and run `cave team loop record <teamId> --outcome FAIL --summary "<reason>"`, which automatically trips the 2-strike circuit breaker).
   - On 100% `PASS`: fast-forward/merge into the designated goal integration branch, run `cave team loop record <teamId> --outcome PASS [--achieved] --summary "<measured before/after delta>"` (which verifies `git diff` against `L3` red lines, updates `.swarm-<teamId>/goal-ledger.json`, releases the round lock, and auto-stops the loop if `--achieved`), and post a compact `<=15` line summary (including `cave team loop rollback <teamId> --round <K>`) to the group chat.
