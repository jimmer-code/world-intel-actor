# Global Macro Brief Intel — Geopolitics, Calendars & MCP

> **Structured 4×/day global macro & geopolitics briefs, 28 IMF PortWatch maritime chokepoints, live economic & corporate earnings calendars, CN/US/global market pulse, and bilingual multi-edition event search — ready for AI agents, quant research, and automated workflows.**

Built for **macro traders, quant researchers, geopolitical risk desks, and AI agent builders** who want typed, timestamped, source-attributed intelligence over **Apify Batch PPE**, **Standby Streamable HTTP MCP**, or **REST JSON** — with zero scraping or brittle HTML parsers.

- **Standby MCP Endpoint:** `https://jimmer-intel--global-macro-brief-intel.apify.actor/mcp`

---

## Why Pay for This Actor?

Instead of maintaining scrapers, normalizing multilingual news feeds, merging disparate macro/earnings calendars, and stitching together maritime traffic monitors, every call returns a **single clean, schema-validated JSON payload** with:

1. **Normalized Multi-Domain Intelligence:** Headline, executive *"five big things"*, cross-edition delta counts (`new`, `developing`, `ongoing`), multi-edition story threads, geo-coordinates (`lat`, `lng`, `iso3`), `marketReaction`, `watchNext`, and attributed primary source links (Reuters, Bloomberg, AP, FT, Wallstreetcn, Yicai, etc.).
2. **Filterable Live Calendars:** Query high/medium/low-impact economic data releases by country and `upcomingOnly`, or filter corporate earnings by stock ticker (`NVDA`, `AAPL`, `MSFT`, etc.) with UTC release timestamps, consensus forecasts, actuals, and surprises.
3. **Bilingual Multi-Edition Search:** Search across up to 20 archived editions with automatic English/Chinese alias expansion (e.g. `chips`, `Taiwan`, `tariff`, `Fed`, `oil`, `Red Sea`), cross-edition deduplication, and `seenInEditions` provenance.
4. **Native MCP & Apify Dataset Delivery:** Plug directly into Claude, Cursor, LangGraph, n8n, or Apify schedules via Streamable HTTP MCP (`POST /mcp`) or REST (`GET|POST /v1/<operation>`).

---

## Tools, Capabilities & Where Chokepoints Are Returned

| MCP Tool / Operation | REST Route | What It Returns |
| :--- | :--- | :--- |
| **`get_global_brief`** | `/v1/get_global_brief` | Latest or archived 4×/day edition: `fiveBigThings`, `editionDelta`, filtered `stories[]`, active `threads[]`, **all 28 IMF PortWatch maritime chokepoints (`chokepoints[]`)**, `quakes[]`, and `fedRates`. |
| **`get_macro_calendar`** | `/v1/get_macro_calendar` | Live global economic releases filtered by `country`, `impact` (`high`/`medium`/`low`), and `upcomingOnly` (`forecast`, `previous`, `actual`, `revised`, `surprise`, UTC `releaseAt`). |
| **`get_earnings_calendar`** | `/v1/get_earnings_calendar` | Live corporate earnings calendar filtered by `ticker`/`symbol` and `upcomingOnly` (`company`, `session`, `epsForecast`, `epsActual`, `surprisePct`, UTC/BJT timestamps). |
| **`get_market_pulse`** | `/v1/get_market_pulse` | Live China A-share (`sse`, `szse`, `chinext`, `star50`, `csi300`) and US equity (`spx`, `ndx`, `dji`) session status & indices merged with global indices, FX (`EUR/USD`, `USD/JPY`, `USD/CNY`, `DXY`), commodities (Brent, WTI, gold, silver), and crypto. |
| **`search_world_events`** | `/v1/search_world_events` | Deduplicated keyword/region/ticker search across up to 20 archived editions with EN/ZH alias expansion, `seenInEditions` history, and **matching maritime chokepoints from the latest edition (`matchedChokepoints[]`)**. |

