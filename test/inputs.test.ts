import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { FlakelensError } from '../src/errors.js';
import { buildRun, readReports, resolveReportPaths, resolveRunMetadata } from '../src/inputs.js';
import { fixture, tempDir } from './helpers.js';

async function workspace(): Promise<string> {
  const dir = await tempDir();
  await mkdir(join(dir, 'reports', 'unit'), { recursive: true });
  await mkdir(join(dir, 'reports', 'node_modules'), { recursive: true });
  await copyFile(fixture('jest-junit.xml'), join(dir, 'reports', 'unit', 'jest.xml'));
  await copyFile(fixture('pytest.xml'), join(dir, 'reports', 'pytest.xml'));
  await copyFile(fixture('gotestsum.xml'), join(dir, 'reports', 'node_modules', 'ignored.xml'));
  await writeFile(join(dir, 'reports', 'notes.txt'), 'not xml');
  return dir;
}

async function rejectsWith(promise: Promise<unknown>, code: string): Promise<FlakelensError> {
  try {
    await promise;
  } catch (error) {
    expect((error as FlakelensError).code).toBe(code);
    return error as FlakelensError;
  }
  throw new Error(`expected ${code}`);
}

describe('resolveReportPaths', () => {
  it('expands quoted globs itself, ignoring node_modules', async () => {
    const dir = await workspace();
    const paths = await resolveReportPaths(['reports/**/*.xml'], dir);
    expect(paths).toEqual([
      join(dir, 'reports', 'pytest.xml'),
      join(dir, 'reports', 'unit', 'jest.xml'),
    ]);
  });

  it('searches directories recursively for .xml files', async () => {
    const dir = await workspace();
    expect(await resolveReportPaths(['reports'], dir)).toHaveLength(2);
  });

  it('accepts plain files and removes duplicates', async () => {
    const dir = await workspace();
    const paths = await resolveReportPaths(
      ['reports/pytest.xml', 'reports/*.xml', join(dir, 'reports', 'pytest.xml')],
      dir,
    );
    expect(paths).toEqual([join(dir, 'reports', 'pytest.xml')]);
  });

  it('explains missing inputs', async () => {
    const dir = await workspace();
    expect(
      (await rejectsWith(resolveReportPaths(['missing.xml'], dir), 'E_NO_INPUT')).hint,
    ).toMatch(/quote globs/);
    await rejectsWith(resolveReportPaths(['reports/**/*.json'], dir), 'E_NO_INPUT');
    await mkdir(join(dir, 'empty'));
    await rejectsWith(resolveReportPaths(['empty'], dir), 'E_NO_INPUT');
    await rejectsWith(resolveReportPaths([], dir), 'E_USAGE');
  });
});

describe('readReports', () => {
  it('parses every file and collects warnings', async () => {
    const dir = await tempDir();
    await copyFile(fixture('empty.xml'), join(dir, 'empty.xml'));
    await copyFile(fixture('surefire-flaky.xml'), join(dir, 'surefire.xml'));
    const { reports, warnings } = await readReports(
      [join(dir, 'empty.xml'), join(dir, 'surefire.xml')],
      { cwd: dir, maxFileBytes: 1e6 },
    );
    expect(reports).toHaveLength(2);
    expect(warnings).toEqual(['empty.xml contains no test cases.']);
  });

  it('enforces the size limit before reading', async () => {
    const dir = await tempDir();
    await copyFile(fixture('pytest.xml'), join(dir, 'big.xml'));
    const error = await rejectsWith(
      readReports([join(dir, 'big.xml')], { cwd: dir, maxFileBytes: 100 }),
      'E_TOO_LARGE',
    );
    expect(error.hint).toMatch(/maxFileSizeMb/);
  });

  it('fails on an invalid report by default and skips it with skipInvalid', async () => {
    const dir = await tempDir();
    await copyFile(fixture('truncated.xml'), join(dir, 'bad.xml'));
    await copyFile(fixture('pytest.xml'), join(dir, 'good.xml'));
    const paths = [join(dir, 'bad.xml'), join(dir, 'good.xml')];
    await rejectsWith(readReports(paths, { cwd: dir, maxFileBytes: 1e6 }), 'E_PARSE');
    const { reports, warnings } = await readReports(paths, {
      cwd: dir,
      maxFileBytes: 1e6,
      skipInvalid: true,
    });
    expect(reports).toHaveLength(1);
    expect(warnings[0]).toMatch(/^Skipped bad\.xml: bad\.xml:\d+:\d+: invalid XML/);
  });
});

describe('resolveRunMetadata', () => {
  const now = new Date('2026-12-20T10:00:00Z');

  it('prefers explicit flags over CI variables', async () => {
    const meta = await resolveRunMetadata({
      env: {
        GITHUB_ACTIONS: 'true',
        GITHUB_SHA: 'ci-sha',
        GITHUB_REF_NAME: 'ci-branch',
        GITHUB_RUN_ID: '1',
        GITHUB_RUN_ATTEMPT: '1',
        GITHUB_JOB: 'test',
      },
      cwd: '.',
      commit: 'flag-sha',
      variant: 'node-20',
      now,
      useGit: false,
    });
    expect(meta).toEqual({
      id: 'github-actions:1-1-test:node-20',
      timestamp: '2026-12-20T10:00:00.000Z',
      commit: 'flag-sha',
      branch: 'ci-branch',
      variant: 'node-20',
      ci: 'github-actions',
    });
  });

  it('generates a random id for local runs', async () => {
    const dir = await tempDir();
    const a = await resolveRunMetadata({ env: {}, cwd: dir, now });
    const b = await resolveRunMetadata({ env: {}, cwd: dir, now });
    expect(a.id).not.toBe(b.id);
    expect(a).toMatchObject({ commit: null, branch: null, variant: 'default', ci: null });
  });

  it('validates the variant and timestamp', async () => {
    await rejectsWith(
      resolveRunMetadata({ env: {}, cwd: '.', variant: 'bad variant!', useGit: false }),
      'E_USAGE',
    );
    await rejectsWith(
      resolveRunMetadata({ env: {}, cwd: '.', timestamp: 'yesterday', useGit: false }),
      'E_USAGE',
    );
    const meta = await resolveRunMetadata({
      env: {},
      cwd: '.',
      timestamp: '2026-01-02T03:04:05+02:00',
      useGit: false,
    });
    expect(meta.timestamp).toBe('2026-01-02T01:04:05.000Z');
  });

  it('builds a run by merging all reports', async () => {
    const dir = await tempDir();
    await copyFile(fixture('retried-duplicates.xml'), join(dir, 'a.xml'));
    await copyFile(fixture('jest-junit.xml'), join(dir, 'b.xml'));
    const { reports } = await readReports([join(dir, 'a.xml'), join(dir, 'b.xml')], {
      cwd: dir,
      maxFileBytes: 1e6,
    });
    const meta = await resolveRunMetadata({ env: {}, cwd: dir, runId: 'r', useGit: false });
    const run = buildRun(meta, reports);
    expect(run.id).toBe('r');
    expect(run.results).toHaveLength(6);
    expect(run.results.filter((r) => r.status === 'flaky')).toHaveLength(1);
  });
});
