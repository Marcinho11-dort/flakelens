# Releasing flakelens

## Versioning

flakelens follows [Semantic Versioning](https://semver.org/). The public interface is:

- the CLI: commands, options, exit codes and the meaning of `--fail-on` values;
- the configuration file keys;
- the history file format (`format` and `version` fields);
- the JSON output (`schemaVersion`);
- the exports of the `flakelens` package and their TypeScript types.

| Change                                                                                                                                            | Version bump |
| ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ |
| Removing or renaming any of the above, changing exit-code meaning, or changing the history format so that older flakelens versions cannot read it | major        |
| New commands, options, output fields, config keys or exports; classification changes that make results more accurate                              | minor        |
| Bug fixes, wording of human-readable output, documentation, dependency updates                                                                    | patch        |

While the version is `0.x`, minor versions may contain breaking changes. They are listed
under a **Breaking** heading in the changelog.

Text and Markdown output are for people and may change in any release. Scripts should
use `--format json` or the library API.

The history format is versioned separately (`"version": 1`). A newer flakelens must keep
reading older history files. A history file written by a newer format version is rejected
by older flakelens versions with an explanatory error, never misread.

## Before the first public release

These steps need decisions by the maintainer and are deliberately not done in the
repository yet.

- [x] Create the GitHub repository and replace `OWNER` in `CHANGELOG.md`,
      `site/index.html` and `.github/ISSUE_TEMPLATE/config.yml` with the real owner
      (`grep -rn OWNER --exclude-dir=node_modules .` finds them all).
- [ ] Enable GitHub Discussions, which the issue template links to for questions.
- [ ] Create the labels used by `.github/release.yml`: `breaking`, `enhancement`, `bug`,
      `documentation`, `dependencies`, `skip-changelog`, plus `good first issue` and
      `help wanted`.
- [x] Add `repository`, `homepage` and `bugs` fields to `package.json`. npm needs
      `repository` to show the README's screenshots, which live in `site/assets/`.
- [ ] Replace `CONDUCT_CONTACT` in `CODE_OF_CONDUCT.md` with a monitored address.
- [ ] Enable **private vulnerability reporting** in the repository settings
      (Security → Private vulnerability reporting), which `SECURITY.md` relies on.
- [ ] Set the repository description and topics (below).
- [x] Enable GitHub Pages (Source: GitHub Actions). `.github/workflows/pages.yml` deploys
      `site/` on every change to it.
- [ ] Confirm the npm package name `flakelens` is still available, and enable two-factor
      authentication on the npm account that will publish.
- [x] Check that the CI workflow passes on GitHub. The first run passed on all jobs.

### Repository description

> Find, explain and triage flaky tests from the JUnit XML your test runner already
> writes. Local-first CLI: no server, no account.

### Topics

`flaky-tests`, `testing`, `junit`, `junit-xml`, `ci`, `github-actions`, `test-reporting`,
`developer-tools`, `cli`, `typescript`, `nodejs`, `vitest`, `jest`, `playwright`, `pytest`

## Release checklist

1. Make sure `main` is green in CI.
2. Update `CHANGELOG.md`: move the entries under `[Unreleased]` to a new version heading
   with today's date, and update the comparison links at the bottom.
3. Bump the version without creating a tag yet:
   ```bash
   npm version <major|minor|patch> --no-git-tag-version
   ```
4. Run the full verification and inspect the package contents:
   ```bash
   npm ci
   npm run verify
   npm pack --dry-run
   npm audit --omit=dev
   ```
   The package should contain only `dist/`, `README.md`, `LICENSE`, `CHANGELOG.md` and
   `package.json`.
5. Commit (`Release vX.Y.Z`), tag (`git tag vX.Y.Z`) and push both.
6. Create a GitHub release from the tag. Use the changelog section as the notes, or
   GitHub's generated notes, which are grouped by the labels in `.github/release.yml`.
7. Publish to npm, **only with the maintainer's explicit go-ahead**:
   ```bash
   npm publish --provenance --access public
   ```
   `--provenance` needs a supported CI environment (for example a GitHub Actions
   workflow with `id-token: write`); omit it when publishing from a local machine.
8. Check the published package: `npx flakelens@X.Y.Z --version`.

## Release notes template

```markdown
## flakelens vX.Y.Z

One or two sentences on what this release is about.

### Highlights

- The most important change, from the user's point of view.

### Breaking changes

- What changed, who is affected, and how to migrate. (Omit the section if none.)

### Added / Changed / Fixed

- Short entries, linking to pull requests.

### Upgrading

`npm install --save-dev flakelens@X.Y.Z`. History files from earlier versions are read
without changes. (Or: what to do if not.)

Thanks to everyone who contributed to this release.
```
