# Product discovery: why flakelens exists

_Research conducted December 2026. This document records the evidence behind the
product decision so that future maintainers can revisit it. No market-size figures are
invented here; where a claim comes from a third party it is linked._

## 1. Method

1. Brainstormed recurring developer pain points around CI, testing, dependency hygiene,
   configuration and documentation.
2. For each, searched for existing open-source and commercial tools and read their
   public documentation (package registries, GitHub READMEs, vendor docs).
3. Scored each opportunity on the criteria below (1 = poor, 5 = excellent for us).
4. Picked the opportunity with the best balance of pain, reach, feasibility and room
   for a differentiated, honest product.

Scoring criteria: **Severity** of the problem, **Reach** (how many developers hit it),
**Feasibility** of a high-quality MVP, **Competition** (5 = little direct competition),
**Differentiation** available, **MVP complexity** (5 = simple), **Adoption potential**.

## 2. Opportunities evaluated

| #   | Opportunity                                          | Sev. | Reach | Feas. | Comp. | Diff. | MVP | Adopt. | Total  |
| --- | ---------------------------------------------------- | :--: | :---: | :---: | :---: | :---: | :-: | :----: | :----: |
| 1   | Flaky-test detection & triage from JUnit XML history |  5   |   5   |   4   |   3   |   4   |  3  |   4    | **28** |
| 2   | `.env` / `.env.example` drift detection              |  3   |   5   |   5   |   1   |   1   |  5  |   2    |   22   |
| 3   | Human-readable lockfile diffs in pull requests       |  3   |   4   |   4   |   1   |   2   |  4  |   2    |   20   |
| 4   | Timing-based test sharding for any CI                |  4   |   3   |   3   |   3   |   3   |  3  |   3    |   22   |
| 5   | Executing code blocks in README/Markdown docs        |  3   |   3   |   3   |   2   |   2   |  3  |   2    |   18   |
| 6   | OpenAPI breaking-change detection                    |  4   |   3   |   3   |   1   |   1   |  2  |   2    |   16   |

### 1. Flaky tests (selected)

**Problem.** A flaky test passes and fails on the same code. Flakes erode trust in CI,
cause wasted reruns and hide real regressions. Google reported that almost 16% of its
tests showed some level of flakiness
([Google Testing Blog, 2016](https://testing.googleblog.com/2016/05/flaky-tests-at-google-and-how-we.html)),
and GitHub wrote about reducing flaky builds by 18x
([GitHub Blog](https://github.blog/engineering/reducing-flaky-builds-by-18x/)).
Academic work continues to study sources and mitigations
(for example _A Qualitative Study on the Sources, Impacts, and Mitigation Strategies of
Flaky Tests_, [arXiv:2112.04919](https://arxiv.org/abs/2112.04919)).

**Existing solutions (verified from public docs, Dec 2026).**

- _Hosted services_: Trunk Flaky Tests ingests JUnit XML through an uploader and runs
  detection on Trunk's platform ([docs](https://docs.trunk.io/flaky-tests/uploader));
  BuildPulse uploads reports from CI with account keys
  ([GitHub Marketplace](https://github.com/marketplace/actions/buildpulse)); Datadog,
  Mergify and Buildkite also offer hosted analytics. These require an account and send
  test data to a third party.
- _Rerun-based CLIs on npm_: `deflaky-cli` and `@smartesting/flaky-test-detector` detect
  flakiness by running the suite several times. That is useful locally but expensive in CI
  and blind to flakes that only appear under CI conditions.
- _Local history-based tools (Python)_: `flaktor` (SQLite history, HTML report, flip-rate
  scoring) and `flakestat` (NDJSON history, transitions on identical code,
  `--fail-on-flaky`) appeared on PyPI in September 2026; `flakewall` (score, quarantine,
  `guard`) is listed on PyPI. They validate the approach. They are distributed through
  PyPI and, from their public pages, none documents in-run retry parsing (for example
  Maven Surefire `flakyFailure`) or matrix-variant awareness.
- _Reporters_: `dorny/test-reporter` and `EnricoMi/publish-unit-test-result-action`
  render results in GitHub but are not flakiness trackers.

**Gap.** In our search we did not find an established, npm-distributed tool that keeps a
local history of JUnit results and explains _why_ a test is considered flaky, and that
can gate CI on failures that are **not** explained by known flakiness. JavaScript and
TypeScript projects (Jest, Vitest, Playwright, Mocha) are a large audience that already
has Node available in CI, so `npx flakelens` is zero-install for them; it works for any
language that emits JUnit XML (pytest, Go via gotestsum, JUnit/Surefire, PHPUnit, .NET).

### 2. `.env` drift

Crowded: `dotenv-linter` already has a compare command
([docs.rs](https://docs.rs/crate/dotenv-linter/3.3.0)); `sync-dotenv`, `dotenv-sync`,
`envsync` and `envcheck` cover syncing and checking. Little room to differentiate.

### 3. Lockfile diffs

Crowded: _NPM Lockfile Changes_ action, `e18e/action-dependency-diff` (npm, Yarn, pnpm,
bun), `lockwatch`, `lockdiff`, `composer-diff` for PHP. Low differentiation.

### 4. Timing-based sharding

Good pain, but language-specific open-source tools exist (Ruby `ci_split_tests`,
`junit_timing_splitter`; PHP `phpunit-parallel-job-balancer`; `pytest-balance`) and
CircleCI and Depot offer it as a managed feature. It needs a reliable history of test
durations, which is exactly what flakelens records, so it is on the flakelens roadmap
instead of being a separate product.

### 5. Executable docs

Covered per ecosystem by `pytest-codeblocks`, `mdoctest`, `txm`, `test-readme-md` and
`docci`.

### 6. OpenAPI breaking changes

`oasdiff` is mature and widely used. Not worth competing with.

## 3. Decision

Build **flakelens**: a local-first, framework-agnostic CLI and library that turns the
JUnit XML a test runner already writes into a history of test outcomes, then:

1. **Explains** flakiness with concrete evidence (retries inside a run, opposite
   outcomes on the same commit and environment, outcome flips over time).
2. **Triages** the current run's failures into _known flaky_, _already failing_ and
   _new_, with an exit code that CI can use as a gate.
3. **Reports** in text, Markdown (GitHub job summaries), JSON and a self-contained HTML
   page.

Differentiators we commit to and test: zero infrastructure (one JSON file), retry-aware
parsing, matrix-variant awareness, explainable classification, a triage gate, and npm
distribution with a typed library API.

What we deliberately do **not** claim: that competitors lack features we did not verify,
or any usage numbers.

## 4. Risks

- **Young competitors may converge** on the same features. Mitigation: focus on DX and
  correctness (variant awareness, retries) rather than feature count.
- **Test identity drift** (test names containing timestamps or random data) breaks
  history. Documented as a known limitation.
- **Ignoring known flaky failures can hide real regressions** in those tests. The gate is
  configurable and the docs explain the trade-off.
