import { startOrderEmails } from './order-email.ts';
import { createAuth } from './auth.ts';
import { createApp } from './app.ts';
import { readEnv } from './config/env.ts';

const { PORT, HOST } = readEnv(process.env);
const authentication = createAuth(process.env);
const server = createApp(authentication?.auth, authentication?.db, authentication?.client).listen(
  PORT,
  HOST,
  (error) => {
    if (error) {
      const code = (error as NodeJS.ErrnoException).code;
      console.error(
        'Unable to start nitya API. Check HOST and PORT.',
        code && /^E[A-Z0-9]+$/.test(code) ? code : 'UNKNOWN',
      );
      process.exitCode = 1;
      return;
    }
    const address = server.address();
    if (address && typeof address !== 'string') {
      console.log('nitya API listening', address.address, address.port);
    }
  },
);

const stopOrderEmails = authentication ? startOrderEmails(authentication.db) : () => {};

// Keep upstream connections alive longer than the default five-second idle window.
server.keepAliveTimeout = 15000;
server.headersTimeout = 60000;

let closing = false;
function shutdown() {
  if (closing) return;
  closing = true;
  stopOrderEmails();
  const timer = setTimeout(() => {
    console.error('Shutdown deadline exceeded');
    server.closeAllConnections();
    process.exit(1);
  }, 5000);
  timer.unref();
  server.close(async () => {
    await authentication?.client.close();
    clearTimeout(timer);
    console.log('nitya API stopped');
  });
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
