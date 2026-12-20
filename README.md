# flakelens

**Find, explain and triage flaky tests from the JUnit XML your test runner already writes.**

flakelens is a small, local-first CLI and TypeScript library. After each test run it
records the results in a single JSON file. From that history it tells you which tests
are flaky and _why_ it thinks so, which are simply broken, and whether the failures in the
run in front of you are known flakes or a real regression. No server, no account, and no
test data leaves your machine.

Website: [marcinho11-dort.github.io/flakelens](https://marcinho11-dort.github.io/flakelens/)

```bash
npx flakelens ingest "reports/**/*.xml"   # after every test run
npx flakelens report                      # what is flaky, failing or slow?
npx flakelens triage "reports/**/*.xml"   # are these failures real?
```

![flakelens triage output: one new failure, one already failing, one flaky, one recovered on retry](site/assets/terminal-triage.png)

---

## Contents

- [Why](#why)
- [Features](#features)
- [Installation](#installation)
- [Quick start](#quick-start)
- [Produce JUnit XML](#produce-junit-xml)
- [Use it in CI](#use-it-in-ci)
- [How flakiness is detected](#how-flakiness-is-detected)
- [Commands](#commands)
- [Configuration](#configuration)
- [Library API](#library-api)
- [Architecture](#architecture)
- [Supported platforms](#supported-platforms)
- [Performance](#performance)
- [Troubleshooting](#troubleshooting)
- [Known limitations](#known-limitations)
- [Roadmap](#roadmap)
- [Contributing](#contributing) · [Security](#security) · [License](#license)

## Why

A flaky test passes and fails on the same code. Each flake costs a rerun, a context switch
and a little trust in CI, until "just re-run it" becomes the reflex and real regressions
slip through. Google has reported that almost 16% of its tests showed some flakiness
([Google Testing Blog](https://testing.googleblog.com/2016/05/flaky-tests-at-google-and-how-we.html)).

The usual options are a hosted service (which needs an account and your test data) or
rerunning the suite many times (which is slow and misses flakes that only appear in CI).
flakelens takes a third route: it learns from the runs you are already doing.

- **Problem:** you cannot tell at a glance whether a red build is your fault, a known flake
  or a test that has been broken on `main` for a week.
- **Solution:** keep a lightweight history of every run's JUnit results and answer that
  question with evidence, in the terminal, in a GitHub job summary, as JSON or as an HTML
  page.

## Features

- **Works with any test framework** that writes JUnit XML: Vitest, Jest, Playwright,
  Mocha, pytest, Go (gotestsum), JUnit/Maven/Gradle, PHPUnit, .NET, RSpec and more.
- **Explainable classification.** Every flaky verdict comes with its evidence, for example
  _"Passed on retry in 6 runs"_ or _"Both passed and failed on the same commit (2 commits)"_.
- **Triage gate for CI.** `flakelens triage` labels each failure as **new**, **already
  failing**, **known flaky** or **recovered on retry**, and exits non-zero only for
  failures flakiness does not explain (configurable).
- **Retry-aware.** Understands Maven Surefire's `flakyFailure`/`rerunFailure` elements and
  reports that list each attempt as a separate `<testcase>`.
- **Matrix-aware.** Tag runs with `--variant` (for example `node-20`, `windows`) and an
  OS-specific failure is never mistaken for flakiness.
- **Four output formats:** coloured terminal text, GitHub-flavoured Markdown (job
  summaries, PR comments), versioned JSON, and a self-contained HTML report.
- **Zero infrastructure.** One JSON file you can cache in CI, commit, or throw away.
- **Safe by default.** Rejects XML with DTDs (no entity expansion or XXE), caps report
  size, escapes every test name in HTML and Markdown, and strips terminal escape codes.
- **Typed library API.** Everything the CLI does is available from `import 'flakelens'`.
- **Two runtime dependencies** (`fast-xml-parser`, `tinyglobby`).

![HTML report with flaky, failing and slowest tests and a per-run timeline](site/assets/html-report.png)

## Installation

flakelens needs **Node.js 22 or newer**. Your tests can be written in any language.

```bash
# Run without installing
npx flakelens --help

# Or add it to a JavaScript/TypeScript project
npm install --save-dev flakelens
```

For projects in other languages, `npx flakelens` works anywhere Node.js is installed.
GitHub-hosted runners include Node.js. With container-based CI, use an image that has it
or add a Node.js setup step.

## Quick start

**1. Make your test runner write JUnit XML** (see [Produce JUnit XML](#produce-junit-xml)),
for example:

```bash
npx vitest run --reporter=default --reporter=junit --outputFile=reports/junit.xml
```

**2. Record the run:**

```bash
npx flakelens ingest reports/junit.xml
```

```text
✓ Recorded run 2a935009-923a-4c3b-b969-48e809dc216d (branch main, commit 3f9c2a1)
  4 tests: 2 passed, 1 failed, 0 retried, 1 skipped
  History: 1 run in .flakelens/history.json
```

flakelens picks up the commit and branch from CI environment variables or your git
checkout. History is stored in `.flakelens/history.json`.

**3. After a few runs, see what is flaky:**

```bash
npx flakelens report                 # terminal
npx flakelens report --format html   # writes .flakelens/report.html
```

![Terminal report listing flaky, failing and suspect tests with evidence and timelines](site/assets/terminal-report.png)

The timeline under each test shows its recent runs, oldest to newest: `.` passed, `F`
failed, `R` failed then passed on retry, `s` skipped.

**4. When a build goes red, triage it:**

```bash
npx flakelens triage reports/junit.xml
```

Exit code `0` means every failure is explained by known flakiness; `1` means at least one
failure is new or the test was already broken. Add `--record` to also store the run.

> To try it without your own project, run `npm install` and `npm run demo` in a clone of
> this repository. It builds a 30-run sample history in `demo-output/` with the real CLI.

## Produce JUnit XML

| Framework      | How to write `reports/junit.xml`                                                                                             |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| **Vitest**     | `vitest run --reporter=default --reporter=junit --outputFile=reports/junit.xml`                                              |
| **Jest**       | `npm i -D jest-junit`, then `JEST_JUNIT_OUTPUT_DIR=reports jest --reporters=default --reporters=jest-junit`                  |
| **Playwright** | in `playwright.config.ts`: `reporter: [['list'], ['junit', { outputFile: 'reports/junit.xml' }]]`                            |
| **Mocha**      | `npm i -D mocha-junit-reporter`, then `mocha --reporter mocha-junit-reporter --reporter-options mochaFile=reports/junit.xml` |
| **pytest**     | `pytest --junitxml=reports/junit.xml`                                                                                        |
| **Go**         | `gotestsum --junitfile reports/junit.xml`                                                                                    |
| **Maven**      | Surefire writes `target/surefire-reports/TEST-*.xml` by default                                                              |
| **Gradle**     | writes `build/test-results/test/*.xml` by default                                                                            |
| **.NET**       | add `JunitXml.TestLogger`, then `dotnet test --logger "junit;LogFilePath=reports/junit.xml"`                                 |
| **PHPUnit**    | `phpunit --log-junit reports/junit.xml`                                                                                      |
| **RSpec**      | add `rspec_junit_formatter`, then `rspec --format RspecJunitFormatter --out reports/junit.xml`                               |

Pass several files, a directory or a quoted glob to record them as **one run**, for
example all shards of a parallel test job: `flakelens ingest "reports/**/*.xml"`.

## Use it in CI

The history file has to survive between CI runs. In GitHub Actions the cache action does
this; on other providers use their cache or artifact feature.

### GitHub Actions: explain failures in the job summary (safe to adopt)

The test step stays your gate. flakelens records every run and writes a triage table to
the job summary.

```yaml
- uses: actions/cache/restore@v4
  with:
    path: .flakelens
    key: flakelens-${{ github.run_id }}-${{ github.run_attempt }}
    restore-keys: flakelens-

- run: npm test # writes reports/junit.xml

- name: Triage test results
  if: ${{ !cancelled() && hashFiles('reports/**/*.xml') != '' }}
  run: npx flakelens triage "reports/**/*.xml" --record --step-summary --fail-on never

- uses: actions/cache/save@v4
  if: ${{ !cancelled() }}
  with:
    path: .flakelens
    key: flakelens-${{ github.run_id }}-${{ github.run_attempt }}
```

### GitHub Actions: let flakelens be the gate

Allow the test step to fail, and let `triage` decide. The job fails only for new or
already-broken failures, or if the reports are missing.

```yaml
- run: npm test
  continue-on-error: true

- name: Fail only on unexplained failures
  run: npx flakelens triage "reports/**/*.xml" --record --step-summary
```

A complete workflow is in [examples/github-actions.yml](examples/github-actions.yml), and a
GitLab CI version in [examples/gitlab-ci.yml](examples/gitlab-ci.yml).

**Tips**

- GitHub caches are scoped by branch: pull requests can read the default branch's
  history, but their own runs do not change it.
- Re-running failed jobs on the same commit gives flakelens its strongest evidence
  (opposite outcomes on identical code).
- In a build matrix, give each leg a `--variant` such as `--variant ${{ matrix.os }}`.

> **Trade-off.** Letting known-flaky failures pass keeps CI green but can hide a real
> regression in a flaky test. Start with `--fail-on never` (observe), and fix or
> quarantine the tests flakelens reports.

## How flakiness is detected

flakelens looks at the most recent runs (default 30) and classifies every test:

| Class       | Meaning                            | Evidence                                                                                                           |
| ----------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| **flaky**   | Strong evidence of non-determinism | Failed and then passed **within one run** (retry), or **passed and failed on the same commit** in the same variant |
| **failing** | Currently broken                   | Failed the last N executions in a row (default 3) in some variant                                                  |
| **suspect** | Weak evidence                      | Outcome flipped at least N times (default 3) within a variant, without same-commit evidence                        |
| **stable**  | No flakiness evidence              | May still have failed occasionally; flakelens says so                                                              |
| **skipped** | Never executed in the window       |                                                                                                                    |

The **flake rate** is the share of executions that carry flakiness evidence. The **fail
rate** is the share that failed. Outcomes are only compared between runs of the same
**variant**.

**Triage** classifies each non-passing test in a new run:

| Label     | Meaning                                                                                           | Fails the default gate? |
| --------- | ------------------------------------------------------------------------------------------------- | ----------------------- |
| `NEW`     | Not explained by history: no flakiness evidence and not already failing. Likely a real regression | yes                     |
| `FAILING` | Already failing before this run (the last N runs, default 3)                                      | yes                     |
| `FLAKY`   | History shows the test is flaky or suspect                                                        | no                      |
| `RETRIED` | Failed, then passed on retry within this run                                                      | no                      |

## Commands

```text
flakelens ingest <reports...>   Record a test run in the history
flakelens report                Show flaky, failing and slow tests
flakelens triage <reports...>   Classify a run's failures and gate CI
flakelens help [command]        Show help
```

`<reports...>` can be files, directories (searched recursively for `*.xml`) or **quoted**
globs. flakelens expands globs itself, so they work the same in bash, zsh, PowerShell and
cmd.exe.

### `ingest`

| Option                               | Description                                                    |
| ------------------------------------ | -------------------------------------------------------------- |
| `--variant <name>`                   | Environment label for matrix builds. Default `default`.        |
| `--commit <sha>` / `--branch <name>` | Override what CI variables or git report.                      |
| `--run-id <id>`                      | Unique id. Default: derived from the CI job, otherwise random. |
| `--timestamp <iso>`                  | When the run happened. Default: now.                           |
| `--replace`                          | Overwrite a run with the same id instead of failing.           |
| `--skip-invalid`                     | Warn about and skip unparsable reports instead of failing.     |
| `--no-git`                           | Do not ask git for the commit and branch.                      |
| `--dry-run`                          | Parse and summarise without writing.                           |

### `report`

| Option                                 | Description                                                                           |
| -------------------------------------- | ------------------------------------------------------------------------------------- |
| `-f, --format <fmt>`                   | `text` (default), `markdown`, `json` or `html`                                        |
| `-o, --output <file>`                  | Write to a file (`-` for stdout). HTML defaults to `report.html` next to the history. |
| `-w, --window <n>`                     | Number of recent runs to analyse (default 30)                                         |
| `--branch <name>` / `--variant <name>` | Only analyse matching runs                                                            |
| `--limit <n>`                          | Maximum rows per section                                                              |
| `--step-summary`                       | Also append Markdown to the GitHub Actions job summary                                |
| `--fail-on-flaky`                      | Exit 1 if any flaky test is found (useful for a nightly health check)                 |

### `triage`

| Option                                                                                       | Description                                            |
| -------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| `--fail-on <mode>`                                                                           | `unexplained` (default), `any` or `never`              |
| `--record` / `--replace`                                                                     | Also record the run in the history                     |
| `-f, --format <fmt>`                                                                         | `text` (default), `markdown` or `json`                 |
| `-o, --output <file>`                                                                        | Write to a file instead of stdout                      |
| `-w, --window <n>`                                                                           | Number of past runs to compare against (default 30)    |
| `--step-summary`                                                                             | Also append Markdown to the GitHub Actions job summary |
| `--variant`, `--commit`, `--branch`, `--run-id`, `--timestamp`, `--no-git`, `--skip-invalid` | As for `ingest`                                        |

Triage compares against runs of the **same variant** and ignores a run with the same id,
so it is safe to `ingest` first and `triage` afterwards.

### Global options

| Option             | Description                                                              |
| ------------------ | ------------------------------------------------------------------------ |
| `--history <path>` | History file. Default `.flakelens/history.json`, or `FLAKELENS_HISTORY`. |
| `--config <path>`  | Config file. Default `flakelens.config.json` if it exists.               |
| `--no-color`       | Disable colour (`NO_COLOR` and `FORCE_COLOR` are also respected).        |
| `-q, --quiet`      | Print only results and warnings.                                         |

### Exit codes

| Code | Meaning                                                                                   |
| ---- | ----------------------------------------------------------------------------------------- |
| `0`  | Success. For gates: nothing unexplained failed.                                           |
| `1`  | A gate failed (`triage` found unexplained failures, or `report --fail-on-flaky` matched). |
| `2`  | Invalid command line or configuration.                                                    |
| `3`  | Runtime error: missing or invalid reports, corrupt history, I/O failure.                  |

## Configuration

Configuration is optional. Put a `flakelens.config.json` in the directory you run
flakelens from. Every key is optional, and unknown keys are rejected with a suggestion.

```json
{
  "history": ".flakelens/history.json",
  "maxRuns": 200,
  "window": 30,
  "suspectFlips": 3,
  "failingStreak": 3,
  "maxFileSizeMb": 50,
  "failOn": "unexplained"
}
```

| Key             | Default                   | Description                                                             |
| --------------- | ------------------------- | ----------------------------------------------------------------------- |
| `history`       | `.flakelens/history.json` | History file path, relative to the working directory                    |
| `maxRuns`       | `200`                     | Runs kept in the history; older runs are dropped on write               |
| `window`        | `30`                      | Runs analysed by `report` and `triage`                                  |
| `suspectFlips`  | `3`                       | Outcome flips (without same-commit evidence) that make a test `suspect` |
| `failingStreak` | `3`                       | Consecutive trailing failures that make a test `failing`                |
| `maxFileSizeMb` | `50`                      | Largest report file accepted                                            |
| `failOn`        | `unexplained`             | Default triage gate: `unexplained`, `any` or `never`                    |

Precedence, highest first: command-line flags, the `FLAKELENS_HISTORY` environment
variable, the config file, then the defaults.

flakelens reads these CI variables to find the commit, branch and job: GitHub Actions,
GitLab CI, CircleCI, Buildkite, Azure Pipelines, Bitbucket Pipelines and Jenkins. Outside
CI it asks `git`.

## Library API

```ts
import { readFile } from 'node:fs/promises';
import {
  addRun,
  analyzeHistory,
  loadHistory,
  mergeCases,
  parseJUnitXml,
  saveHistory,
  triageRun,
} from 'flakelens';

const report = parseJUnitXml(await readFile('reports/junit.xml', 'utf8'), { source: 'junit.xml' });
const run = {
  id: 'local-42',
  timestamp: new Date().toISOString(),
  commit: null,
  branch: null,
  variant: 'default',
  ci: null,
  results: mergeCases(report.cases),
};

const history = await loadHistory('.flakelens/history.json');
const triage = triageRun(run.results, analyzeHistory(history), 'unexplained');
console.log(triage.verdict); // for example "1 failure: 1 new."

await saveHistory('.flakelens/history.json', addRun(history, run));
process.exitCode = triage.gateFailed ? 1 : 0;
```

| Function                                                              | Purpose                                                                                                                   |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `parseJUnitXml(xml, { source? })`                                     | Parse one JUnit document into test cases. Throws `FlakelensError` on invalid input.                                       |
| `mergeCases(cases)`                                                   | Merge cases from one or more files into one result per test (retries become `flaky`).                                     |
| `loadHistory(path)` / `saveHistory(path, history, maxRuns?)`          | Read or atomically write a history file.                                                                                  |
| `addRun(history, run, { replace? })`                                  | Add a run immutably; rejects duplicate ids.                                                                               |
| `analyzeHistory(history, options?)`                                   | Per-test statistics and classification (`window`, `branch`, `variant`, `suspectFlips`, `failingStreak`, `excludeRunIds`). |
| `triageRun(results, analysis, failOn?)`                               | Classify the failures of a run and decide the gate.                                                                       |
| `renderAnalysisText` / `Markdown` / `Html` / `Json`                   | Render an analysis.                                                                                                       |
| `renderTriageText` / `Markdown` / `Json`                              | Render a triage result.                                                                                                   |
| `resolveReportPaths`, `readReports`, `resolveRunMetadata`, `buildRun` | The CLI's input pipeline.                                                                                                 |
| `detectCi(env)`, `detectGit(cwd)`                                     | CI and git metadata detection.                                                                                            |
| `runCli(argv, io)`                                                    | Run the CLI in-process; resolves to the exit code.                                                                        |

All types (`Analysis`, `TestStats`, `TriageResult`, `Run`, `TestResult` and more) are
exported. The JSON output (`report --format json`) has a `schemaVersion` field. Breaking
changes to it are made only in a new major version.

## Architecture

```text
JUnit XML files ─▶ parser/junit ─▶ mergeCases ─▶ Run ─▶ history/store (JSON file)
                                                   │
                                     analysis/analyze ◀─┘
                                     │            │
                               report/*      analysis/triage ─▶ exit code
                     (text, markdown, json, html)
```

- **`src/parser`** turns JUnit dialects into normalised test cases. It is pure and has no I/O.
- **`src/history`** is a versioned, compact file format: test identities stored once, runs
  as `[testIndex, status, durationMs]` tuples, atomic writes.
- **`src/analysis`** holds pure functions: classification, statistics and triage.
- **`src/report`** holds pure renderers for each output format.
- **`src/commands`** and **`src/run.ts`** are a thin CLI layer with injected I/O, so the
  whole CLI is tested in-process.

Design decisions and their reasons are recorded in
[docs/architecture.md](docs/architecture.md).

## Supported platforms

- **Node.js** 22 or newer (Node 20 reached end of life in April 2026). The CI workflow
  tests Node 22, 24 and 26. Development and the measurements below used Node 26.
- **Operating systems:** Linux, macOS and Windows. The CI workflow runs on all three;
  the full test suite has been run locally on Windows 11.
- **Report formats:** JUnit XML as written by the reporters listed above. flakelens is
  tested against real Vitest 5 output and against fixtures modelled on the documented
  formats of jest-junit, pytest, gotestsum, Maven Surefire and PHPUnit.

## Performance

Measured with `node scripts/benchmark.mjs` on a Windows 11 desktop with Node 26, for a
suite of **5,000 tests** with a history of **200 runs**:

| Operation                                  | Time    |
| ------------------------------------------ | ------- |
| Parse one 5,000-test report (0.37 MB)      | ~130 ms |
| Load and validate the history (13 MB file) | ~0.45 s |
| Analyse the default 30-run window          | ~0.2 s  |

Loading that history retains about 92 MB of heap. Run the benchmark on your own hardware
with `npm run build && node scripts/benchmark.mjs <tests> <runs>`.

## Troubleshooting

**`No report found at "reports/*.xml"`.** Run your tests first, check the output path,
and quote globs so flakelens expands them itself.

**`expected a JUnit report ... found <something>`.** The file is XML but not a test report.
Point flakelens at the JUnit output only, not at every `*.xml` in the repository.

**`invalid XML ... The file may be truncated`.** The test process probably crashed while
writing the report. Fix the crash, or pass `--skip-invalid` to record the other files.

**`A run with id "..." is already recorded`.** The same CI job was ingested twice. In a
matrix, give each leg its own `--variant`. Otherwise use `--run-id` or `--replace`.

**Every failure is `NEW`.** There is no history yet, or the history is not restored in CI.
Check that your cache step restores `.flakelens/`, and that test names are stable between
runs (no timestamps or random values in names).

**Nothing is ever classified as flaky.** Flakiness needs evidence. Make sure commits are
detected (look for `commit` in `ingest`'s output, or pass `--commit`). Re-running failed
jobs on the same commit, or enabling retries in a framework that records them, provides
the strongest signal.

**Stale reports.** If old report files from a previous run are still on disk, they are
ingested again. Clean the report directory before running tests.

**Debugging.** Set `FLAKELENS_DEBUG=1` to print error codes and stack traces.

## Known limitations

- **Test identity is `classname` + `name`.** Renaming a test starts a new history for it,
  and names containing timestamps or random data are never matched across runs.
- **Vitest does not record a retry that passed.** Its JUnit output for a test that failed
  and then passed on retry looks exactly like a pass (verified with Vitest 5.1), so
  flakelens relies on cross-run evidence for Vitest suites.
- **A test run in several configurations within one report** (for example the same file
  in two Playwright projects) is merged into one result. If outcomes differ, the test is
  marked flaky. Ingest each configuration separately with `--variant`.
- **One writer at a time.** Parallel CI jobs should not write the same history file
  concurrently. Ingest their reports in a single follow-up job.
- **Single-file history.** It suits suites up to tens of thousands of tests. A database
  backend is on the roadmap if larger projects need it.

## Roadmap

- `flakelens quarantine`: generate skip lists for Jest, Vitest, pytest and Playwright
  from the flaky set.
- Duration-based test sharding from recorded timings (`flakelens shard 2/4`).
- Slowdown detection (a test that became significantly slower than its baseline).
- `flakelens merge` to combine histories from parallel jobs.
- A first-party GitHub Action wrapping cache restore, triage and summary.
- Optional SQLite backend for very large monorepos.

Ideas and votes are welcome in the issue tracker.

## Contributing

Contributions are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for setup, coding
standards and the pull request process. In short:

```bash
npm install
npm run verify   # format check, lint, typecheck, build, tests
```

A bug report with an anonymised JUnit file is one of the most useful contributions.
Please follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## Security

flakelens treats every report as untrusted input. To report a vulnerability privately,
see [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
