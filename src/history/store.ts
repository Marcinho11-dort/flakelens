import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { FlakelensError } from '../errors.js';
import { testKey, type Run, type TestResult, type TestStatus } from '../model.js';

/**
 * On-disk format, version 1.
 *
 * Test identities are stored once in `tests` and referenced by index from each run, which
 * keeps a history of thousands of tests over hundreds of runs to a few megabytes.
 *
 * ```json
 * {
 *   "format": "flakelens-history",
 *   "version": 1,
 *   "tests": [["suite", "name", "file-or-null"]],
 *   "runs": [{ "id": "...", "timestamp": "...", "commit": null, "branch": null,
 *              "variant": "default", "ci": null,
 *              "results": [[0, "p", 12]],
 *              "messages": [[3, "expected 1 to be 2"]] }]
 * }
 * ```
 *
 * Status codes: `p` passed, `f` failed, `s` skipped, `r` flaky within the run (retried).
 */
export interface HistoryFileV1 {
  format: typeof HISTORY_FORMAT;
  version: 1;
  tests: Array<[string, string, string | null]>;
  runs: StoredRunV1[];
}

interface StoredRunV1 {
  id: string;
  timestamp: string;
  commit: string | null;
  branch: string | null;
  variant: string;
  ci: string | null;
  results: Array<[number, StatusCode, number]>;
  messages?: Array<[number, string]>;
}

type StatusCode = 'p' | 'f' | 's' | 'r';

export const HISTORY_FORMAT = 'flakelens-history';
export const HISTORY_VERSION = 1;
export const DEFAULT_MAX_RUNS = 200;

const TO_CODE: Record<TestStatus, StatusCode> = {
  passed: 'p',
  failed: 'f',
  skipped: 's',
  flaky: 'r',
};
const FROM_CODE: Record<StatusCode, TestStatus> = {
  p: 'passed',
  f: 'failed',
  s: 'skipped',
  r: 'flaky',
};

/** In-memory history: runs ordered oldest to newest. */
export interface History {
  runs: Run[];
}

export function emptyHistory(): History {
  return { runs: [] };
}

/**
 * Loads a history file. A missing file yields an empty history; anything unreadable or
 * malformed raises a FlakelensError with a recovery hint.
 */
export async function loadHistory(path: string): Promise<History> {
  let raw: string;
  try {
    raw = await readFile(path, 'utf8');
  } catch (cause) {
    if (isNodeError(cause) && cause.code === 'ENOENT') return emptyHistory();
    throw new FlakelensError('E_READ', `Could not read history file ${path}: ${errorText(cause)}`, {
      cause,
    });
  }
  return deserializeHistory(raw, path);
}

export function deserializeHistory(raw: string, label = 'history'): History {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch (cause) {
    throw corrupt(label, 'it is not valid JSON', cause);
  }
  if (!isRecord(data) || data['format'] !== HISTORY_FORMAT) {
    throw corrupt(
      label,
      `it is not a flakelens history file (missing "format": "${HISTORY_FORMAT}")`,
    );
  }
  const version = data['version'];
  if (typeof version !== 'number' || !Number.isInteger(version)) {
    throw corrupt(label, 'the "version" field is missing or invalid');
  }
  if (version > HISTORY_VERSION) {
    throw new FlakelensError(
      'E_HISTORY_VERSION',
      `${label} uses history format version ${version}, but this flakelens only understands version ${HISTORY_VERSION}.`,
      { hint: 'Upgrade flakelens (npm install -D flakelens@latest) to read this file.' },
    );
  }

  const tests = data['tests'];
  const runs = data['runs'];
  if (!Array.isArray(tests) || !Array.isArray(runs)) {
    throw corrupt(label, '"tests" and "runs" must be arrays');
  }

  const catalog: Array<{ id: string; suite: string; name: string; file: string | undefined }> = (
    tests as unknown[]
  ).map((entry, index) => {
    if (
      !Array.isArray(entry) ||
      typeof entry[0] !== 'string' ||
      typeof entry[1] !== 'string' ||
      !(entry[2] === null || typeof entry[2] === 'string')
    ) {
      throw corrupt(label, `tests[${index}] must be [suite, name, file|null]`);
    }
    const [suite, name, file] = entry as [string, string, string | null];
    return { id: testKey(suite, name), suite, name, file: file ?? undefined };
  });

  const parsedRuns: Run[] = (runs as unknown[]).map((run, runIndex) => {
    if (!isRecord(run)) throw corrupt(label, `runs[${runIndex}] must be an object`);
    const where = `runs[${runIndex}]`;
    const id = requireString(run['id'], `${where}.id`, label);
    const timestamp = requireString(run['timestamp'], `${where}.timestamp`, label);
    if (!Number.isFinite(Date.parse(timestamp)))
      throw corrupt(label, `${where}.timestamp is not a valid date`);
    const variant = requireString(run['variant'], `${where}.variant`, label);
    const commit = optionalString(run['commit'], `${where}.commit`, label);
    const branch = optionalString(run['branch'], `${where}.branch`, label);
    const ci = optionalString(run['ci'], `${where}.ci`, label);

    const messages = new Map<number, string>();
    if (run['messages'] !== undefined) {
      if (!Array.isArray(run['messages']))
        throw corrupt(label, `${where}.messages must be an array`);
      for (const entry of run['messages'] as unknown[]) {
        if (Array.isArray(entry) && typeof entry[0] === 'number' && typeof entry[1] === 'string') {
          messages.set(entry[0], entry[1]);
        } else {
          throw corrupt(label, `${where}.messages entries must be [testIndex, message]`);
        }
      }
    }

    if (!Array.isArray(run['results'])) throw corrupt(label, `${where}.results must be an array`);
    const results: TestResult[] = (run['results'] as unknown[]).map((entry, resultIndex) => {
      if (
        !Array.isArray(entry) ||
        typeof entry[0] !== 'number' ||
        typeof entry[1] !== 'string' ||
        typeof entry[2] !== 'number'
      ) {
        throw corrupt(
          label,
          `${where}.results[${resultIndex}] must be [testIndex, status, durationMs]`,
        );
      }
      const [testIndex, code, durationMs] = entry as [number, string, number];
      const test = catalog[testIndex];
      if (!test)
        throw corrupt(
          label,
          `${where}.results[${resultIndex}] refers to unknown test ${testIndex}`,
        );
      if (!(code in FROM_CODE))
        throw corrupt(label, `${where}.results[${resultIndex}] has unknown status "${code}"`);
      return {
        id: test.id,
        suite: test.suite,
        name: test.name,
        file: test.file,
        status: FROM_CODE[code as StatusCode],
        durationMs: Math.max(0, durationMs),
        attempts: 1,
        message: messages.get(testIndex),
      };
    });

    return { id, timestamp, commit, branch, variant, ci, results };
  });

  parsedRuns.sort(compareRuns);
  return { runs: parsedRuns };
}

