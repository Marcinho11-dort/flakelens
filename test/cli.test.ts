import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { TestStatus } from '../src/model.js';
import { getVersion } from '../src/version.js';
import { cli, fixture, tempDir } from './helpers.js';

/** Writes a JUnit report. `flaky` is written as a failed attempt followed by a passing one. */
async function writeReport(
  dir: string,
  file: string,
  tests: Record<string, TestStatus>,
): Promise<string> {
  const cases = Object.entries(tests)
    .map(([name, status]) => {
      const open = `<testcase classname="app" name="${name}" time="0.25">`;
      switch (status) {
        case 'failed':
          return `${open}<failure message="${name} broke"/></testcase>`;
        case 'skipped':
          return `${open}<skipped/></testcase>`;
        case 'flaky':
          return `${open}<failure message="${name} timed out"/></testcase>${open}</testcase>`;
        default:
          return `${open}</testcase>`;
      }
    })
    .join('\n');
  const path = join(dir, file);
  await mkdir(join(path, '..'), { recursive: true });
  await writeFile(
    path,
    `<?xml version="1.0"?>\n<testsuites><testsuite name="app">\n${cases}\n</testsuite></testsuites>\n`,
  );
  return path;
}

/** Records five runs: `checkout` is flaky (retry + same-commit conflict), `login` is broken. */
async function seededProject(): Promise<string> {
  const dir = await tempDir();
  const runs: Array<[string, string, Record<string, TestStatus>]> = [
    ['c1', '2026-12-01T10:00:00Z', { checkout: 'passed', login: 'passed', search: 'passed' }],
    ['c2', '2026-12-02T10:00:00Z', { checkout: 'flaky', login: 'passed', search: 'passed' }],
    ['c3', '2026-12-03T10:00:00Z', { checkout: 'failed', login: 'failed', search: 'passed' }],
    ['c3', '2026-12-03T11:00:00Z', { checkout: 'passed', login: 'failed', search: 'passed' }],
    ['c4', '2026-12-04T10:00:00Z', { checkout: 'passed', login: 'failed', search: 'passed' }],
  ];
  for (const [index, [commit, timestamp, tests]] of runs.entries()) {
    await writeReport(dir, `reports/run${index}.xml`, tests);
    const res = await cli(
      [
        'ingest',
        `reports/run${index}.xml`,
        '--run-id',
        `r${index}`,
        '--commit',
        commit,
        '--branch',
        'main',
        '--timestamp',
        timestamp,
        '--no-git',
      ],
      { cwd: dir },
    );
    expect(res.stderr).toBe('');
    expect(res.code).toBe(0);
  }
  return dir;
}

describe('cli basics', () => {
  it('prints the version', async () => {
    const res = await cli(['--version'], { cwd: '.' });
    expect(res).toMatchObject({ code: 0, stdout: `${getVersion()}\n` });
    expect(getVersion()).toMatch(/^\d+\.\d+\.\d+/);
  });

  it('prints help, and exits 2 when run without a command', async () => {
    expect((await cli(['--help'], { cwd: '.' })).stdout).toContain('Usage: flakelens <command>');
    const bare = await cli([], { cwd: '.' });
    expect(bare.code).toBe(2);
    expect(bare.stdout).toContain('Commands:');
    expect((await cli(['help', 'triage'], { cwd: '.' })).stdout).toContain(
      'Usage: flakelens triage',
    );
    expect((await cli(['report', '--help'], { cwd: '.' })).stdout).toContain('--fail-on-flaky');
  });

  it('suggests a command for typos', async () => {
    const res = await cli(['reprot'], { cwd: '.' });
    expect(res.code).toBe(2);
    expect(res.stderr).toContain('error: Unknown command "reprot".');
    expect(res.stderr).toContain('Did you mean "flakelens report"?');
  });

  it('rejects unknown options and invalid values with usage errors', async () => {
    const dir = await tempDir();
    const unknown = await cli(['report', '--colour'], { cwd: dir });
    expect(unknown.code).toBe(2);
    expect(unknown.stderr).toMatch(/Unknown option '--colour'/);
    expect(unknown.stderr).toContain('flakelens report --help');
    expect((await cli(['report', '--format', 'pdf'], { cwd: dir })).stderr).toContain(
      '--format must be one of: text, markdown, json, html',
    );
    expect((await cli(['report', '--window', 'ten'], { cwd: dir })).code).toBe(2);
    expect((await cli(['report', 'junit.xml'], { cwd: dir })).stderr).toContain(
      'does not take file arguments',
    );
    expect((await cli(['ingest'], { cwd: dir })).stderr).toContain('No report files given');
  });

  it('reports an invalid config file as a usage error', async () => {
    const dir = await tempDir();
    await writeFile(join(dir, 'flakelens.config.json'), JSON.stringify({ windo: 3 }));
    const res = await cli(['report'], { cwd: dir });
    expect(res.code).toBe(2);
    expect(res.stderr).toContain('did you mean "window"?');
  });
});

