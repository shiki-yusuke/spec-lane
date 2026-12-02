# AGENTS.md

## Commands (run from repo root; pnpm only)
- `CI=true pnpm install --frozen-lockfile`
- `pnpm lint` (biome 2) / `pnpm typecheck` / `pnpm build` / `pnpm test`
- `pnpm depcheck` — run **after** `pnpm build`: declared `@lane/*` siblings resolve to `dist/`, so without a build they are unresolvable and fail
- `pnpm generate:json-schema` — regenerates `packages/schemas/generated`; the diff must be empty unless a schema changed

## Architecture
- `schemas` -> `core` -> `adapters` -> `cli`. The direction is enforced by `.dependency-cruiser.cjs`: layer rules cover the whole sibling package dir, and `not-to-unresolvable` catches undeclared `@lane/*` imports
- Agent-facing flow: `skills/lane/SKILL.md` (Phase 1–4), `skills/lane-finish/SKILL.md` (Phase 5)

## Gotchas
- `packages/core/test/differential` skips unless the private Python reference is importable; a skip is normal
- Keep `@types/node` on 22.x while `engines.node` is `>=22`. TypeScript 7 is blocked: tests use the JS compiler API (`createSourceFile`)
- Biome keeps v1 recommended rules as explicit errors and keeps import sorting on; do not drop them when upgrading
- Releases: `docs/releasing.md` (a human pushes the tag)
