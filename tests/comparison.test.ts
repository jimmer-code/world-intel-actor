import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareEditions, maritimeRisk } from '../src/comparison.ts';
import latest from './fixtures/edition-latest.json' with { type: 'json' };
import previous from './fixtures/edition-prev.json' with { type: 'json' };

test('real editions match renamed events and leave absent baselines unknown', () => {
  const snapshots = structuredClone([latest, previous]);
  const result = compareEditions(latest, previous);
  assert.equal(result.currentEditionId, '2026-12-25-21');
  assert.equal(result.previousEditionId, '2026-12-25-16');
  assert.deepEqual(result.stories.added.map(s => s.title), latest.stories.slice(1).map(s => s.title));
  assert.deepEqual(result.stories.disappeared.map(s => s.title), [previous.stories[1]?.title]);
  assert.equal(result.stories.added[0]?.previousHeat, null);
  assert.deepEqual(result.stories.rising, []);
  assert.deepEqual(result.stories.cooling, []);
  assert.deepEqual(result.marketMoves, []);
  assert.deepEqual(result.maritimeTransitions, []);
  assert.deepEqual(compareEditions(latest, previous), JSON.parse(JSON.stringify(result)));
  assert.deepEqual([latest, previous], snapshots);
});

test('heat compares event keys or normalized titles with an inclusive five-point cutoff', () => {
  const story = (title: string, heat: number, event_key?: string) => ({ title, scores: { heat }, event_key });
  const current = { stories: [
    story('New headline', 5, 'a'), story('New headline', 5, 'a'), story('B   title', 10),
    story('quiet', 14.99), story('conflict', 10), story('conflict', 90),
  ] };
  const prior = { stories: [
    story('Other headline', 0, 'a'), story('b title', 15), story('quiet', 10), story('conflict', 50),
  ] };
  assert.deepEqual(compareEditions(current, prior).stories, {
    added: [], disappeared: [],
    rising: [{ eventKey: 'a', title: 'New headline', previousHeat: 0, currentHeat: 5, deltaHeat: 5 }],
    cooling: [{ eventKey: null, title: 'B   title', previousHeat: 15, currentHeat: 10, deltaHeat: -5 }],
  });
});

test('missing and malformed lists cannot establish absence, explicit empty lists can', () => {
  const empty = { added: [], disappeared: [], rising: [], cooling: [] };
  for (const incomplete of [{}, { stories: [null, {}] }, { stories: 'missing' }]) {
    assert.deepEqual(compareEditions(incomplete, latest).stories, empty);
    assert.deepEqual(compareEditions(latest, incomplete).stories, empty);
  }
  assert.equal(compareEditions(latest, { stories: [] }).stories.added.length, 3);
  assert.equal(compareEditions({}, {}).previousEditionId, null);
  const truncated = { stories: [], stats: { stories: 2 } };
  assert.deepEqual(compareEditions(latest, truncated).stories, empty);
  assert.deepEqual(compareEditions(truncated, latest).stories, empty);
});

test('an ID-less regional repeat of a global benchmark contributes only one signal', () => {
  const snapshot = (price: number) => ({ data: { markets: {
    indices: [{ id: 'spx', name: '标普500', price }],
    world: [{ name: '标普500', price }],
  } } });
  const comparison = compareEditions(snapshot(102), snapshot(100));
  assert.equal(comparison.compared.quotes, 1);
  assert.deepEqual(comparison.marketMoves.map(q => q.id), ['spx']);
});

test('maritime transitions require valid observations and a change of band in either direction', () => {
  assert.deepEqual([null, NaN, -30, -10, -9.99, 50].map(maritimeRisk),
    ['unknown', 'unknown', 'high', 'watch', 'normal', 'normal']);
  const snapshot = (weeks: number[], base = 100) => ({
    data: { chokepoints: weeks.map((week, index) => ({ name: String(index), week, base })) },
  });
  const now = snapshot([70, 100, 80, -1, 10]);
  const prior = snapshot([90, 0, 85, 100]);
  const changes = compareEditions(now, prior).maritimeTransitions;
  assert.deepEqual(changes.map(c => [c.name, c.previousRisk, c.currentRisk, c.currentDeviationPct]),
    [['0', 'watch', 'high', -30], ['1', 'high', 'normal', 0]]);
  assert.deepEqual(compareEditions(now, snapshot([100], 0)).maritimeTransitions, []);
});

test('market thresholds use edition prices, including world indices, DXY and FX rates', () => {
  const snapshot = (moved: boolean) => {
    const price = (value: number) => moved ? value : 100;
    const spx = { id: 'spx', price: price(101), change_pct: 0 };
    return { data: {
      markets: {
        indices: [spx, { id: 'quiet', price: price(100.999), change_pct: 10 }],
        world: [spx, { name: '上证指数', price: price(99) }],
        dxy: { price: price(102) },
        commodities: [{ id: 'gold', price: price(99) }],
        crypto: [{ id: 'btc', price: price(103) }, { id: 'eth', price: price(102.99) }],
      },
      fx: { pairs: [{ pair: 'EUR/USD', rate: moved ? 1.005 : 1 }] },
    } };
  };
  const moves = compareEditions(snapshot(true), snapshot(false)).marketMoves;
  assert.deepEqual(moves.map(q => [q.kind, q.id, q.changePct]), [
    ['index', 'spx', 1], ['index', '上证指数', -1], ['index', 'dxy', 2],
    ['commodity', 'gold', -1], ['crypto', 'btc', 3], ['fx', 'EUR/USD', 0.5],
  ]);
});

test('invalid, conflicting and differently denominated quotes cannot establish a move', () => {
  const snapshot = (...prices: unknown[]) => ({
    data: { markets: { commodities: prices.map(price => ({ id: 'oil', price, unit: 'USD' })) } },
  });
  const current = snapshot(110);
  for (const prior of [snapshot(0), snapshot(null), snapshot(Infinity), snapshot(99, 100), snapshot(-1)]) {
    assert.deepEqual(compareEditions(current, prior).marketMoves, []);
  }
  const euros = snapshot(100);
  euros.data.markets.commodities[0]!.unit = 'EUR';
  assert.deepEqual(compareEditions(current, euros).marketMoves, []);
});
