/**
 * Core domain types shared by the parser, the history store, analysis and reporters.
 */

/**
 * Outcome of one test within one run.
 * - `passed`  : every execution passed
 * - `failed`  : the test failed (including after any retries)
 * - `skipped` : the test did not execute
 * - `flaky`   : the test failed at least once and passed at least once **in the same run**
 *               (for example a retry that succeeded). This is the strongest flakiness signal.
 */
export type TestStatus = 'passed' | 'failed' | 'skipped' | 'flaky';

/** Stable identity of a test across runs. */
export interface TestIdentity {
  /** Suite or class name (JUnit `classname`, falling back to the enclosing `testsuite` name). */
  suite: string;
  /** Test name (JUnit `name`). */
  name: string;
  /** Source file when the reporter provides one. Informational, not part of the identity. */
  file?: string | undefined;
}

/** One test's merged result within a single run. */
export interface TestResult extends TestIdentity {
  /** Identity key, see {@link testKey}. */
  id: string;
  status: TestStatus;
  /** Total time spent on the test in this run, across all attempts, in milliseconds. */
  durationMs: number;
  /** Number of executions merged into this result (retries count as extra attempts). */
  attempts: number;
  /** First line of the failure message, truncated. Present for failed and flaky results. */
  message?: string | undefined;
}

/** Metadata that places a run in time and in the code's history. */
export interface RunMetadata {
  /** Unique run identifier. Re-ingesting an existing id is rejected unless replaced. */
  id: string;
  /** ISO-8601 timestamp of the run. */
  timestamp: string;
  /** Commit SHA the tests ran against, when known. Enables same-commit flake detection. */
  commit: string | null;
  /** Branch name, when known. */
  branch: string | null;
  /**
   * Execution environment label (for example `node-20` or `windows`). Outcomes are only
   * compared between runs of the same variant, so an OS-specific failure is not
   * mistaken for flakiness.
   */
  variant: string;
  /** CI provider that produced the run, or null for a local run. */
  ci: string | null;
}

export interface Run extends RunMetadata {
  results: TestResult[];
}

export const DEFAULT_VARIANT = 'default';

const KEY_SEPARATOR = '\u001f';

/** Builds the identity key used to match a test across runs. */
export function testKey(suite: string, name: string): string {
  return `${suite}${KEY_SEPARATOR}${name}`;
}

/** Human-readable label for a test: `suite › name`, or just the name when there is no suite. */
export function displayName(test: Pick<TestIdentity, 'suite' | 'name'>): string {
  return test.suite ? `${test.suite} › ${test.name}` : test.name;
}
