import type { ContextInput, ModeAgentBackend, WorkerReport } from './mode1.ts';
import type { AcceptanceCriterion, ArtifactRef, RoutingDecision } from './router.ts';
import type { Severity } from './mode3-energy.ts';
import type { PlaybookHit } from './learning.ts';

export interface ExplorationQuestion { id: string; question: string }
export interface ExplorationResult { id: string; answer: string; provenance: string[]; uncertainty: string[]; backendSessionId?: string }
export interface CheckpointPlan { ordinal: number; deliverable: string; dependencies: number[]; verificationScope: string[] }
export interface Mode3Plan { checkpoints: CheckpointPlan[] }
export interface AdversarialTest {
  id: string; kind: 'unit' | 'system'; objectiveId: string; noveltyCategory: 'novel' | 'redundant' | 'trivial';
  targetScope: string; source: string; regressionDefectId: string | null;
}
export interface TestOutcome { testId: string; kind: 'unit' | 'system'; outcome: 'pass' | 'fail' | 'deferred' | 'error' | 'invalid'; summary: string }
export interface CheckpointReview {
  turnStatus: 'completed' | 'failed' | 'interrupted'; candidateCommit: string; approved: boolean;
  findings: Array<{ id: string; description: string; evidence: string; severity: Severity; testId: string | null }>;
  resolvedFindingIds: string[]; checks: Array<{ id: string; outcome: 'pass' | 'fail' }>;
  invalidTests?: Array<{ testId: string; reason: string }>;
  summary: string;
}
export interface Mode3Context {
  taskId: string; request: string; acceptanceCriteria: AcceptanceCriterion[]; artifactRefs: ArtifactRef[];
}
export interface Mode3Backend extends ModeAgentBackend {
  sessionForRole?(role: string, result: unknown): string | null;
  canRecycleMode3Role?(role: 'adversary' | 'reviewer'): boolean;
  recycleMode3Role?(role: 'adversary' | 'reviewer', path: string, handoff: string): Promise<string>;
  questions(input: Mode3Context & { workspacePath: string }): Promise<ExplorationQuestion[]>;
  explore(input: Mode3Context & { question: ExplorationQuestion; baselinePath: string }): Promise<ExplorationResult>;
  plan(input: Mode3Context & { workspacePath: string; exploration: ExplorationResult[] }): Promise<Mode3Plan>;
  implementCheckpoint(input: Mode3Context & { workspacePath: string; checkpoint: CheckpointPlan;
    exploration: ExplorationResult[]; findings: CheckpointReview['findings']; round: number;
    continuationGuidance: string | null }): Promise<WorkerReport>;
  reviewCheckpoint(input: Mode3Context & { snapshotPath: string; candidateCommit: string;
    checkpoint: CheckpointPlan; tests: AdversarialTest[]; outcomes: TestOutcome[];
    previousFindings: CheckpointReview['findings']; round: number }): Promise<CheckpointReview>;
  authorTests(input: Mode3Context & { baselinePath: string; artifactPath: string; isolationProfilePath: string; round: number;
    priorOutcomes: TestOutcome[]; energy: number; continuationGuidance: string | null;
    playbook: PlaybookHit[] }): Promise<AdversarialTest[]>;
}
export interface TestRunner {
  run(snapshotPath: string, test: AdversarialTest, outputPath: string): Promise<TestOutcome>;
}

const obj = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const nonempty = (value: unknown): value is string => typeof value === 'string' && !!value.trim();
export function validateQuestions(value: unknown): ExplorationQuestion[] {
  if (!Array.isArray(value) || !value.every(q => obj(q) && nonempty(q.id) && nonempty(q.question)) ||
      new Set(value.map(q => q.id)).size !== value.length) throw new Error('invalid exploration questions');
  return value as ExplorationQuestion[];
}
export function validatePlan(value: unknown): Mode3Plan {
  if (!obj(value) || !Array.isArray(value.checkpoints) || !value.checkpoints.length ||
      !value.checkpoints.every((c, i) => obj(c) && c.ordinal === i + 1 && nonempty(c.deliverable) &&
        Array.isArray(c.dependencies) && c.dependencies.every((d: unknown) => Number.isInteger(d) && (d as number) > 0 && (d as number) < (c.ordinal as number)) &&
        Array.isArray(c.verificationScope) && c.verificationScope.length > 0 && c.verificationScope.every(nonempty)))
    throw new Error('invalid Mode 3 checkpoint plan');
  return value as unknown as Mode3Plan;
}
export function validateTests(value: unknown): AdversarialTest[] {
  if (!Array.isArray(value) || value.length > 8 || !value.every(t => obj(t) && nonempty(t.id) && t.id.length <= 80 &&
      ['unit','system'].includes(String(t.kind)) &&
      nonempty(t.objectiveId) && ['novel','redundant','trivial'].includes(String(t.noveltyCategory)) &&
      nonempty(t.targetScope) && nonempty(t.source) && Buffer.byteLength(t.source) <= 16000 &&
      (t.regressionDefectId === null || nonempty(t.regressionDefectId))) ||
      new Set(value.map(t => t.id)).size !== value.length) throw new Error('invalid adversarial tests');
  return value as AdversarialTest[];
}
export function validateCheckpointReview(value: unknown, commit: string): CheckpointReview {
  if (!obj(value) || value.candidateCommit !== commit || !['completed','failed','interrupted'].includes(String(value.turnStatus)) ||
      typeof value.approved !== 'boolean' || !nonempty(value.summary) || !Array.isArray(value.findings) ||
      !value.findings.every(f => obj(f) && nonempty(f.id) && nonempty(f.description) && nonempty(f.evidence) &&
        ['low','medium','high'].includes(String(f.severity)) && (f.testId === null || nonempty(f.testId))) ||
      !Array.isArray(value.resolvedFindingIds) || !value.resolvedFindingIds.every(nonempty) ||
      (value.invalidTests !== undefined && (!Array.isArray(value.invalidTests) ||
        !value.invalidTests.every(t => obj(t) && nonempty(t.testId) && nonempty(t.reason)))) ||
      !Array.isArray(value.checks) || !value.checks.length ||
      !value.checks.every(c => obj(c) && nonempty(c.id) && ['pass','fail'].includes(String(c.outcome))))
    throw new Error('invalid or stale Mode 3 review');
  return value as unknown as CheckpointReview;
}

export function defaultMode3Decision(taskId: string): RoutingDecision {
  return { taskId, scores: { 1: 0.02, 2: 0.04, 3: 0.92, 4: 0.02 }, proposedMode: 3, mode4Suitable: false,
    rationale: 'Fixture needs exploration and adversarial tests', artifactRefs: [], uncertainties: [], dependencies: [],
    acceptanceCriteria: [{ id: 'value', description: 'Requested value is correct', required: true }] };
}
