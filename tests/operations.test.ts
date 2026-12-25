import assert from 'node:assert/strict';
import test from 'node:test';
import { WorldDataClient } from '../src/client.ts';
import {
  getEarningsCalendar,
  getGlobalBrief,
  getMacroCalendar,
  getMarketPulse,
  searchWorldEvents,
} from '../src/service.ts';
import { UpstreamError, ValidationError } from '../src/types.ts';
import { createFixtureFetch } from './helpers.ts';

test('get_global_brief returns normalized fiveBigThings, delta, chokepoints, and realistic UA', async () => {
  const { fetchFn, seenUserAgents } = createFixtureFetch();
  const client = new WorldDataClient({ fetchFn, cacheEnabled: false });

  const brief = await getGlobalBrief(client);
  assert.equal(brief.operation, 'get_global_brief');
  assert.equal(brief.edition.id, '2026-12-25-21');
  assert.deepEqual(brief.editionDelta, {
    new: 1,
    developing: 1,
    ongoing: 1,
    source: 'stats.delta',
  });
  assert.equal(brief.fiveBigThings.length, 3);
  assert.equal(brief.stories[0]?.coordinates?.lat, 39.9);
  assert.equal(brief.stories[0]?.coordinates?.lng, 116.41);
  assert.equal(brief.stories[0]?.sources[0]?.url, 'https://www.reuters.com/world/china/ai-chips-bill-example');
  assert.equal(brief.chokepoints[0]?.deviationPct, -40);
  assert.equal(brief.quakes.length, 1);
  assert.ok(seenUserAgents[0]?.startsWith('WorldIntelActor/'), 'expected tool User-Agent, not bare Mozilla/5.0');
  assert.ok(!seenUserAgents[0]?.includes('Mozilla/5.0'));
});

test('get_global_brief filters by editionId, category, region, and limit', async () => {
  const { fetchFn, requestedUrls } = createFixtureFetch();
  const client = new WorldDataClient({ fetchFn, cacheEnabled: false });

  const filtered = await getGlobalBrief(client, {
    category: 'economy',
    region: 'USA',
    limit: 1,
  });
  assert.equal(filtered.resultCount, 1);
  assert.equal(filtered.stories[0]?.iso3, 'USA');

  const archived = await getGlobalBrief(client, { editionId: '2026-12-25-16' });
  assert.equal(archived.edition.id, '2026-12-25-16');
  assert.ok(requestedUrls.includes('https://world.acity.me/data/editions/2026-12-25-16.json'));

  await assert.rejects(
    () => getGlobalBrief(client, { editionId: '../../secret' }),
    (err: unknown) => err instanceof ValidationError && err.field === 'editionId',
  );
  await assert.rejects(
    () => getGlobalBrief(client, { category: 'sports' }),
    (err: unknown) => err instanceof ValidationError && err.field === 'category',
  );
});

test('get_macro_calendar filters by country alias, impact, and upcomingOnly', async () => {
  const { fetchFn } = createFixtureFetch();
  const client = new WorldDataClient({ fetchFn, cacheEnabled: false });
  const now = () => new Date('2026-12-25T20:00:00Z');

  const all = await getMacroCalendar(client, {}, now);
  assert.equal(all.resultCount, 3);
  assert.equal(all.source, 'wscn');

  const cnHigh = await getMacroCalendar(client, { country: 'CHN', impact: 'high', upcomingOnly: true }, now);
  assert.equal(cnHigh.resultCount, 1);
  assert.equal(cnHigh.releases[0]?.country, 'CN');
  assert.equal(cnHigh.releases[0]?.previous, '20.1%');

  const usUpcoming = await getMacroCalendar(client, { country: 'US', upcomingOnly: true }, now);
  assert.equal(usUpcoming.resultCount, 0);

  await assert.rejects(
    () => getMacroCalendar(client, { impact: 'extreme' }, now),
    (err: unknown) => err instanceof ValidationError && err.field === 'impact',
  );
});

test('get_earnings_calendar filters by ticker/symbol and upcomingOnly with defensive revenueEstimate', async () => {
  const { fetchFn } = createFixtureFetch();
  const client = new WorldDataClient({ fetchFn, cacheEnabled: false });
  const now = () => new Date('2026-12-25T22:00:00Z');

  const nvda = await getEarningsCalendar(client, { ticker: '$nvda', upcomingOnly: true }, now);
  assert.equal(nvda.resultCount, 1);
  assert.equal(nvda.earnings[0]?.symbol, 'NVDA');
  assert.equal(nvda.earnings[0]?.company, 'NVIDIA Corp.');
  assert.equal(nvda.earnings[0]?.epsForecast, '0.85');
  assert.equal(nvda.earnings[0]?.revenueEstimate, null);
  assert.ok(nvda.note?.includes('revenueEstimate is null'));

  const aapl = await getEarningsCalendar(client, { symbol: 'AAPL' }, now);
  assert.equal(aapl.resultCount, 1);
  assert.equal(aapl.earnings[0]?.epsActual, '1.64');
  assert.equal(aapl.earnings[0]?.surprisePct, 2.5);
});

