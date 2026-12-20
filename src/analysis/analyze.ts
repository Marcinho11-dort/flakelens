import type { History } from '../history/store.js';
import type { Run, TestStatus } from '../model.js';

/**
 * How a test is classified over the analysis window.
 * - `flaky`   : strong evidence. It passed after a retry within a run, or it both passed
 *               and failed on the same commit in the same variant.
 * - `failing` : it failed the most recent N executions in a row (currently broken).
 * - `suspect` : weak evidence. Its outcome flipped repeatedly across commits.
 * - `stable`  : no flakiness evidence (it may still have failed occasionally).
 * - `skipped` : it never executed in the window.
 */
export type Classification = 'flaky' | 'failing' | 'suspect' | 'stable' | 'skipped';

export interface AnalysisOptions {
  /** Analyze only the most recent N runs. Default 30. */
  window?: number;
  /** Only include runs recorded on this branch. */
  branch?: string | null;
  /** Only include runs of this variant. */
  variant?: string | null;
  /** Minimum outcome flips (without same-commit evidence) to call a test `suspect`. Default 3. */
  suspectFlips?: number;
  /** Consecutive trailing failures that make a test `failing`. Default 3. */
  failingStreak?: number;
  /** Run ids to leave out, for example the run currently being triaged. */
  excludeRunIds?: Iterable<string>;
  /** Clock used for `generatedAt`. */
  now?: Date;
}

export interface DurationStats {
  meanMs: number;
  p50Ms: number;
  p95Ms: number;
  maxMs: number;
  lastMs: number;
}

export interface LastFailure {
  runId: string;
  timestamp: string;
  commit: string | null;
  message: string | null;
}

export interface TestStats {
  id: string;
  suite: string;
  name: string;
  file: string | null;
  classification: Classification;
  /** Human-readable evidence for the classification, most important first. */
  reasons: string[];
  /** Runs in the window that contain this test. */
  runs: number;
  /** Runs in which the test executed (not skipped). */
  executed: number;
  passed: number;
  failed: number;
  /** Runs in which the test failed and then passed (retry). */
  flakyRuns: number;
  skipped: number;
  /** failed / executed. */
  failRate: number;
  /** Executions that carry flakiness evidence / executed. */
  flakeRate: number;
  /** Pass/fail transitions between consecutive executions of the same variant. */
  flips: number;
  /** Distinct (commit, variant) pairs on which the test both passed and failed. */
  sameCommitConflicts: number;
  /** Longest run of consecutive failures at the end of any variant's history. */
  failStreak: number;
  lastStatus: TestStatus | null;
  lastSeen: string | null;
  lastFailure: LastFailure | null;
  duration: DurationStats;
  /** Status in each analyzed run (aligned with Analysis.runs), null when absent. */
  timeline: Array<TestStatus | null>;
}

export interface RunSummary {
  id: string;
  timestamp: string;
  commit: string | null;
  branch: string | null;
  variant: string;
  ci: string | null;
  total: number;
  passed: number;
  failed: number;
  flaky: number;
  skipped: number;
  durationMs: number;
}

export interface Analysis {
  generatedAt: string;
  options: {
    window: number;
    branch: string | null;
    variant: string | null;
    suspectFlips: number;
    failingStreak: number;
  };
  /** Analyzed runs, oldest first. */
  runs: RunSummary[];
  totals: { runs: number; tests: number } & Record<Classification, number>;
  /** All tests seen in the window, most actionable first. */
  tests: TestStats[];
}

export const DEFAULT_WINDOW = 30;
export const DEFAULT_SUSPECT_FLIPS = 3;
export const DEFAULT_FAILING_STREAK = 3;

const CLASS_ORDER: Record<Classification, number> = {
  flaky: 0,
  failing: 1,
  suspect: 2,
  stable: 3,
  skipped: 4,
};

interface Execution {
  runIndex: number;
  run: Run;
  status: TestStatus;
  durationMs: number;
  message: string | undefined;
}

/** Selects the runs an analysis covers: filtered by branch/variant/exclusions, newest N. */
export function selectRuns(history: History, options: AnalysisOptions = {}): Run[] {
  const window = positiveInt(options.window, DEFAULT_WINDOW);
  const excluded = new Set(options.excludeRunIds ?? []);
  const filtered = history.runs.filter(
    (run) =>
      !excluded.has(run.id) &&
      (options.branch == null || run.branch === options.branch) &&
      (options.variant == null || run.variant === options.variant),
  );
  return filtered.slice(-window);
}

