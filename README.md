# spec-lane

Package: `spec-lane` · Command: `lane` · Repository: [`shiki-yusuke/spec-lane`](https://github.com/shiki-yusuke/spec-lane)

[日本語 README](./README.ja.md)

<!-- docs-sync: 2026-12-07 -->

A local-first delivery workflow for AI-assisted changes.

It stops a change before it moves forward when critical assumptions, acceptance
criteria, or required verification evidence are missing, while keeping consequential
decisions explicit for a human reviewer.

```text
Intent -> Spec/Critic -> Implement -> Verify -> Done
```

This is a from-scratch TypeScript rewrite of a private Python tool the author built and
used personally; the source project has no public existence, so this repo stands on its
own.

## What it stops

| Check | Failure it targets | Where it happens |
|---|---|---|
| Premise evidence | Implementing against a problem that was never confirmed to actually exist | Before `spec.md` is written |
| Dependency × Path cross-check | A cross-cutting change missing a path, state, or dependency it should have accounted for | Spec / before implementation |
| Success criteria matrix | An acceptance criterion with no corresponding evidence in the final diff | Verify / before opening a PR |
| Spec consensus | A spec/implementation deviation left unresolved, or a spec/verification edit nobody has acknowledged | Before completion |

Dependency × Path cross-check is **not** a fully automated CLI gate — it's a
skill-driven procedure that requires explicit human approval when it applies. The CLI
can check that a record exists and is shaped correctly; it can't check that its content
is honest, or that its own choice of axes was complete. See "How the gates work" below.

## Install

Requires Node.js 22.12.0 or later.

```bash
npm install -g spec-lane
lane --version
```

### From source (for contributing to `lane` itself)

Building from source requires Node.js 22.13.0 or later on the 22 line, or Node.js 24.x / 26.0.0 and later (Node.js 23 and 25 are not supported by the test toolchain). The commands below use npm to
run the [pnpm](https://pnpm.io/) version pinned in `package.json`. This checkout is a
pnpm workspace of four `@lane/*` packages (`schemas`/`core`/`adapters`/`cli`) that
`pnpm -r run build` compiles independently. For publication, `node scripts/build-publish.mjs`
produces a single self-contained `spec-lane` bundle from the same source.

```bash
git clone https://github.com/shiki-yusuke/spec-lane.git
cd spec-lane
pnpm_package=$(node -p 'require("./package.json").packageManager')
npm exec --yes --package "$pnpm_package" -- pnpm install --frozen-lockfile
npm exec --yes --package "$pnpm_package" -- pnpm -r run build
```

Make the `lane` command available globally from this checkout:

```bash
cd packages/cli
npm link
cd ../..
lane --version
```

(`npm link` creates a symlink from your global npm bin dir to this checkout's built CLI —
uninstall any time with `npm unlink -g @lane/cli`. If you'd rather not touch your global
npm state, invoke it directly instead: `node packages/cli/dist/main.js <command>`.)

### Optional: install the workflow as Agent Skills

The npm package installs the `lane` CLI, not the agent procedures in this repository. From
each target project's root, install both skills separately from GitHub:

```bash
# Codex
npx skills add shiki-yusuke/spec-lane --agent codex --skill lane --copy --yes
npx skills add shiki-yusuke/spec-lane --agent codex --skill lane-finish --copy --yes

# Claude Code (replace codex with claude-code)
npx skills add shiki-yusuke/spec-lane --agent claude-code --skill lane --copy --yes
npx skills add shiki-yusuke/spec-lane --agent claude-code --skill lane-finish --copy --yes
```

These commands were exercised with `skills` CLI 1.5.23 on 2026-08-23. `npx skills` is a
third-party installer: installation fetches from GitHub, and its documentation says anonymous
install telemetry is enabled by default. Set `DISABLE_TELEMETRY=1` for that installer if needed.
The commands intentionally create project-local copies; repeat them in each target repository.
The installed spec-lane CLI itself remains local-first.

### Optional: agent-cost, for cost calibration, `lane next`, and `lane emit-metrics`

`lane calibrate`, `lane usage-import`, the Codex side of `lane next`, and `lane emit-metrics` all call out to
[agent-cost](https://github.com/shiki-yusuke/agent-cost), a separate CLI that reads local
Claude Code / Codex CLI logs to measure real token usage and cost. `lane estimate` itself
never calls it — it only ever reads the local calibration population that `lane calibrate`
has already written. Install agent-cost (see that repo's own README) and make sure
`agent-cost` resolves on PATH, or pass `--agent-cost-bin <path>` to the commands that need
it. Without it, everything else in `lane` still works — you just won't have real usage
numbers to calibrate or emit against. Each of these commands also accepts
`--agent-cost-timeout-ms <n>` (default `180000`, max `3600000`): the number of
milliseconds before the agent-cost subprocess is sent SIGTERM. The default was raised from
30 s after issue #42, where a long session's transcript scan took over 30 s and made
`lane calibrate` fail with a generic `Command failed` error.

## Quick start

Run these from the root of whatever repo you want to manage lanes for (`lane` looks for
`docs/spec/` relative to your current directory by default — see "Configuration" below).
This is the mechanical skeleton; the full procedure (including exactly what "premise
check" and "dependency/path cross-check" require) lives in
[`skills/lane/SKILL.md`](skills/lane/SKILL.md) and
[`skills/lane-finish/SKILL.md`](skills/lane-finish/SKILL.md) — point an AI coding agent at
those two files and it can drive the whole flow below directly.

```bash
# 1. Start a new lane
lane start I-2026-01-15-my-first-change \
  --business-goal "Reduce onboarding friction in the setup flow." \
  --user-visible-intent "New users see setup steps in the right order." \
  --primary-user "new_user" \
  --risk low

# 2. Before writing spec.md: record premise evidence in intent.yaml (does this change
#    rest on a problem you actually confirmed exists? live observation, existing data, or
#    at minimum a static code trace). lane validate checks the record's shape, not its
#    honesty.
lane validate I-2026-01-15-my-first-change

# 3. Write docs/spec/I-2026-01-15-my-first-change/spec.md (EARS rules + Gherkin
#    scenarios), including a Dependency x Path cross-check section if this change is
#    cross-cutting or touches a shared path -- that section needs explicit human approval
#    before step 5 below, not just existing on disk.

# 4. Write docs/spec/I-2026-01-15-my-first-change/critic.yaml (the 9-lens self-review),
#    then check both artifacts:
lane validate I-2026-01-15-my-first-change
lane advance I-2026-01-15-my-first-change --phase 2_spec

# 5. Implement the change (branch, real code + tests), then:
lane advance I-2026-01-15-my-first-change --phase 3_implement

# 6. Write verification.yaml, including a success_criteria_matrix that cross-checks every
#    line of intent.yaml's own intent.success against the final diff, then resolve
#    spec_consensus:
lane consensus I-2026-01-15-my-first-change --refresh \
  --spec-ssot-ref docs/spec/I-2026-01-15-my-first-change/spec.md
lane consensus I-2026-01-15-my-first-change --ack --reviewer-kind self --reviewer-id you
lane validate I-2026-01-15-my-first-change
lane advance I-2026-01-15-my-first-change --phase 4_verify

# 7. Open a PR. Optionally attach a standardized token-usage snapshot to it:
lane emit-metrics I-2026-01-15-my-first-change --post --pr 1

# 8. Once the PR is merged:
lane advance I-2026-01-15-my-first-change --phase 5_done \
  --merged-at 2026-01-16T09:00:00Z --pr-url https://github.com/you/your-repo/pull/1
#    (optional, write-once: --rework-status/--rework-origin/... at 5_done, or later via
#    `lane rework-classify <id> --status ... --origin ... --detected-at ...`)
```

Run `lane <command> --help` for every flag a command accepts.

### Two layers of enforcement

`lane validate` is the early-feedback path — run it any time, at any phase, to see
what's currently missing. It never changes phase and never blocks anything by itself.

`lane advance` is the final mechanical backstop. Immediately before changing phase state
it re-evaluates every gate applicable to that transition; an `error`-level diagnostic
blocks the transition and leaves `lane-state.json` completely unchanged — there's no
partial or "failed attempt" state left behind to clean up.

Both commands read the *same* gates against the *current* on-disk artifacts — `validate`
just lets you see a gate's verdict before you actually try to cross it.

## How the gates work

**Warnings vs. errors.** A `warning` is a visible diagnostic that does not by itself
block a transition (the CLI often can't know whether it truly applies to your change). An
`error` blocks the transition. Every diagnostic is tagged with the gate that raised it
(`[gateId] message`), so it's traceable back to source.

**Premise evidence** — the CLI can check that a `required`/`reproduced`/`method`/
`evidence` record exists and is shaped correctly, and it hard-blocks a change that
explicitly records `required: true` with `reproduced: false`. It cannot check whether the
recorded evidence is actually true, or whether this specific change genuinely needed the
check in the first place. In short: **lane requires the premise check to be recorded, and
blocks a required premise that was explicitly not reproduced** — it does not itself prove
the premise is real.

**Success criteria matrix** — every line of `intent.yaml`'s `intent.success` gets
cross-checked against the final diff and recorded with a `covered_by`/`evidence`/
`negation_test`. Matching against `intent.success` is **normalized, exact-text
equality** (whitespace/markdown-link/emphasis differences only) — not LLM fuzzy semantic
matching. A criterion that's been summarized or paraphrased rather than transcribed
verbatim will not be recognized as covering the original line.

**Dependency × Path cross-check** — for a cross-cutting change, `spec.md` enumerates the
new dependencies/states/guards being introduced and the existing paths that need to
respect them, then cross-checks every cell. Any "does not reference" or "unknown" cell
must be promoted to a named test. When this section applies (or it's unclear whether it
does), it requires **explicit human approval** before implementation starts — `lane
validate` does not check this section's content at all, only that the artifacts it lives
in are schema-valid. The table also has known blind spots by construction: it doesn't
look at how the implementation holds its own internal state, at assumptions about
external data shape, or at whether the premise/success-criteria checks above were
actually done honestly. A completed table is not a claim of completeness.

**Spec consensus** — `lane consensus` binds a reviewer's acknowledgement to the *exact*
content of `spec.md` and `verification.yaml` by content digest. Editing either file after
an ack invalidates it automatically, and any unresolved spec/implementation deviation
blocks completion until it's recorded and resolved. `critic.yaml` is **not** part of that
digest — don't generalize this into "editing any artifact invalidates the ack."

**External verify** (opt-in) — the only gate that runs something outside lane. A lane may
declare a verification command in `intent.yaml`, and `lane` refuses the
`3_implement -> 4_verify` transition unless that command exits zero:

```yaml
# intent.yaml
external_verify:
  argv: ["/usr/local/bin/your-verify", "--some-flag"]   # argv[0] must be an ABSOLUTE path
  timeout_seconds: 60                                    # 1..600, default 60
```

Declaring it is **not** enough to run it. You separately authorize that exact command in a file
lane fixes the location of:

```yaml
# ~/.config/lane/external-verify.yaml   (fixed path; NOT selectable per invocation)
allowed_command_digests: ["sha256:..."]
```

Run `lane validate` once and the refusal message prints the exact digest to add. Properties
worth knowing before enabling it:

- **Authorization covers the whole command** — every argv element, the timeout, *and the
  working directory it runs in*. Authorizing `/usr/bin/node script.js` therefore does not
  authorize `/usr/bin/node -e '<anything>'`, and an authorization granted in one checkout
  does not carry to another. That last part matters: only `argv[0]` has to be absolute, so a
  later argument like `scripts/verify.js` resolves against the child's working directory.
- **Authorization does not live in the profile, and no flag or environment variable can point
  at it.** This is the part that took four attempts to get right, so it is worth stating why.
  Every earlier design let *something* select where authorization came from — the profile
  (`--profile`), then `LANE_PROFILE_PATH`, then `LANE_CONFIG_DIR` — and each one was
  reproducibly defeated by an attacker who controls both the repository and that pointer.
  A repository setting `LANE_PROFILE_PATH` in `.envrc`/mise/npm scripts is *normal*, so it was
  never evidence that a human vetted anything. The store is therefore read from `$HOME` only.
- **What lane assumes, stated plainly.** This gate assumes the process environment (`HOME`,
  `PATH`, the `lane` binary itself) and the contents of `~/.config/lane` are under the
  operator's control. What it defends is the contents of the worktree and the spec directory.
  It does **not** inspect the store's ownership, permissions, or link count.
- **If the thing being gated is what invokes lane, none of this holds.** An agent that can run
  `HOME=... lane advance` chooses its own authorization store (`os.homedir()` returns `$HOME`
  verbatim when set — measured, not assumed). The boundary only exists when a harness or a human
  invokes lane, or the environment is otherwise pinned.
- **One overlap is detected rather than assumed away.** "The store is in your home directory,
  which you control" stops being true if `~/.config` is symlinked into a repository — ordinary
  with stow/chezmoi. If the gated repository *is* that one, anything able to edit the worktree
  can append its own digest without touching your home directory at all. lane resolves the store
  through symlinks and refuses when it lands inside the repository being gated.

  **This detects a misconfiguration; it is not a barrier.** Four rounds of review were spent
  trying to make it one, and it was defeated every time — the last two by planting a `.git` in a
  subdirectory to shrink what counts as "the repository", and by hard-linking the store, writing
  through the link, and deleting it (which leaves the link count back at 1 and the injected
  digest in place). Both reproduced. The reason it cannot be a barrier is structural: lane and
  the adversary run as the same user, so no permission bit distinguishes them; answering "can
  this file be written from inside the tree" would need every name for the inode and every past
  write, and neither is obtainable.

  What keeps the store out of reach is how the agent's sandbox is scoped, and the distinction
  matters: **"writes confined to the worktree" is not enough.** Under a path-prefix write filter,
  `link(~/.config/lane/external-verify.yaml, worktree/x)` creates a name *inside* the worktree
  and writing through it targets a path *inside* the worktree — both permitted, and the store's
  bytes change anyway. What is actually required is that no path the adversary can create
  resolves to the store's inode, which is a mount/filesystem-view property (don't expose `$HOME`
  in the agent's view, and `link()` fails outright). lane verifies none of this. **If your agent
  is sandboxed by path prefix rather than by filesystem view, this gate's authorization is not
  protected.**

  The check earns its place on the honest case: an operator whose `~/.config` is symlinked into
  a repository cannot see that their authorization file is now inside the tree being gated, and
  nobody is evading anything. Even there it is incomplete — launching lane from inside a
  submodule shrinks the repository it compares against, and an overlap with the outer repository
  goes unreported.
- **Never a shell.** argv elements are passed verbatim; a metacharacter in an argument is
  an argument.
- **Fail-closed.** A non-zero exit, timeout, spawn failure, signal death, output past the
  1 MiB buffer, an unauthorized command, an authorization store that overlaps the gated
  repository, cannot be resolved, or cannot be parsed, a verification runner that throws, or a
  blocked recursion all refuse the transition. `lane advance` leaves `lane-state.json`
  untouched; `lane validate` still appends its usual `effective_risk_log` entry, which it does
  on every call before any gate runs and which never touches `current_phase`.
- **The command's output is echoed, not inspected.** On failure lane appends a truncated
  tail (20 lines / 2000 chars) of the child's output to the diagnostic and **does not redact
  it**. Not printing secrets is the command's responsibility, not lane's.
- **`lane validate` really runs it** (once per call — a dry-run that skipped the check would
  report "this would pass" without having checked). It never writes a gate snapshot.
- **Recorded when it passes.** A successful transition stores the command digest, exit
  status and completion time in `lane-state.json`'s `gate_snapshots.external_verify`, so
  "verified" is later distinguishable from "nothing was configured". Removing the
  configuration and re-crossing the edge deletes that record rather than leaving it stale.
- **What it still does not pin: the contents of the file at that path.** Editing an authorized
  script in place keeps the same digest, by design — that file is part of the working tree you
  review. And `["/usr/bin/env", "node", …]` is accepted, in which case `env` re-resolves the
  interpreter through `$PATH` despite the absolute-path rule on `argv[0]`; authorize launchers
  knowingly.
- **Not re-run at `5_done`**, and not a boundary against hostile code: the recursion guard
  (`LANE_EXTERNAL_VERIFY_ACTIVE`) stops a cooperative verifier from re-entering lane, not a
  child that deliberately strips it. Windows is unsupported (no shell means `.cmd` / `.bat`
  can't be launched directly).
- Not to be confused with a profile's `required_commands`, which is documentation only and
  is never executed by lane.

## Design-critic track (opt-in pilot)

`lane start --design` activates a second, separate track for lanes where the choice of
*which design* to build is itself the risky decision. It is **not enabled by default**,
never gated on unless you pass `--design`, and is measured (did a decision ever change
after a review, did any review surface a real falsifier) before it is ever promoted to a
default-on gate — see `docs/spec/I-2026-08-18-design-critic-injection/spec.md` for the
falsifiable criteria.

**This is a different thing from `critic.yaml`.** `critic.yaml` is the pre-existing
nine-lens **spec critic**: it reviews the *spec you are about to implement*, may be
self-authored, and is written once per lane at the spec phase. The design-critic track
reviews *design options* (the artifact created by `lane design submit`) before a spec is
even drafted, records who shaped those options and who reviewed them as structured engine
references, and mechanically **derives** an independence classification from that
record — it never accepts a producer's own claim of independence. Do not conflate the
two; naming, state fields, and gates are kept deliberately separate.

`lane design status` reports per-option coverage and each review's derived
classification (with reasons) before ever showing a bare count, and separates *total*
reviews from *qualifying* reviews rather than reporting one number. Establishment can be
overridden (`lane design override`) — an explicit, scoped operation, never a field you
edit inside an artifact you also authored — and an override is always reported as
**operator-asserted**, not verified.

**Residual risk, stated plainly:** none of this proves a critic review was ever delivered
to the engine it names, that the engine had no other context, or that the derived
classification is correct — it only establishes what was recorded and derives a
classification from it. `lane` also never invokes a model for either critic; a human or a
wrapper script runs the review and hands lane the result.

**Vendored dependency, and how its pin is verified.** The independence derivation and the
`design-options/v1` document shape are vendored from an external contracts repo
(`packages/core/src/vendor/derive-independence/`,
`packages/schemas/test/fixtures/design-options/`), each pinned by upstream commit and a
tree hash recorded in that directory's `UPSTREAM` marker. The content-hash check runs
unconditionally in every environment; the separate "does this pin still resolve on
upstream `main`" check needs a local checkout of that repo and is **mandatory in this
repo's own CI** (`.github/workflows/ci.yml`) but stays **opt-in** for anyone else running
this test suite, including an end user of the published npm package — set
`LANE_UPSTREAM_PLAYBOOK_PATH` to a local checkout to exercise it; unset, it reports
"unknown" rather than a false pass.

## Agent-metrics emission

```bash
lane emit-metrics <intent-id>          # print a token-usage snapshot marker
lane emit-metrics <intent-id> --post   # upsert it as a PR comment instead
```

Posting makes a lane's token usage and estimated cost readable by anyone who can read the PR,
so the `lane-finish` skill posts only in a repository that opts in with the line
`lane metrics: publish`, on its own, in the `AGENTS.md` or `CLAUDE.md` at its root. The CLI
itself does not check this: `--post` always posts.

`spec-lane` is one reference emitter for the external `agent-metrics:v1` contract — not
a metrics platform. What it owns:

- the delivery ledger (which sessions did the work, attributed to which lane phase)
- activity attribution and session deduplication
- invoking `agent-cost` to measure real token usage
- building a conformant `agent-metrics:v1` payload
- optionally publishing/upserting that payload as a PR comment

What it explicitly does **not** own: the protocol itself, repository-wide harvesting,
long-term storage, or team/monthly reporting — those live in separate projects (below).

## Session-to-task binding, usage import, and attribution audit (M0 pilot)

```bash
# 1. Start a task_run for a phase you're about to work on
lane work start --intent I-2026-01-15-my-first-change --phase 3_implement

# 2a. Spawn a wrapped claude/codex session -- session_id is bound automatically
lane work run --intent I-2026-01-15-my-first-change --phase 3_implement -- claude -p "..."

# 2b. ...or, for a session you started yourself, bind it manually
lane work bind --intent I-2026-01-15-my-first-change --session-id <id> --agent claude

# 3. Measure every session bound to this intent's active task_runs via agent-cost
lane usage-import --intent I-2026-01-15-my-first-change

# 4. Audit the whole trace ledger (global, not per-intent) for clean attribution
lane attribution audit --require-coverage 1.0
```

`lane work run` adds one environment variable to its wrapped claude/codex child:
`LANE_WORK_TASK_RUN=<task-run-id>`, the task_run that child's session is being bound to
(the parent's own value is restored once the child is spawned). It is additive: a child that
does not read it sees exactly the same argv, stdin/stdout/stderr and exit code as before. Its
reader is `lane work check` (see "SessionStart bind check"), which uses it to avoid suggesting
a second, manual bind while the wrapper is still recording its own.

These commands build the append-only **trace ledger**
(`$LANE_DATA_DIR/trace/events.jsonl`) that underlies `agent-metrics:v1` emission above:
`lane work run`/`lane work bind` record `session_bound`, `lane usage-import` records
`usage_imported`/`attributed_to` and upserts a `scope:"phase"` cost-ledger entry, and
`lane attribution audit` reads the ledger back to certify (or flag) the "1 session binds
to exactly 1 task" accounting principle everything downstream depends on. Binding uses
wrapper spawning, not a hook: Claude gets a pre-assigned `--session-id` nonce; Codex's
`session_id` is read from `codex exec --json`'s leading `thread.started` event, after the
process has already started (a measured asymmetry, not an oversight — a hook-based
approach was tried and cut for failing silently). A session bound to more than one task
is never silently resolved — it's flagged `MULTI_TASK_BINDING` and excluded from
`exactly_attributed`, never apportioned by a time-ratio guess. Once an intent is done,
plain `lane work start|bind|run` is refused; a missed binding can only be recorded for
audit with `lane work start|bind --retroactive --reason <missed_bind|tooling_failure>`,
and such a session is never k-NN eligible.

### SessionStart bind check (`lane work check`)

A session that is never bound is lost to calibration: `lane usage-import` only measures bound
sessions, and a bind recorded after done is audit-only, never k-NN eligible. `lane work check`
catches the gap while the session is still running. It is read-only (it never binds, and never
writes a trace event, `lane-state.json` or any other file), prints at most one line, and always
exits 0, so it can never block a session. Run it from a SessionStart hook; the hook payload on
stdin supplies `session_id` (and `cwd`), and the agent is passed explicitly with `--agent`.

Claude Code (`.claude/settings.json`):

```json
{
  "hooks": {
    "SessionStart": [
      { "hooks": [{ "type": "command", "command": "lane work check --agent claude" }] }
    ]
  }
}
```

Codex (`.codex/hooks.json`):

```json
{
  "hooks": {
    "SessionStart": [
      { "hooks": [{ "type": "command", "command": "lane work check --agent codex" }] }
    ]
  }
}
```

Outside a hook, pass both flags: `lane work check --session-id <id> --agent claude|codex`
(stdin is then never read). When exactly one task_run of this repo is in progress -- its lane
is `running` at `2_spec` or `3_implement` and the task_run was started at that same phase --
and the session has no binding, the warning ends with the exact command to run:

```text
lane work bind --intent=<intent-id> --task-run=<task-run-id> --session-id=<session-id> --agent=<claude|codex>
```

The command always selects the task_run with `--task-run=` and uses raw `--flag=value` tokens
with no shell quoting, so it is printed only when every id matches
`^[A-Za-z0-9][A-Za-z0-9._:-]*$`, running it from the same cwd would reach the same task_run and spec dir, and `lane work bind`
would accept it there (no done overlay, readable spec dir); otherwise the warning names the
intent without a command. If the session is already bound to a different
task_run, it prints a diagnostic and no command (another bind would make the session mixed);
with two or more in-progress task_runs it names them all instead of guessing. No lane in
progress, an already-bound session, missing identity, or unreadable data prints nothing.
Stdin is read for at most 1.5 s and 64 KiB (never from a TTY); a pipe that stays open or a
larger payload counts as no input. Inside a session spawned by `lane work run`, the child gets
`LANE_WORK_TASK_RUN=<task-run-id>`; when it names the only in-progress task_run exactly and the
session has no binding to a different task_run, the check is silent, because the wrapper
records that bind itself (for Codex only after `thread.started`). Two or more in-progress
task_runs still print the ambiguity line, a conflicting binding still prints its diagnostic,
and any other value is ignored. The bind command is printed only when `lane work bind
--task-run=<id>` from that cwd would select the same active-work entry as the check did.

The check finds work by the same cwd identity `lane work start` used -- the hook's `cwd`
verbatim, else the process cwd. It does not look upward for a parent directory, so a
`lane work start` run at the top of the checkout is not seen from a hook running in a
subdirectory. Start and check from the same cwd; a subdirectory start/check also needs the
same explicit `--spec-dir` (or `LANE_SPEC_DIR`). Task_runs are never closed, so an older
task_run started at the lane's current phase still counts as in progress.

### SessionStart closeout check (`lane closeout-check`)

Merging a PR in the browser starts nothing on your machine, so Phase 5 (`lane-finish`) is easy to
forget. `lane closeout-check` warns, in one line, about lanes that are merged but were never
closed out. It is read-only, uses no network, and always exits 0, so it can never block a session.

```json
{
  "hooks": {
    "SessionStart": [
      { "hooks": [{ "type": "command", "command": "lane closeout-check" }] }
    ]
  }
}
```

A lane is reported when all of these hold:

- its `lane-state.json` on the default branch says `4_verify` (that is where a merged lane stays;
  see `lane-finish`) and is not aborted. The default branch is `origin/HEAD`, `origin/main` or
  `origin/master` as last fetched, or a local `main`/`master` when there is no remote. A merge is
  noticed after your next `git fetch` or `git pull`. A lane merged at an earlier phase is not
  reported
- the default branch last changed that file within 30 days (`--max-age-days <n>`, 1 to 3650), so
  a bulk edit of old `lane-state.json` files makes those lanes look recent again.
  Claude Code deletes transcripts after 30 days by default, so an older lane usually can no longer
  be measured
- no done overlay for the intent exists on this machine, from any checkout or worktree

When it cannot tell, it prints nothing. That includes shallow clones, git calls that take longer
than 3 seconds in total, and a fork whose `origin` is not the repository you merge into. If
`origin/HEAD` still names an old default branch, run `git remote set-head origin -a`.

The done overlay is local, so a teammate's lane also looks open here. In a repository you share,
put the hook in your own settings (`~/.claude/settings.json` or `.claude/settings.local.json`)
rather than the committed `.claude/settings.json`, and expect it to name lanes other people merged.

`lane evidence export --format lane-evidence:v1 --intent <id>` prints a digest bundle of
everything a lane has produced so far (intent/spec/verification digests, matrix/
consensus-ack/premise-evidence summaries, done-overlay, cost-ledger totals) — a first-cut
shape owned by `spec-lane` itself for now, not yet a frozen external contract.

`trace/v1`, `attribution/v1`, and `estimate/v2` (below) are external contracts from
[`ai-agent-skills-playbook`](https://github.com/shiki-yusuke/ai-agent-skills-playbook)
that `spec-lane` mirrors and verifies against that repo's own vendored fixtures — see
`packages/core/test/fixtures/{trace,attribution,estimate}/UPSTREAM` for the exact pinned
commit and `packages/core/test/{trace,attribution,estimate-v2}-fixtures.test.ts` for the
conformance tests themselves.

### `estimate/v2`: an honesty layer, not a bigger model

`lane estimate` still runs the same k-NN/leave-one-out estimator it always has (unchanged
by this section). What's new is a second, stricter judgment layered on top: whether that
prediction is even trustworthy enough to report at all. A `decision_v2` field records
either a point estimate (`status: "predicted"`) or an honest refusal (`status:
"abstained"`, with a reason like `INSUFFICIENT_POPULATION` or `NOVEL_SURFACE_UNKNOWN`) —
there is no third "best guess anyway" state.

This requires a `profile.estimate.cohort` block (`agent_type`, `model_provider`,
`model_generation`, `model_id`, `routing_policy_digest`, `prompt_policy_digest`,
`execution_profile_digest` — see `profiles/generic.profile.yaml` for where it would go).
Without it, `lane estimate` refuses to write. Observations recorded without a cohort
tag are never treated as a silent match; they are excluded from the v2 eligible
population. With a cohort configured and no `--novel-surface` flag, the
estimation predictor `predictors.novel_surface` (built at estimate time; the intent
schema has no such field) is `"unknown"`, so
`decision_v2` is `abstained` with `NOVEL_SURFACE_UNKNOWN` regardless of how many
observations are eligible. This is the specified behavior in spec-lane 1.0.

Choose the declaration that matches the target intent. Use `lane estimate <id> --novel-surface established`
for an established surface or `lane estimate <id> --novel-surface novel` for a novel one.
The v2 novelty check runs before k-NN. A declaration clears only that check, so v2
can still abstain with `INSUFFICIENT_POPULATION`, for example while too few
cohort-tagged observations are available after an upgrade.

The revision records the declaration and its provenance in `novel_surface_declaration`.
The stored `predictors.novel_surface` stays `"unknown"`. If either side of a distance
comparison has `"unknown"`, only the novelty dimension is omitted.

## The public measurement pipeline

```text
Claude Code / Codex
        │
        ▼
    agent-cost
 local measurement
        │
        ▼
    spec-lane
 lane ledger / attribution
        │
        ▼
 lane emit-metrics
        │
        ▼
 agent-metrics:v1
 hidden PR comment
        │
        ▼
 agent-metrics-harvester
 verify / collect / store
        │
        ▼
 JSONL / SQLite
        │
        ▼
 agent-metrics-report
 cost per merged PR
```

### Protocol

The normative contract lives outside this repo, in
[`ai-agent-skills-playbook`](https://github.com/shiki-yusuke/ai-agent-skills-playbook)
(`docs/protocols/agent-metrics-v1.md`), frozen at tag
[`agent-metrics-v1.0.0`](https://github.com/shiki-yusuke/ai-agent-skills-playbook/tree/agent-metrics-v1.0.0).
`spec-lane` implements the reference emitter for that external contract; it doesn't
define it. A few of the protocol's own design choices, briefly:

- a **snapshot**, never a delta — a re-emit fully replaces the prior one, no merge logic
- a **checksum**, not a signature — integrity, not authenticity (transport-level auth is
  the harvester's job, e.g. a GitHub-authenticated fetch)
- explicit `coverage`/`omissions` fields — a harvester can tell a genuine zero from
  missing data
- **no personal-identity dimension** — the protocol measures work/process telemetry, not
  individual performance; personal-identity fields (author, reviewer, email, etc.) are
  forbidden by the protocol itself, not merely hidden at some later dashboard step

Full details live in the protocol doc itself, not duplicated here.

### End-to-end validation

The public reference pipeline has been exercised end to end on GitHub: a `spec-lane`
marker was posted to a real PR comment, collected by the reference harvester
([`agent-metrics-harvester`](https://github.com/shiki-yusuke/agent-metrics-harvester)),
persisted to its store, and re-fetched through the unchanged/idempotent (HTTP 304) path.

As of this writing, `spec-lane`'s own CI is green, the protocol is frozen at
`agent-metrics-v1.0.0`, this live canary has been exercised successfully, and
`agent-metrics-harvester`'s CI (including its Node 22 compatibility suite and the
cost-per-PR reporter's own tests) is green — this is a **public, end-to-end measurement
pipeline** in the sense that every stage above has been exercised and its CI passes, not
a claim that it has seen production-scale traffic or every possible input shape.

### Cost per merged PR

[`agent-metrics-report`](https://github.com/shiki-yusuke/agent-metrics-harvester)'s
`cost-per-pr` command reports **estimated AI-assisted coding cost per merged PR** — not a
cost precisely billed to any one PR. The denominator is PRs merged within a period; the
numerator is cost snapshots generated within that same period — two independently-counted
populations, not a 1:1 join. It deliberately does not round missing or ambiguous data
down to a clean `$0`: unpriced, unknown, partial, and insufficient-sample cases stay
visible as such rather than becoming an artificially confident number. See that repo's
own docs for the full metric definition and sample-size policy.

## Dogfooding

`spec-lane` has now been used to drive two of its own public changes through the full
lane workflow, end to end:

- **MP-3** (the `agent-metrics:v1` emitter above) revealed three rough edges in the
  workflow itself: misleading `--paths` wording in `skills/lane/SKILL.md`, an
  undocumented closed enum for `critic.yaml`'s `taxonomy` field, and `lane validate`
  printing a raw, unformatted schema-error object instead of a readable message.
- **MP-7** turned those three observations into a documentation fix, a CLI diagnostics
  fix, and dedicated regression tests — closing the loop: dogfood → finding → fix →
  regression test.

Two runs is two runs — this is evidence of the workflow surviving contact with its own
author's real changes, not a claim of being battle-tested or production-hardened.

## Using spec-lane with coding agents

If you're driving `lane` through an AI coding agent rather than by hand, point it at:

- [`skills/lane/SKILL.md`](skills/lane/SKILL.md) — Phase 1 (Intent) through Phase 4
  (Verify/PR): starting a lane, premise evidence, spec/critic, the dependency/path
  cross-check, implementation, the success-criteria cross-check, spec consensus, and PR
  creation.
- [`skills/lane-finish/SKILL.md`](skills/lane-finish/SKILL.md) — the post-merge-only
  Phase 5 closeout: recording the done overlay and closing the estimate/calibrate loop.

Both files describe the same flow as the Quick start above, written for an agent to
follow directly rather than for a human to read once.

## The four evolved features

On top of the gates above, `lane` layers four features that go beyond the original
private tool it's based on:

1. **Estimate / calibrate** — `lane estimate <id> [--impact-scan-file <report.md>] [--adopt]`
   predicts token/cost usage (p50/p80) from a k-NN model over past measured work, always
   labeled with how much to trust it (`experimental` below a 30-observation population,
   `reference_table` fallback below 8). `lane calibrate <id> --session-id <id>` measures
   what a lane's work actually cost (via agent-cost) and, if a baseline was adopted, scores
   the prediction against reality — feeding the next estimate's population.
2. **`lane next`** — a decision table of every lane with an adopted baseline estimate
   against your current Claude/Codex resource snapshots (`~/.claude/rate-limits.json` via
   your Claude Code statusline, and a manually-configured weekly Codex credit budget). It
   only ever shows `fits`/`not_fit` when the predicted cost and a budget constraint share
   the exact same unit — no invented USD-to-credits conversion — and suppresses every
   verdict (showing only raw numbers) when the underlying data is stale or incompletely
   priced.
3. **Knowledge** — `lane knowledge-append`/`lane knowledge-query --paths <path> [--paths
   <path> ...]` (repeatable, one value per flag) is a small, deterministic
   lessons-learned database: append a finding or decision once, and future lanes touching
   the same paths get it surfaced (score >= 0.70, top 3 overall, max 2 per review lens) as
   `knowledge_candidates` your spec/critic review can cite.
4. **Agent-metrics emission** — described above.

See `docs/design.md` for the full design rationale behind each of these, and for
`spec_consensus`'s own design notes (the fourth original evolved feature, folded into
"How the gates work" above since it's part of the core enforcement story now).

## Configuration

| What | Default | Override |
|---|---|---|
| Where lane specs live | `docs/spec/` under your current directory | `--spec-dir <path>` or `$LANE_SPEC_DIR` |
| Runtime data (knowledge records, calibration observations, done overlays) | `$XDG_DATA_HOME/lane` (usually `~/.local/share/lane`) | `$LANE_DATA_DIR` |
| Config (Codex budget file) | `$XDG_CONFIG_HOME/lane` (usually `~/.config/lane`) | `$LANE_CONFIG_DIR` |
| Profile (risk rules, required commands, distance caps, etc.) | the bundled `profiles/generic.profile.yaml` | `--profile <id-or-path>` > `$LANE_PROFILE_PATH` > a `profiles-local/<id>.yaml` in your repo |

### Codex budget file (for `lane next`)

If you want `lane next` to show a Codex credit budget, create
`$LANE_CONFIG_DIR/budgets/codex.yaml`:

```yaml
weekly_limit_credits: 15000
period_start: "2026-01-12"
period_end: "2026-01-19" # exclusive boundary, must be exactly 7 days after period_start for reset_rule=weekly
reset_rule: "weekly"
timezone: "Asia/Tokyo" # v1 supports Asia/Tokyo and UTC only
```

Without this file, `lane next` simply has no Codex row to show — it never fabricates one.

## Data directory and privacy

Runtime data (`$LANE_DATA_DIR`: knowledge records, calibration observations, done overlays)
and config (`$LANE_CONFIG_DIR`) both live **outside this repository** by design (XDG Base
Directory convention) — cloning or publishing this repo never carries your own knowledge
base or calibration history along with it. The one-time importer commands
(`migrate-legacy-ledger`, `migrate-legacy-knowledge`) that backfill a calibration/knowledge
population from old data explicitly warn on every run that imported records may retain
internal references (PR URLs, ticket-shaped text, etc.) from whatever you imported them
from — imported records are tagged `provenance: "imported_legacy_ledger"` /
`"imported_legacy_memories"`, which is the one mechanical key to filter them out if you
ever need to share your data directory with someone else.

**Run one `lane` process per intent at a time.** No `lane` write takes a lock: the in-repo
`lane-state.json`, calibration observations, trace events and the done overlay are all
read-modify-write files, so two processes writing the *same* intent concurrently (e.g. two
sessions running `lane calibrate` / `lane usage-import` on one finished lane at once) can
lose one side's update. Different intents never share these files and are safe to run in
parallel. Running different `lane` versions *one after another* on the same intent is
guarded since 0.11.0 (an older binary refuses to re-write a done overlay a newer one wrote),
but upgrade every `lane` on a machine together anyway (see the 0.11.0 upgrade notes).

## Development

```bash
pnpm -r run typecheck   # all packages
pnpm -r run build       # tsc project references
pnpm run lint           # biome check .
pnpm -r run test        # vitest, all packages
pnpm exec dependency-cruiser --config .dependency-cruiser.cjs packages/schemas/src packages/core/src packages/adapters/src packages/cli/src
```

Monorepo layout: `packages/schemas` (zod schemas + generated JSON Schema, no internal
deps) -> `packages/core` (pure application logic + port interfaces) -> `packages/adapters`
(port implementations: GitHub via `gh`, agent-cost via subprocess) -> `packages/cli`
(commander.js wiring). Dependency direction is enforced by `.dependency-cruiser.cjs` and
checked in CI.

Maintainers publishing a new version: see [`docs/releasing.md`](docs/releasing.md).

### A note on `packages/core/test/differential`

A handful of core functions (ledger derivation, phase transitions, the done overlay, and
the Goodhart personal-dimension guard) were ported byte-for-byte from a private Python
reference implementation this project is based on, and are checked against it via a
differential test suite that calls that Python package as a subprocess. That package isn't
published anywhere you can install it from — these tests skip automatically
(`isPythonReferenceAvailable()` in `python-harness.ts`) when it isn't importable, which is
the normal case for anyone outside the original author. Nothing else in this repo depends
on it.

## License

[MIT](LICENSE)
