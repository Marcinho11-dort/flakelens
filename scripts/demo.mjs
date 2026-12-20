// Generates a realistic sample history for a fictional shop app by writing JUnit XML for
// 30 CI runs and recording each one with the real flakelens CLI. The output (in
// demo-output/) is what the README screenshots and the landing-page demo are made from.
//
// The test outcomes are synthetic and seeded, so the demo is reproducible:
//   npm run demo
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = join(root, 'demo-output');
const cli = join(root, 'dist', 'cli.js');
const history = join(out, 'history.json');

// Deterministic PRNG (mulberry32) so every run of the demo produces the same history.
let seed = 20261220;
function random() {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

const STABLE = {
  'cart.test.ts': [
    'adds an item',
    'removes an item',
    'updates quantity',
    'persists across reloads',
    'shows empty state',
  ],
  'pricing.test.ts': [
    'applies percentage discount',
    'applies fixed discount',
    'rounds totals to cents',
    'calculates VAT by country',
  ],
  'auth.test.ts': ['logs in with email', 'rejects a wrong password', 'logs out everywhere'],
  'search.test.ts': ['finds products by name', 'filters by category', 'paginates results'],
  'api/orders.test.ts': ['creates an order', 'lists orders for a user', 'cancels an unpaid order'],
};

// Behaviour of the interesting tests, as a function of the run index.
const SPECIAL = [
  {
    suite: 'e2e/checkout.spec.ts',
    name: 'completes purchase with saved card',
    ms: 4200,
    outcome: () => (random() < 0.18 ? 'retry' : 'pass'),
  },
  {
    suite: 'search.test.ts',
    name: 'autocomplete waits for debounce',
    ms: 320,
    outcome: () => (random() < 0.12 ? 'fail' : 'pass'),
  },
  {
    suite: 'api/webhooks.test.ts',
    name: 'retries delivery after a 503',
    ms: 1800,
    outcome: () => (random() < 0.08 ? 'fail' : 'pass'),
  },
  {
    suite: 'auth.test.ts',
    name: 'refreshes an expired session',
    ms: 140,
    outcome: (run) => (run >= 25 ? 'fail' : 'pass'),
  },
  {
    suite: 'e2e/catalog.spec.ts',
    name: 'loads product images lazily',
    ms: 2600,
    outcome: () => 'pass',
  },
];

function escape(text) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
}

function testcase(suite, name, ms, outcome) {
  const time = ((ms * (0.8 + random() * 0.5)) / 1000).toFixed(3);
  const open = `    <testcase classname="${escape(suite)}" name="${escape(name)}" time="${time}">`;
  if (outcome === 'fail') {
    return `${open}\n      <failure message="${escape(failureMessage(name))}">${escape(failureMessage(name))}</failure>\n    </testcase>`;
  }
  if (outcome === 'retry') {
    // A retry written as a second <testcase>: a failed attempt, then a passing one.
    return `${open}\n      <failure message="${escape(failureMessage(name))}"/>\n    </testcase>\n${open}</testcase>`;
  }
  return `${open}</testcase>`;
}

function failureMessage(name) {
  if (name.includes('session')) return 'Expected status 200, received 401 (token refresh endpoint)';
  if (name.includes('debounce')) return 'Expected 1 request, received 2';
  if (name.includes('503')) return 'Timeout of 5000ms exceeded waiting for delivery';
  return 'Timed out 5000ms waiting for expect(locator).toBeVisible()';
}

function writeRun(index) {
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<testsuites name="acme-shop">',
    '  <testsuite name="acme-shop">',
  ];
  for (const [suite, names] of Object.entries(STABLE)) {
    for (const name of names) lines.push(testcase(suite, name, 20 + random() * 120, 'pass'));
  }
  for (const test of SPECIAL)
    lines.push(testcase(test.suite, test.name, test.ms, test.outcome(index)));
  lines.push('  </testsuite>', '</testsuites>', '');
  const file = join(out, 'reports', `run-${String(index).padStart(2, '0')}.xml`);
  writeFileSync(file, lines.join('\n'));
  return file;
}

function flakelens(args, options = {}) {
  return execFileSync(process.execPath, [cli, ...args], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1', GITHUB_ACTIONS: '', CI: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
    ...options,
  });
}

rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'reports'), { recursive: true });

const start = Date.UTC(2026, 10, 20, 9, 0, 0);
let commitNumber = 0;
for (let index = 0; index < 30; index += 1) {
  // Every fifth run is a re-run of the previous commit, as happens after a red build.
  if (index % 5 !== 4) commitNumber += 1;
  const commit = `a${String(commitNumber).padStart(3, '0')}f${(commitNumber * 7919).toString(16).padStart(5, '0')}`;
  const file = writeRun(index);
  const timestamp = new Date(
    start + index * 86_400_000 + (index % 5 === 4 ? 3_600_000 : 0),
  ).toISOString();
  flakelens([
    'ingest',
    file,
    '--history',
    history,
    '--run-id',
    `ci-${index + 1}`,
    '--commit',
    commit,
    '--branch',
    'main',
    '--timestamp',
    timestamp,
    '--no-git',
    '--quiet',
  ]);
}

writeFileSync(join(out, 'report.txt'), flakelens(['report', '--history', history]));
writeFileSync(
  join(out, 'report.md'),
  flakelens(['report', '--history', history, '--format', 'markdown']),
);
flakelens([
  'report',
  '--history',
  history,
  '--format',
  'html',
  '--output',
  join(out, 'report.html'),
]);

// A new run to triage: one known flaky failure, one already failing, one brand-new failure.
const triageFile = join(out, 'reports', 'pull-request.xml');
writeFileSync(
  triageFile,
  [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<testsuites><testsuite name="acme-shop">',
    testcase('search.test.ts', 'autocomplete waits for debounce', 320, 'fail'),
    testcase('auth.test.ts', 'refreshes an expired session', 140, 'fail'),
    testcase('pricing.test.ts', 'calculates VAT by country', 60, 'pass').replace(
      '</testcase>',
      '<failure message="Expected 19.00, received 16.00 for country DE"/></testcase>',
    ),
    testcase('cart.test.ts', 'adds an item', 40, 'pass'),
    testcase('e2e/checkout.spec.ts', 'completes purchase with saved card', 4200, 'retry'),
    '</testsuite></testsuites>',
    '',
  ].join('\n'),
);
let triageText;
try {
  triageText = flakelens(['triage', triageFile, '--history', history, '--no-git']);
} catch (error) {
  // Exit code 1 is expected: the run contains a new failure.
  triageText = error.stdout;
}
writeFileSync(join(out, 'triage.txt'), triageText);

console.log(`Demo written to ${out}`);
console.log(`  report.txt, report.md, report.html, triage.txt and history.json`);
