# Global Macro Brief Intel (`world-intel-actor`)

> **Structured 4×/day global macro, geopolitics, 28 maritime chokepoints, live economic/earnings calendars, and CN/US/global market pulse API & MCP Server** powered by [world.acity.me](https://world.acity.me).

Built for **quant researchers, macro traders, risk teams, and AI agent builders** who need clean, timestamped, source-attributed global event intelligence over **Apify Pay-Per-Event (PPE)** batch runs, **Streamable HTTP MCP**, or **REST JSON**.

- **Apify Actor Slug:** `global-macro-brief-intel` (`usesStandbyMode: true`)
- **MCP Registry ID:** `io.github.jimmer-code/world-intel-actor`
- **Standby MCP Endpoint:** `https://jimmer-intel--global-macro-brief-intel.apify.actor/mcp`
- **Runtime:** Node.js `>= 24.0.0`, native TypeScript stripping, **zero third-party runtime dependencies** (`apify@^3.4.0` is installed at Docker build time).

## Why Use Global Macro Brief Intel?

- **4× Daily Global Briefs (08:00 / 12:00 / 16:00 / 21:00 BJT):** Structured headline, executive summary ("five big things"), cross-edition delta counts (`new`, `developing`, `ongoing`), active multi-edition story threads, geo-coordinates (`lat`, `lng`, `iso3`), `marketReaction`, `watchNext`, and primary source URLs (Reuters, Bloomberg, FT, Wallstreetcn, Yicai, etc.).
- **28 Maritime Chokepoints (IMF PortWatch):** Suez Canal, Strait of Hormuz, Bab el-Mandeb Strait, Taiwan Strait, Malacca Strait, Panama Canal, Kerch Strait, Bosporus Strait, and more with weekly vs. baseline vessel traffic and deviation percentage.
- **Live Macro & Earnings Calendar:** High/medium/low-impact economic releases (`forecast`, `previous`, `actual`, `revised`, `surprise`, UTC `releaseAt`) and corporate earnings schedules (`symbol`, `company`, `session`, `epsForecast`, `epsActual`, `surprisePct`).
- **Live Market Pulse:** Real-time China A-share (`sse`, `szse`, `chinext`, `star50`, `csi300`) and US equity (`spx`, `ndx`, `dji`) session status and indices from `market-live.json`, merged with global indices, FX pairs (`EUR/USD`, `GBP/USD`, `USD/JPY`, `USD/CNY`, `DXY`), commodities/futures (Brent, WTI, gold, silver), and crypto.
- **Bilingual Multi-Edition Search:** Scan up to 20 archived editions with transparent English/Chinese alias expansion (e.g. `chips`, `Taiwan`, `tariff`, `Fed`, `oil`, `Red Sea`), deduplicated across editions with full `seenInEditions` provenance.

## Operations & Pay-Per-Event Pricing

| Operation | MCP Tool / REST Route | PPE Event | Price (USD) |
| --- | --- | --- | --- |
| Batch Actor Startup | *(platform synthetic event)* | `apify-actor-start` | `$0.00005` |
| Latest / Archived Brief | `get_global_brief` / `/v1/get_global_brief` | `global-brief-fetch` | `$0.003` |
| Live Economic Calendar | `get_macro_calendar` / `/v1/get_macro_calendar` | `macro-calendar-fetch` | `$0.002` |
| Live Earnings Calendar | `get_earnings_calendar` / `/v1/get_earnings_calendar` | `earnings-calendar-fetch` | `$0.002` |
| Live Market Pulse | `get_market_pulse` / `/v1/get_market_pulse` | `market-pulse-fetch` | `$0.002` |
| Multi-Edition Search | `search_world_events` / `/v1/search_world_events` | `world-events-search` | `$0.004` |

> `apify-actor-start` is billed automatically by Apify per batch run and is **never** double-charged in Actor code. During unpriced or test runs where Apify returns `{ chargedCount: 0, eventChargeLimitReached: false }`, execution continues normally and returns full results. Only `eventChargeLimitReached === true` stops execution.

## Standby HTTP Endpoints

- `GET /` — JSON API discovery metadata (serves Apify Standby readiness probe)
- `GET /healthz` — Health check
- `GET /llms.txt` — Plain-text agent discovery guide
- `POST /mcp` — Stateless Streamable HTTP MCP JSON-RPC 2.0 (`initialize`, `notifications/initialized`, `ping`, `tools/list`, `tools/call`)
- `GET|POST /v1/<operation>` — Direct REST JSON access to all 5 operations

## MCP Client Configuration

```json
{
  "mcpServers": {
    "world-intel": {
      "url": "https://jimmer-intel--global-macro-brief-intel.apify.actor/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_APIFY_API_TOKEN"
      }
    }
  }
}
```

## Example Inputs

### 1-Click Default Batch Run (`get_global_brief`)

```json
{
  "operation": "get_global_brief",
  "category": "tech",
  "region": "asia",
  "limit": 10
}
```

### Search Semiconductor / Tariff Events Across 8 Editions

```json
{
  "operation": "search_world_events",
  "query": "chips",
  "lookbackEditions": 8,
  "limit": 15
}
```

### Filter High-Impact US / CN Macro Releases

```json
{
  "operation": "get_macro_calendar",
  "country": "CN",
  "impact": "high",
  "upcomingOnly": true
}
```

## Upstream Data Schema Notes

- Edition archive index: `https://world.acity.me/data/index.json` (array newest-first)
- Latest edition: `https://world.acity.me/data/latest.json`
- Archived editions: `https://world.acity.me/data/editions/<YYYY-MM-DD-HH>.json`
- Live economic & earnings calendar: `https://world.acity.me/data/calendar-live.json`
- Live CN/US market pulse: `https://world.acity.me/data/market-live.json`
- Earnings revenue estimates are returned as `null` when omitted by the upstream TradingView feed.

## Local Verification

```bash
npm run typecheck    # tsc --noEmit
npm test             # node --test tests/*.test.ts (unit, PPE edge cases, Standby MCP + REST)
npm run smoke:live   # live smoke test against https://world.acity.me/data/
```

## License

MIT
