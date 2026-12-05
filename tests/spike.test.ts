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

test('passes settings and attachment once per thread while forwarding a user approval', async () => {
  const server = new AppServer(process.execPath, [resolve('tests/fake-server.mjs')]);
  try {
    await server.initialize();
    server.configure({model:'fixture-model',effort:'high',approvalPolicy:'on-request',
      input:[{type:'text',text:'User attached file: notes.txt\nfixture',text_elements:[]}]});
    server.onApproval(async request=>request.method.includes('requestApproval')?'accept':'decline');
    const thread=(await server.request('thread/start')).thread.id;
    const first=JSON.parse((await server.turn(thread,'options first',process.cwd())).messages[0]);
    const second=JSON.parse((await server.turn(thread,'options second',process.cwd())).messages[0]);
    assert.equal(first.model,'fixture-model');
    assert.equal(first.effort,'high');
    assert.equal(first.approvalPolicy,'on-request');
    assert.deepEqual(first.inputTypes,['text','text']);
    assert.deepEqual(second.inputTypes,['text']);
    assert.deepEqual((await server.turn(thread,'approval',process.cwd())).messages,['accept']);
    const permissions=JSON.parse((await server.turn(thread,'permissions',process.cwd())).messages[0]);
    assert.equal(permissions.scope,'turn');
    assert.deepEqual(permissions.permissions.network,{enabled:true});
  } finally { await server.close(); }
});
