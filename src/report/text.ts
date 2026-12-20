import { plural, type Analysis, type Classification, type TestStats } from '../analysis/analyze.js';
import type { TriageCategory, TriageResult } from '../analysis/triage.js';
import { displayName, type Run } from '../model.js';
import { createStyler, stripControl, type Styler } from '../terminal.js';
import {
  formatDate,
  formatDuration,
  formatPercent,
  shortSha,
  timelineString,
  truncate,
} from './format.js';

export interface TextOptions {
  styler?: Styler;
  /** Maximum rows per section. Default 15. */
  limit?: number;
}

const SECTION_TITLES: Record<Exclude<Classification, 'stable' | 'skipped'>, string> = {
  flaky: 'Flaky tests',
  failing: 'Failing tests',
  suspect: 'Suspect tests (outcome flips across commits)',
};

function safe(text: string): string {
  return stripControl(text);
}

/** Renders an analysis for the terminal. */
export function renderAnalysisText(analysis: Analysis, options: TextOptions = {}): string {
  const s = options.styler ?? createStyler(false);
  const limit = options.limit ?? 15;
  const lines: string[] = [];
  const { totals } = analysis;

  if (totals.runs === 0) {
    return [
      s.bold('flakelens: no runs recorded yet.'),
      '',
      'Record a run after your tests finish:',
      '  npx flakelens ingest "reports/**/*.xml"',
      '',
    ].join('\n');
  }

  const first = analysis.runs[0];
  const last = analysis.runs[analysis.runs.length - 1];
  const scope = [
    analysis.options.branch ? `branch ${analysis.options.branch}` : null,
    analysis.options.variant ? `variant ${analysis.options.variant}` : null,
  ].filter(Boolean);
  lines.push(
    `${s.bold('flakelens')} ${s.dim('·')} ${plural(totals.runs, 'run')} analyzed (${formatDate(first?.timestamp ?? null)} → ${formatDate(last?.timestamp ?? null)})${scope.length > 0 ? ` ${s.dim('·')} ${scope.join(', ')}` : ''} ${s.dim('·')} ${plural(totals.tests, 'test')}`,
  );
  lines.push('');
  lines.push(
    `  ${s.yellow(`${totals.flaky} flaky`)}   ${s.red(`${totals.failing} failing`)}   ${s.magenta(`${totals.suspect} suspect`)}   ${s.green(`${totals.stable} stable`)}${totals.skipped > 0 ? `   ${s.dim(`${totals.skipped} skipped`)}` : ''}`,
  );

  for (const classification of ['flaky', 'failing', 'suspect'] as const) {
    const tests = analysis.tests.filter((test) => test.classification === classification);
    if (tests.length === 0) continue;
    lines.push('');
    lines.push(s.bold(`${SECTION_TITLES[classification]} (${tests.length})`));
    for (const test of tests.slice(0, limit)) lines.push(...testLines(test, s));
    if (tests.length > limit)
      lines.push(s.dim(`  … and ${tests.length - limit} more (use --limit or --format html)`));
  }

  if (totals.flaky + totals.failing + totals.suspect === 0) {
    lines.push('');
    lines.push(s.green('No flaky, failing or suspect tests in this window.'));
  }

  const slowest = slowestTests(analysis, Math.min(limit, 5));
  if (slowest.length > 0) {
    lines.push('');
    lines.push(s.bold('Slowest tests (median)'));
    for (const test of slowest) {
      lines.push(
        `  ${formatDuration(test.duration.p50Ms).padStart(9)}  ${safe(displayName(test))}`,
      );
    }
  }

  lines.push('');
  lines.push(s.dim('Timeline: . passed  F failed  R passed on retry  s skipped (oldest → newest)'));
  return `${lines.join('\n')}\n`;
}

function testLines(test: TestStats, s: Styler): string[] {
  const name = safe(displayName(test));
  const marker =
    test.classification === 'flaky'
      ? s.yellow('●')
      : test.classification === 'failing'
        ? s.red('✗')
        : s.magenta('◆');
  const metrics =
    test.classification === 'failing'
      ? `failed ${test.failStreak} in a row`
      : `flake ${formatPercent(test.flakeRate)} · fail ${formatPercent(test.failRate)}`;
  const lines = [`  ${marker} ${name}  ${s.dim(metrics)}`];
  if (test.reasons.length > 0) lines.push(`    ${test.reasons.map(safe).join('; ')}`);
  lines.push(`    ${s.dim(colorTimeline(timelineString(test.timeline), s))}`);
  if (test.lastFailure?.message)
    lines.push(`    ${s.dim(`last failure: ${truncate(safe(test.lastFailure.message), 100)}`)}`);
  return lines;
}

