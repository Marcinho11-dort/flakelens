import { describe, expect, it } from 'vitest';
import {
  analyzeHistory,
  percentile,
  type Analysis,
  type TestStats,
} from '../src/analysis/analyze.js';
import type { History } from '../src/history/store.js';
import { testKey } from '../src/model.js';
import { makeRun, result, runsFromPatterns } from './helpers.js';

function stats(analysis: Analysis, name: string): TestStats {
  const found = analysis.tests.find((t) => t.id === testKey('suite', name));
  if (!found) throw new Error(`missing ${name}`);
  return found;
}

function historyOf(patterns: Record<string, string>): History {
  return { runs: runsFromPatterns(patterns) };
}

describe('analyzeHistory: classification', () => {
  it('handles an empty history', () => {
    const analysis = analyzeHistory({ runs: [] }, { now: new Date('2026-12-20T00:00:00Z') });
    expect(analysis.totals).toEqual({
      runs: 0,
      tests: 0,
      flaky: 0,
      failing: 0,
      suspect: 0,
      stable: 0,
      skipped: 0,
    });
    expect(analysis.generatedAt).toBe('2026-12-20T00:00:00.000Z');
  });

  it('calls a test that passed on retry flaky, with the evidence', () => {
    const t = stats(analyzeHistory(historyOf({ a: '..R..' })), 'a');
    expect(t.classification).toBe('flaky');
    expect(t.flakyRuns).toBe(1);
    expect(t.flakeRate).toBeCloseTo(1 / 5);
    expect(t.failRate).toBe(0);
    expect(t.reasons).toEqual(['Passed on retry in 1 run']);
  });

  it('calls a test flaky when it passed and failed on the same commit and variant', () => {
    const history: History = {
      runs: [
        makeRun({ a: 'passed' }, { commit: 'abc', timestamp: '2026-01-01T00:00:00Z' }),
        makeRun({ a: 'failed' }, { commit: 'abc', timestamp: '2026-01-01T01:00:00Z' }),
        makeRun({ a: 'passed' }, { commit: 'def', timestamp: '2026-01-02T00:00:00Z' }),
      ],
    };
    const t = stats(analyzeHistory(history), 'a');
    expect(t.classification).toBe('flaky');
    expect(t.sameCommitConflicts).toBe(1);
    expect(t.flakeRate).toBeCloseTo(1 / 3);
    expect(t.reasons[0]).toBe('Both passed and failed on the same commit (1 commit)');
    expect(t.reasons[1]).toBe('Outcome changed 2 times across 3 executions');
  });

  it('does not call an environment-specific failure flaky (same commit, different variants)', () => {
    const history: History = {
      runs: [
        makeRun(
          { a: 'passed' },
          { commit: 'abc', variant: 'linux', timestamp: '2026-01-01T00:00:00Z' },
        ),
        makeRun(
          { a: 'failed' },
          { commit: 'abc', variant: 'windows', timestamp: '2026-01-01T00:01:00Z' },
        ),
      ],
    };
    const t = stats(analyzeHistory(history), 'a');
    expect(t.classification).toBe('stable');
    expect(t.sameCommitConflicts).toBe(0);
    expect(t.flips).toBe(0);
  });

  it('ignores same-commit evidence when the commit is unknown', () => {
    const history: History = {
      runs: [
        makeRun({ a: 'passed' }, { commit: null }),
        makeRun({ a: 'failed' }, { commit: null }),
      ],
    };
    expect(stats(analyzeHistory(history), 'a').sameCommitConflicts).toBe(0);
  });

  it('calls repeated flips across commits suspect, but not a single blip', () => {
    const analysis = analyzeHistory(historyOf({ flipper: '.F.F.', blip: '..F..' }));
    const flipper = stats(analysis, 'flipper');
    expect(flipper.classification).toBe('suspect');
    expect(flipper.flips).toBe(4);
    expect(flipper.reasons).toEqual(['Outcome changed 4 times across 5 executions']);

    const blip = stats(analysis, 'blip');
    expect(blip.classification).toBe('stable');
    expect(blip.flips).toBe(2);
    expect(blip.reasons).toEqual(['Failed 1 of 5 executions, without flakiness evidence']);
  });

  it('honours a custom suspectFlips threshold', () => {
    expect(
      stats(analyzeHistory(historyOf({ blip: '..F..' }), { suspectFlips: 2 }), 'blip')
        .classification,
    ).toBe('suspect');
  });

  it('calls a test failing after N consecutive failures, even if it was flaky before', () => {
    const analysis = analyzeHistory(
      historyOf({ broken: '....FFF', wasFlaky: 'R...FFF', recovering: '.FFF.' }),
    );
    expect(stats(analysis, 'broken')).toMatchObject({ classification: 'failing', failStreak: 3 });
    expect(stats(analysis, 'broken').reasons[0]).toBe('Failed the last 3 runs in a row');
    expect(stats(analysis, 'wasFlaky').classification).toBe('failing');
    expect(stats(analysis, 'recovering').classification).not.toBe('failing');
  });

  it('detects a failing streak within one variant of a matrix', () => {
    const runs = [];
    for (let i = 0; i < 3; i += 1) {
      runs.push(makeRun({ a: 'passed' }, { variant: 'linux', commit: `c${i}` }));
      runs.push(makeRun({ a: 'failed' }, { variant: 'windows', commit: `c${i}` }));
    }
    const t = stats(analyzeHistory({ runs }), 'a');
    expect(t.classification).toBe('failing');
    expect(t.reasons[0]).toBe('Failed the last 3 runs in a row (variant windows)');
  });

  it('classifies never-executed tests as skipped', () => {
    const t = stats(analyzeHistory(historyOf({ a: 'sss', b: '...' })), 'a');
    expect(t).toMatchObject({ classification: 'skipped', executed: 0, skipped: 3 });
    expect(t.reasons).toEqual(['Skipped in all 3 runs']);
  });

  it('sorts flaky, failing, suspect, stable, skipped and by severity within a class', () => {
    const analysis = analyzeHistory(
      historyOf({
        stable: '......',
        skip: 'ssssss',
        susp: '.F.F.F',
        fail: '...FFF',
        flakyLow: 'R.....',
        flakyHigh: 'RR.R..',
      }),
    );
    expect(analysis.tests.map((t) => t.name)).toEqual([
      'flakyHigh',
      'flakyLow',
      'fail',
      'susp',
      'stable',
      'skip',
    ]);
    expect(analysis.totals).toMatchObject({
      runs: 6,
      tests: 6,
      flaky: 2,
      failing: 1,
      suspect: 1,
      stable: 1,
      skipped: 1,
    });
  });
});

