# AGENTS.md

Every agent working in this repository **must** follow [`docs/SPEC.md`](docs/SPEC.md).

## Non-negotiables

1. **Safety lives in the commerce service layer, not in prompts.** REST routes, MCP tools, and Genie all call the same service functions under `src/lib/commerce/`.
2. **Never trust caller-supplied identity or prices.** User ID comes strictly from the verified Bearer token or session cookie.
3. **Never leak free text / descriptions from restaurants.** Return structured, sanitized, length-limited fields only.
4. **Build in phases.** After each phase, run tests, show real output, commit, and stop for user approval.
5. **No fabrication.** Never invent test results, hard-code answers for sample intents, or commit secrets. Check current official docs for library APIs and model IDs before using them.
6. **Dataset IDs are sacred.** Keep exact IDs (`R001`, `D0001`). Do not modify files under `data/`.
7. **Ask before crossing external gates.** If something requires an account, API key, login, or missing input file, stop and give exact steps.
