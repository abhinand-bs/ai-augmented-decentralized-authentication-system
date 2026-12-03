// Builds each evidence page from the raw files in bench/, renders it with headless Chromium and saves it to
// review-evidence/ only after these checks pass: every expected value (derived from the raw files) appears in
// the rendered text, summaries recomputed here by separate code equal the stored ones, nothing overflows
// horizontally, and the written file is a readable PNG.
//   node bench/render.mjs 05          one page at a time (or "pdf" to build the PDF from the saved PNGs)
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { ROOT, BENCH_DIR, readJson, ethers } from './lib.mjs';
import { SUS_ITEMS, susScore, wilcoxonSignedRank } from './sus.mjs';
import { VECTORS, INVALID, WILCOXON } from './sus.vectors.mjs';

const { chromium } = createRequire(path.join(ROOT, 'frontend', 'package.json'))('playwright');
const OUT = path.join(ROOT, 'review-evidence');

// ------------------------------------------------------------------ formatting
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const pathHtml = (s) => esc(s).replace(/([/;])/g, '$1<wbr>');
const ms = (x) => (x === null || x === undefined ? 'n/a' : x.toFixed(1));
const int = (x) => Number(x).toLocaleString('en-US');
const pct = (x) => `${(x * 100).toFixed(1)} %`;
const gwei = (wei) => ethers.formatUnits(BigInt(wei), 'gwei');
const eth = (wei) => ethers.formatEther(BigInt(wei));
const table = (head, rows, cls = '') => `<table class="${cls}"><thead><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${
  rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
const sepoliaBanner = (env) => `<div class="banner">${esc(env.chain.network)}, chain ID ${env.chain.chainId}, contract ${env.chain.contract}. Measured ${esc(env.measuredAt.slice(0, 16).replace("T", " "))} UTC.</div>`;

// ------------------------------------------------------------------ independent cross-checks
function check(cond, what) { if (!cond) throw new Error(`cross-check failed: ${what}`); }
function recheck(values, stored, what) {
  const xs = values.filter((v) => typeof v === 'number').sort((a, b) => a - b);
  check(xs.length === stored.n, `${what} n`);
  if (!xs.length) return;
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  const at = (p) => xs[Math.min(xs.length, Math.max(1, Math.ceil((p * xs.length) / 100))) - 1];
  check(Math.abs(mean - stored.mean) < 1e-6, `${what} mean`);
  check(at(50) === stored.p50 && at(95) === stored.p95 && xs[0] === stored.min && xs.at(-1) === stored.max, `${what} percentiles`);
  if (stored.p99 !== null) check(at(99) === stored.p99, `${what} p99`);
}

// ------------------------------------------------------------------ pages
const pages = {
  '01': () => {
    const m = readJson('requirements_map.json');
    return {
      file: '01_requirements-map.png', title: 'Reviewer requirements mapped to the repository (before this work)',
      sources: ['bench/requirements_map.json'],
      html: `<p>Analysis of commit ${esc(m.commit)} on ${esc(m.analysedAt)}. ${esc(m.note)}</p>${table(['Item', 'Requirement', 'In repository', 'Evidence path', 'What exists'],
        m.rows.map((r) => [esc(r.id), esc(r.requirement), `<b>${r.before.toUpperCase()}</b>`, `<span class="path">${pathHtml(r.evidence)}</span>`, esc(r.detail)]))}`,
      expect: m.rows.map((r) => r.requirement),
    };
  },
  '02': () => {
    const t = readJson('raw_test_counts.json');
    const rows = t.suites.map((s) => [esc(s.name), esc(s.command), int(s.total), int(s.passed), int(s.failed), int(s.skipped)]);
    rows.push(['<b>Total</b>', '', `<b>${int(t.totals.total)}</b>`, `<b>${int(t.totals.passed)}</b>`, `<b>${int(t.totals.failed)}</b>`, `<b>${int(t.totals.skipped)}</b>`]);
    check(t.totals.total === t.suites.reduce((a, s) => a + s.total, 0), 'test total');
    const differs = t.totals.total !== t.paperClaim;
    return {
      file: '02_test-suite-count.png', title: 'Automated test suite: actual counts',
      sources: ['bench/raw_test_counts.json', 'backend/target/surefire-reports', 'backend/target/failsafe-reports', 'bench/raw_tests_*.{txt,json}'],
      html: `<p>Run on ${esc(t.measuredAt.slice(0, 10))} at commit ${esc(t.commit)}. Counts are read from the files each test runner wrote, not from logs.</p>
        ${table(['Suite', 'Command', 'Tests', 'Passed', 'Failed', 'Skipped'], rows, 'num3')}
        <div class="box"><b>Paper states ${t.paperClaim} passing tests. Actual: ${int(t.totals.passed)} of ${int(t.totals.total)} passed${differs ? '.' : '.'}</b>
        ${differs ? ` The count differs, so the paper text must be changed to ${int(t.totals.passed)} (or to the per-suite figures above).` : ''}</div>`,
      expect: [int(t.totals.total), int(t.totals.passed), ...t.suites.map((s) => int(s.total)), String(t.paperClaim)],
    };
  },
  '03': () => {
    const pre = readJson('raw_sepolia_preflight.json');
    const dep = readJson('raw_sepolia_deploy.json');
    const gl = readJson('raw_sepolia_getlogs_check.json');
    const out = fs.existsSync(path.join(BENCH_DIR, 'raw_sepolia_outage.json')) ? readJson('raw_sepolia_outage.json') : null;
    const o = dep.onChain;
    check(dep.ok && o.receiptStatus === 'success' && o.bytecodeMatchesArtifact && pre.chainId === 11155111, 'deployment verified');
    const verifyFailed = /Invalid API Key/.test(dep.output);
    return {
      file: '03_testnet-deployment.png', title: 'Public testnet: Ethereum Sepolia deployment, verified on-chain',
      sources: ['bench/raw_sepolia_preflight.json', 'bench/raw_sepolia_deploy.json', 'bench/raw_sepolia_getlogs_check.json', 'bench/raw_sepolia_outage.json', 'contracts/deployments/sepolia.json'],
      html: `<div class="banner">Ethereum Sepolia (public testnet), chain ID ${pre.chainId}. RPC: Alchemy (${esc(pre.endpointHost)}); the API key is not shown anywhere.</div>
        <h2>RPC endpoint (read-only checks, ${esc(pre.checkedAt)})</h2>
        ${table(['Check', 'Result'], pre.checks.filter((c) => !/PRIVATE_KEY|ETHERSCAN/.test(c.name)).map((c) => [esc(c.name), `${c.ok ? 'OK' : '<b>FAIL</b>'}: ${esc(c.detail)}`]))}
        <h2>WalletRegistry deployment</h2>
        ${table(['Field', 'Value'], [
          ['Contract', `<span class="hash">${dep.record.address}</span>`], ['Deploy transaction', `<span class="hash">${dep.record.transactionHash}</span>`],
          ['Block', int(o.blockNumber)], ['Receipt status', esc(o.receiptStatus)], ['Gas used', int(o.gasUsed)],
          ['Effective gas price', `${gwei(o.effectiveGasPriceWei)} gwei`], ['Cost', `${eth(o.costWei)} SepoliaETH (no monetary value)`],
          ['Code at the address (eth_getCode)', `${int(o.bytecodeBytes)} bytes; ${o.bytecodeMatchesArtifact ? 'identical to the compiled contract' : '<b>DIFFERENT</b>'} (${o.immutableSlotsBlanked} immutable slots compared after blanking)`],
          ['Contract reads', `operator ${o.reads.operator}; guardian ${o.reads.guardian}; delay ${o.reads.delaySeconds} s; paused ${o.reads.paused}`],
          ['Explorer', esc(dep.explorer)],
        ])}
        <h2>Defect found on Sepolia and fixed: event-log scan</h2>
        <p>The backend's chain-request guard read the event log from block 0. ${esc(gl.before.request)}: HTTP ${gl.before.httpStatus}, "${esc(gl.before.error?.message ?? '')}". The guard failed on every run. Fixed: it now starts at the deployment block (BLOCKCHAIN_LOGS_FROM_BLOCK) and reads in pieces (BLOCKCHAIN_LOGS_MAX_RANGE). ${esc(gl.after.request)}: ${gl.after.pieces} pieces, ${gl.after.failedPieces} failed, ${gl.after.logsFound} events read.</p>
        ${out ? `<h2>RPC outage and recovery (${esc(out.testedAt)})</h2>
        ${table(['Step', 'Expected', 'Actual', 'Result'], out.steps.map((s) => [esc(s.name), esc(s.expected), esc(s.ok ? `ok (${s.ms.toFixed(0)} ms)` : s.error), s.pass ? 'PASS' : '<b>FAIL</b>']), 'small')}
        <p class="note">${esc(out.method)}. ${out.cutConnectionsDuringOutage} chain calls were cut during the outage.</p>` : '<h2>RPC outage and recovery</h2><p><b>NOT TESTED yet</b>: it cuts the RPC connection and must not run while the Sepolia measurement is in progress.</p>'}`,
      expect: [dep.record.address, dep.record.transactionHash, int(o.gasUsed), String(gl.before.httpStatus), ...(out ? out.steps.map((s) => s.name) : ['NOT TESTED yet'])],
    };
  },
  '04': () => {
    const env = readJson('raw_sepolia_environment.json');
    const reg = readJson('raw_sepolia_registrations.json');
    const rev = readJson('raw_sepolia_revocations.json');
    const lreg = readJson('raw_registrations.json');
    const lrev = readJson('raw_revocations.json');
    const ok = (r) => r.records.filter((x) => x.status === 'success');
    for (const [r, n] of [[reg, 'sepolia reg'], [rev, 'sepolia rev'], [lreg, 'local reg'], [lrev, 'local rev']]) recheck(ok(r).map((x) => Number(x.gasUsed)), r.gasUsed, `${n} gas`);
    const sorted = (recs, k) => recs.map((x) => BigInt(x[k])).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const range = (recs, k, f) => { const c = sorted(recs, k); return `${f(c[0])} to ${f(c.at(-1))}`; };
    const median = (recs, k) => { const c = sorted(recs, k); return c[Math.ceil(c.length / 2) - 1]; };
    const row = (name, r) => [name, `${ok(r).length} / ${r.records.length}`, int(r.gasUsed.min), int(r.gasUsed.p50), int(r.gasUsed.max),
      range(ok(r), 'effectiveGasPriceWei', gwei), eth(median(ok(r), 'costWei')), range(ok(r), 'costWei', eth)];
    const revRows = rev.records.map((x) => [String(x.i + 1), `<span class="hash">${x.hash}</span>`, int(x.blockNumber), int(x.gasUsed), esc(x.status),
      x.chainAfter?.active === false ? 'inactive' : 'ACTIVE', esc(x.databaseStatusAfter), String(x.oldSessionAfter), esc(String(x.newSignInAfter).replace('verify: ', '')), x.ok ? 'yes' : '<b>NO</b>']);
    const firstReg = ok(reg)[1];
    return {
      file: '04_gas-registration-revocation.png', title: 'Gas per registration and per revocation on Sepolia (from receipts)',
      sources: ['bench/raw_sepolia_registrations.json', 'bench/raw_sepolia_revocations.json', 'bench/raw_registrations.json', 'bench/raw_revocations.json'],
      html: `${sepoliaBanner(env)}
        <p>Each call went through the real API (register: challenge, wallet signature, backend sends <code>registerWallet</code> and waits for 2 confirmations; revoke: admin step-up signature, backend sends <code>revokeWallet</code>). Gas used, gas price and status are read from each receipt. Cost = gas used x effective gas price, in SepoliaETH, which has no monetary value, so no USD figure is given.</p>
        ${table(['Call (Sepolia)', 'Confirmed', 'Gas min', 'Gas median', 'Gas max', 'Effective gas price (gwei)', 'Median cost (SepoliaETH)', 'Cost range (SepoliaETH)'],
          [row('registerWallet', reg), row('revokeWallet', rev)], 'small')}
        <p class="note">Comparison, LOCAL Hardhat node (not a public testnet): registerWallet median ${int(lreg.gasUsed.p50)} gas, revokeWallet median ${int(lrev.gasUsed.p50)} gas. Sepolia charges more gas for the same calls; only the Sepolia figures above answer the reviewer.</p>
        <h2>Revocations on Sepolia: transaction and state afterwards</h2>
        ${table(['#', 'Transaction hash', 'Block', 'Gas used', 'Status', 'Chain after', 'DB after', 'Old session', 'New sign-in', 'All checks'], revRows, 'small')}
        <p class="note">Every hash can be opened at https://sepolia.etherscan.io/tx/&lt;hash&gt;; all ${reg.records.length} registration hashes are in bench/raw_sepolia_registrations.json (for example ${firstReg.hash}). Transaction type ${firstReg.type} (EIP-1559); gas limit sent ${int(firstReg.gasLimit)} (registration), ${int(ok(rev)[0].gasLimit)} (revocation).</p>`,
      expect: [int(reg.gasUsed.p50), int(rev.gasUsed.p50), int(lreg.gasUsed.p50), ...rev.records.map((x) => x.hash)],
    };
  },
  '05': () => {
    const env = readJson('raw_sepolia_environment.json');
    const L = readJson('raw_sepolia_signin_latency.json');
    const N = readJson('raw_signin_latency.json');
    const D = readJson('raw_localdb_signin_latency.json');
    for (const [k, list] of [['firstSignIn', L.records.firstSignIn], ['returningSignIn', L.records.returningSignIn]]) {
      for (const f of ['signInMs', 'verifyMs', 'chainMs']) recheck(list.filter((x) => x.ok).map((x) => x[f]), L[k][f], `sepolia ${k} ${f}`);
    }
    const stages = [['challengeMs', 'Challenge request (POST /api/auth/challenge)'], ['signMs', 'Signature (programmatic wallet, EIP-191)'],
      ['verifyMs', 'Verification + session issue (POST /api/auth/verify)'], ['chainMs', '  of which chain read (eth_call to Alchemy)'],
      ['verifyServerExChainMs', '  of which rest of verify (DB, trust score, session)'], ['signInMs', 'Total sign-in (CSRF if needed + the three steps)'],
      ['sessionCheckMs', 'First authenticated request (GET /api/users/me)']];
    const block = (name, s) => `<h2>${name}: ${s.succeeded} of ${s.attempts} succeeded${s.failed ? `, ${s.failed} failed` : ''}</h2>${table(['Stage', 'n', 'Mean', 'SD', 'p50', 'p95', 'p99', 'Min', 'Max'],
      stages.map(([k, label]) => [esc(label).replace(/^ {2}/, '&nbsp;&nbsp;&nbsp;&nbsp;'), String(s[k].n), ms(s[k].mean), ms(s[k].sd), ms(s[k].p50), ms(s[k].p95), ms(s[k].p99), ms(s[k].min), ms(s[k].max)]), 'num-right')}`;
    const cmp = (name, s) => [name, String(s.signInMs.n), ms(s.signInMs.mean), ms(s.signInMs.p50), ms(s.signInMs.p95), ms(s.chainMs.p50)];
    const w = L.warmupDiscarded;
    return {
      file: '05_signin-latency.png', title: 'Sign-in latency on Sepolia, sequential (milliseconds)',
      sources: ['bench/raw_sepolia_signin_latency.json', 'bench/raw_rpc_calls.jsonl', 'bench/raw_signin_latency.json', 'bench/raw_localdb_signin_latency.json'],
      html: `${sepoliaBanner(env)}
        <p>One sign-in at a time against the backend jar (profile prod) on Ethereum Sepolia via Alchemy, with the Neon <code>test</code> database (${esc(env.database.region)}); load generator and backend on the same machine (${esc(env.cpu.trim())}). Method: ${esc(L.method)}. Chain time is measured by a pass-through JSON-RPC proxy. p99 only for n of at least 100. Percentiles: nearest rank.</p>
        <p>Warm-up: ${w.attempts} sign-ins, reported and discarded (total mean ${ms(w.signInMs.mean)} ms, max ${ms(w.signInMs.max)} ms).</p>
        ${block('Returning user, same browser (device known)', L.returningSignIn)}
        ${block('First sign-in on a new browser (new device)', L.firstSignIn)}
        <h2>Comparison: returning user, total sign-in</h2>
        ${table(['Run', 'n', 'Mean', 'p50', 'p95', 'Chain read p50'], [cmp('Sepolia (Alchemy) + Neon database', L.returningSignIn),
          cmp('LOCAL Hardhat node + Neon database', N.returningSignIn), cmp('LOCAL Hardhat node + local PostgreSQL', D.returningSignIn)], 'num-right')}
        <p class="note">The two LOCAL rows are not public-testnet results; they separate the chain's and the database's share of the time.</p>`,
      expect: [ms(L.returningSignIn.signInMs.mean), ms(L.returningSignIn.signInMs.p95), ms(L.firstSignIn.signInMs.p50), ms(L.returningSignIn.chainMs.p50), ms(N.returningSignIn.signInMs.mean), ms(D.returningSignIn.signInMs.mean)],
    };
  },
  '06': () => {
    const env = readJson('raw_sepolia_environment.json');
    const L = readJson('raw_sepolia_load.json');
    const N = readJson('raw_load.json');
    const D = readJson('raw_localdb_load.json');
    for (const s of [...L.stages, ...N.stages, ...D.stages]) {
      const recs = s.records.flat();
      check(recs.length === s.attempts && recs.filter((x) => x.ok).length === s.succeeded, `load ${s.concurrentUsers} counts`);
      recheck(recs.filter((x) => x.ok).map((x) => x.signInMs), s.signInMs, `load ${s.concurrentUsers} latency`);
    }
    const tp = (xs) => `${(xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(1)}`;
    const errs = (e) => (Object.keys(e).length ? Object.entries(e).map(([k, v]) => `${esc(k)}: ${v}`).join('<br>') : 'none');
    const logs = (s) => s.backendLog.reduce((a, l) => ({ e: a.e + l.errorLines, p: a.p + l.poolTimeouts }), { e: 0, p: 0 });
    const rpcErr = (s) => s.rpc.reduce((a, r) => a + r.errors, 0);
    const rows = L.stages.map((s) => [String(s.concurrentUsers), String(s.attempts), String(s.succeeded), String(s.failed), pct(s.successRate),
      ms(s.signInMs.mean), ms(s.signInMs.p50), ms(s.signInMs.p95), ms(s.signInMs.p99), ms(s.signInMs.min), ms(s.signInMs.max),
      tp(s.throughputPerSec), `${logs(s).e} / ${logs(s).p}`, String(rpcErr(s)), errs(s.errors)]);
    const at100 = (name, s) => [name, `${s.succeeded} / ${s.attempts}`, ms(s.signInMs.p50), ms(s.signInMs.p95), ms(s.signInMs.max), tp(s.throughputPerSec)];
    const c = L.singleAddressControl;
    const top = L.stages.at(-1);
    return {
      file: '06_load-100-concurrent.png', title: 'Concurrent sign-ins on Sepolia: ramp to 100 (milliseconds)',
      sources: ['bench/raw_sepolia_load.json', 'bench/raw_load.json', 'bench/raw_localdb_load.json', 'bench/raw_backend.log', 'bench/raw_rpc_calls.jsonl'],
      html: `${sepoliaBanner(env)}
        <p>Method: ${esc(L.method)}. A sign-in is off-chain signature verification plus one chain read (eth_call to Alchemy); no transaction is sent, so 100 concurrent sign-ins are 100 concurrent reads, not 100 transactions. Database: Neon <code>test</code> branch, connection pool 5 (shipped default).</p>
        ${table(['Users at once', 'Attempts', 'OK', 'Failed', 'Success', 'Mean', 'p50', 'p95', 'p99', 'Min', 'Max', 'Sign-ins/s', 'Backend ERROR / pool-timeout lines', 'RPC errors', 'Errors (stage: HTTP code)'], rows, 'small num-right')}
        <div class="box"><b>100 concurrent on Sepolia: ${top.succeeded} of ${top.attempts} sign-ins succeeded (${pct(top.successRate)}) over ${top.rounds} rounds; p95 ${ms(top.signInMs.p95)} ms, max ${ms(top.signInMs.max)} ms.</b></div>
        <h2>Comparison at 100 users at once</h2>
        ${table(['Run', 'OK', 'p50', 'p95', 'Max', 'Sign-ins/s'], [at100('Sepolia (Alchemy) + Neon database', top), at100('LOCAL Hardhat node + Neon database', N.stages.at(-1)), at100('LOCAL Hardhat node + local PostgreSQL', D.stages.at(-1))], 'num-right')}
        <h2>Control on Sepolia: 100 at once from ONE client address</h2>
        <p>${c.succeeded} of ${c.attempts} succeeded; ${errs(c.errors)}. This is the per-address limit (10 sign-ins per minute per address) working as designed, not a capacity limit.</p>
        <p class="note">Latency over successful sign-ins only. Sign-ins/s = successful sign-ins / wall time of the round, mean of ${top.rounds} rounds. The LOCAL rows are not public-testnet results. The load generator runs on the same machine as the backend.</p>`,
      expect: [String(top.succeeded), ms(top.signInMs.p95), ...L.stages.map((s) => ms(s.signInMs.p50))],
    };
  },
  '07': () => ({
    file: '07_usability-protocol.png', title: 'Usability study protocol (prepared)',
    sources: ['docs/USABILITY_PROTOCOL.md', 'bench/usability_responses.csv', 'bench/sus.mjs'],
    html: `<div class="box"><b>Password-login condition not pursued:</b> BlockAuth has no password login (wallet-only by design), and the project owner decided not to build one. The protocol and the SUS scorer are kept for a later study.</div>
      ${table(['Element', 'Design'], [
        ['Design', 'Within-subjects; counterbalanced order: odd IDs BlockAuth first (BA-PW), even IDs password first (PW-BA)'],
        ['Participants', '10-15 adults, even number preferred; anonymous IDs P01..P15; no names, e-mail, screen or voice recorded'],
        ['Consent', 'Read-aloud consent with right to stop and to have answers deleted; check institutional ethics approval'],
        ['Tasks (both systems)', 'T1 register, T2 sign in, T3 sign out, T4 end a lost device\'s session; 5-minute limit per task'],
        ['Measures', 'Task done (0/1), time on task (s), errors, assists, 10-item SUS (1-5) after each system'],
        ['Help rule', 'Same for both: repeat the task wording; after 2 minutes one scripted hint'],
        ['Analysis', 'SUS per participant; mean, median, SD, 95 % CI (t); exact Wilcoxon signed-rank on paired scores'],
        ['Known bias', 'MetaMask is installed and an empty wallet created by the facilitator; wallet setup is not timed'],
      ])}
      <h2>SUS items (standard wording; odd items positive, even items negative)</h2><ol class="sus">${SUS_ITEMS.map((q) => `<li>${esc(q)}</li>`).join('')}</ol>`,
    expect: [SUS_ITEMS[0], SUS_ITEMS[9]],
  }),
  '08': () => {
    const tap = fs.readFileSync(path.join(BENCH_DIR, 'raw_sus_tests.tap'), 'utf8');
    const n = (k) => Number(tap.match(new RegExp(`# ${k} (\\d+)`))[1]);
    for (const v of VECTORS) check(susScore(v.answers) === v.expected, 'vector');
    for (const w of WILCOXON) check(wilcoxonSignedRank(w.a, w.b).p === w.p, 'wilcoxon');
    return {
      file: '08_sus-scorer-validation.png', title: 'SUS scorer validation',
      sources: ['bench/sus.vectors.mjs', 'bench/sus.test.mjs', 'bench/raw_sus_tests.tap'],
      html: `<div class="banner">SCORER TEST DATA, NOT PARTICIPANT RESULTS</div>
        <p>Scoring: odd items (answer - 1), even items (5 - answer), sum x 2.5. Test run <code>node --test bench/sus.test.mjs</code>: <b>${n('tests')} tests, ${n('pass')} passed, ${n('fail')} failed</b>.</p>
        ${table(['Answers to items 1-10', 'Hand calculation', 'Expected', 'Scorer'], VECTORS.map((v) => [v.answers.join(' '), esc(v.byHand), String(v.expected), String(susScore(v.answers))]))}
        <p>Rejected inputs (scorer throws): ${INVALID.map((v) => esc(v.why)).join('; ')}.</p>
        <h2>Exact Wilcoxon signed-rank (two-sided)</h2>
        ${table(['Pairs (a vs b)', 'Hand calculation', 'Expected p', 'Computed p'], WILCOXON.map((w) => [`${w.a.join(',')} vs ${w.b.join(',')}`, esc(w.byHand), String(w.p), String(wilcoxonSignedRank(w.a, w.b).p)]))}`,
      expect: [...VECTORS.map((v) => v.byHand), `${n('pass')} passed`],
    };
  },
  '09': () => {
    const s = readJson('raw_usability_status.json');
    check(s.results === null || s.validParticipants >= 10, 'no SUS below 10');
    return {
      file: '09_usability-results-or-status.png', title: 'Usability study: results status',
      sources: ['bench/raw_usability_status.json', 'bench/usability_responses.csv'],
      html: `<div class="box big"><b>${esc(s.status)}</b></div>
        ${table(['Field', 'Value'], [['Data file', esc(s.source)], ['Rows in file', String(s.rowsInFile)], ['Valid participants', String(s.validParticipants)],
          ['Invalid rows', String(s.invalidRows.length)], ['Minimum before any SUS score is shown', String(s.minimumForResults)], ['Checked at (UTC)', esc(s.analysedAt)]])}
        <p>No SUS score, mean or comparison is shown because no real participant data has been collected. To produce results: provide a comparison condition (see 07), run sessions with 10-15 participants, enter one row each, then <code>node bench/sus.mjs analyse</code>.</p>`,
      expect: [s.status, `${s.validParticipants}`],
    };
  },
};

