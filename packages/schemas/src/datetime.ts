import { z } from "zod";

const LocalDateTimeSchema = z.iso.datetime({ local: true });
const zonedDateTime = /^([^Z]+?)(Z|[+-]\d{2}:?\d{2})$/;

// Persisted timestamps can omit seconds or use an offset without a colon.
// Validate the local portion with Zod 4 and keep the original string on output.
export function zonedDateTimeSchema({ offset = false } = {}) {
  return z
    .string()
    .refine(
      (value) => {
        const match = zonedDateTime.exec(value);
        return (
          !!match && (offset || match[2] === "Z") && LocalDateTimeSchema.safeParse(match[1]).success
        );
      },
      { error: "Invalid datetime" },
    )
    .meta({ format: "date-time" });
}
