import { asStr as label, isObj, normalizeChokepoint, normalizeStory } from './normalize.ts';

type Snapshot = Record<string, unknown>;
type MaritimeRisk = 'normal' | 'watch' | 'high' | 'unknown';
const moveThresholdPct = { index: 1, commodity: 1, crypto: 3, fx: 0.5 };
type MarketKind = keyof typeof moveThresholdPct;

interface StoryChange {
  eventKey: string | null;
  title: string;
  previousHeat: number | null;
  currentHeat: number | null;
  deltaHeat: number | null;
}

export interface EditionComparison {
  currentEditionId: string | null;
  previousEditionId: string | null;
  compared: { chokepoints: number; quotes: number };
  stories: {
    added: StoryChange[];
    rising: StoryChange[];
    cooling: StoryChange[];
    disappeared: StoryChange[];
  };
  maritimeTransitions: Array<{
    name: string;
    nameZh: string | null;
    previousRisk: MaritimeRisk;
    currentRisk: MaritimeRisk;
    previousDeviationPct: number;
    currentDeviationPct: number;
  }>;
  marketMoves: Array<{
    kind: MarketKind;
    id: string;
    name: string;
    previousPrice: number;
    currentPrice: number;
    changePct: number;
  }>;
}

export function maritimeRisk(deviationPct: number | null): MaritimeRisk {
  if (deviationPct === null || !Number.isFinite(deviationPct)) return 'unknown';
  if (deviationPct <= -30) return 'high';
  return deviationPct <= -10 ? 'watch' : 'normal';
}

function record(value: unknown): Snapshot {
  return isObj(value) ? value : {};
}

// Keep identical observations once. A conflicting duplicate has no reliable value.
function observe<T>(map: Map<string, T | null>, key: string, item: T, equal: (a: T, b: T) => boolean) {
  const prior = map.get(key);
  if (prior === undefined) map.set(key, item);
  else if (prior !== null && !equal(prior, item)) map.set(key, null);
}

type Story = Pick<StoryChange, 'eventKey' | 'title'> & { heat: number | null };

function storyIndex(rows: unknown[], declared: unknown) {
  const stories = new Map<string, Story | null>();
  let complete = typeof declared !== 'number' || declared === rows.length;
  for (const [index, row] of rows.entries()) {
    const { eventKey, title, scores } = normalizeStory(row, index);
    if (!eventKey && !title) {
      complete = false;
      continue;
    }
    const key = eventKey ? 'event:' + eventKey : 'title:' + title.toLowerCase().replace(/\s+/g, ' ');
    const heat = typeof scores?.heat === 'number' ? scores.heat : null;
    observe(stories, key, { eventKey, title, heat }, (a, b) => a.heat === b.heat);
  }
  return { stories, complete };
}

function compareStories(current: Snapshot, previous: Snapshot): EditionComparison['stories'] {
  const changes: EditionComparison['stories'] = { added: [], rising: [], cooling: [], disappeared: [] };
  if (!Array.isArray(current.stories) || !Array.isArray(previous.stories)) return changes;
  const now = storyIndex(current.stories, record(current.stats).stories);
  const before = storyIndex(previous.stories, record(previous.stats).stories);
  for (const key of new Set([...now.stories.keys(), ...before.stories.keys()])) {
    const next = now.stories.get(key);
    const prior = before.stories.get(key);
    if (next === null || prior === null) continue;
    const story = next ?? prior;
    if (!story) continue;
    const { eventKey, title } = story;
    const previousHeat = prior?.heat ?? null;
    const currentHeat = next?.heat ?? null;
    const deltaHeat = currentHeat !== null && previousHeat !== null ? currentHeat - previousHeat : null;
    const change = { eventKey, title, previousHeat, currentHeat, deltaHeat };
    if (!prior && before.complete) changes.added.push(change);
    else if (!next && now.complete) changes.disappeared.push(change);
    else if (deltaHeat !== null && Number.isFinite(deltaHeat) && Math.abs(deltaHeat) >= 5) {
      change.deltaHeat = Number(deltaHeat.toFixed(6));
      changes[deltaHeat > 0 ? 'rising' : 'cooling'].push(change);
    }
  }
  return changes;
}

