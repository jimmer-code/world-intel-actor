import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { pathToFileURL } from 'node:url';
import { WorldDataClient } from './client.ts';
import { executeOperation } from './service.ts';
import {
  OPERATIONS,
  OPERATION_TO_PPE_EVENT,
  PPE_EVENT_PRICES_USD,
  UpstreamError,
  ValidationError,
  type BillableOperationEventName,
  type OperationName,
  type OperationResult,
  type PpeBillingRecord,
} from './types.ts';

export interface ApifyActorRuntime {
  init(): Promise<void>;
  getInput(): Promise<unknown>;
  charge(params: { eventName: BillableOperationEventName; count?: number }): Promise<unknown>;
  pushData(item: unknown): Promise<void>;
  exit(exitCode?: number): Promise<void>;
}

export interface ChargeLedgerEntry extends PpeBillingRecord {
  operation: OperationName;
  source: 'batch' | 'standby_rest' | 'standby_mcp';
  timestamp: string;
}

export interface RunApifyActorOptions {
  mode?: 'auto' | 'batch' | 'standby';
  input?: unknown;
  simulate?: boolean;
  fixtureMode?: boolean;
  runtime?: ApifyActorRuntime;
  client?: WorldDataClient;
  now?: () => Date;
  port?: number;
  host?: string;
  env?: NodeJS.ProcessEnv;
}

export interface ApifyBatchRunResult {
  mode: 'batch';
  simulated: boolean;
  operation: OperationName;
  chargeLimitReached: boolean;
  ppeBilling: PpeBillingRecord | null;
  record: (OperationResult & { ppeBilling: PpeBillingRecord }) | null;
  ledger: ChargeLedgerEntry[];
}

export interface ApifyStandbyRunResult {
  mode: 'standby';
  simulated: boolean;
  host: string;
  port: number;
  server: Server;
  ledger: ChargeLedgerEntry[];
  getTotals(): { counts: Record<BillableOperationEventName, number>; totalChargedUsd: number };
  close(): Promise<void>;
}

export type RunApifyActorResult = ApifyBatchRunResult | ApifyStandbyRunResult;

const JSON_MAX_BODY_BYTES = 64 * 1024;
const OPERATION_SET = new Set<string>(OPERATIONS);
const SERVICE_NAME = 'global-macro-brief-intel';
const SERVICE_VERSION = '0.1.0';

