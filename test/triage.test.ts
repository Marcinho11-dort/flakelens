import { describe, expect, it } from 'vitest';
import { analyzeHistory } from '../src/analysis/analyze.js';
import { triageRun, type TriageResult } from '../src/analysis/triage.js';
import { result, runsFromPatterns } from './helpers.js';

const history = {
  runs: runsFromPatterns({ flakyTest: '..R...F.', brokenTest: '.....FFF', stableTest: '........' }),
};
const analysis = analyzeHistory(history);

function category(triage: TriageResult, name: string): string | undefined {
  return triage.items.find((item) => item.test.name === name)?.category;
}

describe('triageRun', () => {
  it('separates known flaky, already failing and new failures', () => {
    const triage = triageRun(
      [
        result('flakyTest', 'failed'),
        result('brokenTest', 'failed'),
        result('stableTest', 'failed'),
        result('brandNew', 'failed'),
        result('passing', 'passed'),
      ],
      analysis,
    );
    expect(category(triage, 'flakyTest')).toBe('known-flaky');
    expect(category(triage, 'brokenTest')).toBe('already-failing');
    expect(category(triage, 'stableTest')).toBe('new-failure');
    expect(category(triage, 'brandNew')).toBe('new-failure');
    expect(triage.items.map((item) => item.test.name)).toEqual([
      'brandNew',
      'stableTest',
      'brokenTest',
      'flakyTest',
    ]);
    expect(triage.counts).toEqual({
      'new-failure': 2,
      'already-failing': 1,
      'known-flaky': 1,
      recovered: 0,
    });
    expect(triage.run).toEqual({ total: 5, passed: 1, failed: 4, flaky: 0, skipped: 0 });
    expect(triage.historyRuns).toBe(8);
    expect(triage.verdict).toBe('4 failures: 2 new, 1 already failing, 1 known flaky.');
  });

  it('explains each decision in plain language', () => {
    const triage = triageRun(
      [result('stableTest', 'failed'), result('flakyTest', 'failed'), result('brandNew', 'failed')],
      analysis,
    );
    const explanation = (name: string): string =>
      triage.items.find((i) => i.test.name === name)?.explanation ?? '';
    expect(explanation('stableTest')).toBe(
      'Passed in all 8 previous executions. Likely a real regression.',
    );
    expect(explanation('flakyTest')).toMatch(
      /^Known flaky: passed on retry in 1 run \(flake rate \d+%\)\.$/,
    );
    expect(explanation('brandNew')).toBe('Not seen in the last 8 runs (new or renamed test).');
  });

  it('passes the default gate when every failure is known flaky', () => {
    const triage = triageRun(
      [result('flakyTest', 'failed'), result('stableTest', 'passed')],
      analysis,
    );
    expect(triage.gateFailed).toBe(false);
    expect(triage.verdict).toBe('1 failure: 1 known flaky.');
  });

  it('fails the gate on unexplained failures and honours --fail-on', () => {
    const current = [result('flakyTest', 'failed'), result('brokenTest', 'failed')];
    expect(triageRun(current, analysis, 'unexplained').gateFailed).toBe(true);
    expect(triageRun(current, analysis, 'never').gateFailed).toBe(false);
    expect(triageRun([result('flakyTest', 'failed')], analysis, 'any').gateFailed).toBe(true);
    expect(triageRun([result('flakyTest', 'failed')], analysis, 'unexplained').gateFailed).toBe(
      false,
    );
  });

  it('treats tests that passed on retry as recovered and never fails the gate for them', () => {
    const triage = triageRun(
      [result('stableTest', 'flaky'), result('flakyTest', 'flaky')],
      analysis,
      'any',
    );
    expect(triage.items.map((item) => item.category)).toEqual(['recovered', 'recovered']);
    expect(triage.gateFailed).toBe(false);
    expect(triage.verdict).toBe('No failures; 2 recovered on retry.');
    expect(triage.items.find((i) => i.test.name === 'flakyTest')?.explanation).toMatch(
      /Known flaky/,
    );
  });

  it('treats every failure as new when there is no history', () => {
    const triage = triageRun([result('anything', 'failed')], analyzeHistory({ runs: [] }));
    expect(triage.items[0]).toMatchObject({
      category: 'new-failure',
      explanation: 'No history yet, so this failure cannot be attributed to flakiness.',
    });
    expect(triage.gateFailed).toBe(true);
  });

  it('reports an all-green run', () => {
    const triage = triageRun([result('a', 'passed'), result('b', 'skipped')], analysis);
    expect(triage.items).toEqual([]);
    expect(triage.gateFailed).toBe(false);
    expect(triage.verdict).toBe('All 1 executed test passed.');
  });

  it('labels suspect tests as suspected, not known, flaky', () => {
    const suspect = analyzeHistory({ runs: runsFromPatterns({ flipper: '.F.F.F..' }) });
    const triage = triageRun([result('flipper', 'failed')], suspect);
    expect(triage.items[0]?.category).toBe('known-flaky');
    expect(triage.items[0]?.explanation).toMatch(/^Suspected flaky: outcome changed 6 times/);
  });

  it('explains a stable test with earlier one-off failures', () => {
    const blip = analyzeHistory({ runs: runsFromPatterns({ blip: '..F.....' }) });
    const triage = triageRun([result('blip', 'failed')], blip);
    expect(triage.items[0]?.explanation).toBe(
      'Passed 7 of 8 previous executions, with no flakiness evidence.',
    );
  });
});
