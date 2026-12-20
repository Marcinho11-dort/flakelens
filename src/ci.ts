import { execFile } from 'node:child_process';

/** What flakelens can learn about the current run from the CI environment. */
export interface CiContext {
  provider: string | null;
  commit: string | null;
  branch: string | null;
  /** Provider-specific id of the current job attempt, used to build a default run id. */
  jobId: string | null;
}

type Env = Readonly<Record<string, string | undefined>>;

function pick(env: Env, ...names: string[]): string | null {
  for (const name of names) {
    const value = env[name]?.trim();
    if (value) return value;
  }
  return null;
}

function joinParts(...parts: Array<string | null>): string | null {
  const present = parts.filter((part): part is string => Boolean(part));
  return present.length > 0 ? present.join('-') : null;
}

/**
 * Reads commit, branch and job identifiers from well-known CI environment variables.
 * Only reads; never modifies the environment.
 */
export function detectCi(env: Env): CiContext {
  if (env['GITHUB_ACTIONS'] === 'true') {
    return {
      provider: 'github-actions',
      commit: pick(env, 'GITHUB_SHA'),
      branch: pick(env, 'GITHUB_HEAD_REF', 'GITHUB_REF_NAME'),
      jobId: joinParts(
        pick(env, 'GITHUB_RUN_ID'),
        pick(env, 'GITHUB_RUN_ATTEMPT'),
        pick(env, 'GITHUB_JOB'),
      ),
    };
  }
  if (env['GITLAB_CI']) {
    return {
      provider: 'gitlab-ci',
      commit: pick(env, 'CI_COMMIT_SHA'),
      branch: pick(env, 'CI_MERGE_REQUEST_SOURCE_BRANCH_NAME', 'CI_COMMIT_REF_NAME'),
      jobId: pick(env, 'CI_JOB_ID'),
    };
  }
  if (env['CIRCLECI']) {
    return {
      provider: 'circleci',
      commit: pick(env, 'CIRCLE_SHA1'),
      branch: pick(env, 'CIRCLE_BRANCH'),
      jobId: pick(env, 'CIRCLE_WORKFLOW_JOB_ID', 'CIRCLE_BUILD_NUM'),
    };
  }
  if (env['BUILDKITE']) {
    return {
      provider: 'buildkite',
      commit: pick(env, 'BUILDKITE_COMMIT'),
      branch: pick(env, 'BUILDKITE_BRANCH'),
      jobId: joinParts(pick(env, 'BUILDKITE_JOB_ID'), pick(env, 'BUILDKITE_RETRY_COUNT')),
    };
  }
  if (env['TF_BUILD']) {
    return {
      provider: 'azure-pipelines',
      commit: pick(env, 'BUILD_SOURCEVERSION'),
      branch: pick(env, 'SYSTEM_PULLREQUEST_SOURCEBRANCH', 'BUILD_SOURCEBRANCHNAME'),
      jobId: joinParts(
        pick(env, 'BUILD_BUILDID'),
        pick(env, 'SYSTEM_JOBATTEMPT'),
        pick(env, 'SYSTEM_JOBID'),
      ),
    };
  }
  if (env['BITBUCKET_BUILD_NUMBER']) {
    return {
      provider: 'bitbucket-pipelines',
      commit: pick(env, 'BITBUCKET_COMMIT'),
      branch: pick(env, 'BITBUCKET_BRANCH'),
      jobId: joinParts(pick(env, 'BITBUCKET_BUILD_NUMBER'), pick(env, 'BITBUCKET_STEP_UUID')),
    };
  }
  if (env['JENKINS_URL']) {
    return {
      provider: 'jenkins',
      commit: pick(env, 'GIT_COMMIT'),
      branch: pick(env, 'CHANGE_BRANCH', 'BRANCH_NAME', 'GIT_BRANCH'),
      jobId: pick(env, 'BUILD_TAG'),
    };
  }
  if (env['CI'] && env['CI'] !== 'false' && env['CI'] !== '0') {
    return { provider: 'ci', commit: null, branch: null, jobId: null };
  }
  return { provider: null, commit: null, branch: null, jobId: null };
}

/**
 * Asks the local git checkout for the current commit and branch. Uses execFile (no shell)
 * with a short timeout; any failure simply yields nulls.
 */
export async function detectGit(
  cwd: string,
): Promise<{ commit: string | null; branch: string | null }> {
  const [commit, branch] = await Promise.all([
    runGit(['rev-parse', 'HEAD'], cwd),
    runGit(['rev-parse', '--abbrev-ref', 'HEAD'], cwd),
  ]);
  return { commit, branch: branch === 'HEAD' ? null : branch };
}

function runGit(args: string[], cwd: string): Promise<string | null> {
  return new Promise((resolve) => {
    execFile('git', args, { cwd, timeout: 3000, windowsHide: true }, (error, stdout) => {
      if (error) {
        resolve(null);
        return;
      }
      const value = String(stdout).trim();
      resolve(value.length > 0 ? value : null);
    });
  });
}
