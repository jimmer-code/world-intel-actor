import type { OperationAudit } from './audit.ts';
import type { EditionComparison } from './comparison.ts';

export const OPERATIONS = [
  'get_global_brief',
  'get_macro_calendar',
  'get_earnings_calendar',
  'get_market_pulse',
  'search_world_events',
] as const;

export type OperationName = (typeof OPERATIONS)[number];

export const PPE_EVENT_PRICES_USD = {
  'apify-actor-start': 0.00005,
  'global-brief-fetch': 0.003,
  'macro-calendar-fetch': 0.002,
  'earnings-calendar-fetch': 0.002,
  'market-pulse-fetch': 0.002,
  'world-events-search': 0.004,
} as const;

export type PpeEventName = keyof typeof PPE_EVENT_PRICES_USD;

export type BillableOperationEventName = Exclude<PpeEventName, 'apify-actor-start'>;

export const OPERATION_TO_PPE_EVENT: Record<OperationName, BillableOperationEventName> = {
  get_global_brief: 'global-brief-fetch',
  get_macro_calendar: 'macro-calendar-fetch',
  get_earnings_calendar: 'earnings-calendar-fetch',
  get_market_pulse: 'market-pulse-fetch',
  search_world_events: 'world-events-search',
};

export interface PpeBillingRecord {
  eventName: BillableOperationEventName;
  listPriceUsd: number;
  chargedCount: number;
  chargedUsd: number;
  limitReached: boolean;
  unpricedOrTestRun: boolean;
}

export class ValidationError extends Error {
  readonly code = 'validation_error';
  readonly field?: string;

  constructor(message: string, field?: string) {
    super(message);
    this.name = 'ValidationError';
    this.field = field;
  }

  toJSON(): { error: string; message: string; field?: string } {
    return this.field
      ? { error: this.code, message: this.message, field: this.field }
      : { error: this.code, message: this.message };
  }
}

export class UpstreamError extends Error {
  readonly code = 'upstream_error';
  readonly status?: number;
  readonly url?: string;

  constructor(message: string, options?: { status?: number; url?: string }) {
    super(message);
    this.name = 'UpstreamError';
    this.status = options?.status;
    this.url = options?.url;
  }

  toJSON(): { error: string; message: string; status?: number; url?: string } {
    return {
      error: this.code,
      message: this.message,
      ...(this.status !== undefined ? { status: this.status } : {}),
      ...(this.url !== undefined ? { url: this.url } : {}),
    };
  }
}

export interface EditionIndexEntry {
  id: string;
  generated: string | null;
  headline: string;
  stories: number;
}

export interface Coordinates {
  lat: number;
  lng: number;
}

export interface StorySource {
  name: string;
  title: string;
  url: string | null;
  zh: boolean;
  publishedAt: string | null;
}

export interface NormalizedStory {
  id: number | null;
  eventKey: string | null;
  title: string;
  brief: string;
  why: string;
  category: string | null;
  region: string | null;
  importance: number | null;
  scores: Record<string, number | string | null> | null;
  tier: string | null;
  status: string | null;
  severity: string | null;
  isChina: boolean;
  place: string | null;
  country: string | null;
  iso3: string | null;
  coordinates: Coordinates | null;
  thread: string | null;
  marketReaction: string | null;
  watchNext: string | null;
  sourceCount: number;
  sources: StorySource[];
  firstSeen: string | null;
  firstPublishedAt: string | null;
  publishedAt: string | null;
}

export interface NormalizedThread {
  id: string;
  name: string;
  note: string;
  storyIds: number[];
  history: Array<{ edition: string; note: string }>;
}

export interface NormalizedChokepoint {
  risk?: 'high' | 'watch' | 'normal' | 'unknown';
  name: string;
  nameZh: string | null;
  coordinates: Coordinates | null;
  week: number | null;
  base: number | null;
  deviationPct: number | null;
  tanker: number | null;
  container: number | null;
  asof: string | null;
  lagDays: number | null;
}

export interface NormalizedQuake {
  mag: number | null;
  place: string;
  placeZh: string | null;
  coordinates: Coordinates | null;
  depthKm: number | null;
  time: string | null;
}

export interface EditionDelta {
  new: number;
  developing: number;
  ongoing: number;
  source: 'stats.delta' | 'derived';
}

export interface GlobalBriefResult {
  audit?: OperationAudit;
  operation: 'get_global_brief';
  asof: string | null;
  summary: string;
  resultCount: number;
  edition: {
    id: string | null;
    version: number | null;
    editionType: string | null;
    generated: string | null;
    headline: string;
    headlineChina: string | null;
    model: string | null;
    stats: {
      headlines: number | null;
      feeds: number | null;
      stories: number | null;
      links: number | null;
      deepStories: number | null;
    };
  };
  comparison?: EditionComparison;
  editionDelta: EditionDelta;
  fiveBigThings: NormalizedStory[];
  topWorldIds: number[];
  topChinaIds: number[];
  stories: NormalizedStory[];
  filters: {
    editionId: string | null;
    category: string | null;
    region: string | null;
    limit: number;
  };
  threads: NormalizedThread[];
  chokepoints: NormalizedChokepoint[];
  quakes: NormalizedQuake[];
  fedRates: Record<string, unknown> | null;
  sourceUrl: string;
}

