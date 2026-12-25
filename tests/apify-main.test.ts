import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { runApifyActor, type ApifyActorRuntime } from '../src/apify-main.ts';
import { WorldDataClient } from '../src/client.ts';
import { PPE_EVENT_PRICES_USD } from '../src/types.ts';
import { createFixtureFetch } from './helpers.ts';

const REPO_ROOT = join(import.meta.dirname, '..');

function makeRuntime(opts: {
  input?: unknown;
  chargeResponse?: unknown;
}): {
  runtime: ApifyActorRuntime;
  pushed: unknown[];
  chargedEvents: Array<{ eventName: string; count?: number }>;
  exitCodes: Array<number | undefined>;
} {
  const pushed: unknown[] = [];
  const chargedEvents: Array<{ eventName: string; count?: number }> = [];
  const exitCodes: Array<number | undefined> = [];
  const runtime: ApifyActorRuntime = {
    async init() {},
    async getInput() {
      return opts.input;
    },
    async charge(params) {
      chargedEvents.push(params);
      return opts.chargeResponse ?? { chargedCount: 1, eventChargeLimitReached: false };
    },
    async pushData(item) {
      pushed.push(item);
    },
    async exit(code) {
      exitCodes.push(code);
    },
  };
  return { runtime, pushed, chargedEvents, exitCodes };
}

test('batch mode defaults to get_global_brief and never manually charges apify-actor-start', async () => {
  const { fetchFn } = createFixtureFetch();
  const client = new WorldDataClient({ fetchFn, cacheEnabled: false });
  const { runtime, pushed, chargedEvents, exitCodes } = makeRuntime({ input: {} });

  const res = await runApifyActor({ mode: 'batch', runtime, client });
  assert.equal(res.mode, 'batch');
  assert.equal(res.operation, 'get_global_brief');
  assert.equal(res.chargeLimitReached, false);
  assert.equal(pushed.length, 1);
  assert.deepEqual(exitCodes, [0]);
  assert.deepEqual(chargedEvents, [{ eventName: 'global-brief-fetch', count: 1 }]);
  assert.equal(res.ppeBilling?.chargedUsd, 0.003);
});

test('CRITICAL PPE edge case: chargedCount=0 with eventChargeLimitReached=false does NOT abort', async () => {
  const { fetchFn } = createFixtureFetch();
  const client = new WorldDataClient({ fetchFn, cacheEnabled: false });
  const { runtime, pushed } = makeRuntime({
    input: { operation: 'get_macro_calendar', country: 'CN' },
    chargeResponse: { chargedCount: 0, eventChargeLimitReached: false },
  });

  const res = await runApifyActor({ mode: 'batch', runtime, client });
  assert.equal(res.mode, 'batch');
  assert.equal(res.chargeLimitReached, false);
  assert.equal(pushed.length, 1, 'unpriced/test run must still push full result');
  assert.equal(res.record?.resultCount, 1);
  assert.equal(res.ppeBilling?.unpricedOrTestRun, true);
  assert.equal(res.ppeBilling?.chargedCount, 0);
  assert.equal(res.ppeBilling?.chargedUsd, 0);
  assert.equal(res.ppeBilling?.listPriceUsd, 0.002);
});

test('PPE budget exhaustion: chargedCount=0 with eventChargeLimitReached=true stops without pushing', async () => {
  const { fetchFn } = createFixtureFetch();
  const client = new WorldDataClient({ fetchFn, cacheEnabled: false });
  const { runtime, pushed } = makeRuntime({
    input: { operation: 'get_market_pulse' },
    chargeResponse: { chargedCount: 0, eventChargeLimitReached: true },
  });

  const res = await runApifyActor({ mode: 'batch', runtime, client });
  assert.equal(res.mode, 'batch');
  assert.equal(res.chargeLimitReached, true);
  assert.equal(res.record, null);
  assert.equal(pushed.length, 0);
});

