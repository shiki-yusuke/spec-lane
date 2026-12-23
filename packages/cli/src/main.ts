#!/usr/bin/env node
import { MAX_AGENT_COST_TIMEOUT_MS } from "@lane/adapters";
import { PHASE_ORDER, type Phase } from "@lane/schemas";
import { Command, InvalidArgumentError } from "commander";
import { runAdvance } from "./commands/advance.js";
import { runAttributionAudit } from "./commands/attribution.js";
import { runCalibrate } from "./commands/calibrate.js";
import {
  CLOSEOUT_CHECK_DEFAULT_MAX_AGE_DAYS,
  runCloseoutCheck,
} from "./commands/closeout-check.js";
import { runConsensus } from "./commands/consensus.js";
import type { DesignCommandResult } from "./commands/design.js";
import {
  runDesignDecide,
  runDesignOverride,
  runDesignStatus,
  runDesignSubmit,
} from "./commands/design.js";
import { runEmitMetrics } from "./commands/emit-metrics.js";
import { runEstimate } from "./commands/estimate.js";
import { runEvidenceExport } from "./commands/evidence-export.js";
import { runKnowledgeAppend, runKnowledgeQuery } from "./commands/knowledge.js";
import { runMigrateLegacyKnowledge } from "./commands/migrate-legacy-knowledge.js";
import { runMigrateLegacyLedger } from "./commands/migrate-legacy-ledger.js";
import { runNext } from "./commands/next.js";
import { runReworkClassify } from "./commands/rework-classify.js";
import type { CommandResult } from "./commands/start.js";
import { runStart } from "./commands/start.js";
import { runStatus } from "./commands/status.js";
import { runUsageImport } from "./commands/usage-import.js";
import { runValidate } from "./commands/validate.js";
import {
  runWorkBind,
  runWorkCheck,
  runWorkRun,
  runWorkStart,
  WORK_RUN_TASK_RUN_ENV,
  type WorkCheckResult,
  workCheckNeedsStdin,
} from "./commands/work.js";
import { LANE_VERSION } from "./version.js";

const program = new Command();
program.name("lane").description("Delivery lane orchestrator (TS)").version(LANE_VERSION);

function report(result: CommandResult): never {
  if (result.exitCode === 0) {
    console.log(result.message);
  } else {
    console.error(result.message);
  }
  process.exit(result.exitCode);
}

/**
 * `report()` for the design track, narrowed so the catalog guarantee survives to the point of
 * output.
 *
 * `report()` accepts any `CommandResult`, and a `DesignCommandResult` is one -- so the design
 * commands would keep compiling if one of them widened its return type back to `CommandResult`
 * and started emitting hand-written text. Routing them through a parameter typed
 * `DesignCommandResult` means that change fails here instead of shipping. The guarantee is only
 * worth as much as its narrowest point, and without this the narrowest point was the call site.
 */
function reportDesign(result: DesignCommandResult): never {
  return report(result);
}

function isPhase(value: string): value is Phase {
  return (PHASE_ORDER as readonly string[]).includes(value);
}

// issue #42 / spec I-2026-09-17-calibrate-agent-cost-timeout RULE-03: only an integer in
// 1..MAX_AGENT_COST_TIMEOUT_MS inclusive is accepted; anything else is a usage error that
// commander reports before the command's action runs, so agent-cost is never spawned.
function parseAgentCostTimeoutMs(raw: string): number {
  if (!/^\d+$/.test(raw)) {
    throw new InvalidArgumentError(
      `expected an integer between 1 and ${MAX_AGENT_COST_TIMEOUT_MS} (milliseconds)`,
    );
  }
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > MAX_AGENT_COST_TIMEOUT_MS) {
    throw new InvalidArgumentError(
      `expected an integer between 1 and ${MAX_AGENT_COST_TIMEOUT_MS} (milliseconds)`,
    );
  }
  return value;
}

// RULE-06: the option name, its parser, and its range are defined once here; every
// command that spawns agent-cost attaches both flags through this helper (D2).
function withAgentCostOptions(cmd: Command): Command {
  return cmd
    .option("--agent-cost-bin <path>", "override the agent-cost binary (defaults to PATH lookup)")
    .option(
      "--agent-cost-timeout-ms <n>",
      "milliseconds before agent-cost is sent SIGTERM (default 180000, max 3600000)",
      parseAgentCostTimeoutMs,
    );
}