export interface MacroRelease {
  id: string;
  releaseAt: string | null;
  timeBj: string | null;
  country: string | null;
  countryZh: string | null;
  title: string;
  titleEn: string | null;
  impact: string | null;
  forecast: string | null;
  previous: string | null;
  actual: string | null;
  revised: string | null;
  surprise: string | null;
  surpriseZh: string | null;
  status: string | null;
  source: string | null;
}

export interface MacroCalendarResult {
  audit?: OperationAudit;
  operation: 'get_macro_calendar';
  asof: string | null;
  summary: string;
  resultCount: number;
  mode: string | null;
  nextReleaseAt: string | null;
  window: { from: string | null; to: string | null };
  source: string | null;
  filters: {
    country: string | null;
    impact: string | null;
    upcomingOnly: boolean;
  };
  releases: MacroRelease[];
  sourceUrl: string;
}

export interface EarningsRelease {
  id: string;
  symbol: string;
  company: string;
  companyZh: string | null;
  date: string | null;
  releaseAt: string | null;
  timeBj: string | null;
  session: string | null;
  sessionZh: string | null;
  marketCapB: number | null;
  fiscalQuarter: string | null;
  epsForecast: string | null;
  epsActual: string | null;
  revenueEstimate: string | number | null;
  revenueActual: string | number | null;
  surprisePct: number | null;
  surprise: string | null;
  surpriseZh: string | null;
  status: string | null;
}

export interface EarningsCalendarResult {
  audit?: OperationAudit;
  operation: 'get_earnings_calendar';
  asof: string | null;
  summary: string;
  resultCount: number;
  mode: string | null;
  nextReleaseAt: string | null;
  window: { from: string | null; to: string | null };
  source: string | null;
  filters: {
    ticker: string | null;
    upcomingOnly: boolean;
  };
  earnings: EarningsRelease[];
  note: string | null;
  sourceUrl: string;
}

export interface IndexQuote {
  id: string | null;
  name: string;
  iso?: string | null;
  region?: string | null;
  price: number | null;
  prevClose: number | null;
  change: number | null;
  changePct: number | null;
  high: number | null;
  low: number | null;
  tradeDate: string | null;
  session: string | null;
  timeBj: string | null;
  spark?: Array<[number, number]>;
}

export interface CommodityQuote {
  id: string | null;
  name: string;
  price: number | null;
  prevClose: number | null;
  changePct: number | null;
  unit: string | null;
  venue: string | null;
  instrument: string | null;
  session: string | null;
  tradeDate: string | null;
  timeBj: string | null;
}

export interface FxPairQuote {
  pair: string;
  name: string | null;
  rate: number | null;
  changePct: number | null;
}

export interface MarketSessionBlock {
  session: string | null;
  tradeDate: string | null;
  quoteTimeBj: string | null;
  hoursBj: string[] | null;
  closeBj: string | null;
  turnoverBn: number | null;
  indices: IndexQuote[];
}

export interface MarketPulseResult {
  audit?: OperationAudit;
  operation: 'get_market_pulse';
  asof: string | null;
  summary: string;
  resultCount: number;
  liveAsof: string | null;
  liveAsofBj: string | null;
  edition: { id: string | null; asof: string | null };
  cn: MarketSessionBlock | null;
  us: MarketSessionBlock | null;
  globalIndices: IndexQuote[];
  worldIndices: IndexQuote[];
  fx: {
    dxy: {
      name: string;
      price: number | null;
      prevClose: number | null;
      changePct: number | null;
      timeBj: string | null;
      source: string | null;
    } | null;
    pairs: FxPairQuote[];
    cnyRates: Record<string, number> | null;
    asof: string | null;
  };
  commodities: CommodityQuote[];
  crypto: Array<{
    id: string | null;
    name: string;
    price: number | null;
    changePct: number | null;
    unit: string | null;
  }>;
  nationalTeamPulse: Record<string, unknown> | null;
  warnings: string[];
  sourceUrls: string[];
}

export interface SearchEventHit extends NormalizedStory {
  latestEditionId: string;
  latestEditionGenerated: string | null;
  seenInEditions: string[];
  editionCount: number;
}

export interface SearchWorldEventsResult {
  audit?: OperationAudit;
  operation: 'search_world_events';
  asof: string | null;
  summary: string;
  resultCount: number;
  query: string;
  expandedTerms: string[];
  lookbackEditions: number;
  editionsScanned: string[];
  region: string | null;
  limit: number;
  hits: SearchEventHit[];
  matchedChokepoints: NormalizedChokepoint[];
  warnings: string[];
  sourceUrls: string[];
}

export type OperationResult =
  | GlobalBriefResult
  | MacroCalendarResult
  | EarningsCalendarResult
  | MarketPulseResult
  | SearchWorldEventsResult;

export interface OperationParams {
  get_global_brief: {
    includeAudit?: boolean;
    editionId?: string;
    compareTo?: string;
    category?: string;
    region?: string;
    limit?: number;
  };
  get_macro_calendar: {
    includeAudit?: boolean;
    country?: string;
    impact?: string;
    upcomingOnly?: boolean;
  };
  get_earnings_calendar: {
    includeAudit?: boolean;
    ticker?: string;
    symbol?: string;
    upcomingOnly?: boolean;
  };
  get_market_pulse: {
    includeAudit?: boolean;
    includeSpark?: boolean;
    includeSeries?: boolean;
  };
  search_world_events: {
    includeAudit?: boolean;
    query: string;
    lookbackEditions?: number;
    region?: string;
    limit?: number;
  };
}