test('PPE boundary: chargedCount=1 with eventChargeLimitReached=true returns the paid record', async () => {
  const { fetchFn } = createFixtureFetch();
  const client = new WorldDataClient({ fetchFn, cacheEnabled: false });
  const { runtime, pushed } = makeRuntime({
    input: { operation: 'search_world_events', query: 'chips' },
    chargeResponse: { chargedCount: 1, eventChargeLimitReached: true },
  });

  const res = await runApifyActor({ mode: 'batch', runtime, client });
  assert.equal(res.mode, 'batch');
  assert.equal(res.chargeLimitReached, true);
  assert.equal(pushed.length, 1);
  assert.equal(res.ppeBilling?.chargedUsd, 0.004);
});

test('Standby server serves JSON discovery /, /healthz, /llms.txt, /v1/*, and Streamable HTTP /mcp', async () => {
  const { fetchFn } = createFixtureFetch();
  const client = new WorldDataClient({ fetchFn, cacheEnabled: false });
  let chargeResponse: unknown = { chargedCount: 0, eventChargeLimitReached: false };
  const chargedEvents: string[] = [];

  const runtime: ApifyActorRuntime = {
    async init() {},
    async getInput() {
      return null;
    },
    async charge({ eventName }) {
      chargedEvents.push(eventName);
      return chargeResponse;
    },
    async pushData() {},
    async exit() {},
  };

  const standby = await runApifyActor({
    mode: 'standby',
    host: '127.0.0.1',
    port: 0,
    runtime,
    client,
  });
  assert.equal(standby.mode, 'standby');
  const base = `http://${standby.host}:${standby.port}`;

  try {
    // 1. GET / must return JSON discovery even if Accept: text/html
    const rootRes = await fetch(`${base}/`, { headers: { Accept: 'text/html' } });
    assert.equal(rootRes.status, 200);
    assert.ok(rootRes.headers.get('content-type')?.includes('application/json'));
    const rootJson = (await rootRes.json()) as { ok: boolean; service: string; operations: unknown[] };
    assert.equal(rootJson.ok, true);
    assert.equal(rootJson.service, 'global-macro-brief-intel');
    assert.equal(rootJson.operations.length, 5);

    // 2. Free endpoints do not charge
    const healthRes = await fetch(`${base}/healthz`);
    assert.equal(healthRes.status, 200);
    const healthV1Res = await fetch(`${base}/v1/healthz`);
    assert.equal(healthV1Res.status, 200);
    const llmsRes = await fetch(`${base}/llms.txt`);
    assert.equal(llmsRes.status, 200);
    assert.ok((await llmsRes.text()).includes('POST /mcp'));
    assert.equal(chargedEvents.length, 0);

    // 3. GET /mcp -> 405
    const mcpGet = await fetch(`${base}/mcp`);
    assert.equal(mcpGet.status, 405);
    assert.equal(mcpGet.headers.get('allow'), 'POST');

    // 4. MCP initialize, notifications/initialized, ping, tools/list
    const initRes = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
    });
    assert.equal(initRes.status, 200);
    const initJson = (await initRes.json()) as { result: { serverInfo: { name: string } } };
    assert.equal(initJson.result.serverInfo.name, 'global-macro-brief-intel');

    const notifRes = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    });
    assert.equal(notifRes.status, 204);

    const listRes = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
    });
    assert.equal(listRes.status, 200);
    const listJson = (await listRes.json()) as { result: { tools: Array<{ name: string }> } };
    assert.deepEqual(
      listJson.result.tools.map(t => t.name),
      [
        'get_global_brief',
        'get_macro_calendar',
        'get_earnings_calendar',
        'get_market_pulse',
        'search_world_events',
      ],
    );

    // 5. MCP tools/call succeeds even when chargedCount === 0 and eventChargeLimitReached === false
    for (const [toolName, args] of [
      ['get_global_brief', { limit: 2 }],
      ['get_macro_calendar', { country: 'CN' }],
      ['get_earnings_calendar', { ticker: 'NVDA' }],
      ['get_market_pulse', {}],
      ['search_world_events', { query: 'chips', lookbackEditions: 2 }],
    ] as const) {
      const callRes = await fetch(`${base}/mcp`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: toolName,
          method: 'tools/call',
          params: { name: toolName, arguments: args },
        }),
      });
      assert.equal(callRes.status, 200, `${toolName} should succeed on unpriced test run`);
      const callJson = (await callRes.json()) as {
        result: { isError: boolean; structuredContent: { operation: string; ppeBilling: { unpricedOrTestRun: boolean } } };
      };
      assert.equal(callJson.result.isError, false);
      assert.equal(callJson.result.structuredContent.operation, toolName);
      assert.equal(callJson.result.structuredContent.ppeBilling.unpricedOrTestRun, true);
    }

    // 6. REST GET & POST /v1/<operation> with real priced response
    chargeResponse = { chargedCount: 1, eventChargeLimitReached: false };
    const restGet = await fetch(`${base}/v1/get_macro_calendar?country=US&impact=medium`);
    assert.equal(restGet.status, 200);
    assert.equal(restGet.headers.get('x-ppe-event'), 'macro-calendar-fetch');
    assert.equal(restGet.headers.get('x-ppe-charged-usd'), '0.0020');
    const restGetJson = (await restGet.json()) as { resultCount: number };
    assert.equal(restGetJson.resultCount, 1);

    const restPost = await fetch(`${base}/v1/search_world_events`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query: 'Red Sea', lookbackEditions: 2 }),
    });
    assert.equal(restPost.status, 200);
    assert.equal(restPost.headers.get('x-ppe-event'), 'world-events-search');

    // 7. Budget exhaustion returns 402 on both MCP and REST
    chargeResponse = { chargedCount: 0, eventChargeLimitReached: true };
    const mcp402 = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 'limit',
        method: 'tools/call',
        params: { name: 'get_market_pulse', arguments: {} },
      }),
    });
    assert.equal(mcp402.status, 402);

    const rest402 = await fetch(`${base}/v1/get_global_brief`);
    assert.equal(rest402.status, 402);

    // 8. Unknown route & validation errors
    assert.equal((await fetch(`${base}/v1/does_not_exist`)).status, 404);
    assert.equal((await fetch(`${base}/v1/search_world_events`)).status, 400);

    // Verify ledger totals only counted the two priced calls ($0.002 + $0.004)
    assert.equal(standby.getTotals().totalChargedUsd, 0.006);
    assert.ok(!chargedEvents.includes('apify-actor-start'));
  } finally {
    await standby.close();
  }
});

