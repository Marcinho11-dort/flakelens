import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { FlakelensError } from '../errors.js';
import { testKey, type TestResult, type TestStatus } from '../model.js';

/** A single `<testcase>` as it appeared in one report file, before run-level merging. */
export interface ParsedCase {
  id: string;
  suite: string;
  name: string;
  file?: string | undefined;
  status: TestStatus;
  durationMs: number;
  attempts: number;
  message?: string | undefined;
}

export interface ParsedReport {
  /** Path or label of the source, used in warnings and errors. */
  source: string;
  cases: ParsedCase[];
  /** Non-fatal problems, for example test cases without a name. */
  warnings: string[];
}

export interface ParseOptions {
  /** Label used in error messages. Defaults to `<input>`. */
  source?: string;
}

const ARRAY_ELEMENTS = new Set([
  'testsuites',
  'testsuite',
  'testcase',
  'failure',
  'error',
  'skipped',
  'flakyFailure',
  'flakyError',
  'rerunFailure',
  'rerunError',
]);

const MAX_MESSAGE_LENGTH = 300;

type XmlNode = Record<string, unknown>;

/**
 * Parses one JUnit XML document. Supports the dialects written by common reporters:
 * Jest (jest-junit), Vitest, Playwright, Mocha, pytest, Go (gotestsum / go-junit-report),
 * Maven Surefire and Gradle (including Surefire's flakyFailure/rerunFailure retry
 * elements), PHPUnit and .NET JUnit loggers.
 *
 * Security: documents containing a DOCTYPE are rejected, so no DTD or entity expansion
 * ever happens. Entity references are decoded by flakelens itself (the five XML entities
 * and numeric character references only).
 */
export function parseJUnitXml(xml: string, options: ParseOptions = {}): ParsedReport {
  const source = options.source ?? '<input>';
  const text = xml.charCodeAt(0) === 0xfeff ? xml.slice(1) : xml;

  if (/<!DOCTYPE/i.test(text)) {
    throw new FlakelensError(
      'E_UNSAFE_XML',
      `${source}: XML documents with a DOCTYPE are not accepted.`,
      {
        hint: 'JUnit reports never need a DTD. Remove the <!DOCTYPE ...> declaration or check that this is a test report.',
      },
    );
  }

  // XMLValidator is marked deprecated in favour of the separate `fast-xml-validator`
  // package, but it is fully supported throughout fast-xml-parser 5.x and our `^5` range
  // cannot pick up its removal. Keeping it avoids three extra transitive dependencies.
  // eslint-disable-next-line @typescript-eslint/no-deprecated
  const validation = XMLValidator.validate(text);
  if (validation !== true) {
    const { line, col, msg } = validation.err;
    throw new FlakelensError('E_PARSE', `${source}:${line}:${col}: invalid XML: ${msg}`, {
      hint: 'The file may be truncated (did the test process crash while writing it?) or not XML at all.',
    });
  }

  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    textNodeName: '#text',
    parseTagValue: false,
    parseAttributeValue: false,
    processEntities: false,
    trimValues: true,
    maxNestedTags: 200,
    isArray: (tagName) => ARRAY_ELEMENTS.has(tagName),
    stopNodes: ['*.system-out', '*.system-err', '*.properties'],
  });

  let doc: XmlNode;
  try {
    doc = parser.parse(text) as XmlNode;
  } catch (cause) {
    throw new FlakelensError('E_PARSE', `${source}: could not parse XML: ${errorText(cause)}`, {
      cause,
    });
  }

  // <testsuites> may contain suites and, in rare dialects, bare test cases; a bare
  // <testsuite> root is also common (pytest, Surefire). Both are visited the same way.
  const roots = [...asNodes(doc['testsuites']), ...asNodes(doc['testsuite'])];
  if (roots.length === 0) {
    const rootName = Object.keys(doc).find((key) => !key.startsWith('?')) ?? 'nothing';
    throw new FlakelensError(
      'E_NOT_JUNIT',
      `${source}: expected a JUnit report with a <testsuites> or <testsuite> root element, found <${rootName}>.`,
      {
        hint: 'Make sure your test runner writes JUnit XML, for example `vitest --reporter=junit`, jest-junit, `pytest --junitxml=report.xml` or `gotestsum --junitfile report.xml`.',
      },
    );
  }

  const report: ParsedReport = { source, cases: [], warnings: [] };
  for (const root of roots) visitSuite(root, '', report, '');
  return report;
}

function visitSuite(
  node: XmlNode,
  parentName: string,
  report: ParsedReport,
  parentFile: string,
): void {
  const suiteName = attr(node, 'name') ?? parentName;
  const suiteFile = attr(node, 'file') ?? attr(node, 'filepath') ?? parentFile;

  for (const testcase of asNodes(node['testcase'])) {
    const parsed = parseCase(testcase, suiteName, suiteFile, report);
    if (parsed) report.cases.push(parsed);
  }
  for (const child of asNodes(node['testsuite'])) {
    visitSuite(child, suiteName, report, suiteFile);
  }
}

