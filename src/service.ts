import { validateEditionId, type WorldDataClient } from './client.ts';
import {
  UpstreamError,
  ValidationError,
  type CommodityQuote,
  type Coordinates,
  type EarningsCalendarResult,
  type EarningsRelease,
  type EditionDelta,
  type FxPairQuote,
  type GlobalBriefResult,
  type IndexQuote,
  type MacroCalendarResult,
  type MacroRelease,
  type MarketPulseResult,
  type MarketSessionBlock,
  type NormalizedChokepoint,
  type NormalizedQuake,
  type NormalizedStory,
  type NormalizedThread,
  type OperationName,
  type OperationResult,
  type SearchEventHit,
  type SearchWorldEventsResult,
  type StorySource,
} from './types.ts';

const VALID_CATEGORIES = new Set(['economy', 'tech', 'politics', 'conflict', 'disaster']);
const VALID_IMPACTS = new Set(['high', 'medium', 'low']);

const COUNTRY_ALIASES: Record<string, string[]> = {
  US: ['US', 'USA', '美国'],
  USA: ['US', 'USA', '美国'],
  CN: ['CN', 'CHN', '中国'],
  CHN: ['CN', 'CHN', '中国'],
  EU: ['EU', 'EUR', 'EMU', '欧元区', '欧盟'],
  EUR: ['EU', 'EUR', 'EMU', '欧元区', '欧盟'],
  UK: ['UK', 'GB', 'GBR', '英国'],
  GB: ['UK', 'GB', 'GBR', '英国'],
  JP: ['JP', 'JPN', '日本'],
  DE: ['DE', 'DEU', '德国'],
  FR: ['FR', 'FRA', '法国'],
  CA: ['CA', 'CAN', '加拿大'],
  AU: ['AU', 'AUS', '澳大利亚'],
  KR: ['KR', 'KOR', '韩国'],
  HK: ['HK', 'HKG', '中国香港', '香港'],
};

/**
 * Small transparent bilingual keyword map so English quant/agent queries also
 * match Chinese-language headlines/briefs in world.acity.me editions.
 */
const BILINGUAL_QUERY_ALIASES: Record<string, string[]> = {
  chip: ['芯片', '半导体'],
  chips: ['芯片', '半导体'],
  semiconductor: ['芯片', '半导体'],
  semiconductors: ['芯片', '半导体'],
  taiwan: ['台湾', '台海'],
  tariff: ['关税', '贸易战'],
  tariffs: ['关税', '贸易战'],
  trade: ['贸易', '经贸', '关税', '休战'],
  fed: ['美联储', 'fomc'],
  fomc: ['美联储', 'fomc'],
  oil: ['原油', '石油', '布伦特', 'wti'],
  crude: ['原油', '布伦特', 'wti'],
  gold: ['黄金'],
  'red sea': ['红海', '曼德海峡', '苏伊士', '胡塞'],
  hormuz: ['霍尔木兹'],
  suez: ['苏伊士'],
  panama: ['巴拿马'],
  malacca: ['马六甲'],
  china: ['中国', '中方', '北京'],
  japan: ['日本', '日方', '东京'],
  ukraine: ['乌克兰', '乌欧', '基辅'],
  russia: ['俄罗斯', '俄乌', '克宫'],
  inflation: ['通胀', 'cpi'],
  cpi: ['通胀', 'cpi'],
  rate: ['利率', '降息', '加息'],
  rates: ['利率', '降息', '加息'],
  sanction: ['制裁', '管制'],
  sanctions: ['制裁', '管制'],
  ai: ['人工智能', 'ai'],
  bank: ['银行', '央行'],
  banks: ['银行', '央行'],
};

