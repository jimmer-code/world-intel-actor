import { asStr as label, isObj } from './normalize.ts';
import type { EditionIndexEntry, OperationResult } from './types.ts';

type Document = Record<string, unknown>;

export interface AuditSources {
  edition?: Document;
  previous?: Document;
  calendar?: Document;
  live?: Document;
  index?: EditionIndexEntry[];
  archives?: Array<{ id: string; generated: string | null; doc: Document }>;
}

export interface SourceAudit {
  source: string;
  asof: string | null;
  status: 'fresh' | 'stale' | 'future' | 'invalid' | 'missing' | 'historical';
  ageSeconds: number | null;
  maxAgeSeconds: number | null;
  completeness: 'complete' | 'partial' | 'empty' | 'missing';
  count: number;
  expected: number | null;
  issues: string[];
  lagDays?: number;
}

export interface OperationAudit {
  checkedAt: string;
  sources: SourceAudit[];
}

const HOUR = 3600;
const DAY = 24 * HOUR;
const EDITION_TTL = 12 * HOUR; // Longest scheduled gap is 21:00 to 08:00 Beijing time.

function object(value: unknown): Document | undefined {
  return isObj(value) ? value : undefined;
}

// Require a timezone for instants and reject calendar rollovers such as February 30.
function timestamp(value: string | null): number {
  if (!value || !/^\d{4}-\d{2}-\d{2}(?:T\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d))?$/.test(value)) return NaN;
  const date = value.slice(0, 10);
  const ms = Date.parse(value);
  return Number.isFinite(ms) && new Date(date).toISOString().startsWith(date) ? ms : NaN;
}

