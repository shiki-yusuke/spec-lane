import { z } from "zod";
import { Iso8601Schema, MeasurementQualitySchema } from "./common.js";
import { PredictedSchema, PredictorsSchema } from "./estimate.js";
import { EstimateV2ReasonCodeSchema } from "./estimate-v2.js";
import { LegacyNonnegativeNumberSchema, plainObject } from "./zod-compatibility.js";

// design.md §2.7 — observation (predictors + actual, always available) and prediction
// evaluation (estimate_revision_id + predicted + error, only available once a baseline
// estimate existed) are different things: data imported from a legacy ledger is
// observation-only (no prior prediction to evaluate) and still needs to participate in
// the k-NN population.
export const CalibrationObservationSchema = z.object({
  schema_version: z.string(),
  record_id: z.string(),
  kind: z.literal("observation"),
  intent_id: z.string(),
  recorded_at: Iso8601Schema,
  predictors: PredictorsSchema,
  predictor_quality: MeasurementQualitySchema,
  actual: plainObject(
    z.object({
      tokens: LegacyNonnegativeNumberSchema.optional(),
      cycle_time_min: LegacyNonnegativeNumberSchema.optional(),
      estimated_cost_usd: LegacyNonnegativeNumberSchema.optional(),
      credits: LegacyNonnegativeNumberSchema.optional(),
      pricing_catalog_version: z.string().optional(),
      pricing_status: z.enum(["priced", "unpriced", "stale"]).optional(),
      // MP-8 (2026-08-08, sol ruling point 7) — the accounting basis these token/cost
      // numbers were measured under. Optional only so a pre-MP-8 observation on disk
      // still parses; core/estimator.ts treats a missing value the same as a mismatched
      // one (excluded from the k-NN population), never as "assume it matches."
      token_basis: z.string().optional(),
    }),
  ).describe("Missing metrics are omitted, never represented as 0."),
  measurement_quality: MeasurementQualitySchema,
  eligible_for_knn: z.boolean(),
  // I-2026-09-10-agent-cost-v2-basis-gate — D19/RULE-12: written by the same
  // `deriveKnnIneligibility` (calibrate-service.ts) that writes the cost_ledger entry's
  // copy (lane-state.ts's `LedgerEntryCommonFields`); RULE-05 is "one function, reused,
  // not reimplemented". `.optional()` with no default, same fail-closed convention as
  // `actual.token_basis` below and `lane-state.ts`'s `knn_ineligibility_reasons`: absent
  // means not-yet-evaluated, never eligible (RULE-13/D5). `accounting_basis` here is the
  // observation's own copy (RULE-12); `actual.token_basis` already exists for the
  // estimator's basis comparison (RULE-31) and is left untouched.
  accounting_basis: z.string().optional(),
  knn_ineligibility_reasons: z.array(EstimateV2ReasonCodeSchema).optional(),
  knn_ineligibility_detail: z.array(z.string()).optional(),
  provenance: z.enum(["measured", "imported_legacy_ledger"]),
  // M0 spec-lane 0.5.0 — the estimate/v2 cohort this observation was recorded under
  // (estimate-v2.ts's EstimateV2Cohort, minus token_basis which `actual.token_basis`
  // above already tracks). Optional and never backfilled: every observation recorded
  // before this field existed simply lacks it, and core/estimator-v2.ts's population
  // filter treats an absent cohort as a mismatch (excluded), never as "assume it
  // matches" -- exactly the same "excluded, not fabricated" rule `token_basis` above
  // already established.
  cohort: z
    .object({
      agent_type: z.string().min(1),
      model_provider: z.string().min(1),
      model_generation: z.string().min(1),
      model_id: z.string().min(1),
      routing_policy_digest: z.string().regex(/^[0-9a-f]{64}$/),
      prompt_policy_digest: z.string().regex(/^[0-9a-f]{64}$/),
      execution_profile_digest: z.string().regex(/^[0-9a-f]{64}$/),
      measure_contract_version: z.string().min(1),
    })
    .strict()
    .optional(),
});
export type CalibrationObservation = z.infer<typeof CalibrationObservationSchema>;

export const CalibrationPredictionEvaluationSchema = z.object({
  schema_version: z.string(),
  record_id: z.string(),
  kind: z.literal("prediction_evaluation"),
  intent_id: z.string(),
  estimate_revision_id: z.string(),
  evaluated_at: Iso8601Schema,
  predicted: PredictedSchema,
  actual_record_id: z.string().describe("record_id of the corresponding observation record."),
  error: plainObject(
    z.object({
      tokens: z
        .object({
          // MP-8 (2026-08-08, sol ruling point 7) — `Infinity` (predicted p50 == 0, actual
          // != 0) does not round-trip through JSON (JSON.stringify(Infinity) -> "null",
          // which then fails z.number() on the next read) and is not a value core/
          // application/calibrate-service.ts's relativeError() ever produces anymore.
          // `null` + `reason` distinguishes "no error could be computed, here's why" from
          // an actual (possibly very large, e.g. 2096.03396) finite ratio, which is never
          // clipped or rounded here.
          relative_error_p50: z.number().finite().nullable(),
          // RULE-37/D22: `null` when the baseline revision's `token_basis` differs from the
          // observation's (including either side `"unknown"`/absent) — a prediction is
          // never scored across bases. Same null+reason shape `predicted_p50_zero` already
          // established, never a fabricated boolean.
          covered_by_p80: z.boolean().nullable(),
          reason: z.enum(["predicted_p50_zero", "token_basis_mismatch"]).optional(),
        })
        .optional(),
      cost_usd: z
        .object({
          relative_error_p50: z.number().finite().nullable(),
          covered_by_p80: z.boolean().nullable(),
          reason: z.enum(["predicted_p50_zero", "token_basis_mismatch"]).optional(),
        })
        .optional(),
    }),
  ),
});
export type CalibrationPredictionEvaluation = z.infer<typeof CalibrationPredictionEvaluationSchema>;

export const CalibrationRecordSchema = z.discriminatedUnion("kind", [
  CalibrationObservationSchema,
  CalibrationPredictionEvaluationSchema,
]);
export type CalibrationRecord = z.infer<typeof CalibrationRecordSchema>;
