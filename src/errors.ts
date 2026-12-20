/**
 * Every error flakelens raises on purpose is a FlakelensError with a stable code and,
 * where possible, a hint that tells the user what to do next. Anything else reaching the
 * CLI's top level is a bug and is reported as such.
 */
export type ErrorCode =
  | 'E_USAGE'
  | 'E_CONFIG'
  | 'E_NO_INPUT'
  | 'E_READ'
  | 'E_TOO_LARGE'
  | 'E_UNSAFE_XML'
  | 'E_PARSE'
  | 'E_NOT_JUNIT'
  | 'E_HISTORY_CORRUPT'
  | 'E_HISTORY_VERSION'
  | 'E_HISTORY_WRITE'
  | 'E_DUPLICATE_RUN'
  | 'E_EXISTS'
  | 'E_OUTPUT';

export class FlakelensError extends Error {
  readonly code: ErrorCode;
  readonly hint: string | undefined;

  constructor(code: ErrorCode, message: string, options: { hint?: string; cause?: unknown } = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'FlakelensError';
    this.code = code;
    this.hint = options.hint;
  }
}

/** Process exit codes. Documented in the README; treat changes as breaking. */
export const ExitCode = {
  /** Command succeeded (for gates: nothing unexplained failed). */
  OK: 0,
  /** A gate failed: triage found unexplained failures, or report --fail-on-flaky matched. */
  GATE_FAILED: 1,
  /** Invalid command line or configuration. */
  USAGE: 2,
  /** Runtime error: unreadable input, corrupt history, I/O failure. */
  ERROR: 3,
} as const;

export type ExitCodeValue = (typeof ExitCode)[keyof typeof ExitCode];

export function isFlakelensError(value: unknown): value is FlakelensError {
  return value instanceof FlakelensError;
}

export function exitCodeFor(error: FlakelensError): ExitCodeValue {
  return error.code === 'E_USAGE' || error.code === 'E_CONFIG' ? ExitCode.USAGE : ExitCode.ERROR;
}
