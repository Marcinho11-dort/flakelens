import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach } from 'vitest';
import type { CliIo } from '../src/commands/shared.js';
import { testKey, type Run, type TestResult, type TestStatus } from '../src/model.js';
import { runCli } from '../src/run.js';

export const FIXTURES = fileURLToPath(new URL('./fixtures/', import.meta.url));

export function fixture(name: string): string {
  return join(FIXTURES, name);
}

export async function readFixture(name: string): Promise<string> {
  return readFile(fixture(name), 'utf8');
}

const tempDirs: string[] = [];

/** Creates a temporary directory that is removed after the current test. */
export async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'flakelens-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});

export function result(
  name: string,
  status: TestStatus,
  options: Partial<TestResult> = {},
): TestResult {
  const suite = options.suite ?? 'suite';
  return {
    id: testKey(suite, name),
    suite,
    name,
    status,
    durationMs: options.durationMs ?? 10,
    attempts: options.attempts ?? 1,
    file: options.file,
    message:
      options.message ?? (status === 'failed' || status === 'flaky' ? `${name} failed` : undefined),
  };
}

let runCounter = 0;

/**
 * Builds a run. `statuses` maps test name to status, e.g. { a: 'passed', b: 'failed' }.
 */
export function makeRun(statuses: Record<string, TestStatus>, meta: Partial<Run> = {}): Run {
  runCounter += 1;
  const index = runCounter;
  return {
    id: meta.id ?? `run-${index}`,
    timestamp: meta.timestamp ?? new Date(Date.UTC(2026, 10, 1) + index * 3_600_000).toISOString(),
    commit: meta.commit === undefined ? `commit-${index}` : meta.commit,
    branch: meta.branch === undefined ? 'main' : meta.branch,
    variant: meta.variant ?? 'default',
    ci: meta.ci ?? null,
    results: meta.results ?? Object.entries(statuses).map(([name, status]) => result(name, status)),
  };
}

/** Builds a sequence of runs on distinct commits from strings like "..F.R" (one char per run). */
export function runsFromPatterns(patterns: Record<string, string>, meta: Partial<Run> = {}): Run[] {
  const length = Math.max(...Object.values(patterns).map((pattern) => pattern.length));
  const map: Record<string, TestStatus | undefined> = {
    '.': 'passed',
    F: 'failed',
    R: 'flaky',
    s: 'skipped',
    ' ': undefined,
  };
  const runs: Run[] = [];
  for (let i = 0; i < length; i += 1) {
    const statuses: Record<string, TestStatus> = {};
    for (const [name, pattern] of Object.entries(patterns)) {
      const status = map[pattern[i] ?? ' '];
      if (status) statuses[name] = status;
    }
    runs.push(makeRun(statuses, meta));
  }
  return runs;
}

export interface CapturedRun {
  code: number;
  stdout: string;
  stderr: string;
}

/** Runs the CLI in-process with captured output. */
export async function cli(
  args: string[],
  options: { cwd: string; env?: Record<string, string | undefined> },
): Promise<CapturedRun> {
  let stdout = '';
  let stderr = '';
  const io: CliIo = {
    stdout: { write: (chunk: string) => (stdout += chunk), isTTY: false },
    stderr: { write: (chunk: string) => (stderr += chunk), isTTY: false },
    env: { NO_COLOR: '1', ...options.env },
    cwd: options.cwd,
  };
  const code = await runCli(args, io);
  return { code, stdout, stderr };
}
