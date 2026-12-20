# Security policy

## Supported versions

flakelens is pre-1.0. Security fixes are made in the latest released minor version.

| Version | Supported |
| ------- | --------- |
| 0.1.x   | yes       |

## Reporting a vulnerability

Please **do not open a public issue** for a vulnerability.

Report it privately through GitHub's private vulnerability reporting: open the repository's
**Security** tab and choose **Report a vulnerability**. Include the flakelens version, your
Node.js version and operating system, and if possible a minimal report file that
reproduces the problem.

You should receive an acknowledgement within 7 days. Once the issue is confirmed, we aim
to publish a fix within 30 days and will credit you in the release notes unless you prefer
otherwise.

## Threat model

flakelens runs on developer machines and CI runners and reads files produced by test
runners. Test names, failure messages and file paths in those reports can contain
anything a test or a contributor's pull request chose to put there. flakelens treats them
as **untrusted input**.

| Threat                                                       | Mitigation                                                                                                                                                                                                             |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| XML external entities (XXE), billion-laughs entity expansion | Documents containing a `<!DOCTYPE` are rejected before parsing. Entity processing in the XML parser is disabled; only the five predefined XML entities and numeric character references are decoded, in a single pass. |
| Very large or deeply nested reports                          | Files above `maxFileSizeMb` (default 50 MB) are rejected before being read. Element nesting is limited to 200 levels.                                                                                                  |
| Script injection in the HTML report                          | All report text is HTML-escaped. The page sets a Content Security Policy (`default-src 'none'`) that blocks network requests and external resources.                                                                   |
| Markdown injection in job summaries and PR comments          | Test names and messages are rendered inside code spans, which prevents links, images, HTML and `@mentions`. Table pipes are escaped.                                                                                   |
| Terminal escape sequences                                    | ANSI escape sequences and control characters are removed from untrusted text in all text output.                                                                                                                       |
| Prototype pollution through crafted names                    | Test data is stored in `Map`s, never as keys of plain objects.                                                                                                                                                         |
| Corrupt or hostile history files                             | The history file is validated field by field when loaded. Invalid files are reported, not partially used. Writes are atomic (temporary file and rename).                                                               |
| Command injection                                            | The only external command is `git rev-parse`, run through `execFile` without a shell, with fixed arguments and a timeout.                                                                                              |

### What flakelens does not do

- It makes **no network requests** and collects no telemetry.
- It never executes code from reports or history files.
- It does not need, read or store credentials. CI environment variables are read only to
  find the commit, branch and job id.

### Things to keep in mind

- The history file contains test names, file paths and the first line of failure
  messages. If your test output can contain secrets, review the history before
  publishing it or attaching it to a public artifact.
- The HTML report includes a small inline script for its filter box. The script is a fixed
  string in flakelens' source; no report data is ever written into it. Report data
  appears only as escaped text and attribute values.

## Dependencies

flakelens has two runtime dependencies, `fast-xml-parser` and `tinyglobby`. Dependency
updates are proposed by Dependabot and reviewed like any other change. Run
`npm audit --omit=dev` to check the runtime dependency tree.