// ------------------------------------------------------------------ page 10 is built from the others' raw files
pages['10'] = () => {
  const t = readJson('raw_test_counts.json');
  const reg = readJson('raw_sepolia_registrations.json');
  const rev = readJson('raw_sepolia_revocations.json');
  const L = readJson('raw_sepolia_signin_latency.json');
  const load = readJson('raw_sepolia_load.json');
  const dep = readJson('raw_sepolia_deploy.json');
  const outage = readJson('raw_sepolia_outage.json');
  const gl = readJson('raw_sepolia_getlogs_check.json');
  const u = readJson('raw_usability_status.json');
  const top = load.stages.at(-1);
  const maxAllOk = Math.max(0, ...load.stages.filter((s) => s.failed === 0).map((s) => s.concurrentUsers));
  const r = L.returningSignIn.signInMs;
  const okRecs = (x) => x.records.filter((y) => y.status === 'success');
  const medCost = (x) => { const c = okRecs(x).map((y) => BigInt(y.costWei)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)); return eth(c[Math.ceil(c.length / 2) - 1]); };
  const verifyFailed = /Invalid API Key/.test(dep.output);
  const rows = [
    ['1a Sign-in latency', 'DONE on Sepolia', `Returning user n=${r.n}: mean ${ms(r.mean)} ms, p95 ${ms(r.p95)} ms; chain read p50 ${ms(L.returningSignIn.chainMs.p50)} ms`, '05'],
    ['1b Gas per registration', 'DONE on Sepolia', `${reg.gasUsed.n} tx; gas median ${int(reg.gasUsed.p50)}; median cost ${medCost(reg)} SepoliaETH`, '04'],
    ['1b Gas per revocation', 'DONE on Sepolia', `${rev.gasUsed.n} tx; gas median ${int(rev.gasUsed.p50)}; median cost ${medCost(rev)} SepoliaETH; ${rev.fullyVerified}/${rev.count} post-revocation checks passed`, '04'],
    ['1c 100 concurrent sign-ins', 'DONE on Sepolia', `100 at once: ${top.succeeded}/${top.attempts} OK, p95 ${ms(top.signInMs.p95)} ms, ${(top.throughputPerSec.reduce((a, b) => a + b, 0) / top.throughputPerSec.length).toFixed(1)} sign-ins/s; highest level with no failure: ${maxAllOk}`, '06'],
    ['1 Public testnet', 'DONE', `WalletRegistry at ${dep.record.address}, block ${dep.record.blockNumber}, code verified on-chain`, '03'],
    ['1 RPC outage and recovery', outage.allPassed ? 'PASS' : 'FAIL', `${outage.steps.filter((s) => s.pass).length}/${outage.steps.length} steps passed`, '03'],
    ['1 Defect: event-log scan on Sepolia', 'FIXED', `Was HTTP ${gl.before.httpStatus} on every run; now ${gl.after.pieces} pieces, ${gl.after.failedPieces} failed`, '03'],
    ['1d Test count', `${int(t.totals.passed)}/${int(t.totals.total)} passed`, `Paper says ${t.paperClaim}: text must change`, '02'],
    ['2 Usability kit + SUS scorer', 'DONE', 'Protocol, CSV template, scorer with hand-checked tests', '07, 08'],
    ['2 Password-login condition', 'NOT PURSUED', 'BlockAuth has no password login; the project owner decided not to build one', '07'],
    ['2 SUS results', 'PENDING HUMAN DATA', `${u.validParticipants} participants collected; no score shown`, '09'],
  ];
  return {
    file: '10_final-compliance-summary.png', title: 'Reviewer comments: compliance summary',
    sources: ['bench/raw_*.json'],
    html: `${table(['Requirement', 'Status', 'Result', 'Evidence'], rows.map((x) => x.map(esc)))}
      <p class="note">Network: Ethereum Sepolia (public testnet), chain ID 11155111, via Alchemy. Every figure on these pages is generated from the raw files in bench/ by bench/render.mjs.</p>`,
    expect: [ms(r.mean), int(reg.gasUsed.p50), int(rev.gasUsed.p50), `${top.succeeded}/${top.attempts}`, dep.record.address],
  };
};

