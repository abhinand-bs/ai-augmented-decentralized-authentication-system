// Reads the receipts of every registerWallet transaction the backend has confirmed on Sepolia so far (hashes taken
// from the backend log of the Sepolia run) and writes raw_sepolia_registrations_so_far.json. Read-only.
import fs from 'node:fs';
import path from 'node:path';
import { BENCH_DIR, readEnvFile, writeJson, summarize, txFacts } from './lib.mjs';

const url = readEnvFile().SEPOLIA_RPC_URL;
const log = fs.readFileSync(path.join(BENCH_DIR, 'raw_backend.log'), 'utf8');
const run = log.slice(log.indexOf('=== sepolia run (fixed log scan)'));
const hashes = [...run.matchAll(/Registered wallet (0x[0-9a-f]{40}) \(tx (0x[0-9a-f]{64})\)/g)].map((m) => ({ wallet: m[1], hash: m[2] }));
const records = [];
for (const h of hashes) records.push({ wallet: h.wallet, ...(await txFacts(url, h.hash)) });
const ok = records.filter((r) => r.status === 'success');
const out = { readAt: new Date().toISOString(), network: 'Ethereum Sepolia', chainId: 11155111, count: records.length, succeeded: ok.length,
  gasUsed: summarize(ok.map((r) => Number(r.gasUsed))), records };
writeJson('raw_sepolia_registrations_so_far.json', out);
console.log(JSON.stringify({ ...out, records: undefined }, null, 2));
