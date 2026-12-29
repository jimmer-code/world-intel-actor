import type { Coordinates, NormalizedChokepoint, NormalizedStory, StorySource } from './types.ts';

export function isObj(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function asStr(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function asNum(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function toCoordinates(latVal: unknown, lngVal: unknown): Coordinates | null {
  const lat = asNum(latVal);
  const lng = asNum(lngVal);
  if (lat === null || lng === null) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return { lat, lng };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function normalizeSource(raw: unknown): StorySource | null {
  if (!isObj(raw)) return null;
  const name = asStr(raw['name']) ?? 'Unknown';
  const title = asStr(raw['title']) ?? '';
  const url = asStr(raw['url']);
  if (!title && !url) return null;
  return {
    name,
    title,
    url: url && /^https?:\/\//i.test(url) ? url : null,
    zh: raw['zh'] === true,
    publishedAt: asStr(raw['published_at']) ?? asStr(raw['publishedAt']),
  };
}

function normalizeScores(raw: unknown): Record<string, number | string | null> | null {
  if (!isObj(raw)) return null;
  const out: Record<string, number | string | null> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
    else if (typeof v === 'string') out[k] = v;
    else if (v === null) out[k] = null;
  }
  return Object.keys(out).length > 0 ? out : null;
}

export function normalizeStory(raw: unknown, fallbackIndex: number): NormalizedStory {
  const rec = isObj(raw) ? raw : {};
  const sourcesRaw = Array.isArray(rec['sources']) ? rec['sources'] : [];
  const sources: StorySource[] = [];
  for (const s of sourcesRaw) {
    const norm = normalizeSource(s);
    if (norm) sources.push(norm);
  }
  const scores = normalizeScores(rec['scores']);
  const importance = asNum(rec['imp']) ?? (scores ? asNum(scores['importance']) : null);
  return {
    id: asNum(rec['id']) ?? fallbackIndex,
    eventKey: asStr(rec['event_key']) ?? asStr(rec['eventKey']),
    title: asStr(rec['title']) ?? '',
    brief: asStr(rec['brief']) ?? '',
    why: asStr(rec['why']) ?? '',
    category: asStr(rec['cat']) ?? asStr(rec['category']),
    region: asStr(rec['region']),
    importance,
    scores,
    tier: asStr(rec['tier']),
    status: asStr(rec['status']),
    severity: asStr(rec['severity']),
    isChina: rec['is_china'] === true,
    place: asStr(rec['place']),
    country: asStr(rec['country']),
    iso3: asStr(rec['iso3']),
    coordinates: toCoordinates(rec['lat'], rec['lng']),
    thread: asStr(rec['thread']),
    marketReaction: asStr(rec['market_reaction']) ?? asStr(rec['marketReaction']),
    watchNext: asStr(rec['watch_next']) ?? asStr(rec['watchNext']),
    sourceCount: asNum(rec['n']) ?? sources.length,
    sources,
    firstSeen: asStr(rec['first_seen']) ?? asStr(rec['firstSeen']),
    firstPublishedAt: asStr(rec['first_published_at']) ?? asStr(rec['firstPublishedAt']),
    publishedAt: asStr(rec['published_at']) ?? asStr(rec['publishedAt']),
  };
}

export function normalizeChokepoint(raw: unknown): NormalizedChokepoint | null {
  if (!isObj(raw)) return null;
  const name = asStr(raw['name']);
  if (!name) return null;
  const week = asNum(raw['week']);
  const base = asNum(raw['base']);
  const deviationPct = week !== null && base !== null && base > 0 ? round2(((week - base) / base) * 100) : null;
  return {
    name,
    nameZh: asStr(raw['name_zh']),
    coordinates: toCoordinates(raw['lat'], raw['lng']),
    week,
    base,
    deviationPct,
    tanker: asNum(raw['tanker']),
    container: asNum(raw['container']),
    asof: asStr(raw['asof']),
    lagDays: asNum(raw['lag_days']),
  };
}