describe('ingest', () => {
  it('records a run and summarises it', async () => {
    const dir = await tempDir();
    await copyFile(fixture('surefire-flaky.xml'), join(dir, 'TEST-payment.xml'));
    const res = await cli(['ingest', 'TEST-payment.xml', '--run-id', 'one', '--no-git'], {
      cwd: dir,
    });
    expect(res.code).toBe(0);
    expect(res.stdout).toContain('Recorded run one');
    expect(res.stdout).toContain('3 tests: 1 passed, 1 failed, 1 retried, 0 skipped');
    const history = JSON.parse(await readFile(join(dir, '.flakelens', 'history.json'), 'utf8')) as {
      runs: unknown[];
    };
    expect(history.runs).toHaveLength(1);
  });

  it('refuses to ingest the same CI job twice, and --replace overrides', async () => {
    const dir = await tempDir();
    await copyFile(fixture('pytest.xml'), join(dir, 'report.xml'));
    const env = {
      GITHUB_ACTIONS: 'true',
      GITHUB_SHA: 'abc123',
      GITHUB_REF_NAME: 'main',
      GITHUB_RUN_ID: '77',
      GITHUB_RUN_ATTEMPT: '1',
      GITHUB_JOB: 'test',
    };
    expect((await cli(['ingest', 'report.xml'], { cwd: dir, env })).stdout).toContain(
      'Recorded run github-actions:77-1-test (branch main, commit abc123)',
    );
    const again = await cli(['ingest', 'report.xml'], { cwd: dir, env });
    expect(again.code).toBe(3);
    expect(again.stderr).toContain('already recorded');
    expect(again.stderr).toContain('--variant');
    expect((await cli(['ingest', 'report.xml', '--replace'], { cwd: dir, env })).code).toBe(0);
  });

  it('does not write anything in --dry-run mode', async () => {
    const dir = await tempDir();
    await copyFile(fixture('pytest.xml'), join(dir, 'report.xml'));
    const res = await cli(['ingest', 'report.xml', '--dry-run', '--no-git'], { cwd: dir });
    expect(res.code).toBe(0);
    expect(res.stdout).toContain('Would record run');
    expect(existsSync(join(dir, '.flakelens'))).toBe(false);
  });

  it('honours --quiet and --history', async () => {
    const dir = await tempDir();
    await copyFile(fixture('pytest.xml'), join(dir, 'report.xml'));
    const res = await cli(
      ['ingest', 'report.xml', '--quiet', '--history', 'custom/h.json', '--no-git'],
      { cwd: dir },
    );
    expect(res).toMatchObject({ code: 0, stdout: '', stderr: '' });
    expect(existsSync(join(dir, 'custom', 'h.json'))).toBe(true);
  });

  it('fails clearly on reports without test cases and on unsafe XML', async () => {
    const dir = await tempDir();
    await copyFile(fixture('empty.xml'), join(dir, 'empty.xml'));
    await copyFile(fixture('doctype-bomb.xml'), join(dir, 'bomb.xml'));
    const empty = await cli(['ingest', 'empty.xml', '--no-git'], { cwd: dir });
    expect(empty.code).toBe(3);
    expect(empty.stderr).toContain('warning: empty.xml contains no test cases.');
    expect(empty.stderr).toContain('No test cases found');
    const bomb = await cli(['ingest', 'bomb.xml', '--no-git'], { cwd: dir });
    expect(bomb.code).toBe(3);
    expect(bomb.stderr).toContain('DOCTYPE');
  });

  it('reports a corrupt history with a recovery hint', async () => {
    const dir = await tempDir();
    await copyFile(fixture('pytest.xml'), join(dir, 'report.xml'));
    await mkdir(join(dir, '.flakelens'));
    await writeFile(join(dir, '.flakelens', 'history.json'), 'garbage');
    const res = await cli(['ingest', 'report.xml', '--no-git'], { cwd: dir });
    expect(res.code).toBe(3);
    expect(res.stderr).toContain('hint: Restore the file');
  });
});

