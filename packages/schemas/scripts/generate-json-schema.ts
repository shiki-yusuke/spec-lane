// design.md §2 / §10 (sol 裁定 c): zod is the SSOT, but the generated JSON Schema is
// committed so that (a) a Python-side consumer can validate against it without touching
// TypeScript, and (b) test/differential.test.ts can assert zod-parse and
// JSON-Schema-validate agree on the same fixtures.
//
// Only schemas with no data-dependent factory (buildCriticSchema takes a Profile
// argument, so it has no single JSON Schema) are generated here.
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { CalibrationRecordSchema } from "../src/calibration.js";
import { EstimateSchema } from "../src/estimate.js";
import { FactSchema } from "../src/fact.js";
import { IntentSchema } from "../src/intent.js";
import { KnowledgeRecordSchema } from "../src/knowledge.js";
import { LaneEvidenceSchema } from "../src/lane-evidence.js";
import { LaneStateSchemaV3 } from "../src/lane-state.js";
import { ProfileSchema } from "../src/profile.js";
import { ReworkClassificationSchema } from "../src/rework-classification.js";
import { VerificationSchema } from "../src/verification.js";
import {
  LegacyNonnegativeNumberSchema,
  LegacyNumberSchema,
  LegacyPositiveNumberSchema,
} from "../src/zod-compatibility.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const outDir = join(__dirname, "..", "generated");

const targets: Array<{ name: string; schema: z.ZodType }> = [
  { name: "intent", schema: IntentSchema },
  { name: "verification", schema: VerificationSchema },
  { name: "lane-state", schema: LaneStateSchemaV3 },
  { name: "estimate", schema: EstimateSchema },
  { name: "calibration", schema: CalibrationRecordSchema },
  { name: "knowledge", schema: KnowledgeRecordSchema },
  { name: "profile", schema: ProfileSchema },
  { name: "fact", schema: FactSchema },
  { name: "lane-evidence", schema: LaneEvidenceSchema },
  { name: "rework-classification", schema: ReworkClassificationSchema },
];

type JsonSchema = z.core.JSONSchema.BaseSchema;

const numbersAllowingInfinity = new Set<z.core.$ZodType>([
  LegacyNumberSchema,
  LegacyNonnegativeNumberSchema,
  LegacyPositiveNumberSchema,
]);

// Preserve the published Draft 7 representation, including keyword order.
function formatDraft7(schema: JsonSchema): JsonSchema {
  const { default: defaultValue, description, items, minItems, maxItems, ...keywords } = schema;

  if (keywords.properties) {
    keywords.properties = Object.fromEntries(
      Object.entries(keywords.properties).map(([key, property]) => [
        key,
        formatSubschema(property),
      ]),
    );
    // The published schema closes strip-mode objects and explicitly opens loose ones.
    const extra = keywords.additionalProperties;
    keywords.additionalProperties =
      extra === undefined
        ? false
        : typeof extra === "object" && Object.keys(extra).length === 0
          ? true
          : formatSubschema(extra);
  } else if (keywords.additionalProperties !== undefined) {
    keywords.additionalProperties = formatSubschema(keywords.additionalProperties);
  }
  const names = keywords.propertyNames;
  if (typeof names === "object" && names.type === "string" && Object.keys(names).length === 1) {
    keywords.propertyNames = undefined;
  }

  // Zod 4 emits implicit safe-integer bounds. Draft 7 consumers have the original bounds.
  if (keywords.type === "integer") {
    if (keywords.minimum === Number.MIN_SAFE_INTEGER) keywords.minimum = undefined;
    if (keywords.maximum === Number.MAX_SAFE_INTEGER) keywords.maximum = undefined;
  }
  // The legacy converter rendered the nullable finite calibration ratios as a union.
  if (Array.isArray(keywords.type) && keywords.type.join(",") === "number,null") {
    keywords.type = undefined;
    keywords.anyOf = [{ type: "number" }, { type: "null" }];
  }
  if (keywords.anyOf) keywords.anyOf = keywords.anyOf.map(formatDraft7);
  if (keywords.oneOf) keywords.oneOf = keywords.oneOf.map(formatDraft7);
  if (keywords.allOf) {
    keywords.allOf = keywords.allOf.map((option) => {
      if (
        keywords.type === "string" &&
        option.type === "string" &&
        option.pattern !== undefined &&
        Object.keys(option).length === 2
      ) {
        return { pattern: option.pattern };
      }
      return formatDraft7(option);
    });
  }

  if (Array.isArray(items)) {
    const { additionalItems, ...tuple } = keywords;
    return {
      ...tuple,
      minItems,
      maxItems,
      items: items.map(formatSubschema),
      additionalItems: additionalItems === undefined ? undefined : formatSubschema(additionalItems),
      default: defaultValue,
      description,
    };
  }
  return {
    ...keywords,
    items: items === undefined ? undefined : formatSubschema(items),
    minItems,
    maxItems,
    default: defaultValue,
    description,
  };
}

function formatSubschema(schema: JsonSchema | boolean): JsonSchema | boolean {
  return typeof schema === "boolean" ? schema : formatDraft7(schema);
}

for (const { name, schema } of targets) {
  const { $schema, ...body } = z.toJSONSchema(schema, {
    target: "draft-07",
    io: "input",
    cycles: "throw",
    reused: "inline",
    override: ({ zodSchema, jsonSchema }) => {
      const def = zodSchema._zod.def;
      // Infinity can occur after decoding YAML or JSON, so only emit the finite branch.
      if (numbersAllowingInfinity.has(zodSchema) && jsonSchema.anyOf) {
        const [finite] = jsonSchema.anyOf;
        jsonSchema.anyOf = undefined;
        Object.assign(jsonSchema, finite);
      }
      // Literal discriminators already make these branches mutually exclusive.
      if (def.type === "union" && "discriminator" in def && jsonSchema.oneOf) {
        jsonSchema.anyOf = jsonSchema.oneOf;
        jsonSchema.oneOf = undefined;
      }
    },
  });
  const jsonSchema = {
    $ref: `#/definitions/${name}`,
    definitions: { [name]: formatDraft7(body) },
    $schema,
  };
  const outPath = join(outDir, `${name}.schema.json`);
  writeFileSync(outPath, `${JSON.stringify(jsonSchema, null, 2)}\n`, "utf-8");
  console.log(`wrote ${outPath}`);
}