program
  .command("start")
  .argument("<intent-id>")
  .option("--spec-dir <path>")
  .option("--business-goal <text>")
  .option("--user-visible-intent <text>")
  .option("--primary-user <text>")
  .option("--risk <level>")
  .option(
    "--affected-layer <layer>",
    "repeatable",
    (v: string, prev: string[]) => [...prev, v],
    [] as string[],
  )
  .option(
    "--allowed-path <glob>",
    "repeatable",
    (v: string, prev: string[]) => [...prev, v],
    [] as string[],
  )
  .option("--owner <name>")
  .option(
    "--design",
    "activate the opt-in design-critic track (I-2026-08-18-design-critic-injection R1/R2); omit for unchanged pre-existing behavior",
  )
  .option("--activated-by <actor>", "provenance for --design; defaults to --owner")
  .action((intentId: string, opts) => {
    if (opts.risk && !["low", "medium", "high"].includes(opts.risk)) {
      report({ exitCode: 1, message: `--risk must be one of low|medium|high (got: ${opts.risk})` });
    }
    report(
      runStart(intentId, {
        specDir: opts.specDir,
        businessGoal: opts.businessGoal,
        userVisibleIntent: opts.userVisibleIntent,
        primaryUser: opts.primaryUser,
        risk: opts.risk,
        affectedLayer: opts.affectedLayer,
        allowedPath: opts.allowedPath,
        owner: opts.owner,
        design: opts.design,
        activatedBy: opts.activatedBy,
      }),
    );
  });

const designCommand = program
  .command("design")
  .description(
    "opt-in design-critic track: options revisions, derived independence, establishment (I-2026-08-18-design-critic-injection). Distinct from the pre-existing 9-lens spec critic.yaml (R47) -- lane never invokes a model for either.",
  );

designCommand
  .command("submit")
  .description(
    "validate + content-address a design-options/v1 document and move the active pointer (R4/R41)",
  )
  .argument("<intent-id>")
  .requiredOption("--file <path>", "a design-options/v1 JSON document, produced outside lane")
  .requiredOption("--by <actor>", "who moved the active pointer")
  .option("--spec-dir <path>")
  .action((intentId: string, opts) => {
    reportDesign(
      runDesignSubmit(intentId, { specDir: opts.specDir, file: opts.file, by: opts.by }),
    );
  });

designCommand
  .command("status")
  .description("per-option coverage, derived independence, and establishment (R25/R26)")
  .argument("<intent-id>")
  .option("--spec-dir <path>")
  .action((intentId: string, opts) => {
    reportDesign(runDesignStatus(intentId, { specDir: opts.specDir }));
  });

designCommand
  .command("override")
  .description(
    "record a scoped override (R30/R31) -- never satisfiable by editing an artifact field",
  )
  .argument("<intent-id>")
  .requiredOption("--reason <text>")
  .requiredOption("--actor <name>")
  .requiredOption("--policy-basis <text>")
  .requiredOption(
    "--uncovered-option <id>",
    "repeatable; every option_id the override is scoped to",
    (v: string, prev: string[]) => [...prev, v],
    [] as string[],
  )
  .option("--selected-option <id>", "required only when used at the implement gate (R31)")
  .option("--spec-dir <path>")
  .action((intentId: string, opts) => {
    reportDesign(
      runDesignOverride(intentId, {
        specDir: opts.specDir,
        reason: opts.reason,
        actor: opts.actor,
        policyBasis: opts.policyBasis,
        uncoveredOptionIds: opts.uncoveredOption,
        selectedOptionId: opts.selectedOption,
      }),
    );
  });

designCommand
  .command("decide")
  .description("bind a decision record to the active revision (R35/R36/R41)")
  .argument("<intent-id>")
  .requiredOption("--option <id>")
  .requiredOption("--by <actor>")
  .option("--spec-dir <path>")
  .action((intentId: string, opts) => {
    reportDesign(
      runDesignDecide(intentId, { specDir: opts.specDir, optionId: opts.option, by: opts.by }),
    );
  });

const workCommand = program
  .command("work")
  .description("wrapper-binding task_run lifecycle (design.md/attribution-v1.md, M0 spec §2)");

