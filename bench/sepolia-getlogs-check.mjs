// Read-only evidence for the ChainRequestGuard defect on Sepolia: the old scan asked Alchemy for the event log
// from block 0 (refused on the free tier), the fixed scan starts at the deployment block in pieces of at most 10
// blocks. Writes raw_sepolia_getlogs_check.json; the RPC URL is never written.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, readEnvFile, writeJson } from './lib.mjs';

const url = readEnvFile().SEPOLIA_RPC_URL;
const dep = JSON.parse(fs.readFileSync(path.join(ROOT, 'contracts', 'deployments', 'sepolia.json'), 'utf8'));
const hex = (n) => `0x${n.toString(16)}`;
async function getLogs(from, to) {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_getLogs', params: [{ fromBlock: hex(from), toBlock: hex(to), address: dep.address }] }) });
  const body = await res.json();
  return { httpStatus: res.status, error: body.error ? { code: body.error.code, message: body.error.message } : null, logs: body.result?.length ?? null };
}
const head = Number(BigInt((await (await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_blockNumber', params: [] }) })).json()).result));
const before = await getLogs(0, head);
const pieces = [];
for (let s = dep.blockNumber; s <= head; s += 10) pieces.push(await getLogs(s, Math.min(head, s + 9)));
const out = {
  checkedAt: new Date().toISOString(), contract: dep.address, deploymentBlock: dep.blockNumber, head,
  before: { request: `eth_getLogs blocks 0..${head} (what the guard sent before the fix)`, ...before },
  after: { request: `eth_getLogs blocks ${dep.blockNumber}..${head} in pieces of at most 10`, pieces: pieces.length,
    failedPieces: pieces.filter((p) => p.error || p.httpStatus !== 200).length, logsFound: pieces.reduce((a, p) => a + (p.logs || 0), 0) },
};
writeJson('raw_sepolia_getlogs_check.json', out);
console.log(JSON.stringify(out, null, 2));
