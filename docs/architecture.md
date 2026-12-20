# Architecture

This document describes how flakelens is built and why. It is meant for contributors and
for anyone evaluating whether flakelens's model of flakiness fits their project.

## Overview

```text
                ┌──────────────┐   ┌──────────────┐   ┌────────────┐
JUnit XML ─────▶│ parser/junit │──▶│  mergeCases  │──▶│    Run     │
(files, dirs,   └──────────────┘   └──────────────┘   └─────┬──────┘
 globs)          inputs.ts: resolve paths, size limit,      │ addRun
                 CI + git metadata                           ▼
                                                     ┌───────────────┐
                                                     │ history/store │◀──▶ history.json
                                                     └───────┬───────┘
                                                             │ selectRuns (window,
                                                             ▼ branch, variant)
                                                   ┌───────────────────┐
                                                   │ analysis/analyze  │ TestStats per test
                                                   └────┬─────────┬────┘
                                                        │         │
                                              report/*  ▼         ▼ analysis/triage
                                     text · markdown · json · html    verdict + exit code
```

| Layer                  | Files                                               | I/O?                              |
| ---------------------- | --------------------------------------------------- | --------------------------------- |
| Parsing                | `src/parser/junit.ts`                               | no                                |
| Storage                | `src/history/store.ts`                              | reads and writes the history file |
| Analysis               | `src/analysis/analyze.ts`, `src/analysis/triage.ts` | no                                |
| Rendering              | `src/report/*.ts`                                   | no                                |
| Inputs and environment | `src/inputs.ts`, `src/ci.ts`, `src/config.ts`       | file system, env, `git`           |
| CLI                    | `src/run.ts`, `src/commands/*.ts`, `src/cli.ts`     | via an injected `CliIo`           |

The pure layers are where the logic lives, and they are tested with plain data. The CLI
takes its stdout, stderr, environment and working directory as a parameter (`CliIo`),
so complete command journeys are tested in-process, and a small end-to-end suite runs
the built executable.

## Data model

- A **test** is identified by `(suite, name)`, from the JUnit `classname` (or the
  enclosing `<testsuite name>` when there is no classname) and `name`. The source file, if
  the report has one, is kept for display but is not part of the identity, because some
  reporters omit it or change it between versions.
- A **run** is one execution of a test suite: an id, a timestamp, the commit, branch,
  CI provider and **variant**, and one result per test.
- A **result** is `passed`, `failed`, `skipped` or `flaky` (failed at least once and then
  passed within the same run), with the total duration and the number of attempts.

### Parsing

`parseJUnitXml` accepts the common dialects: a `<testsuites>` root or a single
`<testsuite>`, nested suites (PHPUnit), `<failure>` and `<error>` with or without a
`message` attribute, `<skipped>`, durations with decimal commas, and Maven Surefire's
`flakyFailure`, `flakyError`, `rerunFailure` and `rerunError` elements.

`mergeCases` combines every case of a run, from one or many files, into one result per
test. When the same test appears more than once (some reporters write one `<testcase>`
per attempt), the outcomes are merged: any pass plus any failure means `flaky`.

## History file

The history is one JSON file, version 1:

```json
{
  "format": "flakelens-history",
  "version": 1,
  "tests": [["checkout", "applies discount", "src/checkout.test.ts"]],
  "runs": [
    {
      "id": "github-actions:1234567890-1-test",
      "timestamp": "2026-12-01T10:00:00.000Z",
      "commit": "3f9c2a1e8b7d…",
      "branch": "main",
      "variant": "default",
      "ci": "github-actions",
      "results": [[0, "f", 1520]],
      "messages": [[0, "AssertionError: expected 0.31 to be greater than 0.4"]]
    }
  ]
}
```

- Test identities are stored once in `tests` and referenced by index. Each result is a
  `[testIndex, status, durationMs]` tuple, with status `p`, `f`, `s` or `r` (flaky).
  Only the first line of failure messages is stored, truncated to 300 characters.
- On every write, runs are sorted by timestamp, the oldest are dropped beyond `maxRuns`
  (default 200), and tests that no longer appear in any run are removed.
- Writes go to a temporary file in the same directory, which is then renamed over the
  old file, so an interrupted write never leaves a half-written history.
- Loading validates every field. A file with a different `format` or a newer `version`
  is rejected with an explanation rather than misread.

## Classification

`analyzeHistory` looks at the most recent `window` runs (default 30), optionally filtered
by branch and variant. For each test, it computes the following. Skipped executions are
ignored in every rule.

