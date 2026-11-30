import {
  inspectDoneOverlay,
  isDoneOverlayGuarded,
  isForwardTransition,
  loadProfile,
  readDoneOverlay,
  recordEffectiveRiskEvaluation,
  resolveProfilePath,
  validNextPhases,
} from "@lane/core";
import type { Critic, Intent } from "@lane/schemas";
import { readCriticIfExists } from "../critic-store.js";
import { packageDefaultProfilePath } from "../default-profile.js";
import type { ExternalVerifyOptions } from "../gate-check.js";
import {
  dedupeDiagnostics,
  evaluateGatesForTrigger,
  evaluateGatesForTriggerDetailed,
  formatDiagnostics,
} from "../gate-check.js";
import { intentExists, readIntent } from "../intent-store.js";
import { resolveSpecDir } from "../spec-dir.js";
import { laneStateExists, readLaneState, writeLaneState } from "../state-store.js";
import type { CommandResult } from "./start.js";

interface ZodErrorLike {
  issues: { path: PropertyKey[]; message: string }[];
}

/**
 * Codex review (2026-08-07, should): `err instanceof ZodError` is realm/module-copy
 * fragile -- if `readIntent`/`readCriticIfExists` ever end up running against a *different*
 * loaded copy of the `zod` package than this file's own import (a real risk in a pnpm
 * workspace with multiple packages each depending on `zod`, or across a future dynamic
 * `import()`), the thrown error is a `ZodError` from that other copy, `instanceof` silently
 * returns false, and the code falls through to the old unformatted-raw-output behavior
 * this whole fix exists to prevent -- exactly the failure mode with no test that would
 * catch it (a "no branch taken" case looks identical to "the branch wasn't needed").
 * Detecting structurally instead (name === "ZodError" + an issues array shaped like real
 * ZodIssues) is robust to that and to any zod version that keeps the same public shape.
 */
function isZodErrorLike(err: unknown): err is ZodErrorLike {
  if (!(err instanceof Error) || err.name !== "ZodError") return false;
  const issues = (err as { issues?: unknown }).issues;
  return (
    Array.isArray(issues) &&
    issues.every(
      (issue) =>
        typeof issue === "object" &&
        issue !== null &&
        Array.isArray((issue as { path?: unknown }).path) &&
        typeof (issue as { message?: unknown }).message === "string",
    )
  );
}

/**
 * MP-7 dogfood fix (2026-08-07): an unformatted ZodError's own `Error#message` getter is
 * exactly `JSON.stringify(issues, null, 2)` -- so before this helper existed, a schema
 * violation in intent.yaml/critic.yaml surfaced as a raw JSON issues array printed
 * straight to the console (via main.ts's top-level `.catch()`), instead of a message in
 * the same human-readable style gate diagnostics already use (`formatDiagnostics`'s own
 * `"[gateId] message"`). One line per issue: `<file>: <path>: <message>` (`<path>` joins
 * the issue's dotted field path, or `(root)` if the issue applies to the object itself).
 * Deliberately scoped to `runValidate` only (not a shared/global formatter) -- `advance`'s
 * own `readIntent`/`readCriticIfExists` calls still let a ZodError propagate unformatted,
 * a known, intentionally out-of-scope asymmetry recorded in CHANGELOG.md's 0.3.1 entry.
 */
function formatZodError(fileLabel: string, error: ZodErrorLike): string {
  return error.issues
    .map((issue) => {
      const path = issue.path.length > 0 ? issue.path.map(String).join(".") : "(root)";
      return `${fileLabel}: ${path}: ${issue.message}`;
    })
    .join("\n");
}

export interface ValidateOptions {
  specDir?: string;
  profile?: string;
  /**
   * I-2026-08-29-external-verify-gate — test seam only, mirroring AdvanceOptions. Real callers
   * never set this. Note that `validate` DOES run a configured external verify command: a
   * dry-run that skipped it would report "this would pass" without having checked the one thing
   * the gate is about. It runs at most once per call even though two triggers are evaluated,
   * because only the phase_advance{3_implement->4_verify} trigger matches (spec.md D4).
   */
  externalVerify?: ExternalVerifyOptions;
}

