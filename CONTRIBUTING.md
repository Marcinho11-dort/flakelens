# Contributing to flakelens

Thanks for helping. flakelens is small on purpose, so the most valuable contributions are
often not code: a JUnit file from a framework we do not handle well, a misclassified test,
or a confusing message.

By taking part you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## Ways to help

- **Report a bug** with the bug report form. Attach an anonymised JUnit file if you can.
- **Share a report format.** Real output from a reporter (name and version) is better than
  a hand-written file. Replace hostnames, paths and names that you do not want public.
- **Improve the docs**, especially CI setup for providers other than GitHub Actions.
- **Pick an issue** labelled `good first issue` or `help wanted`, and say in the issue that
  you are working on it.
- **Propose a feature** with the feature request form before writing a large change, so
  we can agree on the approach first.

## Development setup

Requirements: Node.js 22.12 or newer and npm.

```bash
npm install
npm run verify
```

`npm run verify` runs everything CI runs: the Prettier check, ESLint, the TypeScript
type check, the build and the tests. It should pass before you open a pull request.

| Script                                      | What it does                                                                                        |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `npm run build`                             | Compile `src/` to `dist/`                                                                           |
| `npm test`                                  | Build, then run all tests once (Vitest)                                                             |
| `npm run test:watch`                        | Re-run tests on change                                                                              |
| `npm run test:coverage`                     | Tests with a coverage report in `coverage/`                                                         |
| `npm run lint` / `npm run typecheck`        | ESLint / `tsc --noEmit`                                                                             |
| `npm run format`                            | Format all files with Prettier                                                                      |
| `npm run demo`                              | Generate a sample history and reports in `demo-output/`                                             |
| `npm run site`                              | Preview the landing page in `site/` at http://127.0.0.1:4173 (deployed to GitHub Pages from `main`) |
| `node scripts/benchmark.mjs [tests] [runs]` | Measure parse, load and analysis time (after a build)                                               |

To try your local build on a real project:

```bash
npm run build
node /path/to/flakelens/dist/cli.js ingest "reports/**/*.xml"
```

## Project layout

```text
src/
  parser/junit.ts       JUnit XML to normalised test cases (pure)
  history/store.ts      history file format, load/save, run management
  analysis/analyze.ts   per-test statistics and classification (pure)
  analysis/triage.ts    classification of a single run's failures (pure)
  report/               text, markdown, json and html renderers (pure)
  commands/             one file per CLI command
  run.ts, cli.ts        argument parsing and the executable entry point
  inputs.ts, ci.ts, config.ts, terminal.ts, errors.ts, model.ts
test/                   Vitest tests and fixtures
scripts/                demo, benchmark, screenshots, site preview, clean
site/                   landing page (static HTML, real screenshots)
docs/                   research, architecture, release process and launch plan
DESIGN.md               colours, type and components for the report and site
```

[docs/architecture.md](docs/architecture.md) explains the design decisions.

## Coding guidelines

- **TypeScript strict mode, ESM only.** No `any`; prefer narrow types and `unknown` at
  boundaries.
- **Keep the core pure.** Parsing, analysis and rendering take data and return data. I/O
  lives in `commands/`, `inputs.ts` and `history/store.ts`.
- **Errors are for people.** Throw `FlakelensError` with a code, a message that says what
  went wrong and where, and a `hint` that says what to do about it.
- **Treat report contents as untrusted.** Escape for the output format, never build
  objects keyed by test names, and keep the XML safety checks. See [SECURITY.md](SECURITY.md).
- **Be conservative about dependencies.** A new runtime dependency needs a strong reason.
- **Do not claim what is not tested.** Docs and messages describe behaviour that a test
  or a documented manual check covers.

## Tests

- Every behaviour change comes with a test. Bug fixes start with a failing test.
- Parser changes need a fixture in `test/fixtures/`. Say in the test which tool and version
  produced it, or that it was written by hand from the tool's documentation.
- `test/cli.test.ts` runs the CLI in-process with injected I/O. `test/e2e.test.ts` runs the
  built executable and the built package entry point.
- Tests must pass on Linux, macOS and Windows: use `node:path` and do not assume `/` in
  displayed paths.

## Pull requests

1. Fork the repository and create a branch from `main`.
2. Make your change with tests and docs. Keep unrelated changes out of the pull request.
3. Add a line under `## [Unreleased]` in [CHANGELOG.md](CHANGELOG.md) for user-visible
   changes.
4. Run `npm run verify`.
5. Open the pull request and fill in the template.

Commit messages should describe the change in the imperative mood ("Add Buildkite
detection"). A maintainer will review it, may ask for changes, and squash-merges when it
is ready.

## Releases

Maintainers release from `main`. The process and versioning policy are in
[docs/RELEASING.md](docs/RELEASING.md).

## License

By contributing, you agree that your contributions are licensed under the
[MIT License](LICENSE).
