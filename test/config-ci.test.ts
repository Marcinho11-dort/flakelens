import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { detectCi, detectGit } from '../src/ci.js';
import { closest, DEFAULT_CONFIG, loadConfig, validateConfig } from '../src/config.js';
import { FlakelensError } from '../src/errors.js';
import { shouldUseColor, stripControl } from '../src/terminal.js';
import { tempDir } from './helpers.js';

function configError(fn: () => unknown): FlakelensError {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(FlakelensError);
    expect((error as FlakelensError).code).toBe('E_CONFIG');
    return error as FlakelensError;
  }
  throw new Error('expected E_CONFIG');
}

describe('config', () => {
  it('uses defaults when there is no config file', async () => {
    const dir = await tempDir();
    expect(await loadConfig(dir, {})).toEqual({ config: DEFAULT_CONFIG, path: null });
  });

  it('merges a config file over the defaults and lets FLAKELENS_HISTORY override it', async () => {
    const dir = await tempDir();
    await writeFile(
      join(dir, 'flakelens.config.json'),
      JSON.stringify({ $schema: 'x', window: 50, history: 'ci/h.json' }),
    );
    const loaded = await loadConfig(dir, {});
    expect(loaded.config).toMatchObject({ window: 50, history: 'ci/h.json', maxRuns: 200 });
    expect(loaded.path).toBe(join(dir, 'flakelens.config.json'));
    expect((await loadConfig(dir, { FLAKELENS_HISTORY: 'env.json' })).config.history).toBe(
      'env.json',
    );
  });

  it('fails clearly when an explicit config file is missing or invalid JSON', async () => {
    const dir = await tempDir();
    await expect(loadConfig(dir, {}, 'nope.json')).rejects.toMatchObject({ code: 'E_CONFIG' });
    await writeFile(join(dir, 'flakelens.config.json'), '{ window: 5 }');
    await expect(loadConfig(dir, {})).rejects.toThrow(/not valid JSON/);
  });

  it('suggests the right key for typos', () => {
    const error = configError(() => validateConfig({ windwo: 10 }));
    expect(error.message).toContain('did you mean "window"?');
  });

  it.each([
    [{ window: 0 }, /between 1 and/],
    [{ window: 2.5 }, /whole number/],
    [{ maxRuns: '200' }, /whole number/],
    [{ history: '' }, /non-empty path/],
    [{ failOn: 'sometimes' }, /unexplained, any, never/],
    [[], /JSON object/],
    [null, /JSON object/],
  ])('rejects %j', (raw, message) => {
    expect(configError(() => validateConfig(raw)).message).toMatch(message);
  });

  it('finds close matches only', () => {
    expect(closest('reprot', ['report', 'ingest', 'triage'])).toBe('report');
    expect(closest('zzzzzzzz', ['report', 'ingest'])).toBeUndefined();
  });
});

describe('CI detection', () => {
  it('reads GitHub Actions, preferring the PR head branch', () => {
    expect(
      detectCi({
        GITHUB_ACTIONS: 'true',
        GITHUB_SHA: 'abc',
        GITHUB_HEAD_REF: 'feat',
        GITHUB_REF_NAME: '12/merge',
        GITHUB_RUN_ID: '9',
        GITHUB_RUN_ATTEMPT: '2',
        GITHUB_JOB: 'test',
      }),
    ).toEqual({ provider: 'github-actions', commit: 'abc', branch: 'feat', jobId: '9-2-test' });
    expect(
      detectCi({ GITHUB_ACTIONS: 'true', GITHUB_REF_NAME: 'main', GITHUB_HEAD_REF: '' }).branch,
    ).toBe('main');
  });

  it.each([
    [
      { GITLAB_CI: 'true', CI_COMMIT_SHA: 's', CI_COMMIT_REF_NAME: 'b', CI_JOB_ID: '1' },
      'gitlab-ci',
      's',
      'b',
      '1',
    ],
    [
      { CIRCLECI: 'true', CIRCLE_SHA1: 's', CIRCLE_BRANCH: 'b', CIRCLE_WORKFLOW_JOB_ID: 'j' },
      'circleci',
      's',
      'b',
      'j',
    ],
    [
      {
        BUILDKITE: 'true',
        BUILDKITE_COMMIT: 's',
        BUILDKITE_BRANCH: 'b',
        BUILDKITE_JOB_ID: 'j',
        BUILDKITE_RETRY_COUNT: '1',
      },
      'buildkite',
      's',
      'b',
      'j-1',
    ],
    [
      {
        TF_BUILD: 'True',
        BUILD_SOURCEVERSION: 's',
        BUILD_SOURCEBRANCHNAME: 'b',
        BUILD_BUILDID: '5',
        SYSTEM_JOBATTEMPT: '1',
      },
      'azure-pipelines',
      's',
      'b',
      '5-1',
    ],
    [
      { BITBUCKET_BUILD_NUMBER: '7', BITBUCKET_COMMIT: 's', BITBUCKET_BRANCH: 'b' },
      'bitbucket-pipelines',
      's',
      'b',
      '7',
    ],
    [
      { JENKINS_URL: 'http://j', GIT_COMMIT: 's', BRANCH_NAME: 'b', BUILD_TAG: 'jenkins-x-1' },
      'jenkins',
      's',
      'b',
      'jenkins-x-1',
    ],
  ])('reads %o', (env, provider, commit, branch, jobId) => {
    expect(detectCi(env)).toEqual({ provider, commit, branch, jobId });
  });

  it('recognises a generic CI and a local run', () => {
    expect(detectCi({ CI: 'true' }).provider).toBe('ci');
    expect(detectCi({ CI: 'false' }).provider).toBeNull();
    expect(detectCi({})).toEqual({ provider: null, commit: null, branch: null, jobId: null });
  });

  it('returns nulls outside a git checkout', async () => {
    const dir = await tempDir();
    expect(await detectGit(dir)).toEqual({ commit: null, branch: null });
  });
});

describe('terminal helpers', () => {
  it.each([
    [{}, true, undefined, true],
    [{}, false, undefined, false],
    [{ NO_COLOR: '1' }, true, undefined, false],
    [{ NO_COLOR: '' }, true, undefined, true],
    [{ FORCE_COLOR: '1' }, false, undefined, true],
    [{ FORCE_COLOR: '0' }, true, undefined, false],
    [{ TERM: 'dumb' }, true, undefined, false],
    [{ FORCE_COLOR: '1' }, true, false, false],
  ])('shouldUseColor(%o, tty=%s, flag=%s) = %s', (env, tty, flag, expected) => {
    expect(shouldUseColor(env, tty, flag)).toBe(expected);
  });

  it('strips ANSI sequences and control characters but keeps text', () => {
    expect(stripControl('\u001b[31mred\u001b[0m\u0007 ok\ttab')).toBe('red ok\ttab');
  });
});
