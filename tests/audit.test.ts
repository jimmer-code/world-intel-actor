import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { auditOperation, type AuditSources } from '../src/audit.ts';
import { WorldDataClient } from '../src/client.ts';
import { executeOperation } from '../src/service.ts';
import type { OperationName, OperationResult } from '../src/types.ts';
import { createFixtureFetch } from './helpers.ts';

const now = new Date('2026-12-25T20:00:00Z');
const { fetchFn } = createFixtureFetch();
const client = new WorldDataClient({ fetchFn, cacheEnabled: false });
const edition = await client.getLatestEdition();
const calendar = await client.getCalendarLive();
const live = await client.getMarketLive();
const index = await client.getIndex();
const archives = await Promise.all(index.map(async ({ id, generated }) => ({
  id, generated, doc: await client.getEdition(id),
})));

function run(operation: OperationName, params = {}) {
  return executeOperation(client, operation, params, () => now);
}

function audit(result: OperationResult, inputs: AuditSources, clock = now) {
  const report = auditOperation(result, clock, inputs);
  assert.equal(report.checkedAt, clock.toISOString());
  return Object.fromEntries(report.sources.map(row => [row.source, row]));
}

test('brief checks all upstream stories before filtering and distinguishes an explicitly requested archive', async () => {
  const brief = await run('get_global_brief', { region: 'no-such-region', limit: 1 });
  assert.equal(brief.resultCount, 0);
  const rows = audit(brief, { edition, previous: archives[1]!.doc });
  assert.equal(rows.edition?.count, 3);
  assert.equal(rows.edition?.completeness, 'complete');
  assert.equal(rows.previous?.status, 'historical');
  assert.equal(rows['previous/chokepoints']?.completeness, 'partial');
  assert.equal(rows['previous/markets']?.status, 'missing');
  assert.equal(rows['previous/fx']?.status, 'missing');
  assert.equal(rows.chokepoints?.count, 2);
  assert.equal(rows.chokepoints?.expected, 28);
  assert.equal(rows.chokepoints?.completeness, 'partial');
  assert.equal(rows.chokepoints?.status, 'fresh');
  const broken = { ...edition, stories: [{ title: 'one' }, {}] };
  assert.equal(audit(brief, { edition: broken }).edition?.completeness, 'partial');
  const old = await run('get_global_brief', { editionId: edition.id });
  assert.equal(audit(old, { edition }, new Date('2027-01-01')).edition?.status, 'historical');
});

test('timestamps reject impossible dates, timezone ambiguity and future times, with inclusive age limits', async () => {
  const brief = await run('get_global_brief');
  for (const [generated, status, age] of [
    [null, 'missing', null],
    ['nonsense', 'invalid', null],
    ['2026-02-30', 'invalid', null],
    ['2026-12-25T19:00:00', 'invalid', null],
    ['2026-12-25T20:00:01Z', 'future', -1],
    ['2026-12-25T16:00:00+08:00', 'fresh', 43200],
    ['2026-12-25T07:59:59Z', 'stale', 43201],
  ] as const) {
    const row = audit(brief, { edition: { ...edition, generated } }).edition;
    assert.equal(row?.status, status);
    assert.equal(row?.ageSeconds, age);
  }
});

test('28 unique maritime observations allow official lag, but still expire', async () => {
  const brief = await run('get_global_brief');
  const path = new URL('./fixtures/playground/edition-latest.json', import.meta.url);
  const snapshot = JSON.parse(readFileSync(path, 'utf8'));
  // Replay the observed reporting delay from the 2026-12-29-21 edition.
  snapshot.generated = '2026-12-29T13:00:21Z';
  const traffic = snapshot.data.chokepoints;
  for (const point of traffic) point.lag_days = 8;
  const clock = new Date('2026-12-29T20:05:55Z');
  const row = audit(brief, { edition: snapshot }, clock).chokepoints;
  assert.equal(row?.status, 'fresh');
  assert.equal(row?.completeness, 'complete');
  assert.equal(row?.lagDays, 8);
  assert.equal(row?.ageSeconds, 9 * 86400 + 20 * 3600 + 355);
  const later = new Date('2027-01-01');
  assert.equal(audit(brief, { edition: snapshot }, later).chokepoints?.status, 'stale');
  const duplicate = [...traffic.slice(1), traffic[1]];
  const broken = { data: { chokepoints: duplicate } };
  assert.equal(audit(brief, { edition: broken }, clock).chokepoints?.count, 27);
  assert.equal(audit(brief, { edition: broken }, clock).chokepoints?.completeness, 'partial');
});

