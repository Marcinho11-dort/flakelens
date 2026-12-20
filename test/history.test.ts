import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FlakelensError } from '../src/errors.js';
import {
  addRun,
  deserializeHistory,
  emptyHistory,
  loadHistory,
  saveHistory,
  serializeHistory,
  type History,
} from '../src/history/store.js';
import { makeRun, result, tempDir } from './helpers.js';

async function expectRejects(promise: Promise<unknown>, code: string): Promise<FlakelensError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(FlakelensError);
    expect((error as FlakelensError).code).toBe(code);
    return error as FlakelensError;
  }
  throw new Error(`expected ${code}`);
}

function expectThrows(fn: () => unknown, code: string): void {
  expect(fn).toThrow(FlakelensError);
  try {
    fn();
  } catch (error) {
    expect((error as FlakelensError).code).toBe(code);
  }
}

describe('history store', () => {
  it('returns an empty history when the file does not exist', async () => {
    const dir = await tempDir();
    expect(await loadHistory(join(dir, 'missing.json'))).toEqual(emptyHistory());
  });

  it('round-trips runs, statuses, durations, files and failure messages', async () => {
    const dir = await tempDir();
    const path = join(dir, 'nested', 'dir', 'history.json');
    const run = makeRun(
      {},
      {
        id: 'r1',
        commit: 'abc',
        branch: 'main',
        variant: 'node-20',
        ci: 'github-actions',
        results: [
          result('a', 'passed', { durationMs: 12.6, file: 'a.test.ts' }),
          result('b', 'failed', { message: 'boom' }),
          result('c', 'flaky', { message: 'timeout' }),
          result('d', 'skipped'),
        ],
      },
    );
    await saveHistory(path, addRun(emptyHistory(), run));
    const loaded = await loadHistory(path);
    expect(loaded.runs).toHaveLength(1);
    const [stored] = loaded.runs;
    expect(stored).toMatchObject({
      id: 'r1',
      commit: 'abc',
      branch: 'main',
      variant: 'node-20',
      ci: 'github-actions',
    });
    expect(stored?.results.map((r) => [r.name, r.status, r.durationMs, r.file, r.message])).toEqual(
      [
        ['a', 'passed', 13, 'a.test.ts', undefined],
        ['b', 'failed', 10, undefined, 'boom'],
        ['c', 'flaky', 10, undefined, 'timeout'],
        ['d', 'skipped', 10, undefined, undefined],
      ],
    );
  });

  it('stores each test identity once and drops tests no longer referenced', () => {
    let history: History = emptyHistory();
    history = addRun(
      history,
      makeRun({ old: 'passed', shared: 'passed' }, { timestamp: '2026-01-01T00:00:00Z' }),
    );
    history = addRun(history, makeRun({ shared: 'failed' }, { timestamp: '2026-01-02T00:00:00Z' }));
    history = addRun(
      history,
      makeRun({ shared: 'passed', fresh: 'passed' }, { timestamp: '2026-01-03T00:00:00Z' }),
    );

    const all = JSON.parse(serializeHistory(history)) as { tests: unknown[]; runs: unknown[] };
    expect(all.tests).toHaveLength(3);

    const trimmed = JSON.parse(serializeHistory(history, 2)) as {
      tests: Array<[string, string]>;
      runs: unknown[];
    };
    expect(trimmed.runs).toHaveLength(2);
    expect(trimmed.tests.map((t) => t[1]).sort()).toEqual(['fresh', 'shared']);
  });

  it('keeps runs ordered by timestamp regardless of insertion order', () => {
    let history = emptyHistory();
    history = addRun(
      history,
      makeRun({ a: 'passed' }, { id: 'late', timestamp: '2026-03-01T00:00:00Z' }),
    );
    history = addRun(
      history,
      makeRun({ a: 'passed' }, { id: 'early', timestamp: '2026-01-01T00:00:00Z' }),
    );
    expect(history.runs.map((r) => r.id)).toEqual(['early', 'late']);
    expect(deserializeHistory(serializeHistory(history)).runs.map((r) => r.id)).toEqual([
      'early',
      'late',
    ]);
  });

  it('rejects duplicate run ids unless replace is set', () => {
    const history = addRun(emptyHistory(), makeRun({ a: 'passed' }, { id: 'same' }));
    expectThrows(
      () => addRun(history, makeRun({ a: 'failed' }, { id: 'same' })),
      'E_DUPLICATE_RUN',
    );
    const replaced = addRun(history, makeRun({ a: 'failed' }, { id: 'same' }), { replace: true });
    expect(replaced.runs).toHaveLength(1);
    expect(replaced.runs[0]?.results[0]?.status).toBe('failed');
  });

  it('writes atomically and leaves no temporary files behind', async () => {
    const dir = await tempDir();
    const path = join(dir, 'history.json');
    await saveHistory(path, addRun(emptyHistory(), makeRun({ a: 'passed' })));
    await saveHistory(path, addRun(await loadHistory(path), makeRun({ a: 'failed' })));
    expect(await readdir(dir)).toEqual(['history.json']);
    expect((await loadHistory(path)).runs).toHaveLength(2);
  });

  it('reports a write failure with a hint', async () => {
    const dir = await tempDir();
    const blocker = join(dir, 'file');
    await writeFile(blocker, 'not a directory');
    const error = await expectRejects(
      saveHistory(join(blocker, 'history.json'), emptyHistory()),
      'E_HISTORY_WRITE',
    );
    expect(error.hint).toMatch(/writable/);
  });

  describe('corrupt or foreign files', () => {
    const valid = (): Record<string, unknown> =>
      JSON.parse(
        serializeHistory(addRun(emptyHistory(), makeRun({ a: 'passed' }, { id: 'x' }))),
      ) as Record<string, unknown>;

    it.each([
      ['invalid JSON', '{nope'],
      ['another JSON document', '{"hello": "world"}'],
      ['a JSON array', '[]'],
      ['missing version', JSON.stringify({ ...valid(), version: undefined })],
      ['tests not an array', JSON.stringify({ ...valid(), tests: {} })],
      ['bad test entry', JSON.stringify({ ...valid(), tests: [[1, 2, 3]] })],
      ['result pointing at an unknown test', JSON.stringify({ ...valid(), tests: [] })],
      [
        'unknown status code',
        JSON.stringify({
          ...valid(),
          runs: [
            {
              id: 'x',
              timestamp: '2026-01-01T00:00:00Z',
              commit: null,
              branch: null,
              variant: 'default',
              ci: null,
              results: [[0, 'z', 1]],
            },
          ],
        }),
      ],
      [
        'run without id',
        JSON.stringify({
          ...valid(),
          runs: [{ timestamp: '2026-01-01T00:00:00Z', variant: 'default', results: [] }],
        }),
      ],
      [
        'run with an invalid timestamp',
        JSON.stringify({
          ...valid(),
          runs: [
            {
              id: 'x',
              timestamp: 'yesterday',
              commit: null,
              branch: null,
              variant: 'default',
              ci: null,
              results: [],
            },
          ],
        }),
      ],
    ])('rejects %s with E_HISTORY_CORRUPT', (_label, raw) => {
      expectThrows(() => deserializeHistory(raw), 'E_HISTORY_CORRUPT');
    });

    it('refuses files from a newer flakelens with upgrade advice', async () => {
      const dir = await tempDir();
      const path = join(dir, 'history.json');
      await writeFile(path, JSON.stringify({ ...valid(), version: 99 }));
      const error = await expectRejects(loadHistory(path), 'E_HISTORY_VERSION');
      expect(error.hint).toMatch(/Upgrade/);
    });

    it('gives recovery advice for corrupt files', async () => {
      const dir = await tempDir();
      const path = join(dir, 'history.json');
      await writeFile(path, '{"format":"flakelens-history","version":1,"tests":[],"runs":[');
      const error = await expectRejects(loadHistory(path), 'E_HISTORY_CORRUPT');
      expect(error.hint).toMatch(/delete it to start a fresh history/);
      expect(await readFile(path, 'utf8')).toContain('flakelens-history');
    });
  });
});
