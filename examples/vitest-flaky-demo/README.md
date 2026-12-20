# Real-world check with Vitest

This folder contains a tiny Vitest suite with one deliberately unreliable test (it fails
about 40% of the time). It is used to check flakelens against real reporter output
rather than hand-written fixtures. It is not part of the automated test suite, because
its outcome is random by design.

## Run it

From the repository root, after `npm install` and `npm run build`:

```bash
cd examples/vitest-flaky-demo

# Six runs, two per commit, as if each CI job were re-run once on the same commit.
for i in 1 2 3 4 5 6; do
  commit=$(( (i + 1) / 2 ))
  npx vitest run --retry=1 --reporter=junit --outputFile=out/junit-$i.xml
  node ../../dist/cli.js ingest out/junit-$i.xml --commit "commit-$commit" --branch main --no-git
done

node ../../dist/cli.js report
```

`npx vitest run` exits non-zero when the unreliable test fails both attempts. That is
expected; the loop carries on. Output files go to `out/` and the history to
`.flakelens/`, both ignored by git.

## What to expect

Because the test is random, results differ between runs. When at least one commit has
both a passing and a failing run, flakelens reports the test as **flaky** with the reason
"Both passed and failed on the same commit". If every run of the test happened to pass
or fail together, run the loop again: flakelens needs evidence and does not guess.

## What this showed

- Vitest's JUnit reporter writes one `<failure>` element per attempt when all attempts
  fail. flakelens records that as a failure with several attempts.
- When an attempt fails and the retry passes, Vitest 5.1's JUnit output contains no trace
  of the failed attempt: the test looks like a clean pass. So with Vitest, flakelens
  cannot see in-run retries and relies on evidence across runs. The two report shapes
  are kept as fixtures in `test/fixtures/vitest-real-*.xml`.
