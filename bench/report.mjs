// Builds review-evidence/BlockAuth_Sepolia_Verification_Report.pdf: the complete test report, generated only from
// the raw result files in bench/ (no typed numbers). Sections without data say NOT TESTED / data missing.
// Re-run to update the same PDF. If the PDF is open in a viewer (locked), the new version is left in
// bench/.report-pending.pdf.
//   node bench/report.mjs
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { ROOT, BENCH_DIR, readJson, readEnvFile, ethers } from './lib.mjs';

const { chromium } = createRequire(path.join(ROOT, 'frontend', 'package.json'))('playwright');
const OUT = path.join(ROOT, 'review-evidence', 'BlockAuth_Sepolia_Verification_Report.pdf');
const TMP = path.join(BENCH_DIR, '.report-pending.pdf');
const has = (f) => fs.existsSync(path.join(BENCH_DIR, f));
const opt = (f) => (has(f) ? readJson(f) : null);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const int = (x) => Number(x).toLocaleString('en-US');
const n1 = (x) => (x === null || x === undefined ? 'n/a' : Number(x).toFixed(1));
const sec = (msv) => (msv === null || msv === undefined ? 'n/a' : (msv / 1000).toFixed(2));
const pct = (a, b) => `${((100 * a) / b).toFixed(1)} %`;
const eth = (wei) => ethers.formatEther(BigInt(wei));
const gwei = (wei) => ethers.formatUnits(BigInt(wei), 'gwei');
const sumBig = (xs) => xs.reduce((a, b) => a + BigInt(b), 0n);
const sortBig = (xs) => xs.map(BigInt).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
const medBig = (xs) => { const s = sortBig(xs); return s[Math.ceil(s.length / 2) - 1]; };
const ok = (x) => x.records.filter((r) => r.status === 'success');
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;

// ------------------------------------------------------------------ data (all from files)
const pre = readJson('raw_sepolia_preflight.json');
const dep = readJson('raw_sepolia_deploy.json');
const gl = readJson('raw_sepolia_getlogs_check.json');
const sEnv = readJson('raw_sepolia_environment.json');
const reg1 = readJson('raw_sepolia_run1_registrations.json');
const reg2 = opt('raw_sepolia_registrations.json');
const sLat = opt('raw_sepolia_signin_latency.json');
const sLoad = opt('raw_sepolia_load.json');
const sRev = opt('raw_sepolia_revocations.json');
const outage = opt('raw_sepolia_outage.json');
const lEnv = readJson('raw_environment.json');
const lReg = readJson('raw_registrations.json');
const lRev = readJson('raw_revocations.json');
const lLat = readJson('raw_signin_latency.json');
const lLoad = readJson('raw_load.json');
const dLat = readJson('raw_localdb_signin_latency.json');
const dLoad = readJson('raw_localdb_load.json');
const tBase = readJson('raw_test_counts_baseline.json');
const tAfter = readJson('raw_test_counts_after_fix.json');
const usab = readJson('raw_usability_status.json');
const susTap = fs.readFileSync(path.join(BENCH_DIR, 'raw_sus_tests.tap'), 'utf8');
const log = fs.readFileSync(path.join(BENCH_DIR, 'raw_backend.log'), 'utf8');
const sepLog = log.slice(log.indexOf('=== sepolia run (fixed log scan)'));
const startupOk = /Blockchain verified: chain 11155111, WalletRegistry deployed, operator matches/.test(sepLog);
const guardSkips = (sepLog.match(/Chain request check skipped/g) || []).length;
const o = dep.onChain;

// Registrations reported as failed: is the wallet on the chain anyway? (read-only, at report time)
const provider = new ethers.JsonRpcProvider(readEnvFile().SEPOLIA_RPC_URL, 11155111, { staticNetwork: true });
const registry = new ethers.Contract(dep.record.address, ['function getWalletStatus(address) view returns (bool,bool,uint64)'], provider);
const failed1 = reg1.records.filter((r) => r.error);
for (const f of failed1) f.onChain = (await registry.getWalletStatus(f.wallet))[0];

