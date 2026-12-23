---
name: lane-finish
description: "Delivery lane orchestrator's post-merge-only closeout (Phase 5, Done). Use once the user has confirmed a PR actually merged; records the local done overlay (advance --phase 5_done) and closes the estimate/calibrate loop by measuring what the work actually cost. Triggers include PR merged close this out, lane done, and finish this lane. Never use before merge or mid-review; Phase 1-4 and PR creation are the lane skill's job."
---

# Lane Finish (Phase 5)

## When to use this

- The user has said the PR is merged (not "approved", not "ready" — actually merged).
- "lane done" / "close this lane out" / "PR merged, finish it"

## The done overlay (why this matters)

- **Merging is the done signal**, not a separate action. `lane advance --phase 5_done`
  never rewrites `docs/spec/<intent-id>/lane-state.json`'s `current_phase` in place — it
  only writes a **local overlay** (`$LANE_DATA_DIR/done/...`, XDG data dir, outside the
  repo). The in-repo lane-state.json's last real state stays at `4_verify` (verified +
  PR submitted) — that's correct, not a bug; no post-merge commit back to the repo is
  needed.
- `lane status` reads the overlay and reports the lane as done even though the in-repo
  file never changed.

## Steps

1. Confirm the PR actually merged and get the real merge time + URL + merge commit:
   `gh pr view <pr-number> --json mergedAt,url,mergeCommit`.
2. Run `lane advance <intent-id> --phase 5_done --merged-at <mergedAt ISO8601> --pr-url <url> --merge-sha <mergeCommit.oid>`.
   - `--merged-at` is the only flag the CLI actually enforces as required (schema-checked
     at the 5_done transition) — cycle time is measured from the real merge time, not
     whenever this command happens to run. `--pr-url`/`--merge-sha` are optional but
     always worth passing when known, since they're recorded into the done overlay for
     provenance and are not filled in from anywhere else afterward.
   - This re-checks the spec_consensus gate one last time (same check `lane validate` ran
     at 4_verify). If spec_consensus was never ack'd, this fails with `Gate failed: ...` —
     go back, run `lane consensus <intent-id> --ack ...` (or `--refresh`/`--resolve-deviation`
     first if content changed since the last ack), then retry.
   - Optionally record a rework classification (write-once) in the same call, e.g.
     `--rework-status classified --rework-origin spec_gap --rework-detected-at 4_verify --rework-evidence <review-thread-url>`
     (or `--rework-status unclassified --rework-origin unknown --rework-detected-at unknown --rework-reason <why>`;
     `--rework-factor <taxonomy>` is repeatable). Anything only known later (e.g. a
     post-release regression) is recorded afterwards with
     `lane rework-classify <intent-id> --status classified --origin implementation_defect --detected-at post_release --evidence <issue-url>`,
     which refuses (exit 3) if a classification already exists or the lane has no done overlay
     yet; an unknown intent id is a usage error (exit 2), as for every other command.
