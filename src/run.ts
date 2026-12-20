import { parseArgs, type ParseArgsConfig } from 'node:util';
import { ingestCommand } from './commands/ingest.js';
import { initCommand } from './commands/init.js';
import { reportCommand } from './commands/report.js';
import { createContext, type CliIo } from './commands/shared.js';
import { triageCommand } from './commands/triage.js';
import { closest, CONFIG_FILE_NAME } from './config.js';
import {
  ExitCode,
  FlakelensError,
  exitCodeFor,
  isFlakelensError,
  type ExitCodeValue,
} from './errors.js';
import { createStyler, shouldUseColor } from './terminal.js';
import { getVersion } from './version.js';

type Options = NonNullable<ParseArgsConfig['options']>;

const GLOBAL_OPTIONS: Options = {
  history: { type: 'string' },
  config: { type: 'string' },
  'no-color': { type: 'boolean' },
  quiet: { type: 'boolean', short: 'q' },
  help: { type: 'boolean', short: 'h' },
};

const RUN_SOURCE_OPTIONS: Options = {
  commit: { type: 'string' },
  branch: { type: 'string' },
  variant: { type: 'string' },
  'run-id': { type: 'string' },
  timestamp: { type: 'string' },
  'no-git': { type: 'boolean' },
  'skip-invalid': { type: 'boolean' },
};

const COMMANDS = {
  init: {
    summary: 'Create a starter flakelens.config.json',
    positionals: false,
    options: {
      format: { type: 'string', short: 'f' },
      force: { type: 'boolean' },
    } as Options,
    help: `Usage: flakelens init [options]

Create a starter ${CONFIG_FILE_NAME} in the current directory with default
settings. Edit it to change the history path, analysis window, flakiness
thresholds and the default triage gate.

Options:
  -f, --format <fmt>  json (default)
  --force             Overwrite an existing config file

Examples:
  flakelens init
  flakelens init --force`,
  },
  ingest: {
    summary: 'Record the results of a test run in the history',
    positionals: true,
    options: {
      ...RUN_SOURCE_OPTIONS,
      replace: { type: 'boolean' },
      'dry-run': { type: 'boolean' },
    } as Options,
    help: `Usage: flakelens ingest <reports...> [options]

Parse JUnit XML reports from one test run and append the run to the history file.
<reports> can be files, directories (searched for *.xml) or quoted globs.

Options:
  --variant <name>     Environment label for matrix builds, e.g. node-20 or windows.
                       Outcomes are only compared between runs of the same variant.
  --commit <sha>       Commit under test (default: from CI variables, then git)
  --branch <name>      Branch name (default: from CI variables, then git)
  --run-id <id>        Unique run id (default: derived from the CI job, else random)
  --timestamp <iso>    When the run happened (default: now)
  --replace            Overwrite a run with the same id instead of failing
  --skip-invalid       Warn about and skip unparsable reports instead of failing
  --no-git             Do not ask git for the commit and branch
  --dry-run            Parse and summarise without writing the history

Examples:
  flakelens ingest "reports/**/*.xml"
  flakelens ingest junit.xml --variant node-20`,
  },
  report: {
    summary: 'Show flaky, failing and slow tests from the history',
    positionals: false,
    options: {
      format: { type: 'string', short: 'f' },
      output: { type: 'string', short: 'o' },
      window: { type: 'string', short: 'w' },
      branch: { type: 'string' },
      variant: { type: 'string' },
      limit: { type: 'string' },
      'fail-on-flaky': { type: 'boolean' },
      'step-summary': { type: 'boolean' },
    } as Options,
    help: `Usage: flakelens report [options]

Analyse the most recent runs in the history and report flaky, failing,
suspect and slow tests.

Options:
  -f, --format <fmt>   text (default), markdown, json or html
  -o, --output <file>  Write to a file instead of stdout ("-" for stdout).
                       html defaults to report.html next to the history file.
  -w, --window <n>     Number of most recent runs to analyse (default 30)
  --branch <name>      Only analyse runs from this branch
  --variant <name>     Only analyse runs of this variant
  --limit <n>          Maximum rows per section
  --step-summary       Also append a Markdown report to the GitHub Actions job summary
  --fail-on-flaky      Exit with code 1 when any flaky test is found

Examples:
  flakelens report
  flakelens report --format html
  flakelens report --branch main --format markdown >> "$GITHUB_STEP_SUMMARY"`,
  },
  triage: {
    summary: 'Classify the failures of a run as flaky, already failing or new',
    positionals: true,
    options: {
      ...RUN_SOURCE_OPTIONS,
      'fail-on': { type: 'string' },
      format: { type: 'string', short: 'f' },
      output: { type: 'string', short: 'o' },
      window: { type: 'string', short: 'w' },
      limit: { type: 'string' },
      record: { type: 'boolean' },
      replace: { type: 'boolean' },
      'step-summary': { type: 'boolean' },
    } as Options,
    help: `Usage: flakelens triage <reports...> [options]

Compare the failures in the given reports with the history and explain each one:
  NEW      no flakiness or failure history: likely a real regression
  FAILING  it was already failing before this run
  FLAKY    the history shows this test is flaky
  RETRIED  it failed and then passed on retry within this run

Exit code 1 when the gate fails, 0 otherwise.

Options:
  --fail-on <mode>     unexplained (default): fail on any failure not explained by
                       known flakiness; any: fail on any failure; never: report only
  --record             Also record this run in the history (like ingest)
  --replace            With --record, overwrite a run with the same id
  -f, --format <fmt>   text (default), markdown or json
  -o, --output <file>  Write to a file instead of stdout
  -w, --window <n>     Number of past runs to compare against (default 30)
  --limit <n>          Maximum rows per section
  --step-summary       Also append a Markdown summary to the GitHub Actions job summary
  --variant, --commit, --branch, --run-id, --timestamp, --no-git, --skip-invalid
                       Same as for ingest

Examples:
  flakelens triage "reports/**/*.xml" --record --step-summary
  flakelens triage junit.xml --fail-on never --format json`,
  },
} as const;