/** Computes per-test statistics and classifications over a window of runs. */
export function analyzeHistory(history: History, options: AnalysisOptions = {}): Analysis {
  const suspectFlips = positiveInt(options.suspectFlips, DEFAULT_SUSPECT_FLIPS);
  const failingStreak = positiveInt(options.failingStreak, DEFAULT_FAILING_STREAK);
  const runs = selectRuns(history, options);

  const executionsByTest = new Map<string, Execution[]>();
  const identity = new Map<string, { suite: string; name: string; file: string | null }>();

  runs.forEach((run, runIndex) => {
    for (const result of run.results) {
      let list = executionsByTest.get(result.id);
      if (!list) {
        list = [];
        executionsByTest.set(result.id, list);
      }
      list.push({
        runIndex,
        run,
        status: result.status,
        durationMs: result.durationMs,
        message: result.message,
      });
      const known = identity.get(result.id);
      if (!known || (!known.file && result.file)) {
        identity.set(result.id, {
          suite: result.suite,
          name: result.name,
          file: result.file ?? null,
        });
      }
    }
  });

  const tests: TestStats[] = [];
  for (const [id, executions] of executionsByTest) {
    const who = identity.get(id) ?? { suite: '', name: id, file: null };
    tests.push(computeStats(id, who, executions, runs.length, { suspectFlips, failingStreak }));
  }
  tests.sort(compareTests);

  const totals: Analysis['totals'] = {
    runs: runs.length,
    tests: tests.length,
    flaky: 0,
    failing: 0,
    suspect: 0,
    stable: 0,
    skipped: 0,
  };
  for (const test of tests) totals[test.classification] += 1;

  return {
    generatedAt: (options.now ?? new Date()).toISOString(),
    options: {
      window: positiveInt(options.window, DEFAULT_WINDOW),
      branch: options.branch ?? null,
      variant: options.variant ?? null,
      suspectFlips,
      failingStreak,
    },
    runs: runs.map(summarizeRun),
    totals,
    tests,
  };
}

function computeStats(
  id: string,
  who: { suite: string; name: string; file: string | null },
  executions: Execution[],
  windowRuns: number,
  thresholds: { suspectFlips: number; failingStreak: number },
): TestStats {
  let passed = 0;
  let failed = 0;
  let flakyRuns = 0;
  let skipped = 0;
  const durations: number[] = [];
  const timeline: Array<TestStatus | null> = Array.from({ length: windowRuns }, () => null);
  let lastFailure: LastFailure | null = null;

  for (const execution of executions) {
    timeline[execution.runIndex] = execution.status;
    switch (execution.status) {
      case 'passed':
        passed += 1;
        break;
      case 'failed':
        failed += 1;
        break;
      case 'flaky':
        flakyRuns += 1;
        break;
      case 'skipped':
        skipped += 1;
        break;
    }
    if (execution.status !== 'skipped') durations.push(execution.durationMs);
    if (execution.status === 'failed' || execution.status === 'flaky') {
      lastFailure = {
        runId: execution.run.id,
        timestamp: execution.run.timestamp,
        commit: execution.run.commit,
        message: execution.message ?? null,
      };
    }
  }
  const executed = passed + failed + flakyRuns;

  // Group executions by variant to compare like with like.
  const byVariant = new Map<string, Execution[]>();
  for (const execution of executions) {
    if (execution.status === 'skipped') continue;
    const list = byVariant.get(execution.run.variant) ?? [];
    list.push(execution);
    byVariant.set(execution.run.variant, list);
  }

  let flips = 0;
  let failStreak = 0;
  let streakVariant: string | null = null;
  for (const [variant, list] of byVariant) {
    let previous: boolean | null = null;
    for (const execution of list) {
      const ok = execution.status !== 'failed';
      if (previous !== null && previous !== ok) flips += 1;
      previous = ok;
    }
    let streak = 0;
    for (let i = list.length - 1; i >= 0 && list[i]?.status === 'failed'; i -= 1) streak += 1;
    if (streak > failStreak) {
      failStreak = streak;
      streakVariant = variant;
    }
  }

  // Same commit + same variant, opposite outcomes: the code did not change, the result did.
  const byCommit = new Map<string, { ok: boolean; failedCount: number }>();
  for (const execution of executions) {
    if (execution.status === 'skipped' || !execution.run.commit) continue;
    const key = `${execution.run.commit}\u0000${execution.run.variant}`;
    const group = byCommit.get(key) ?? { ok: false, failedCount: 0 };
    if (execution.status === 'failed') group.failedCount += 1;
    else group.ok = true;
    byCommit.set(key, group);
  }
  let sameCommitConflicts = 0;
  let contradictedFailures = 0;
  for (const group of byCommit.values()) {
    if (group.ok && group.failedCount > 0) {
      sameCommitConflicts += 1;
      contradictedFailures += group.failedCount;
    }
  }

  const flakyEvidence = flakyRuns + contradictedFailures;
  const variantNote = streakVariant && byVariant.size > 1 ? ` (variant ${streakVariant})` : '';
  const reasons: string[] = [];
  let classification: Classification;

  if (executed === 0) {
    classification = 'skipped';
    reasons.push(`Skipped in all ${plural(skipped, 'run')}`);
  } else if (failStreak >= thresholds.failingStreak) {
    classification = 'failing';
    reasons.push(`Failed the last ${plural(failStreak, 'run')} in a row${variantNote}`);
  } else if (flakyRuns > 0 || sameCommitConflicts > 0) {
    classification = 'flaky';
  } else if (flips >= thresholds.suspectFlips) {
    classification = 'suspect';
  } else {
    classification = 'stable';
  }

  if (flakyRuns > 0) reasons.push(`Passed on retry in ${plural(flakyRuns, 'run')}`);
  if (sameCommitConflicts > 0) {
    reasons.push(
      `Both passed and failed on the same commit (${plural(sameCommitConflicts, 'commit')})`,
    );
  }
  if (classification === 'suspect' || (classification === 'flaky' && flips > 0)) {
    reasons.push(
      `Outcome changed ${plural(flips, 'time')} across ${plural(executed, 'execution')}`,
    );
  }
  if (classification === 'stable' && failed > 0) {
    reasons.push(
      `Failed ${failed} of ${plural(executed, 'execution')}, without flakiness evidence`,
    );
  }

  const last = executions[executions.length - 1];
  return {
    id,
    suite: who.suite,
    name: who.name,
    file: who.file,
    classification,
    reasons,
    runs: executions.length,
    executed,
    passed,
    failed,
    flakyRuns,
    skipped,
    failRate: executed > 0 ? failed / executed : 0,
    flakeRate: executed > 0 ? flakyEvidence / executed : 0,
    flips,
    sameCommitConflicts,
    failStreak,
    lastStatus: last?.status ?? null,
    lastSeen: last?.run.timestamp ?? null,
    lastFailure,
    duration: durationStats(durations, executions),
    timeline,
  };
}

