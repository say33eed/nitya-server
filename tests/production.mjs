import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rmdir, readFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';

const host = '127.0.0.1';
const reservation = createServer().listen(0, host);
await once(reservation, 'listening');
const { port } = reservation.address();
await new Promise((done) => reservation.close(done));

// Use the production command in an empty directory so .env cannot leak into tests.
const { scripts } = JSON.parse(await readFile('package.json', 'utf8'));
const [node, flag, entry] = scripts.start.split(' ');
assert.deepEqual([node, flag, entry], ['node', '--env-file-if-exists=.env', 'dist/index.js']);
const cwd = await mkdtemp(join(tmpdir(), 'nitya-'));
const child = spawn(process.execPath, [flag, resolve(entry)], {
  cwd,
  windowsHide: true,
  env: { NODE_ENV: 'production', HOST: host, PORT: String(port) },
  stdio: ['ignore', 'pipe', 'inherit'],
});
let output = '';
child.stdout.on('data', (chunk) => {
  output += chunk;
});
const finished = () => child.exitCode !== null || child.signalCode !== null;
async function waitFor(condition, timeout, message) {
  const deadline = Date.now() + timeout;
  while (!condition()) {
    if (Date.now() >= deadline) throw new Error(message);
    await delay(50);
  }
}

try {
  await once(child, 'spawn');
  await waitFor(
    () => finished() || output.includes(`nitya API listening ${host} ${port}`),
    10000,
    'Startup timed out',
  );
  assert.ok(!finished(), 'Compiled API exited at startup');
  for (const path of ['/health', '/health/live', '/health/ready']) {
    const res = await globalThis.fetch(`http://${host}:${port}${path}`, {
      signal: globalThis.AbortSignal.timeout(3000),
      redirect: 'error',
    });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /^application\/json/);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.ok(res.headers.get('x-request-id'));
    assert.equal(res.headers.has('x-powered-by'), false);
    assert.deepEqual(await res.json(), { data: { service: 'nitya-server', status: 'ok' } });
    process.stdout.write(path + ' passed\n');
  }
  assert.ok(child.kill('SIGTERM'));
  await waitFor(finished, 7500, 'Termination timed out');
  if (process.platform !== 'win32') {
    assert.equal(child.exitCode, 0);
    assert.equal(child.signalCode, null);
    process.stdout.write('Graceful SIGTERM passed\n');
  }
} finally {
  if (child.pid && !finished()) {
    child.kill('SIGKILL');
    await waitFor(finished, 3000, 'Child cleanup timed out');
  }
  await rmdir(cwd);
}
