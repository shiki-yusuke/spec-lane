# AGENTS.md

## Commands (run from repo root; pnpm only)
- `CI=true pnpm install --frozen-lockfile`
- `pnpm lint` (biome 2) / `pnpm build` / `pnpm -r run typecheck` (after build; also checks tests, as CI does — root `pnpm typecheck` covers `src` only) / `pnpm test`
- `pnpm depcheck` — run **after** `pnpm build`: declared `@lane/*` siblings resolve to `dist/`, so without a build they are unresolvable and fail
- `pnpm generate:json-schema` — regenerates `packages/schemas/generated`; the diff must be empty unless a schema changed

## Architecture
- Layers (bottom to top): `schemas` < `core` < `adapters` < `cli`. A package may import only lower layers (`core` imports `schemas`; `adapters`/`cli` may import any lower layer). Enforced by `.dependency-cruiser.cjs`: layer rules cover the whole sibling package dir, and `not-to-unresolvable` catches undeclared `@lane/*` imports
- Agent-facing flow: `skills/lane/SKILL.md` (Phase 1–4), `skills/lane-finish/SKILL.md` (Phase 5)

## Gotchas
- `packages/core/test/differential` skips unless the private Python reference is importable; a skip is normal
- Keep `@types/node` on 22.x to match the runtime floor of Node.js 22.12.0. The private workspace requires Node.js `^22.13.0 || ^24.0.0 || >=26.0.0`. `typescript` (7.x) compiles; `typescript-ast` is TypeScript 5.9.3 under an npm alias, only for the test that needs the JS compiler API (`createSourceFile`), so keep it on 5.9
- Biome keeps v1 recommended rules as explicit errors and keeps import sorting on; do not drop them when upgrading
- Releases: `docs/releasing.md` (a human pushes the tag)

## Lane closeout
lane metrics: publish
- The line above opts this public repository in to `lane-finish` step 3.5: each closed lane's token usage and estimated cost is posted on its PR. Contributors may decline
