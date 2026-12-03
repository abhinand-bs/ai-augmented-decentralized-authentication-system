// BlockAuth performance measurements against a running backend (start-backend.mjs) and chain node.
// Phases: environment record, registrations (gas), sequential sign-in latency, concurrent sign-in load,
// revocations (gas + post-revocation checks). Every number written comes from a timed request or a receipt.
//   node bench/perf.mjs            BENCH_BASE (http://127.0.0.1:18080), BENCH_RPC (node, read directly)
// Wallet keys are generated in memory for this run and never written anywhere.
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import {
  ethers, ROOT, BENCH_DIR, ADMIN_KEY_FILE, readEnvFile, writeJson, summarize, rpc, txFacts,
  Browser, signIn, register, logout, clientIp, ApiError,
} from './lib.mjs';

const BASE = process.env.BENCH_BASE || 'http://127.0.0.1:18080';
const RPC = process.env.BENCH_CHAIN === 'sepolia' ? readEnvFile().SEPOLIA_RPC_URL : process.env.BENCH_RPC || 'http://127.0.0.1:8545';
const env = readEnvFile();
// BENCH_CHAIN=sepolia: the Sepolia deployment; receipts are read from SEPOLIA_RPC_URL (never printed).
const SEPOLIA = process.env.BENCH_CHAIN === 'sepolia';
const CONTRACT = SEPOLIA ? JSON.parse(fs.readFileSync(path.join(ROOT, 'contracts', 'deployments', 'sepolia.json'), 'utf8')).address : env.CONTRACT_ADDRESS;
const CHAIN_ID = SEPOLIA ? 11155111 : Number(env.BLOCKCHAIN_CHAIN_ID);
const ORIGIN = env.APP_ORIGIN;
const LOAD_WALLETS = 100;
// BENCH_TAG=localdb writes raw_localdb_*.json instead, for the supplementary run against a local PostgreSQL.
const TAG = process.env.BENCH_TAG ? `${process.env.BENCH_TAG}_` : '';
const out = (name, data) => writeJson(name.replace(/^raw_/, `raw_${TAG}`), data);
const REVOKE_WALLETS = 12;
const STAGES = [1, 5, 10, 25, 50, 75, 100];
const ROUNDS = 3;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Chain writes wait for confirmations (BLOCKCHAIN_RECEIPT_TIMEOUT 120 s on Sepolia), so their client timeout is longer.
const browser = (ip, label, timeoutMs = 60000) => new Browser({ base: BASE, origin: ORIGIN, ip, label, timeoutMs });
const WRITE_TIMEOUT_MS = 180000;
const errKey = (e) => (e instanceof ApiError ? `${e.stage}: ${e.status === 0 ? '' : 'HTTP ' + e.status + ' '}${e.code ?? ''}`.trim() : `unexpected: ${e.message}`);
const backendLog = path.join(BENCH_DIR, 'raw_backend.log');
const logSize = () => fs.statSync(backendLog).size;
function logSlice(from, to) {
  const fd = fs.openSync(backendLog, 'r');
  const buf = Buffer.alloc(to - from);
  fs.readSync(fd, buf, 0, buf.length, from);
  fs.closeSync(fd);
  const lines = buf.toString('utf8').split(/\r?\n/);
  return {
    errorLines: lines.filter((l) => / ERROR /.test(l)).length,
    warnLines: lines.filter((l) => / WARN /.test(l)).length,
    poolTimeouts: lines.filter((l) => /Connection is not available|request timed out after/.test(l)).length,
    sampleErrors: [...new Set(lines.filter((l) => / ERROR /.test(l)).map((l) => l.replace(/^.*? ERROR \d+ --- \[[^\]]*\] /, '').slice(0, 160)))].slice(0, 5),
  };
}

