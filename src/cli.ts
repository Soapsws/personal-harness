import { readFileSync } from 'node:fs';
import { loadConfig } from './config.ts';
import { MockBackend } from './mock-backend.ts';
import { Store } from './store.ts';
import { Supervisor } from './supervisor.ts';

function option(name: string) {
  const index = process.argv.indexOf(name);
  return index < 0 ? undefined : process.argv[index + 1];
}

async function main() {
  const command = process.argv[2];
  if (!command) throw new Error('usage: harness <init|mock-run|status|events|artifact> [options]');
  const store = new Store(loadConfig(option('--data-dir') ? { dataDir: option('--data-dir') } : {}));
  try {
    if (command === 'init') {
      const repo = option('--repo'); if (!repo) throw new Error('--repo required');
      console.log(JSON.stringify({ projectId: store.registerProject(repo) }));
    } else if (command === 'mock-run') {
      const repo = option('--repo'), promptFile = option('--prompt-file'), key = option('--key');
      if (!repo || !promptFile || !key) throw new Error('--repo, --prompt-file and --key required');
      const projectId = store.registerProject(repo);
      const request = readFileSync(promptFile, 'utf8');
      console.log(JSON.stringify(await new Supervisor(store, new MockBackend()).runMock(projectId, request, key), null, 2));
    } else if (command === 'status') {
      const id = option('--run'); if (!id) throw new Error('--run required');
      console.log(JSON.stringify(store.run(id), null, 2));
    } else if (command === 'events') {
      const projectId = option('--project'); if (!projectId) throw new Error('--project required');
      const after = Number(option('--after') ?? '0');
      if (!Number.isSafeInteger(after) || after < 0) throw new Error('--after must be a nonnegative integer');
      console.log(JSON.stringify(store.eventsAfter(projectId, after), null, 2));
    } else if (command === 'artifact') {
      const projectId = option('--project'), file = option('--file'), title = option('--title');
      if (!projectId || !file || !title) throw new Error('--project, --file and --title required');
      console.log(JSON.stringify(store.publishArtifact(projectId, title, 'reference', readFileSync(file, 'utf8'))));
    } else throw new Error(`unknown command: ${command}`);
  } finally { store.close(); }
}

if (process.argv[1]?.endsWith('cli.ts')) main().catch(error => { console.error(error); process.exitCode = 1; });