// ------------------------------------------------------------------ render one page
const CSS = `
*{box-sizing:border-box} body{margin:0;background:#fff;color:#000;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5}
main{width:1280px;padding:48px} h1{font-size:26px;margin:0 0 8px} h2{font-size:18px;margin:32px 0 8px}
.meta{color:#444;font-size:13px;margin:0 0 24px;border-bottom:1px solid #999;padding-bottom:16px}
p{margin:8px 0 16px} table{border-collapse:collapse;width:100%;margin:8px 0 16px} th,td{border-bottom:1px solid #bbb;padding:8px;text-align:left;vertical-align:top}
th{border-bottom:2px solid #000;font-weight:bold} table.small{font-size:13px} table.small th,table.small td{padding:6px}
table.num-right td:not(:first-child),table.num-right th:not(:first-child){text-align:right}
table.num3 td:nth-child(n+3),table.num3 th:nth-child(n+3){text-align:right}
.path,code{font-family:Arial,Helvetica,sans-serif;overflow-wrap:anywhere} code{font-weight:bold}
.banner{border:2px solid #000;padding:8px 16px;font-weight:bold;margin:0 0 16px}
.box{border:1px solid #000;padding:16px;margin:16px 0} .box.big{font-size:22px}
.hash{white-space:nowrap}
.note{color:#333;font-size:13px} ol{margin:8px 0 16px;padding-left:24px} footer{margin-top:32px;border-top:1px solid #999;padding-top:8px;font-size:12px;color:#444}`;

