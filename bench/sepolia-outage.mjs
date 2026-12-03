// RPC outage and recovery on Sepolia: the timing proxy cuts every chain call while bench/.rpc-down exists (the
// backend sees its RPC endpoint drop connections). Checks that sign-in and registration fail closed (refused, no
// session, no transaction) and work again once the endpoint is back. Writes raw_sepolia_outage.json.
//   node bench/sepolia-outage.mjs     (backend from start-backend.mjs with BENCH_CHAIN=sepolia, proxy on 8547)
import fs from 'node:fs';
import path from 'node:path';
import { ethers, BENCH_DIR, readEnvFile, writeJson, Browser, signIn, register, clientIp, ApiError } from './lib.mjs';

const BASE = 'http://127.0.0.1:18080';
const env = readEnvFile();
const DOWN = path.join(BENCH_DIR, '.rpc-down');
const provider = new ethers.JsonRpcProvider(env.SEPOLIA_RPC_URL, 11155111, { staticNetwork: true });
const contract = JSON.parse(fs.readFileSync(path.join(BENCH_DIR, '..', 'contracts', 'deployments', 'sepolia.json'), 'utf8')).address;
const registry = new ethers.Contract(contract, ['function getWalletStatus(address) view returns (bool,bool,uint64)'], provider);
const browser = (i, label) => new Browser({ base: BASE, origin: env.APP_ORIGIN, ip: clientIp(30, i), label, timeoutMs: 180000 });
const outcome = async (fn) => {
  const t = performance.now();
  try { const v = await fn(); return { ok: true, ms: performance.now() - t, value: v }; }
  catch (e) { return { ok: false, ms: performance.now() - t, error: e instanceof ApiError ? `${e.stage}: HTTP ${e.status} ${e.code ?? ''}`.trim() : e.message }; }
};
const steps = [];
const step = (name, expected, r, pass) => { steps.push({ name, expected, ...r, value: undefined, pass }); console.log(`${pass ? 'PASS' : 'FAIL'} ${name}: ${r.ok ? 'ok' : r.error} (${r.ms.toFixed(0)} ms)`); };

const a = ethers.Wallet.createRandom();
const b = ethers.Wallet.createRandom();
fs.rmSync(DOWN, { force: true });
let r = await outcome(() => register(browser(0, 'outage-a'), a));
step('1 register wallet A with the endpoint up', 'transaction confirmed', r, r.ok);
const txA = r.value?.transactionHash ?? null;
r = await outcome(() => signIn(browser(1, 'outage-a'), a));
step('2 sign in as A with the endpoint up', 'signed in', r, r.ok);

fs.writeFileSync(DOWN, 'outage test');
const nonceBefore = await provider.getTransactionCount(JSON.parse(fs.readFileSync(path.join(BENCH_DIR, '..', 'contracts', 'deployments', 'sepolia.json'), 'utf8')).operator);
r = await outcome(() => signIn(browser(2, 'outage-a'), a));
step('3 sign in as A while the endpoint is down', 'refused with 503 BLOCKCHAIN_UNAVAILABLE, no session', r, !r.ok && /503 BLOCKCHAIN_UNAVAILABLE/.test(r.error));
r = await outcome(() => register(browser(3, 'outage-b'), b));
step('4 register wallet B while the endpoint is down', 'refused with 503, no transaction sent', r, !r.ok && /503/.test(r.error));
const health = await (await fetch(`${BASE}/actuator/health`)).json();
step('5 backend process still serving', 'health UP (the process survives the outage)', { ok: health.status === 'UP', ms: 0, error: JSON.stringify(health) }, health.status === 'UP');
fs.rmSync(DOWN, { force: true });

const nonceAfterOutage = await provider.getTransactionCount(JSON.parse(fs.readFileSync(path.join(BENCH_DIR, '..', 'contracts', 'deployments', 'sepolia.json'), 'utf8')).operator);
step('6 no transaction was sent during the outage', 'operator nonce unchanged', { ok: nonceAfterOutage === nonceBefore, ms: 0, error: `nonce ${nonceBefore} -> ${nonceAfterOutage}` }, nonceAfterOutage === nonceBefore);
const [, bActive] = await registry.getWalletStatus(b.address);
step('7 wallet B is not on chain after the refused registration', 'getWalletStatus(B).active = false', { ok: !bActive, ms: 0, error: `active ${bActive}` }, !bActive);
r = await outcome(() => signIn(browser(4, 'outage-a'), a));
step('8 sign in as A after the endpoint is back', 'signed in', r, r.ok);
r = await outcome(() => register(browser(5, 'outage-b'), b));
step('9 register wallet B after the endpoint is back', 'transaction confirmed', r, r.ok);
const txB = r.value?.transactionHash ?? null;

const calls = fs.readFileSync(path.join(BENCH_DIR, 'raw_rpc_calls.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
writeJson('raw_sepolia_outage.json', {
  testedAt: new Date().toISOString(), network: 'Ethereum Sepolia', chainId: Number((await provider.getNetwork()).chainId), contract,
  method: 'the timing proxy closes every chain connection while bench/.rpc-down exists; the backend is not changed',
  wallets: { a: a.address, b: b.address }, transactions: { registerA: txA, registerB: txB },
  cutConnectionsDuringOutage: calls.filter((c) => c.error === 'OUTAGE_TEST').length,
  steps, allPassed: steps.every((s) => s.pass),
});
console.log(steps.every((s) => s.pass) ? 'OUTAGE TEST PASSED' : 'OUTAGE TEST FAILED');
