import { describe, expect, it } from 'vitest';
import { analyzeHistory } from '../src/analysis/analyze.js';
import { triageRun } from '../src/analysis/triage.js';
import { mergeCases, parseJUnitXml } from '../src/parser/junit.js';
import { formatDuration, formatPercent, shortSha, timelineString } from '../src/report/format.js';
import { escapeHtml, renderAnalysisHtml } from '../src/report/html.js';
import { renderAnalysisJson, renderTriageJson } from '../src/report/json.js';
import { codeSpan, renderAnalysisMarkdown, renderTriageMarkdown } from '../src/report/markdown.js';
import { renderAnalysisText, renderTriageText } from '../src/report/text.js';
import { createStyler } from '../src/terminal.js';
import { makeRun, readFixture, runsFromPatterns } from './helpers.js';

const sample = analyzeHistory(
  {
    runs: runsFromPatterns({
      flaky: '..R..F.',
      broken: '...FFFF',
      suspect: '.F.F.F.',
      fine: '.......',
    }),
  },
  { now: new Date('2026-12-20T12:00:00Z') },
);

async function hostileAnalysis() {
  const cases = mergeCases(parseJUnitXml(await readFixture('hostile-names.xml')).cases);
  const runs = [
    makeRun({}, { results: cases }),
    makeRun({}, { results: cases }),
    makeRun({}, { results: cases }),
  ];
  return analyzeHistory({ runs });
}

describe('text report', () => {
  it('lists flaky, failing and suspect tests with evidence and timelines', () => {
    const text = renderAnalysisText(sample);
    expect(text).toContain('7 runs analyzed');
    expect(text).toContain('1 flaky   1 failing   1 suspect   1 stable');
    expect(text).toContain('Flaky tests (1)');
    expect(text).toContain('Passed on retry in 1 run');
    expect(text).toContain('..R..F.');
    expect(text).toContain('Failing tests (1)');
    expect(text).toContain('failed 4 in a row');
    expect(text).toContain('Suspect tests');
    expect(text).not.toContain('\u001b[');
  });

  it('adds colour only when asked', () => {
    expect(renderAnalysisText(sample, { styler: createStyler(true) })).toContain('\u001b[');
  });

  it('guides the user when the history is empty', () => {
    expect(renderAnalysisText(analyzeHistory({ runs: [] }))).toContain('npx flakelens ingest');
  });

  it('strips terminal escape sequences that come from test reports', async () => {
    const text = renderAnalysisText(await hostileAnalysis(), { styler: createStyler(false) });
    expect(text).not.toContain('\u001b');
    expect(text).toContain('red text');
  });

  it('says so when nothing is wrong', () => {
    const text = renderAnalysisText(analyzeHistory({ runs: runsFromPatterns({ a: '...' }) }));
    expect(text).toContain('No flaky, failing or suspect tests');
  });

  it('truncates long sections', () => {
    const patterns: Record<string, string> = {};
    for (let i = 0; i < 20; i += 1) patterns[`t${String(i).padStart(2, '0')}`] = '.R.';
    const text = renderAnalysisText(analyzeHistory({ runs: runsFromPatterns(patterns) }), {
      limit: 5,
    });
    expect(text).toContain('… and 15 more');
  });

  it('renders triage results with a verdict line', () => {
    const triage = triageRun(
      [
        {
          ...sample.tests[0]!,
          id: sample.tests[0]!.id,
          status: 'failed',
          durationMs: 1,
          attempts: 1,
          file: undefined,
          message: 'boom',
        },
      ],
      sample,
    );
    const text = renderTriageText(triage);
    expect(text).toContain('FLAKY');
    expect(text).toContain('boom');
    expect(text).toContain('✓ 1 failure: 1 known flaky. Gate passed (--fail-on unexplained).');
  });
});

