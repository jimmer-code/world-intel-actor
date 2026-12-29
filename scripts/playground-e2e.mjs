import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { runApifyActor } from '../src/apify-main.ts';
import { fixtureNow, playgroundClient } from '../tests/helpers.ts';

// Optional developer tool, resolved locally or from NODE_PATH.
const { chromium } = createRequire(import.meta.url)('playwright');
const directory = join(import.meta.dirname, '../docs/screenshots/playground-v1');
const exportScreens = process.argv.includes('--screenshots');
const views = ['brief', 'shipping', 'macro', 'earnings', 'market', 'compare', 'search'];
const browser = await chromium.launch();
const service = await runApifyActor({
  mode: 'standby', simulate: true, fixtureMode: true, port: 0, client: playgroundClient(), now: fixtureNow,
});
const origin = `http://127.0.0.1:${service.port}`;

async function exercise(width, height) {
  const mobile = width === 390;
  const context = await browser.newContext({
    viewport: { width, height }, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1,
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  const requests = [];
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    if (request.url().includes('/v1/')) requests.push(request);
  });
  await page.route('**/*', route => {
    if (new URL(route.request().url()).origin === origin) return route.continue();
    errors.push('External request ' + route.request().url());
    return route.abort();
  });
  const click = selector => page.locator(selector).click();
  const count = () => service.ledger.length;
  let expected = count();
  const startCount = expected;
  async function fit(step) {
    const size = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
    assert.deepEqual(size, [width, width], step);
    assert.deepEqual(errors, [], step);
    assert.equal(count(), expected, 'unexpected billing event in ' + step);
    assert.equal(requests.length, expected - startCount, 'unexpected REST call in ' + step);
  }
  async function run() {
    const pending = page.waitForResponse(response => response.url().startsWith(origin + '/v1/'));
    await click('#run');
    const response = await pending;
    assert.equal(response.status(), 200, await response.text());
    expected++;
    await page.waitForSelector('#meta .audit');
    assert.match(await page.innerText('#timing'), /\d+ ms/);
    return response.json();
  }
  async function capture(name) {
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.mouse.move(0, 0);
    await page.waitForSelector('#toast:empty', { state: 'attached' });
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: join(directory, name + '.png'), animations: 'disabled' });
  }

  await page.goto(origin + '/playground');
  await page.waitForSelector('nav button');
  await fit('start');
  for (const view of views) {
    await click(`[data-view="${view}"]`);
    await fit(view + ' idle');
    if (view === 'search') await page.fill('[name=query]', 'chips');
    if (view === 'shipping' || view === 'macro') await click('#theme');
    const data = await run();
    await fit(view);
    assert.ok(await page.locator('tbody tr').count() > 0, view);
    if (view === 'brief') {
      assert.equal(data.stories.length, 28);
      assert.equal(await page.locator('.lead').count(), 5);
    }
    if (view === 'shipping') {
      assert.equal(await page.locator('.marine tbody tr').count(), 28);
      assert.equal(await page.getAttribute('html', 'data-theme'), 'dark');
    }
    if (view === 'macro') assert.equal(await page.locator('.timeline tbody tr').count(), 3);
    if (view === 'earnings') assert.match(await page.innerText('#output'), /NVDA/);
    if (view === 'market') assert.match(await page.innerText('#output'), /EUR\/USD/);
    if (view === 'compare') assert.equal(data.comparison.stories.rising.length, 2);
    if (view === 'search') assert.match(await page.innerText('#output'), /芯片/);
    if (exportScreens && (mobile ? ['brief', 'shipping'].includes(view) : view !== 'search')) {
      await capture((mobile ? 'mobile-' : '') + view);
    }
    await click('.audit');
    await page.waitForSelector('.audit-line');
    await fit('audit');
    await click('#close');
    await click('#json');
    assert.deepEqual(JSON.parse(await page.innerText('pre')), data);
    await fit(view + ' JSON');
    await click('#table');
    await click('#mcp');
    const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
    const rpc = JSON.parse(await clipboard());
    assert.equal(rpc.method, 'tools/call');
    assert.equal(rpc.params.name, data.operation);
    assert.deepEqual(rpc.params.arguments, requests.at(-1).postDataJSON());
    await click('#curl');
    const command = await clipboard();
    assert.ok(command.includes(origin + '/v1/' + data.operation));
    assert.ok(command.includes(JSON.stringify(rpc.params.arguments)));
    await fit('copies');
    if (view === 'brief') {
      await page.locator('.lead').first().click();
      await page.waitForSelector('#detail a');
      await fit('story');
      await click('#close');
      await click('#filters');
      await page.selectOption('[name=category]', 'tech');
      await page.fill('[name=limit]', '1');
      const filtered = await run();
      assert.equal(filtered.stories.length, 1);
      assert.equal(filtered.stories[0].category, 'tech');
    }
    if (view === 'macro') {
      await click('#filters');
      await page.selectOption('[name=impact]', 'high');
      await page.check('[name=upcomingOnly]');
      assert.deepEqual((await run()).releases.map(event => event.country), ['CN']);
    }
    if (view === 'shipping') {
      await page.getByRole('button', { name: /^高风险/ }).click();
      assert.equal(await page.locator('.marine tbody tr').count(), 1);
      await page.locator('.marine .link').click();
      assert.match(await page.innerText('#detail'), /Bering Strait/);
      await click('#close');
    }
    if (view === 'compare') {
      await page.fill('[name=compareTo]', '2026-12-25-16');
      assert.deepEqual((await run()).comparison, data.comparison);
    }
    if (view === 'search') {
      await page.fill('[name=query]', 'Suez');
      assert.equal((await run()).matchedChokepoints[0].name, 'Suez Canal');
    }
    await fit(view + ' done');
  }
  console.log(`${width}×${height} · 7 views, no overflow, console errors, page errors or unexpected requests`);
  await context.close();
}

try {
  if (exportScreens) await mkdir(directory, { recursive: true });
  await exercise(1440, 900);
  await exercise(390, 844);
} finally {
  await browser.close();
  await service.close();
}
