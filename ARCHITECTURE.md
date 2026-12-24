# Architecture — Twiggy Genie

## System Diagram

```mermaid
flowchart LR
  User["User Browser"] --> UI["Genie Web App (Next.js App Router)"]
  UI --> ChatAPI["/api/chat (Vercel AI SDK)"]
  ChatAPI --> Gate["Human-Yes Gate (src/lib/genie/human-gate.ts)"]
  Gate --> MCPClient["@ai-sdk/mcp Client"]
  External["MCP Inspector / Cursor / Claude"] --> MCP["/mcp (Stateless Streamable HTTP)"]
  MCPClient -->|"Authorization: Bearer"| MCP
  UI --> REST["/api/* REST Routes"]
  MCP --> Service["CommerceService (src/lib/commerce/service.ts)"]
  REST --> Service
  Service --> Safety["Pure Safety Guards (safety.ts, hours.ts, geo.ts, lifecycle.ts)"]
  Service --> Repo["DrizzleCommerceRepository"]
  Repo --> DB["Neon Postgres"]
```

## Confirmation Flow Sequence

```mermaid
sequenceDiagram
  actor User
  participant Genie as Genie (/api/chat)
  participant Gate as Human-Yes Gate
  participant MCP as /mcp (CommerceService)
  participant DB as Neon Postgres

  User->>Genie: "Order spicy veg under ₹300"
  Genie->>MCP: search_restaurants + add_to_cart + preview_order
  MCP->>DB: Re-check diet/allergens/open/price/city; store hashed confirmation_id (5 min TTL)
  MCP-->>Genie: Preview + confirmation_id (+ requires_high_value_confirmation if > ₹2,000)
  Genie--xGate: place_order blocked in same turn (SAME_TURN_PLACE_BLOCKED)
  Genie-->>User: Show preview summary & ask for confirmation
  User->>Genie: "Yes, confirm" (or Confirm button)
  Gate-->>MCP: Allowed (next turn + exact confirmation_id match)
  MCP->>DB: Atomic txn: consume confirmation_id + create order + clear cart
  MCP-->>User: Order PLACED + live SSE tracking
```

## Guardrail Table

| Rule | Enforced In | Verified By Test |
| --- | --- | --- |
| Diet matrix (`veg`, `jain`, `eggetarian`, `nonveg`) | `src/lib/commerce/safety.ts` (`isDishAllowedForDiet`, `checkDishSafety`) | `tests/commerce-safety.test.ts` → `Diet matrix enforcement` |
| Immutable profile allergens + additive exclusions | `src/lib/commerce/safety.ts` (`mergeAllergens`, `checkDishSafety`) | `tests/commerce-safety.test.ts` → `Allergen protection`, `tests/adversarial.test.ts` |
| Hidden unsafe dish count in search/menu | `src/lib/commerce/service.ts` (`searchRestaurants`, `getMenu`) | `tests/commerce-safety.test.ts` → `Allergen protection` |
| Re-check diet, allergens, open, prices, city on preview & place | `src/lib/commerce/service.ts` (`validateCartAndBuildSnapshot`) | `tests/commerce-safety.test.ts` → `Confirmation token, budget, high-value, and isolation` |
| Random hashed single-use 5-min confirmation bound to cart/user/total/address | `src/lib/commerce/safety.ts` + `drizzle-repository.ts` (`atomicConsumeAndCreateOrder`) | `tests/commerce-safety.test.ts`, `tests/adversarial.test.ts` |
| High-value order (> ₹2,000) requires second confirmation | `src/lib/commerce/safety.ts` + `service.ts` + `human-gate.ts` | `tests/commerce-safety.test.ts`, `tests/human-gate.test.ts`, `tests/adversarial.test.ts` |
| Budget hard cap | `src/lib/commerce/safety.ts` (`checkBudget`) + `service.ts` (`placeOrder`) | `tests/commerce-safety.test.ts`, `tests/adversarial.test.ts` |
| Prompt injection stripping (zero free-text descriptions) | `src/lib/commerce/safety.ts` (`sanitizeText`, `toSafeRestaurant`, `toSafeDish`) | `tests/commerce-safety.test.ts`, `tests/adversarial.test.ts` |
| Closed rule (`is_open: false` + `ENFORCE_OPEN_HOURS` midnight crossing) | `src/lib/commerce/hours.ts` (`checkRestaurantOpen`, `isWithinOpenHours`) | `tests/commerce-safety.test.ts` → `Closed hours & midnight crossing` |
| User isolation (userId strictly from verified token/cookie) | `src/app/mcp/route.ts` + `src/lib/mcp/server.ts` + `service.ts` | `tests/adversarial.test.ts` |
| Human yes in Genie (no preview + place in same turn) | `src/lib/genie/human-gate.ts` (`checkHumanYesGate`) + `src/app/api/chat/route.ts` | `tests/human-gate.test.ts` |
| Order lifecycle & cancel only in `PLACED`/`ACCEPTED` | `src/lib/commerce/lifecycle.ts` (`deriveOrderStatus`, `canCancelOrder`) | `tests/commerce-safety.test.ts` → `Order lifecycle and cancellation` |

## Ask vs Act Policy

- **Act immediately** when the user specifies enough to search (dish, cuisine, spice level, price, ETA, or restaurant name).
- **Ask exactly ONE clarifying question** when the request is ambiguous ("something nice") or references an empty cart ("make it two").
- **Never ask** for fields already in the user profile (`city`, `diet`, `allergens`, `default_budget_rupees`).

## Key Trade-offs

- **Neon WebSocket Pool (`neon-serverless`)** over `neon-http`: supports true multi-statement interactive transactions for atomic single-use confirmation consumption.
- **Timestamp-derived order lifecycle (`SIM_SPEED`)**: avoids background workers or cron jobs on serverless Vercel deployments.
- **`ENFORCE_OPEN_HOURS` defaults to `false`**: ensures automated tests and demos work at any hour while still strictly rejecting `is_open: false` and supporting full `Asia/Kolkata` overnight checks when enabled.