> **Where are the 28 maritime chokepoints?** Every call to **`get_global_brief`** includes the complete **28-item `chokepoints[]` array** (Suez Canal, Panama Canal, Strait of Hormuz, Bab el-Mandeb, Taiwan Strait, Malacca Strait, Bosporus, Kerch Strait, etc.) with weekly vs. baseline vessel transits, `deviationPct`, tanker/container breakdown, `asof`, and `lagDays`. Searching a chokepoint name in **`search_world_events`** also returns matches in `matchedChokepoints[]`.

---

## Pay-Per-Event Pricing

Apify Store automatically applies plan-level discounts (**Bronze -10%**, **Silver -20%**, **Gold -30%**). The Store sidebar *"from $2.10 / 1,000"* reflects the **Gold-tier (-30%)** rate for the primary event (`global-brief-fetch`); standard Free/Starter accounts are billed at the 100% list price below.

| Operation / MCP Tool | PPE Event | Free / Starter (100%) | Per 1,000 (List) | Gold Tier (-30% / 1,000) |
| :--- | :--- | ---: | ---: | ---: |
| `get_global_brief` *(primary)* | `global-brief-fetch` | `$0.003` | `$3.00` | `$2.10` |
| `get_macro_calendar` | `macro-calendar-fetch` | `$0.002` | `$2.00` | `$1.40` |
| `get_earnings_calendar` | `earnings-calendar-fetch` | `$0.002` | `$2.00` | `$1.40` |
| `get_market_pulse` | `market-pulse-fetch` | `$0.002` | `$2.00` | `$1.40` |
| `search_world_events` | `world-events-search` | `$0.004` | `$4.00` | `$2.80` |
| Batch Actor Startup *(platform)* | `apify-actor-start` | `$0.00005` / GB | — | `$0.00005` / GB |

---

## Data Freshness & Update Timestamps

Every response carries explicit ISO-8601 UTC timestamps so downstream agents can verify freshness programmatically:

- **Global Brief Editions (`get_global_brief`, `search_world_events`):** Published **4× daily** (`08:00`, `12:00`, `16:00`, `21:00` UTC+8). Check top-level `asof`, `edition.id` (`YYYY-MM-DD-HH`), `edition.generated`, and per-story `firstSeen` / `publishedAt`.
- **Maritime Chokepoints (`chokepoints[]` in `get_global_brief`):** Derived from IMF PortWatch daily vessel counts; each chokepoint object reports its exact `asof` date and `lagDays` (typically ~5–6 days official reporting lag).
- **Economic & Earnings Calendars (`get_macro_calendar`, `get_earnings_calendar`):** Live-refreshed track with per-event UTC `releaseAt` and response-level `asof`.
- **Market Pulse (`get_market_pulse`):** Live-refreshed CN/US equity session status & quotes merged with latest global cross-asset snapshots; check response-level `asof`.

---

## Complete Example Input & Real Output

### Example Input (`get_global_brief`)

```json
{
  "operation": "get_global_brief",
  "category": "tech",
  "region": "asia",
  "limit": 1
}
```

### Example Output (Verified Live Response — Trimmed for Readability)

