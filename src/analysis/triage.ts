import type { TestResult } from '../model.js';
import { plural, type Analysis, type TestStats } from './analyze.js';

/**
 * Category of a non-passing test in the run being triaged.
 * - `known-flaky`     : failed now, and history already shows flakiness for this test.
 * - `already-failing` : failed now, and it was already failing before this run.
 * - `new-failure`     : failed now, with no flakiness or failure history. Likely a real regression.
 * - `recovered`       : failed and then passed on retry within this run.
 */
export type TriageCategory = 'known-flaky' | 'already-failing' | 'new-failure' | 'recovered';

/**
 * When the triage gate fails (exit code 1).
 * - `unexplained` : any failure that is not explained by known flakiness (default).
 * - `any`         : any failure at all, including known flaky ones.
 * - `never`       : never; report only.
 */
export type FailOn = 'unexplained' | 'any' | 'never';

export const FAIL_ON_VALUES: readonly FailOn[] = ['unexplained', 'any', 'never'];

export interface TriageItem {
  test: TestResult;
  category: TriageCategory;
  explanation: string;
  history: TestStats | null;
}

export interface TriageResult {
  run: { total: number; passed: number; failed: number; flaky: number; skipped: number };
  /** Non-passing tests, most urgent first. */
  items: TriageItem[];
  counts: Record<TriageCategory, number>;
  /** Number of historical runs the decision was based on. */
  historyRuns: number;
  failOn: FailOn;
  gateFailed: boolean;
  /** One-sentence verdict suitable for a log line or job summary heading. */
  verdict: string;
}

const CATEGORY_ORDER: Record<TriageCategory, number> = {
  'new-failure': 0,
  'already-failing': 1,
  'known-flaky': 2,
  recovered: 3,
};

/**
 * Classifies the failures of the current run using an analysis of earlier runs.
 * The analysis should not include the current run itself.
 */
export function triageRun(
  current: readonly TestResult[],
  analysis: Analysis,
  failOn: FailOn = 'unexplained',
): TriageResult {
  const statsById = new Map(analysis.tests.map((stats) => [stats.id, stats]));
  const run = { total: current.length, passed: 0, failed: 0, flaky: 0, skipped: 0 };
  const items: TriageItem[] = [];

  for (const test of current) {
    run[test.status] += 1;
    if (test.status !== 'failed' && test.status !== 'flaky') continue;
    const history = statsById.get(test.id) ?? null;
    items.push(classify(test, history, analysis.runs.length));
  }

  items.sort((a, b) => {
    const byCategory = CATEGORY_ORDER[a.category] - CATEGORY_ORDER[b.category];
    if (byCategory !== 0) return byCategory;
    return a.test.id < b.test.id ? -1 : a.test.id > b.test.id ? 1 : 0;
  });

  const counts: Record<TriageCategory, number> = {
    'new-failure': 0,
    'already-failing': 0,
    'known-flaky': 0,
    recovered: 0,
  };
  for (const item of items) counts[item.category] += 1;

  const unexplained = counts['new-failure'] + counts['already-failing'];
  const gateFailed =
    failOn === 'never' ? false : failOn === 'any' ? run.failed > 0 : unexplained > 0;

  return {
    run,
    items,
    counts,
    historyRuns: analysis.runs.length,
    failOn,
    gateFailed,
    verdict: verdict(run, counts),
  };
}

function classify(test: TestResult, history: TestStats | null, historyRuns: number): TriageItem {
  const knownFlaky = history?.classification === 'flaky' || history?.classification === 'suspect';

  if (test.status === 'flaky') {
    return {
      test,
      history,
      category: 'recovered',
      explanation: knownFlaky
        ? `Failed, then passed on retry. Known flaky: ${history?.reasons[0]?.toLowerCase() ?? 'see history'}.`
        : 'Failed, then passed on retry in this run.',
    };
  }

  if (!history || history.executed === 0) {
    return {
      test,
      history,
      category: 'new-failure',
      explanation:
        historyRuns === 0
          ? 'No history yet, so this failure cannot be attributed to flakiness.'
          : `Not seen in the last ${plural(historyRuns, 'run')} (new or renamed test).`,
    };
  }

  if (history.classification === 'failing') {
    return {
      test,
      history,
      category: 'already-failing',
      explanation: `Already failing before this run: ${history.reasons[0]?.toLowerCase() ?? 'see history'}.`,
    };
  }

  if (knownFlaky) {
    const rate = Math.round(history.flakeRate * 100);
    const evidence = history.reasons[0] ?? 'Flaky in recent history';
    // `suspect` rests on weaker evidence (flips across commits), so say so.
    const label = history.classification === 'suspect' ? 'Suspected flaky' : 'Known flaky';
    return {
      test,
      history,
      category: 'known-flaky',
      explanation: `${label}: ${evidence.toLowerCase()}${rate > 0 ? ` (flake rate ${rate}%)` : ''}.`,
    };
  }

  const passes = history.passed + history.flakyRuns;
  return {
    test,
    history,
    category: 'new-failure',
    explanation:
      history.failed === 0
        ? `Passed in all ${plural(passes, 'previous execution')}. Likely a real regression.`
        : `Passed ${passes} of ${plural(history.executed, 'previous execution')}, with no flakiness evidence.`,
  };
}

function verdict(run: TriageResult['run'], counts: Record<TriageCategory, number>): string {
  if (run.failed === 0 && run.flaky === 0)
    return `All ${plural(run.total - run.skipped, 'executed test')} passed.`;
  const parts: string[] = [];
  if (counts['new-failure'] > 0) parts.push(`${counts['new-failure']} new`);
  if (counts['already-failing'] > 0) parts.push(`${counts['already-failing']} already failing`);
  if (counts['known-flaky'] > 0) parts.push(`${counts['known-flaky']} known flaky`);
  const failurePart =
    run.failed > 0
      ? `${plural(run.failed, 'failure')}${parts.length > 0 ? `: ${parts.join(', ')}` : ''}`
      : 'No failures';
  const recoveredPart = counts.recovered > 0 ? `; ${counts.recovered} recovered on retry` : '';
  return `${failurePart}${recoveredPart}.`;
}
