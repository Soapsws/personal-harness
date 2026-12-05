import { MemoryService } from './memory.ts';
import { ExperienceService } from './learning.ts';
import { Store } from './store.ts';

export function contextPackage(store: Store, projectId: string, taskId: string, request: string) {
  const memory = new MemoryService(store);
  const hits = memory.search(projectId, taskId, 'context', request.slice(0, 400), { limit: 3 });
  const artifacts = hits.map(hit => {
    const content = memory.pin(projectId, taskId, 'context', hit.ref).content.slice(0, 3000);
    return { ref: hit.ref, title: hit.title, summary: hit.summary, content };
  });
  const experience = new ExperienceService(store).retrieve(projectId, request, 'development', 3);
  return { artifactCatalog: store.artifactCatalog(projectId), retrievedArtifacts: artifacts,
    similarExperience: experience };
}

export function workerArtifactPackage(store: Store, projectId: string, taskId: string, request: string) {
  const memory = new MemoryService(store), query = request.slice(0, 400);
  const hits = memory.search(projectId, taskId, 'worker', query, { limit: 3 });
  const retrievedArtifacts = hits.map(hit => ({ ref: hit.ref, title: hit.title,
    summary: hit.summary, content: memory.pin(projectId, taskId, 'worker', hit.ref).content.slice(0, 3000) }));
  return { query, retrievedArtifacts };
}

export function recordWorkerFeedback(store: Store, projectId: string, taskId: string, query: string,
  feedback: Array<{ ref: { id: string; version: number }; rating: -1 | 0 | 1 | 2; reason: string }> = []) {
  const memory = new MemoryService(store);
  for (const item of feedback) memory.recordFeedback(projectId, taskId, 'worker', query,
    item.ref, item.rating, item.reason);
}
