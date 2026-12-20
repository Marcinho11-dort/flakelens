import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { FlakelensError, ExitCode, type ExitCodeValue } from '../errors.js';
import { CONFIG_FILE_NAME, DEFAULT_CONFIG } from '../config.js';
import { displayPath, parseChoice, type CommandContext } from './shared.js';

export const INIT_FORMATS = ['json'] as const;

export interface InitFlags {
  format?: string | undefined;
  force?: boolean | undefined;
}

const CONFIG_TEMPLATE = JSON.stringify(DEFAULT_CONFIG, null, 2) + '\n';

export async function initCommand(ctx: CommandContext, flags: InitFlags): Promise<ExitCodeValue> {
  parseChoice(flags.format, '--format', INIT_FORMATS);
  const target = resolve(ctx.io.cwd, CONFIG_FILE_NAME);

  try {
    await writeFile(target, CONFIG_TEMPLATE, { flag: 'wx' });
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'EEXIST' && !flags.force) {
      throw new FlakelensError(
        'E_EXISTS',
        `${CONFIG_FILE_NAME} already exists at ${displayPath(ctx, target)}.`,
        {
          hint: 'Use --force to overwrite, or edit the existing file.',
        },
      );
    }
    throw new FlakelensError(
      'E_OUTPUT',
      `Could not write ${CONFIG_FILE_NAME}: ${(cause as Error).message}`,
      { cause },
    );
  }

  ctx.io.stdout.write(
    `Created ${displayPath(ctx, target)} with default settings.\n\n` +
      'Next steps:\n' +
      '  flakelens ingest "reports/**/*.xml"   # record a test run\n' +
      '  flakelens report                      # see what is flaky\n',
  );
  return ExitCode.OK;
}
