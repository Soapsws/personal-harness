import { randomUUID } from 'node:crypto';
import { Store } from './store.ts';

const at = () => new Date().toISOString();
export class ConversationService {
  readonly store: Store;
  constructor(store: Store) { this.store = store; }
  create(projectId: string, title = 'New conversation') {
    this.store.projectPath(projectId);
    if (!title.trim() || title.length > 120) throw new Error('invalid conversation title');
    const id = randomUUID(), time = at();
    this.store.db.prepare('INSERT INTO conversations VALUES (?,?,?,?,?)').run(id, projectId, title, time, time);
    this.store.appendEvent(projectId, null, null, 'conversation.created', 'engine', { conversationId: id });
    return { id, projectId, title, createdAt: time, updatedAt: time };
  }
  list(projectId: string) {
    this.store.projectPath(projectId);
    return this.store.db.prepare(`SELECT c.id,c.project_id AS projectId,c.title,c.created_at AS createdAt,
      c.updated_at AS updatedAt,o.folder_id AS folderId FROM conversations c
      LEFT JOIN conversation_organization o ON o.conversation_id=c.id
      WHERE c.project_id=? ORDER BY c.updated_at DESC LIMIT 100`).all(projectId);
  }
  read(id: string) {
    const row = this.store.db.prepare(`SELECT id,project_id AS projectId,title,created_at AS createdAt,
      updated_at AS updatedAt FROM conversations WHERE id=?`).get(id) as any;
    if (!row) throw new Error('unknown conversation');
    const messages = (this.store.db.prepare(`SELECT m.id,m.role,m.content,m.run_id AS runId,m.created_at AS createdAt,
      t.state AS runState,(SELECT h.question FROM human_requests h JOIN tasks ht ON ht.id=h.task_id
        WHERE ht.run_id=m.run_id ORDER BY h.rowid DESC LIMIT 1) AS humanQuestion
      FROM conversation_messages m LEFT JOIN tasks t
      ON t.run_id=m.run_id AND t.parent_id IS NULL
      WHERE m.conversation_id=? ORDER BY m.rowid DESC LIMIT 500`).all(id) as any[]).reverse();
    return { ...row, messages };
  }
  threadId(id: string): string | null {
    return (this.store.db.prepare('SELECT thread_id AS threadId FROM conversation_threads WHERE conversation_id=?')
      .get(id) as {threadId:string}|undefined)?.threadId ?? null;
  }
  setThread(id: string, threadId: string) {
    if (!threadId.trim()) throw new Error('invalid conversation thread');
    this.store.db.prepare(`INSERT INTO conversation_threads(conversation_id,thread_id) VALUES (?,?)
      ON CONFLICT(conversation_id) DO UPDATE SET thread_id=excluded.thread_id`).run(id,threadId);
  }
  delete(id: string) {
    const conversation = this.store.db.prepare('SELECT project_id AS projectId FROM conversations WHERE id=?')
      .get(id) as { projectId: string } | undefined;
    if (!conversation) throw new Error('unknown conversation');
    const pending = this.store.db.prepare(`SELECT 1 FROM conversation_messages m JOIN runs r ON r.id=m.run_id
      WHERE m.conversation_id=? AND r.state IN ('ACTIVE','AWAITING_USER') LIMIT 1`).get(id);
    if (pending) throw new Error('finish or cancel linked active and paused runs before deleting this conversation');
    return this.store.transaction(() => {
      this.store.db.prepare(`DELETE FROM operations WHERE project_id=? AND EXISTS
        (SELECT 1 FROM conversation_messages m WHERE m.conversation_id=? AND m.run_id=operations.result_id
          AND operations.request_key='chat:' || m.id)`).run(conversation.projectId, id);
      this.store.db.prepare(`DELETE FROM discussion_launch_options WHERE message_id IN
        (SELECT id FROM conversation_messages WHERE conversation_id=?)`).run(id);
      this.store.db.prepare('DELETE FROM conversation_organization WHERE conversation_id=?').run(id);
      this.store.db.prepare('DELETE FROM conversation_threads WHERE conversation_id=?').run(id);
      const messages = this.store.db.prepare('DELETE FROM conversation_messages WHERE conversation_id=?').run(id).changes;
      this.store.db.prepare('DELETE FROM conversations WHERE id=?').run(id);
      this.store.appendEvent(conversation.projectId, null, null, 'conversation.deleted', 'human',
        { conversationId: id, messageCount: messages });
      return { id, deletedMessages: messages, linkedRunsPreserved: true };
    });
  }
  append(id: string, messageId: string, role: 'user' | 'assistant', content: string, runId: string | null = null) {
    const conversation = this.store.db.prepare('SELECT project_id AS projectId FROM conversations WHERE id=?').get(id) as any;
    if (!conversation) throw new Error('unknown conversation');
    if (!/^[a-zA-Z0-9_-]{1,100}$/.test(messageId) || !content.trim() || content.length > 32_000)
      throw new Error('invalid conversation message');
    if (runId && this.store.run(runId).projectId !== conversation.projectId)
      throw new Error('conversation run belongs to another project');
    const existing = this.store.db.prepare('SELECT conversation_id,role,content,run_id FROM conversation_messages WHERE id=?')
      .get(messageId) as any;
    if (existing) {
      if (existing.conversation_id !== id || existing.role !== role || existing.content !== content || existing.run_id !== runId)
        throw new Error('conversation message ID conflict');
      return messageId;
    }
    const time = at();
    this.store.transaction(() => {
      this.store.db.prepare('INSERT INTO conversation_messages VALUES (?,?,?,?,?,?)')
        .run(messageId, id, role, content, runId, time);
      this.store.db.prepare('UPDATE conversations SET updated_at=? WHERE id=?').run(time, id);
      this.store.appendEvent(conversation.projectId, runId, null, 'conversation.message', 'engine',
        { conversationId: id, messageId, role });
    });
    return messageId;
  }
}