function parseCase(
  node: XmlNode,
  suiteName: string,
  suiteFile: string,
  report: ParsedReport,
): ParsedCase | null {
  const name = attr(node, 'name');
  if (name === undefined || name === '') {
    report.warnings.push(
      `${report.source}: skipped a <testcase> without a name in suite "${suiteName}".`,
    );
    return null;
  }
  const suite = attr(node, 'classname') ?? suiteName;
  const file = attr(node, 'file') ?? (suiteFile || undefined);

  // Outcome elements are kept raw: a text-only <failure>message</failure> parses to a
  // string, and that text is often the only failure message (jest-junit writes it so).
  const failures = [...asList(node['failure']), ...asList(node['error'])];
  const flakyAttempts = [...asList(node['flakyFailure']), ...asList(node['flakyError'])];
  const reruns = [...asList(node['rerunFailure']), ...asList(node['rerunError'])];
  const skipped = node['skipped'] !== undefined;

  let status: TestStatus;
  let attempts = 1;
  let message: string | undefined;

  if (failures.length > 0) {
    status = 'failed';
    // Vitest writes one <failure> per failed attempt; Surefire writes one <failure> plus
    // a <rerunFailure> per extra attempt. Both count as attempts.
    attempts = failures.length + reruns.length;
    message = failureMessage(failures[0]);
  } else if (skipped) {
    status = 'skipped';
  } else if (flakyAttempts.length > 0) {
    // Surefire/Gradle: the test failed, was re-run and eventually passed.
    status = 'flaky';
    attempts += flakyAttempts.length;
    message = failureMessage(flakyAttempts[0]);
  } else {
    status = 'passed';
  }

  return {
    id: testKey(suite, name),
    suite,
    name,
    file,
    status,
    durationMs: parseDuration(attr(node, 'time')),
    attempts,
    message,
  };
}

/** Converts a JUnit `time` attribute (seconds) to whole milliseconds. Invalid values become 0. */
export function parseDuration(value: string | undefined): number {
  if (value === undefined) return 0;
  let normalized = value.trim();
  // Some locales write "1,234.5" or "1,5". Strip thousands separators, accept decimal commas.
  normalized = normalized.includes('.')
    ? normalized.replaceAll(',', '')
    : normalized.replace(',', '.');
  const seconds = Number(normalized);
  if (!Number.isFinite(seconds) || seconds < 0) return 0;
  return Math.round(seconds * 1000);
}

function failureMessage(node: unknown): string | undefined {
  if (node === undefined || node === null) return undefined;
  let raw: string | undefined;
  if (typeof node === 'string') {
    raw = node;
  } else if (typeof node === 'object') {
    const record = node as XmlNode;
    raw =
      attr(record, 'message') ??
      (typeof record['#text'] === 'string' ? record['#text'] : undefined);
    if (!raw) raw = attr(record, 'type');
  }
  if (!raw) return undefined;
  const firstLine = decodeXmlEntities(raw)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  if (!firstLine) return undefined;
  return firstLine.length > MAX_MESSAGE_LENGTH
    ? `${firstLine.slice(0, MAX_MESSAGE_LENGTH - 1)}…`
    : firstLine;
}

function attr(node: XmlNode, name: string): string | undefined {
  const value = node[`@_${name}`];
  if (typeof value === 'string') return decodeXmlEntities(value);
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return undefined;
}

function asList(value: unknown): unknown[] {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

function asNodes(value: unknown): XmlNode[] {
  if (value === undefined || value === null) return [];
  const list = Array.isArray(value) ? value : [value];
  // Empty elements such as <testsuite/> parse to an empty string.
  return list.map((item) => (typeof item === 'object' && item !== null ? (item as XmlNode) : {}));
}

const NAMED_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/**
 * Decodes the five predefined XML entities and numeric character references in one pass,
 * so `&amp;lt;` correctly becomes `&lt;` rather than `<`.
 */
export function decodeXmlEntities(value: string): string {
  if (!value.includes('&')) return value;
  return value.replace(
    /&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g,
    (match, entity: string) => {
      if (entity.startsWith('#')) {
        const codePoint =
          entity[1] === 'x'
            ? Number.parseInt(entity.slice(2), 16)
            : Number.parseInt(entity.slice(1), 10);
        if (!Number.isFinite(codePoint) || codePoint < 0 || codePoint > 0x10ffff) return match;
        try {
          return String.fromCodePoint(codePoint);
        } catch {
          return match;
        }
      }
      return NAMED_ENTITIES[entity] ?? match;
    },
  );
}

function errorText(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

/**
 * Merges the test cases of one or more report files into one result per test.
 * A test that appears several times in the same run (retries, or a report per attempt)
 * becomes `flaky` when it both passed and failed.
 */
export function mergeCases(cases: Iterable<ParsedCase>): TestResult[] {
  const merged = new Map<
    string,
    TestResult & { sawPass: boolean; sawFail: boolean; sawFlaky: boolean }
  >();

  for (const item of cases) {
    const existing = merged.get(item.id);
    if (!existing) {
      merged.set(item.id, {
        ...item,
        sawPass: item.status === 'passed',
        sawFail: item.status === 'failed',
        sawFlaky: item.status === 'flaky',
      });
      continue;
    }
    existing.durationMs += item.durationMs;
    existing.attempts += item.attempts;
    existing.file ??= item.file;
    if (item.status === 'passed') existing.sawPass = true;
    if (item.status === 'failed') existing.sawFail = true;
    if (item.status === 'flaky') existing.sawFlaky = true;
    if (!existing.message && item.message) existing.message = item.message;
  }

  const results: TestResult[] = [];
  for (const entry of merged.values()) {
    const { sawPass, sawFail, sawFlaky, ...result } = entry;
    let status: TestStatus;
    if (sawFlaky || (sawPass && sawFail)) status = 'flaky';
    else if (sawFail) status = 'failed';
    else if (sawPass) status = 'passed';
    else status = 'skipped';
    results.push({
      ...result,
      status,
      message: status === 'passed' || status === 'skipped' ? undefined : result.message,
    });
  }
  results.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return results;
}