function durationStats(durations: number[], executions: Execution[]): DurationStats {
  const lastExecuted = [...executions]
    .reverse()
    .find((execution) => execution.status !== 'skipped');
  if (durations.length === 0) return { meanMs: 0, p50Ms: 0, p95Ms: 0, maxMs: 0, lastMs: 0 };
  const sorted = [...durations].sort((a, b) => a - b);
  const sum = sorted.reduce((total, value) => total + value, 0);
  return {
    meanMs: Math.round(sum / sorted.length),
    p50Ms: percentile(sorted, 0.5),
    p95Ms: percentile(sorted, 0.95),
    maxMs: sorted[sorted.length - 1] ?? 0,
    lastMs: lastExecuted?.durationMs ?? 0,
  };
}

/** Nearest-rank percentile of an ascending array. */
export function percentile(sorted: readonly number[], fraction: number): number {
  if (sorted.length === 0) return 0;
  const rank = Math.max(1, Math.ceil(fraction * sorted.length));
  return sorted[Math.min(rank, sorted.length) - 1] ?? 0;
}

function summarizeRun(run: Run): RunSummary {
  const summary: RunSummary = {
    id: run.id,
    timestamp: run.timestamp,
    commit: run.commit,
    branch: run.branch,
    variant: run.variant,
    ci: run.ci,
    total: run.results.length,
    passed: 0,
    failed: 0,
    flaky: 0,
    skipped: 0,
    durationMs: 0,
  };
  for (const result of run.results) {
    summary[result.status === 'passed' ? 'passed' : result.status] += 1;
    summary.durationMs += result.durationMs;
  }
  return summary;
}

function compareTests(a: TestStats, b: TestStats): number {
  const byClass = CLASS_ORDER[a.classification] - CLASS_ORDER[b.classification];
  if (byClass !== 0) return byClass;
  if (a.classification === 'failing' && a.failStreak !== b.failStreak)
    return b.failStreak - a.failStreak;
  if (a.flakeRate !== b.flakeRate) return b.flakeRate - a.flakeRate;
  if (a.failRate !== b.failRate) return b.failRate - a.failRate;
  if (a.flips !== b.flips) return b.flips - a.flips;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function positiveInt(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isInteger(value) && value > 0 ? value : fallback;
}

export function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}
