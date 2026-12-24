import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { isAbsolute, relative, sep } from "node:path";
import { doneOverlayExistsOutside, inspectDoneOverlay } from "@lane/core";
import { IntentSchema } from "@lane/schemas";
import { resolveSpecDir, SPEC_DIR_ENV_VAR } from "../spec-dir.js";

/**
 * `lane closeout-check` -- read-only SessionStart check for lanes that were merged but never
 * closed out. Merging in the browser starts nothing locally, so Phase 5 (lane-finish: done
 * overlay, calibration, metrics) is easy to forget, and it can only run on the machine that
 * holds the session logs.
 *
 * "Merged" is read from the local copy of the default branch, with no network access: Phase 5
 * never rewrites the in-repo lane-state.json, so a lane whose state there is `4_verify` has
 * merged and is waiting for closeout (lane-finish SKILL.md, "The done overlay"). A merge is
 * therefore noticed after the next `git fetch`/`git pull`, not immediately.
 *
 * When unsure, it stays silent: a missed reminder costs less than one that nags wrongly in
 * every session.
 */

/** Matches Claude Code's default transcript retention: past this, a forgotten lane usually can
 * no longer be measured, and an abandoned one must not nag forever. */
export const CLOSEOUT_CHECK_DEFAULT_MAX_AGE_DAYS = 30;

/** The warning names at most this many lanes; the rest are counted. */
const MAX_NAMED = 3;
/** Shared by every git call of one run: a session start must not wait on a slow repository. */
const GIT_BUDGET_MS = 3000;

/** Intent ids come from directory names in the repository and are printed into an agent's
 * context, so anything but a short, schema-valid id is ignored rather than escaped. */
function isPrintableIntentId(id: string): boolean {
  return id.length <= 128 && IntentSchema.shape.intent_id.safeParse(id).success;
}

export interface CloseoutCheckOptions {
  specDir?: string;
  /** Raw flag value; anything but an integer from 1 to 3650 makes the check silent. */
  maxAgeDays?: string;
  cwd?: string;
}

interface MergedLane {
  intentId: string;
  /** Committer time (epoch seconds) of the newest default-branch commit touching the lane. */
  mergedAt: number;
}

type Git = (args: string[], input?: string) => Buffer | null;

/** Runs git in `cwd`; null on any failure, including once the shared time budget is spent. */
function gitRunner(cwd: string, deadline: number): Git {
  return (args, input) => {
    const timeout = deadline - Date.now();
    if (timeout <= 0) return null;
    try {
      return execFileSync("git", args, {
        cwd,
        input: input ?? "",
        stdio: ["pipe", "pipe", "ignore"],
        timeout,
        killSignal: "SIGKILL",
        maxBuffer: 16 * 1024 * 1024,
      });
    } catch {
      return null;
    }
  };
}

/** The locally known default branch: the remote-tracking ref when there is one (it is what a
 * browser merge updates), else a local main/master. */
function defaultBranchRef(git: Git): string | null {
  const head = git(["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"])?.toString().trim();
  const candidates = [
    ...(head ? [head] : []),
    "refs/remotes/origin/main",
    "refs/remotes/origin/master",
    "refs/heads/main",
    "refs/heads/master",
  ];
  return candidates.find((ref) => git(["rev-parse", "--verify", "--quiet", ref]) !== null) ?? null;
}

/** Lanes whose lane-state.json changed on `ref` within the window, newest first. `-m
 * --first-parent` dates a merge commit by the merge, not by the branch commit it brought in. */
function recentLanes(git: Git, ref: string, specRel: string, maxAgeDays: number): MergedLane[] {
  const out = git([
    "log",
    // log.showSignature would print gpg lines ahead of the date this parses
    "--no-show-signature",
    "--first-parent",
    "-m",
    "-z",
    `--since=${maxAgeDays}.days.ago`,
    "--format=%x01%ct",
    "--name-only",
    ref,
    "--",
    specRel,
  ]);
  if (out === null) return [];
  const prefix = `${specRel}/`;
  const lanes = new Map<string, number>();
  let committedAt = 0;
  for (const raw of out.toString().split("\0")) {
    const token = raw.replace(/^\n/, "");
    if (token.startsWith("\u0001")) {
      committedAt = Number(token.slice(1));
      continue;
    }
    if (!token.startsWith(prefix) || !token.endsWith("/lane-state.json")) continue;
    const intentId = token.slice(prefix.length, -"/lane-state.json".length);
    if (isPrintableIntentId(intentId) && !lanes.has(intentId)) lanes.set(intentId, committedAt);
  }
  return [...lanes].map(([intentId, mergedAt]) => ({ intentId, mergedAt }));
}

