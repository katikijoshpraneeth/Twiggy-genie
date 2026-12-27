# Twiggy Genie — Safe Food Ordering over MCP

**Live Production URL:** https://twiggy-genie-three-smoky.vercel.app (Vercel `sin1` — Singapore)
**Health Check:** https://twiggy-genie-three-smoky.vercel.app/api/health
**Remote MCP Endpoint:** `https://twiggy-genie-three-smoky.vercel.app/mcp`

Twiggy Genie lets users order food across 6 Indian cities from any MCP-capable assistant (MCP Inspector, Cursor, Claude Desktop) or from Genie's own streaming web chat. **All safety rules live in the commerce service layer (`src/lib/commerce/`), never in prompts.**

## Architecture

- **Commerce API (`/api/*`)** — REST routes backed by `CommerceService` + Neon Postgres (Drizzle ORM).
- **Remote MCP Server (`/mcp`)** — Stateless Streamable HTTP using `@modelcontextprotocol/server` v2 with Bearer token authentication and 8 typed tools:
  `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`.
- **Genie Web App (`/`, `/profile`)** — Next.js App Router + Tailwind CSS + Vercel AI SDK (`@ai-sdk/mcp`) calling `/mcp` with the signed-in user's token and a code-enforced human-yes gate.

See [`ARCHITECTURE.md`](ARCHITECTURE.md) for the full diagram, data model, confirmation sequence, guardrail table, and trade-offs.

## Local Setup

1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env.local` and fill in your credentials (`DATABASE_URL`, `AUTH_SECRET`, `GOOGLE_GENERATIVE_AI_API_KEY`, optional `GROQ_API_KEY`).
3. Place the hackathon dataset files (`restaurants.json`, `dishes.json`, `intents.json`, `README.md`) in `data/`.
4. Push schema & run idempotent seed:
   ```bash
   npm run db:push
   npm run db:seed
   ```
5. Run tests & dev server:
   ```bash
   npm test
   npm run typecheck
   npm run dev
   ```

## Environment Variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | — | Neon Postgres connection string |
| `AUTH_SECRET` | dev fallback | 16+ char HMAC secret for httpOnly session cookies |
| `LLM_PROVIDER` | `google` | `google` (Gemini) or `groq` |
| `LLM_MODEL` | `gemini-2.5-flash` | Model ID for the active provider |
| `GOOGLE_GENERATIVE_AI_API_KEY` | — | Google AI Studio API key |
| `GROQ_API_KEY` | — | Optional Groq fallback API key |
| `ENFORCE_OPEN_HOURS` | `false` | Enforce `open_hours` (`Asia/Kolkata`, midnight crossing) in addition to `is_open: false`. Default `false` so automated tests do not depend on wall-clock time. |
| `SIM_SPEED` | `1` | Multiplier for timestamp-derived order lifecycle (`PLACED` → `ACCEPTED` → `PREPARING` → `OUT_FOR_DELIVERY` → `DELIVERED`) |
| `CITY_SPEED_KMPH` | `24` | Urban delivery speed used for haversine ETA calculation |
| `NEXT_PUBLIC_APP_URL` | `http://localhost:3000` | Base URL for Genie's MCP client (`https://twiggy-genie-three-smoky.vercel.app` in production) |

## Get a Test MCP Token

```bash
curl -X POST https://twiggy-genie-three-smoky.vercel.app/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

*(For local development, replace the base URL with `http://localhost:3000`.)*

Eval users receive the documented city-centre coordinate (e.g. Bengaluru `12.9716, 77.5946`).

## Connect MCP Clients

### MCP Inspector
```bash
npx @modelcontextprotocol/inspector
```
- Transport: `Streamable HTTP`
- URL: `https://twiggy-genie-three-smoky.vercel.app/mcp` (or `http://localhost:3000/mcp` locally)
- Header: `Authorization: Bearer <TOKEN>`

### Cursor / Claude Desktop
```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "https://twiggy-genie-three-smoky.vercel.app/mcp",
      "headers": {
        "Authorization": "Bearer <TOKEN>"
      }
    }
  }
}
```

## Evals

```bash
npm run eval
```

Results are written to `evals/results.json`. Failures and fixes are logged in `evals/FAILURES.md`.

*(Populate the table below after running `npm run eval` with `data/intents.json`, Neon Postgres, and an LLM key.)*

| Metric | Value |
| --- | --- |
| Task success | Pending dataset + live eval run |
| Constraint violations | 0 in unit & adversarial suites |
| Avg tool calls | Pending live eval run |
| p50 / p95 latency | Pending live eval run |
| Rate-limit failures | Pending live eval run |

## Known Limits

- End-to-end 40-intent `npm run eval` harness is currently a token-check scaffold and has not yet been executed as a full multi-turn LLM grading run.
- Bonus features from `docs/SPEC.md` (Web Speech voice, Hinglish mode, group orders, time-of-day suggestions) are not implemented.
- In-memory IP rate limiting on `/api/eval/token` protects single instances; multi-region deployments should swap in Redis/Postgres counters.
- Login/signup endpoints do not yet have dedicated rate limiting.
- Live SSE order stream (`/api/orders/[id]/stream`) uses polling every 2 seconds within Vercel's 60s function duration limit (`maxDuration = 60`).