/** Serializes a history, keeping only the newest `maxRuns` runs and dropping unused tests. */
export function serializeHistory(history: History, maxRuns = DEFAULT_MAX_RUNS): string {
  const runs = [...history.runs].sort(compareRuns).slice(-Math.max(1, maxRuns));
  const indexByKey = new Map<string, number>();
  const tests: HistoryFileV1['tests'] = [];

  const storedRuns: StoredRunV1[] = runs.map((run) => {
    const results: StoredRunV1['results'] = [];
    const messages: Array<[number, string]> = [];
    for (const result of run.results) {
      let index = indexByKey.get(result.id);
      if (index === undefined) {
        index = tests.length;
        indexByKey.set(result.id, index);
        tests.push([result.suite, result.name, result.file ?? null]);
      }
      results.push([index, TO_CODE[result.status], Math.round(result.durationMs)]);
      if (result.message && (result.status === 'failed' || result.status === 'flaky')) {
        messages.push([index, result.message]);
      }
    }
    const stored: StoredRunV1 = {
      id: run.id,
      timestamp: run.timestamp,
      commit: run.commit,
      branch: run.branch,
      variant: run.variant,
      ci: run.ci,
      results,
    };
    if (messages.length > 0) stored.messages = messages;
    return stored;
  });

  const file: HistoryFileV1 = {
    format: HISTORY_FORMAT,
    version: HISTORY_VERSION,
    tests,
    runs: storedRuns,
  };
  return `${JSON.stringify(file)}\n`;
}

/**
 * Writes a history file atomically: the data goes to a temporary file in the same
 * directory, which is then renamed over the target, so a crash never leaves a
 * half-written history behind.
 */
export async function saveHistory(
  path: string,
  history: History,
  maxRuns = DEFAULT_MAX_RUNS,
): Promise<void> {
  const data = serializeHistory(history, maxRuns);
  const temp = `${path}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(temp, data, 'utf8');
    await rename(temp, path);
  } catch (cause) {
    await rm(temp, { force: true }).catch(() => undefined);
    throw new FlakelensError(
      'E_HISTORY_WRITE',
      `Could not write history file ${path}: ${errorText(cause)}`,
      {
        cause,
        hint: 'Check that the directory exists and is writable, or pass --history <path>.',
      },
    );
  }
}

/**
 * Adds a run to a history. Rejects a run whose id already exists unless `replace` is set,
 * which protects against ingesting the same CI job twice.
 */
export function addRun(history: History, run: Run, options: { replace?: boolean } = {}): History {
  const existing = history.runs.findIndex((candidate) => candidate.id === run.id);
  if (existing !== -1 && !options.replace) {
    throw new FlakelensError(
      'E_DUPLICATE_RUN',
      `A run with id "${run.id}" is already recorded in the history.`,
      {
        hint: 'Each run needs a unique id. In a CI matrix give every leg its own --variant, pass --run-id explicitly, or use --replace to overwrite the earlier run.',
      },
    );
  }
  const runs =
    existing === -1
      ? [...history.runs, run]
      : history.runs.map((r, i) => (i === existing ? run : r));
  runs.sort(compareRuns);
  return { runs };
}

function compareRuns(a: Run, b: Run): number {
  const byTime = Date.parse(a.timestamp) - Date.parse(b.timestamp);
  if (byTime !== 0 && Number.isFinite(byTime)) return byTime;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function corrupt(label: string, reason: string, cause?: unknown): FlakelensError {
  return new FlakelensError('E_HISTORY_CORRUPT', `Cannot read ${label}: ${reason}.`, {
    cause,
    hint: 'Restore the file from a backup or CI cache, or delete it to start a fresh history (it is recreated on the next ingest).',
  });
}

function requireString(value: unknown, field: string, label: string): string {
  if (typeof value !== 'string' || value.length === 0)
    throw corrupt(label, `${field} must be a non-empty string`);
  return value;
}

function optionalString(value: unknown, field: string, label: string): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') throw corrupt(label, `${field} must be a string or null`);
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNodeError(value: unknown): value is NodeJS.ErrnoException {
  return value instanceof Error && 'code' in value;
}

function errorText(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}