// ------------------------------------------------------------------ environment
const chainId = Number(BigInt(await rpc(RPC, 'eth_chainId')));
const dbHost = (env.TEST_DB_URL.match(/\/\/([^/:?]+)/) || [])[1] || '';
const environment = {
  measuredAt: new Date().toISOString(),
  commit: execSync('git rev-parse HEAD', { cwd: ROOT }).toString().trim(),
  workingTreeChanges: execSync('git status --porcelain', { cwd: ROOT }).toString().trim().split('\n').filter(Boolean).length,
  os: `${os.type()} ${os.release()} ${os.arch()}`, cpu: os.cpus()[0].model, logicalCpus: os.cpus().length,
  memoryGb: Math.round(os.totalmem() / 2 ** 30),
  node: process.version, java: execSync('java -version 2>&1').toString().split('\n')[0].trim(),
  backend: `${BASE} (jar, profile prod, forwarded headers from trusted 127.0.0.1, in-memory sessions and limits, DB pool default 5)`,
  chain: { network: chainId === 31337 ? 'LOCAL Hardhat node (not a public testnet)' : chainId === 11155111 ? 'Ethereum Sepolia (public testnet)' : `chain ${chainId}`, chainId, rpc: SEPOLIA ? 'Alchemy eth-sepolia.g.alchemy.com via timing proxy :8547' : 'http://127.0.0.1:8545 via timing proxy :8547', contract: CONTRACT },
  database: process.env.BENCH_TAG === 'localdb' ? { kind: 'local PostgreSQL 16 (Docker, same machine)', region: 'localhost' } : { kind: 'Neon PostgreSQL, `test` branch', region: (dbHost.match(/\.([a-z]{2}-[a-z]+-\d)\.aws/) || [])[1] || 'unknown' },
  loadGenerator: 'same machine as backend, chain node and proxy (Node fetch, one process)',
};
if (chainId !== CHAIN_ID) throw new Error(`node chain ${chainId} != configured ${CHAIN_ID}`);
out('raw_environment.json', environment);
console.log('environment recorded', environment.chain.network, environment.database);

// ------------------------------------------------------------------ registrations
const admin = new ethers.Wallet(fs.readFileSync(ADMIN_KEY_FILE, 'utf8').trim());
// Two spare wallets per group: a registration that fails is recorded, and the phases use registered wallets only.
const SPARE = 2;
let loadWallets = Array.from({ length: LOAD_WALLETS + SPARE }, () => ethers.Wallet.createRandom());
let revokeWallets = Array.from({ length: REVOKE_WALLETS + SPARE }, () => ethers.Wallet.createRandom());
const registrations = [];
const toRegister = [['admin', admin], ...loadWallets.map((w) => ['load', w]), ...revokeWallets.map((w) => ['revoke-target', w])];
for (const [i, [group, w]] of toRegister.entries()) {
  const b = browser(clientIp(10, i), `reg-${i}`, WRITE_TIMEOUT_MS);
  try {
    const r = await register(b, w);
    registrations.push({ i, group, wallet: w.address, role: r.role, apiMs: r.apiMs, ...(await txFacts(RPC, r.transactionHash)) });
  }
  catch (e) { registrations.push({ i, group, wallet: w.address, error: errKey(e) }); }
  if (i % 20 === 0) console.log(`registered ${i + 1}/${toRegister.length}`);
}
const regOk = registrations.filter((r) => r.status === 'success');
out('raw_registrations.json', {
  network: environment.chain, count: registrations.length, succeeded: regOk.length, records: registrations,
  gasUsed: summarize(regOk.map((r) => Number(r.gasUsed))), apiMs: summarize(regOk.map((r) => r.apiMs)),
});
console.log('registrations', regOk.length, '/', registrations.length);
const registered = new Set(regOk.map((r) => r.wallet));
if (!registered.has(admin.address)) throw new Error('the admin registration failed; see raw_registrations.json');
loadWallets = loadWallets.filter((w) => registered.has(w.address)).slice(0, LOAD_WALLETS);
revokeWallets = revokeWallets.filter((w) => registered.has(w.address)).slice(0, REVOKE_WALLETS);
if (loadWallets.length < LOAD_WALLETS || revokeWallets.length < REVOKE_WALLETS) throw new Error('too many registrations failed; see raw_registrations.json');