workCommand
  .command("start")
  .requiredOption("--intent <intent-id>")
  .requiredOption("--phase <phase>")
  .option("--label <text>")
  .option("--spec-dir <path>")
  .option("--retroactive", "done intents only: record a missed task_run for audit (never k-NN)")
  .option("--reason <code>", "required with --retroactive: missed_bind|tooling_failure")
  .action((opts) => {
    if (!isPhase(opts.phase)) {
      report({
        exitCode: 1,
        message: `--phase must be one of ${PHASE_ORDER.join(", ")} (got: ${opts.phase})`,
      });
    }
    report(
      runWorkStart(opts.intent, opts.phase, {
        specDir: opts.specDir,
        label: opts.label,
        toolVersion: program.version(),
        retroactive: opts.retroactive,
        reason: opts.reason,
      }),
    );
  });

workCommand
  .command("bind")
  .requiredOption("--intent <intent-id>")
  .requiredOption("--session-id <id>")
  .requiredOption("--agent <claude|codex>")
  .option("--task-run <task-run-id>", "required when this repo has more than one active task_run")
  .option("--spec-dir <path>")
  .option("--retroactive", "done intents only: record a missed binding for audit (never k-NN)")
  .option("--reason <code>", "required with --retroactive: missed_bind|tooling_failure")
  .action((opts) => {
    if (!["claude", "codex"].includes(opts.agent)) {
      report({ exitCode: 1, message: `--agent must be one of claude|codex (got: ${opts.agent})` });
    }
    report(
      runWorkBind(opts.intent, {
        specDir: opts.specDir,
        sessionId: opts.sessionId,
        agent: opts.agent,
        taskRunId: opts.taskRun,
        toolVersion: program.version(),
        retroactive: opts.retroactive,
        reason: opts.reason,
      }),
    );
  });

workCommand
  .command("run")
  .requiredOption("--intent <intent-id>")
  .requiredOption("--phase <phase>")
  .option("--task-run <task-run-id>", "required when this repo has more than one active task_run")
  .option("--spec-dir <path>")
  .allowUnknownOption()
  .argument("<agent-cmd...>", "the claude/codex command to spawn, after a literal --")
  .action(async (agentCmd: string[], opts) => {
    if (!isPhase(opts.phase)) {
      report({
        exitCode: 1,
        message: `--phase must be one of ${PHASE_ORDER.join(", ")} (got: ${opts.phase})`,
      });
    }
    report(
      await runWorkRun(opts.intent, opts.phase, agentCmd, {
        specDir: opts.specDir,
        taskRunId: opts.taskRun,
        toolVersion: program.version(),
      }),
    );
  });

/**
 * I-2026-11-20-pre-merge-bind-gap-warning -- `lane work check`'s own reporter, deliberately
 * not `report()`: it writes exactly the nonempty warning plus one newline, writes no bytes at
 * all for a silent result (report() would print an empty line), never writes stderr, and
 * always exits 0. Exit is left to the event loop so a piped stdout is fully flushed.
 */
function reportWorkCheck(result: WorkCheckResult | null): void {
  process.exitCode = 0;
  if (result?.message) process.stdout.write(`${result.message}\n`);
}

/** Upper bounds for reading the SessionStart hook payload (review fix: an open, never-closed
 * stdin pipe must not hang the check). Hitting either bound is "no input" -> silent exit 0. */
const WORK_CHECK_STDIN_TIMEOUT_MS = 1500;
const WORK_CHECK_STDIN_MAX_BYTES = 64 * 1024;

/**
 * Reads the SessionStart hook payload. A TTY is never read; a read error, a payload over
 * WORK_CHECK_STDIN_MAX_BYTES, or no EOF within WORK_CHECK_STDIN_TIMEOUT_MS is "no input"
 * (undefined). stdin is destroyed once settled so an open pipe cannot keep the process alive.
 */
function readWorkCheckStdin(): Promise<string | undefined> {
  const stdin = process.stdin;
  if (stdin.isTTY) return Promise.resolve(undefined);
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let settled = false;
    const finish = (value: string | undefined): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      stdin.pause();
      stdin.destroy();
      resolve(value);
    };
    const timer = setTimeout(() => finish(undefined), WORK_CHECK_STDIN_TIMEOUT_MS);
    // listeners stay attached after finish (it is idempotent) so a late error is never unhandled
    stdin.on("data", (chunk: Buffer | string) => {
      if (settled) return;
      const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
      size += buf.length;
      if (size > WORK_CHECK_STDIN_MAX_BYTES) {
        finish(undefined);
        return;
      }
      chunks.push(buf);
    });
    stdin.on("end", () => finish(Buffer.concat(chunks).toString("utf-8")));
    stdin.on("error", () => finish(undefined));
  });
}

