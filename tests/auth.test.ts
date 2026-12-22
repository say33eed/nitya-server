import assert from 'node:assert/strict';
import { test } from './runner.mjs';
import { createAuth, registrationRole, validPassword } from '../src/auth.ts';
import { canAccess } from '../src/middleware/access.ts';
import { createApp } from '../src/app.ts';
import { once } from 'node:events';

test('assignment password and public role policy', () => {
  assert.equal(validPassword('Abcdef'), true);
  for (const password of [
    'abcDEF'.slice(0, 5),
    'abcdef',
    'ABCDEF',
    '123456',
    null,
    'Aa'.repeat(65),
  ])
    assert.equal(validPassword(password), false);
  assert.equal(registrationRole('manager'), 'manager');
  assert.equal(registrationRole('admin'), 'customer');
  assert.equal(registrationRole(undefined), 'customer');
});

test('access requires an active permitted role and a manager store', () => {
  assert.equal(canAccess({ role: 'customer', active: true }, ['customer']), true);
  assert.equal(canAccess({ role: 'customer', active: true }, ['admin']), false);
  assert.equal(
    canAccess({ role: 'manager', active: false, storeId: 'store1' }, ['manager']),
    false,
  );
  assert.equal(canAccess({ role: 'manager', active: true }, ['manager']), false);
  assert.equal(canAccess({ role: 'manager', active: true, storeId: 'store1' }, ['manager']), true);
  assert.equal(canAccess({ role: 'admin', active: false }, ['admin']), false);
});

test('authentication is disabled only when no configuration is supplied', () => {
  assert.equal(createAuth({}), null);
  assert.throws(() => createAuth({ MONGODB_URI: 'mongodb://localhost' }), /Set MONGODB_URI/);
  assert.throws(
    () =>
      createAuth({
        MONGODB_URI: 'mongodb://localhost',
        BETTER_AUTH_URL: 'http://localhost:3000',
        BETTER_AUTH_SECRET: 'a'.repeat(32),
        GOOGLE_CLIENT_ID: 'example',
      }),
    /both Google/,
  );
});

test('unconfigured auth is explicitly unavailable while health remains working', async () => {
  const server = createApp().listen(0, '127.0.0.1');
  try {
    if (!server.listening) await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const origin = 'http://127.0.0.1:' + address.port;
    assert.equal((await fetch(origin + '/api/auth/get-session')).status, 503);
    assert.equal((await fetch(origin + '/api/account/access')).status, 503);
    assert.equal((await fetch(origin + '/health')).status, 200);
  } finally {
    await server[Symbol.asyncDispose]();
  }
});
