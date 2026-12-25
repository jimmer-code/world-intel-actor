import { UpstreamError, ValidationError, type EditionIndexEntry } from './types.ts';

export const DEFAULT_BASE_URL = 'https://world.acity.me/data';
export const DEFAULT_USER_AGENT = 'WorldIntelActor/0.1 (+https://apify.com/jimmer_intel/global-macro-brief-intel)';
export const EDITION_ID_RE = /^\d{4}-\d{2}-\d{2}-\d{2}$/;

const LIVE_CACHE_TTL_MS = 60_000;
const INDEX_CACHE_TTL_MS = 300_000;
const EDITION_CACHE_TTL_MS = 600_000;
const MAX_CACHE_ENTRIES = 40;
const DEFAULT_TIMEOUT_MS = 15_000;

export interface FetchLikeResponse {
  ok: boolean;
  status: number;
  statusText: string;
  json(): Promise<unknown>;
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<FetchLikeResponse>;

export interface WorldDataClientOptions {
  baseUrl?: string;
  userAgent?: string;
  timeoutMs?: number;
  fetchFn?: FetchLike;
  now?: () => number;
  cacheEnabled?: boolean;
}

interface CacheEntry {
  expiresAt: number;
  value: unknown;
}

export function validateEditionId(raw: string): string {
  const id = raw.trim();
  if (!EDITION_ID_RE.test(id)) {
    throw new ValidationError(
      `Invalid editionId '${raw}'. Expected format YYYY-MM-DD-HH (e.g. '2026-12-25-21').`,
      'editionId',
    );
  }
  return id;
}

function asNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export class WorldDataClient {
  readonly baseUrl: string;
  private readonly userAgent: string;
  private readonly timeoutMs: number;
  private readonly fetchFn: FetchLike;
  private readonly now: () => number;
  private readonly cacheEnabled: boolean;
  private readonly cache = new Map<string, CacheEntry>();

  constructor(options: WorldDataClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
    this.userAgent = options.userAgent ?? DEFAULT_USER_AGENT;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.fetchFn = options.fetchFn ?? ((url, init) => fetch(url, init));
    this.now = options.now ?? (() => Date.now());
    this.cacheEnabled = options.cacheEnabled ?? true;
  }

  urlFor(path: string): string {
    return `${this.baseUrl}/${path.replace(/^\/+/, '')}`;
  }

  private async fetchJson(path: string, ttlMs: number): Promise<unknown> {
    const url = this.urlFor(path);
    const ts = this.now();

    if (this.cacheEnabled) {
      const cached = this.cache.get(url);
      if (cached && cached.expiresAt > ts) {
        return cached.value;
      }
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    let response: FetchLikeResponse;
    try {
      response = await this.fetchFn(url, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'User-Agent': this.userAgent,
        },
        signal: controller.signal,
      });
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      throw new UpstreamError(`Failed to fetch ${url}: ${detail}`, { url });
    } finally {
      clearTimeout(timer);
    }

    if (!response.ok) {
      throw new UpstreamError(
        `Upstream request failed with HTTP ${response.status} ${response.statusText}`,
        { status: response.status, url },
      );
    }

    let parsed: unknown;
    try {
      parsed = await response.json();
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      throw new UpstreamError(`Invalid JSON returned by ${url}: ${detail}`, { url });
    }

    if (this.cacheEnabled && ttlMs > 0) {
      if (this.cache.size >= MAX_CACHE_ENTRIES) {
        const oldestKey = this.cache.keys().next().value;
        if (oldestKey !== undefined) this.cache.delete(oldestKey);
      }
      this.cache.set(url, { expiresAt: ts + ttlMs, value: parsed });
    }

    return parsed;
  }

  async getIndex(): Promise<EditionIndexEntry[]> {
    const raw = await this.fetchJson('index.json', INDEX_CACHE_TTL_MS);
    if (!Array.isArray(raw)) {
      throw new UpstreamError('Unexpected index.json shape: expected array', {
        url: this.urlFor('index.json'),
      });
    }
    const entries: EditionIndexEntry[] = [];
    for (const item of raw) {
      if (typeof item !== 'object' || item === null) continue;
      const rec = item as Record<string, unknown>;
      const id = typeof rec['id'] === 'string' ? rec['id'].trim() : '';
      if (!EDITION_ID_RE.test(id)) continue;
      entries.push({
        id,
        generated: typeof rec['generated'] === 'string' ? rec['generated'] : null,
        headline: typeof rec['headline'] === 'string' ? rec['headline'] : '',
        stories: asNumber(rec['stories']) ?? 0,
      });
    }
    return entries;
  }

  async getLatestEdition(): Promise<Record<string, unknown>> {
    const raw = await this.fetchJson('latest.json', LIVE_CACHE_TTL_MS);
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      throw new UpstreamError('Unexpected latest.json shape: expected object', {
        url: this.urlFor('latest.json'),
      });
    }
    return raw as Record<string, unknown>;
  }

  async getEdition(editionId: string): Promise<Record<string, unknown>> {
    const id = validateEditionId(editionId);
    const path = `editions/${encodeURIComponent(id)}.json`;
    const raw = await this.fetchJson(path, EDITION_CACHE_TTL_MS);
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      throw new UpstreamError(`Unexpected ${path} shape: expected object`, {
        url: this.urlFor(path),
      });
    }
    return raw as Record<string, unknown>;
  }

  async getCalendarLive(): Promise<Record<string, unknown>> {
    const raw = await this.fetchJson('calendar-live.json', LIVE_CACHE_TTL_MS);
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      throw new UpstreamError('Unexpected calendar-live.json shape: expected object', {
        url: this.urlFor('calendar-live.json'),
      });
    }
    return raw as Record<string, unknown>;
  }

  async getMarketLive(): Promise<Record<string, unknown>> {
    const raw = await this.fetchJson('market-live.json', LIVE_CACHE_TTL_MS);
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      throw new UpstreamError('Unexpected market-live.json shape: expected object', {
        url: this.urlFor('market-live.json'),
      });
    }
    return raw as Record<string, unknown>;
  }
}