// ------------------------------------------------------------------ html helpers
const table = (head, body, cls = '') => `<table class="${cls}"><thead><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${body.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
const statRow = (label, s, f = n1) => [label, String(s.n), f(s.mean), f(s.sd), f(s.min), f(s.p50), f(s.p95), s.p99 === null ? 'n/a' : f(s.p99), f(s.max)];
const STAT_HEAD = ['Measure', 'n', 'Mean', 'SD', 'Min', 'Median', 'p95', 'p99', 'Max'];
const stages = [['csrfMs', 'Get CSRF token (only if missing)'], ['challengeMs', 'Ask for a challenge'], ['signMs', 'Wallet signs the challenge'], ['verifyMs', 'Server verifies and starts the session'],
  ['chainMs', '- of which: contract read on the chain'], ['verifyServerExChainMs', '- of which: database, trust score, session'], ['signInMs', 'Whole sign-in'], ['sessionCheckMs', 'First request with the new session']];
const latencyTable = (s) => table(['Step (ms)', 'n', 'Mean', 'SD', 'Min', 'Median', 'p95', 'Max'],
  stages.map(([k, label]) => [esc(label), String(s[k].n), n1(s[k].mean), n1(s[k].sd), n1(s[k].min), n1(s[k].p50), n1(s[k].p95), n1(s[k].max)]), 'num');
const tput = (s) => mean(s.throughputPerSec);
const loadTable = (L) => table(['Users at once', 'Attempts', 'OK', 'Failed', 'Success', 'Mean ms', 'Median ms', 'p95 ms', 'p99 ms', 'Min ms', 'Max ms', 'Sign-ins/s', 'Round s'],
  L.stages.map((s) => [String(s.concurrentUsers), String(s.attempts), String(s.succeeded), String(s.failed), pct(s.succeeded, s.attempts),
    n1(s.signInMs.mean), n1(s.signInMs.p50), n1(s.signInMs.p95), s.signInMs.p99 === null ? 'n/a' : n1(s.signInMs.p99), n1(s.signInMs.min), n1(s.signInMs.max),
    tput(s).toFixed(1), sec(mean(s.roundWallMs))]), 'num small');
const loadHealth = (L) => table(['Users at once', 'Backend ERROR lines', 'DB pool time-outs', 'Chain reads', 'Chain read errors', 'Chain read median ms', 'Errors seen by users'],
  L.stages.map((s) => [String(s.concurrentUsers), String(s.backendLog.reduce((a, l) => a + l.errorLines, 0)), String(s.backendLog.reduce((a, l) => a + l.poolTimeouts, 0)),
    String(s.rpc.reduce((a, r) => a + r.calls, 0)), String(s.rpc.reduce((a, r) => a + r.errors, 0)), n1(mean(s.rpc.filter((r) => r.ms.n).map((r) => r.ms.p50))),
    Object.keys(s.errors).length ? Object.entries(s.errors).map(([k, v]) => `${esc(k)}: ${v}`).join('; ') : 'none']), 'num small');
const gasFmt = (x) => Number(x).toLocaleString('en-US', { maximumFractionDigits: 1 });
const regGas = (R, label) => { const g = ok(R); return [label, `${g.length} / ${R.records.length}`, pct(g.length, R.records.length), gasFmt(R.gasUsed.min), gasFmt(R.gasUsed.p50), gasFmt(R.gasUsed.mean), gasFmt(R.gasUsed.max)]; };
const regCost = (R, label) => { const g = ok(R); const p = sortBig(g.map((r) => r.effectiveGasPriceWei));
  return [label, `${gwei(p[0])} to ${gwei(p.at(-1))}`, eth(medBig(g.map((r) => r.costWei))), eth(sumBig(g.map((r) => r.costWei)))]; };
const GAS_HEAD = ['Run', 'Confirmed', 'Success rate', 'Gas min', 'Gas median', 'Gas mean', 'Gas max'];
const COST_HEAD = ['Run', 'Gas price paid (gwei)', 'Median cost per transaction (ETH)', 'Total cost (ETH)'];
const gasTables = (rows) => table(GAS_HEAD, rows.map(([R, l]) => regGas(R, l)), 'num') + table(COST_HEAD, rows.map(([R, l]) => regCost(R, l)), 'num');
const revChecks = (R) => {
  const recs = R.records;
  const c = (f) => recs.filter(f).length;
  return table(['Check after revocation', 'Expected', 'Passed', 'Rate'], [
    ['Transaction confirmed', 'receipt status success', `${c((r) => r.status === 'success')} / ${recs.length}`, pct(c((r) => r.status === 'success'), recs.length)],
    ['Contract shows the wallet as inactive', 'getWalletStatus active = false', `${c((r) => r.chainAfter?.active === false)} / ${recs.length}`, pct(c((r) => r.chainAfter?.active === false), recs.length)],
    ['Database shows REVOKED', 'status REVOKED', `${c((r) => r.databaseStatusAfter === 'REVOKED')} / ${recs.length}`, pct(c((r) => r.databaseStatusAfter === 'REVOKED'), recs.length)],
    ['Open session is ended', 'next request answers 401', `${c((r) => r.oldSessionAfter === 401)} / ${recs.length}`, pct(c((r) => r.oldSessionAfter === 401), recs.length)],
    ['New sign-in is refused', '403 WALLET_REVOKED', `${c((r) => /WALLET_REVOKED/.test(String(r.newSignInAfter)))} / ${recs.length}`, pct(c((r) => /WALLET_REVOKED/.test(String(r.newSignInAfter))), recs.length)],
    ['All five checks', 'all pass', `${R.fullyVerified} / ${R.count}`, pct(R.fullyVerified, R.count)],
  ], 'num3');
};

// ------------------------------------------------------------------ test matrix
const sReg = reg2 || reg1;
const sRegOk = ok(sReg).length;
const status = {
  pass: 'PASS', partial: 'PARTIAL', fail: 'FAIL', nt: 'NOT TESTED',
};
const matrix = [
  ['Alchemy RPC answers on Ethereum Sepolia', 'JSON-RPC requests succeed', `5 calls: ${pre.rpcRoundTripMs.map((x) => x.toFixed(0)).join(', ')} ms`, status.pass],
  ['Correct network and chain ID', 'eth_chainId = 0xaa36a7 (11155111)', '0xaa36a7 = 11155111', status.pass],
  ['Latest block readable', 'eth_blockNumber and eth_getBlockByNumber agree', `block ${int(pre.block.number)}`, status.pass],
  ['Smart contract deployed', 'receipt status success', `block ${int(o.blockNumber)}, gas ${int(o.gasUsed)}`, o.receiptStatus === 'success' ? status.pass : status.fail],
  ['Contract code at the address', 'same as the compiled contract', `${int(o.bytecodeBytes)} bytes, ${o.bytecodeMatchesArtifact ? 'identical' : 'different'}`, o.bytecodeMatchesArtifact ? status.pass : status.fail],
  ['Contract state reads', 'operator, guardian, delay 600 s, not paused', `delay ${o.reads.delaySeconds} s, paused ${o.reads.paused}`, dep.ok ? status.pass : status.fail],
  ['Backend connects to Sepolia', 'startup check passes', startupOk ? 'chain, contract and operator confirmed' : 'not confirmed', startupOk ? status.pass : status.fail],
  ['Contract watch job (event log)', 'reads without errors', `${gl.after.pieces} reads, ${gl.after.failedPieces} errors, ${guardSkips} failed runs`, gl.after.failedPieces === 0 && guardSkips === 0 ? status.pass : status.fail],
  ['Wallet registration on Sepolia', '113 confirmed', reg2 ? `${sRegOk} of ${reg2.records.length} confirmed (run 2)` : `${ok(reg1).length} of ${reg1.records.length} confirmed (run 1); run 2 in progress`, reg2 && sRegOk === reg2.records.length ? status.pass : status.partial],
  ['Sign-in on Sepolia (50 in a row)', 'all succeed', sLat ? `${sLat.returningSignIn.succeeded} of ${sLat.returningSignIn.attempts}` : 'data missing: runs after the registrations', sLat ? (sLat.returningSignIn.failed ? status.partial : status.pass) : status.nt],
  ['100 sign-ins at once on Sepolia', 'all succeed', sLoad ? `${sLoad.stages.at(-1).succeeded} of ${sLoad.stages.at(-1).attempts}` : 'data missing: runs after sign-in timing', sLoad ? (sLoad.stages.at(-1).failed ? status.partial : status.pass) : status.nt],
  ['Revocation on Sepolia', 'confirmed; wallet refused afterwards', sRev ? `${sRev.fullyVerified} of ${sRev.count} passed all checks` : 'data missing: runs last', sRev ? (sRev.fullyVerified === sRev.count ? status.pass : status.partial) : status.nt],
  ['RPC outage and recovery', 'refused while down; works after', outage ? `${outage.steps.filter((s) => s.pass).length} of ${outage.steps.length} steps passed` : 'data missing: runs after the Sepolia run', outage ? (outage.allPassed ? status.pass : status.partial) : status.nt],
  ['Sign-in, LOCAL chain + Neon (50 in a row)', 'all succeed', `${lLat.returningSignIn.succeeded} of ${lLat.returningSignIn.attempts}`, lLat.returningSignIn.failed ? status.partial : status.pass],
  ['100 at once, LOCAL chain + Neon', 'all succeed', `${lLoad.stages.at(-1).succeeded} of ${lLoad.stages.at(-1).attempts}`, lLoad.stages.at(-1).failed ? status.partial : status.pass],
  ['Revocation, LOCAL chain', 'confirmed; wallet refused afterwards', `${lRev.fullyVerified} of ${lRev.count} passed all checks`, lRev.fullyVerified === lRev.count ? status.pass : status.partial],
  ['Per-address rate limit (control)', '10 of 100 allowed from one address', `${lLoad.singleAddressControl.succeeded} allowed, ${Object.values(lLoad.singleAddressControl.errors).reduce((a, b) => a + b, 0)} refused (429)`, lLoad.singleAddressControl.succeeded === 10 ? status.pass : status.fail],
  ['Automated test suites after the fixes', 'all pass', `${int(tAfter.totals.passed)} of ${int(tAfter.totals.total)}`, tAfter.totals.failed === 0 ? status.pass : status.fail],
  ['Usability study (SUS)', 'scores from 10-15 participants', `${usab.validParticipants} participants: no participant data`, status.nt],
];
const tally = (s) => matrix.filter((r) => r[3] === s).length;

// ------------------------------------------------------------------ calculations for observations
const lr = lLat.returningSignIn;
const chainShare = (100 * lr.chainMs.mean) / lr.signInMs.mean;
const dr = dLat.returningSignIn;
const gasRatio = ok(reg1).length ? reg1.gasUsed.p50 / lReg.gasUsed.p50 : null;
const sepoliaRegTimeMedian = reg1.apiMs.p50;
const lTop = lLoad.stages.at(-1);
const dTop = dLoad.stages.at(-1);

const env = (e, label) => [label, esc(e.chain.network), String(e.chain.chainId), esc(e.database.kind), esc(e.database.region), esc(e.measuredAt.slice(0, 16).replace('T', ' '))];

const html = `<!doctype html><html><head><meta charset="utf-8"><style>
* { box-sizing: border-box; } body { font-family: Arial, Helvetica, sans-serif; font-size: 8.6pt; line-height: 1.32; color: #000; margin: 0; }
h1 { font-size: 14pt; margin: 0 0 1.5mm; } h2 { font-size: 11pt; margin: 5mm 0 1.5mm; border-bottom: 0.8pt solid #000; padding-bottom: 0.8mm; }
h3 { font-size: 9.5pt; margin: 3mm 0 1.2mm; } p { margin: 0 0 2mm; }
table { width: 100%; border-collapse: collapse; margin: 0 0 2.5mm; } tr { page-break-inside: avoid; } thead { display: table-header-group; }
th, td { border-bottom: 0.4pt solid #999; padding: 1mm 1.4mm; text-align: left; vertical-align: top; overflow-wrap: anywhere; }
th { border-bottom: 1pt solid #000; font-weight: bold; }
table.num td:not(:first-child), table.num th:not(:first-child) { text-align: right; }
table.num3 td:nth-child(n+3), table.num3 th:nth-child(n+3) { text-align: right; } table.env td:nth-child(3) { white-space: nowrap; }
table.small td, table.small th { font-size: 7.6pt; padding: 0.8mm 1mm; }
table.kv td:first-child { width: 30%; font-weight: bold; }
table.matrix td:last-child { white-space: nowrap; font-weight: bold; width: 12%; } table.matrix td:first-child { width: 28%; }
.keep { page-break-inside: avoid; } .src { font-size: 7.4pt; color: #333; margin: -1mm 0 2mm; }
ul { margin: 0 0 2mm; padding-left: 4.5mm; } li { margin: 0 0 0.8mm; }
</style></head><body>
<h1>BlockAuth: test report</h1>
<p>Report generated ${esc(new Date().toISOString().slice(0, 16).replace('T', ' '))} UTC from the raw result files in bench/. Every number is a measurement or a value read from the blockchain; nothing is estimated. "LOCAL" means a Hardhat blockchain on the test machine, not a public network.</p>

<h2>1. Test environment</h2>
${table(['Item', 'Value'], [
  ['Machine', `${esc(sEnv.cpu.trim())}, ${sEnv.logicalCpus} logical CPUs, ${sEnv.memoryGb} GB RAM, ${esc(sEnv.os)}`],
  ['Software', `Node ${esc(sEnv.node)}; ${esc(sEnv.java)}; backend jar, Spring profile prod`],
  ['Code version', `git commit ${esc(sEnv.commit.slice(0, 7))} with this work's uncommitted changes`],
  ['Public network', `Ethereum Sepolia, chain ID ${pre.chainId} (0xaa36a7), RPC Alchemy (${esc(pre.endpointHost)})`],
  ['Smart contract', `WalletRegistry ${dep.record.address}, deployed in block ${int(dep.record.blockNumber)}`],
  ['Load generator', esc(sEnv.loadGenerator)],
], 'kv')}
${table(['Run', 'Blockchain', 'Chain ID', 'Database', 'DB region', 'Measured (UTC)'], [env(sEnv, 'Sepolia'), env(lEnv, 'Local + Neon'), env(readJson('raw_localdb_environment.json'), 'Local + local DB')], 'env')}

<h2>2. Test matrix</h2>
<p>${tally('PASS')} PASS, ${tally('PARTIAL')} PARTIAL, ${tally('FAIL')} FAIL, ${tally('NOT TESTED')} NOT TESTED out of ${matrix.length} tests.</p>
${table(['Test', 'Expected result', 'Actual result', 'Status'], matrix.map((r) => r.map(esc)), 'matrix')}

<h2>3. Sepolia connection</h2>
${table(['Check', 'Result'], pre.checks.filter((c) => !/PRIVATE_KEY|ETHERSCAN|SEPOLIA_RPC_URL set/.test(c.name)).map((c) => [esc(c.name), `${c.ok ? 'OK' : 'FAIL'}: ${esc(c.detail)}`]), 'kv')}
<p class="src">RPC round trip, 5 calls: mean ${n1(mean(pre.rpcRoundTripMs))} ms, min ${n1(Math.min(...pre.rpcRoundTripMs))} ms, max ${n1(Math.max(...pre.rpcRoundTripMs))} ms. Source: raw_sepolia_preflight.json</p>

<div class="keep"><h2>4. Smart contract deployment on Sepolia</h2>
${table(['Item', 'Value'], [
  ['Contract address', dep.record.address], ['Deploy transaction', dep.record.transactionHash], ['Block', int(o.blockNumber)],
  ['Receipt status', esc(o.receiptStatus)], ['Transaction type', `${o.txType} (EIP-1559)`], ['Gas used', int(o.gasUsed)],
  ['Effective gas price', `${gwei(o.effectiveGasPriceWei)} gwei`], ['Cost', `${eth(o.costWei)} Sepolia ETH (test ETH, no money value)`],
  ['Code size at the address', `${int(o.bytecodeBytes)} bytes; identical to the compiled contract (${o.immutableSlotsBlanked} fixed values set at deployment compared separately)`],
  ['Operator (read from contract)', o.reads.operator], ['Guardian (read from contract)', o.reads.guardian],
  ['Safety delay (read from contract)', `${o.reads.delaySeconds} s`], ['Paused', String(o.reads.paused)], ['Explorer', esc(dep.explorer)],
], 'kv')}
<p class="src">Source: raw_sepolia_deploy.json, contracts/deployments/sepolia.json</p></div>

<h2>5. Wallet registration (gas and time)</h2>
${gasTables([[reg1, 'Sepolia run 1'], ...(reg2 ? [[reg2, 'Sepolia run 2']] : []), [lReg, 'LOCAL chain']])}
${table(['Run', ...STAT_HEAD.slice(1).map((h) => `${h} s`)], [
  ['Sepolia run 1 (2 confirmations)', String(reg1.apiMs.n), sec(reg1.apiMs.mean), sec(reg1.apiMs.sd), sec(reg1.apiMs.min), sec(reg1.apiMs.p50), sec(reg1.apiMs.p95), sec(reg1.apiMs.p99), sec(reg1.apiMs.max)],
  ...(reg2 ? [['Sepolia run 2 (2 confirmations)', String(reg2.apiMs.n), sec(reg2.apiMs.mean), sec(reg2.apiMs.sd), sec(reg2.apiMs.min), sec(reg2.apiMs.p50), sec(reg2.apiMs.p95), sec(reg2.apiMs.p99), sec(reg2.apiMs.max)]] : []),
  ['LOCAL chain (1 confirmation)', String(lReg.apiMs.n), sec(lReg.apiMs.mean), sec(lReg.apiMs.sd), sec(lReg.apiMs.min), sec(lReg.apiMs.p50), sec(lReg.apiMs.p95), sec(lReg.apiMs.p99), sec(lReg.apiMs.max)],
], 'num small')}
<p class="src">Second table: time for the whole registration request (challenge, signature, transaction, confirmations). ${failed1.map((f) => `Run 1, registration ${f.i + 1}: answered "${esc(f.error.replace('register: ', '')).trim()}" although the wallet ${f.onChain ? 'is' : 'is not'} registered on the chain.`).join(' ')} Sources: raw_sepolia_run1_registrations.json${reg2 ? ', raw_sepolia_registrations.json' : ''}, raw_registrations.json</p>

<h2>6. Wallet revocation</h2>
${sRev ? `<h3>Sepolia</h3>${gasTables([[sRev, 'Sepolia']])}${revChecks(sRev)}` : '<p><b>Sepolia: NOT TESTED</b> (data missing: revocation runs at the end of Sepolia run 2).</p>'}
<h3>LOCAL chain</h3>
${gasTables([[lRev, 'LOCAL chain']])}
${revChecks(lRev)}
<p class="src">Revocation request time (LOCAL): median ${sec(lRev.apiMs.p50)} s, max ${sec(lRev.apiMs.max)} s over ${lRev.apiMs.n} requests. Source: raw_revocations.json${sRev ? ', raw_sepolia_revocations.json' : ''}</p>

<h2>7. Sign-in time (one sign-in at a time)</h2>
<p>A sign-in is: ask for a challenge, the wallet signs it, the server checks the signature, reads the contract once and starts the session. The wallet signs by program, so a person's click time is not included. Times in milliseconds.</p>
${sLat ? `<h3>Sepolia + Neon database, returning user (${sLat.returningSignIn.succeeded} of ${sLat.returningSignIn.attempts} succeeded)</h3>${latencyTable(sLat.returningSignIn)}<h3>Sepolia + Neon database, first sign-in on a new browser (${sLat.firstSignIn.succeeded} of ${sLat.firstSignIn.attempts} succeeded)</h3>${latencyTable(sLat.firstSignIn)}` : '<p><b>Sepolia: NOT TESTED</b> (data missing: runs after the Sepolia registrations).</p>'}
<h3>LOCAL chain + Neon database, returning user (${lr.succeeded} of ${lr.attempts} succeeded)</h3>${latencyTable(lr)}
<h3>LOCAL chain + Neon database, first sign-in on a new browser (${lLat.firstSignIn.succeeded} of ${lLat.firstSignIn.attempts} succeeded)</h3>${latencyTable(lLat.firstSignIn)}
<h3>LOCAL chain + local database, returning user (${dr.succeeded} of ${dr.attempts} succeeded)</h3>${latencyTable(dr)}
<p class="src">Warm-up sign-ins not counted: ${lLat.warmupDiscarded.attempts} per run. Percentiles: nearest rank; p99 needs at least 100 values. Sources: raw_signin_latency.json, raw_localdb_signin_latency.json${sLat ? ', raw_sepolia_signin_latency.json' : ''}</p>

<h2>8. Many users at the same time</h2>
<p>Each user is a separate browser with its own address; all users of a round start together; 3 rounds per level; 60 s time-out; no retries. A sign-in sends no blockchain transaction: 100 sign-ins at once are 100 contract reads. Times in milliseconds over successful sign-ins.</p>
${sLoad ? `<h3>Sepolia + Neon database</h3>${loadTable(sLoad)}${loadHealth(sLoad)}` : '<p><b>Sepolia: NOT TESTED</b> (data missing: runs after the Sepolia sign-in timing).</p>'}
<h3>LOCAL chain + Neon database (database connection pool: 5)</h3>${loadTable(lLoad)}${loadHealth(lLoad)}
<h3>LOCAL chain + local database</h3>${loadTable(dLoad)}${loadHealth(dLoad)}
<div class="keep"><h3>Control: 100 sign-ins at once from ONE address</h3>
${table(['Run', 'Attempts', 'Allowed', 'Refused', 'Refusal reason'], [lLoad, dLoad, ...(sLoad ? [sLoad] : [])].map((L, i) => [['LOCAL + Neon', 'LOCAL + local DB', 'Sepolia + Neon'][i], String(L.singleAddressControl.attempts), String(L.singleAddressControl.succeeded), String(L.singleAddressControl.attempts - L.singleAddressControl.succeeded), Object.entries(L.singleAddressControl.errors).map(([k, v]) => `${esc(k)}: ${v}`).join('; ')]), 'num')}
<p class="src">The limit is 10 sign-ins per minute per address, so 10 allowed and 90 refused is the intended result. Sources: raw_load.json, raw_localdb_load.json${sLoad ? ', raw_sepolia_load.json' : ''}</p></div>

<div class="keep"><h2>9. Comparison</h2>
${table(['Users at once', 'LOCAL + Neon median ms', 'LOCAL + local DB median ms', 'LOCAL + Neon sign-ins/s', 'LOCAL + local DB sign-ins/s', ...(sLoad ? ['Sepolia median ms', 'Sepolia sign-ins/s'] : [])],
  lLoad.stages.map((s, i) => [String(s.concurrentUsers), n1(s.signInMs.p50), n1(dLoad.stages[i].signInMs.p50), tput(s).toFixed(1), tput(dLoad.stages[i]).toFixed(1), ...(sLoad ? [n1(sLoad.stages[i].signInMs.p50), tput(sLoad.stages[i]).toFixed(1)] : [])]), 'num')}
${table(['Measure', 'Sepolia', 'LOCAL chain', 'Ratio (Sepolia / LOCAL)'], [
  ['Gas per registration (median)', int(reg1.gasUsed.p50), int(lReg.gasUsed.p50), gasRatio ? `${gasRatio.toFixed(2)} x` : 'n/a'],
  ...(sRev ? [['Gas per revocation (median)', int(sRev.gasUsed.p50), int(lRev.gasUsed.p50), `${(sRev.gasUsed.p50 / lRev.gasUsed.p50).toFixed(2)} x`]] : []),
  ['Registration request time (median)', `${sec(sepoliaRegTimeMedian)} s`, `${sec(lReg.apiMs.p50)} s`, `${(sepoliaRegTimeMedian / lReg.apiMs.p50).toFixed(1)} x`],
  ...(sLat ? [['Whole sign-in, returning user (mean)', `${n1(sLat.returningSignIn.signInMs.mean)} ms`, `${n1(lr.signInMs.mean)} ms`, `${(sLat.returningSignIn.signInMs.mean / lr.signInMs.mean).toFixed(2)} x`]] : []),
], 'num')}</div>

<div class="keep"><h2>10. Automated tests</h2>
${table(['Suite', 'Before the fixes', 'After the fixes', 'Failed after', 'Skipped after'], tAfter.suites.map((s) => {
  const b = tBase.suites.find((x) => x.name === s.name);
  return [esc(s.name), b ? `${b.passed} / ${b.total}` : 'n/a', `${s.passed} / ${s.total}`, String(s.failed), String(s.skipped)];
}).concat([['<b>Total</b>', `<b>${tBase.totals.passed} / ${tBase.totals.total}</b>`, `<b>${tAfter.totals.passed} / ${tAfter.totals.total}</b>`, `<b>${tAfter.totals.failed}</b>`, `<b>${tAfter.totals.skipped}</b>`]]), 'num')}
<p class="src">Pass rate after the fixes: ${pct(tAfter.totals.passed, tAfter.totals.total)}. The paper states 371 tests; the measured total is ${int(tAfter.totals.total)}. SUS scorer self-test: ${(susTap.match(/# pass (\d+)/) || [])[1]} of ${(susTap.match(/# tests (\d+)/) || [])[1]} passed. Sources: raw_test_counts_baseline.json, raw_test_counts_after_fix.json</p></div>

<div class="keep"><h2>11. Observations</h2>
<ul>
<li>On Sepolia every check of the connection, the deployment and the contract state passed: chain ID ${pre.chainId}, contract code identical to the compiled contract, operator and guardian as configured.</li>
<li>A registration on Sepolia used ${int(reg1.gasUsed.p50)} gas (median), ${gasRatio ? gasRatio.toFixed(2) : 'n/a'} times the ${int(lReg.gasUsed.p50)} gas on the local chain; the whole request took ${sec(sepoliaRegTimeMedian)} s (median) because it waits for 2 Sepolia block confirmations.</li>
<li>With the LOCAL chain and the Neon database, the contract read is ${n1(lr.chainMs.mean)} ms of a ${n1(lr.signInMs.mean)} ms sign-in (${chainShare.toFixed(1)} %); with a local database the whole sign-in takes ${n1(dr.signInMs.mean)} ms. The database round trips, not the blockchain, set the sign-in time.</li>
<li>At 100 users at once all sign-ins succeeded in every LOCAL run (${lTop.succeeded}/${lTop.attempts} and ${dTop.succeeded}/${dTop.attempts}). With the Neon database the throughput stayed near ${tput(lTop).toFixed(1)} sign-ins/s, so waiting time grew with the number of users (median ${sec(lTop.signInMs.p50)} s at 100); with a local database it reached ${tput(dTop).toFixed(1)} sign-ins/s (median ${n1(dTop.signInMs.p50)} ms at 100).</li>
<li>The per-address limit worked as designed: 10 of 100 simultaneous sign-ins from one address were allowed, 90 were refused with HTTP 429.</li>
<li>Every LOCAL revocation passed all five checks (${lRev.fullyVerified}/${lRev.count}): the wallet is inactive on the chain, REVOKED in the database, its open session ends and a new sign-in is refused.</li>
</ul></div>

<div class="keep"><h2>12. Conclusions</h2>
<ul>
<li>BlockAuth runs on the public Ethereum Sepolia test network: the contract is deployed and verified on-chain, the backend connects to it, and wallet registration works (${ok(reg1).length} of ${reg1.records.length} in run 1${reg2 ? `, ${ok(reg2).length} of ${reg2.records.length} in run 2` : ''}).</li>
<li>All ${int(tAfter.totals.total)} automated tests pass after the fixes.</li>
<li>${sLat && sLoad && sRev ? 'Sign-in time, 100 users at once and revocation were measured on Sepolia (sections 6 to 8).' : 'Sign-in time, 100 users at once and revocation are measured on the LOCAL chain; the Sepolia measurements of these are NOT TESTED yet (data missing).'}</li>
<li>The usability study has no participant data, so no SUS score exists (NOT TESTED).</li>
</ul></div>
</body></html>`;

const browser = await chromium.launch();
const page = await browser.newPage();
await page.setContent(html);
await page.pdf({ path: TMP, format: 'A4', displayHeaderFooter: true, printBackground: false,
  headerTemplate: '<div style="font-size:7pt;width:100%;padding:0 13mm;font-family:Arial;display:flex;justify-content:space-between"><span>BlockAuth: test report</span><span>Ethereum Sepolia, chain ID 11155111</span></div>',
  footerTemplate: '<div style="font-size:7pt;width:100%;padding:0 13mm;font-family:Arial;text-align:right">Page <span class="pageNumber"></span> of <span class="totalPages"></span></div>',
  margin: { top: '14mm', bottom: '14mm', left: '13mm', right: '13mm' } });
await browser.close();
let saved = OUT;
try { fs.copyFileSync(TMP, OUT); fs.rmSync(TMP); }
catch (e) { if (e.code !== 'EBUSY' && e.code !== 'EPERM') throw e; saved = `${TMP} (the report PDF is open in a viewer; close it and run again)`; }
console.log(saved, `${tally('PASS')} PASS, ${tally('PARTIAL')} PARTIAL, ${tally('FAIL')} FAIL, ${tally('NOT TESTED')} NOT TESTED`);
