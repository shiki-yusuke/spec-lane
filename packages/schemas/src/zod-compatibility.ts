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

export function plainObject<Schema extends z.ZodObject>(schema: Schema) {
  return z.preprocess((input: z.input<Schema>, ctx) => {
    const prototype =
      typeof input === "object" && input !== null ? Object.getPrototypeOf(input) : undefined;
    if (prototype !== Object.prototype && prototype !== null) {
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
