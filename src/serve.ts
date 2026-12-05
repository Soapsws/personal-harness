import { loadConfig } from './config.ts';
import { Store } from './store.ts';
import { buildServer } from './server.ts';

const option = (name: string) => {
  const index = process.argv.indexOf(name);
  return index < 0 ? undefined : process.argv[index + 1];
};

async function main() {
  const port = Number(option('--port') ?? '8787');
  if (!Number.isSafeInteger(port) || port < 0 || port > 65535) throw new Error('invalid --port');
  const store = new Store(loadConfig(option('--data-dir') ? { dataDir: option('--data-dir') } : {}));
  const { app, accessToken, shutdown } = await buildServer(store);
  try {
    await app.listen({ host: '127.0.0.1', port });
    const address = app.server.address();
    const actualPort = typeof address === 'object' && address ? address.port : port;
    console.log(`Open http://127.0.0.1:${actualPort}/auth?token=${accessToken}`);
    const stop = async () => { try { await shutdown(); } finally { store.close(); } };
    process.once('SIGINT', () => { void stop(); });
    process.once('SIGTERM', () => { void stop(); });
  } catch (error) { await app.close(); store.close(); throw error; }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
