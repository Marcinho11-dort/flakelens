import { analyzeHistory } from '../analysis/analyze.js';
import { FAIL_ON_VALUES, triageRun } from '../analysis/triage.js';
import { ExitCode, type ExitCodeValue } from '../errors.js';
import { addRun, loadHistory, saveHistory } from '../history/store.js';
import { renderTriageJson } from '../report/json.js';
import { renderTriageMarkdown } from '../report/markdown.js';
import { renderTriageText } from '../report/text.js';
import { getVersion } from '../version.js';
import { loadRunFromReports, type RunSourceFlags } from './ingest.js';
import {
  appendStepSummary,
  displayPath,
  parseChoice,
  parsePositiveInt,
  writeOutput,
  type CommandContext,
} from './shared.js';

export const TRIAGE_FORMATS = ['text', 'markdown', 'json'] as const;

export interface TriageFlags extends RunSourceFlags {
  'fail-on'?: string | undefined;
  format?: string | undefined;
  output?: string | undefined;
  window?: string | undefined;
  limit?: string | undefined;
  record?: boolean | undefined;
  replace?: boolean | undefined;
  'step-summary'?: boolean | undefined;
}

export async function triageCommand(
  ctx: CommandContext,
  inputs: string[],
  flags: TriageFlags,
): Promise<ExitCodeValue> {
  const failOn = parseChoice(flags['fail-on'], '--fail-on', FAIL_ON_VALUES) ?? ctx.config.failOn;
  const format = parseChoice(flags.format, '--format', TRIAGE_FORMATS) ?? 'text';
  const window = parsePositiveInt(flags.window, '--window') ?? ctx.config.window;
  const limit = parsePositiveInt(flags.limit, '--limit');

  const run = await loadRunFromReports(ctx, inputs, flags);
  const history = await loadHistory(ctx.historyPath);

  // Compare like with like: the same variant, and never the run being triaged itself
  // (in case it was already ingested).
  const analysis = analyzeHistory(history, {
    window,
    variant: run.variant,
    suspectFlips: ctx.config.suspectFlips,
    failingStreak: ctx.config.failingStreak,
    excludeRunIds: [run.id],
  });
  const result = triageRun(run.results, analysis, failOn);

  const limitOption = limit === undefined ? {} : { limit };
  let content: string;
  if (format === 'json') content = renderTriageJson(result, getVersion());
  else if (format === 'markdown') content = renderTriageMarkdown(result, limitOption);
  else {
    const toTerminal = flags.output === undefined || flags.output === '-';
    content = renderTriageText(result, {
      ...limitOption,
      ...(toTerminal ? { styler: ctx.out } : {}),
    });
  }
  await writeOutput(ctx, content, flags.output);
  if (flags['step-summary'])
    await appendStepSummary(ctx, renderTriageMarkdown(result, limitOption));

  if (flags.record) {
    const updated = addRun(history, run, { replace: flags.replace });
    await saveHistory(ctx.historyPath, updated, ctx.config.maxRuns);
    ctx.info(`Recorded run ${run.id} in ${displayPath(ctx, ctx.historyPath)}.`);
  }

  return result.gateFailed ? ExitCode.GATE_FAILED : ExitCode.OK;
}
