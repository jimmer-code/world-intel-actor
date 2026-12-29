import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { WorldDataClient, type FetchLike } from '../src/client.ts';

const FIXTURES_DIR = join(import.meta.dirname, 'fixtures');

function loadFixture(name: string): unknown {
  return JSON.parse(readFileSync(join(FIXTURES_DIR, name), 'utf8'));
}

export function playgroundClient() {
  const { fetchFn } = createFixtureFetch({}, 'playground/');
  return new WorldDataClient({ fetchFn });
}

export const fixtureNow = () => new Date('2026-12-25T20:00:00Z');

export function createFixtureFetch(
  overrides: Record<string, () => Response | Promise<Response>> = {},
  directory: '' | 'playground/' = '',
): {
  fetchFn: FetchLike;
  seenUserAgents: string[];
  requestedUrls: string[];
} {
  const latest = loadFixture(directory + 'edition-latest.json');
  const routes: Record<string, unknown> = {
    'https://world.acity.me/data/index.json': loadFixture(directory + 'index.json'),
    'https://world.acity.me/data/latest.json': latest,
    'https://world.acity.me/data/editions/2026-12-25-21.json': latest,
    'https://world.acity.me/data/editions/2026-12-25-16.json': loadFixture(directory + 'edition-prev.json'),
    'https://world.acity.me/data/calendar-live.json': loadFixture('calendar-live.json'),
    'https://world.acity.me/data/market-live.json': loadFixture('market-live.json'),
  };
  const seenUserAgents: string[] = [];
  const requestedUrls: string[] = [];

  const fetchFn: FetchLike = async (url, init) => {
    requestedUrls.push(url);
    const headers = new Headers(init?.headers);
    seenUserAgents.push(headers.get('user-agent') ?? '');

    if (overrides[url]) {
      return overrides[url]();
    }
    if (url in routes) {
      return new Response(JSON.stringify(routes[url]), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response('Not Found', { status: 404, statusText: 'Not Found' });
  };

  return { fetchFn, seenUserAgents, requestedUrls };
}