describe('report', () => {
  it('explains which tests are flaky and which are failing', async () => {
    const dir = await seededProject();
    const res = await cli(['report', '--window', '10'], { cwd: dir });
    expect(res.code).toBe(0);
    expect(res.stdout).toContain('5 runs analyzed (2026-12-01 → 2026-12-04)');
    expect(res.stdout).toContain('1 flaky   1 failing   0 suspect   1 stable');
    expect(res.stdout).toContain('app › checkout');
    expect(res.stdout).toContain(
      'Passed on retry in 1 run; Both passed and failed on the same commit (1 commit)',
    );
    expect(res.stdout).toContain('Failed the last 3 runs in a row');
  });

  it('produces machine-readable JSON', async () => {
    const dir = await seededProject();
    const res = await cli(['report', '--format', 'json'], { cwd: dir });
    const json = JSON.parse(res.stdout) as {
      totals: Record<string, number>;
      tests: Array<{ name: string; classification: string }>;
    };
    expect(json.totals).toMatchObject({ runs: 5, flaky: 1, failing: 1 });
    expect(json.tests.map((t) => [t.name, t.classification])).toEqual([
      ['checkout', 'flaky'],
      ['login', 'failing'],
      ['search', 'stable'],
    ]);
  });

  it('writes the HTML report next to the history by default', async () => {
    const dir = await seededProject();
    const res = await cli(['report', '--format', 'html'], { cwd: dir });
    expect(res.code).toBe(0);
    expect(res.stderr).toContain(`Wrote ${join('.flakelens', 'report.html')}`);
    const html = await readFile(join(dir, '.flakelens', 'report.html'), 'utf8');
    expect(html).toContain('<title>flakelens report</title>');
  });

  it('writes Markdown to a file and to the GitHub job summary', async () => {
    const dir = await seededProject();
    const summary = join(dir, 'summary.md');
    await writeFile(summary, '# existing\n');
    const res = await cli(
      ['report', '--format', 'markdown', '--output', 'out/report.md', '--step-summary'],
      { cwd: dir, env: { GITHUB_STEP_SUMMARY: summary } },
    );
    expect(res.code).toBe(0);
    expect(await readFile(join(dir, 'out', 'report.md'), 'utf8')).toContain('## flakelens report');
    const appended = await readFile(summary, 'utf8');
    expect(appended.startsWith('# existing\n')).toBe(true);
    expect(appended).toContain('### Flaky and suspect tests (1)');
  });

  it('filters by branch and fails with --fail-on-flaky', async () => {
    const dir = await seededProject();
    expect((await cli(['report', '--branch', 'other'], { cwd: dir })).stdout).toContain(
      'no runs recorded yet',
    );
    const gate = await cli(['report', '--fail-on-flaky'], { cwd: dir });
    expect(gate.code).toBe(1);
    expect(gate.stderr).toContain('--fail-on-flaky: 1 flaky test(s) found.');
  });

  it('handles a project with no history', async () => {
    const dir = await tempDir();
    const res = await cli(['report'], { cwd: dir });
    expect(res.code).toBe(0);
    expect(res.stdout).toContain('no runs recorded yet');
  });
});