/**
 * design.md §3.3/§3.4/§10 — validates whatever artifacts exist for the lane so far.
 * (Codex M1 review, must-3) recomputes+records the profile-driven effective risk before
 * evaluating any gate, so risk_auto_upgrade rules actually affect the outcome instead of
 * being dead config. Exit codes follow the Python reference implementation's convention:
 * 0=pass, 2=lane state error, 3=gate failure. A schema-invalid intent.yaml/critic.yaml
 * (MP-7, 2026-08-07) also returns 2 -- same bucket as "lane state error," since either
 * way the artifacts on disk aren't in a state gate evaluation can proceed against.
 *
 * Gate-port review (2026-08-06): validate is the "diagnose anytime" checker — unlike
 * advance, it never attempts a real transition, so there is no single trigger to check.
 * It instead evaluates gates against *both* of the two triggers relevant to wherever the
 * lane currently sits: the forward phase_advance edge from the current phase (so e.g.
 * premise_evidence's 1_intent->2_spec gate is reachable from `lane validate` while still
 * at 1_intent, before anyone has actually tried `lane advance`) and the standalone
 * before_pr_publish checkpoint (so success_criteria/spec_consensus's "double check" is
 * always reachable regardless of phase). This replaces the old early return that skipped
 * gate evaluation entirely below 4_verify/5_done, which meant premise_evidence's own gate
 * was never reachable through validate at all.
 *
 * Codex review (2026-08-06, should): a gate whose appliesTo() matches both of those
 * triggers (successCriteriaGate at 3_implement, since its appliesTo covers both the
 * 3_implement->4_verify edge and every before_pr_publish phase) would otherwise report the
 * same finding twice. The two calls' diagnostics are merged through dedupeDiagnostics()
 * (gate-check.ts), which dedupes by (gateId, code, message) before formatting.
 *
 * Codex M4 review, must-2: critic.yaml has no CLI-side schema check of its own before this
 * fix, so a malformed one (wrong lens set, `applicable` missing finding/taxonomy, etc.)
 * could pass every gate undetected all the way to 5_done. It's checked here whenever it
 * exists (readCriticIfExists throws, same as readIntent above, if it's malformed) — never
 * required before it's actually written, matching intent.yaml/verification.yaml's own
 * "read-if-exists" convention. (gate-check.ts's buildGateContext reads it again
 * independently for gate evaluation itself; this call is only so the message below can
 * say whether one was found.)
 */
