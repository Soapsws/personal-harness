import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '../src/config.ts';
import { Store } from '../src/store.ts';
import { ConversationService } from '../src/conversations.ts';
import { OrganizationService } from '../src/organization.ts';
import { buildServer } from '../src/server.ts';

test('deleting a conversation removes its transcript but preserves linked run evidence', async () => {
  const root = mkdtempSync(join(tmpdir(), 'harness-chat-delete-')), repo = join(root, 'repo');
  mkdirSync(repo); writeFileSync(join(repo, 'README.md'), 'fixture\n');
  const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args]);
  git('init', '-q'); git('config', 'user.name', 'Fixture'); git('config', 'user.email', 'fixture@example.invalid');
  git('add', '.'); git('commit', '-qm', 'initial');
  const store = new Store(loadConfig({ dataDir: join(root, 'data') }));
  const server = await buildServer(store, 'test-secret');
  const headers = { host: '127.0.0.1:8787', origin: 'http://127.0.0.1:8787',
    authorization: 'Bearer test-secret' };
  try {
    const projectId = store.registerProject(repo);
    const chat = new ConversationService(store).create(projectId, 'Disposable chat');
    const folder = new OrganizationService(store).create('conversations', projectId, 'Old chats');
    new OrganizationService(store).setConversation(chat.id, folder.id);
    const run = store.createRun(projectId, 'Disposable question', 'chat:message-one', 'conversation');
    new ConversationService(store).append(chat.id, 'message-one', 'user', 'Disposable question', run.runId);
    store.db.prepare('INSERT INTO discussion_launch_options VALUES (?,?)').run('message-one', '{}');

    const url = `/api/conversations/${chat.id}`;
    assert.equal((await server.app.inject({ method: 'DELETE', url, headers })).statusCode, 409);
    assert.equal(new ConversationService(store).read(chat.id).messages.length, 1);
    store.transition(run.taskId, 'CREATED', 'READY');
    store.transition(run.taskId, 'READY', 'AWAITING_USER');
    assert.equal((await server.app.inject({ method: 'DELETE', url, headers })).statusCode, 409);
    store.transition(run.taskId, 'AWAITING_USER', 'RUNNING');
    store.transition(run.taskId, 'RUNNING', 'VERIFYING');
    store.transition(run.taskId, 'VERIFYING', 'SATISFIED');

    const deleted = await server.app.inject({ method: 'DELETE', url, headers });
    assert.equal(deleted.statusCode, 200);
    assert.deepEqual(deleted.json(), { id: chat.id, deletedMessages: 1, linkedRunsPreserved: true });
    assert.equal((await server.app.inject({ method: 'GET', url, headers })).statusCode, 404);
    assert.equal((await server.app.inject({ method: 'DELETE', url, headers })).statusCode, 404);
    assert.deepEqual(new ConversationService(store).list(projectId), []);
    assert.equal(store.run(run.runId).state, 'SATISFIED');
    assert.equal((store.db.prepare('SELECT COUNT(*) AS n FROM conversation_messages').get() as { n: number }).n, 0);
    assert.equal((store.db.prepare('SELECT COUNT(*) AS n FROM discussion_launch_options').get() as { n: number }).n, 0);
    assert.equal((store.db.prepare('SELECT COUNT(*) AS n FROM conversation_organization').get() as { n: number }).n, 0);
    assert.equal((store.db.prepare("SELECT COUNT(*) AS n FROM operations WHERE request_key='chat:message-one'").get() as
      { n: number }).n, 0);
    assert.ok(store.eventsAfter(projectId).some(event => event.type === 'conversation.deleted' &&
      event.payload.conversationId === chat.id));
  } finally { await server.shutdown(); store.close(); rmSync(root, { recursive: true, force: true }); }
});
