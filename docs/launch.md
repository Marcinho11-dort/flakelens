# Launch plan

How to introduce flakelens to the people it can help, without spam and without
overstating what it does. Nothing here has been posted. Each post goes out only when the
maintainer decides to, from their own account, after the steps in
[RELEASING.md](RELEASING.md#before-the-first-public-release) are done.

## Positioning

**For** developers and CI maintainers whose builds go red for reasons nobody trusts,
**flakelens** is a local-first command-line tool that **turns the JUnit XML their test
runner already writes into a history**, and from it explains which tests are flaky,
which are broken, and whether a failing run is a regression. **Unlike** hosted flaky-test
services, it needs no account and sends no data anywhere. **Unlike** rerun-based tools,
it learns from runs that already happen instead of running the suite again.

Three things to say every time:

1. It explains its verdicts ("passed on retry in 6 runs", "passed and failed on the same
   commit"), so people can check it rather than trust it.
2. It works with any test framework that writes JUnit XML, in any language.
3. It is one JSON file and one command. Nothing to host.

Things never to say: market statistics we have not sourced, that competitors lack
features (unless verified and linked), user numbers, or testimonials we do not have.

## Descriptions

**One line (repository description, npm):**

> Find, explain and triage flaky tests from the JUnit XML your test runner already
> writes. Local-first CLI: no server, no account.

**Short (about 50 words):**

> flakelens keeps a history of your test runs from the JUnit XML your test runner already
> writes. It classifies each test as flaky, failing, suspect or stable, shows the
> evidence for every verdict, and can gate CI so builds fail only for failures flakiness
> does not explain. Open source, local-first, works with any framework.

**Long (about 150 words):**

> Flaky tests make "just re-run it" a reflex, and real regressions slip through with the
> noise. flakelens is a small open-source CLI that learns from the runs you already do.
> After each test run, `flakelens ingest` records the JUnit XML results in a single JSON
> file you can cache in CI. `flakelens report` lists flaky, failing, suspect and slow
> tests with the evidence for each verdict and a per-run timeline, as terminal text,
> Markdown, JSON or a self-contained HTML page. `flakelens triage` labels each failure in a
> new run as new, already failing, known flaky or recovered on retry, and exits non-zero
> only for failures history does not explain. It understands Maven Surefire's retry
> elements, separates matrix variants, and treats every report as untrusted input. No
> server, no account, no telemetry. MIT licensed, Node.js 22 or newer, typed library API
> included.

## Sequence

| When     | What                                                                                                                                       | Why                                                              |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------- |
| Week 0   | Publish v0.1.0 to npm and GitHub. Run flakelens on 2–3 real open-source projects locally (without posting about them) and fix what breaks. | Real-world reports will expose dialect gaps before strangers do. |
| Week 1   | Show HN post and one Dev.to article.                                                                                                       | Both reward a clear technical story.                             |
| Week 1–2 | One post each in two or three relevant subreddits, spaced out.                                                                             | Different audiences; avoid looking like a campaign.              |
| Week 2–4 | Answer every issue and comment. Ship 0.1.x fixes quickly.                                                                                  | Early responsiveness matters more than reach.                    |
| Later    | Product Hunt only once there is a GitHub Action and at least one external contributor.                                                     | PH audiences expect polish and a visual product.                 |

## Communities

Post only where self-promotion is allowed, read each community's rules first, and
disclose that you are the author. One post per community; no cross-posting the same text.

| Community                                    | Fit                                            | Notes                                                                                     |
| -------------------------------------------- | ---------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Hacker News (Show HN)                        | Developers who like local-first, small tools   | Follow the Show HN guidelines; be there to answer for the first hours.                    |
| r/node, r/javascript                         | JavaScript and TypeScript users                | Check each subreddit's self-promotion rules; some limit them to specific days or threads. |
| r/devops, r/cicd                             | CI maintainers                                 | Lead with the CI gate and the GitHub Actions recipe.                                      |
| r/softwaretesting, r/QualityAssurance        | Test engineers                                 | Lead with how classification works and its limits.                                        |
| r/Python, r/java, r/golang                   | Non-JS users of JUnit XML                      | Only after confirming the framework recipes work end to end for that ecosystem.           |
| Dev.to, Hashnode                             | Long-form readers                              | A how-it-works article, not an ad.                                                        |
| Discord/Slack communities of test frameworks | Users of Vitest, Playwright, pytest and others | Only in channels meant for showing projects. Never in help channels.                      |
| Lobsters                                     | Developers who like tooling internals          | Needs an invitation; only if a member finds it worth sharing.                             |

## Announcement drafts

### Show HN

> **Show HN: flakelens – explain flaky tests from the JUnit XML you already have**
>
> I kept seeing teams re-run red CI builds without knowing whether the failure was theirs.
> flakelens is a small CLI that records each test run's JUnit XML in a JSON history file,
> then tells you which tests are flaky and why: "passed on retry in 6 runs", "passed and
> failed on the same commit". A test that has failed the last few runs is reported as
> broken, not flaky.
>
> `flakelens triage` labels each failure in a new run as new, already failing, known
> flaky or retried, and can fail the build only for failures that flakiness does not
> explain.
>
> It's local-first: no server, no account, no network requests. It works with any
> framework that writes JUnit XML. Retries are understood when the reporter records them
> (Maven Surefire does; Vitest's JUnit output does not record a retry that passed, so
> there it relies on evidence across runs).
>
> Limits: identity is classname + name, so renamed tests start fresh, and only one CI job
> should write the history at a time.
>
> I'd love feedback on the classification rules and on report formats it gets wrong.
> GitHub: https://github.com/Marcinho11-dort/flakelens

### Reddit (r/devops example)

> **I built a CLI that tells you whether a red CI build is a known flaky test or a real
> regression**
>
> (Author here.) flakelens reads your JUnit XML after each run and keeps a small history
> file in the CI cache. On a failing build it labels each failure as new, already
> failing, known flaky or retried, and you can make it the gate so known flakes stop
> blocking merges, or just have it write a table to the GitHub job summary.
>
> Open source, no account, nothing leaves the runner. Recipe for GitHub Actions and
> GitLab CI in the repo. What would you need before trusting something like this as a
> gate?

### Dev.to article outline

1. The problem: a red build, three people, three guesses.
2. What counts as evidence of flakiness, and what doesn't (same commit vs. flips).
3. Walkthrough: ingest, report, triage, on the demo history, with the real screenshots.
4. Putting it in GitHub Actions, observe mode first.
5. What it can't see: Vitest retries, renamed tests.
6. How to help: report formats, misclassifications.

### GitHub release notes for v0.1.0

Use the template in [RELEASING.md](RELEASING.md#release-notes-template), with the
`0.1.0` section of the changelog as the body and the short description as the opening.

## Potential contributors

Look for people who already care about the problem, and invite them by solving something
for them first, never by cold messages.

- Maintainers and users of JUnit reporters (jest-junit, mocha-junit-reporter,
  gotestsum, pytest's junitxml, .NET JunitXml.TestLogger), who know the dialects best.
- People who have opened issues about flaky tests or retry reporting in test framework
  repositories. Link to flakelens only where it answers the question asked.
- CI maintainers of medium-sized open-source projects with visible flaky-test issues.
  Offer to run flakelens on their public CI artifacts and share the findings in an
  issue, if they want it.
- First-time contributors: keep a few well-described "good first issue" items ready, such
  as new CI provider detection or a fixture for a reporter.

## Feedback

- **Issue forms** ask for the reporter, version and an anonymised JUnit file, which is
  what we need to fix classification and parsing problems.
- **GitHub Discussions** for questions and "is this a good idea" conversations.
- In every launch post, ask one specific question (for example, "what would you need
  before using this as a gate?").
- Keep a public list of reporter formats confirmed by users with real output, in the
  README.
- Review feedback weekly and record decisions in issues, so people can see what changed
  because of them.

What to watch, honestly: issues with real report files, questions that reveal confusing
docs, and repeat users. Stars and upvotes are not a goal and are never solicited.