// Built with `new Command` + addCommand rather than `.command()`: `.command()` shares the
// parent's output-configuration object, so configureOutput() below would silence every other
// command's parse errors too. A standalone Command owns its own configuration.
const workCheckCommand = new Command("check")
  .description(
    "read-only SessionStart check: warn when this session is not bound to the repo's in-progress task_run (always exit 0)",
  )
  .option("--session-id <id>", "defaults to the hook JSON's session_id on stdin")
  .option("--agent <claude|codex>", "defaults to the hook JSON's agent on stdin")
  .option("--spec-dir <path>")
  // Containment is exclusive to this subcommand: a missing option value, an unknown option or
  // any other parse error is a silent exit 0, never usage text or a nonzero status.
  .configureOutput({ writeErr: () => {}, outputError: () => {} })
  .exitOverride(() => {
    process.exit(0);
  })
  .action(async (opts) => {
    let result: WorkCheckResult | null = null;
    try {
      const flags = { sessionId: opts.sessionId, agent: opts.agent };
      // Both identity flags present -> stdin is never touched, even if left open (RULE-02).
      const stdinText = workCheckNeedsStdin(flags) ? await readWorkCheckStdin() : undefined;
      result = runWorkCheck({
        ...flags,
        stdinText,
        specDir: opts.specDir,
        // set by `lane work run` for its wrapped child, whose own bind is still pending
        wrapperTaskRunId: process.env[WORK_RUN_TASK_RUN_ENV],
      });
    } catch {
      result = null;
    }
    reportWorkCheck(result);
  });
workCommand.addCommand(workCheckCommand);

// Same containment as `lane work check`: at most one line on stdout, nothing on stderr, exit 0.
const closeoutCheckCommand = new Command("closeout-check")
  .description(
    "read-only SessionStart check: warn about lanes merged to the default branch but not closed out on this machine (always exit 0)",
  )
  .option("--spec-dir <path>")
  .option(
    "--max-age-days <n>",
    `ignore lanes merged longer ago than this (default ${CLOSEOUT_CHECK_DEFAULT_MAX_AGE_DAYS})`,
  )
  .configureOutput({ writeErr: () => {}, outputError: () => {} })
  .exitOverride(() => {
    process.exit(0);
  })
  .action((opts) => {
    let warning: string | null = null;
    try {
      warning = runCloseoutCheck({ specDir: opts.specDir, maxAgeDays: opts.maxAgeDays });
    } catch {
      warning = null;
    }
    process.exitCode = 0;
    // a reader that closed the pipe early must not turn into a stack trace
    process.stdout.on("error", () => process.exit(0));
    if (warning) process.stdout.write(`${warning}\n`);
  });
program.addCommand(closeoutCheckCommand);

program
  .command("status")
  .argument("<intent-id>")
  .option("--spec-dir <path>")
  .action((intentId: string, opts) => {
    report(runStatus(intentId, { specDir: opts.specDir }));
  });

program
  .command("advance")
  .argument("<intent-id>")
  .requiredOption("--phase <phase>")
  .option("--spec-dir <path>")
  .option("--profile <idOrPath>")
  .option("--pr-url <url>")
  .option("--merge-sha <sha>")
  .option("--merged-at <isoTimestamp>", "required when --phase 5_done")
  .option(
    "--weakening-rationale <text>",
    "required by --phase 5_done only if promotion detects a strictly-weaker premise/success-criteria change since it last passed",
  )
  .option(
    "--ack-ruleset-migration",
    "required by --phase 5_done only if this lane's recorded gate_ruleset_version disagrees with the installed binary's",
  )
  .option("--rework-origin <origin>", "optional, --phase 5_done only: rework classification origin")
  .option("--rework-detected-at <stage>", "optional, --phase 5_done only: detection stage")
  .option("--rework-status <status>", "optional, --phase 5_done only: classified|unclassified")
  .option("--rework-evidence <ref>", "required with --rework-status classified")
  .option("--rework-reason <text>", "required with --rework-status unclassified")
  .option(
    "--rework-factor <taxonomy>",
    "optional, repeatable: contributing factor (knowledge taxonomy value)",
    (v: string, prev: string[]) => [...prev, v],
    [] as string[],
  )
  .action((intentId: string, opts) => {
    if (!isPhase(opts.phase)) {
      report({
        exitCode: 1,
        message: `--phase must be one of ${PHASE_ORDER.join(", ")} (got: ${opts.phase})`,
      });
    }
    report(
      runAdvance(intentId, opts.phase, {
        specDir: opts.specDir,
        profile: opts.profile,
        prUrl: opts.prUrl,
        mergeSha: opts.mergeSha,
        mergedAt: opts.mergedAt,
        weakeningRationale: opts.weakeningRationale,
        ackRulesetMigration: opts.ackRulesetMigration,
        rework: {
          origin: opts.reworkOrigin,
          detectedAt: opts.reworkDetectedAt,
          status: opts.reworkStatus,
          evidence: opts.reworkEvidence,
          reason: opts.reworkReason,
          factors: opts.reworkFactor,
        },
      }),
    );
  });

