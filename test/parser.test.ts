import { describe, expect, it } from 'vitest';
import { FlakelensError } from '../src/errors.js';
import { testKey } from '../src/model.js';
import {
  decodeXmlEntities,
  mergeCases,
  parseDuration,
  parseJUnitXml,
  type ParsedCase,
} from '../src/parser/junit.js';
import { readFixture } from './helpers.js';

function byName(cases: ParsedCase[], name: string): ParsedCase {
  const found = cases.find((c) => c.name === name);
  if (!found) throw new Error(`no case named ${name}; have ${cases.map((c) => c.name).join(', ')}`);
  return found;
}

function expectError(fn: () => unknown, code: string): FlakelensError {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(FlakelensError);
    expect((error as FlakelensError).code).toBe(code);
    return error as FlakelensError;
  }
  throw new Error(`expected ${code} to be thrown`);
}

describe('parseJUnitXml: reporter dialects', () => {
  it('parses jest-junit output, including multi-line failures, skips and decimal commas', async () => {
    const report = parseJUnitXml(await readFixture('jest-junit.xml'), { source: 'jest.xml' });
    expect(report.cases).toHaveLength(4);
    expect(byName(report.cases, 'Cart adds items')).toMatchObject({
      status: 'passed',
      durationMs: 12,
      suite: 'Cart adds items',
    });
    const failed = byName(report.cases, 'Cart applies discount code');
    expect(failed.status).toBe('failed');
    expect(failed.message).toBe('Error: expect(received).toBe(expected) // Object.is equality');
    expect(byName(report.cases, 'Cart removes items').status).toBe('skipped');
    const amp = byName(report.cases, 'Cart totals & taxes');
    expect(amp.durationMs).toBe(1500);
    expect(report.warnings).toEqual([]);
  });

  it('parses pytest output with errors, skips, parametrized names and numeric entities', async () => {
    const report = parseJUnitXml(await readFixture('pytest.xml'));
    expect(report.cases.map((c) => c.status)).toEqual([
      'passed',
      'failed',
      'failed',
      'skipped',
      'passed',
    ]);
    expect(byName(report.cases, 'test_rate_limit[burst]')).toMatchObject({
      suite: 'tests.test_api',
      message: 'AssertionError: assert 429 == 200',
    });
    expect(byName(report.cases, 'test_connect').message).toBe(
      'failed on setup with "ConnectionError: refused"',
    );
    expect(report.cases[4]?.name).toBe('test_emoji_😀_and_<tags>');
  });

  it('recognises Maven Surefire flakyFailure (passed on rerun) and rerunFailure (still failing)', async () => {
    const report = parseJUnitXml(await readFixture('surefire-flaky.xml'));
    expect(byName(report.cases, 'chargesCard')).toMatchObject({
      status: 'flaky',
      attempts: 2,
      message: 'Timeout waiting for gateway',
      suite: 'com.example.PaymentServiceTest',
    });
    expect(byName(report.cases, 'refundsCard')).toMatchObject({
      status: 'failed',
      attempts: 3,
      message: 'expected: <200> but was: <500>',
    });
    expect(byName(report.cases, 'validatesAmount').status).toBe('passed');
  });

  it('parses real Vitest 5 output where every retry failed (one <failure> per attempt)', async () => {
    const report = parseJUnitXml(await readFixture('vitest-real-retries-failed.xml'));
    expect(report.cases.map((c) => [c.name, c.status])).toEqual([
      ['cart > adds two items', 'passed'],
      ['cart > applies discount before timeout', 'failed'],
      ['cart > rounds totals to cents', 'passed'],
    ]);
    const failed = byName(report.cases, 'cart > applies discount before timeout');
    expect(failed).toMatchObject({ attempts: 2, suite: 'demo.test.mjs' });
    expect(failed.message).toMatch(/^expected 0\.\d+ to be greater than 0\.4$/);
  });

  it('sees a passing Vitest retry as a plain pass, because Vitest does not record it', async () => {
    // Real Vitest 5 output for a test that failed once and passed on retry. The failed
    // attempt is absent from the XML, so only cross-run evidence can reveal this flake.
    const report = parseJUnitXml(await readFixture('vitest-real-retry-passed.xml'));
    expect(report.cases).toEqual([
      expect.objectContaining({
        name: 'fails first, passes on retry',
        status: 'passed',
        attempts: 1,
      }),
    ]);
  });

  it('parses gotestsum output with subtests', async () => {
    const report = parseJUnitXml(await readFixture('gotestsum.xml'));
    expect(report.cases.map((c) => [c.name, c.status])).toEqual([
      ['TestPut', 'passed'],
      ['TestGet/missing_key', 'failed'],
      ['TestGet', 'failed'],
    ]);
    expect(byName(report.cases, 'TestGet').suite).toBe('github.com/acme/app/store');
  });

  it('walks nested suites, inherits suite names and files, and warns about nameless cases', async () => {
    const report = parseJUnitXml(await readFixture('nested-suites.xml'), { source: 'phpunit.xml' });
    expect(byName(report.cases, 'testAdd')).toMatchObject({
      suite: 'Tests.Unit.MathTest',
      file: 'tests/Unit/MathTest.php',
    });
    expect(byName(report.cases, 'testDivideByZero').status).toBe('failed');
    expect(byName(report.cases, 'testInheritsSuite')).toMatchObject({
      suite: 'Tests\\Unit\\NoClassnameTest',
      file: 'tests/Unit/NoClassnameTest.php',
    });
    expect(report.warnings).toEqual([expect.stringContaining('without a name')]);
  });

  it('accepts a UTF-8 byte order mark', async () => {
    const report = parseJUnitXml(await readFixture('bom.xml'));
    expect(report.cases).toHaveLength(1);
    expect(report.cases[0]?.name).toBe('handles byte order mark');
  });

  it('treats a report with no test cases as valid but empty', async () => {
    expect(parseJUnitXml(await readFixture('empty.xml')).cases).toEqual([]);
    expect(parseJUnitXml('<testsuite name="x"/>').cases).toEqual([]);
  });

  it('builds identities from classname and name', () => {
    const report = parseJUnitXml(
      '<testsuite name="s"><testcase classname="C" name="n"/></testsuite>',
    );
    expect(report.cases[0]?.id).toBe(testKey('C', 'n'));
  });
});