function roundUsd(amount: number): number {
  return Math.round(amount * 1_000_000) / 1_000_000;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isOperationName(value: string): value is OperationName {
  return OPERATION_SET.has(value);
}

function parseRequestUrl(rawUrl: string | undefined, hostHeader?: string | undefined): URL | null {
  try {
    const candidate = rawUrl ?? '/';
    if (candidate.startsWith('//')) return null;
    const baseHost = typeof hostHeader === 'string' && /^[a-zA-Z0-9.:[\]-]+$/.test(hostHeader.trim())
      ? hostHeader.trim()
      : 'localhost';
    return new URL(candidate, `http://${baseHost}`);
  } catch {
    return null;
  }
}

export function resolveStandbyPort(env: NodeJS.ProcessEnv, explicitPort?: number): number {
  if (explicitPort !== undefined) return explicitPort;
  const raw = env['ACTOR_WEB_SERVER_PORT'] || env['APIFY_ACTOR_STANDBY_PORT'] || env['PORT'];
  if (raw !== undefined && raw !== '') {
    const parsed = Number(raw);
    if (Number.isInteger(parsed) && parsed >= 0 && parsed <= 65535) {
      return parsed;
    }
  }
  return 4380;
}

const playgroundFiles = new Map<string, readonly [string, string]>([
  ['/playground', ['index.html', 'text/html']],
  ['/playground/app.js', ['app.js', 'text/javascript']],
  ['/playground/views.js', ['views.js', 'text/javascript']],
  ['/playground/style.css', ['style.css', 'text/css']],
  ['/playground/land.svg', ['land.svg', 'image/svg+xml']],
] as const);

const auditOption = { type: 'boolean', default: false, description: 'Include source freshness and completeness checks.' };
const MCP_TOOLS = [
  {
    name: 'get_global_brief',
    description:
      'Fetch the latest or archived structured global macro & geopolitics edition (4x/day: 08:00/12:00/16:00/21:00 UTC+8). Returns executive summary ("five big things"), cross-edition deltas, geo-tagged stories with source URLs, active threads, all 28 IMF PortWatch maritime chokepoints, and quakes. PPE: $0.003/call.',
    inputSchema: {
      type: 'object',
      properties: {
        includeAudit: auditOption,
        compareTo: { type: 'string', pattern: '^(previous|[0-9]{4}-[0-9]{2}-[0-9]{2}-[0-9]{2})$', description: 'Compare full editions against previous or an earlier edition ID. One brief event.' },
        editionId: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}-\\d{2}$', description: 'Optional edition ID (e.g. 2026-12-25-21). Omit for latest.' },
        category: { type: 'string', enum: ['economy', 'tech', 'politics', 'conflict', 'disaster'] },
        region: { type: 'string', description: 'Optional region (asia, americas, europe, mideast, africa), ISO-3 code, or country name.' },
        limit: { type: 'integer', minimum: 1, maximum: 100, default: 28 },
      },
    },
  },
  {
    name: 'get_macro_calendar',
    description:
      'Fetch live normalized global economic data releases with forecast, previous, actual, revised, surprise, and UTC release timestamps. Filter by country (US, CN, EU, JP, etc.), impact (high/medium/low), and upcomingOnly. PPE: $0.002/call.',
    inputSchema: {
      type: 'object',
      properties: {
        includeAudit: auditOption,
        country: { type: 'string', description: 'ISO-2/ISO-3 country code (e.g. US, CN, EU, JP).' },
        impact: { type: 'string', enum: ['high', 'medium', 'low'] },
        upcomingOnly: { type: 'boolean', default: false },
      },
    },
  },
  {
    name: 'get_earnings_calendar',
    description:
      'Fetch live normalized corporate earnings releases with ticker, company, release time (UTC/BJT), EPS forecast/actual, and surprise. Filter by ticker/symbol and upcomingOnly. PPE: $0.002/call.',
    inputSchema: {
      type: 'object',
      properties: {
        includeAudit: auditOption,
        ticker: { type: 'string', description: 'Stock ticker symbol (e.g. NVDA, AAPL, MSFT).' },
        symbol: { type: 'string', description: 'Alias for ticker.' },
        upcomingOnly: { type: 'boolean', default: false },
      },
    },
  },
  {
    name: 'get_market_pulse',
    description:
      'Fetch live CN/US equity session status and indices merged with global indices, FX pairs (EUR/USD, USD/JPY, USD/CNY, DXY), commodities/futures (Brent, WTI, gold, silver), and crypto. PPE: $0.002/call.',
    inputSchema: {
      type: 'object',
      properties: {
        includeAudit: auditOption,
        includeSpark: { type: 'boolean', default: false, description: 'Include intraday sparkline arrays for CN/US indices.' },
        includeSeries: { type: 'boolean', default: false, description: 'Include A-share unusual-flow time series.' },
      },
    },
  },
  {
    name: 'search_world_events',
    description:
      'Search across the last N archived editions (default 4, max 20) for keywords, tickers, regions, or maritime chokepoints (supports English/Chinese aliases for common terms like chips, Taiwan, tariff, Fed, oil, Red Sea). Returns deduplicated chronologically ordered hits with edition provenance and matchedChokepoints. PPE: $0.004/call.',
    inputSchema: {
      type: 'object',
      required: ['query'],
      properties: {
        includeAudit: auditOption,
        query: { type: 'string', minLength: 1, maxLength: 160 },
        lookbackEditions: { type: 'integer', minimum: 1, maximum: 20, default: 4 },
        region: { type: 'string', description: 'Optional region, ISO-3 code, or country name filter.' },
        limit: { type: 'integer', minimum: 1, maximum: 100, default: 30 },
      },
    },
  },
];

