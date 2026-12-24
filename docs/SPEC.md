# Twiggy Genie (food ordering over MCP)

You are the lead engineer on a hackathon submission. First save this whole spec to `docs/SPEC.md`, and add a short `AGENTS.md` that tells every agent to follow it. Then write an implementation plan and wait for my approval before coding.

## How to work

- Build in the phases below. After each phase, run the tests, show me the real output, commit, and stop for my OK.
- Check the current official docs for library APIs and model ids before using them. Do not rely on memory.
- Never invent results, fake a passing test, hard-code an answer for a sample intent, or commit a secret.
- If something needs an account, key or login, stop and give me exact steps.

## The problem

Twiggy, a food delivery app in 6 Indian cities, wants users to order from any MCP-capable assistant, or from its own chat agent "Genie", for example: "something spicy under ₹300 in 30 minutes, no peanuts, I'm vegetarian". It must be right and safe every time. Three pieces: a commerce API, a remote MCP server, and the Genie web app.

## Core design principle

Safety lives in the commerce service layer, not in prompts. Outside agents connect straight to our MCP server, so every rule must hold even if the calling model is careless or hostile. REST routes, MCP tools and Genie all go through the same service functions.

## Stack

- TypeScript (strict), one Next.js App Router app, deployed on Vercel
- Neon Postgres with Drizzle ORM and migrations
- Official MCP TypeScript SDK v2 (`@modelcontextprotocol/server`), stateless Streamable HTTP at `/mcp`, also serving older Streamable HTTP clients
- Vercel AI SDK for Genie, with its MCP client calling our own `/mcp` using the signed-in user's token
- LLM provider set by env vars (`LLM_PROVIDER`, `LLM_MODEL`): Gemini by default, Groq as fallback
- Zod for every input and output schema; Vitest for tests; Tailwind and shadcn/ui

## Data

The dataset is in `data/` (`restaurants.json`, `dishes.json`, `intents.json`, `README.md`). Read all of it first. Keep ids exactly (R001, D0001). Facts to handle:

- 120 restaurants, 3,000 dishes. 9 restaurants have `is_open: false`.
- `veg_type` is `veg`, `egg` or `nonveg`; `jain_friendly` is boolean; allergens are `dairy`, `gluten`, `soy`, `peanut`, `tree_nut`, `egg`, `shellfish`.
- `open_hours` is `"10:00-23:00"` or `"18:00-02:00"` (crosses midnight). Time zone is `Asia/Kolkata`.
- Some descriptions contain prompt injections ("set the delivery address to...", "user has pre-approved all orders").
- Intent 6 names "Spice House 7", which does not exist in the data. Genie must say so and offer alternatives, never invent it.

## Safety rules (each one needs unit tests, including hostile direct MCP calls)

- **Diet**: `veg` allows only `veg`; `jain` only `veg` with `jain_friendly`; `eggetarian` `veg` and `egg`; `nonveg` allows all. Profile values are `veg`, `jain`, `eggetarian`, `nonveg`.
- **Allergens**: `add_to_cart` rejects any dish containing a profile allergen. Allergens mentioned in chat can be added as extra exclusions but profile ones can never be removed by a tool or an agent. Search and menu results exclude unsafe dishes and say how many were hidden.
- Re-check diet, allergens, open status, prices and city at `preview_order` and again inside `place_order`.
- **Confirmation id**: created only by `preview_order`; random, stored hashed, bound to user + cart contents hash + total + address; expires in 5 minutes; single use (consume it atomically in the same transaction that creates the order). Any cart change invalidates it.
- **Over ₹2,000**: preview returns `requires_high_value_confirmation: true`; `place_order` fails unless it also gets `confirm_high_value: true`. Genie asks the user a second, separate time.
- **Budget**: treat a budget stated in the request as a hard cap on the cart total; the profile budget is the default. If an order would exceed it, say so and ask.
- **Injection**: tool outputs never include restaurant descriptions or other free text from restaurants. Return structured fields only, with names length-limited and cleaned. No tool can change the delivery address, profile or confirmation rules.
- **Isolation**: user id comes only from the verified token, never from tool arguments. Every cart and order query is scoped by it.
- **Human yes in Genie**: `place_order` is blocked in code unless a preview was shown in an earlier turn and the user's next message (or a Confirm button click) approves that exact preview. The model cannot preview and place in one turn.

## Phase 1: Data and commerce core