async function renderOne(key, browser) {
  const p = pages[key]();
  const env = fs.existsSync(path.join(BENCH_DIR, 'raw_environment.json')) ? readJson('raw_environment.json') : null;
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>${CSS}</style></head><body><main>
    <h1>${esc(p.title)}</h1><div class="meta">BlockAuth reviewer evidence ${key}/10. Sources: ${p.sources.map(esc).join(', ')}.${env ? ` Commit ${env.commit.slice(0, 7)}.` : ''}</div>
    ${p.html}<footer>Generated ${new Date().toISOString()} by bench/render.mjs from the raw files above; every measured value on this page comes from those files, none was typed by hand.</footer></main></body></html>`;
  const page = await browser.newPage({ viewport: { width: 1280, height: 100 }, deviceScaleFactor: 1.5 });
  await page.setContent(html);
  const text = await page.innerText('body');
  const missing = p.expect.filter((s) => !text.includes(s));
  if (missing.length) throw new Error(`${p.file}: values not on page: ${missing.join(' | ')}`);
  const overflow = await page.evaluate(() => [...document.querySelectorAll('main, main *')].filter((el) => el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflow !== 'visible').length
    + (document.documentElement.scrollWidth > window.innerWidth ? 1 : 0));
  const wide = await page.evaluate(() => document.querySelector('main').scrollWidth > 1280);
  if (overflow || wide) throw new Error(`${p.file}: horizontal overflow`);
  fs.mkdirSync(OUT, { recursive: true });
  const tmp = path.join(BENCH_DIR, `.tmp-${p.file}`);
  await page.screenshot({ path: tmp, fullPage: true });
  await page.close();
  const buf = fs.readFileSync(tmp);
  if (buf.subarray(1, 4).toString() !== 'PNG' || buf.length < 20000) throw new Error(`${p.file}: not a valid PNG`);
  fs.renameSync(tmp, path.join(OUT, p.file));
  console.log(`${p.file} saved (${buf.readUInt32BE(16)}x${buf.readUInt32BE(20)} px, ${Math.round(buf.length / 1024)} KB); ${p.expect.length} values checked`);
}

async function buildPdf(browser) {
  const files = fs.readdirSync(OUT).filter((f) => /^\d\d_.*\.png$/.test(f)).sort();
  const imgs = files.map((f) => `<div class="pg"><img src="data:image/png;base64,${fs.readFileSync(path.join(OUT, f)).toString('base64')}"></div>`).join('');
  const page = await browser.newPage();
  await page.setContent(`<!doctype html><html><head><style>@page{size:A4;margin:12mm}body{margin:0}.pg{page-break-after:always;height:273mm;display:flex;align-items:flex-start;justify-content:center}.pg:last-child{page-break-after:auto}img{max-width:100%;max-height:273mm;object-fit:contain;filter:grayscale(1)}</style></head><body>${imgs}</body></html>`);
  await page.pdf({ path: path.join(OUT, 'BlockAuth_Reviewer_Evidence.pdf'), format: 'A4', printBackground: true, margin: { top: '12mm', bottom: '12mm', left: '12mm', right: '12mm' } });
  console.log(`PDF saved with ${files.length} pages`);
}

const keys = process.argv.slice(2);
const browser = await chromium.launch();
try {
  for (const k of keys) {
    if (k === 'pdf') await buildPdf(browser);
    else if (pages[k]) await renderOne(k, browser);
    else throw new Error(`unknown page ${k}`);
  }
}
finally { await browser.close(); }
