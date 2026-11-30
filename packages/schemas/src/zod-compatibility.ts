import { z } from "zod";

// Zod 3 checked integrality without imposing safe-integer bounds.
export const LegacyIntegerSchema = z.number().refine(Number.isInteger).meta({ type: "integer" });

// Keep the finite branch first. It also defines the constraints for JSON Schema generation.
export const LegacyNumberSchema = z.union([
  z.number(),
  z.literal([Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY]),
]);
export const LegacyNonnegativeNumberSchema = z.union([
  z.number().nonnegative(),
  z.literal(Number.POSITIVE_INFINITY),
]);
export const LegacyPositiveNumberSchema = z.union([
  z.number().positive(),
  z.literal(Number.POSITIVE_INFINITY),
]);

// Mirrors Zod 3's getParsedType(): an "object" is any non-null object that is not an
// array, a thenable (then + catch functions), a Map, a Set or a Date. Buffers and class
// instances therefore pass, as they did in 0.15.0.
function isZod3Object(input: unknown): boolean {
  if (typeof input !== "object" || input === null) return false;
  if (
    Array.isArray(input) ||
    input instanceof Map ||
    input instanceof Set ||
    input instanceof Date
  ) {
    return false;
  }
  const candidate = input as { then?: unknown; catch?: unknown };
  return !(typeof candidate.then === "function" && typeof candidate.catch === "function");
}

export function plainObject<Schema extends z.ZodObject>(schema: Schema) {
  return z.preprocess((input: z.input<Schema>, ctx) => {
    if (!isZod3Object(input)) {
      ctx.addIssue({ code: "invalid_type", expected: "object", input });
    }
    return input;
  }, schema);
}

export function typedRecord<Value extends z.ZodType>(valueSchema: Value) {
  const record = z.record(z.string(), valueSchema);
  return z.preprocess((input: z.input<typeof record>, ctx) => {
    // Zod 4 strips this key before validation. Check it first and let Zod discard it.
    if (
      typeof input === "object" &&
      input !== null &&
      Object.prototype.propertyIsEnumerable.call(input, "__proto__")
    ) {
      const result = valueSchema.safeParse(input.__proto__);
      if (!result.success) {
        for (const issue of result.error.issues) {
          ctx.addIssue({ ...issue, path: ["__proto__", ...issue.path] });
        }
      }
    }
    return input;
  }, record);
}