const LLMS_TXT = `# Global Macro Brief Intel (${SERVICE_NAME})

> Structured 4x/day global macro, geopolitics, 28 IMF PortWatch maritime chokepoints, live economic/earnings calendars, and CN/US/global market pulse API & MCP server.

## Endpoints

- \`GET /\` — JSON API discovery metadata (also serves Apify Standby readiness probe)
- \`GET /playground\` — Interactive console. Set includeAudit=true on any operation or compareTo=previous on get_global_brief.
- \`GET /healthz\` — Health status
- \`GET /llms.txt\` — Agent discovery document (this file)
- \`POST /mcp\` — Streamable HTTP MCP JSON-RPC 2.0 (\`initialize\`, \`tools/list\`, \`tools/call\`)
- \`GET|POST /v1/get_global_brief\` — Latest/archived edition brief + 28 chokepoints ($0.003 list / $0.0021 Gold)
- \`GET|POST /v1/get_macro_calendar\` — Live economic calendar ($0.002 list / $0.0014 Gold)
- \`GET|POST /v1/get_earnings_calendar\` — Live earnings calendar ($0.002 list / $0.0014 Gold)
- \`GET|POST /v1/get_market_pulse\` — Live CN/US/global market pulse ($0.002 list / $0.0014 Gold)
- \`GET|POST /v1/search_world_events\` — Multi-edition deduplicated search ($0.004 list / $0.0028 Gold)

## Pay-Per-Event Pricing (Apify)

- \`apify-actor-start\`: $0.00005/GB (platform startup event)
- \`global-brief-fetch\`: $0.003 (Gold tier -30%: $0.0021)
- \`macro-calendar-fetch\`: $0.002 (Gold tier -30%: $0.0014)
- \`earnings-calendar-fetch\`: $0.002 (Gold tier -30%: $0.0014)
- \`market-pulse-fetch\`: $0.002 (Gold tier -30%: $0.0014)
- \`world-events-search\`: $0.004 (Gold tier -30%: $0.0028)

## Freshness

4x daily editions (08:00/12:00/16:00/21:00 UTC+8) plus live-refreshed economic/earnings calendars and market pulse; IMF PortWatch chokepoints include per-chokepoint asof and lagDays.
`;

function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  extraHeaders: Record<string, string> = {},
): void {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    ...extraHeaders,
  });
  res.end(JSON.stringify(body));
}

function sendText(
  res: ServerResponse,
  status: number,
  contentType: string,
  body: string,
  extraHeaders: Record<string, string> = {},
): void {
  res.writeHead(status, {
    'content-type': contentType,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    ...extraHeaders,
  });
  res.end(body);
}

function readJsonBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let failed = false;
    req.on('data', (chunk: Buffer) => {
      if (failed) return;
      total += chunk.length;
      if (total > JSON_MAX_BODY_BYTES) {
        failed = true;
        req.resume();
        reject(new Error('payload_too_large'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (failed) return;
      if (total === 0) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks, total).toString('utf8')) as unknown);
      } catch {
        reject(new Error('invalid_json'));
      }
    });
    req.on('error', err => reject(err));
  });
}

function createSimulatedRuntime(input: unknown): ApifyActorRuntime {
  return {
    async init() {},
    async getInput() {
      return input;
    },
    async charge() {
      return { chargedCount: 1, eventChargeLimitReached: false };
    },
    async pushData() {},
    async exit() {},
  };
}

async function loadApifyRuntimeOrThrow(): Promise<ApifyActorRuntime> {
  const modName = 'apify';
  let mod: {
    Actor?: {
      init(): Promise<void>;
      getInput(): Promise<unknown>;
      charge(params: { eventName: string; count?: number }): Promise<unknown>;
      pushData(item: unknown): Promise<void>;
      exit(exitCode?: number): Promise<void>;
    };
  };
  try {
    mod = (await import(modName)) as typeof mod;
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(
      `Failed to load 'apify' SDK (${detail}). Set APIFY_SIMULATE=1 or pass simulate: true for local simulation.`,
    );
  }
  if (!mod.Actor) {
    throw new Error(
      "Loaded 'apify' module does not export Actor. Set APIFY_SIMULATE=1 or pass simulate: true for local simulation.",
    );
  }
  const Actor = mod.Actor;
  return {
    init: () => Actor.init(),
    getInput: () => Actor.getInput(),
    charge: params => Actor.charge(params),
    pushData: item => Actor.pushData(item),
    exit: exitCode => Actor.exit(exitCode),
  };
}

