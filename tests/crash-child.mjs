import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig } from '../src/config.ts';
import { Store } from '../src/store.ts';

const [repo, dataDir] = process.argv.slice(2);
const store = new Store(loadConfig({ dataDir }));
const projectId = store.registerProject(repo);
const taskId = store.createRun(projectId, 'crash probe', 'crash-key').taskId;
store.transition(taskId, 'CREATED', 'READY');
store.transition(taskId, 'READY', 'RUNNING', 'started');
store.recordInvocation(taskId, 'worker', 'mock', 'running');
writeFileSync(join(dataDir, 'crash-task-id'), taskId);
process.exit(0);