describe('parseJUnitXml: rejection of bad input', () => {
  it('rejects documents with a DOCTYPE (no entity expansion, no XXE)', async () => {
    const error = expectError(
      () => parseJUnitXml('<?xml version="1.0"?><!doctype x><testsuite/>'),
      'E_UNSAFE_XML',
    );
    expect(error.hint).toMatch(/DTD/);
  });

  it('rejects the entity-expansion fixture synchronously', async () => {
    const xml = await readFixture('doctype-bomb.xml');
    expectError(() => parseJUnitXml(xml), 'E_UNSAFE_XML');
  });

  it('reports truncated XML with file, line and column', async () => {
    const xml = await readFixture('truncated.xml');
    const error = expectError(() => parseJUnitXml(xml, { source: 'reports/a.xml' }), 'E_PARSE');
    expect(error.message).toMatch(/^reports\/a\.xml:\d+:\d+: invalid XML/);
    expect(error.hint).toMatch(/truncated/);
  });

  it('explains when the XML is not a JUnit report', async () => {
    const xml = await readFixture('not-junit.xml');
    const error = expectError(() => parseJUnitXml(xml, { source: 'pom.xml' }), 'E_NOT_JUNIT');
    expect(error.message).toContain('found <project>');
    expect(error.hint).toMatch(/--reporter=junit/);
  });

  it('rejects non-XML text', () => {
    expectError(() => parseJUnitXml('{"tests": []}'), 'E_PARSE');
    expectError(() => parseJUnitXml(''), 'E_PARSE');
  });

  it('does not let hostile names pollute prototypes', async () => {
    const report = parseJUnitXml(await readFixture('hostile-names.xml'));
    const merged = mergeCases(report.cases);
    expect(merged.map((r) => r.suite)).toContain('__proto__');
    expect(({} as Record<string, unknown>)['constructor']).toBe(Object);
    expect(Object.prototype).not.toHaveProperty('polluted');
  });
});

describe('mergeCases', () => {
  it('marks a test that failed and then passed in the same run as flaky (retries as duplicates)', async () => {
    const report = parseJUnitXml(await readFixture('retried-duplicates.xml'));
    const merged = mergeCases(report.cases);
    expect(merged).toHaveLength(2);
    const retried = merged.find((r) => r.name === 'checkout › completes purchase');
    expect(retried).toMatchObject({ status: 'flaky', attempts: 2, durationMs: 5500 });
    expect(retried?.message).toBe('checkout.spec.ts:12:5 completes purchase');
  });

  it('keeps failed when every attempt failed and skipped when nothing ran', () => {
    const base = { suite: 's', durationMs: 1, attempts: 1 };
    const merged = mergeCases([
      { ...base, id: testKey('s', 'a'), name: 'a', status: 'failed', message: 'first' },
      { ...base, id: testKey('s', 'a'), name: 'a', status: 'failed', message: 'second' },
      { ...base, id: testKey('s', 'b'), name: 'b', status: 'skipped' },
      { ...base, id: testKey('s', 'c'), name: 'c', status: 'passed', message: 'ignored' },
    ]);
    expect(merged.map((r) => [r.name, r.status, r.attempts, r.message])).toEqual([
      ['a', 'failed', 2, 'first'],
      ['b', 'skipped', 1, undefined],
      ['c', 'passed', 1, undefined],
    ]);
  });

  it('treats a skipped duplicate of a passing test as passed', () => {
    const base = { suite: 's', durationMs: 1, attempts: 1, id: testKey('s', 'x'), name: 'x' };
    expect(
      mergeCases([
        { ...base, status: 'skipped' },
        { ...base, status: 'passed' },
      ])[0]?.status,
    ).toBe('passed');
  });
});

describe('helpers', () => {
  it.each([
    [undefined, 0],
    ['', 0],
    ['0.5', 500],
    ['1,5', 1500],
    ['1,234.5', 1_234_500],
    ['abc', 0],
    ['-3', 0],
    ['  2  ', 2000],
  ])('parseDuration(%j) = %d', (input, expected) => {
    expect(parseDuration(input)).toBe(expected);
  });

  it('decodes entities in one pass without double-decoding', () => {
    expect(decodeXmlEntities('a &amp;lt; b')).toBe('a &lt; b');
    expect(decodeXmlEntities('&#60;&#x3E;&quot;&apos;')).toBe('<>"\'');
    expect(decodeXmlEntities('&#xFFFFFFF; &unknown;')).toBe('&#xFFFFFFF; &unknown;');
    expect(decodeXmlEntities('no entities')).toBe('no entities');
  });
});
