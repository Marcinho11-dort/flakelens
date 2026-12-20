/**
 * flakelens library API. The CLI is built entirely on these functions, so anything the
 * CLI does can be done programmatically.
 *
 * @example
 * ```ts
 * import { readFile } from 'node:fs/promises';
 * import { parseJUnitXml, mergeCases, loadHistory, addRun, saveHistory, analyzeHistory } from 'flakelens';
 *
 * const report = parseJUnitXml(await readFile('junit.xml', 'utf8'));
 * const history = await loadHistory('.flakelens/history.json');
 * const run = { id: 'local-1', timestamp: new Date().toISOString(), commit: null, branch: null,
 *               variant: 'default', ci: null, results: mergeCases(report.cases) };
 * await saveHistory('.flakelens/history.json', addRun(history, run));
 * const analysis = analyzeHistory(addRun(history, run));
 * console.log(analysis.tests.filter((t) => t.classification === 'flaky'));
 * ```
 */
export { parseJUnitXml, mergeCases, parseDuration, decodeXmlEntities } from './parser/junit.js';
export type { ParsedCase, ParsedReport, ParseOptions } from './parser/junit.js';

export {
  loadHistory,
  saveHistory,
  addRun,
  emptyHistory,
  serializeHistory,
  deserializeHistory,
  HISTORY_FORMAT,
  HISTORY_VERSION,
  DEFAULT_MAX_RUNS,
} from './history/store.js';
export type { History, HistoryFileV1 } from './history/store.js';

export {
  analyzeHistory,
  selectRuns,
  percentile,
  DEFAULT_WINDOW,
  DEFAULT_SUSPECT_FLIPS,
  DEFAULT_FAILING_STREAK,
} from './analysis/analyze.js';
export type {
  Analysis,
  AnalysisOptions,
  Classification,
  DurationStats,
  LastFailure,
  RunSummary,
  TestStats,
} from './analysis/analyze.js';

export { triageRun, FAIL_ON_VALUES } from './analysis/triage.js';
export type { FailOn, TriageCategory, TriageItem, TriageResult } from './analysis/triage.js';

export { resolveReportPaths, readReports, resolveRunMetadata, buildRun } from './inputs.js';
export type { ReadReportsOptions, ReadReportsResult, RunMetadataInput } from './inputs.js';

export { detectCi, detectGit } from './ci.js';
export type { CiContext } from './ci.js';

export {
  loadConfig,
  validateConfig,
  DEFAULT_CONFIG,
  CONFIG_FILE_NAME,
  HISTORY_ENV_VAR,
} from './config.js';
export type { FlakelensConfig, LoadedConfig } from './config.js';

export { renderAnalysisText, renderTriageText } from './report/text.js';
export { renderAnalysisMarkdown, renderTriageMarkdown } from './report/markdown.js';
export { renderAnalysisHtml } from './report/html.js';
export { renderAnalysisJson, renderTriageJson, JSON_SCHEMA_VERSION } from './report/json.js';

export { runCli } from './run.js';
export type { CliIo } from './commands/shared.js';

export { FlakelensError, ExitCode, isFlakelensError } from './errors.js';
export type { ErrorCode, ExitCodeValue } from './errors.js';

export { testKey, displayName, DEFAULT_VARIANT } from './model.js';
export type { Run, RunMetadata, TestIdentity, TestResult, TestStatus } from './model.js';
