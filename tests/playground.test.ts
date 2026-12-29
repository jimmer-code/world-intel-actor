import assert from 'node:assert/strict';
import test from 'node:test';
import { runApifyActor } from '../src/apify-main.ts';
import { WorldDataClient } from '../src/client.ts';
import { getGlobalBrief } from '../src/service.ts';
import { UpstreamError, ValidationError } from '../src/types.ts';
import { createFixtureFetch, fixtureNow, playgroundClient } from './helpers.ts';

test('playground assets use a fixed allowlist and incur no upstream requests or charges', async t => {
  const { fetchFn, requestedUrls } = createFixtureFetch();
  const server = await runApifyActor({
    mode: 'standby', port: 0, simulate: true, client: new WorldDataClient({ fetchFn }),
  });
  assert.equal(server.mode, 'standby');
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.port}/playground`;
  const page = await fetch(base);
  assert.match(page.headers.get('content-type')!, /text\/html/);
  assert.match(page.headers.get('content-security-policy')!, /frame-ancestors 'none'/);
  assert.match(await page.text(), /data-mode="standby"/);
  for (const path of ['app.js', 'views.js', 'style.css', 'land.svg']) {
    const asset = await fetch(base + '/' + path);
    assert.equal(asset.status, 200);
    assert.ok((await asset.text()).length > 0);
  }
  for (const path of ['../service.ts', 'index.html', '%2e%2e%2ftests%2ffixtures%2findex.json']) {
    assert.equal((await fetch(base + '/' + path)).status, 404);
  }
  assert.equal((await fetch(base, { method: 'POST' })).status, 404);
  assert.deepEqual(requestedUrls, []);
  assert.deepEqual(server.ledger, []);
});

test('matching REST, MCP and batch inputs compare complete snapshots for one existing PPE event', async t => {
  const client = playgroundClient();
  const options = { client, simulate: true, now: fixtureNow };
  const server = await runApifyActor({ ...options, mode: 'standby', port: 0 });
  assert.equal(server.mode, 'standby');
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.port}`;
  const args = { compareTo: 'previous', includeAudit: true, category: 'tech', limit: 1 };
  const operation = 'get_global_brief';
  const batch = await runApifyActor({ ...options, mode: 'batch', input: { operation, ...args } });
  assert.equal(batch.mode, 'batch');
  assert.equal(batch.ledger.length, 1);
  const brief = batch.record;
  assert.equal(brief?.operation, operation);
  assert.equal(brief.resultCount, 1);
  assert.equal(brief.chokepoints.length, 28);
  assert.equal(brief.chokepoints.find(p => p.name === 'Bering Strait')?.risk, 'high');
  assert.equal(brief.audit?.sources.find(s => s.source === 'chokepoints')?.completeness, 'complete');
  assert.equal(brief.comparison?.previousEditionId, '2026-12-25-16');
  assert.equal(brief.comparison?.compared.chokepoints, 28);
  assert.equal(brief.comparison?.compared.quotes, 27);
  assert.equal(brief.comparison?.stories.added.length, 10);
  assert.equal(brief.comparison?.stories.rising.length, 2);
  assert.equal(brief.comparison?.stories.cooling.length, 11);
  const rest = await fetch(base + '/v1/get_global_brief?compareTo=2026-12-25-16&includeAudit=true&category=tech&limit=1');
  assert.equal(rest.headers.get('x-ppe-event'), 'global-brief-fetch');
  assert.deepEqual(await rest.json(), brief);
  const rpc = await fetch(base + '/mcp', {
    method: 'POST',
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: operation, arguments: args } }),
  });
  const payload = await rpc.json();
  assert.deepEqual(payload.result.structuredContent, brief);
  assert.deepEqual(JSON.parse(payload.result.content[0].text), brief);
  assert.equal(server.getTotals().counts['global-brief-fetch'], 2);
  const invalid = await fetch(base + '/v1/get_global_brief?compareTo=2026-12-25-21');
  assert.equal(invalid.status, 400);
  assert.equal((await invalid.json()).field, 'compareTo');
  assert.equal(server.ledger.length, 2);
});

test('legacy requests avoid comparison work and optional fields, invalid comparisons fail explicitly', async () => {
  const { fetchFn, requestedUrls } = createFixtureFetch();
  const client = new WorldDataClient({ fetchFn });
  const legacy = await getGlobalBrief(client);
  assert.equal('audit' in legacy, false);
  assert.equal('comparison' in legacy, false);
  assert.equal('risk' in legacy.chokepoints[0]!, false);
  assert.deepEqual(requestedUrls, [client.urlFor('latest.json')]);
  for (const compareTo of ['../index', '2026-12-25-21', '2026-12-26-08', false, '']) {
    await assert.rejects(getGlobalBrief(client, { compareTo }), ValidationError);
  }
  await assert.rejects(getGlobalBrief(client, { editionId: '2026-12-25-16', compareTo: 'previous' }), ValidationError);
  await assert.rejects(getGlobalBrief(client, { compareTo: '2026-12-25-12' }), UpstreamError);
});

test('previous selects the closest earlier edition regardless of index order, rejecting mismatched archives', async () => {
  const index = ['2026-12-25-12', '2026-12-25-21', '2026-12-25-16', '2026-12-26-08'];
  const fixture = createFixtureFetch({
    'https://world.acity.me/data/index.json': () => Response.json(index.map(id => ({ id }))),
  });
  const brief = await getGlobalBrief(new WorldDataClient(fixture), { compareTo: 'previous' });
  assert.equal(brief.comparison?.previousEditionId, '2026-12-25-16');
  assert.deepEqual(brief.comparison?.compared, { chokepoints: 0, quotes: 0 });
  const mismatch = createFixtureFetch({
    'https://world.acity.me/data/editions/2026-12-25-16.json': () => Response.json({ id: '2026-12-25-21' }),
  });
  await assert.rejects(getGlobalBrief(new WorldDataClient(mismatch), { compareTo: 'previous' }), UpstreamError);
});
