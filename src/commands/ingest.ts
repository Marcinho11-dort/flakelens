import { FlakelensError, ExitCode, type ExitCodeValue } from '../errors.js';
import { addRun, loadHistory, saveHistory } from '../history/store.js';
import { buildRun, readReports, resolveReportPaths, resolveRunMetadata } from '../inputs.js';
import type { Run } from '../model.js';
import { renderIngestText } from '../report/text.js';
import { displayPath, type CommandContext } from './shared.js';

export interface RunSourceFlags {
  commit?: string | undefined;
  branch?: string | undefined;
  variant?: string | undefined;
  'run-id'?: string | undefined;
  timestamp?: string | undefined;
  'no-git'?: boolean | undefined;
  'skip-invalid'?: boolean | undefined;
}

export interface IngestFlags extends RunSourceFlags {
  replace?: boolean | undefined;
  'dry-run'?: boolean | undefined;
}

/** Reads reports and builds the run they describe. Shared by `ingest` and `triage`. */
export async function loadRunFromReports(
  ctx: CommandContext,
  inputs: string[],
  flags: RunSourceFlags,
): Promise<Run> {
  const paths = await resolveReportPaths(inputs, ctx.io.cwd);
  const { reports, warnings } = await readReports(paths, {
    cwd: ctx.io.cwd,
    maxFileBytes: ctx.config.maxFileSizeMb * 1024 * 1024,
    skipInvalid: flags['skip-invalid'],
  });
  for (const warning of warnings) ctx.warn(warning);

  const metadata = await resolveRunMetadata({
    env: ctx.io.env,
    cwd: ctx.io.cwd,
    runId: flags['run-id'],
    commit: flags.commit,
    branch: flags.branch,
    variant: flags.variant,
    timestamp: flags.timestamp,
    useGit: !flags['no-git'],
  });
  const run = buildRun(metadata, reports);
  if (run.results.length === 0) {
    throw new FlakelensError(
      'E_NO_INPUT',
      `No test cases found in ${paths.length === 1 ? 'the report' : `${paths.length} reports`}.`,
      {
        hint: 'Check that the tests actually ran and that the report files are the ones your runner just wrote.',
      },
    );
  }
  return run;
}

export async function ingestCommand(
  ctx: CommandContext,
  inputs: string[],
  flags: IngestFlags,
): Promise<ExitCodeValue> {
  const run = await loadRunFromReports(ctx, inputs, flags);
  const history = await loadHistory(ctx.historyPath);
  const updated = addRun(history, run, { replace: flags.replace });
  const keptRuns = Math.min(updated.runs.length, ctx.config.maxRuns);

  if (flags['dry-run']) {
    ctx.io.stdout.write(
      renderIngestText(run, keptRuns, displayPath(ctx, ctx.historyPath), ctx.out).replace(
        'Recorded run',
        'Would record run',
      ),
    );
    ctx.info('Dry run: the history file was not changed.');
    return ExitCode.OK;
  }

  await saveHistory(ctx.historyPath, updated, ctx.config.maxRuns);
  if (!ctx.quiet)
    ctx.io.stdout.write(
      renderIngestText(run, keptRuns, displayPath(ctx, ctx.historyPath), ctx.out),
    );
  return ExitCode.OK;
}