describe('triage', () => {
  it('lets known flaky failures through and names them', async () => {
    const dir = await seededProject();
    await writeReport(dir, 'now/report.xml', {
      checkout: 'failed',
      login: 'passed',
      search: 'passed',
    });
    const res = await cli(['triage', 'now/report.xml', '--no-git'], { cwd: dir });
    expect(res.code).toBe(0);
    expect(res.stdout).toContain('FLAKY   app › checkout');
    expect(res.stdout).toContain(
      '✓ 1 failure: 1 known flaky. Gate passed (--fail-on unexplained).',
    );
  });

  it('fails the gate for new failures and already failing tests', async () => {
    const dir = await seededProject();
    await writeReport(dir, 'now/report.xml', {
      checkout: 'passed',
      login: 'failed',
      search: 'failed',
    });
    const res = await cli(['triage', 'now/report.xml', '--no-git'], { cwd: dir });
    expect(res.code).toBe(1);
    expect(res.stdout).toContain('NEW     app › search');
    expect(res.stdout).toContain('Passed in all 5 previous executions. Likely a real regression.');
    expect(res.stdout).toContain('FAILING app › login');
    expect(res.stdout).toContain(
      '✗ 2 failures: 1 new, 1 already failing. Gate failed (--fail-on unexplained).',
    );
    expect(
      (await cli(['triage', 'now/report.xml', '--no-git', '--fail-on', 'never'], { cwd: dir }))
        .code,
    ).toBe(0);
  });

  it('records the run with --record and writes a job summary', async () => {
    const dir = await seededProject();
    await writeReport(dir, 'now/report.xml', {
      checkout: 'flaky',
      login: 'passed',
      search: 'passed',
    });
    const summary = join(dir, 'summary.md');
    const res = await cli(
      ['triage', 'now/report.xml', '--record', '--run-id', 'r-now', '--no-git', '--step-summary'],
      {
        cwd: dir,
        env: { GITHUB_STEP_SUMMARY: summary },
      },
    );
    expect(res.code).toBe(0);
    expect(res.stdout).toContain('RETRIED app › checkout');
    expect(res.stderr).toContain('Recorded run r-now');
    expect(await readFile(summary, 'utf8')).toContain('### Passed on retry (1)');
    const json = JSON.parse((await cli(['report', '--format', 'json'], { cwd: dir })).stdout) as {
      totals: { runs: number };
    };
    expect(json.totals.runs).toBe(6);
  });

  it('excludes the run being triaged if it was already ingested', async () => {
    const dir = await seededProject();
    await writeReport(dir, 'now/report.xml', {
      checkout: 'passed',
      login: 'passed',
      search: 'failed',
    });
    await cli(['ingest', 'now/report.xml', '--run-id', 'same', '--no-git'], { cwd: dir });
    const res = await cli(
      ['triage', 'now/report.xml', '--run-id', 'same', '--no-git', '--format', 'json'],
      { cwd: dir },
    );
    const json = JSON.parse(res.stdout) as {
      historyRuns: number;
      items: Array<{ category: string }>;
    };
    expect(json.historyRuns).toBe(5);
    expect(json.items[0]?.category).toBe('new-failure');
  });

  it('warns when --step-summary is used outside GitHub Actions', async () => {
    const dir = await tempDir();
    await writeReport(dir, 'r.xml', { a: 'passed' });
    const res = await cli(['triage', 'r.xml', '--step-summary', '--no-git'], { cwd: dir });
    expect(res.code).toBe(0);
    expect(res.stderr).toContain('GITHUB_STEP_SUMMARY is not set');
  });

  it('treats failures as unexplained when there is no history yet', async () => {
    const dir = await tempDir();
    await writeReport(dir, 'r.xml', { a: 'failed' });
    const res = await cli(['triage', 'r.xml', '--no-git'], { cwd: dir });
    expect(res.code).toBe(1);
    expect(res.stdout).toContain('No history yet');
  });
});
