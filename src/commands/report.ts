import { join, dirname } from 'node:path';
import { analyzeHistory } from '../analysis/analyze.js';
import { ExitCode, type ExitCodeValue } from '../errors.js';
import { loadHistory } from '../history/store.js';
import { renderAnalysisHtml } from '../report/html.js';
import { renderAnalysisJson } from '../report/json.js';
import { renderAnalysisMarkdown } from '../report/markdown.js';
import { renderAnalysisText } from '../report/text.js';
import { getVersion } from '../version.js';
import {
  appendStepSummary,
  parseChoice,
  parsePositiveInt,
  writeOutput,
  type CommandContext,
} from './shared.js';

export const REPORT_FORMATS = ['text', 'markdown', 'json', 'html'] as const;
export type ReportFormat = (typeof REPORT_FORMATS)[number];

export interface ReportFlags {
  format?: string | undefined;
  output?: string | undefined;
  window?: string | undefined;
  branch?: string | undefined;
  variant?: string | undefined;
  limit?: string | undefined;
  'fail-on-flaky'?: boolean | undefined;
  'step-summary'?: boolean | undefined;
}

export async function reportCommand(
  ctx: CommandContext,
  flags: ReportFlags,
): Promise<ExitCodeValue> {
  const format = parseChoice(flags.format, '--format', REPORT_FORMATS) ?? 'text';
  const window = parsePositiveInt(flags.window, '--window') ?? ctx.config.window;
  const limit = parsePositiveInt(flags.limit, '--limit');

  const history = await loadHistory(ctx.historyPath);
  const analysis = analyzeHistory(history, {
    window,
    branch: flags.branch ?? null,
    variant: flags.variant ?? null,
    suspectFlips: ctx.config.suspectFlips,
    failingStreak: ctx.config.failingStreak,
  });

  let content: string;
  let output = flags.output;
  switch (format) {
    case 'json':
      content = renderAnalysisJson(analysis, getVersion());
      break;
    case 'markdown':
      content = renderAnalysisMarkdown(analysis, limit === undefined ? {} : { limit });
      break;
    case 'html':
      content = renderAnalysisHtml(analysis, {
        version: getVersion(),
        ...(limit === undefined ? {} : { limit }),
      });
      // An HTML page in the terminal helps nobody: default to a file next to the history.
      output ??= join(dirname(ctx.historyPath), 'report.html');
      break;
    default:
      content = renderAnalysisText(analysis, {
        styler: output === undefined || output === '-' ? ctx.out : undefined,
        ...(limit === undefined ? {} : { limit }),
      });
  }

  await writeOutput(ctx, content, output);
  if (flags['step-summary'])
    await appendStepSummary(
      ctx,
      renderAnalysisMarkdown(analysis, limit === undefined ? {} : { limit }),
    );

  if (history.runs.length === 0) ctx.info(`No history found at ${ctx.historyPath}.`);
  if (flags['fail-on-flaky'] && analysis.totals.flaky > 0) {
    ctx.info(`--fail-on-flaky: ${analysis.totals.flaky} flaky test(s) found.`);
    return ExitCode.GATE_FAILED;
  }
  return ExitCode.OK;
}