/** Each lane's lane-state.json on `ref`, read by one git process however many lanes there are. */
function readStates(git: Git, ref: string, specRel: string, ids: string[]): Map<string, string> {
  const states = new Map<string, string>();
  if (ids.length === 0 || /[\r\n]/.test(specRel)) return states;
  const input = ids.map((id) => `${ref}:${specRel}/${id}/lane-state.json\n`).join("");
  const out = git(["cat-file", "--batch"], input);
  if (out === null) return states;
  // Replies come in request order: "<oid> blob <size>\n<content>\n", or "<name> missing\n".
  let at = 0;
  for (const id of ids) {
    const eol = out.indexOf(0x0a, at);
    if (eol === -1) break;
    const size = /^[0-9a-f]+ [a-z]+ (\d+)$/.exec(out.toString("utf-8", at, eol))?.[1];
    at = eol + 1;
    if (size === undefined) continue;
    states.set(id, out.toString("utf-8", at, at + Number(size)));
    at += Number(size) + 1;
  }
  return states;
}

/** True only for a lane the default branch records as verified and not aborted. */
function awaitsCloseout(raw: string | undefined, intentId: string): boolean {
  if (raw === undefined) return false;
  try {
    const state = JSON.parse(raw) as Record<string, unknown>;
    return (
      state.intent_id === intentId &&
      state.current_phase === "4_verify" &&
      state.status !== "aborted"
    );
  } catch {
    return false;
  }
}

/** Any overlay file counts as closed out, including one this binary cannot read and one
 * recorded from another checkout or worktree: this check may miss a lane, never nag wrongly. */
function closedOut(specDir: string, intentId: string): boolean {
  return (
    inspectDoneOverlay(specDir, intentId).kind !== "absent" ||
    doneOverlayExistsOutside(specDir, intentId)
  );
}

/** Returns the one-line warning, or null when there is nothing to say. */
export function runCloseoutCheck(opts: CloseoutCheckOptions = {}): string | null {
  const maxAgeRaw = opts.maxAgeDays ?? String(CLOSEOUT_CHECK_DEFAULT_MAX_AGE_DAYS);
  if (!/^[1-9]\d{0,3}$/.test(maxAgeRaw) || Number(maxAgeRaw) > 3650) return null;

  const cwd = opts.cwd ?? process.cwd();
  const deadline = Date.now() + GIT_BUDGET_MS;
  const top = gitRunner(cwd, deadline)(["rev-parse", "--show-toplevel"])?.toString().trim();
  if (!top) return null;
  const root = realpathSync(top);
  const git = gitRunner(root, deadline);
  // A shallow clone's oldest commit appears to add every file, so every old lane would look
  // freshly merged.
  if (git(["rev-parse", "--is-shallow-repository"])?.toString().trim() !== "false") return null;

  // An explicit spec dir resolves against cwd like every other command; the default one
  // resolves against the worktree root, so a hook running in a subdirectory still finds it.
  const explicit = opts.specDir !== undefined || Boolean(process.env[SPEC_DIR_ENV_VAR]);
  const specDir = realpathSync(
    resolveSpecDir({ override: opts.specDir, cwd: explicit ? cwd : root }),
  );
  const rel = relative(root, specDir);
  if (rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return null;
  const specRel = rel.split(sep).join("/");

  const ref = defaultBranchRef(git);
  if (ref === null) return null;

  const candidates = recentLanes(git, ref, specRel, Number(maxAgeRaw)).filter(
    (lane) => !closedOut(specDir, lane.intentId),
  );
  const states = readStates(
    git,
    ref,
    specRel,
    candidates.map((lane) => lane.intentId),
  );
  const open = candidates.filter((lane) =>
    awaitsCloseout(states.get(lane.intentId), lane.intentId),
  );
  if (open.length === 0) return null;

  const named = open
    .slice(0, MAX_NAMED)
    .map((l) => `${l.intentId} (merged ${new Date(l.mergedAt * 1000).toISOString().slice(0, 10)})`)
    .join(", ");
  const more = open.length > MAX_NAMED ? ` and ${open.length - MAX_NAMED} more` : "";
  return `lane closeout-check: merged but not closed out on this machine: ${named}${more}. Tell the user; run the lane-finish skill only once they confirm, on the machine that has the session logs.`;
}
