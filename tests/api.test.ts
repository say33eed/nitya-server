import assert from 'node:assert/strict';
import { once } from 'node:events';
import { after, before, test } from './runner.mjs';
import { createApp } from '../src/app.ts';
import { readEnv } from '../src/config/env.ts';

const server = createApp().listen(0, '127.0.0.1');
let base: string;
before(async () => {
  if (!server.listening) await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  base = `http://127.0.0.1:${address.port}`;
});
after(() => {
  server.close();
});

test('safe local defaults and invalid environment rejection', () => {
  assert.deepEqual(readEnv({}), { HOST: '127.0.0.1', PORT: 4000 });
  for (const PORT of ['0', '65536', '1.5', '']) {
    assert.throws(() => readEnv({ PORT }), /PORT/);
  }
  assert.throws(() => readEnv({ HOST: 'bad host' }), /HOST/);
});

for (const path of ['/health', '/health/live', '/health/ready']) {
  test(path, async () => {
    const res = await fetch(base + path);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(res.headers.has('x-powered-by'), false);
    assert.ok(res.headers.get('x-request-id'));
    assert.deepEqual(await res.json(), { data: { service: 'nitya-server', status: 'ok' } });
  });
}

test('unknown routes return a JSON error', async () => {
  const res = await fetch(base + '/missing');
  assert.equal(res.status, 404);
  assert.equal((await res.json()).error.code, 'NOT_FOUND');
});

test('body errors are bounded and do not reflect input', async () => {
  for (const [body, status] of [
    ['{private', 400],
    ['private'.repeat(16000), 413],
  ] as const) {
    const res = await fetch(base + '/missing', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
    });
    assert.equal(res.status, status);
    assert.doesNotMatch(await res.text(), /private|stack/);
  }
});
