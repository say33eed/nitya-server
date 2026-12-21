import { createApp } from './app.ts';
import { readEnv } from './config/env.ts';

const { PORT, HOST } = readEnv(process.env);
const server = createApp().listen(PORT, HOST, (error) => {
  if (error) {
    console.error('Unable to start nitya API. Check HOST and PORT.');
    process.exitCode = 1;
    return;
  }
  console.log(`nitya API listening on port ${PORT}`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => server.close());
}
