import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { loadConfig } from '../src/config.ts';
import { Store } from '../src/store.ts';
import { buildServer } from '../src/server.ts';

// Reproducible local service benchmark. No model turn or network listener is started.
const count = 2000;
const profile=process.argv.includes('--steady')?'steady':'burst';
const percentile = (values: number[], p: number) => values.slice().sort((a,b)=>a-b)[Math.ceil(values.length*p)-1];
const root = mkdtempSync(join(tmpdir(), 'harness-terminal-bench-'));
const repo = join(root, 'repo');
mkdirSync(repo);
const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args], { stdio: 'ignore' });
git('init', '-q'); git('config', 'user.name', 'Fixture'); git('config', 'user.email', 'fixture@example.invalid');
writeFileSync(join(repo, 'README.md'), 'synthetic terminal fixture\n');
git('add', 'README.md'); git('commit', '-qm', 'initial');
const store = new Store(loadConfig({ dataDir: join(root, 'data') }));
const { app } = await buildServer(store, 'benchmark-token');
try {
  const projectId = store.registerProject(repo);
  await app.ready();
  const baseline = store.eventsAfter(projectId, 0, 5000).at(-1)?.sequence ?? 0;
  const headers = { host:'127.0.0.1:8787', origin:'http://127.0.0.1:8787',
    authorization:'Bearer benchmark-token' };
  const stream = await app.injectWS(`/api/events/stream?projectId=${projectId}&after=${baseline}`, { headers });
  const latencies: number[] = [];
  const before = process.cpuUsage(), rssBefore = process.memoryUsage().rss;
  const started = performance.now();
  const done = new Promise<void>((resolve,reject) => {
    const timeout = setTimeout(()=>reject(new Error(`event stream stopped at ${latencies.length}/${count}`)),30_000);
    stream.on('message', (data:Buffer) => {
      const event = JSON.parse(data.toString());
      if (event.type !== 'benchmark.event') return;
      latencies.push(performance.now()-event.payload.emittedAt);
      if (latencies.length === count) { clearTimeout(timeout); resolve(); }
    });
  });
  for(let i=0;i<count;i++){
    store.appendEvent(projectId,null,null,'benchmark.event','engine',
      { index:i, emittedAt:performance.now() });
    if(profile==='steady' && i<count-1)await new Promise(resolve=>setTimeout(resolve,10));
  }
  await done;
  const wallMs=performance.now()-started, cpu=process.cpuUsage(before);
  console.log(JSON.stringify({ profile,events:count, wallMs:Math.round(wallMs),
    throughputPerSecond:Math.round(count*1000/wallMs),
    deliveryMs:{median:Math.round(percentile(latencies,0.5)),p95:Math.round(percentile(latencies,0.95)),
      max:Math.round(Math.max(...latencies))},
    processCpuMs:Math.round((cpu.user+cpu.system)/1000),
    rssBeforeMiB:Math.round(rssBefore/1048576),rssAfterMiB:Math.round(process.memoryUsage().rss/1048576) },null,2));
  stream.terminate();
} finally {
  await app.close(); store.close(); rmSync(root,{recursive:true,force:true});
}