program
  .command("rework-classify")
  .description(
    "record a write-once rework classification on an existing done overlay (合意 §B3); refuses to overwrite",
  )
  .argument("<intent-id>")
  .option("--spec-dir <path>")
  // Plain .option (not requiredOption): a missing flag is a schema violation and exits 2
  // through runReworkClassify like every other invalid combination, not commander's exit 1.
  .option("--origin <origin>", "rework origin (spec_gap, implementation_defect, ...)")
  .option("--detected-at <stage>", "a phase, post_release, or unknown")
  .option("--status <status>", "classified|unclassified")
  .option("--evidence <ref>", "required with --status classified")
  .option("--reason <text>", "required with --status unclassified")
  .option(
    "--factor <taxonomy>",
    "optional, repeatable: contributing factor (knowledge taxonomy value)",
    (v: string, prev: string[]) => [...prev, v],
    [] as string[],
  )
  .action((intentId: string, opts) => {
    report(
      runReworkClassify(intentId, {
        specDir: opts.specDir,
        origin: opts.origin,
        detectedAt: opts.detectedAt,
        status: opts.status,
        evidence: opts.evidence,
        reason: opts.reason,
        factors: opts.factor,
        toolVersion: program.version(),
      }),
    );
  });

program
  .command("validate")
  .argument("<intent-id>")
  .option("--spec-dir <path>")
  .option("--profile <idOrPath>")
  .action((intentId: string, opts) => {
    report(runValidate(intentId, { specDir: opts.specDir, profile: opts.profile }));
  });

program
  .command("estimate")
  .argument("<intent-id>")
  .option("--spec-dir <path>")
  .option("--profile <idOrPath>")
  .option("--impact-scan-file <path>", "markdown report containing an impact-scan:v1 block")
  .option(
    "--adopt [revisionId]",
    "bare: adopt the new revision just created; with a value: adopt an already-existing revision id without creating a new one",
  )
  .option(
    "--reference-tokens-p50 <n>",
    "reference_table fallback: tokens p50 (all 4 reference-* flags required together)",
    Number,
  )
  .option(
    "--reference-tokens-p80 <n>",
    "reference_table fallback: tokens p80 (all 4 reference-* flags required together)",
    Number,
  )
  .option(
    "--reference-cost-p50 <n>",
    "reference_table fallback: cost_usd p50 (all 4 reference-* flags required together)",
    Number,
  )
  .option(
    "--reference-cost-p80 <n>",
    "reference_table fallback: cost_usd p80 (all 4 reference-* flags required together)",
    Number,
  )
  .option(
    "--novel-surface <established|novel>",
    "resolves estimate/v2's NOVEL_SURFACE_UNKNOWN abstain with a human declaration (recorded with provenance)",
  )
  .option(
    "--reference-token-basis <basis>",
    'declares the accounting basis of a hand-entered --reference-* number (RULE-40); without it, a reference_table revision records token_basis:"unknown"',
  )
  .action((intentId: string, opts) => {
    if (opts.novelSurface && !["established", "novel"].includes(opts.novelSurface)) {
      report({
        exitCode: 1,
        message: `--novel-surface must be one of established|novel (got: ${opts.novelSurface})`,
      });
    }
    report(
      runEstimate(intentId, {
        specDir: opts.specDir,
        profile: opts.profile,
        impactScanFile: opts.impactScanFile,
        adopt: opts.adopt,
        referenceTokensP50: opts.referenceTokensP50,
        referenceTokensP80: opts.referenceTokensP80,
        referenceCostP50: opts.referenceCostP50,
        referenceCostP80: opts.referenceCostP80,
        novelSurface: opts.novelSurface,
        referenceTokenBasis: opts.referenceTokenBasis,
      }),
    );
  });

