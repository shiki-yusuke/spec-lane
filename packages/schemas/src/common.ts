import { z } from "zod";
import { zonedDateTimeSchema } from "./datetime.js";

// design.md §2.2 — shared across intent/critic/estimate/calibration/lane-state.
export const RiskLevelSchema = z.enum(["low", "medium", "high"]);
export type RiskLevel = z.infer<typeof RiskLevelSchema>;

export const ConfidenceSchema = z.enum(["high", "medium", "low"]);
export type Confidence = z.infer<typeof ConfidenceSchema>;

// design.md §2.7/§3.5 — how a measured/derived value was obtained.
export const MeasurementQualitySchema = z.enum(["observed", "reconstructed", "imputed"]);
export type MeasurementQuality = z.infer<typeof MeasurementQualitySchema>;

// the Python reference implementation's now_iso() (orchestrator.py) emits datetime.now(JST).isoformat(), which
// produces a "+09:00" offset, so operational timestamps allow both offsets and a "Z" suffix.
export const Iso8601Schema = zonedDateTimeSchema({ offset: true });
