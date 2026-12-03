// Runs the project's own deploy script (contracts/scripts/deploy.js) against Ethereum Sepolia with the values from
// .env.local passed as process environment only, then checks the result on-chain. Output is filtered so the RPC
// URL and the key never appear. Writes raw_sepolia_deploy.json (public values only).
//   node bench/sepolia-deploy.mjs
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, readEnvFile, writeJson, ethers } from './lib.mjs';

const env = readEnvFile();
const secrets = [env.SEPOLIA_RPC_URL, env.DEPLOYER_PRIVATE_KEY, env.DEPLOYER_PRIVATE_KEY?.replace(/^0x/, ''), env.ETHERSCAN_API_KEY].filter(Boolean);
const redact = (s) => secrets.reduce((t, x) => t.split(x).join('<redacted>'), String(s)).replace(/\/v2\/[A-Za-z0-9_-]{8,}/g, '/v2/<key>');
const recordFile = path.join(ROOT, 'contracts', 'deployments', 'sepolia.json');
if (fs.existsSync(recordFile)) throw new Error('contracts/deployments/sepolia.json already exists: refusing to deploy a second contract');

const log = [];
const code = await new Promise((resolve) => {
  const child = spawn('npx', ['hardhat', 'run', 'scripts/deploy.js', '--network', 'sepolia'], {
    cwd: path.join(ROOT, 'contracts'), shell: true, windowsHide: true,
    env: { ...process.env, SEPOLIA_RPC_URL: env.SEPOLIA_RPC_URL, DEPLOYER_PRIVATE_KEY: env.DEPLOYER_PRIVATE_KEY,
      GUARDIAN_ADDRESS: env.GUARDIAN_ADDRESS, ETHERSCAN_API_KEY: env.ETHERSCAN_API_KEY || '', REGISTRY_DELAY_SECONDS: '600' },
  });
  for (const s of [child.stdout, child.stderr]) s.on('data', (d) => { const t = redact(d); log.push(t); process.stdout.write(t); });
  child.on('close', resolve);
});
if (code !== 0 && !fs.existsSync(recordFile)) { writeJson('raw_sepolia_deploy.json', { ok: false, exitCode: code, output: log.join('') }); process.exit(1); }

// Independent on-chain check of what the script reported.
const rec = JSON.parse(fs.readFileSync(recordFile, 'utf8'));
const provider = new ethers.JsonRpcProvider(env.SEPOLIA_RPC_URL, 11155111, { staticNetwork: true });
const [bytecode, receipt, tx] = await Promise.all([provider.getCode(rec.address), provider.getTransactionReceipt(rec.transactionHash), provider.getTransaction(rec.transactionHash)]);
const reg = new ethers.Contract(rec.address, [
  'function operator() view returns (address)', 'function guardian() view returns (address)', 'function delay() view returns (uint64)',
  'function paused() view returns (bool)', 'function getWalletStatus(address) view returns (bool,bool,uint64)'], provider);
const [op, guard, delay, paused, status] = await Promise.all([reg.operator(), reg.guardian(), reg.delay(), reg.paused(), reg.getWalletStatus(rec.operator)]);
const artifact = JSON.parse(fs.readFileSync(path.join(ROOT, 'contracts', 'artifacts', 'contracts', 'WalletRegistry.sol', 'WalletRegistry.json'), 'utf8'));
// Immutables (here: delay) are written into the runtime code at deployment; blank them as the compiler lists them.
const buildDir = path.join(ROOT, 'contracts', 'artifacts', 'build-info');
const build = fs.readdirSync(buildDir).map((f) => JSON.parse(fs.readFileSync(path.join(buildDir, f), 'utf8')))
  .find((b) => b.output?.contracts?.['contracts/WalletRegistry.sol']?.WalletRegistry);
const refs = Object.values(build.output.contracts['contracts/WalletRegistry.sol'].WalletRegistry.evm.deployedBytecode.immutableReferences || {}).flat();
const blank = (hex) => { const b = Buffer.from(hex.slice(2), 'hex'); for (const r of refs) b.fill(0, r.start, r.start + r.length); return b.toString('hex'); };
const out = {
  ok: true, exitCode: code, record: rec,
  onChain: {
    bytecodeBytes: (bytecode.length - 2) / 2, bytecodeMatchesArtifact: blank(bytecode) === blank(artifact.deployedBytecode), immutableSlotsBlanked: refs.length,
    receiptStatus: receipt.status === 1 ? 'success' : 'reverted', blockNumber: receipt.blockNumber, gasUsed: receipt.gasUsed.toString(),
    effectiveGasPriceWei: receipt.gasPrice.toString(), costWei: (receipt.gasUsed * receipt.gasPrice).toString(), txType: tx.type,
    from: receipt.from, contractAddress: receipt.contractAddress,
    reads: { operator: op, guardian: guard, delaySeconds: Number(delay), paused, statusOfOperatorWallet: status.map(String) },
  },
  explorer: `https://sepolia.etherscan.io/address/${rec.address}`,
  output: log.join(''),
};
out.ok = out.onChain.receiptStatus === 'success' && out.onChain.bytecodeBytes > 0 && op === rec.operator && guard.toLowerCase() === rec.guardian.toLowerCase()
  && receipt.contractAddress === rec.address && Number(delay) === 600 && paused === false;
writeJson('raw_sepolia_deploy.json', out);
console.log(JSON.stringify({ ...out, output: undefined }, null, 2));
