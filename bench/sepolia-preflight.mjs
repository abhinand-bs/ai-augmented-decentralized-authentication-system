// Read-only Sepolia preflight: checks the configuration in .env.local against the live network before anything
// is deployed. Sends no transaction. Prints and records only public values (chain ID, block, addresses, balance,
// endpoint host); the RPC URL (which contains the API key) and the private key never appear in output or files.
//   node bench/sepolia-preflight.mjs   -> raw_sepolia_preflight.json
import { ethers, readEnvFile, writeJson } from './lib.mjs';

const env = readEnvFile();
const url = env.SEPOLIA_RPC_URL || '';
const redact = (s) => String(s).split(url).join('<SEPOLIA_RPC_URL>').replace(/\/v2\/[A-Za-z0-9_-]+/g, '/v2/<key>');
const checks = [];
const check = (name, ok, detail) => { checks.push({ name, ok, detail }); console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}: ${detail}`); };

async function call(method, params = []) {
  const t = performance.now();
  let res;
  try {
    res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(20000) });
  }
  catch (e) { throw new Error(`${method}: network error ${redact(e.cause?.code || e.name)}`); }
  const ms = performance.now() - t;
  const text = await res.text();
  let body;
  try { body = JSON.parse(text); } catch { throw new Error(`${method}: HTTP ${res.status}, not JSON: ${redact(text.slice(0, 120))}`); }
  if (res.status !== 200 || body.error) throw new Error(`${method}: HTTP ${res.status} ${redact(JSON.stringify(body.error ?? body).slice(0, 200))}`);
  return { result: body.result, ms };
}

const out = { checkedAt: new Date().toISOString(), checks };
try {
  // 1. Configuration present and well-formed
  let host = '';
  try { host = new URL(url).host; } catch { /* reported below */ }
  check('SEPOLIA_RPC_URL set', Boolean(url), url ? `host ${host}` : 'missing in .env.local');
  check('endpoint is Alchemy Ethereum Sepolia', host === 'eth-sepolia.g.alchemy.com', `host ${host || 'n/a'}`);
  const keyOk = /^(0x)?[0-9a-fA-F]{64}$/.test(env.DEPLOYER_PRIVATE_KEY || '');
  check('DEPLOYER_PRIVATE_KEY format', keyOk, keyOk ? `32-byte hex${env.DEPLOYER_PRIVATE_KEY.startsWith('0x') ? '' : ' (no 0x prefix; added when used)'}` : 'missing or not 64 hex characters');
  const operator = keyOk ? new ethers.Wallet(env.DEPLOYER_PRIVATE_KEY.startsWith('0x') ? env.DEPLOYER_PRIVATE_KEY : `0x${env.DEPLOYER_PRIVATE_KEY}`).address : null;
  const hardhatDefaults = ['0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266', '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC'];
  if (operator) check('operator is not a public Hardhat test key', !hardhatDefaults.includes(operator), operator);
  const guardian = env.GUARDIAN_ADDRESS || '';
  const guardianOk = ethers.isAddress(guardian);
  check('GUARDIAN_ADDRESS format', guardianOk, guardianOk ? ethers.getAddress(guardian) : 'missing or not a 0x address');
  if (operator && guardianOk) check('guardian differs from operator', ethers.getAddress(guardian) !== operator, 'the contract requires two different keys');
  check('ETHERSCAN_API_KEY (optional)', true, env.ETHERSCAN_API_KEY ? 'set' : 'not set (source verification will be skipped)');
  Object.assign(out, { endpointHost: host, operator, guardian: guardianOk ? ethers.getAddress(guardian) : null, etherscanKeySet: Boolean(env.ETHERSCAN_API_KEY) });

  // 2. Live JSON-RPC checks
  if (url) {
    const chain = await call('eth_chainId');
    check('eth_chainId', chain.result === '0xaa36a7' && Number(BigInt(chain.result)) === 11155111, `${chain.result} = ${Number(BigInt(chain.result))} (${chain.ms.toFixed(0)} ms)`);
    const bn = await call('eth_blockNumber');
    const block = await call('eth_getBlockByNumber', [bn.result, false]);
    const age = Math.round(Date.now() / 1000 - Number(BigInt(block.result.timestamp)));
    check('eth_blockNumber + eth_getBlockByNumber', Number(BigInt(block.result.number)) === Number(BigInt(bn.result)), `block ${Number(BigInt(bn.result))}, ${age} s old, base fee ${ethers.formatUnits(BigInt(block.result.baseFeePerGas), 'gwei')} gwei (${bn.ms.toFixed(0)} / ${block.ms.toFixed(0)} ms)`);
    check('latest block is recent', age < 120, `${age} s`);
    out.chainId = Number(BigInt(chain.result));
    out.block = { number: Number(BigInt(bn.result)), hash: block.result.hash, timestamp: new Date(Number(BigInt(block.result.timestamp)) * 1000).toISOString(), baseFeeWei: BigInt(block.result.baseFeePerGas).toString() };
    if (operator) {
      const bal = await call('eth_getBalance', [operator, 'latest']);
      const nonce = await call('eth_getTransactionCount', [operator, 'latest']);
      const wei = BigInt(bal.result);
      check('operator balance > 0', wei > 0n, `${ethers.formatEther(wei)} SepoliaETH, nonce ${Number(BigInt(nonce.result))}`);
      out.operatorBalanceWei = wei.toString();
      out.operatorNonce = Number(BigInt(nonce.result));
    }
    if (guardianOk) {
      const code = await call('eth_getCode', [guardian, 'latest']);
      check('guardian account type', true, code.result === '0x' ? 'externally owned account (no code)' : `contract (${(code.result.length - 2) / 2} bytes, e.g. a Safe)`);
    }
    const timings = [];
    for (let i = 0; i < 5; i++) timings.push((await call('eth_blockNumber')).ms);
    check('RPC round trip (5 x eth_blockNumber)', true, `${timings.map((x) => x.toFixed(0)).join(', ')} ms`);
    out.rpcRoundTripMs = timings;
  }
}
catch (e) {
  check('JSON-RPC', false, redact(e.message));
}
out.allOk = checks.every((c) => c.ok);
writeJson('raw_sepolia_preflight.json', out);
console.log(out.allOk ? 'PREFLIGHT OK' : 'PREFLIGHT FAILED');
