import { plural, type Analysis, type RunSummary, type TestStats } from '../analysis/analyze.js';
import type { TestStatus } from '../model.js';
import { stripControl } from '../terminal.js';
import {
  formatDate,
  formatDuration,
  formatPercent,
  formatTimestamp,
  shortSha,
  truncate,
} from './format.js';
import { slowestTests } from './text.js';

export interface HtmlOptions {
  /** flakelens version shown in the footer. */
  version?: string;
  /** Maximum rows per table. Default 200. */
  limit?: number;
  /** Page title. */
  title?: string;
}

/** Escapes text for HTML element content and quoted attribute values. */
export function escapeHtml(text: string): string {
  return stripControl(text)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

const STATUS_LABEL: Record<TestStatus, string> = {
  passed: 'passed',
  failed: 'failed',
  flaky: 'failed, then passed on retry',
  skipped: 'skipped',
};

/**
 * Renders a self-contained HTML report: no external requests, no dependencies, a strict
 * Content-Security-Policy, and every value from the reports HTML-escaped.
 */
export function renderAnalysisHtml(analysis: Analysis, options: HtmlOptions = {}): string {
  const limit = options.limit ?? 200;
  const title = options.title ?? 'flakelens report';
  const { totals } = analysis;
  const first = analysis.runs[0];
  const last = analysis.runs[analysis.runs.length - 1];

  const flaky = analysis.tests.filter(
    (test) => test.classification === 'flaky' || test.classification === 'suspect',
  );
  const failing = analysis.tests.filter((test) => test.classification === 'failing');
  const slowest = slowestTests(analysis, 15);
  const scope = [
    analysis.options.branch ? `branch <b>${escapeHtml(analysis.options.branch)}</b>` : '',
    analysis.options.variant ? `variant <b>${escapeHtml(analysis.options.variant)}</b>` : '',
  ].filter(Boolean);

  const body =
    totals.runs === 0
      ? `<section class="empty"><h2>No runs recorded yet</h2><p>Record a run after your tests finish:</p><pre><code>npx flakelens ingest "reports/**/*.xml"</code></pre></section>`
      : `
<section class="cards" aria-label="Summary">
  ${card('Runs analyzed', String(totals.runs), '')}
  ${card('Tests tracked', String(totals.tests), '')}
  ${card('Flaky', String(totals.flaky), 'flaky')}
  ${card('Failing', String(totals.failing), 'failing')}
  ${card('Suspect', String(totals.suspect), 'suspect')}
</section>

<div class="toolbar">
  <label for="filter" class="sr-only">Filter tests</label>
  <input id="filter" type="search" placeholder="Filter tests by name…" autocomplete="off">
</div>

${section(
  'flaky',
  `Flaky and suspect tests`,
  flaky.length,
  flaky.length === 0
    ? '<p class="none">No flaky or suspect tests in this window.</p>'
    : table(
        ['Test', 'Class', 'Flake rate', 'Fail rate', 'Evidence', 'Recent runs'],
        flaky.slice(0, limit).map(
          (test) => `<tr data-search="${escapeHtml(`${test.suite} ${test.name}`.toLowerCase())}">
  ${testCell(test)}
  <td><span class="badge ${test.classification}">${test.classification}</span></td>
  <td class="num">${formatPercent(test.flakeRate)}</td>
  <td class="num">${formatPercent(test.failRate)}</td>
  <td class="evidence">${test.reasons.map((reason) => `<div>${escapeHtml(reason)}</div>`).join('')}</td>
  <td>${timeline(test, analysis.runs)}</td>
</tr>`,
        ),
        ['', '', 'num', 'num', '', ''],
      ),
  flaky.length > limit ? flaky.length - limit : 0,
)}

${
  failing.length === 0
    ? ''
    : section(
        'failing',
        'Failing tests',
        failing.length,
        table(
          ['Test', 'Failed in a row', 'Last failure', 'Recent runs'],
          failing.slice(0, limit).map(
            (test) => `<tr data-search="${escapeHtml(`${test.suite} ${test.name}`.toLowerCase())}">
  ${testCell(test)}
  <td class="num">${test.failStreak}</td>
  <td class="message">${escapeHtml(truncate(test.lastFailure?.message ?? '', 200))}</td>
  <td>${timeline(test, analysis.runs)}</td>
</tr>`,
          ),
          ['', 'num', '', ''],
        ),
        failing.length > limit ? failing.length - limit : 0,
      )
}

${
  slowest.length === 0
    ? ''
    : section(
        'slowest',
        'Slowest tests',
        slowest.length,
        table(
          ['Test', 'Median', 'p95', 'Max'],
          slowest.map(
            (test) => `<tr data-search="${escapeHtml(`${test.suite} ${test.name}`.toLowerCase())}">
  ${testCell(test)}
  <td class="num">${formatDuration(test.duration.p50Ms)}</td>
  <td class="num">${formatDuration(test.duration.p95Ms)}</td>
  <td class="num">${formatDuration(test.duration.maxMs)}</td>
</tr>`,
          ),
          ['', 'num', 'num', 'num'],
        ),
        0,
      )
}

${section(
  'runs',
  'Recent runs',
  analysis.runs.length,
  table(
    ['When', 'Branch', 'Commit', 'Variant', 'Passed', 'Failed', 'Retried', 'Skipped', 'Test time'],
    [...analysis.runs]
      .reverse()
      .slice(0, 50)
      .map(
        (run) => `<tr>
  <td>${escapeHtml(formatTimestamp(run.timestamp))}</td>
  <td>${escapeHtml(run.branch ?? '-')}</td>
  <td><code>${escapeHtml(shortSha(run.commit))}</code></td>
  <td>${escapeHtml(run.variant)}</td>
  <td class="num">${run.passed}</td>
  <td class="num${run.failed > 0 ? ' bad' : ''}">${run.failed}</td>
  <td class="num${run.flaky > 0 ? ' warn' : ''}">${run.flaky}</td>
  <td class="num">${run.skipped}</td>
  <td class="num">${formatDuration(run.durationMs)}</td>
</tr>`,
      ),
    ['', '', '', '', 'num', 'num', 'num', 'num', 'num'],
  ),
  0,
)}`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:">
<meta name="generator" content="flakelens${options.version ? ` ${escapeHtml(options.version)}` : ''}">
<title>${escapeHtml(title)}</title>
<style>${STYLES}</style>
</head>
<body>
<header class="top">
  <div class="brand"><span class="logo" aria-hidden="true"></span><span>flakelens</span></div>
  <h1>Test reliability report</h1>
  <p class="meta">${
    totals.runs === 0
      ? 'No data yet'
      : `${plural(totals.runs, 'run')} from ${escapeHtml(formatDate(first?.timestamp ?? null))} to ${escapeHtml(formatDate(last?.timestamp ?? null))}${scope.length > 0 ? ` · ${scope.join(' · ')}` : ''} · generated ${escapeHtml(formatTimestamp(analysis.generatedAt))}`
  }</p>
</header>
<main>
${body}
</main>
<footer>
  <p><span class="t passed"></span> passed <span class="t failed"></span> failed <span class="t flaky"></span> passed on retry <span class="t skipped"></span> skipped <span class="t absent"></span> not run · runs shown oldest → newest</p>
  <p>Generated by flakelens${options.version ? ` ${escapeHtml(options.version)}` : ''}. Flaky: passed on retry or passed and failed on the same commit. Suspect: outcome changed at least ${analysis.options.suspectFlips} times. Failing: failed at least ${analysis.options.failingStreak} times in a row.</p>
</footer>
<script>${SCRIPT}</script>
</body>
</html>
`;
}

function card(label: string, value: string, kind: string): string {
  return `<div class="card ${kind}"><div class="value">${escapeHtml(value)}</div><div class="label">${escapeHtml(label)}</div></div>`;
}

function section(
  id: string,
  heading: string,
  count: number,
  content: string,
  hidden: number,
): string {
  return `<section id="${id}" class="block">
<h2>${escapeHtml(heading)} <span class="count">${count}</span></h2>
${content}
${hidden > 0 ? `<p class="none">… and ${hidden} more not shown.</p>` : ''}
</section>`;
}

function table(headers: string[], rows: string[], align: string[]): string {
  const head = headers
    .map(
      (header, i) =>
        `<th scope="col"${align[i] ? ` class="${align[i]}"` : ''}>${escapeHtml(header)}</th>`,
    )
    .join('');
  return `<div class="table-wrap"><table><thead><tr>${head}</tr></thead><tbody>${rows.join('\n')}</tbody></table></div>`;
}

function testCell(test: TestStats): string {
  const file = test.file ? `<div class="file">${escapeHtml(test.file)}</div>` : '';
  const suite = test.suite ? `<div class="suite">${escapeHtml(test.suite)}</div>` : '';
  return `<td class="test">${suite}<div class="name">${escapeHtml(test.name)}</div>${file}</td>`;
}

function timeline(test: TestStats, runs: RunSummary[]): string {
  const counts = { passed: 0, failed: 0, flaky: 0, skipped: 0 };
  const cells = test.timeline
    .map((status, index) => {
      const run = runs[index];
      if (status) counts[status] += 1;
      const label = `${formatTimestamp(run?.timestamp ?? null)}${run?.commit ? ` · ${shortSha(run.commit)}` : ''}${run && run.variant !== 'default' ? ` · ${run.variant}` : ''}: ${status ? STATUS_LABEL[status] : 'not run'}`;
      return `<span class="t ${status ?? 'absent'}" title="${escapeHtml(label)}"></span>`;
    })
    .join('');
  const summary = `Last ${plural(test.timeline.length, 'run')}: ${counts.passed} passed, ${counts.failed} failed, ${counts.flaky} passed on retry, ${counts.skipped} skipped`;
  return `<div class="timeline" role="img" aria-label="${escapeHtml(summary)}">${cells}</div>`;
}

const SCRIPT = `
(function () {
  var input = document.getElementById('filter');
  if (!input) return;
  input.addEventListener('input', function () {
    var query = input.value.trim().toLowerCase();
    var rows = document.querySelectorAll('tr[data-search]');
    for (var i = 0; i < rows.length; i++) {
      rows[i].hidden = query !== '' && rows[i].getAttribute('data-search').indexOf(query) === -1;
    }
  });
})();
`;

const STYLES = `
:root {
  color-scheme: light dark;
  --bg: #f7f7f8; --panel: #ffffff; --text: #18181b; --muted: #5b5b66; --border: #e4e4e7;
  --pass: #16a34a; --fail: #dc2626; --flaky: #d97706; --suspect: #7c3aed; --skip: #a1a1aa; --absent: #ececef;
  --flaky-text: #a35204; --fail-text: #b91c1c; --suspect-text: #6d28d9;
  --mono: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #0f0f12; --panel: #17171c; --text: #ececf1; --muted: #a1a1ad; --border: #2a2a33;
    --absent: #26262e; --flaky-text: #fbbf24; --fail-text: #f87171; --suspect-text: #c4b5fd;
  }
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--text); font: 14px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
.top, main, footer { max-width: 1200px; margin: 0 auto; padding: 0 24px; }
.top { padding-top: 32px; padding-bottom: 8px; }
.brand { display: flex; align-items: center; gap: 8px; font-weight: 600; color: var(--muted); font-size: 13px; letter-spacing: .02em; }
.logo { width: 14px; height: 14px; border-radius: 50%; border: 3px solid var(--flaky); display: inline-block; }
h1 { font-size: 24px; margin: 8px 0 4px; letter-spacing: -.01em; }
.meta { margin: 0; color: var(--muted); }
.cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; margin: 24px 0; }
.card { background: var(--panel); border: 1px solid var(--border); border-radius: 10px; padding: 14px 16px; }
.card .value { font-size: 26px; font-weight: 650; font-variant-numeric: tabular-nums; }
.card .label { color: var(--muted); font-size: 13px; }
.card.flaky .value { color: var(--flaky-text); }
.card.failing .value { color: var(--fail-text); }
.card.suspect .value { color: var(--suspect-text); }
.toolbar { margin: 0 0 16px; }
.toolbar input { width: 100%; max-width: 420px; padding: 8px 12px; font: inherit; color: inherit; background: var(--panel); border: 1px solid var(--border); border-radius: 8px; }
.toolbar input:focus-visible { outline: 2px solid var(--flaky); outline-offset: 1px; }
.block { margin: 0 0 28px; }
h2 { font-size: 16px; margin: 0 0 10px; display: flex; align-items: center; gap: 8px; }
.count { font-size: 12px; font-weight: 600; color: var(--muted); background: var(--panel); border: 1px solid var(--border); border-radius: 999px; padding: 0 8px; }
.table-wrap { overflow-x: auto; background: var(--panel); border: 1px solid var(--border); border-radius: 10px; }
table { width: 100%; border-collapse: collapse; }
th, td { text-align: left; padding: 10px 12px; border-bottom: 1px solid var(--border); vertical-align: top; }
tbody tr:last-child td { border-bottom: 0; }
th { font-size: 12px; font-weight: 600; color: var(--muted); text-transform: uppercase; letter-spacing: .04em; white-space: nowrap; }
.num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
td.bad { color: var(--fail-text); font-weight: 600; }
td.warn { color: var(--flaky-text); font-weight: 600; }
.test { min-width: 260px; max-width: 460px; }
.test .suite, .test .file { color: var(--muted); font-size: 12px; font-family: var(--mono); overflow-wrap: anywhere; }
.test .name { font-family: var(--mono); font-size: 13px; overflow-wrap: anywhere; }
.evidence { color: var(--text); min-width: 220px; }
.evidence div + div { color: var(--muted); }
.message { font-family: var(--mono); font-size: 12px; color: var(--muted); overflow-wrap: anywhere; max-width: 380px; }
.badge { display: inline-block; font-size: 12px; font-weight: 600; padding: 1px 8px; border-radius: 999px; border: 1px solid currentColor; }
.badge.flaky { color: var(--flaky-text); }
.badge.suspect { color: var(--suspect-text); }
.timeline { display: flex; gap: 2px; align-items: center; }
.t { display: inline-block; width: 7px; height: 18px; border-radius: 2px; background: var(--absent); vertical-align: middle; }
.t.passed { background: var(--pass); }
.t.failed { background: var(--fail); }
.t.flaky { background: var(--flaky); }
.t.skipped { background: var(--skip); height: 8px; }
.none { color: var(--muted); }
.empty { background: var(--panel); border: 1px solid var(--border); border-radius: 10px; padding: 24px; margin: 24px 0; }
pre { background: var(--bg); padding: 12px; border-radius: 8px; overflow-x: auto; }
code { font-family: var(--mono); font-size: 12.5px; }
footer { color: var(--muted); font-size: 12px; padding-bottom: 40px; }
footer .t { margin: 0 2px 0 8px; }
footer .t:first-child { margin-left: 0; }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
@media (max-width: 640px) { .top, main, footer { padding: 0 14px; } .top { padding-top: 20px; } h1 { font-size: 20px; } }
`;