function chokepoints(data: Snapshot) {
  const points = new Map<string, { name: string; nameZh: string | null; deviationPct: number } | null>();
  for (const row of Array.isArray(data.chokepoints) ? data.chokepoints : []) {
    const point = normalizeChokepoint(row);
    if (!point || point.week === null || point.week < 0 || point.deviationPct === null ||
        !Number.isFinite(point.deviationPct)) continue;
    const { name, nameZh, deviationPct } = point;
    observe(points, name.toLowerCase(), { name, nameZh, deviationPct }, (a, b) => a.deviationPct === b.deviationPct);
  }
  return points;
}

interface Quote {
  kind: MarketKind;
  id: string;
  name: string;
  price: number;
  unit: string | null;
}

function quotes(data: Snapshot) {
  const markets = record(data.markets);
  const result = new Map<string, Quote | null>();
  // The regional list repeats named benchmarks but usually omits their IDs.
  const benchmarkIds = new Map<string, string | null>();
  function collect(kind: MarketKind, rows: unknown) {
    if (!Array.isArray(rows)) return;
    for (const raw of rows) {
      const row = record(raw);
      const name = label(row.name);
      let id = kind === 'fx' ? label(row.pair) : label(row.id);
      if (kind === 'index' && name) {
        if (id) observe(benchmarkIds, name, id, (a, b) => a === b);
        else id = benchmarkIds.get(name) ?? null;
      }
      if (kind !== 'fx') id ??= name;
      const price = kind === 'fx' ? row.rate : row.price;
      if (!id || typeof price !== 'number' || !Number.isFinite(price) || price <= 0) continue;
      const quote = { kind, id, name: name ?? id, price, unit: label(row.unit) };
      observe(result, kind + ':' + id.toLowerCase(), quote, (a, b) => a.price === b.price && a.unit === b.unit);
    }
  }
  collect('index', markets.indices);
  collect('index', markets.world);
  collect('index', [{ ...record(markets.dxy), id: 'dxy' }]);
  collect('commodity', markets.commodities);
  collect('crypto', markets.crypto);
  collect('fx', record(data.fx).pairs);
  return result;
}

export function compareEditions(current: Snapshot, previous: Snapshot): EditionComparison {
  const now = record(current.data);
  const before = record(previous.data);
  const compared = { chokepoints: 0, quotes: 0 };
  const maritimeTransitions: EditionComparison['maritimeTransitions'] = [];
  const priorPoints = chokepoints(before);
  for (const [key, point] of chokepoints(now)) {
    const prior = priorPoints.get(key);
    if (!prior || !point) continue;
    compared.chokepoints++;
    const previousRisk = maritimeRisk(prior.deviationPct);
    const currentRisk = maritimeRisk(point.deviationPct);
    if (previousRisk === currentRisk) continue;
    maritimeTransitions.push({
      name: point.name, nameZh: point.nameZh ?? prior.nameZh, previousRisk, currentRisk,
      previousDeviationPct: prior.deviationPct, currentDeviationPct: point.deviationPct,
    });
  }

  const marketMoves: EditionComparison['marketMoves'] = [];
  const priorQuotes = quotes(before);
  for (const [key, quote] of quotes(now)) {
    const prior = priorQuotes.get(key);
    if (!prior || !quote || prior.unit !== quote.unit) continue;
    const { kind, id, name, price } = quote;
    const pct = (price - prior.price) / prior.price * 100;
    // Allow floating-point noise at the inclusive cutoff, before display rounding.
    if (!Number.isFinite(pct)) continue;
    compared.quotes++;
    if (Math.abs(pct) + 1e-12 < moveThresholdPct[kind]) continue;
    marketMoves.push({ kind, id, name, previousPrice: prior.price, currentPrice: price, changePct: Number(pct.toFixed(2)) });
  }
  return {
    currentEditionId: label(current.id),
    previousEditionId: label(previous.id),
    compared,
    stories: compareStories(current, previous),
    maritimeTransitions,
    marketMoves,
  };
}