describe('markdown report', () => {
  it('renders tables for flaky and failing tests', () => {
    const md = renderAnalysisMarkdown(sample);
    expect(md).toContain('## flakelens report');
    expect(md).toContain('### Flaky and suspect tests (2)');
    expect(md).toContain('| `suite › flaky` | flaky |');
    expect(md).toContain('### Failing tests (1)');
    expect(md).toContain('<details><summary>Slowest tests</summary>');
  });

  it('makes hostile names safe inside table cells', async () => {
    const md = renderAnalysisMarkdown(await hostileAnalysis());
    const row = md.split('\n').find((line) => line.includes('pipe'));
    expect(row).toBeDefined();
    expect(row).toContain('\\|');
    expect(row).toMatch(/``.*`ticks`.*``/);
    // Raw HTML only ever appears inside a code span, which GitHub renders literally.
    for (const line of md.split('\n').filter((l) => l.includes('<script>'))) {
      expect(line).toMatch(/\| `+[^|]*<script>/);
    }
  });

  it.each([
    ['plain', '`plain`'],
    ['a|b', '`a\\|b`'],
    ['has `tick`', '`` has `tick` ``'],
    ['a`b', '``a`b``'],
    ['`edge`', '`` `edge` ``'],
    ['multi\nline', '`multi line`'],
    ['', ''],
  ])('codeSpan(%j) = %s', (input, expected) => {
    expect(codeSpan(input)).toBe(expected);
  });

  it('renders triage markdown grouped by category', () => {
    const triage = triageRun(
      [
        {
          id: 'x',
          suite: 's',
          name: 'new one',
          status: 'failed',
          durationMs: 1,
          attempts: 1,
          message: 'bad',
        },
        {
          id: sample.tests[0]!.id,
          suite: 'suite',
          name: 'flaky',
          status: 'failed',
          durationMs: 1,
          attempts: 1,
        },
      ],
      sample,
    );
    const md = renderTriageMarkdown(triage);
    expect(md).toContain(':x: **2 failures: 1 new, 1 known flaky.**');
    expect(md).toContain('### New failures (likely real) (1)');
    expect(md).toContain('### Known flaky (1)');
  });

  it('mentions missing history', () => {
    const md = renderTriageMarkdown(
      triageRun(
        [{ id: 'x', suite: 's', name: 'n', status: 'failed', durationMs: 1, attempts: 1 }],
        analyzeHistory({ runs: [] }),
      ),
    );
    expect(md).toContain('No history yet');
  });
});

describe('html report', () => {
  it('is a self-contained page with a strict CSP and summary cards', () => {
    const html = renderAnalysisHtml(sample, { version: '1.2.3' });
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(html).toContain("default-src 'none'");
    expect(html).not.toMatch(/(src|href)="https?:/);
    expect(html).toContain('Flaky and suspect tests');
    expect(html).toContain('Generated by flakelens 1.2.3');
    expect(html).toContain('class="t flaky"');
    expect(html).toContain(
      'aria-label="Last 7 runs: 5 passed, 1 failed, 1 passed on retry, 0 skipped"',
    );
  });

  it('escapes every value from the reports', async () => {
    const html = renderAnalysisHtml(await hostileAnalysis());
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('<img src=x');
    expect(html).not.toContain('\u001b');
  });

  it('renders an empty state', () => {
    expect(renderAnalysisHtml(analyzeHistory({ runs: [] }))).toContain('No runs recorded yet');
  });

  it('escapes all HTML metacharacters', () => {
    expect(escapeHtml(`<a href="x" onclick='y'>&</a>`)).toBe(
      '&lt;a href=&quot;x&quot; onclick=&#39;y&#39;&gt;&amp;&lt;/a&gt;',
    );
  });
});

describe('json report', () => {
  it('wraps the analysis with schema and version information', () => {
    const json = JSON.parse(renderAnalysisJson(sample, '1.0.0')) as Record<string, unknown>;
    expect(json).toMatchObject({
      schemaVersion: 1,
      tool: 'flakelens',
      version: '1.0.0',
      kind: 'report',
    });
    expect((json['tests'] as unknown[]).length).toBe(4);
  });

  it('serializes triage results', () => {
    const triage = triageRun(
      [{ id: 'x', suite: 's', name: 'n', status: 'failed', durationMs: 1, attempts: 1 }],
      sample,
    );
    const json = JSON.parse(renderTriageJson(triage, '1.0.0')) as Record<string, unknown>;
    expect(json).toMatchObject({ kind: 'triage', gateFailed: true, failOn: 'unexplained' });
    expect(json['items']).toEqual([
      expect.objectContaining({ name: 'n', category: 'new-failure', history: null }),
    ]);
  });
});

describe('formatting helpers', () => {
  it.each([
    [0, '0 ms'],
    [850, '850 ms'],
    [1234, '1.23 s'],
    [12_345, '12.3 s'],
    [125_000, '2m 05s'],
    [-1, '-'],
  ])('formatDuration(%d) = %s', (ms, expected) => {
    expect(formatDuration(ms)).toBe(expected);
  });

  it.each([
    [0, '0%'],
    [0.001, '<1%'],
    [0.125, '13%'],
    [1, '100%'],
  ])('formatPercent(%d) = %s', (ratio, expected) => {
    expect(formatPercent(ratio)).toBe(expected);
  });

  it.each([
    ['3f9c2a1e8b7d4c6a', '3f9c2a1'],
    ['3F9C2A1E8B', '3F9C2A1'],
    ['commit-1', 'commit-1'],
    ['v1.2.3', 'v1.2.3'],
    ['release-candidate-build-number-42', 'release-candidate-build…'],
    [null, '-'],
  ])('shortSha(%s) = %s', (commit, expected) => {
    expect(shortSha(commit)).toBe(expected);
  });

  it('renders timelines oldest to newest and keeps the newest when truncating', () => {
    expect(timelineString(['passed', 'failed', 'flaky', 'skipped', null])).toBe('.FRs ');
    expect(timelineString(['failed', 'passed', 'passed'], 2)).toBe('..');
  });
});
