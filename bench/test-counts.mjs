// Counts every automated test from the files the test runners wrote in this run:
// backend surefire (unit) and failsafe (integration) XML, the Hardhat output, Vitest JSON and Playwright JSON.
// Writes raw_test_counts.json. Run after: mvnw clean verify -Pblockchain-it, npx hardhat test >
// bench/raw_tests_contracts.txt, vitest --reporter=json, playwright --reporter=json (see docs/BENCHMARKS.md).
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { BENCH_DIR, ROOT, writeJson } from './lib.mjs';

function junitDir(dir) {
  const t = { tests: 0, failures: 0, errors: 0, skipped: 0, files: 0 };
  for (const f of fs.readdirSync(dir).filter((n) => /^TEST-.*\.xml$/.test(n))) {
    const head = fs.readFileSync(path.join(dir, f), 'utf8').match(/<testsuite\b[^>]*>/)[0];
    for (const k of ['tests', 'failures', 'errors', 'skipped']) t[k] += Number(head.match(new RegExp(`\\b${k}="(\\d+)"`))[1]);
    t.files++;
  }
  return { total: t.tests, passed: t.tests - t.failures - t.errors - t.skipped, failed: t.failures + t.errors, skipped: t.skipped, reportFiles: t.files };
}

const target = path.join(ROOT, 'backend', 'target');
const contractsOut = fs.readFileSync(path.join(BENCH_DIR, 'raw_tests_contracts.txt'), 'utf8');
const num = (re) => Number(contractsOut.match(re)?.[1] ?? 0);
const contracts = { passed: num(/(\d+) passing/), failed: num(/(\d+) failing/), skipped: num(/(\d+) pending/) };
contracts.total = contracts.passed + contracts.failed + contracts.skipped;

const vitest = JSON.parse(fs.readFileSync(path.join(BENCH_DIR, 'raw_tests_frontend_unit.json'), 'utf8'));
const frontendUnit = { total: vitest.numTotalTests, passed: vitest.numPassedTests, failed: vitest.numFailedTests, skipped: vitest.numPendingTests + vitest.numTodoTests };

const pw = JSON.parse(fs.readFileSync(path.join(BENCH_DIR, 'raw_tests_frontend_e2e.json'), 'utf8'));
const e2e = { passed: pw.stats.expected, failed: pw.stats.unexpected, skipped: pw.stats.skipped, flaky: pw.stats.flaky };
e2e.total = e2e.passed + e2e.failed + e2e.skipped + e2e.flaky;

const tap = fs.readFileSync(path.join(BENCH_DIR, 'raw_sus_tests.tap'), 'utf8');
const tapN = (k) => Number(tap.match(new RegExp(`# ${k} (\\d+)`))[1]);
const sus = { total: tapN('tests'), passed: tapN('pass'), failed: tapN('fail'), skipped: tapN('skipped') + tapN('todo') };

const suites = [
  { name: 'Backend unit (JUnit, surefire)', command: 'mvnw clean verify -Pblockchain-it', ...junitDir(path.join(target, 'surefire-reports')) },
  { name: 'Backend integration (JUnit, failsafe; incl. chain, Redis, load tags)', command: 'same run', ...junitDir(path.join(target, 'failsafe-reports')) },
  { name: 'Smart contract (Hardhat/Mocha)', command: 'npx hardhat test', ...contracts },
  { name: 'Frontend unit (Vitest)', command: 'npx vitest run', ...frontendUnit },
  { name: 'Frontend end-to-end (Playwright, mocked API)', command: 'npx playwright test', ...e2e },
  { name: 'SUS scorer (node:test), added in bench/ by this work', command: 'node --test bench/sus.test.mjs', ...sus },
];
const sum = (k) => suites.reduce((s, x) => s + (x[k] ?? 0), 0);
const commit = execSync('git rev-parse --short HEAD', { cwd: ROOT }).toString().trim();
const file = writeJson('raw_test_counts.json', {
  measuredAt: new Date().toISOString(), commit, suites,
  totals: { total: sum('total'), passed: sum('passed'), failed: sum('failed'), skipped: sum('skipped') },
  paperClaim: 371,
});
console.log(file);
for (const s of suites) console.log(`${s.name}: ${s.passed}/${s.total} passed, ${s.failed} failed, ${s.skipped} skipped`);
console.log('TOTAL', sum('passed'), '/', sum('total'));
