import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  DEFAULT_FAILING_STREAK,
  DEFAULT_SUSPECT_FLIPS,
  DEFAULT_WINDOW,
} from './analysis/analyze.js';
import { FAIL_ON_VALUES, type FailOn } from './analysis/triage.js';
import { FlakelensError } from './errors.js';
import { DEFAULT_MAX_RUNS } from './history/store.js';

export interface FlakelensConfig {
  /** Path of the history file, relative to the working directory. */
  history: string;
  /** Runs kept in the history file; older runs are dropped on write. */
  maxRuns: number;
  /** Runs analyzed by `report` and `triage`. */
  window: number;
  /** Outcome flips that make a test `suspect`. */
  suspectFlips: number;
  /** Trailing consecutive failures that make a test `failing`. */
  failingStreak: number;
  /** Largest report file accepted, in megabytes. */
  maxFileSizeMb: number;
  /** Default triage gate. */
  failOn: FailOn;
}

export const CONFIG_FILE_NAME = 'flakelens.config.json';
export const HISTORY_ENV_VAR = 'FLAKELENS_HISTORY';

export const DEFAULT_CONFIG: Readonly<FlakelensConfig> = Object.freeze({
  history: '.flakelens/history.json',
  maxRuns: DEFAULT_MAX_RUNS,
  window: DEFAULT_WINDOW,
  suspectFlips: DEFAULT_SUSPECT_FLIPS,
  failingStreak: DEFAULT_FAILING_STREAK,
  maxFileSizeMb: 50,
  failOn: 'unexplained',
});

type Validator = (value: unknown, key: string, label: string) => unknown;

const positiveInteger =
  (max: number): Validator =>
  (value, key, label) => {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > max) {
      throw configError(
        label,
        `"${key}" must be a whole number between 1 and ${max}, got ${JSON.stringify(value)}`,
      );
    }
    return value;
  };

const VALIDATORS: Record<keyof FlakelensConfig, Validator> = {
  history: (value, key, label) => {
    if (typeof value !== 'string' || value.trim() === '') {
      throw configError(label, `"${key}" must be a non-empty path string`);
    }
    return value;
  },
  maxRuns: positiveInteger(100_000),
  window: positiveInteger(100_000),
  suspectFlips: positiveInteger(1_000),
  failingStreak: positiveInteger(1_000),
  maxFileSizeMb: positiveInteger(4_096),
  failOn: (value, key, label) => {
    if (typeof value !== 'string' || !(FAIL_ON_VALUES as readonly string[]).includes(value)) {
      throw configError(
        label,
        `"${key}" must be one of ${FAIL_ON_VALUES.join(', ')}, got ${JSON.stringify(value)}`,
      );
    }
    return value;
  },
};

/** Validates a parsed config object, rejecting unknown keys with a suggestion. */
export function validateConfig(raw: unknown, label = CONFIG_FILE_NAME): Partial<FlakelensConfig> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw configError(label, 'the file must contain a JSON object');
  }
  const result: Partial<FlakelensConfig> = {};
  const known = Object.keys(VALIDATORS);
  for (const [key, value] of Object.entries(raw)) {
    if (key === '$schema') continue;
    if (!Object.hasOwn(VALIDATORS, key)) {
      const suggestion = closest(key, known);
      throw configError(
        label,
        `unknown option "${key}"${suggestion ? ` (did you mean "${suggestion}"?)` : ''}. Valid options: ${known.join(', ')}`,
      );
    }
    const typedKey = key as keyof FlakelensConfig;
    (result as Record<string, unknown>)[typedKey] = VALIDATORS[typedKey](value, key, label);
  }
  return result;
}

export interface LoadedConfig {
  config: FlakelensConfig;
  /** Absolute path of the config file that was read, or null when defaults were used. */
  path: string | null;
}

/**
 * Loads configuration with this precedence (highest first):
 * explicit CLI flags (applied by the caller) > FLAKELENS_HISTORY > config file > defaults.
 */
export async function loadConfig(
  cwd: string,
  env: Readonly<Record<string, string | undefined>>,
  explicitPath?: string,
): Promise<LoadedConfig> {
  const path = resolve(cwd, explicitPath ?? CONFIG_FILE_NAME);
  let fileConfig: Partial<FlakelensConfig> = {};
  let usedPath: string | null = null;

  let raw: string | null = null;
  try {
    raw = await readFile(path, 'utf8');
  } catch (cause) {
    const missing = cause instanceof Error && 'code' in cause && cause.code === 'ENOENT';
    if (!missing || explicitPath !== undefined) {
      throw new FlakelensError(
        'E_CONFIG',
        `Could not read config file ${path}: ${(cause as Error).message}`,
        { cause },
      );
    }
  }

  if (raw !== null) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (cause) {
      throw configError(path, `it is not valid JSON (${(cause as Error).message})`);
    }
    fileConfig = validateConfig(parsed, path);
    usedPath = path;
  }

  const config: FlakelensConfig = { ...DEFAULT_CONFIG, ...fileConfig };
  const envHistory = env[HISTORY_ENV_VAR]?.trim();
  if (envHistory) config.history = envHistory;
  return { config, path: usedPath };
}

function configError(label: string, reason: string): FlakelensError {
  return new FlakelensError('E_CONFIG', `Invalid configuration in ${label}: ${reason}.`, {
    hint: 'See "Configuration" in the flakelens README for every option and its default.',
  });
}

/** Returns the candidate with the smallest edit distance, if it is close enough. */
export function closest(input: string, candidates: readonly string[]): string | undefined {
  let best: string | undefined;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const candidate of candidates) {
    const distance = levenshtein(input.toLowerCase(), candidate.toLowerCase());
    if (distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
    }
  }
  return bestDistance <= Math.max(2, Math.floor(input.length / 3)) ? best : undefined;
}

function levenshtein(a: string, b: string): number {
  const previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    let diagonal = previous[0] ?? 0;
    previous[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const temp = previous[j] ?? 0;
      previous[j] = Math.min(
        (previous[j] ?? 0) + 1,
        (previous[j - 1] ?? 0) + 1,
        diagonal + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      diagonal = temp;
    }
  }
  return previous[b.length] ?? 0;
}