// ------------------------------------------------------------------ sequential sign-in latency
const WARMUP = 5;
const MEASURED = 50;
const latency = { warmup: [], firstSignIn: [], returningSignIn: [] };
const latencyBrowsers = [];
async function measured(list, b, w, label) {
  try { list.push({ label, wallet: w.address, ok: true, ...(await signIn(b, w)) }); }
  catch (e) { list.push({ label, wallet: w.address, ok: false, error: errKey(e) }); }
}
for (let i = 0; i < WARMUP + MEASURED; i++) {
  const b = browser(clientIp(11, i), `lat-${i}`);
  latencyBrowsers.push(b);
  await measured(i < WARMUP ? latency.warmup : latency.firstSignIn, b, loadWallets[i], i < WARMUP ? 'warm-up' : 'first sign-in, new browser');
  await logout(b);
}
for (let i = WARMUP; i < WARMUP + MEASURED; i++) {
  await measured(latency.returningSignIn, latencyBrowsers[i], loadWallets[i], 'returning user, same browser');
  await logout(latencyBrowsers[i]);
}
// Chain time per sign-in: the getWalletStatus eth_call(s) for that wallet seen by the proxy during its verify call.
await sleep(500);
const rpcCalls = fs.readFileSync(path.join(BENCH_DIR, 'raw_rpc_calls.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
for (const list of [latency.warmup, latency.firstSignIn, latency.returningSignIn]) {
  for (const s of list.filter((x) => x.ok)) {
    const needle = s.wallet.slice(2).toLowerCase();
    const calls = rpcCalls.filter((c) => c.method === 'eth_call' && c.data?.toLowerCase().includes(needle)
      && c.startEpoch >= s.verifyStartEpoch - 2 && c.startEpoch <= s.verifyEndEpoch + 2);
    s.chainCalls = calls.length;
    s.chainMs = calls.length ? calls.reduce((t, c) => t + c.ms, 0) : null;
    s.verifyServerExChainMs = s.chainMs === null ? null : s.verifyMs - s.chainMs;
  }
}
const stageSummary = (list) => {
  const ok = list.filter((x) => x.ok);
  const out = { attempts: list.length, succeeded: ok.length, failed: list.length - ok.length };
  for (const k of ['csrfMs', 'challengeMs', 'signMs', 'verifyMs', 'chainMs', 'verifyServerExChainMs', 'signInMs', 'sessionCheckMs']) out[k] = summarize(ok.map((x) => x[k]));
  out.errors = Object.fromEntries(Object.entries(list.filter((x) => !x.ok).reduce((m, x) => ({ ...m, [x.error]: (m[x.error] || 0) + 1 }), {})));
  return out;
};
out('raw_signin_latency.json', {
  network: environment.chain, method: 'sequential, one sign-in at a time; programmatic wallet (ethers signMessage, EIP-191); human wallet pop-up time excluded',
  warmupDiscarded: stageSummary(latency.warmup), firstSignIn: stageSummary(latency.firstSignIn), returningSignIn: stageSummary(latency.returningSignIn),
  records: latency,
});
console.log('latency done', stageSummary(latency.returningSignIn).signInMs);

// ------------------------------------------------------------------ concurrent load
const load = { stages: [], singleAddressControl: null };
async function burst(n, ipGroup, ipFor) {
  const bs = Array.from({ length: n }, (_, i) => browser(ipFor(i), `load-${n}-${i}`));
  let inFlight = 0;
  let peak = 0;
  const logFrom = logSize();
  const rpcFrom = Date.now();
  const t0 = performance.now();
  const results = await Promise.all(bs.map(async (b, i) => {
    inFlight++; peak = Math.max(peak, inFlight);
    const s = performance.now();
    try { const r = await signIn(b, loadWallets[i]); return { ok: true, ...r }; }
    catch (e) { return { ok: false, error: errKey(e), msToFailure: performance.now() - s }; }
    finally { inFlight--; }
  }));
  const wallMs = performance.now() - t0;
  const rpcTo = Date.now();
  await sleep(300);
  const log = logSlice(logFrom, logSize());
  const calls = fs.readFileSync(path.join(BENCH_DIR, 'raw_rpc_calls.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    .filter((c) => c.startEpoch >= rpcFrom && c.startEpoch <= rpcTo);
  // Untimed clean-up so the next burst starts from the same state.
  for (let i = 0; i < bs.length; i += 10) await Promise.all(bs.slice(i, i + 10).map((b, j) => (results[i + j].ok ? logout(b).catch(() => {}) : null)));
  return {
    requested: n, peakInFlight: peak, wallMs, results, backendLog: log,
    rpc: { calls: calls.length, errors: calls.filter((c) => c.error).length, ms: summarize(calls.map((c) => c.ms)) },
  };
}
for (const [si, n] of STAGES.entries()) {
  const rounds = [];
  for (let r = 0; r < ROUNDS; r++) {
    rounds.push(await burst(n, 0, (i) => clientIp(20 + si * ROUNDS + r, i)));
    await sleep(3000);
  }
  const all = rounds.flatMap((x) => x.results);
  const ok = all.filter((x) => x.ok);
  const errors = all.filter((x) => !x.ok).reduce((m, x) => ({ ...m, [x.error]: (m[x.error] || 0) + 1 }), {});
  load.stages.push({
    concurrentUsers: n, rounds: ROUNDS, attempts: all.length, succeeded: ok.length, failed: all.length - ok.length,
    successRate: ok.length / all.length, peakInFlight: Math.max(...rounds.map((x) => x.peakInFlight)),
    signInMs: summarize(ok.map((x) => x.signInMs)), verifyMs: summarize(ok.map((x) => x.verifyMs)),
    challengeMs: summarize(ok.map((x) => x.challengeMs)), msToFailure: summarize(all.filter((x) => !x.ok).map((x) => x.msToFailure)),
    roundWallMs: rounds.map((x) => x.wallMs), throughputPerSec: rounds.map((x) => x.results.filter((y) => y.ok).length / (x.wallMs / 1000)),
    errors, backendLog: rounds.map((x) => x.backendLog), rpc: rounds.map((x) => x.rpc), records: rounds.map((x) => x.results),
  });
  console.log(`load ${n}: ${ok.length}/${all.length} ok`, errors);
}
// Control: 100 at once from ONE client address, to show the per-address limit (10 sign-ins/min) at work.
const ctl = await burst(100, 0, () => clientIp(90, 1));
load.singleAddressControl = {
  concurrentUsers: 100, attempts: 100, succeeded: ctl.results.filter((x) => x.ok).length,
  errors: ctl.results.filter((x) => !x.ok).reduce((m, x) => ({ ...m, [x.error]: (m[x.error] || 0) + 1 }), {}),
  wallMs: ctl.wallMs, backendLog: ctl.backendLog, records: ctl.results,
};
out('raw_load.json', { network: environment.chain, method: 'each simulated user = fresh browser with its own client address (X-Forwarded-For from the trusted local proxy) running csrf, challenge, programmatic signature, verify (incl. one eth_call) and one authenticated request; all users of a round start together; 3 rounds per level; 60 s client timeout; no retries', ...load });
console.log('load done');

// ------------------------------------------------------------------ revocations
const adminBrowser = browser(clientIp(12, 0), 'admin', WRITE_TIMEOUT_MS);
await signIn(adminBrowser, admin);
const revocations = [];
for (const [i, w] of revokeWallets.entries()) {
  const rec = { i, wallet: w.address };
  try {
    const user = browser(clientIp(13, i), `target-${i}`);
    await signIn(user, w);
    rec.sessionBefore = (await user.request('GET', '/api/users/me', undefined, 'before')).status;
    await adminBrowser.ensureCsrf();
    const t0 = performance.now();
    const ch = await adminBrowser.request('POST', '/api/auth/step-up', { action: 'REVOKE_WALLET', walletAddress: w.address }, 'step-up');
    const signature = await admin.signMessage(ch.json.challenge);
    const res = await adminBrowser.request('POST', `/api/admin/wallet/${w.address}/revoke`, { proof: { challenge: ch.json.challenge, signature } }, 'revoke');
    rec.apiMs = performance.now() - t0;
    Object.assign(rec, await txFacts(RPC, res.json.transactionHash));
    // Post-revocation state, each read from its own source.
    const iface = new ethers.Interface(['function getWalletStatus(address) view returns (bool,bool,uint64)']);
    const [registered, active] = iface.decodeFunctionResult('getWalletStatus',
      await rpc(RPC, 'eth_call', [{ to: CONTRACT, data: iface.encodeFunctionData('getWalletStatus', [w.address]) }, 'latest']));
    rec.chainAfter = { registered, active };
    const page = await adminBrowser.request('GET', `/api/admin/users?walletAddress=${w.address}`, undefined, 'admin-users');
    rec.databaseStatusAfter = page.json.items?.[0]?.status ?? null;
    rec.oldSessionAfter = await user.request('GET', '/api/users/me', undefined, 'old-session').then((r) => r.status, (e) => e.status);
    rec.newSignInAfter = await signIn(browser(clientIp(14, i), `target-again-${i}`), w).then(() => 'SIGNED IN', (e) => errKey(e));
    rec.ok = rec.status === 'success' && active === false && rec.databaseStatusAfter === 'REVOKED'
      && rec.oldSessionAfter === 401 && /WALLET_REVOKED/.test(rec.newSignInAfter);
  }
  catch (e) { rec.ok = false; rec.error = errKey(e); }
  revocations.push(rec);
  console.log(`revocation ${i + 1}/${REVOKE_WALLETS}`, rec.ok, rec.error ?? '');
  await sleep(6500); // the step-up limit is 10 per admin per minute
}
const revOk = revocations.filter((r) => r.status === 'success');
out('raw_revocations.json', {
  network: environment.chain, count: revocations.length, confirmed: revOk.length, fullyVerified: revocations.filter((r) => r.ok).length,
  records: revocations, gasUsed: summarize(revOk.map((r) => Number(r.gasUsed))), apiMs: summarize(revOk.map((r) => r.apiMs)),
});
console.log('done');