1. **Flips**: within each variant, in time order, the number of times the outcome changed
   between failed and not failed.
2. **Fail streak**: the longest run of failures at the end of any variant's sequence.
3. **Same-commit conflicts**: groups of executions with the same commit and variant that
   contain both a failure and a pass.
4. **Flaky runs**: runs in which the test failed and then passed on retry.

Then, in order of precedence:

| Class     | Rule                                           |
| --------- | ---------------------------------------------- |
| `skipped` | No executions in the window                    |
| `failing` | Fail streak ≥ `failingStreak` (default 3)      |
| `flaky`   | At least one flaky run or same-commit conflict |
| `suspect` | Flips ≥ `suspectFlips` (default 3)             |
| `stable`  | Otherwise                                      |

`failing` comes before `flaky` on purpose: a test that has failed the last five runs is
broken now, whatever its past, and should be fixed rather than retried.

The **flake rate** is (flaky runs + failures inside same-commit conflicts) ÷ executions.
It measures how often the test produced evidence of non-determinism, not how often it
failed. The **fail rate** is failures ÷ executions.

Why compare only within a variant? A test that always fails on Windows and always
passes on Linux is not flaky; it has a platform bug. Mixing variants would make it look
like it flips on every run.

Why is flipping only "suspect"? Across different commits, a pass-fail-pass pattern can
be a bug introduced and fixed. Only the same code producing different outcomes is strong
evidence. flakelens reports flip-heavy tests so a human can look, but does not call them
flaky.

## Triage

`triageRun(current, analysis, failOn)` classifies each non-passing result of the run
being triaged. The analysis must not contain that run, so the CLI passes its id in
`excludeRunIds` and restricts the analysis to the run's variant.

| Category          | Rule                                                                  |
| ----------------- | --------------------------------------------------------------------- |
| `recovered`       | The result is `flaky`: it failed and then passed on retry in this run |
| `already-failing` | The test's class is `failing`                                         |
| `known-flaky`     | The test's class is `flaky` or `suspect`                              |
| `new-failure`     | Anything else: no history, or a history without flakiness evidence    |

The gate (`--fail-on`) fails for `new-failure` and `already-failing` items with
`unexplained` (the default), for any failure with `any`, and never with `never`. Treating
`already-failing` as unexplained is deliberate: a broken test should not become invisible
just because it was already broken yesterday.

## Design decisions

**A JSON file, not a database or a service.** It needs no native modules, works the same
on every OS, fits naturally in a CI cache or artifact, and is easy to inspect. The
benchmark (`scripts/benchmark.mjs`) shows 5,000 tests × 200 runs in a 13 MB file that
loads in about half a second. Test identities are interned on load so results share
strings, which reduced retained heap for that history from 219 MB to 92 MB. A SQLite
backend is a roadmap item for projects that outgrow this.

**JUnit XML as the only input.** Nearly every test framework can write it, so flakelens
needs no plugins and no framework-specific code. The cost is that flakelens only sees
what the reporter writes. Vitest, for example, does not record a failed attempt when a
retry passes (verified with Vitest 5.1), so retries in Vitest are invisible and flakelens
relies on cross-run evidence there.

**Reject DTDs outright.** Test reports never need a DOCTYPE. Rejecting it removes the
whole class of entity-expansion and external-entity attacks instead of relying on parser
settings alone.

**`fast-xml-parser` and `tinyglobby`.** Both are pure JavaScript with no dependencies of
their own, widely used and maintained. Glob expansion is done by flakelens itself so that
quoted globs behave the same in every shell, including PowerShell and cmd.exe.

**Explanations are part of the result.** Every classification carries the reasons that
produced it. A tool that tells people a test is flaky without saying why will not be
trusted, and should not be.

**Exit codes separate "your tests" from "your setup".** `1` means the gate decided the
run is not acceptable. `2` means flakelens was called incorrectly. `3` means it could not
do its job (missing reports, corrupt history). CI scripts can treat them differently.

**No network access.** flakelens never sends data anywhere. This keeps it usable in
restricted environments and makes its security story simple.

## Extending flakelens

- **A new JUnit dialect:** add a fixture to `test/fixtures/`, a test in
  `test/parser.test.ts`, and handle the difference in `parseCase` or `visitSuite`.
- **A new CI provider:** add detection to `detectCi` in `src/ci.ts`, with a test in
  `test/config-ci.test.ts`.
- **A new output format:** add a pure renderer in `src/report/`, export it from
  `src/index.ts`, and add it to `REPORT_FORMATS` in `src/commands/report.ts`.