3. **Close the estimate/calibrate loop** (design.md §5.1) — this is the whole point of
   having an estimator. First run `lane usage-import --intent <intent-id>`: it records a
   `usage_imported` event for every session bound to this intent (by `lane work run` /
   `lane work bind`). Skip it and calibrate marks each of those sessions "has never been
   usage-imported", and the observation is written but excluded from the k-NN population
   (`MIXED_OR_UNATTRIBUTED_USAGE`, issue #59). A session that was never bound cannot be
   bound normally after done; record it for audit only with
   `lane work start|bind --retroactive --reason <missed_bind|tooling_failure>` (it stays
   k-NN ineligible). Then
   `lane calibrate <intent-id> --session-id <id> [--session-id <id> ...]`
   with the real Claude/Codex session id(s) from this lane's work. This records a
   `CalibrationObservation` **and** a `scope:"lane"` `cost_ledger` entry from the same
   measurement (design.md §2.5) — the latter is what `lane emit-metrics` actually reads,
   so running calibrate here is also what makes a later `--post` (step 3.5) report real
   numbers instead of `no_data`. Since the done overlay from step 2 already exists at
   this point, the ledger entry is written into the overlay (not in-repo
   `lane-state.json`) — this step never needs a post-merge commit back to the repo. If a
   baseline estimate was adopted at Phase 1, this also records a `prediction_evaluation`
   scoring that estimate against what actually happened — feeding the k-NN population for
   future estimates. Optionally pass `--files-touched-observed <n>` (the actual diff file
   count) for a more complete predictor record.

   A session that also worked on other intents (typically the long-running session you
   are orchestrating from) can't be attributed to this intent alone: agent-cost measures
   it whole, and calibrate marks it "orphan usage" or "mixed", so the observation is
   excluded from the k-NN population. That is by design. Leaving it out keeps the
   observation eligible but records only the bound sessions' cost; say which you did
   in the step 4 report.
3.5. **Publish the usage snapshot when this repository opts in.** The marker makes this
   lane's token usage and estimated cost readable by anyone who can read the PR, so the
   default is not to publish. A repository opts in with the line `lane metrics: publish`,
   on its own, in the `AGENTS.md` or `CLAUDE.md` at its root. Check it with this command
   (any output means opted in; no output means not):

   `grep -hsxF 'lane metrics: publish' "$(git rev-parse --show-toplevel)"/{AGENTS,CLAUDE}.md`

   Nothing else counts as an opt-in: not `~/.claude/CLAUDE.md`, not a file in a parent or
   sub directory, and not a sentence that mentions the line. To opt out,
   delete the line; commenting it out does not turn it off.

   - Opted in: this step is required.
     1. Run `lane emit-metrics <intent-id> --repository <owner/repo> --pr <pr-number>` without
        `--post`, taking the owner, repo and number from the PR URL in step 1. (Without
        `--repository` the CLI uses `origin`, which in a fork is a different repository.)
     2. If it reports `coverage.status=no_data`, stop: do not post. There is nothing to
        publish, and posting would replace a real snapshot already on the PR with an empty one.
     3. Otherwise run the same command with `--post`. It posts the measured snapshot to the PR
        as a standardized `agent-metrics:v1` marker (design.md §5.5) that a harvester or
        dashboard can collect. Re-running it updates the same comment.
   - Not opted in: do not post, unless the user asks for it in this conversation. Steps 1 to 3
     apply then too.
   - The user can decline for one lane, for example as an outside contributor. Do not post, and
     say so in step 4.
   - Do this right after calibrate. `lane emit-metrics` measures the session logs again, and
     Claude Code deletes them after 30 days by default.
4. Report to the user: done overlay recorded, calibration observation written, and (if a
   baseline existed) how the prediction compared to reality. Always include one line on the
   usage snapshot: the PR comment URL, or why there is none (not opted in, declined, nothing
   measured, or the error `lane emit-metrics` printed). Never leave a skipped or failed step unsaid.

## Batch closeout for multiple lanes

There's no batch/sync command in v1 — finish each lane individually with the steps above.
If several lanes merged around the same time, just repeat steps 1-4 per lane.

## What this skill does *not* do

- No issue-tracker status update (no Linear/Jira/GitHub-Issues integration is wired to any
  CLI command in v1 — TrackerAdapter exists as a port but nothing calls it yet). Update
  your own tracker manually if you use one.
- No PR body editing, no external dashboard integration — v1 deliberately scopes this out
  (design.md §5.3/§8). The one thing it posts is the usage snapshot from step 3.5, and only
  in a repository that opted in.

## Troubleshooting

| symptom | what to do |
|---|---|
| `Invalid transition: 4_verify -> 1_intent` (or similar) | `lane status` to see what phase the lane is actually at; something advanced unexpectedly |
| `Gate failed: spec_consensus is not filled in` | run `lane consensus <intent-id> --refresh --spec-ssot-ref <ref>` first |
| `Gate failed: N unresolved deviation(s)` | `lane consensus <intent-id> --resolve-deviation <spec-ref> --rationale "..."` for each, then ack |
| `Gate failed: content changed since last --refresh` | spec.md or verification.yaml changed since the last `--refresh`/`--ack` — re-run `--refresh`, re-review, then `--ack` again |
| `Lane is already 5_done (local overlay: ...)` | already finished; nothing to do |
| PR not actually merged yet | don't run this skill — wait for the user to confirm the merge |

## Trigger keywords

- "lane done" / "close this lane out" / "PR merged, finish it"
- "Phase 5"
