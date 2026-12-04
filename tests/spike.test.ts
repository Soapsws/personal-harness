import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { AppServer } from '../src/spike.ts';

test('correlates concurrent turns and collects their own messages', async () => {
  const server = new AppServer(process.execPath, [resolve('tests/fake-server.mjs')]);
  try {
    await server.initialize();
    const a = await server.request('thread/start');
    const b = await server.request('thread/start');
    const [first, second] = await Promise.all([
      server.turn(a.thread.id, 'first', process.cwd()),
      server.turn(b.thread.id, 'second', process.cwd())
    ]);
    assert.equal(first.status, 'completed');
    assert.deepEqual(first.messages, ['first']);
    assert.deepEqual(second.messages, ['second']);
  } finally { await server.close(); }
});

test('declines approval requests without accepting the attempted change', async () => {
  const server = new AppServer(process.execPath, [resolve('tests/fake-server.mjs')]);
  try {
    await server.initialize();
    const a = await server.request('thread/start');
    const turn = await server.turn(a.thread.id, 'approval', process.cwd(), 10000, 'on-request');
    assert.deepEqual(turn.messages, ['decline']);
    assert.ok(server.events.some(event => event.method === 'request:item/fileChange/requestApproval'));
  } finally { await server.close(); }
});