type CommandName = keyof typeof COMMANDS;

function mainHelp(): string {
  const lines = Object.entries(COMMANDS).map(
    ([name, command]) => `  ${name.padEnd(9)}${command.summary}`,
  );
  return `flakelens ${getVersion()}: find, explain and triage flaky tests from JUnit XML.

Usage: flakelens <command> [options]

  Commands:
${lines.join('\n')}
  help      Show help for a command

Global options:
  --history <path>     History file (default .flakelens/history.json, env FLAKELENS_HISTORY)
  --config <path>      Config file (default flakelens.config.json if present)
  --no-color           Disable coloured output (NO_COLOR is also respected)
  -q, --quiet          Only print results and warnings
  -h, --help           Show help
  -v, --version        Show the version

Quick start:
  npx flakelens ingest "reports/**/*.xml"   # after each test run
  npx flakelens report                      # see what is flaky

Exit codes: 0 ok · 1 gate failed · 2 usage error · 3 runtime error
Docs: https://github.com/Marcinho11-dort/flakelens#readme
`;
}

/**
 * Runs the flakelens CLI and resolves to the process exit code. Never calls
 * process.exit and never throws, so it can be embedded and tested in-process.
 */
export async function runCli(argv: readonly string[], io: CliIo): Promise<ExitCodeValue> {
  const errStyle = createStyler(
    shouldUseColor(io.env, io.stderr.isTTY, argv.includes('--no-color') ? false : undefined),
  );
  try {
    return await dispatch([...argv], io);
  } catch (error) {
    if (isFlakelensError(error)) {
      io.stderr.write(`${errStyle.red('error:')} ${error.message}\n`);
      if (error.hint) io.stderr.write(`${errStyle.dim('hint:')} ${error.hint}\n`);
      if (io.env['FLAKELENS_DEBUG']) io.stderr.write(`${errStyle.dim(`(${error.code})`)}\n`);
      return exitCodeFor(error);
    }
    io.stderr.write(
      `${errStyle.red('error:')} flakelens hit an unexpected problem: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    if (io.env['FLAKELENS_DEBUG'] && error instanceof Error && error.stack)
      io.stderr.write(`${error.stack}\n`);
    else
      io.stderr.write(
        `${errStyle.dim('hint:')} Re-run with FLAKELENS_DEBUG=1 for details and please report it as a bug.\n`,
      );
    return ExitCode.ERROR;
  }
}

async function dispatch(argv: string[], io: CliIo): Promise<ExitCodeValue> {
  const first = argv[0];
  if (first === undefined || first === '--help' || first === '-h') {
    io.stdout.write(mainHelp());
    return first === undefined ? ExitCode.USAGE : ExitCode.OK;
  }
  if (first === '--version' || first === '-v') {
    io.stdout.write(`${getVersion()}\n`);
    return ExitCode.OK;
  }
  if (first === 'help') {
    const topic = argv[1];
    if (topic && isCommand(topic)) io.stdout.write(`${COMMANDS[topic].help}\n`);
    else io.stdout.write(mainHelp());
    return ExitCode.OK;
  }
  if (!isCommand(first)) {
    const suggestion = closest(first, Object.keys(COMMANDS));
    throw new FlakelensError('E_USAGE', `Unknown command "${first}".`, {
      hint: suggestion
        ? `Did you mean "flakelens ${suggestion}"?`
        : 'Run "flakelens --help" to see the available commands.',
    });
  }

  const command = COMMANDS[first];
  let parsed: { values: Record<string, string | boolean | undefined>; positionals: string[] };
  try {
    const result = parseArgs({
      args: argv.slice(1),
      options: { ...GLOBAL_OPTIONS, ...command.options },
      allowPositionals: true,
      strict: true,
    });
    parsed = {
      values: result.values as Record<string, string | boolean | undefined>,
      positionals: result.positionals,
    };
  } catch (error) {
    throw new FlakelensError(
      'E_USAGE',
      (error as Error).message.split('\n')[0] ?? 'Invalid arguments.',
      {
        hint: `Run "flakelens ${first} --help" to see the supported options.`,
      },
    );
  }

  if (parsed.values['help']) {
    io.stdout.write(`${command.help}\n`);
    return ExitCode.OK;
  }
  if (!command.positionals && parsed.positionals.length > 0) {
    throw new FlakelensError(
      'E_USAGE',
      `"flakelens ${first}" does not take file arguments (got "${parsed.positionals[0]}").`,
      {
        hint:
          first === 'report'
            ? 'Record reports with "flakelens ingest <files>" first, then run "flakelens report".'
            : undefined,
      },
    );
  }

  const values = parsed.values as Record<string, never>;
  const ctx = await createContext(io, values);
  switch (first) {
    case 'init':
      return initCommand(ctx, values);
    case 'ingest':
      return ingestCommand(ctx, parsed.positionals, values);
    case 'report':
      return reportCommand(ctx, values);
    case 'triage':
      return triageCommand(ctx, parsed.positionals, values);
  }
}

function isCommand(name: string): name is CommandName {
  return Object.hasOwn(COMMANDS, name);
}