function isObj(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asStr(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function asNum(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function asBool(value: unknown, fallback = false): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const low = value.trim().toLowerCase();
    if (low === 'true' || low === '1' || low === 'yes') return true;
    if (low === 'false' || low === '0' || low === 'no') return false;
  }
  return fallback;
}

function parseIntClamped(
  value: unknown,
  field: string,
  opts: { defaultValue: number; min: number; max: number },
): number {
  if (value === undefined || value === null || value === '') return opts.defaultValue;
  const num = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN;
  if (!Number.isInteger(num) || num < opts.min || num > opts.max) {
    throw new ValidationError(
      `Parameter '${field}' must be an integer between ${opts.min} and ${opts.max}.`,
      field,
    );
  }
  return num;
}

function toCoordinates(latVal: unknown, lngVal: unknown): Coordinates | null {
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

function normalizeChokepoint(raw: unknown): NormalizedChokepoint | null {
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

function normalizeQuake(raw: unknown): NormalizedQuake | null {
  if (!isObj(raw)) return null;
  const place = asStr(raw['place']) ?? asStr(raw['place_zh']);
  if (!place) return null;
  return {
    mag: asNum(raw['mag']),
    place,
    placeZh: asStr(raw['place_zh']),
    coordinates: toCoordinates(raw['lat'], raw['lng']),
    depthKm: asNum(raw['depth']),
    time: asStr(raw['time']),
  };
}

function normalizeThread(raw: unknown): NormalizedThread | null {
  if (!isObj(raw)) return null;
  const id = asStr(raw['id']);
  const name = asStr(raw['name']);
  if (!id || !name) return null;
  const storyIds = Array.isArray(raw['story_ids'])
    ? raw['story_ids'].filter((v): v is number => typeof v === 'number' && Number.isInteger(v))
    : [];
  const historyRaw = Array.isArray(raw['history']) ? raw['history'] : [];
  const history: Array<{ edition: string; note: string }> = [];
  for (const h of historyRaw) {
    if (!isObj(h)) continue;
    const edition = asStr(h['edition']);
    const note = asStr(h['note']);
    if (edition && note) history.push({ edition, note });
  }
  return {
    id,
    name,
    note: asStr(raw['note']) ?? '',
    storyIds,
    history,
  };
}

function extractEditionDelta(edition: Record<string, unknown>, stories: NormalizedStory[]): EditionDelta {
  const stats = isObj(edition['stats']) ? edition['stats'] : null;
  const rawDelta = stats && isObj(stats['delta'])
    ? stats['delta']
    : isObj(edition['edition_delta'])
      ? edition['edition_delta']
      : null;

  if (rawDelta) {
    return {
      new: asNum(rawDelta['new']) ?? 0,
      developing: asNum(rawDelta['developing']) ?? 0,
      ongoing: asNum(rawDelta['ongoing']) ?? 0,
      source: 'stats.delta',
    };
  }

  let fresh = 0;
  let developing = 0;
  let ongoing = 0;
  for (const s of stories) {
    if (s.status === 'new') fresh++;
    else if (s.status === 'developing') developing++;
    else if (s.status === 'ongoing') ongoing++;
  }
  return { new: fresh, developing, ongoing, source: 'derived' };
}

function matchesRegionFilter(story: NormalizedStory, filter: string): boolean {
  const needle = filter.trim().toLowerCase();
  if (!needle) return true;
  const aliases = COUNTRY_ALIASES[needle.toUpperCase()] ?? [];
  const candidates = [story.region, story.iso3, story.country, story.place]
    .filter((v): v is string => v !== null)
    .map(v => v.toLowerCase());
  if (candidates.some(c => c.includes(needle))) return true;
  return aliases.some(alias => {
    const low = alias.toLowerCase();
    return candidates.some(c => c === low || c.includes(low));
  });
}

function toIntArray(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((v): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0);
}

function normalizeIndexQuote(raw: unknown, includeSpark: boolean): IndexQuote | null {
  if (!isObj(raw)) return null;
  const name = asStr(raw['name']);
  if (!name) return null;
  const quote: IndexQuote = {
    id: asStr(raw['id']),
    name,
    ...(raw['iso'] !== undefined ? { iso: asStr(raw['iso']) } : {}),
    ...(raw['region'] !== undefined ? { region: asStr(raw['region']) } : {}),
    price: asNum(raw['price']),
    prevClose: asNum(raw['prev_close']) ?? asNum(raw['prevClose']),
    change: asNum(raw['change']),
    changePct: asNum(raw['change_pct']) ?? asNum(raw['changePct']),
    high: asNum(raw['high']),
    low: asNum(raw['low']),
    tradeDate: asStr(raw['trade_date']) ?? asStr(raw['tradeDate']),
    session: asStr(raw['session']),
    timeBj: asStr(raw['time_bj']) ?? asStr(raw['bj_time']),
  };
  if (includeSpark && Array.isArray(raw['spark'])) {
    quote.spark = raw['spark'].filter(
      (pt): pt is [number, number] =>
        Array.isArray(pt) && pt.length === 2 && typeof pt[0] === 'number' && typeof pt[1] === 'number',
    );
  }
  return quote;
}

function normalizeSessionBlock(raw: unknown, includeSpark: boolean): MarketSessionBlock | null {
  if (!isObj(raw)) return null;
  const indicesRaw = Array.isArray(raw['indices']) ? raw['indices'] : [];
  const indices: IndexQuote[] = [];
  for (const item of indicesRaw) {
    const q = normalizeIndexQuote(item, includeSpark);
    if (q) indices.push(q);
  }
  const hoursRaw = Array.isArray(raw['hours_bj']) ? raw['hours_bj'] : null;
  return {
    session: asStr(raw['session']),
    tradeDate: asStr(raw['trade_date']),
    quoteTimeBj: asStr(raw['quote_time_bj']),
    hoursBj: hoursRaw ? hoursRaw.filter((h): h is string => typeof h === 'string') : null,
    closeBj: asStr(raw['close_bj']),
    turnoverBn: asNum(raw['turnover_bn']),
    indices,
  };
}

function normalizeCommodity(raw: unknown): CommodityQuote | null {
  if (!isObj(raw)) return null;
  const name = asStr(raw['name']);
  if (!name) return null;
  return {
    id: asStr(raw['id']),
    name,
    price: asNum(raw['price']),
    prevClose: asNum(raw['prev_close']),
    changePct: asNum(raw['change_pct']),
    unit: asStr(raw['unit']),
    venue: asStr(raw['venue']),
    instrument: asStr(raw['instrument']),
    session: asStr(raw['session']),
    tradeDate: asStr(raw['trade_date']),
    timeBj: asStr(raw['bj_time']) ?? asStr(raw['time_bj']),
  };
}

interface SearchTermPlan {
  groups: string[][];
  expandedTerms: string[];
}

function buildSearchTermPlan(rawQuery: string): SearchTermPlan {
  const lowered = rawQuery.trim().toLowerCase();
  const flat = new Set<string>([lowered]);

  // If the full phrase itself is a known bilingual alias (e.g. "red sea"), match as one OR group.
  const phraseAliases = BILINGUAL_QUERY_ALIASES[lowered];
  if (phraseAliases) {
    const group = [lowered, ...phraseAliases.map(a => a.toLowerCase())];
    for (const term of group) flat.add(term);
    return { groups: [group], expandedTerms: [...flat] };
  }

  const tokens = lowered.split(/[\s,;/]+/).filter(Boolean);
  if (tokens.length <= 1) {
    const aliases = BILINGUAL_QUERY_ALIASES[lowered] ?? [];
    const group = [lowered, ...aliases.map(a => a.toLowerCase())];
    for (const term of group) flat.add(term);
    return { groups: [group], expandedTerms: [...flat] };
  }

  // Multi-word queries require each token (or one of its bilingual aliases) to match,
  // unless the exact full phrase appears verbatim in the haystack.
  const groups = tokens.map(tok => {
    const aliases = BILINGUAL_QUERY_ALIASES[tok] ?? [];
    const g = [tok, ...aliases.map(a => a.toLowerCase())];
    for (const term of g) flat.add(term);
    return g;
  });
  return { groups, expandedTerms: [...flat] };
}

function storySearchHaystack(story: NormalizedStory): string {
  const parts = [
    story.title,
    story.brief,
    story.why,
    story.marketReaction,
    story.watchNext,
    story.place,
    story.country,
    story.iso3,
    story.region,
    story.category,
    story.thread,
    ...story.sources.flatMap(s => [s.name, s.title]),
  ];
  return parts.filter((p): p is string => typeof p === 'string' && p.length > 0).join('\n').toLowerCase();
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function termMatchesHaystack(haystack: string, term: string): boolean {
  if (!term) return false;
  // Prevent ultra-short ASCII tokens like "ai" from matching inside "container"/"taiwan",
  // while still matching "AI芯片" and "AI chips".
  if (/^[a-z0-9]{1,2}$/.test(term)) {
    return new RegExp(`(?<![a-z0-9])${escapeRegExp(term)}(?![a-z0-9])`).test(haystack);
  }
  return haystack.includes(term);
}

function matchesSearchPlan(haystack: string, rawLower: string, plan: SearchTermPlan): boolean {
  if (rawLower.length > 0 && haystack.includes(rawLower)) return true;
  return plan.groups.every(group => group.some(term => termMatchesHaystack(haystack, term)));
}

export async function getGlobalBrief(
  client: WorldDataClient,
  rawParams: Record<string, unknown> = {},
): Promise<GlobalBriefResult> {
  const rawEditionId = asStr(rawParams['editionId']);
  const editionId = rawEditionId ? validateEditionId(rawEditionId) : null;

  const rawCategory = asStr(rawParams['category']);
  const category = rawCategory ? rawCategory.toLowerCase() : null;
  if (category && !VALID_CATEGORIES.has(category)) {
    throw new ValidationError(
      `Invalid category '${rawCategory}'. Expected one of: ${[...VALID_CATEGORIES].join(', ')}.`,
      'category',
    );
  }

  const region = asStr(rawParams['region']);
  const limit = parseIntClamped(rawParams['limit'], 'limit', {
    defaultValue: 28,
    min: 1,
    max: 100,
  });

  const edition = editionId ? await client.getEdition(editionId) : await client.getLatestEdition();
  const sourceUrl = editionId
    ? client.urlFor(`editions/${encodeURIComponent(editionId)}.json`)
    : client.urlFor('latest.json');

  const storiesRaw = Array.isArray(edition['stories']) ? edition['stories'] : [];
  const allStories = storiesRaw.map((s, idx) => normalizeStory(s, idx));
  const byId = new Map<number, NormalizedStory>();
  allStories.forEach((s, idx) => {
    byId.set(s.id ?? idx, s);
    byId.set(idx, byId.get(idx) ?? s);
  });

  const topIds = toIntArray(edition['top']);
  const fiveBigThings = (
    topIds.length > 0
      ? topIds.map(idx => allStories[idx] ?? byId.get(idx)).filter((s): s is NormalizedStory => s !== undefined)
      : allStories.slice(0, 5)
  ).slice(0, 5);

  let filtered = allStories;
  if (category) {
    filtered = filtered.filter(s => s.category?.toLowerCase() === category);
  }
  if (region) {
    filtered = filtered.filter(s => matchesRegionFilter(s, region));
  }
  const stories = filtered.slice(0, limit);

  const stats = isObj(edition['stats']) ? edition['stats'] : {};
  const data = isObj(edition['data']) ? edition['data'] : {};

  const threads = (Array.isArray(edition['threads']) ? edition['threads'] : [])
    .map(normalizeThread)
    .filter((t): t is NormalizedThread => t !== null);

  const chokepoints = (Array.isArray(data['chokepoints']) ? data['chokepoints'] : [])
    .map(normalizeChokepoint)
    .filter((c): c is NormalizedChokepoint => c !== null);

  const quakes = (Array.isArray(data['quakes']) ? data['quakes'] : [])
    .map(normalizeQuake)
    .filter((q): q is NormalizedQuake => q !== null);

  const fedRates = isObj(data['fed_rates']) ? data['fed_rates'] : null;
  const generated = asStr(edition['generated']);
  const headline = asStr(edition['headline']) ?? '';
  const editionDelta = extractEditionDelta(edition, allStories);

  return {
    operation: 'get_global_brief',
    asof: generated,
    summary: headline || `Global brief with ${stories.length} stories.`,
    resultCount: stories.length,
    edition: {
      id: asStr(edition['id']) ?? editionId,
      version: asNum(edition['version']),
      editionType: asStr(edition['edition_type']),
      generated,
      headline,
      headlineChina: asStr(edition['headline_china']),
      model: asStr(edition['model']),
      stats: {
        headlines: asNum(stats['headlines']),
        feeds: asNum(stats['feeds']),
        stories: asNum(stats['stories']) ?? allStories.length,
        links: asNum(stats['links']),
        deepStories: asNum(stats['deep_stories']),
      },
    },
    editionDelta,
    fiveBigThings,
    topWorldIds: toIntArray(edition['top_world']),
    topChinaIds: toIntArray(edition['top_china']),
    stories,
    filters: { editionId, category, region, limit },
    threads,
    chokepoints,
    quakes,
    fedRates,
    sourceUrl,
  };
}

export async function getMacroCalendar(
  client: WorldDataClient,
  rawParams: Record<string, unknown> = {},
  now: () => Date = () => new Date(),
): Promise<MacroCalendarResult> {
  const country = asStr(rawParams['country']);
  const rawImpact = asStr(rawParams['impact']);
  const impact = rawImpact ? rawImpact.toLowerCase() : null;
  if (impact && !VALID_IMPACTS.has(impact)) {
    throw new ValidationError(
      `Invalid impact '${rawImpact}'. Expected one of: low, medium, high.`,
      'impact',
    );
  }
  const upcomingOnly = asBool(rawParams['upcomingOnly'], false);

  const cal = await client.getCalendarLive();
  const windowObj = isObj(cal['window']) ? cal['window'] : {};
  const sourcesObj = isObj(cal['sources']) ? cal['sources'] : {};
  const rawEco = Array.isArray(cal['economic']) ? cal['economic'] : [];
  const nowMs = now().getTime();

  const releases: MacroRelease[] = [];
  for (const item of rawEco) {
    if (!isObj(item)) continue;
    const title = asStr(item['title']) ?? asStr(item['title_en']);
    if (!title) continue;
    releases.push({
      id: asStr(item['id']) ?? `${asStr(item['country']) ?? 'xx'}-${asStr(item['release_at']) ?? title}`,
      releaseAt: asStr(item['release_at']),
      timeBj: asStr(item['time_bj']),
      country: asStr(item['country']),
      countryZh: asStr(item['country_zh']),
      title,
      titleEn: asStr(item['title_en']),
      impact: asStr(item['impact'])?.toLowerCase() ?? null,
      forecast: asStr(item['forecast']),
      previous: asStr(item['previous']),
      actual: asStr(item['actual']),
      revised: asStr(item['revised']),
      surprise: asStr(item['surprise']),
      surpriseZh: asStr(item['surprise_zh']),
      status: asStr(item['status'])?.toLowerCase() ?? null,
      source: asStr(item['source']),
    });
  }

  let filtered = releases;
  if (country) {
    const key = country.toUpperCase();
    const aliases = (COUNTRY_ALIASES[key] ?? [country]).map(v => v.toLowerCase());
    filtered = filtered.filter(r => {
      const c = r.country?.toLowerCase() ?? '';
      const cz = r.countryZh?.toLowerCase() ?? '';
      return aliases.some(a => c === a || cz === a || cz.includes(a));
    });
  }
  if (impact) {
    filtered = filtered.filter(r => r.impact === impact);
  }
  if (upcomingOnly) {
    filtered = filtered.filter(r => {
      if (r.status === 'upcoming') return true;
      if (r.status === 'released' || r.actual !== null) return false;
      if (!r.releaseAt) return false;
      const ms = Date.parse(r.releaseAt);
      return Number.isFinite(ms) && ms > nowMs;
    });
  }

  const asof = asStr(cal['asof']);
  return {
    operation: 'get_macro_calendar',
    asof,
    summary: `${filtered.length} economic release(s) in calendar window${country ? ` for ${country.toUpperCase()}` : ''}.`,
    resultCount: filtered.length,
    mode: asStr(cal['mode']),
    nextReleaseAt: asStr(cal['next_release_at']),
    window: { from: asStr(windowObj['from']), to: asStr(windowObj['to']) },
    source: asStr(sourcesObj['economic']),
    filters: { country: country ? country.toUpperCase() : null, impact, upcomingOnly },
    releases: filtered,
    sourceUrl: client.urlFor('calendar-live.json'),
  };
}

export async function getEarningsCalendar(
  client: WorldDataClient,
  rawParams: Record<string, unknown> = {},
  now: () => Date = () => new Date(),
): Promise<EarningsCalendarResult> {
  const rawTicker = asStr(rawParams['ticker']) ?? asStr(rawParams['symbol']);
  const ticker = rawTicker ? rawTicker.replace(/^\$/, '').toUpperCase() : null;
  const upcomingOnly = asBool(rawParams['upcomingOnly'], false);

  const cal = await client.getCalendarLive();
  const windowObj = isObj(cal['window']) ? cal['window'] : {};
  const sourcesObj = isObj(cal['sources']) ? cal['sources'] : {};
  const rawEarnings = Array.isArray(cal['earnings']) ? cal['earnings'] : [];
  const nowMs = now().getTime();

  const earnings: EarningsRelease[] = [];
  for (const item of rawEarnings) {
    if (!isObj(item)) continue;
    const symbol = (asStr(item['symbol']) ?? asStr(item['ticker']) ?? '').toUpperCase();
    if (!symbol) continue;
    const companyEn = asStr(item['name_en']) ?? asStr(item['company']);
    const companyZh = asStr(item['name']);
    const revEst = asNum(item['revenue_estimate']) ?? asNum(item['revenue_forecast'])
      ?? asStr(item['revenue_estimate']) ?? asStr(item['revenue_forecast']);
    const revAct = asNum(item['revenue_actual']) ?? asStr(item['revenue_actual']);

    earnings.push({
      id: asStr(item['id']) ?? `earn-${symbol}-${asStr(item['date']) ?? 'tbd'}`,
      symbol,
      company: companyEn ?? companyZh ?? symbol,
      companyZh,
      date: asStr(item['date']),
      releaseAt: asStr(item['release_at']),
      timeBj: asStr(item['time_bj']),
      session: asStr(item['session']),
      sessionZh: asStr(item['session_zh']),
      marketCapB: asNum(item['market_cap_b']),
      fiscalQuarter: asStr(item['fiscal_quarter']),
      epsForecast: asStr(item['eps_forecast']) ?? (asNum(item['eps_forecast']) !== null ? String(item['eps_forecast']) : null),
      epsActual: asStr(item['eps_actual']) ?? (asNum(item['eps_actual']) !== null ? String(item['eps_actual']) : null),
      revenueEstimate: revEst,
      revenueActual: revAct,
      surprisePct: asNum(item['surprise_pct']),
      surprise: asStr(item['surprise']),
      surpriseZh: asStr(item['surprise_zh']),
      status: asStr(item['status'])?.toLowerCase() ?? null,
    });
  }

  let filtered = earnings;
  if (ticker) {
    filtered = filtered.filter(e => e.symbol === ticker || e.symbol.startsWith(ticker));
  }
  if (upcomingOnly) {
    filtered = filtered.filter(e => {
      if (e.status === 'upcoming') return true;
      if (e.status === 'released' || e.epsActual !== null) return false;
      if (!e.releaseAt) return true;
      const ms = Date.parse(e.releaseAt);
      return Number.isFinite(ms) && ms > nowMs;
    });
  }

  const hasAnyRevenue = filtered.some(e => e.revenueEstimate !== null || e.revenueActual !== null);
  const asof = asStr(cal['asof']);
  return {
    operation: 'get_earnings_calendar',
    asof,
    summary: filtered.length > 0
      ? `${filtered.length} earnings release(s) in calendar window${ticker ? ` matching ${ticker}` : ''}.`
      : 'No earnings releases matched the current live calendar window.',
    resultCount: filtered.length,
    mode: asStr(cal['mode']),
    nextReleaseAt: asStr(cal['next_release_at']),
    window: { from: asStr(windowObj['from']), to: asStr(windowObj['to']) },
    source: asStr(sourcesObj['earnings']),
    filters: { ticker, upcomingOnly },
    earnings: filtered,
    note: !hasAnyRevenue && filtered.length > 0
      ? 'Upstream TradingView calendar feed provides EPS estimates/actuals; revenueEstimate is null when omitted upstream.'
      : null,
    sourceUrl: client.urlFor('calendar-live.json'),
  };
}

export async function getMarketPulse(
  client: WorldDataClient,
  rawParams: Record<string, unknown> = {},
): Promise<MarketPulseResult> {
  const includeSpark = asBool(rawParams['includeSpark'], false);
  const includeSeries = asBool(rawParams['includeSeries'], false);

  const [liveRes, editionRes] = await Promise.allSettled([
    client.getMarketLive(),
    client.getLatestEdition(),
  ]);

  if (liveRes.status === 'rejected' && editionRes.status === 'rejected') {
    const reason = liveRes.reason instanceof Error ? liveRes.reason.message : String(liveRes.reason);
    throw new UpstreamError(`Failed to fetch both market-live.json and latest.json: ${reason}`);
  }

  const warnings: string[] = [];
  const sourceUrls: string[] = [];
  const live = liveRes.status === 'fulfilled' ? liveRes.value : null;
  const edition = editionRes.status === 'fulfilled' ? editionRes.value : null;

  if (live) sourceUrls.push(client.urlFor('market-live.json'));
  else warnings.push(`market-live.json unavailable: ${liveRes.status === 'rejected' ? String(liveRes.reason) : 'unknown'}`);

  if (edition) sourceUrls.push(client.urlFor('latest.json'));
  else warnings.push(`latest.json unavailable: ${editionRes.status === 'rejected' ? String(editionRes.reason) : 'unknown'}`);

  const cn = live ? normalizeSessionBlock(live['cn'], includeSpark) : null;
  const us = live ? normalizeSessionBlock(live['us'], includeSpark) : null;

  let nationalTeamPulse: Record<string, unknown> | null = null;
  if (live && isObj(live['nt'])) {
    if (includeSeries) {
      nationalTeamPulse = { ...live['nt'] };
    } else {
      const copy: Record<string, unknown> = { ...live['nt'] };
      delete copy['series'];
      nationalTeamPulse = copy;
    }
  }

  const data = edition && isObj(edition['data']) ? edition['data'] : {};
  const markets = isObj(data['markets']) ? data['markets'] : {};
  const fxObj = isObj(data['fx']) ? data['fx'] : {};

  const globalIndices = (Array.isArray(markets['indices']) ? markets['indices'] : [])
    .map(item => normalizeIndexQuote(item, false))
    .filter((q): q is IndexQuote => q !== null);

  const worldIndices = (Array.isArray(markets['world']) ? markets['world'] : [])
    .map(item => normalizeIndexQuote(item, false))
    .filter((q): q is IndexQuote => q !== null);

  const commodities = (Array.isArray(markets['commodities']) ? markets['commodities'] : [])
    .map(normalizeCommodity)
    .filter((c): c is CommodityQuote => c !== null);

  const crypto = (Array.isArray(markets['crypto']) ? markets['crypto'] : [])
    .map(item => {
      if (!isObj(item)) return null;
      const name = asStr(item['name']);
      if (!name) return null;
      return {
        id: asStr(item['id']),
        name,
        price: asNum(item['price']),
        changePct: asNum(item['change_pct']),
        unit: asStr(item['unit']),
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  const rawDxy = isObj(markets['dxy']) ? markets['dxy'] : null;
  const dxy = rawDxy
    ? {
        name: asStr(rawDxy['name']) ?? '美元指数',
        price: asNum(rawDxy['price']),
        prevClose: asNum(rawDxy['prev_close']),
        changePct: asNum(rawDxy['change_pct']),
        timeBj: asStr(rawDxy['bj_time']),
        source: asStr(rawDxy['source']),
      }
    : null;

  const pairs: FxPairQuote[] = (Array.isArray(fxObj['pairs']) ? fxObj['pairs'] : [])
    .map(item => {
      if (!isObj(item)) return null;
      const pair = asStr(item['pair']);
      if (!pair) return null;
      return {
        pair,
        name: asStr(item['name']),
        rate: asNum(item['rate']),
        changePct: asNum(item['change_pct']),
      };
    })
    .filter((x): x is FxPairQuote => x !== null);

  let cnyRates: Record<string, number> | null = null;
  if (isObj(fxObj['cny_rates'])) {
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(fxObj['cny_rates'])) {
      const n = asNum(v);
      if (n !== null) out[k] = n;
    }
    if (Object.keys(out).length > 0) cnyRates = out;
  }

  const totalQuotes =
    (cn?.indices.length ?? 0)
    + (us?.indices.length ?? 0)
    + globalIndices.length
    + pairs.length
    + commodities.length
    + crypto.length
    + (dxy ? 1 : 0);

  const liveAsof = live ? asStr(live['asof']) : null;
  const editionAsof = edition ? asStr(edition['generated']) : null;
  const summary = `CN session: ${cn?.session ?? 'unknown'}, US session: ${us?.session ?? 'unknown'}, ${commodities.length} commodities, ${pairs.length} FX pairs.`;

  return {
    operation: 'get_market_pulse',
    asof: liveAsof ?? editionAsof,
    summary,
    resultCount: totalQuotes,
    liveAsof,
    liveAsofBj: live ? asStr(live['asof_bj']) : null,
    edition: {
      id: edition ? asStr(edition['id']) : null,
      asof: asStr(markets['asof']) ?? editionAsof,
    },
    cn,
    us,
    globalIndices,
    worldIndices,
    fx: {
      dxy,
      pairs,
      cnyRates,
      asof: asStr(fxObj['asof']) ?? asStr(fxObj['to']),
    },
    commodities,
    crypto,
    nationalTeamPulse,
    warnings,
    sourceUrls,
  };
}

export async function searchWorldEvents(
  client: WorldDataClient,
  rawParams: Record<string, unknown> = {},
): Promise<SearchWorldEventsResult> {
  const query = asStr(rawParams['query']);
  if (!query || query.length > 160) {
    throw new ValidationError(
      "Parameter 'query' is required and must be between 1 and 160 characters.",
      'query',
    );
  }
  const lookbackEditions = parseIntClamped(rawParams['lookbackEditions'], 'lookbackEditions', {
    defaultValue: 4,
    min: 1,
    max: 20,
  });
  const limit = parseIntClamped(rawParams['limit'], 'limit', {
    defaultValue: 30,
    min: 1,
    max: 100,
  });
  const region = asStr(rawParams['region']);
  const rawLower = query.toLowerCase();
  const searchPlan = buildSearchTermPlan(query);
  const expandedTerms = searchPlan.expandedTerms;

  const index = await client.getIndex();
  const targetEntries = index.slice(0, lookbackEditions);
  const warnings: string[] = [];
  const sourceUrls: string[] = [client.urlFor('index.json')];

  // Fetch editions with modest concurrency (4) to stay polite to world.acity.me.
  const fetched: Array<{ id: string; generated: string | null; doc: Record<string, unknown> }> = [];
  const CONCURRENCY = 4;
  for (let i = 0; i < targetEntries.length; i += CONCURRENCY) {
    const chunk = targetEntries.slice(i, i + CONCURRENCY);
    const settled = await Promise.allSettled(
      chunk.map(async entry => {
        const doc = await client.getEdition(entry.id);
        return { id: entry.id, generated: asStr(doc['generated']) ?? entry.generated, doc };
      }),
    );
    settled.forEach((res, idx) => {
      const entry = chunk[idx];
      if (res.status === 'fulfilled') {
        fetched.push(res.value);
        sourceUrls.push(client.urlFor(`editions/${encodeURIComponent(res.value.id)}.json`));
      } else if (entry) {
        warnings.push(`Edition ${entry.id} unavailable: ${res.reason instanceof Error ? res.reason.message : String(res.reason)}`);
      }
    });
  }

  if (fetched.length === 0 && targetEntries.length > 0) {
    throw new UpstreamError('Failed to fetch any archived editions for search.');
  }

  // Sort newest edition first before deduplicating so latest provenance wins.
  fetched.sort((a, b) => (b.generated ?? b.id).localeCompare(a.generated ?? a.id));

  const dedup = new Map<string, SearchEventHit>();
  let matchedChokepoints: NormalizedChokepoint[] = [];

  for (let edIdx = 0; edIdx < fetched.length; edIdx++) {
    const ed = fetched[edIdx]!;
    if (edIdx === 0 && isObj(ed.doc['data']) && Array.isArray(ed.doc['data']['chokepoints'])) {
      matchedChokepoints = (ed.doc['data']['chokepoints'] as unknown[])
        .map(normalizeChokepoint)
        .filter((c): c is NormalizedChokepoint => c !== null)
        .filter(c => {
          const hay = `${c.name} ${c.nameZh ?? ''}`.toLowerCase();
          return matchesSearchPlan(hay, rawLower, searchPlan);
        });
    }

    const storiesRaw = Array.isArray(ed.doc['stories']) ? ed.doc['stories'] : [];
    for (let sIdx = 0; sIdx < storiesRaw.length; sIdx++) {
      const story = normalizeStory(storiesRaw[sIdx], sIdx);
      if (region && !matchesRegionFilter(story, region)) continue;
      const haystack = storySearchHaystack(story);
      if (!matchesSearchPlan(haystack, rawLower, searchPlan)) continue;

      const key = story.eventKey ?? story.title.trim().toLowerCase().replace(/\s+/g, ' ');
      const existing = dedup.get(key);
      if (existing) {
        if (!existing.seenInEditions.includes(ed.id)) {
          existing.seenInEditions.push(ed.id);
          existing.editionCount = existing.seenInEditions.length;
        }
        const candidateFirst = story.firstSeen ?? story.firstPublishedAt ?? ed.generated;
        if (candidateFirst && (!existing.firstSeen || candidateFirst < existing.firstSeen)) {
          existing.firstSeen = candidateFirst;
        }
      } else {
        dedup.set(key, {
          ...story,
          latestEditionId: ed.id,
          latestEditionGenerated: ed.generated,
          seenInEditions: [ed.id],
          editionCount: 1,
        });
      }
    }
  }

  const hits = [...dedup.values()]
    .sort((a, b) => {
      const ta = a.publishedAt ?? a.latestEditionGenerated ?? a.firstSeen ?? '';
      const tb = b.publishedAt ?? b.latestEditionGenerated ?? b.firstSeen ?? '';
      return tb.localeCompare(ta);
    })
    .slice(0, limit);

  const asof = fetched[0]?.generated ?? null;
  return {
    operation: 'search_world_events',
    asof,
    summary: `Found ${hits.length} deduplicated event(s) matching '${query}' across ${fetched.length} edition(s).`,
    resultCount: hits.length,
    query,
    expandedTerms,
    lookbackEditions,
    editionsScanned: fetched.map(e => e.id),
    region,
    limit,
    hits,
    matchedChokepoints,
    warnings,
    sourceUrls,
  };
}

export async function executeOperation(
  client: WorldDataClient,
  operation: OperationName,
  params: Record<string, unknown> = {},
  now: () => Date = () => new Date(),
): Promise<OperationResult> {
  switch (operation) {
    case 'get_global_brief':
      return getGlobalBrief(client, params);
    case 'get_macro_calendar':
      return getMacroCalendar(client, params, now);
    case 'get_earnings_calendar':
      return getEarningsCalendar(client, params, now);
    case 'get_market_pulse':
      return getMarketPulse(client, params);
    case 'search_world_events':
      return searchWorldEvents(client, params);
  }
}
