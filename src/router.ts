export type Mode = 1 | 2 | 3 | 4;
export type ArtifactRef = { id: string; version: number };
export type AcceptanceCriterion = { id: string; description: string; required: boolean };

export interface RoutingDecision {
  taskId: string;
  scores: Record<Mode, number>;
  proposedMode: Mode;
  mode4Suitable: boolean;
  rationale: string;
  artifactRefs: ArtifactRef[];
  uncertainties: string[];
  acceptanceCriteria: AcceptanceCriterion[];
  dependencies: string[];
}

export interface RoutingPolicy { version: string; margin: number }
export interface RouteSelection { selectedMode: Mode; source: 'confidence_gate' | 'owner_override' | 'composition_policy'; policy: RoutingPolicy; rationale: string }

const modes: Mode[] = [1, 2, 3, 4];
const object = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const mode = (x: unknown): x is Mode => modes.includes(x as Mode);
const strings = (x: unknown): x is string[] => Array.isArray(x) && x.every(v => typeof v === 'string' && v.trim().length > 0);

export function validateDecision(raw: unknown, expectedTaskId: string, validArtifact: (ref: ArtifactRef) => boolean): RoutingDecision {
  if (!object(raw) || raw.taskId !== expectedTaskId || !object(raw.scores)) throw new Error('malformed routing decision');
  if (Object.keys(raw.scores).sort().join(',') !== '1,2,3,4') throw new Error('routing scores require modes 1-4 exactly');
  const scores = raw.scores as Record<string, unknown>;
  if (!modes.every(m => typeof scores[m] === 'number' && Number.isFinite(scores[m]) && (scores[m] as number) >= 0 && (scores[m] as number) <= 1))
    throw new Error('routing scores must be finite values in [0,1]');
  const sum = modes.reduce((n, m) => n + (scores[m] as number), 0);
  if (Math.abs(sum - 1) > 1e-6) throw new Error('routing scores must sum to 1');
  if (!mode(raw.proposedMode) || typeof raw.mode4Suitable !== 'boolean' ||
      (raw.proposedMode === 4 && !raw.mode4Suitable) || typeof raw.rationale !== 'string' || !raw.rationale.trim())
    throw new Error('invalid proposed mode or rationale');
  if (!Array.isArray(raw.artifactRefs) || !raw.artifactRefs.every(ref => object(ref) && typeof ref.id === 'string' &&
      Number.isSafeInteger(ref.version) && (ref.version as number) > 0 && validArtifact(ref as ArtifactRef)))
    throw new Error('invalid artifact reference');
  if (!strings(raw.uncertainties) && !(Array.isArray(raw.uncertainties) && raw.uncertainties.length === 0)) throw new Error('invalid uncertainties');
  if (!strings(raw.dependencies) && !(Array.isArray(raw.dependencies) && raw.dependencies.length === 0)) throw new Error('invalid dependencies');
  if (!Array.isArray(raw.acceptanceCriteria) || !raw.acceptanceCriteria.every(c => object(c) && typeof c.id === 'string' && !!c.id.trim() &&
      typeof c.description === 'string' && !!c.description.trim() && typeof c.required === 'boolean'))
    throw new Error('invalid acceptance criteria');
  const criteria = raw.acceptanceCriteria as AcceptanceCriterion[];
  if (!criteria.length || new Set(criteria.map(c => c.id)).size !== criteria.length) throw new Error('acceptance criteria must be nonempty and unique');
  if (new Set(raw.dependencies as string[]).size !== (raw.dependencies as string[]).length) throw new Error('duplicate dependencies');
  return raw as unknown as RoutingDecision;
}

export function chooseMode(decision: RoutingDecision, policy: RoutingPolicy, ownerOverride?: Mode,
  minimumMode?: Mode): RouteSelection {
  if (!policy.version.trim() || !Number.isFinite(policy.margin) || policy.margin < 0 || policy.margin > 1)
    throw new Error('invalid routing policy');
  if (ownerOverride !== undefined && !mode(ownerOverride)) throw new Error('invalid owner override');
  if (minimumMode !== undefined && !mode(minimumMode)) throw new Error('invalid composition minimum mode');
  if (ownerOverride !== undefined && minimumMode !== undefined && ownerOverride < minimumMode)
    throw new Error('owner override is below required composition verification mode');
  if (ownerOverride !== undefined) return { selectedMode: ownerOverride, source: 'owner_override', policy, rationale: 'Explicit owner override before execution' };
  const admissible = modes.filter(m => m !== 4 || decision.mode4Suitable);
  const leading = Math.max(...admissible.map(m => decision.scores[m]));
  const selectedMode = admissible.filter(m => decision.scores[m] >= leading - policy.margin - 1e-12).at(-1)!;
  if (minimumMode !== undefined && selectedMode < minimumMode)
    return { selectedMode: minimumMode, source: 'composition_policy', policy,
      rationale: `Composition child requires at least Mode ${minimumMode} before execution` };
  return { selectedMode, source: 'confidence_gate', policy, rationale: `Highest admissible mode within ${policy.margin} of leading score` };
}