/**
 * Charges one PPE operation event.
 *
 * CRITICAL: Apify returns `{ chargedCount: 0, eventChargeLimitReached: false }`
 * during unpriced/test runs. Only `eventChargeLimitReached === true` indicates
 * budget exhaustion. Never manually charge `apify-actor-start` (platform-billed).
 */
export async function chargeOperationEvent(
  runtime: ApifyActorRuntime,
  operation: OperationName,
  ledger: ChargeLedgerEntry[],
  source: ChargeLedgerEntry['source'],
  now: () => Date,
): Promise<{ billing: PpeBillingRecord; blockedByBudget: boolean }> {
  const eventName = OPERATION_TO_PPE_EVENT[operation];
  const listPriceUsd = PPE_EVENT_PRICES_USD[eventName];
  const chargeRes = (await runtime.charge({ eventName, count: 1 })) as
    | { chargedCount?: number; eventChargeLimitReached?: boolean }
    | null
    | undefined;

  const limitReached = chargeRes?.eventChargeLimitReached === true;
  const rawChargedCount =
    typeof chargeRes?.chargedCount === 'number' && Number.isFinite(chargeRes.chargedCount)
      ? Math.max(0, Math.floor(chargeRes.chargedCount))
      : limitReached
        ? 0
        : 1;

  const unpricedOrTestRun = rawChargedCount === 0 && !limitReached;
  const chargedUsd = roundUsd(listPriceUsd * rawChargedCount);
  const billing: PpeBillingRecord = {
    eventName,
    listPriceUsd,
    chargedCount: rawChargedCount,
    chargedUsd,
    limitReached,
    unpricedOrTestRun,
  };

  ledger.push({
    ...billing,
    operation,
    source,
    timestamp: now().toISOString(),
  });

  // Only treat budget as exhausted when Apify explicitly sets eventChargeLimitReached === true
  // and did not charge for this call.
  const blockedByBudget = limitReached && rawChargedCount === 0;
  return { billing, blockedByBudget };
}

function emptyCounts(): Record<BillableOperationEventName, number> {
  return {
    'global-brief-fetch': 0,
    'macro-calendar-fetch': 0,
    'earnings-calendar-fetch': 0,
    'market-pulse-fetch': 0,
    'world-events-search': 0,
  };
}

function summarizeLedger(ledger: readonly ChargeLedgerEntry[]): {
  counts: Record<BillableOperationEventName, number>;
  totalChargedUsd: number;
} {
  const counts = emptyCounts();
  let total = 0;
  for (const entry of ledger) {
    counts[entry.eventName] += entry.chargedCount;
    total += entry.chargedUsd;
  }
  return { counts, totalChargedUsd: roundUsd(total) };
}

function billingHeaders(billing: PpeBillingRecord): Record<string, string> {
  return {
    'X-PPE-Event': billing.eventName,
    'X-PPE-List-Price-Usd': billing.listPriceUsd.toFixed(4),
    'X-PPE-Charged-Count': String(billing.chargedCount),
    'X-PPE-Charged-Usd': billing.chargedUsd.toFixed(4),
  };
}

function queryParamsToRecord(url: URL): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of url.searchParams.entries()) {
    out[k] = v;
  }
  return out;
}

export function resolveOperationFromInput(rawInput: unknown): {
  operation: OperationName;
  params: Record<string, unknown>;
} {
  const obj = isPlainObject(rawInput) ? rawInput : {};
  const rawOp = typeof obj['operation'] === 'string' ? obj['operation'].trim() : 'get_global_brief';
  const opCandidate = rawOp === '' ? 'get_global_brief' : rawOp;
  if (!isOperationName(opCandidate)) {
    throw new ValidationError(
      `Unknown operation '${opCandidate}'. Expected one of: ${OPERATIONS.join(', ')}.`,
      'operation',
    );
  }
  const params: Record<string, unknown> = { ...obj };
  delete params['operation'];
  return { operation: opCandidate, params };
}