```json
{
  "operation": "get_global_brief",
  "asof": "2026-12-26T00:00:14Z",
  "edition": {
    "id": "2026-12-26-08",
    "editionType": "am",
    "generated": "2026-12-26T00:00:14Z",
    "stats": {
      "headlines": 3416,
      "feeds": 86,
      "stories": 30,
      "deepStories": 12
    }
  },
  "filters": {
    "editionId": null,
    "category": "tech",
    "region": "asia",
    "limit": 1
  },
  "stories": [
    {
      "eventKey": "2026-12-25T13:00:15Z#12",
      "category": "tech",
      "region": "asia",
      "iso3": "CHN",
      "coordinates": { "lat": 39.9, "lng": 116.41 },
      "status": "developing",
      "severity": "major",
      "scores": { "importance": 91.6, "impact": 3.91, "heat": 91.6 },
      "marketReaction": "A-shares closed lower (SSE -0.73%, ChiNext -2.18%, STAR50 -2.25%); turnover RMB 1.23T.",
      "sourceCount": 15,
      "sources": [
        { "name": "Reuters", "title": "Trump to sign bill restricting China's access to AI chips; Beijing threatens retaliation", "publishedAt": "2026-12-25T20:56:06Z" }
      ],
      "firstSeen": "2026-12-25T13:00:15Z",
      "publishedAt": "2026-12-25T20:56:06Z"
    }
  ],
  "chokepoints": [
    {
      "name": "Suez Canal",
      "nameZh": "苏伊士运河",
      "coordinates": { "lat": 30.59334599, "lng": 32.43688221 },
      "week": 43,
      "base": 44.5,
      "deviationPct": -3.37,
      "tanker": 14.3,
      "container": 14.9,
      "asof": "2026-12-20",
      "lagDays": 6
    },
    {
      "name": "Panama Canal",
      "nameZh": "巴拿马运河",
      "coordinates": { "lat": 9.120512367, "lng": -79.76723825 },
      "week": 27.6,
      "base": 27.7,
      "deviationPct": -0.36,
      "tanker": 12.6,
      "container": 8,
      "asof": "2026-12-20",
      "lagDays": 6
    }
  ]
}
```

*(Full `get_global_brief` output returns all 28 objects in `chokepoints[]`, plus `fiveBigThings`, `editionDelta`, `threads`, `quakes`, and `fedRates`.)*

---

## More Example Inputs

### Search Semiconductor / Tariff Events Across 8 Editions

```json
{
  "operation": "search_world_events",
  "query": "chips",
  "lookbackEditions": 8,
  "limit": 15
}
```

### Filter High-Impact Macro Releases

```json
{
  "operation": "get_macro_calendar",
  "country": "US",
  "impact": "high",
  "upcomingOnly": true
}
```

---

## Connecting via MCP (Streamable HTTP)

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

**Standby HTTP Routes:**
- `POST /mcp` — Stateless Streamable HTTP MCP JSON-RPC 2.0 (`initialize`, `tools/list`, `tools/call`)
- `GET|POST /v1/<operation>` — Direct REST JSON access to all 5 operations
- `GET /healthz` & `GET /llms.txt` — Liveness probe and machine-readable agent discovery

---

## Related AI Agent & MCP Tools

| Product | What It Solves | Live Links |
| :--- | :--- | :--- |
| **Brazil Trade Intel** | 2026 Brazil cross-border landed cost (Lei 15.502 Remessa Conforme vs. formal import), 27-UF ICMS/DIFAL, marketplace fee cliffs, CEP routing, MDIC Comex Stat & ANVISA checks | [Web & Docs](https://br.acity.me) · [Glama Router](https://glama.ai/router/sellers/brazil-trade-intel) · [Apify](https://apify.com/jimmer_intel/brazil-trade-intel) · [GitHub](https://github.com/jimmer-code/brazil-trade-intel) |
| **Global Macro Brief Intel** *(this project)* | 4×/day structured global macro & geopolitics briefs, 28 IMF PortWatch maritime chokepoints, live economic/earnings calendars & market pulse | [Apify](https://apify.com/jimmer_intel/global-macro-brief-intel) · [Glama Connector](https://glama.ai/mcp/connectors/io.github.jimmer-code/world-intel-actor) · [GitHub](https://github.com/jimmer-code/world-intel-actor) |
| **OR-Tools Optimizer** | Deterministic Google OR-Tools solvers (CP-SAT & RoutingModel) for 3D Bin Packing, multi-supplier PO split, shift rostering & CVRPTW vehicle routing | [Apify](https://apify.com/jimmer_intel/or-tools-optimizer) · [Glama MCP](https://glama.ai/mcp/servers/jimmer-code/or-tools-optimizer) · [GitHub](https://github.com/jimmer-code/or-tools-optimizer) |

---

## Disclaimer

For informational and research purposes only. Does not constitute investment, trading, or financial advice.
