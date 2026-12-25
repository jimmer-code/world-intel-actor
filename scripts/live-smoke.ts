import assert from 'node:assert/strict';
import { WorldDataClient } from '../src/client.ts';
import {
  getEarningsCalendar,
  getGlobalBrief,
  getMacroCalendar,
  getMarketPulse,
  searchWorldEvents,
} from '../src/service.ts';

async function main() {
  const client = new WorldDataClient();

  const brief = await getGlobalBrief(client, { limit: 10 });
  assert.ok(brief.edition.id, 'brief.edition.id missing');
  assert.ok(brief.fiveBigThings.length > 0, 'fiveBigThings empty');
  assert.ok(brief.stories.length > 0, 'stories empty');
  assert.ok(brief.chokepoints.length > 0, 'chokepoints empty');

  const macro = await getMacroCalendar(client, {});
  assert.equal(macro.operation, 'get_macro_calendar');
  assert.ok(Array.isArray(macro.releases), 'releases not array');

  const earnings = await getEarningsCalendar(client, {});
  assert.equal(earnings.operation, 'get_earnings_calendar');
  assert.ok(Array.isArray(earnings.earnings), 'earnings not array');

  const market = await getMarketPulse(client, {});
  assert.equal(market.operation, 'get_market_pulse');
  assert.ok(market.cn && market.cn.indices.length > 0, 'cn indices empty');
  assert.ok(market.us && market.us.indices.length > 0, 'us indices empty');
  assert.ok(market.commodities.length > 0, 'commodities empty');
  assert.ok(market.fx.pairs.length > 0, 'fx pairs empty');

  const search = await searchWorldEvents(client, { query: 'chips', lookbackEditions: 4, limit: 10 });
  assert.equal(search.operation, 'search_world_events');
  assert.equal(search.editionsScanned.length, 4, 'expected 4 editions scanned');

  console.log(
    JSON.stringify(
      {
        ok: true,
        brief: {
          editionId: brief.edition.id,
          fiveBigThings: brief.fiveBigThings.length,
          storiesReturned: brief.stories.length,
          delta: brief.editionDelta,
          chokepoints: brief.chokepoints.length,
          quakes: brief.quakes.length,
        },
        macro: {
          asof: macro.asof,
          releases: macro.releases.length,
          source: macro.source,
        },
        earnings: {
          asof: earnings.asof,
          earnings: earnings.earnings.length,
          source: earnings.source,
        },
        market: {
          liveAsof: market.liveAsof,
          cnSession: market.cn.session,
          cnIndices: market.cn.indices.length,
          usSession: market.us.session,
          usIndices: market.us.indices.length,
          globalIndices: market.globalIndices.length,
          commodities: market.commodities.length,
          fxPairs: market.fx.pairs.length,
          dxy: market.fx.dxy?.price ?? null,
          warnings: market.warnings,
        },
        search: {
          query: search.query,
          editionsScanned: search.editionsScanned,
          hits: search.hits.length,
          sampleTitle: search.hits[0]?.title ?? null,
          warnings: search.warnings,
        },
      },
      null,
      2,
    ),
  );
}

main().catch(err => {
  console.error('Live smoke check failed:', err);
  process.exit(1);
});
