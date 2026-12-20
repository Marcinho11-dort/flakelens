import { execFile } from 'node:child_process';
import { copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { fixture, tempDir } from './helpers.js';

const CLI = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const LIB = pathToFileURL(fileURLToPath(new URL('../dist/index.js', import.meta.url))).href;

interface Spawned {
  code: number;
  stdout: string;
  stderr: string;
}

/** Runs the built CLI in a child process, exactly as `npx flakelens` would. */
function run(args: string[], cwd: string, env: Record<string, string> = {}): Promise<Spawned> {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [CLI, ...args],
      {
        cwd,
        env: { ...process.env, NO_COLOR: '1', GITHUB_ACTIONS: '', CI: '', ...env },
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        const code = error && typeof error.code === 'number' ? error.code : 0;
        resolve({ code, stdout: String(stdout), stderr: String(stderr) });
      },
    );
  });
}

describe('built CLI (dist/cli.js)', () => {
  it('runs as a Node executable and prints its version', async () => {
    const res = await run(['--version'], process.cwd());
    expect(res.code).toBe(0);
    expect(res.stdout.trim()).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('completes the main journey: ingest → report → triage', async () => {
    const dir = await tempDir();
    await copyFile(fixture('surefire-flaky.xml'), join(dir, 'TEST-a.xml'));
    await copyFile(fixture('retried-duplicates.xml'), join(dir, 'playwright.xml'));

    const ingest = await run(['ingest', '*.xml', '--run-id', 'e2e-1', '--no-git'], dir);
    expect(ingest.stderr).toBe('');
    expect(ingest.code).toBe(0);
    expect(ingest.stdout).toContain('5 tests: 2 passed, 1 failed, 2 retried, 0 skipped');

    const report = await run(['report', '--format', 'json'], dir);
    expect(report.code).toBe(0);
    const json = JSON.parse(report.stdout) as {
      tests: Array<{ name: string; classification: string }>;
    };
    expect(
      json.tests
        .filter((t) => t.classification === 'flaky')
        .map((t) => t.name)
        .sort(),
    ).toEqual(['chargesCard', 'checkout › completes purchase']);

    const triage = await run(['triage', 'TEST-a.xml', '--no-git'], dir);
    expect(triage.code).toBe(1);
    expect(triage.stdout).toContain('NEW     com.example.PaymentServiceTest › refundsCard');
  });

  it('exits with the documented code for runtime errors', async () => {
    const dir = await tempDir();
    const res = await run(['ingest', 'missing.xml'], dir);
    expect(res.code).toBe(3);
    expect(res.stderr).toContain('error: No report found at "missing.xml".');
  });
});

describe('built library (dist/index.js)', () => {
  it('exposes the documented API', async () => {
    const lib = (await import(LIB)) as Record<string, unknown>;
    for (const name of [
      'parseJUnitXml',
      'mergeCases',
      'loadHistory',
      'saveHistory',
      'addRun',
      'analyzeHistory',
      'triageRun',
      'renderAnalysisHtml',
      'runCli',
    ]) {
      expect(typeof lib[name], name).toBe('function');
    }
  });
});
