import type { Analysis } from '../analysis/analyze.js';
import type { TriageResult } from '../analysis/triage.js';

/** Version of the JSON output shape. Bumped on breaking changes to the fields below. */
export const JSON_SCHEMA_VERSION = 1;

export function renderAnalysisJson(analysis: Analysis, version: string): string {
  return `${JSON.stringify({ schemaVersion: JSON_SCHEMA_VERSION, tool: 'flakelens', version, kind: 'report', ...analysis }, null, 2)}\n`;
}

export function renderTriageJson(result: TriageResult, version: string): string {
  const items = result.items.map((item) => ({
    id: item.test.id,
    suite: item.test.suite,
    name: item.test.name,
    file: item.test.file ?? null,
    status: item.test.status,
    category: item.category,
    explanation: item.explanation,
    message: item.test.message ?? null,
    history: item.history
      ? {
          classification: item.history.classification,
          executed: item.history.executed,
          failed: item.history.failed,
          flakeRate: item.history.flakeRate,
          failRate: item.history.failRate,
          reasons: item.history.reasons,
        }
      : null,
  }));
  return `${JSON.stringify(
    {
      schemaVersion: JSON_SCHEMA_VERSION,
      tool: 'flakelens',
      version,
      kind: 'triage',
      verdict: result.verdict,
      gateFailed: result.gateFailed,
      failOn: result.failOn,
      historyRuns: result.historyRuns,
      run: result.run,
      counts: result.counts,
      items,
    },
    null,
    2,
  )}\n`;
}