withAgentCostOptions(
  program
    .command("calibrate")
    .argument("<intent-id>")
    .requiredOption(
      "--session-id <id>",
      "repeatable; at least one required",
      (v: string, prev: string[]) => [...prev, v],
      [] as string[],
    )
    .option("--spec-dir <path>")
    .option("--since <isoTimestamp>")
    .option("--until <isoTimestamp>")
    .option("--files-touched-observed <n>", "actual diff file count", Number)
    .option(
      "--profile <idOrPath>",
      "profile whose estimate.cohort digests are recorded on the observation (resolved like `lane estimate`)",
    )
    .option(
      "--supersede-basis",
      "record a re-measurement under a different accounting_basis as a superseding entry instead of refusing (RULE-16/17)",
    ),
).action(async (intentId: string, opts) => {
  report(
    await runCalibrate(intentId, {
      specDir: opts.specDir,
      sessionIds: opts.sessionId,
      since: opts.since,
      until: opts.until,
      agentCostBin: opts.agentCostBin,
      agentCostTimeoutMs: opts.agentCostTimeoutMs,
      filesTouchedObserved: opts.filesTouchedObserved,
      supersedeBasis: opts.supersedeBasis,
      toolVersion: program.version(),
      profile: opts.profile,
    }),
  );
});

withAgentCostOptions(
  program
    .command("emit-metrics")
    .description(
      "build an agent-metrics:v1/token-usage:v1 snapshot from this lane's cost_ledger (design.md §4.5/§5.5)",
    )
    .argument("<intent-id>")
    .option("--spec-dir <path>")
    .option("--gh-bin <path>", "override the gh binary (defaults to PATH lookup)")
    .option("--post", "post/upsert the marker as a PR comment instead of only printing it")
    .option("--pr <number>", "overrides lane-state's own pr_url", Number)
    .option("--repository <owner/repo>", "overrides git-remote-derived repository")
    .option("--head-sha <sha>", "overrides `git rev-parse HEAD`"),
).action(async (intentId: string, opts) => {
  report(
    await runEmitMetrics(intentId, {
      specDir: opts.specDir,
      agentCostBin: opts.agentCostBin,
      agentCostTimeoutMs: opts.agentCostTimeoutMs,
      ghBin: opts.ghBin,
      post: opts.post,
      pr: opts.pr,
      repository: opts.repository,
      headSha: opts.headSha,
      emitterVersion: program.version() ?? "0.0.0",
    }),
  );
});

withAgentCostOptions(
  program
    .command("next")
    .description(
      "decision table: adopted-baseline lanes vs current Claude/Codex resource snapshots",
    )
    .option("--spec-dir <path>")
    .option("--config-dir <path>", "defaults to $LANE_CONFIG_DIR (or XDG default)")
    .option("--claude-rate-limits-path <path>", "defaults to ~/.claude/rate-limits.json")
    .option("--codex-budget-path <path>", "defaults to <config dir>/budgets/codex.yaml"),
).action(async (opts) => {
  report(
    await runNext({
      specDir: opts.specDir,
      configDir: opts.configDir,
      agentCostBin: opts.agentCostBin,
      agentCostTimeoutMs: opts.agentCostTimeoutMs,
      claudeRateLimitsPath: opts.claudeRateLimitsPath,
      codexBudgetPath: opts.codexBudgetPath,
    }),
  );
});

