// Measures the operations whose cost grows with project size: parsing a large report,
// serializing/loading a full history, and analyzing it. Run after `npm run build`:
//   node scripts/benchmark.mjs [tests] [runs]
import { performance } from 'node:perf_hooks';
import {
  addRun,
  analyzeHistory,
  deserializeHistory,
  emptyHistory,
  mergeCases,
  parseJUnitXml,
  serializeHistory,
} from '../dist/index.js';

const TESTS = Number(process.argv[2] ?? 5000);
const RUNS = Number(process.argv[3] ?? 200);

function time(label, fn) {
  const start = performance.now();
  const value = fn();
  console.log(`${label.padEnd(44)} ${(performance.now() - start).toFixed(1).padStart(8)} ms`);
  return value;
}

function report(runIndex) {
  const cases = [];
  for (let i = 0; i < TESTS; i += 1) {
    const flaky = i % 97 === 0 && (runIndex * 31 + i) % 7 === 0;
    const body = flaky ? '<failure message="timeout"/>' : '';
    cases.push(
      `<testcase classname="suite${i % 50}" name="test number ${i}" time="0.0${i % 9}">${body}</testcase>`,
    );
  }
  return `<?xml version="1.0"?><testsuites><testsuite name="bench">${cases.join('')}</testsuite></testsuites>`;
}

console.log(`flakelens benchmark: ${TESTS} tests × ${RUNS} runs (Node ${process.version})\n`);
const xml = report(0);
console.log(`report size: ${(xml.length / 1024 / 1024).toFixed(2)} MB`);
const parsed = time(`parse one ${TESTS}-test report`, () => parseJUnitXml(xml));

let history = emptyHistory();
time(`build history of ${RUNS} runs (parse + merge each)`, () => {
  for (let r = 0; r < RUNS; r += 1) {
    const cases = r === 0 ? parsed.cases : parseJUnitXml(report(r)).cases;
    history = addRun(history, {
      id: `run-${r}`,
      timestamp: new Date(Date.UTC(2026, 0, 1) + r * 3_600_000).toISOString(),
      commit: `c${Math.floor(r / 2)}`,
      branch: 'main',
      variant: 'default',
      ci: null,
      results: mergeCases(cases),
    });
  }
});

const serialized = time('serialize history', () => serializeHistory(history, RUNS));
console.log(`history file size: ${(serialized.length / 1024 / 1024).toFixed(2)} MB`);
const loaded = time('load (parse + validate) history', () => deserializeHistory(serialized));
const analysis = time('analyze last 30 runs', () => analyzeHistory(loaded, { window: 30 }));
time(`analyze all ${RUNS} runs`, () => analyzeHistory(loaded, { window: RUNS }));
console.log(`\nflaky tests found in last 30 runs: ${analysis.totals.flaky}`);
console.log(`heap used: ${(process.memoryUsage().heapUsed / 1024 / 1024).toFixed(0)} MB`);
