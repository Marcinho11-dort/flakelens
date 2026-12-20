# Changelog

All notable changes to flakelens are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/). What counts as a breaking change is defined in
[docs/RELEASING.md](docs/RELEASING.md#versioning).

## [Unreleased]

## [0.1.0] - Unreleased

First release.

### Added

- `flakelens ingest` records the results of one test run, from one or more JUnit XML
  files, directories or globs, in a local JSON history file.
- `flakelens report` classifies every test as flaky, failing, suspect, stable or skipped,
  with the evidence for each verdict, a per-run timeline, flake and fail rates, and the
  slowest tests. Output as terminal text, Markdown, JSON (`schemaVersion: 1`) or a
  self-contained HTML page.
- `flakelens triage` labels each failure in a run as new, already failing, known flaky or
  recovered on retry, and gates CI with `--fail-on unexplained|any|never`.
- GitHub Actions job summary output (`--step-summary`).
- Matrix support with `--variant`: outcomes are only compared within a variant.
- Retry support for Maven Surefire `flakyFailure`/`flakyError`/`rerunFailure`/`rerunError`
  and for reports that list each attempt as a separate `<testcase>`.
- Commit, branch and job detection for GitHub Actions, GitLab CI, CircleCI, Buildkite,
  Azure Pipelines, Bitbucket Pipelines and Jenkins, with a git fallback.
- Optional `flakelens.config.json` with validation and suggestions for misspelled keys.
- Typed library API exposing the parser, history store, analysis, triage and renderers.
- Safety limits for untrusted reports: DTDs are rejected, file size is capped, and test
  names are escaped or stripped of control characters in every output format.

[Unreleased]: https://github.com/Marcinho11-dort/flakelens/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/Marcinho11-dort/flakelens/releases/tag/v0.1.0