function colorTimeline(timeline: string, s: Styler): string {
  if (!s.enabled) return timeline;
  return [...timeline]
    .map((char) =>
      char === 'F'
        ? s.red(char)
        : char === 'R'
          ? s.yellow(char)
          : char === '.'
            ? s.green(char)
            : char,
    )
    .join('');
}

export function slowestTests(analysis: Analysis, count: number): TestStats[] {
  return analysis.tests
    .filter((test) => test.executed > 0 && test.duration.p50Ms > 0)
    .sort((a, b) => b.duration.p50Ms - a.duration.p50Ms || (a.id < b.id ? -1 : 1))
    .slice(0, count);
}

const CATEGORY_LABEL: Record<TriageCategory, string> = {
  'new-failure': 'NEW',
  'already-failing': 'FAILING',
  'known-flaky': 'FLAKY',
  recovered: 'RETRIED',
};

/** Renders a triage result for the terminal. */
export function renderTriageText(result: TriageResult, options: TextOptions = {}): string {
  const s = options.styler ?? createStyler(false);
  const limit = options.limit ?? 50;
  const lines: string[] = [];
  const { run } = result;

  lines.push(
    `${s.bold('flakelens triage')} ${s.dim('·')} ${run.total} tests: ${s.green(`${run.passed} passed`)}, ${s.red(`${run.failed} failed`)}, ${s.yellow(`${run.flaky} retried`)}, ${run.skipped} skipped ${s.dim(`· history: ${plural(result.historyRuns, 'run')}`)}`,
  );

  if (result.items.length > 0) lines.push('');
  for (const item of result.items.slice(0, limit)) {
    const label = CATEGORY_LABEL[item.category].padEnd(7);
    const colored =
      item.category === 'new-failure' || item.category === 'already-failing'
        ? s.red(label)
        : item.category === 'known-flaky'
          ? s.yellow(label)
          : s.cyan(label);
    lines.push(`  ${colored} ${safe(displayName(item.test))}`);
    lines.push(`          ${s.dim(safe(item.explanation))}`);
    if (item.test.message) lines.push(`          ${s.dim(truncate(safe(item.test.message), 110))}`);
  }
  if (result.items.length > limit) lines.push(s.dim(`  … and ${result.items.length - limit} more`));

  lines.push('');
  const verdictLine = result.gateFailed
    ? s.red(`✗ ${result.verdict} Gate failed (--fail-on ${result.failOn}).`)
    : s.green(
        `✓ ${result.verdict}${result.run.failed > 0 ? ` Gate passed (--fail-on ${result.failOn}).` : ''}`,
      );
  lines.push(verdictLine);
  if (result.historyRuns === 0 && result.run.failed > 0) {
    lines.push(
      s.dim(
        '  No history yet: record runs with `flakelens ingest` (or `triage --record`) to learn which tests are flaky.',
      ),
    );
  }
  return `${lines.join('\n')}\n`;
}

/** One-paragraph summary printed after `ingest`. */
export function renderIngestText(
  run: Run,
  historyRuns: number,
  historyPath: string,
  s: Styler = createStyler(false),
): string {
  const counts = { passed: 0, failed: 0, flaky: 0, skipped: 0 };
  for (const result of run.results) counts[result.status] += 1;
  const where = [
    run.branch ? `branch ${safe(run.branch)}` : null,
    run.commit ? `commit ${safe(shortSha(run.commit))}` : null,
  ]
    .filter(Boolean)
    .join(', ');
  return [
    `${s.green('✓')} Recorded run ${s.bold(safe(run.id))}${where ? ` (${where})` : ''}${run.variant !== 'default' ? ` [${safe(run.variant)}]` : ''}`,
    `  ${run.results.length} tests: ${counts.passed} passed, ${counts.failed} failed, ${counts.flaky} retried, ${counts.skipped} skipped`,
    `  History: ${plural(historyRuns, 'run')} in ${historyPath}`,
    '',
  ].join('\n');
}