test('.actor metadata, pay_per_event.json, server.json, and 512x512 icon are valid', () => {
  const actor = JSON.parse(readFileSync(join(REPO_ROOT, '.actor/actor.json'), 'utf8')) as Record<string, unknown>;
  assert.equal(actor['name'], 'global-macro-brief-intel');
  assert.equal(actor['usesStandbyMode'], true);

  const ppe = JSON.parse(readFileSync(join(REPO_ROOT, '.actor/pay_per_event.json'), 'utf8')) as Record<
    string,
    { eventPriceUsd: number }
  >;
  for (const [eventName, price] of Object.entries(PPE_EVENT_PRICES_USD)) {
    assert.equal(ppe[eventName]?.eventPriceUsd, price, `PPE mismatch for ${eventName}`);
  }

  // Verify input, output, dataset schemas parse cleanly
  const inputSchema = JSON.parse(readFileSync(join(REPO_ROOT, '.actor/input_schema.json'), 'utf8')) as {
    properties: { operation: { default: string; enum: string[] } };
  };
  assert.equal(inputSchema.properties.operation.default, 'get_global_brief');
  assert.equal(inputSchema.properties.operation.enum.length, 5);
  JSON.parse(readFileSync(join(REPO_ROOT, '.actor/output_schema.json'), 'utf8'));
  JSON.parse(readFileSync(join(REPO_ROOT, '.actor/dataset_schema.json'), 'utf8'));

  const serverJson = JSON.parse(readFileSync(join(REPO_ROOT, 'server.json'), 'utf8')) as { name: string };
  assert.equal(serverJson.name, 'io.github.jimmer-code/world-intel-actor');

  // Verify PNG header dimensions == 512x512
  const icon = readFileSync(join(REPO_ROOT, 'assets/icon.png'));
  assert.deepEqual([...icon.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.equal(icon.readUInt32BE(16), 512);
  assert.equal(icon.readUInt32BE(20), 512);
});