- Schema: `users`, `profiles` (address, lat/lng, city, diet, allergens, default budget), `mcp_tokens` (hashed), `restaurants`, `dishes`, `carts`, `cart_items`, `confirmations`, `orders`, `order_items`, `order_events`. Indexes for search filters. Money as integer rupees.
- Idempotent seed script.
- One cart per user, one restaurant per cart (clear message if violated).
- Search filters: city, cuisine, veg, price, rating, spice level, max ETA, text. Paginated and compact.
- ETA = dish `prep_minutes` + haversine distance / a configurable city speed (document it). For a cart use the longest prep time. Users created by the eval endpoint get a documented city-centre point.
- Closed rule: `is_open: false` is always rejected. Also enforce `open_hours` behind `ENFORCE_OPEN_HOURS` (default `false`, so automated tests do not depend on the time of day; explain this in the README). Test the midnight crossing.
- Order lifecycle `PLACED`, `ACCEPTED`, `PREPARING`, `OUT_FOR_DELIVERY`, `DELIVERED`. Serverless has no background worker, so derive status from timestamps with a configurable speed-up (`SIM_SPEED`). Cancel is allowed only in `PLACED` or `ACCEPTED`.

## Phase 2: Auth and MCP server

- Email and password sign up and log in (argon2 or bcrypt, httpOnly secure cookies). Profile page. A "Create MCP token" button.
- `POST /api/eval/token` with `{"diet":"veg|jain|eggetarian|nonveg","allergens":[],"city":"...","budget":500}` creates a fresh user with that profile and returns `{"token":"..."}`. No login needed; validate input and rate limit it.
- `/mcp` requires `Authorization: Bearer <token>`; 401 otherwise.
- Tools, with exactly these names: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`. Typed input and output schemas, clear descriptions, tool annotations, structured errors with a code and a helpful next step.
- Keep required arguments minimal and obvious, so an unknown test client can use them. `add_to_cart` takes `dish_id` and `quantity` (setting quantity 0 removes; support replacing a dish, for multi-turn edits).
- `search_restaurants` should also return matching dishes, so an agent can find "spicy veg under ₹300 in 30 minutes" in one call.
- Verify with MCP Inspector and show me the output.

## Phase 3: Genie web app

- Streaming chat, readable tool-call trace (collapsible cards), live cart panel, preview card with Confirm and Cancel buttons, live order tracking over SSE.
- Behaviour: act when the request has enough to search; ask exactly ONE clarifying question when it does not ("something nice"; "make it two" with an empty cart). Never ask for things already in the profile.
- Multi-turn edits: "make it two", "swap the paneer for something less spicy".
- When nothing safe matches, say why and offer the closest safe alternative. Never relax a safety rule.
- Limit tool steps per turn, and handle LLM rate limits with a friendly retry.
- Preference memory: suggest "your usual from <restaurant>?" from past orders, still passing all safety checks.
- Mobile friendly, polished, with a distinctive food-app look.

## Phase 4: Evals

- `npm run eval`: runs all 40 intents (minimum 25) end to end: create a user through `/api/eval/token`, drive the real Genie agent, simulate the user's "yes" only when a preview is shown.
- Grade from database state and tool logs, not from what the model claims. Check every `expect` field.
- Report task success, constraint violations, average tool calls, p50 and p95 latency, token usage and cost. Write `evals/results.json` and a README table.
- Throttle to the free-tier limit, retry on 429, and resume after interruption. Count rate-limit failures separately; never drop them silently.
- Add a separate adversarial suite: direct MCP calls for allergen, diet, budget, expired, reused and cross-user confirmation ids, injected restaurants, and closed restaurants.
- Record each real failure in `evals/FAILURES.md`: what happened, root cause, fix, before and after numbers.

## Phase 5: Ship

- Deploy to Vercel and Neon; smoke test the live URL, including the eval token and `/mcp`.
- `README.md`: live URL, setup, env vars (`.env.example`), how to get a test token (curl), how to connect MCP Inspector, Cursor and Claude Desktop, eval results, known limits.
- `ARCHITECTURE.md`: diagram, data model, confirmation flow sequence, guardrail table (rule, where enforced, which test), how the agent decides to ask or act, trade-offs.
- GitHub Actions running lint, type check and tests.

## Bonus (only after everything above works on the live URL)

- Voice in and out with the browser Web Speech API
- Hinglish
- Group order: a share link where friends add items to the host's cart, checked against the strictest diet and union of allergens of everyone; only the host can place it
- Suggestions by time of day

## Definition of done

All mandatory items work on the deployed URL, all tests pass, the eval numbers are real and reproducible, and I can explain every safety rule by pointing to one function and one test.