test('get_market_pulse merges live CN/US with global indices, FX, commodities, and strips spark/series by default', async () => {
  const { fetchFn } = createFixtureFetch();
  const client = new WorldDataClient({ fetchFn, cacheEnabled: false });

  const compact = await getMarketPulse(client);
  assert.equal(compact.cn?.session, 'closed');
  assert.equal(compact.cn?.turnoverBn, 12265);
  assert.equal(compact.cn?.indices[0]?.spark, undefined);
  assert.equal(compact.us?.indices[0]?.id, 'spx');
  assert.equal(compact.globalIndices.length, 2);
  assert.equal(compact.commodities[0]?.id, 'brent');
  assert.equal(compact.fx.dxy?.price, 106.12);
  assert.equal(compact.fx.pairs.length, 2);
  assert.equal(compact.crypto[0]?.id, 'btc');
  assert.equal(compact.nationalTeamPulse?.['series'], undefined);
  assert.deepEqual(compact.warnings, []);

  const expanded = await getMarketPulse(client, { includeSpark: true, includeSeries: true });
  assert.ok(Array.isArray(expanded.cn?.indices[0]?.spark));
  assert.ok(Array.isArray(expanded.nationalTeamPulse?.['series']));
});

test('get_market_pulse degrades gracefully on partial failure and throws if both fail', async () => {
  const partial = createFixtureFetch({
    'https://world.acity.me/data/market-live.json': () => new Response('boom', { status: 503 }),
  });
  const res = await getMarketPulse(new WorldDataClient({ fetchFn: partial.fetchFn, cacheEnabled: false }));
  assert.equal(res.cn, null);
  assert.equal(res.commodities.length, 2);
  assert.equal(res.warnings.length, 1);

  const totalFail = createFixtureFetch({
    'https://world.acity.me/data/market-live.json': () => new Response('boom', { status: 503 }),
    'https://world.acity.me/data/latest.json': () => new Response('boom', { status: 503 }),
  });
  await assert.rejects(
    () => getMarketPulse(new WorldDataClient({ fetchFn: totalFail.fetchFn, cacheEnabled: false })),
    (err: unknown) => err instanceof UpstreamError,
  );
});

test('search_world_events deduplicates across editions, expands bilingual terms, and matches chokepoints', async () => {
  const { fetchFn } = createFixtureFetch();
  const client = new WorldDataClient({ fetchFn, cacheEnabled: false });

  const chipSearch = await searchWorldEvents(client, { query: 'chips', lookbackEditions: 2 });
  assert.deepEqual(chipSearch.editionsScanned, ['2026-12-25-21', '2026-12-25-16']);
  const chipHits = chipSearch.hits.filter(h => h.eventKey === '2026-12-25T08:00:44Z#chips');
  assert.equal(chipHits.length, 1, 'same event_key across 2 editions must deduplicate');
  assert.deepEqual(chipHits[0]?.seenInEditions, ['2026-12-25-21', '2026-12-25-16']);
  assert.equal(chipHits[0]?.editionCount, 2);
  assert.equal(chipHits[0]?.firstSeen, '2026-12-25T06:00:00Z');
  assert.ok(chipSearch.expandedTerms.includes('芯片'));
  assert.equal(chipSearch.resultCount, 2, 'bilingual alias 半导体 also matches Taiwan Strait story');

  const redSea = await searchWorldEvents(client, { query: 'Red Sea', lookbackEditions: 2 });
  assert.equal(redSea.resultCount, 1);
  assert.equal(redSea.matchedChokepoints[0]?.name, 'Bab el-Mandeb Strait');

  const multiMatch = await searchWorldEvents(client, { query: 'AI tariff', lookbackEditions: 2 });
  assert.equal(multiMatch.resultCount, 1, 'AI + tariff matches story #chips containing both AI and 关税');

  const multiPrecision = await searchWorldEvents(client, { query: 'AI oil', lookbackEditions: 2 });
  assert.equal(multiPrecision.resultCount, 0, 'multi-word query requires every token group to match');

  const tw = await searchWorldEvents(client, { query: 'Taiwan', lookbackEditions: 2 });
  assert.equal(tw.resultCount, 1);
  assert.equal(tw.matchedChokepoints[0]?.name, 'Taiwan Strait');

  await assert.rejects(
    () => searchWorldEvents(client, { query: '   ' }),
    (err: unknown) => err instanceof ValidationError && err.field === 'query',
  );
  await assert.rejects(
    () => searchWorldEvents(client, { query: 'oil', lookbackEditions: 25 }),
    (err: unknown) => err instanceof ValidationError && err.field === 'lookbackEditions',
  );
});