test('both calendars distinguish zero matches, a valid empty window, malformed data and absent feeds', async () => {
  for (const [operation, key, count] of [
    ['get_macro_calendar', 'economic', 3],
    ['get_earnings_calendar', 'earnings', 2],
  ] as const) {
    const result = await run(operation, { country: 'ZZ', ticker: 'ZZZ', upcomingOnly: true });
    assert.equal(result.resultCount, 0);
    const row = audit(result, { calendar })[key];
    assert.equal(row?.status, 'fresh');
    assert.equal(row?.count, count);
    assert.equal(row?.completeness, 'complete');
    const empty = audit(result, { calendar: { ...calendar, [key]: [] } })[key];
    assert.equal(empty?.completeness, 'empty');
    assert.deepEqual(empty?.issues, []);
    assert.equal(audit(result, { calendar: { ...calendar, [key]: null } })[key]?.completeness, 'missing');
    assert.equal(audit(result, { calendar: { ...calendar, [key]: [{}] } })[key]?.completeness, 'partial');
    const expired = audit(result, { calendar }, new Date('2026-12-28'))[key];
    assert.equal(expired?.status, 'stale');
    assert.deepEqual(expired?.issues, ['outside_window']);
    assert.equal(audit(result, {})[key]?.status, 'missing');
  }
});

test('market live, edition markets and FX have separate clocks and independent outages', async () => {
  const result = await run('get_market_pulse');
  const rows = audit(result, { edition, live });
  assert.equal(rows['market-live']?.ageSeconds, 525);
  assert.equal(rows.markets?.ageSeconds, 25183);
  assert.equal(rows.fx?.status, 'fresh');
  const clock = new Date('2026-12-25T20:06:16Z');
  assert.equal(audit(result, { edition, live }, clock)['market-live']?.status, 'stale');
  assert.equal(audit(result, { edition }).markets?.status, 'fresh');
  assert.equal(audit(result, { edition })['market-live']?.status, 'missing');
  assert.equal(audit(result, { live }).markets?.status, 'missing');
  assert.equal(audit(result, { live }).fx?.status, 'missing');
  const data = { fx: { to: '2026-12-20' }, markets: { asof: '2026-12-25T20:00:00Z' } };
  const degraded = audit(result, { edition: { data }, live });
  assert.equal(degraded.fx?.status, 'stale');
  assert.equal(degraded.markets?.completeness, 'partial');
});

test('search audits targeted archives even with no hits and identifies a failed download', async () => {
  const result = await run('search_world_events', { query: 'zzznomatch', lookbackEditions: 4 });
  assert.equal(result.resultCount, 0);
  const inputs = { index, archives };
  const before = structuredClone(inputs);
  const rows = audit(result, inputs);
  assert.deepEqual(inputs, before);
  assert.equal(rows.index?.completeness, 'complete');
  assert.equal(rows['archive/' + index[1]!.id]?.status, 'historical');
  assert.equal(rows.chokepoints?.count, 2);
  const partial = audit(result, { index, archives: archives.slice(1) });
  assert.equal(partial.index?.completeness, 'partial');
  assert.deepEqual(partial.index?.issues, [index[0]!.id]);
  assert.equal(partial['archive/' + index[0]!.id]?.status, 'missing');
  const one = await run('search_world_events', { query: 'Suez', lookbackEditions: 1 });
  assert.equal(audit(one, { index, archives: archives.slice(0, 1) }).index?.completeness, 'complete');
  assert.equal(audit(one, { index: [], archives: [] }).index?.completeness, 'empty');
});

test('opt-in audit reuses the requests of each public operation', async () => {
  for (const [operation, params, expected] of [
    ['get_global_brief', { compareTo: 'previous' }, [
      'edition', 'previous', 'chokepoints', 'previous/chokepoints', 'markets', 'fx', 'previous/markets', 'previous/fx',
    ]],
    ['get_macro_calendar', {}, ['economic']],
    ['get_earnings_calendar', {}, ['earnings']],
    ['get_market_pulse', {}, ['market-live', 'markets', 'fx']],
    ['search_world_events', { query: 'oil' }, ['index', ...index.map(item => 'archive/' + item.id), 'chokepoints']],
  ] as const) {
    const fixture = createFixtureFetch();
    const service = new WorldDataClient({ fetchFn: fixture.fetchFn, cacheEnabled: false });
    const plain = await executeOperation(service, operation, params, () => now);
    assert.equal(plain.audit, undefined);
    const baseline = fixture.requestedUrls.splice(0);
    const result = await executeOperation(service, operation, { ...params, includeAudit: true }, () => now);
    assert.deepEqual(fixture.requestedUrls, baseline);
    assert.equal(result.audit?.checkedAt, now.toISOString());
    assert.deepEqual(result.audit?.sources.map(row => row.source), expected);
  }
});

test('failed live transport and missing quote values surface independently', async () => {
  const fixture = createFixtureFetch({
    'https://world.acity.me/data/market-live.json': () => new Response(null, { status: 404 }),
  });
  const service = new WorldDataClient({ fetchFn: fixture.fetchFn, cacheEnabled: false });
  const result = await executeOperation(service, 'get_market_pulse', { includeAudit: true }, () => now);
  assert.deepEqual(result.audit?.sources.map(row => row.completeness), ['missing', 'complete', 'complete']);
  const badLive = { ...live, us: { indices: [{ price: null }] } };
  const row = audit(result, { live: badLive })['market-live'];
  assert.equal(row?.completeness, 'partial');
  assert.deepEqual(row?.issues, ['us']);
});
