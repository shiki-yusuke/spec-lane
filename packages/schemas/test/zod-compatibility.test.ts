import { describe, expect, it } from "vitest";
import { ChangeSchema } from "../src/agent-metrics.js";
import { ProfileSchema } from "../src/profile.js";

describe("legacy object inputs", () => {
  const profile = { schema_version: "1.0", profile_id: "example" };

  const nonObjects = [
    { name: "Set", value: new Set() },
    { name: "Date", value: new Date(0) },
  ];

  it.each([...nonObjects, { name: "Array", value: [] }])(
    "rejects $name as a profile section",
    ({ value }) => {
      expect(ProfileSchema.safeParse({ ...profile, required_commands: value }).success).toBe(false);
    },
  );

  it.each(nonObjects)("rejects $name as change metadata", ({ value }) => {
    expect(ChangeSchema.safeParse(value).success).toBe(false);
  });

  it("accepts a Buffer as a profile section, as Zod 3 did (YAML !!binary)", () => {
    expect(
      ProfileSchema.safeParse({ ...profile, required_commands: Buffer.from("a") }).success,
    ).toBe(true);
  });

  it("rejects a thenable as change metadata, as Zod 3 did", () => {
    // biome-ignore lint/suspicious/noThenProperty: a thenable is the input under test.
    const thenable = { then() {}, catch() {} };
    expect(ChangeSchema.safeParse(thenable).success).toBe(false);
  });

  it("rejects a mistyped __proto__ entry in a profile record", () => {
    const existing_ssot = JSON.parse('{"__proto__": 7}');
    expect(ProfileSchema.safeParse({ ...profile, existing_ssot }).success).toBe(false);
  });

  it("discards a correctly typed __proto__ entry in a profile record", () => {
    const existing_ssot = JSON.parse('{"__proto__": "docs", "docs": "README.md"}');
    const parsed = ProfileSchema.parse({ ...profile, existing_ssot }).existing_ssot;
    expect(parsed).toEqual({ docs: "README.md" });
    expect(Object.hasOwn(parsed, "__proto__")).toBe(false);
  });
});
