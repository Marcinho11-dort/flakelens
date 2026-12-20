import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname, relative, resolve } from 'node:path';
import { loadConfig, type FlakelensConfig } from '../config.js';
import { FlakelensError } from '../errors.js';
import { createStyler, shouldUseColor, type Styler } from '../terminal.js';

export interface WritableLike {
  write(chunk: string): unknown;
  isTTY?: boolean;
}

/** Everything a command needs from the outside world, injectable for tests. */
export interface CliIo {
  stdout: WritableLike;
  stderr: WritableLike;
  env: Readonly<Record<string, string | undefined>>;
  cwd: string;
}

export interface CommandContext {
  io: CliIo;
  config: FlakelensConfig;
  configPath: string | null;
  /** Absolute history path after applying --history. */
  historyPath: string;
  /** Styler for stdout. */
  out: Styler;
  /** Styler for stderr. */
  err: Styler;
  quiet: boolean;
  warn(message: string): void;
  info(message: string): void;
}

export interface GlobalFlags {
  history?: string | undefined;
  config?: string | undefined;
  'no-color'?: boolean | undefined;
  quiet?: boolean | undefined;
}

export async function createContext(io: CliIo, flags: GlobalFlags): Promise<CommandContext> {
  const { config, path } = await loadConfig(io.cwd, io.env, flags.config);
  if (flags.history !== undefined) {
    if (flags.history.trim() === '')
      throw new FlakelensError('E_USAGE', '--history needs a file path.');
    config.history = flags.history;
  }
  const colorFlag = flags['no-color'] ? false : undefined;
  const out = createStyler(shouldUseColor(io.env, io.stdout.isTTY, colorFlag));
  const err = createStyler(shouldUseColor(io.env, io.stderr.isTTY, colorFlag));
  const quiet = Boolean(flags.quiet);
  return {
    io,
    config,
    configPath: path,
    historyPath: resolve(io.cwd, config.history),
    out,
    err,
    quiet,
    warn: (message) => io.stderr.write(`${err.yellow('warning:')} ${message}\n`),
    info: (message) => {
      if (!quiet) io.stderr.write(`${message}\n`);
    },
  };
}

/** Path relative to the working directory, for friendlier messages. */
export function displayPath(ctx: CommandContext, path: string): string {
  const rel = relative(ctx.io.cwd, path);
  return rel && !rel.startsWith('..') ? rel : path;
}

/** Writes command output to stdout (`-` or undefined) or to a file. */
export async function writeOutput(
  ctx: CommandContext,
  content: string,
  output: string | undefined,
): Promise<void> {
  if (output === undefined || output === '-') {
    ctx.io.stdout.write(content);
    return;
  }
  const target = resolve(ctx.io.cwd, output);
  try {
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, content, 'utf8');
  } catch (cause) {
    throw new FlakelensError('E_OUTPUT', `Could not write ${output}: ${(cause as Error).message}`, {
      cause,
    });
  }
  ctx.info(`Wrote ${displayPath(ctx, target)}`);
}

/** Appends Markdown to the GitHub Actions job summary when GITHUB_STEP_SUMMARY is set. */
export async function appendStepSummary(ctx: CommandContext, markdown: string): Promise<void> {
  const target = ctx.io.env['GITHUB_STEP_SUMMARY'];
  if (!target) {
    ctx.warn(
      '--step-summary was given but GITHUB_STEP_SUMMARY is not set (not running in GitHub Actions); skipped.',
    );
    return;
  }
  try {
    await appendFile(target, `${markdown}\n`, 'utf8');
  } catch (cause) {
    throw new FlakelensError(
      'E_OUTPUT',
      `Could not append to GITHUB_STEP_SUMMARY: ${(cause as Error).message}`,
      {
        cause,
      },
    );
  }
}

export function parsePositiveInt(value: string | undefined, flag: string): number | undefined {
  if (value === undefined) return undefined;
  const parsed = Number(value);
  if (!/^\d+$/.test(value.trim()) || !Number.isSafeInteger(parsed) || parsed < 1) {
    throw new FlakelensError('E_USAGE', `${flag} must be a positive whole number, got "${value}".`);
  }
  return parsed;
}

export function parseChoice<T extends string>(
  value: string | undefined,
  flag: string,
  choices: readonly T[],
): T | undefined {
  if (value === undefined) return undefined;
  if (!(choices as readonly string[]).includes(value)) {
    throw new FlakelensError(
      'E_USAGE',
      `${flag} must be one of: ${choices.join(', ')}. Got "${value}".`,
    );
  }
  return value as T;
}