describe('analyzeHistory: window and filters', () => {
  it('only analyzes the most recent N runs', () => {
    const t = stats(analyzeHistory(historyOf({ a: 'R.........' }), { window: 5 }), 'a');
    expect(t.classification).toBe('stable');
    expect(t.runs).toBe(5);
  });

  it('filters by branch and variant, and excludes run ids', () => {
    const history: History = {
      runs: [
        makeRun({ a: 'flaky' }, { id: 'f1', branch: 'feature' }),
        makeRun({ a: 'passed' }, { id: 'm1', branch: 'main', variant: 'linux' }),
        makeRun({ a: 'flaky' }, { id: 'm2', branch: 'main', variant: 'windows' }),
      ],
    };
    expect(analyzeHistory(history, { branch: 'main' }).runs.map((r) => r.id)).toEqual(['m1', 'm2']);
    expect(analyzeHistory(history, { variant: 'linux' }).runs.map((r) => r.id)).toEqual(['m1']);
    expect(analyzeHistory(history, { excludeRunIds: ['m2', 'f1'] }).runs.map((r) => r.id)).toEqual([
      'm1',
    ]);
    expect(
      stats(analyzeHistory(history, { branch: 'main', variant: 'linux' }), 'a').classification,
    ).toBe('stable');
  });

  it('falls back to defaults for invalid numeric options', () => {
    const analysis = analyzeHistory(historyOf({ a: '.' }), {
      window: -1,
      suspectFlips: 0,
      failingStreak: 1.5,
    });
    expect(analysis.options).toMatchObject({ window: 30, suspectFlips: 3, failingStreak: 3 });
  });
});

describe('analyzeHistory: details', () => {
  it('aligns the timeline with analyzed runs and marks absent runs as null', () => {
    const t = stats(analyzeHistory(historyOf({ a: '. F', b: '...' })), 'a');
    expect(t.timeline).toEqual(['passed', null, 'failed']);
    expect(t.runs).toBe(2);
  });

  it('records the last failure with its message and commit', () => {
    const history: History = {
      runs: [
        makeRun({}, { commit: 'c1', results: [result('a', 'failed', { message: 'first' })] }),
        makeRun({}, { commit: 'c2', results: [result('a', 'failed', { message: 'second' })] }),
        makeRun({}, { commit: 'c3', results: [result('a', 'passed')] }),
      ],
    };
    const t = stats(analyzeHistory(history), 'a');
    expect(t.lastFailure).toMatchObject({ commit: 'c2', message: 'second' });
    expect(t.lastStatus).toBe('passed');
  });

  it('computes duration statistics over executed runs only', () => {
    const durations = [100, 200, 300, 400, 1000];
    const runs = durations.map((ms) =>
      makeRun({}, { results: [result('a', 'passed', { durationMs: ms })] }),
    );
    runs.push(makeRun({}, { results: [result('a', 'skipped', { durationMs: 99_999 })] }));
    const t = stats(analyzeHistory({ runs }), 'a');
    expect(t.duration).toEqual({ meanMs: 400, p50Ms: 300, p95Ms: 1000, maxMs: 1000, lastMs: 1000 });
  });

  it('summarizes each run', () => {
    const analysis = analyzeHistory(historyOf({ a: '.', b: 'F', c: 'R', d: 's' }));
    expect(analysis.runs[0]).toMatchObject({
      total: 4,
      passed: 1,
      failed: 1,
      flaky: 1,
      skipped: 1,
      durationMs: 40,
    });
  });

  it.each([
    [[], 0.5, 0],
    [[5], 0.95, 5],
    [[1, 2, 3, 4], 0.5, 2],
    [[1, 2, 3, 4], 0.95, 4],
    [[1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.9, 9],
  ])('percentile(%j, %d) = %d', (values, fraction, expected) => {
    expect(percentile(values, fraction)).toBe(expected);
  });
});
