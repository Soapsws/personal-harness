import type { ApprovalRequest } from './spike.ts';

export function implementationCommandOutsideCandidate(phase: string, request: ApprovalRequest) {
  return phase !== 'conversation' && request.method === 'item/commandExecution/requestApproval';
}
