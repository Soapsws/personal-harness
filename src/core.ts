import { randomUUID } from 'node:crypto';
import type { Mode } from './router.ts';

export type TaskState = 'CREATED' | 'ROUTING' | 'READY' | 'RUNNING' | 'VERIFYING' | 'SATISFIED' | 'AWAITING_USER' | 'FAILED' | 'CANCELLED' | 'INTERRUPTED';
export type RunState = 'ACTIVE' | 'SATISFIED' | 'FAILED' | 'CANCELLED' | 'INTERRUPTED';
export class UserInterruptionError extends Error {
  constructor() { super('turn interrupted by user'); }
}
export type ReasonCode = 'started' | 'mock_completed' | 'mock_failed' | 'mode1_completed' | 'mode2_completed' | 'mode3_completed' | 'mode4_completed' | 'process_restart' | 'user_cancelled' | 'user_interrupted' | 'invalid_result' | 'no_progress' | 'retry_limit' | 'budget_exhausted' | 'resource_deferred' | 'isolation_unavailable' | 'verification_stalled' | 'mode_not_implemented' | 'worker_blocked' | 'review_rejected';

export const transitions: Record<TaskState, readonly TaskState[]> = {
  CREATED: ['ROUTING', 'READY', 'FAILED', 'CANCELLED', 'INTERRUPTED'],
  ROUTING: ['READY', 'AWAITING_USER', 'FAILED', 'CANCELLED', 'INTERRUPTED'],
  READY: ['RUNNING', 'AWAITING_USER', 'FAILED', 'CANCELLED', 'INTERRUPTED'],
  RUNNING: ['VERIFYING', 'AWAITING_USER', 'FAILED', 'CANCELLED', 'INTERRUPTED'],
  VERIFYING: ['SATISFIED', 'RUNNING', 'AWAITING_USER', 'FAILED', 'CANCELLED', 'INTERRUPTED'],
  AWAITING_USER: ['READY', 'RUNNING', 'VERIFYING', 'FAILED', 'CANCELLED'],
  SATISFIED: [], FAILED: [], CANCELLED: [], INTERRUPTED: []
};

export function assertTransition(from: TaskState, to: TaskState) {
  if (!transitions[from]?.includes(to)) throw new Error(`invalid transition ${from} -> ${to}`);
}

export function newId() { return randomUUID(); }

export interface ExecutionEvent {
  sequence: number;
  id: string;
  at: string;
  projectId: string;
  runId: string | null;
  taskId: string | null;
  type: string;
  source: 'engine' | 'mock' | 'human' | 'codex';
  payload: Record<string, unknown>;
}

export interface TaskRecord {
  id: string;
  runId: string;
  parentId: string | null;
  state: TaskState;
  phase: string;
  reasonCode: ReasonCode | null;
  attempt: number;
  workspacePath: string | null;
  candidateCommit: string | null;
  updatedAt: string;
  selectedMode: Mode | null;
  routingFrozen: boolean;
}

export interface MockTurnResult {
  status: 'completed' | 'failed' | 'interrupted';
  text: string;
}

export interface AgentBackend {
  run(prompt: string, emit: (type: string, payload: Record<string, unknown>) => void): Promise<MockTurnResult>;
}