export function runValidate(intentId: string, opts: ValidateOptions): CommandResult {
  const specDir = resolveSpecDir({ override: opts.specDir });

  if (!laneStateExists(specDir, intentId)) {
    return { exitCode: 2, message: `Lane state not found: ${intentId}` };
  }
  if (!intentExists(specDir, intentId)) {
    return { exitCode: 2, message: `intent.yaml not found for ${intentId}` };
  }

  let state = readLaneState(specDir, intentId);

  // issue #47 — a lane done via the local overlay (design.md §3.6) has an in-repo state
  // frozen at 4_verify; the overlay's state_delta (e.g. an R5 ruleset-migration ack
  // recorded at 5_done) never reaches it. `validate` only ever issues the forward
  // phase_advance and before_pr_publish triggers, never `promotion`, so it never evaluates
  // gate_ruleset_version/promotion_weakening (both promotion-only via appliesTo(), see
  // gate.ts) either way -- this is not about re-refusing a check the overlay already
  // satisfied. What evaluating gates against the raw state does do is append yet another
  // in-repo effective_risk_log entry after this lane is done -- the same in-repo-write
  // problem #46 fixed for `advance`. Mirrors advance.ts's isDoneOverlayGuarded check: exit
  // 0 with nothing written, since "done" is not a validation failure.
  if (isDoneOverlayGuarded(specDir, intentId, state)) {
    const overlay = readDoneOverlay(specDir, intentId);
    return {
      exitCode: 0,
      message: `Lane ${intentId} is 5_done (local overlay: ${overlay?.done_recorded_at}); nothing to validate`,
    };
  }

  // issue #50 (S6) — fail closed, before the writeLaneState call below, whenever this lane
  // is at 4_verify and a done overlay file exists but can't be trusted (bad JSON, schema
  // mismatch, wrong intent_id, invalid verify_ended_at). isDoneOverlayGuarded/readDoneOverlay
  // above collapse that case to "no overlay", which would let validate keep appending
  // effective_risk_log entries in-repo for a lane a newer/different binary already finished.
  if (state.current_phase === "4_verify") {
    const inspection = inspectDoneOverlay(specDir, intentId);
    if (inspection.kind === "unreadable") {
      return {
        exitCode: 2,
        message: `validate: done overlay for ${intentId} at ${inspection.path} is unreadable (${inspection.reason}) -- nothing was recorded -- run in a fresh lane, or inspect the overlay file directly`,
      };
    }
  }

  let intent: Intent;
  try {
    intent = readIntent(specDir, intentId);
  } catch (err) {
    if (isZodErrorLike(err)) {
      return { exitCode: 2, message: formatZodError("intent.yaml", err) };
    }
    throw err; // non-schema error (e.g. invalid YAML syntax) -- unchanged, propagates as before
  }

  const { path: profilePath } = resolveProfilePath({
    explicit: opts.profile,
    cwd: process.cwd(),
    packageDefaultPath: packageDefaultProfilePath(),
  });
  const profile = loadProfile(profilePath);

  // critic.yaml is deliberately NOT parsed here, before the gates run. It used to be, and that
  // put validate's critic check BEFORE buildGateContext runs the external verify command -- so a
  // lane whose verifier regenerates critic.yaml passed `lane advance` (which runs the verifier
  // first, then reads a now-valid critic) but was refused by `lane validate` against the stale
  // one (sol post-review 2026-09-01, issue #34). buildGateContext already reads critic AFTER the
  // verifier (gate-check.ts), so validity is taken from the post-verifier context below, and a
  // malformed critic surfaces as the gate evaluation throwing -- caught and formatted there.

  // Every validate call is a gate-evaluation event for audit purposes, even for phases
  // where no gate currently applies (design.md §3.4: recomputed "gate 毎に"). Unlike
  // advance, this is persisted unconditionally — validate never mutates current_phase, so
  // there is no "failed attempt" state to keep clean; accumulating one audit entry per
  // validate call is harmless and intentional.
  const now = new Date().toISOString();
  state = recordEffectiveRiskEvaluation(state, intent, profile, "validate", now);
  writeLaneState(specDir, intentId, state);

  const currentPhase = state.current_phase;
  const forwardTarget = validNextPhases(currentPhase).find((p) =>
    isForwardTransition(currentPhase, p),
  );

  // The forward edge is evaluated via the *Detailed* variant so the post-verifier critic (the
  // one buildGateContext read after the external command ran) is available for the summary
  // below -- rather than reading critic.yaml a second time, out of order with the verifier.
  let forwardCritic: Critic | undefined;
  let diagnostics: ReturnType<typeof dedupeDiagnostics>;
  try {
    const forward = forwardTarget
      ? evaluateGatesForTriggerDetailed(
          specDir,
          intentId,
          state,
          intent,
          profile,
          { type: "phase_advance", from: currentPhase, to: forwardTarget },
          { profilePath, ...(opts.externalVerify ?? {}) },
        )
      : undefined;
    forwardCritic = forward?.context.artifacts.critic;
    diagnostics = dedupeDiagnostics([
      ...(forward?.evaluation.diagnostics ?? []),
      // I-2026-08-29-external-verify-gate: the external command is NOT run again here -- its
      // trigger predicate matches only phase_advance{3_implement->4_verify}, so this second
      // evaluation never reaches the runner (spec.md D4).
      //
      // The options are still threaded through, even though nothing should use them: without
      // that, this call always falls back to the real runner, and TEST-24 (which counts
      // invocations of an *injected* runner) could never observe a second invocation no matter
      // how the trigger predicate regressed. Passing them is what makes that test able to fail.
      ...evaluateGatesForTrigger(
        specDir,
        intentId,
        state,
        intent,
        profile,
        { type: "before_pr_publish", phase: currentPhase },
        { profilePath, ...(opts.externalVerify ?? {}) },
      ).diagnostics,
    ]);
  } catch (err) {
    // buildGateContext strict-parses both critic.yaml and verification.yaml. A ZodError here is
    // one of the two; only critic.yaml gets validate's formatted exit-2 message (parity with the
    // pre-parse this replaced, and with the message tests). Re-read critic to attribute the
    // failure: if critic is the broken one it throws again and we format it; otherwise the
    // original error (e.g. a malformed verification.yaml) propagates exactly as it did before,
    // uncaught, to main.ts's top-level handler -- the same path `lane advance` takes.
    if (isZodErrorLike(err)) {
      try {
        readCriticIfExists(specDir, intentId, profile);
      } catch (criticErr) {
        if (isZodErrorLike(criticErr)) {
          return { exitCode: 2, message: formatZodError("critic.yaml", criticErr) };
        }
      }
    }
    throw err;
  }

  const { errors, warnings } = formatDiagnostics(diagnostics);

  if (errors.length > 0) {
    return { exitCode: 3, message: `Gate failed: ${errors.join("; ")}` };
  }
  // When there is no forward edge (only phase with no successor), no gate context was built, so
  // fall back to reading critic directly for the summary line -- no verifier runs on that path
  // anyway, so ordering is moot.
  const critic =
    forwardTarget !== undefined ? forwardCritic : readCriticIfExists(specDir, intentId, profile);
  const summary = `intent.yaml is valid${critic ? " and critic.yaml is valid" : ""} (phase=${currentPhase}).`;
  return { exitCode: 0, message: [summary, ...warnings].join("\n") };
}
