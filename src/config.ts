import { homedir } from 'node:os';
import { resolve } from 'node:path';

export interface HarnessConfig {
  dataDir: string;
  maxRetries: number;
  noProgressThreshold: number;
  maxConcurrentTurns: number;
  routingMargin: number;
  maxStagnationContinuations: number;
}

export function loadConfig(overrides: Partial<HarnessConfig> = {}): HarnessConfig {
  const config: HarnessConfig = {
    dataDir: resolve(homedir(), '.local/share/personal-harness'),
    maxRetries: 3,
    noProgressThreshold: 2,
    maxConcurrentTurns: 3,
    routingMargin: 0.08,
    maxStagnationContinuations: 1,
    ...overrides
  };
  if (!config.dataDir || !Number.isInteger(config.maxRetries) || config.maxRetries < 0 ||
      !Number.isInteger(config.noProgressThreshold) || config.noProgressThreshold < 1 ||
      !Number.isInteger(config.maxConcurrentTurns) || config.maxConcurrentTurns < 1 ||
      !Number.isFinite(config.routingMargin) || config.routingMargin < 0 || config.routingMargin > 1 ||
      !Number.isInteger(config.maxStagnationContinuations) || config.maxStagnationContinuations < 0)
    throw new Error('invalid harness configuration');
  config.dataDir = resolve(config.dataDir);
  return config;
}
