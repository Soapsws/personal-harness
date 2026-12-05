import { homedir } from 'node:os';
import { resolve } from 'node:path';

export interface HarnessConfig {
  dataDir: string;
  maxRetries: number;
  noProgressThreshold: number;
  maxConcurrentTurns: number;
  routingMargin: number;
  maxStagnationContinuations: number;
  mode3MaxRounds: number;
  mode3MaxTests: number;
  mode3MaxTestRuns: number;
  mode4MaxDepth: number;
  mode4MaxNodes: number;
  mode4SweepEnabled: boolean;
  mode4MaxSweeps: number;
  mode4MaxRepairs: number;
  memoryTrailsEnabled: boolean;
  memoryFeedbackEnabled: boolean;
  experienceRetrievalEnabled: boolean;
  playbookContributionEnabled: boolean;
  playbookRetrievalEnabled: boolean;
  maxRunWallMs: number;
  quotaStaleMs: number;
  quotaReservePercent: number;
  janitorMaxBatch: number;
  threadRecycleEnabled: boolean;
  threadRecycleInputTokens: number;
  threadRecycleMinCheckpoints: number;
  threadRecycleCooldownMs: number;
  threadRecycleMaxPerRole: number;
  mode3Energy: { version: string; initial: number; exhaustedBelow: number; highWarningAt: number;
    severityRewards: { low: number; medium: number; high: number }; novelPassDeduction: number; maxNovelPassesPerRound: number };
}

export function loadConfig(overrides: Partial<HarnessConfig> = {}): HarnessConfig {
  const config: HarnessConfig = {
    dataDir: resolve(homedir(), '.local/share/personal-harness'),
    maxRetries: 3,
    noProgressThreshold: 2,
    maxConcurrentTurns: 3,
    routingMargin: 0.08,
    maxStagnationContinuations: 1,
    mode3MaxRounds: 12,
    mode3MaxTests: 24,
    mode3MaxTestRuns: 60,
    mode4MaxDepth: 3,
    mode4MaxNodes: 24,
    mode4SweepEnabled: false,
    mode4MaxSweeps: 2,
    mode4MaxRepairs: 1,
    memoryTrailsEnabled: false,
    memoryFeedbackEnabled: false,
    experienceRetrievalEnabled: false,
    playbookContributionEnabled: false,
    playbookRetrievalEnabled: false,
    maxRunWallMs: 30 * 60 * 1000,
    quotaStaleMs: 5 * 60 * 1000,
    quotaReservePercent: 5,
    janitorMaxBatch: 5,
    threadRecycleEnabled: true,
    threadRecycleInputTokens: 100000,
    threadRecycleMinCheckpoints: 2,
    threadRecycleCooldownMs: 60_000,
    threadRecycleMaxPerRole: 3,
    mode3Energy: { version: 'pilot-v1', initial: 10, exhaustedBelow: 1, highWarningAt: 25,
      severityRewards: { low: 1, medium: 3, high: 5 }, novelPassDeduction: 1, maxNovelPassesPerRound: 4 },
    ...overrides
  };
  if (!config.dataDir || !Number.isInteger(config.maxRetries) || config.maxRetries < 0 ||
      !Number.isInteger(config.noProgressThreshold) || config.noProgressThreshold < 1 ||
      !Number.isInteger(config.maxConcurrentTurns) || config.maxConcurrentTurns < 1 ||
      !Number.isFinite(config.routingMargin) || config.routingMargin < 0 || config.routingMargin > 1 ||
      !Number.isInteger(config.maxStagnationContinuations) || config.maxStagnationContinuations < 0 ||
      !Number.isInteger(config.mode3MaxRounds) || config.mode3MaxRounds < 1 ||
      !Number.isInteger(config.mode3MaxTests) || config.mode3MaxTests < 2 ||
      !Number.isInteger(config.mode3MaxTestRuns) || config.mode3MaxTestRuns < 2 ||
      !Number.isInteger(config.mode4MaxDepth) || config.mode4MaxDepth < 1 ||
      !Number.isInteger(config.mode4MaxNodes) || config.mode4MaxNodes < 1 ||
      typeof config.mode4SweepEnabled !== 'boolean' ||
      !Number.isInteger(config.mode4MaxSweeps) || config.mode4MaxSweeps < 0 ||
      !Number.isInteger(config.mode4MaxRepairs) || config.mode4MaxRepairs < 0 ||
      typeof config.memoryTrailsEnabled !== 'boolean' || typeof config.memoryFeedbackEnabled !== 'boolean' ||
      typeof config.experienceRetrievalEnabled !== 'boolean' ||
      typeof config.playbookContributionEnabled !== 'boolean' || typeof config.playbookRetrievalEnabled !== 'boolean' ||
      !Number.isInteger(config.maxRunWallMs) || config.maxRunWallMs < 1000 ||
      !Number.isInteger(config.quotaStaleMs) || config.quotaStaleMs < 1000 ||
      !Number.isFinite(config.quotaReservePercent) || config.quotaReservePercent < 0 || config.quotaReservePercent > 100 ||
      !Number.isInteger(config.janitorMaxBatch) || config.janitorMaxBatch < 1 || config.janitorMaxBatch > 50 ||
      typeof config.threadRecycleEnabled !== 'boolean' ||
      !Number.isInteger(config.threadRecycleInputTokens) || config.threadRecycleInputTokens < 1000 ||
      !Number.isInteger(config.threadRecycleMinCheckpoints) || config.threadRecycleMinCheckpoints < 1 ||
      !Number.isInteger(config.threadRecycleCooldownMs) || config.threadRecycleCooldownMs < 0 ||
      !Number.isInteger(config.threadRecycleMaxPerRole) || config.threadRecycleMaxPerRole < 1 ||
      !config.mode3Energy.version.trim() || !Number.isFinite(config.mode3Energy.initial) || config.mode3Energy.initial < 0 ||
      !Number.isFinite(config.mode3Energy.exhaustedBelow) || config.mode3Energy.exhaustedBelow <= 0 ||
      !Number.isFinite(config.mode3Energy.highWarningAt) || config.mode3Energy.highWarningAt <= config.mode3Energy.exhaustedBelow ||
      !Object.values(config.mode3Energy.severityRewards).every(v => Number.isFinite(v) && v >= 0) ||
      !Number.isFinite(config.mode3Energy.novelPassDeduction) || config.mode3Energy.novelPassDeduction < 0 ||
      !Number.isInteger(config.mode3Energy.maxNovelPassesPerRound) || config.mode3Energy.maxNovelPassesPerRound < 1)
    throw new Error('invalid harness configuration');
  config.dataDir = resolve(config.dataDir);
  return config;
}
