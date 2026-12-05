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