export function auditOperation(result: OperationResult, now: Date, sources: AuditSources): OperationAudit {
  const rows: SourceAudit[] = [];
  const checkedAt = now.toISOString();
  const nowMs = now.getTime();

  function record(
    source: string,
    time: unknown,
    maxAgeSeconds: number | null,
    count: number | undefined,
    expected: number | null = null,
    issues: string[] = [],
  ): SourceAudit {
    const asof = label(time);
    const elapsed = nowMs - timestamp(asof);
    const ageSeconds = Number.isFinite(elapsed) ? Math.floor(elapsed / 1000) : null;
    let status: SourceAudit['status'] = 'fresh';
    if (count === undefined || time == null || time === '') status = 'missing';
    else if (ageSeconds === null) status = 'invalid';
    else if (elapsed < 0) status = 'future';
    else if (maxAgeSeconds === null) status = 'historical';
    else if (elapsed > maxAgeSeconds * 1000) status = 'stale';

    let completeness: SourceAudit['completeness'] = 'complete';
    if (count === undefined) completeness = 'missing';
    else if (issues.length || (expected !== null && count !== expected)) completeness = 'partial';
    else if (!count) completeness = 'empty';

    const row = { source, asof, status, ageSeconds, maxAgeSeconds, completeness, count: count ?? 0, expected, issues };
    rows.push(row);
    return row;
  }

  function stories(source: string, doc: Document | undefined, historical: boolean, entry?: EditionIndexEntry) {
    const raw = doc?.stories;
    const declared = object(doc?.stats)?.stories ?? entry?.stories;
    const expected = typeof declared === 'number' && declared >= 0 ? declared : null;
    const count = Array.isArray(raw) ? raw.filter(item => label(object(item)?.title)).length : undefined;
    const issues: string[] = [];
    if (Array.isArray(raw) && count !== raw.length) issues.push('invalid_story');
    if (entry && doc && doc.id !== entry.id) issues.push('edition_id_mismatch');
    if (entry && entry.stories > 0 && expected !== entry.stories) issues.push('index_count_mismatch');
    record(source, doc?.generated, historical ? null : EDITION_TTL, count, expected, issues);
  }

  function chokepoints(doc: Document | undefined, historical: boolean, source = 'chokepoints') {
    const raw = object(doc?.data)?.chokepoints;
    const names = new Set<string>();
    const issues = new Set<string>();
    let oldest: string | null = null;
    let oldestMs = Infinity;
    let future: string | null = null;
    let lagDays: number | undefined;
    for (const item of Array.isArray(raw) ? raw : []) {
      const point = object(item);
      const name = label(point?.name)?.toLowerCase();
      if (!name || names.has(name)) issues.add('invalid_or_duplicate_name');
      else names.add(name);
      if (typeof point?.week !== 'number' || !Number.isFinite(point.week) || point.week < 0 ||
          typeof point.base !== 'number' || !Number.isFinite(point.base) || point.base <= 0) issues.add('missing_traffic');
      const lag = point?.lag_days;
      if (typeof lag === 'number' && Number.isInteger(lag) && lag >= 0) lagDays = Math.max(lagDays ?? 0, lag);
      else issues.add('invalid_lag');
      const date = label(point?.asof);
      const ms = timestamp(date);
      if (!Number.isFinite(ms)) issues.add('invalid_asof');
      else if (ms > nowMs) {
        issues.add('future_asof');
        future = date;
      } else if (ms < oldestMs) {
        oldest = date;
        oldestMs = ms;
      }
    }
    // Date-only observations can be nearly two days older than the published lag.
    const ttl = (Math.min(lagDays ?? 6, 10) + 2) * DAY;
    const row = record(source, future ?? oldest, historical ? null : ttl,
      Array.isArray(raw) ? names.size : undefined, 28, [...issues]);
    if (!future && issues.has('invalid_asof')) row.status = 'invalid';
    if (names.size && !issues.has('invalid_lag')) row.lagDays = lagDays;
  }

  function quotes(source: string, time: unknown, ttl: number | null, feed: Document | undefined, groups: Document) {
    let count = 0;
    const issues: string[] = [];
    for (const [key, items] of Object.entries(groups)) {
      const values = Array.isArray(items) ? items : [];
      const valid = values.filter(item => {
        const quote = object(item);
        return key === 'pairs' ? label(quote?.pair) && Number.isFinite(quote?.rate)
          : Number.isFinite(quote?.price);
      });
      count += valid.length;
      if (!valid.length || valid.length < values.length) issues.push(key);
    }
    record(source, time, ttl, feed && count, null, feed ? issues : []);
  }

  function editionQuotes(doc: Document | undefined, historical: boolean, prefix = '') {
    const data = object(doc?.data);
    const markets = object(data?.markets);
    const fx = object(data?.fx);
    quotes(prefix + 'markets', markets?.asof, historical ? null : EDITION_TTL, markets, {
      indices: markets?.indices,
      world: markets?.world,
      commodities: markets?.commodities,
      crypto: markets?.crypto,
      dxy: [markets?.dxy],
    });
    quotes(prefix + 'fx', fx?.asof ?? fx?.to, historical ? null : 3 * DAY, fx, { pairs: fx?.pairs });
  }

  const { edition, previous, calendar, live, index, archives } = sources;
  switch (result.operation) {
    case 'get_global_brief': {
      const historical = Boolean(result.filters.editionId);
      stories('edition', edition, historical);
      if (previous) stories('previous', previous, true);
      chokepoints(edition, historical);
      if (previous) {
        chokepoints(previous, true, 'previous/chokepoints');
        editionQuotes(edition, historical);
        editionQuotes(previous, true, 'previous/');
      }
      break;
    }
    case 'get_macro_calendar':
    case 'get_earnings_calendar': {
      const key = result.operation === 'get_macro_calendar' ? 'economic' : 'earnings';
      const raw = calendar?.[key];
      const issues: string[] = [];
      const count = Array.isArray(raw) ? raw.filter(item => {
        const event = object(item);
        return key === 'economic' ? label(event?.title) ?? label(event?.title_en)
          : label(event?.symbol) ?? label(event?.ticker);
      }).length : undefined;
      if (Array.isArray(raw) && count !== raw.length) issues.push('invalid_event');
      if (calendar && !label(object(calendar.sources)?.[key])) issues.push('missing_provider');
      const window = object(calendar?.window);
      const from = timestamp(label(window?.from));
      const to = timestamp(label(window?.to));
      if (calendar && !(from < to)) issues.push('invalid_window');
      else if (nowMs < from || nowMs > to) issues.push('outside_window');
      record(key, calendar?.asof, HOUR, count, null, issues);
      break;
    }
    case 'get_market_pulse': {
      quotes('market-live', live?.asof, 15 * 60, live, {
        cn: object(live?.cn)?.indices,
        us: object(live?.us)?.indices,
      });
      editionQuotes(edition, false);
      break;
    }
    case 'search_world_events': {
      const targets = index?.slice(0, result.lookbackEditions);
      const byId = new Map(archives?.map(item => [item.id, item.doc]));
      const missing = targets?.filter(entry => !byId.has(entry.id)).map(entry => entry.id);
      record('index', index?.[0]?.generated, EDITION_TTL, index?.length, null, missing);
      for (const entry of targets ?? []) {
        stories('archive/' + entry.id, byId.get(entry.id), true, entry);
      }
      if (archives?.length) chokepoints(archives[0]?.doc, false);
      break;
    }
  }
  return { checkedAt, sources: rows };
}
