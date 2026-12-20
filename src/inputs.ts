import { randomUUID } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { relative, resolve } from 'node:path';
import { glob, isDynamicPattern } from 'tinyglobby';
import { detectCi, detectGit } from './ci.js';
import { FlakelensError, isFlakelensError } from './errors.js';
import { DEFAULT_VARIANT, type Run, type RunMetadata } from './model.js';
import { mergeCases, parseJUnitXml, type ParsedReport } from './parser/junit.js';

const IGNORE = ['**/node_modules/**', '**/.git/**'];

/**
 * Expands CLI inputs into a sorted, de-duplicated list of absolute report paths.
 * Each input may be a file, a directory (searched recursively for *.xml) or a glob.
 * Globs are expanded by flakelens itself, so quoting them works on every shell, including
 * PowerShell and cmd.exe, which do not expand wildcards.
 */
export async function resolveReportPaths(
  inputs: readonly string[],
  cwd: string,
): Promise<string[]> {
  if (inputs.length === 0) {
    throw new FlakelensError('E_USAGE', 'No report files given.', {
      hint: 'Pass one or more JUnit XML files, directories or quoted globs, for example: flakelens ingest "reports/**/*.xml"',
    });
  }

  const found = new Set<string>();
  for (const input of inputs) {
    const pattern = process.platform === 'win32' ? input.replaceAll('\\', '/') : input;
    if (isDynamicPattern(pattern)) {
      const matches = await glob(pattern, {
        cwd,
        absolute: true,
        onlyFiles: true,
        ignore: IGNORE,
        expandDirectories: false,
      });
      if (matches.length === 0) throw noMatch(input);
      for (const match of matches) found.add(resolve(match));
      continue;
    }

    const absolute = resolve(cwd, input);
    let info;
    try {
      info = await stat(absolute);
    } catch {
      throw noMatch(input);
    }
    if (info.isDirectory()) {
      const matches = await glob('**/*.xml', {
        cwd: absolute,
        absolute: true,
        onlyFiles: true,
        ignore: IGNORE,
      });
      if (matches.length === 0) {
        throw new FlakelensError('E_NO_INPUT', `No .xml files found in directory ${input}.`, {
          hint: 'Check where your test runner writes its JUnit report.',
        });
      }
      for (const match of matches) found.add(resolve(match));
    } else {
      found.add(absolute);
    }
  }
  return [...found].sort();
}

function noMatch(input: string): FlakelensError {
  return new FlakelensError('E_NO_INPUT', `No report found at "${input}".`, {
    hint: 'Check the path, run your tests first so the report exists, and quote globs ("reports/**/*.xml").',
  });
}

export interface ReadReportsOptions {
  cwd: string;
  /** Largest accepted file size in bytes. */
  maxFileBytes: number;
  /** Skip files that cannot be parsed instead of failing (they are reported as warnings). */
  skipInvalid?: boolean;
}

export interface ReadReportsResult {
  reports: ParsedReport[];
  warnings: string[];
}

/** Reads and parses report files, enforcing the size limit. */
export async function readReports(
  paths: readonly string[],
  options: ReadReportsOptions,
): Promise<ReadReportsResult> {
  const reports: ParsedReport[] = [];
  const warnings: string[] = [];

  for (const path of paths) {
    const label = relative(options.cwd, path) || path;
    try {
      const info = await stat(path);
      if (info.size > options.maxFileBytes) {
        throw new FlakelensError(
          'E_TOO_LARGE',
          `${label} is ${formatMb(info.size)}, above the ${formatMb(options.maxFileBytes)} limit.`,
          { hint: 'Raise "maxFileSizeMb" in flakelens.config.json if this report is legitimate.' },
        );
      }
      let xml: string;
      try {
        xml = await readFile(path, 'utf8');
      } catch (cause) {
        throw new FlakelensError('E_READ', `Could not read ${label}: ${(cause as Error).message}`, {
          cause,
        });
      }
      const report = parseJUnitXml(xml, { source: label });
      if (report.cases.length === 0) warnings.push(`${label} contains no test cases.`);
      warnings.push(...report.warnings);
      reports.push(report);
    } catch (error) {
      if (options.skipInvalid && isFlakelensError(error) && error.code !== 'E_READ') {
        warnings.push(`Skipped ${label}: ${error.message}`);
        continue;
      }
      throw error;
    }
  }
  return { reports, warnings };
}

function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export interface RunMetadataInput {
  env: Readonly<Record<string, string | undefined>>;
  cwd: string;
  runId?: string | undefined;
  commit?: string | undefined;
  branch?: string | undefined;
  variant?: string | undefined;
  timestamp?: string | undefined;
  /** Ask git for commit/branch when CI variables and flags do not provide them. */
  useGit?: boolean;
  now?: Date;
}

/**
 * Builds run metadata from, in order of precedence: explicit flags, CI environment
 * variables, the local git checkout. The default run id is derived from the CI job so
 * that ingesting the same job twice is detected.
 */
export async function resolveRunMetadata(input: RunMetadataInput): Promise<RunMetadata> {
  const ci = detectCi(input.env);
  let commit = clean(input.commit) ?? ci.commit;
  let branch = clean(input.branch) ?? ci.branch;
  if ((commit === null || branch === null) && input.useGit !== false) {
    const git = await detectGit(input.cwd);
    commit ??= git.commit;
    branch ??= git.branch;
  }

  const variant = clean(input.variant) ?? DEFAULT_VARIANT;
  if (!/^[\w.:@/+-]{1,100}$/.test(variant)) {
    throw new FlakelensError('E_USAGE', `Invalid --variant "${variant}".`, {
      hint: 'Use up to 100 letters, digits and . _ - : @ / + characters, for example "node-20" or "ubuntu/chromium".',
    });
  }

  let timestamp = (input.now ?? new Date()).toISOString();
  if (input.timestamp !== undefined) {
    const parsed = Date.parse(input.timestamp);
    if (!Number.isFinite(parsed)) {
      throw new FlakelensError('E_USAGE', `Invalid --timestamp "${input.timestamp}".`, {
        hint: 'Use an ISO-8601 date-time such as 2026-12-20T10:00:00Z.',
      });
    }
    timestamp = new Date(parsed).toISOString();
  }

  const explicitId = clean(input.runId);
  const id =
    explicitId ??
    (ci.provider && ci.jobId
      ? `${ci.provider}:${ci.jobId}${variant === DEFAULT_VARIANT ? '' : `:${variant}`}`
      : randomUUID());

  return { id, timestamp, commit, branch, variant, ci: ci.provider };
}

/** Combines parsed reports into a single run. */
export function buildRun(metadata: RunMetadata, reports: readonly ParsedReport[]): Run {
  return { ...metadata, results: mergeCases(reports.flatMap((report) => report.cases)) };
}

function clean(value: string | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}