export async function runApifyActor(options: RunApifyActorOptions = {}): Promise<RunApifyActorResult> {
  const env = options.env ?? process.env;
  const now = options.now ?? (() => new Date());
  const forceSimulate = options.simulate ?? env['APIFY_SIMULATE'] === '1';
  const client = options.client ?? new WorldDataClient();

  let runtime: ApifyActorRuntime;
  let simulated = false;

  if (options.runtime) {
    runtime = options.runtime;
    simulated = forceSimulate;
  } else if (forceSimulate) {
    runtime = createSimulatedRuntime(options.input);
    simulated = true;
  } else {
    runtime = await loadApifyRuntimeOrThrow();
  }

  await runtime.init();

  const resolvedMode =
    options.mode && options.mode !== 'auto'
      ? options.mode
      : env['APIFY_META_ORIGIN'] === 'STANDBY'
        ? 'standby'
        : 'batch';

  const ledger: ChargeLedgerEntry[] = [];

  if (resolvedMode === 'standby') {
    const host = options.host ?? (simulated ? '127.0.0.1' : '0.0.0.0');
    const port = resolveStandbyPort(env, options.port);

    const server = createServer((req, res) => {
      void (async () => {
        try {
          const method = (req.method ?? 'GET').toUpperCase();
          const url = parseRequestUrl(req.url, req.headers.host);
          if (!url) {
            sendJson(res, 400, { error: 'invalid_url', message: 'Malformed request URL' });
            return;
          }

          if (method === 'GET' && url.pathname === '/') {
            sendJson(res, 200, {
              ok: true,
              service: SERVICE_NAME,
              title: 'Global Macro Brief Intel',
              version: SERVICE_VERSION,
              mode: 'standby',
              simulated,
              upstream: 'https://world.acity.me/data/',
              operations: MCP_TOOLS.map(tool => ({
                name: tool.name,
                restEndpoint: `/v1/${tool.name}`,
                ppeEvent: OPERATION_TO_PPE_EVENT[tool.name as OperationName],
                priceUsd: PPE_EVENT_PRICES_USD[OPERATION_TO_PPE_EVENT[tool.name as OperationName]],
              })),
              endpoints: {
                discovery: '/',
                health: '/healthz',
                playground: '/playground',
                llms: '/llms.txt',
                mcp: '/mcp',
                rest: OPERATIONS.map(op => `/v1/${op}`),
              },
              ppeEvents: PPE_EVENT_PRICES_USD,
            });
            return;
          }

          const asset = playgroundFiles.get(url.pathname);
          if (method === 'GET' && asset) {
            const [filename, mime] = asset;
            let body = await readFile(new URL('./playground/' + filename, import.meta.url), 'utf8');
            if (filename === 'index.html' && simulated && options.fixtureMode) {
              body = body.replace('data-mode="standby"', 'data-mode="fixtures"');
            }
            sendText(res, 200, mime + '; charset=utf-8', body, {
              'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
            });
            return;
          }

          if (method === 'GET' && (url.pathname === '/healthz' || url.pathname === '/v1/healthz')) {
            sendJson(res, 200, {
              ok: true,
              service: SERVICE_NAME,
              version: SERVICE_VERSION,
              mode: 'standby',
              simulated,
            });
            return;
          }

          if (method === 'GET' && url.pathname === '/llms.txt') {
            sendText(res, 200, 'text/plain; charset=utf-8', LLMS_TXT);
            return;
          }

          // REST endpoints: GET/POST /v1/<operation>
          if (url.pathname.startsWith('/v1/') && (method === 'GET' || method === 'POST')) {
            const opName = url.pathname.slice('/v1/'.length);
            if (!isOperationName(opName)) {
              sendJson(res, 404, { error: 'not_found', message: `Unknown operation endpoint: ${url.pathname}` });
              return;
            }
            let params: Record<string, unknown>;
            if (method === 'GET') {
              params = queryParamsToRecord(url);
            } else {
              const rawBody = await readJsonBody(req);
              if (!isPlainObject(rawBody)) {
                sendJson(res, 400, { error: 'validation_error', message: 'Request body must be a JSON object.' });
                return;
              }
              params = { ...queryParamsToRecord(url), ...rawBody };
            }
            const result = await executeOperation(client, opName, params, now);
            const { billing, blockedByBudget } = await chargeOperationEvent(
              runtime,
              opName,
              ledger,
              'standby_rest',
              now,
            );
            if (blockedByBudget) {
              sendJson(res, 402, {
                error: 'charge_limit_reached',
                message: 'Apify pay-per-event charge limit reached.',
              });
              return;
            }
            sendJson(res, 200, { ...result, ppeBilling: billing }, billingHeaders(billing));
            return;
          }

          if (url.pathname === '/mcp') {
            if (method === 'GET' || method === 'DELETE') {
              sendJson(
                res,
                405,
                { error: 'method_not_allowed', message: 'Use POST /mcp for stateless Streamable HTTP JSON-RPC 2.0.' },
                { Allow: 'POST' },
              );
              return;
            }
            if (method !== 'POST') {
              sendJson(res, 405, { error: 'method_not_allowed' }, { Allow: 'POST' });
              return;
            }

            const payload = await readJsonBody(req);
            if (!isPlainObject(payload) || payload['jsonrpc'] !== '2.0' || typeof payload['method'] !== 'string') {
              sendJson(res, 400, {
                jsonrpc: '2.0',
                id: null,
                error: { code: -32600, message: 'Invalid JSON-RPC 2.0 request' },
              });
              return;
            }
            const id =
              typeof payload['id'] === 'string' || typeof payload['id'] === 'number' || payload['id'] === null
                ? payload['id']
                : null;
            const rpcMethod = payload['method'];

            if (rpcMethod === 'initialize') {
              sendJson(res, 200, {
                jsonrpc: '2.0',
                id,
                result: {
                  protocolVersion: '2025-03-26',
                  capabilities: { tools: {} },
                  serverInfo: { name: SERVICE_NAME, version: SERVICE_VERSION },
                },
              });
              return;
            }

            if (rpcMethod === 'notifications/initialized') {
              res.writeHead(204);
              res.end();
              return;
            }

            if (rpcMethod === 'ping') {
              sendJson(res, 200, { jsonrpc: '2.0', id, result: {} });
              return;
            }

            if (rpcMethod === 'tools/list') {
              sendJson(res, 200, {
                jsonrpc: '2.0',
                id,
                result: { tools: MCP_TOOLS },
              });
              return;
            }

            if (rpcMethod === 'tools/call') {
              const params = isPlainObject(payload['params']) ? payload['params'] : null;
              const toolName = typeof params?.['name'] === 'string' ? params['name'] : '';
              const rawArgs = params?.['arguments'] === undefined ? {} : params['arguments'];

              if (!isOperationName(toolName)) {
                sendJson(res, 400, {
                  jsonrpc: '2.0',
                  id,
                  error: { code: -32602, message: `Unknown tool: ${toolName || '(empty)'}` },
                });
                return;
              }
              if (!isPlainObject(rawArgs)) {
                sendJson(res, 400, {
                  jsonrpc: '2.0',
                  id,
                  error: { code: -32602, message: 'Tool arguments must be a JSON object' },
                });
                return;
              }

              let result: OperationResult;
              try {
                result = await executeOperation(client, toolName, rawArgs, now);
              } catch (err) {
                if (err instanceof ValidationError) {
                  sendJson(res, 400, {
                    jsonrpc: '2.0',
                    id,
                    error: { code: -32602, message: err.message, data: err.toJSON() },
                  });
                  return;
                }
                if (err instanceof UpstreamError) {
                  sendJson(res, 502, {
                    jsonrpc: '2.0',
                    id,
                    error: { code: -32000, message: err.message, data: err.toJSON() },
                  });
                  return;
                }
                throw err;
              }

              const { billing, blockedByBudget } = await chargeOperationEvent(
                runtime,
                toolName,
                ledger,
                'standby_mcp',
                now,
              );
              if (blockedByBudget) {
                sendJson(res, 402, {
                  jsonrpc: '2.0',
                  id,
                  error: { code: -32002, message: 'Apify pay-per-event charge limit reached.' },
                });
                return;
              }

              const output = { ...result, ppeBilling: billing };
              sendJson(
                res,
                200,
                {
                  jsonrpc: '2.0',
                  id,
                  result: {
                    content: [{ type: 'text', text: JSON.stringify(output) }],
                    structuredContent: output,
                    isError: false,
                  },
                },
                billingHeaders(billing),
              );
              return;
            }

            sendJson(res, 404, {
              jsonrpc: '2.0',
              id,
              error: { code: -32601, message: `Method not found: ${rpcMethod}` },
            });
            return;
          }

          sendJson(res, 404, { error: 'not_found', message: `No route for ${method} ${url.pathname}` });
        } catch (err) {
          if (res.headersSent) return;
          if (err instanceof ValidationError) {
            sendJson(res, 400, err.toJSON());
          } else if (err instanceof UpstreamError) {
            sendJson(res, 502, err.toJSON());
          } else if (err instanceof Error && err.message === 'payload_too_large') {
            sendJson(res, 413, { error: 'payload_too_large' });
          } else if (err instanceof Error && err.message === 'invalid_json') {
            sendJson(res, 400, { error: 'invalid_json' });
          } else {
            sendJson(res, 500, { error: 'internal_error' });
          }
        }
      })();
    });

    await new Promise<void>((resolveListen, rejectListen) => {
      server.once('error', rejectListen);
      server.listen(port, host, () => {
        server.off('error', rejectListen);
        resolveListen();
      });
    });

    const addr = server.address();
    const actualPort = typeof addr === 'object' && addr ? addr.port : port;

    return {
      mode: 'standby',
      simulated,
      host,
      port: actualPort,
      server,
      ledger,
      getTotals: () => summarizeLedger(ledger),
      async close() {
        await new Promise<void>((resolveClose, rejectClose) => {
          server.close(err => (err ? rejectClose(err) : resolveClose()));
        });
        await runtime.exit(0);
      },
    };
  }

  // Batch / single Actor run mode
  const rawInput = options.input !== undefined ? options.input : await runtime.getInput();
  const { operation, params } = resolveOperationFromInput(rawInput);

  const result = await executeOperation(client, operation, params, now);
  const { billing, blockedByBudget } = await chargeOperationEvent(runtime, operation, ledger, 'batch', now);

  if (blockedByBudget) {
    await runtime.exit(0);
    return {
      mode: 'batch',
      simulated,
      operation,
      chargeLimitReached: true,
      ppeBilling: billing,
      record: null,
      ledger,
    };
  }

  const record = { ...result, ppeBilling: billing };
  await runtime.pushData(record);
  await runtime.exit(0);

  return {
    mode: 'batch',
    simulated,
    operation,
    chargeLimitReached: billing.limitReached,
    ppeBilling: billing,
    record,
    ledger,
  };
}

function isMainModule(metaUrl: string): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  return metaUrl === pathToFileURL(entry).href;
}

if (isMainModule(import.meta.url)) {
  runApifyActor()
    .then(res => {
      if (res.mode === 'standby') {
        console.log(
          `${SERVICE_NAME} Standby MCP listening on http://${res.host}:${res.port} (simulated=${res.simulated})`,
        );
        const shutdown = () => {
          void res.close().then(() => process.exit(0));
        };
        process.on('SIGINT', shutdown);
        process.on('SIGTERM', shutdown);
      } else {
        console.log(
          JSON.stringify({
            mode: res.mode,
            simulated: res.simulated,
            operation: res.operation,
            chargeLimitReached: res.chargeLimitReached,
            resultCount: res.record?.resultCount ?? 0,
            ppeBilling: res.ppeBilling,
          }),
        );
      }
    })
    .catch(err => {
      console.error('Actor run failed:', err instanceof Error ? err.message : String(err));
      process.exit(1);
    });
}