program
  .command("consensus")
  .description("file-edit-and-validate support for the spec_consensus hard gate (design.md §5.3)")
  .argument("<intent-id>")
  .option("--spec-dir <path>")
  .option("--spec-ssot-ref <ref>", "required the first time --refresh initializes spec_consensus")
  .option("--refresh", "recompute spec_digest/verification_digest from the current files")
  .option("--add-deviation", "add a new pending deviation (requires --spec-ref/--actual/--action)")
  .option("--spec-ref <ref>")
  .option("--actual <text>")
  .option("--action <accept|fix|update_spec>")
  .option("--evidence-ref <ref>")
  .option(
    "--resolve-deviation <specRef>",
    "mark the deviation at this spec_ref resolved (requires --rationale)",
  )
  .option("--rationale <text>")
  .option("--ack", "record reviewer_ack (requires --reviewer-kind/--reviewer-id)")
  .option("--reviewer-kind <self|independent_agent|human>")
  .option("--reviewer-id <id>")
  .option("--override-reason <text>", "required for a self ack at effective risk=high")
  .option("--note <text>")
  .option("--emit-pr-section", 'read-only: print a "Spec Deviations" PR body section to stdout')
  .action((intentId: string, opts) => {
    if (opts.action && !["accept", "fix", "update_spec"].includes(opts.action)) {
      report({
        exitCode: 1,
        message: `--action must be one of accept|fix|update_spec (got: ${opts.action})`,
      });
    }
    if (opts.reviewerKind && !["self", "independent_agent", "human"].includes(opts.reviewerKind)) {
      report({
        exitCode: 1,
        message: `--reviewer-kind must be one of self|independent_agent|human (got: ${opts.reviewerKind})`,
      });
    }
    report(
      runConsensus(intentId, {
        specDir: opts.specDir,
        specSsotRef: opts.specSsotRef,
        refresh: opts.refresh,
        addDeviation: opts.addDeviation
          ? {
              specRef: opts.specRef,
              actual: opts.actual,
              action: opts.action,
              evidenceRef: opts.evidenceRef,
            }
          : undefined,
        resolveDeviation: opts.resolveDeviation
          ? { specRef: opts.resolveDeviation, rationale: opts.rationale }
          : undefined,
        ack: opts.ack
          ? {
              reviewerKind: opts.reviewerKind,
              reviewerId: opts.reviewerId,
              overrideReason: opts.overrideReason,
              evidenceRef: opts.evidenceRef,
              note: opts.note,
            }
          : undefined,
        emitPrSection: opts.emitPrSection,
      }),
    );
  });

program
  .command("knowledge-append")
  .description("append one knowledge record (design.md §2.8/§5.4)")
  .requiredOption("--type <review_finding|review_decision>")
  .requiredOption("--scope <global|scoped>")
  .requiredOption("--summary <text>")
  .option("--id <id>", "defaults to a generated k-<uuid>")
  .option("--repo-id <id>", "required when --scope scoped")
  .option("--profile-id <id>")
  .option("--detail <text>")
  .option(
    "--paths <path>",
    "repeatable",
    (v: string, prev: string[]) => [...prev, v],
    [] as string[],
  )
  .option(
    "--path-prefixes <prefix>",
    "repeatable",
    (v: string, prev: string[]) => [...prev, v],
    [] as string[],
  )
  .option("--tags <tag>", "repeatable", (v: string, prev: string[]) => [...prev, v], [] as string[])
  .option("--source-ref <ref>")
  .option("--source-intent-id <id>")
  .option("--confidence <high|medium|low>")
  .option("--taxonomy <taxonomy>", "required for --type review_finding")
  .option("--evidence <text>", "required for --type review_finding")
  .option("--resolution <fixed|wontfix|deferred>", "required for --type review_finding")
  .option("--context <text>", "required for --type review_decision")
  .option("--rationale <text>", "required for --type review_decision")
  .action((opts) => {
    if (!["review_finding", "review_decision"].includes(opts.type)) {
      report({
        exitCode: 1,
        message: `--type must be one of review_finding|review_decision (got: ${opts.type})`,
      });
    }
    if (!["global", "scoped"].includes(opts.scope)) {
      report({ exitCode: 1, message: `--scope must be one of global|scoped (got: ${opts.scope})` });
    }
    report(
      runKnowledgeAppend({
        id: opts.id,
        type: opts.type,
        scope: opts.scope,
        repoId: opts.repoId,
        profileId: opts.profileId,
        summary: opts.summary,
        detail: opts.detail,
        paths: opts.paths,
        pathPrefixes: opts.pathPrefixes,
        tags: opts.tags,
        sourceRef: opts.sourceRef,
        sourceIntentId: opts.sourceIntentId,
        confidence: opts.confidence,
        taxonomy: opts.taxonomy,
        evidence: opts.evidence,
        resolution: opts.resolution,
        context: opts.context,
        rationale: opts.rationale,
      }),
    );
  });

