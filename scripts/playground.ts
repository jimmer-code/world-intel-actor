import { runApifyActor } from '../src/apify-main.ts';
import { fixtureNow, playgroundClient } from '../tests/helpers.ts';

const server = await runApifyActor({
  mode: 'standby',
  simulate: true,
  fixtureMode: true,
  client: playgroundClient(),
  now: fixtureNow,
  host: '127.0.0.1',
});

if (server.mode === 'standby') {
  console.log(`Offline playground at http://${server.host}:${server.port}/playground`);
  const close = () => void server.close();
  process.once('SIGINT', close);
  process.once('SIGTERM', close);
}
