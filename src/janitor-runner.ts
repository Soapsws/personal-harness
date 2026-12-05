import { Store } from './store.ts';
import { JanitorService } from './janitor.ts';
import { CodexModeBackend } from './codex-mode-backend.ts';

export async function runJanitorTick(store: Store) {
  const janitorSession: { backend?: CodexModeBackend } = {};
  try {
    return await new JanitorService(store).runDue(new Date(), async input => {
      if (!input.candidates.artifacts.length && !input.candidates.playbook.length &&
        !input.candidates.experience.length) return [];
      janitorSession.backend ??= await CodexModeBackend.open();
      const enriched = {
        artifacts: input.candidates.artifacts.map(row => {
          const content = store.artifact({ id: row.id, version: row.version }).content;
          return { ...row, content: content.slice(0, 4000), truncated: content.length > 4000 };
        }),
        playbook: input.candidates.playbook.map(row => ({ ...row,
          evidence: store.db.prepare('SELECT applicability,invariant,strategy,prerequisites FROM playbook_entries WHERE id=? AND version=?')
            .get(row.id, row.version) })),
        experience: input.candidates.experience.map(row => ({ ...row,
          request: store.run(store.task(row.task_id).runId).originalRequest.slice(0, 1000) }))
      };
      return janitorSession.backend.proposeMaintenance({ projectPath: store.projectPath(input.projectId),
        scope: input.scope, maxBatch: input.maxBatch, candidates: enriched });
    });
  } finally { await janitorSession.backend?.close(); }
}