program
  .command("knowledge-query")
  .description("score knowledge records against paths/taxonomies (design.md §5.4)")
  .requiredOption(
    "--paths <path>",
    "repeatable; at least one required",
    (v: string, prev: string[]) => [...prev, v],
    [] as string[],
  )
  .option(
    "--taxonomy <taxonomy>",
    "repeatable",
    (v: string, prev: string[]) => [...prev, v],
    [] as string[],
  )
  .option("--lens <lensId>", "also preview the per-lens top-2 selection for this lens")
  .option(
    "--repo-id <ownerSlashRepo>",
    "scopes which scope=scoped records are eligible; defaults to the cwd's git remote",
  )
  .action((opts) => {
    report(
      runKnowledgeQuery({
        paths: opts.paths,
        taxonomy: opts.taxonomy,
        lensId: opts.lens,
        repoId: opts.repoId,
      }),
    );
  });

withAgentCostOptions(
  program
    .command("usage-import")
    .description(
      "G1: measures every session bound to this intent's active task_runs via agent-cost, upserts scope:phase ledger entries (design.md/M0 spec §3)",
    )
    .requiredOption("--intent <intent-id>")
    .option("--spec-dir <path>")
    .option(
      "--supersede-basis",
      "record a re-measurement under a different accounting_basis as a superseding entry instead of refusing (RULE-16/17)",
    ),
).action(async (opts) => {
  report(
    await runUsageImport(opts.intent, {
      specDir: opts.specDir,
      agentCostBin: opts.agentCostBin,
      agentCostTimeoutMs: opts.agentCostTimeoutMs,
      toolVersion: program.version(),
      supersedeBasis: opts.supersedeBasis,
    }),
  );
});

const evidenceCommand = program
  .command("evidence")
  .description("lane-evidence:v1 digest bundle export (spec-lane owned for now, M0 spec §5)");

evidenceCommand
  .command("export")
  .requiredOption("--intent <intent-id>")
  .option("--format <format>", `defaults to ${"lane-evidence:v1"}`)
  .option("--spec-dir <path>")
  .action((opts) => {
    report(runEvidenceExport(opts.intent, { specDir: opts.specDir, format: opts.format }));
  });

const attributionCommand = program
  .command("attribution")
  .description(
    "attribution/v1 session-to-task binding audit (design.md/attribution-v1.md, M0 spec §4)",
  );

attributionCommand
  .command("audit")
  .description(
    "global (not per-intent) audit of every session_bound/usage_imported trace event in the window",
  )
  .option("--since <isoTimestamp>")
  .option("--until <isoTimestamp>")
  .option(
    "--require-coverage <ratio>",
    "exit 3 if research_eligible=false or exactly_attributed coverage falls below this ratio (e.g. 1.0)",
    Number,
  )
  .option("--spec-dir <path>")
  .action((opts) => {
    // Unlike report()'s convention: exit 0/3 both carry a complete, schema-conformant
    // audit-result JSON that always belongs on stdout (a failed --require-coverage gate,
    // exit 3, is a signal on top of a valid result, not an error that replaces it) --
    // only an option-parsing failure (exit 1, plain text, no audit ever ran) goes to
    // stderr, matching report()'s own convention for that case.
    const result = runAttributionAudit({
      specDir: opts.specDir,
      since: opts.since,
      until: opts.until,
      requireCoverage: opts.requireCoverage,
    });
    if (result.exitCode === 1) {
      console.error(result.message);
    } else {
      console.log(result.message);
    }
    process.exit(result.exitCode);
  });

program
  .command("migrate-legacy-ledger")
  .description("one-time importer: legacy lane-state.json cost_ledger -> calibration observations")
  .requiredOption(
    "--input <path>",
    "path to a legacy lane-state.json (repeatable; shell-expand globs before passing)",
    (v: string, prev: string[]) => [...prev, v],
    [] as string[],
  )
  .option(
    "--reject-report <path>",
    "defaults to <data dir>/migration-reports/legacy-ledger-reject-report.json",
  )
  .action((opts) => {
    report(runMigrateLegacyLedger({ input: opts.input, rejectReportPath: opts.rejectReport }));
  });

program
  .command("migrate-legacy-knowledge")
  .description("one-time importer: legacy review-memory export -> knowledge records")
  .requiredOption("--input <path>", "path to the legacy memory export (one JSON object per line)")
  .requiredOption("--repo-id <ownerSlashRepo>", "scopes every imported record")
  .option(
    "--reject-report <path>",
    "defaults to <data dir>/migration-reports/legacy-knowledge-reject-report.json",
  )
  .action((opts) => {
    report(
      runMigrateLegacyKnowledge({
        input: opts.input,
        repoId: opts.repoId,
        rejectReportPath: opts.rejectReport,
      }),
    );
  });

program.parseAsync(process.argv).catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(2);
});
