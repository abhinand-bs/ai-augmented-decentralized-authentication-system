// Starts the built backend jar for the measurements, detached, and exits once /actuator/health is UP.
// Configuration = .env.local (read by the app itself) with these overrides, set as process environment only:
//   DB_*                    -> the TEST_DB_* database (Neon `test` branch); the main database is never used
//   BLOCKCHAIN_RPC_URL      -> the timing proxy (rpc-proxy.mjs), which forwards to the real node
//   BLOCKAUTH_ADMIN_WALLETS -> a throwaway admin wallet created here (key kept outside the repo, never printed)
//   SPRING_PROFILES_ACTIVE  -> prod (forwarded headers from the trusted local proxy, INFO logging), port 18080
// Usage: node bench/start-backend.mjs [rpc-url]
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, BENCH_DIR, ADMIN_KEY_FILE, readEnvFile, ethers } from './lib.mjs';

const rpcUrl = process.argv[2] || 'http://127.0.0.1:8547';
const port = process.env.BENCH_PORT || '18080';
const file = readEnvFile();
// BENCH_DB=local: the throwaway local PostgreSQL container (blockauth-it-pg) instead of the Neon test branch.
if (process.env.BENCH_DB === 'local') {
  const { execSync } = await import('node:child_process');
  const envs = execSync('docker inspect blockauth-it-pg --format "{{range .Config.Env}}{{println .}}{{end}}"').toString();
  Object.assign(file, { TEST_DB_URL: 'jdbc:postgresql://127.0.0.1:55433/blockauth_it', TEST_DB_USERNAME: 'postgres',
    TEST_DB_PASSWORD: envs.match(/^POSTGRES_PASSWORD=(.*)$/m)[1].trim() });
}
for (const k of ['TEST_DB_URL', 'TEST_DB_USERNAME', 'TEST_DB_PASSWORD']) {
  if (!file[k]) throw new Error(`${k} missing in .env.local`);
}
// BENCH_CHAIN=sepolia: the deployment in contracts/deployments/sepolia.json with the operator key and settings from
// docs/SEPOLIA.md, passed to this process only (.env.local keeps its local values).
const sepolia = process.env.BENCH_CHAIN === 'sepolia'
  ? (() => {
    const rec = JSON.parse(fs.readFileSync(path.join(ROOT, 'contracts', 'deployments', 'sepolia.json'), 'utf8'));
    const key = file.DEPLOYER_PRIVATE_KEY.startsWith('0x') ? file.DEPLOYER_PRIVATE_KEY : `0x${file.DEPLOYER_PRIVATE_KEY}`;
    return { BLOCKCHAIN_CHAIN_ID: '11155111', CONTRACT_ADDRESS: rec.address, BLOCKCHAIN_OPERATOR_PRIVATE_KEY: key,
      BLOCKCHAIN_RECEIPT_TIMEOUT: '120s', BLOCKCHAIN_CONFIRMATIONS: '2', BLOCKCHAIN_MAX_FEE_GWEI: '50',
      CHAIN_SYNC_SCHEDULE: '0 * * * * *', ADMIN_ACTION_DELAY: '10m',
      BLOCKCHAIN_LOGS_FROM_BLOCK: String(rec.blockNumber), BLOCKCHAIN_LOGS_MAX_RANGE: '10' };
  })()
  : {};
const admin = ethers.Wallet.createRandom();
fs.writeFileSync(ADMIN_KEY_FILE, admin.privateKey, { mode: 0o600 });

const jar = fs.readdirSync(path.join(ROOT, 'backend', 'target')).find((f) => /^blockauth-.*\.jar$/.test(f));
const out = fs.openSync(path.join(BENCH_DIR, 'raw_backend.log'), 'a');
const child = spawn('java', ['-jar', path.join('target', jar)], {
  cwd: path.join(ROOT, 'backend'), detached: true, stdio: ['ignore', out, out], windowsHide: true,
  env: {
    ...process.env,
    DB_URL: file.TEST_DB_URL, DB_USERNAME: file.TEST_DB_USERNAME, DB_PASSWORD: file.TEST_DB_PASSWORD,
    BLOCKCHAIN_RPC_URL: rpcUrl, BLOCKAUTH_ADMIN_WALLETS: admin.address,
    SPRING_PROFILES_ACTIVE: 'prod', SERVER_PORT: port, ...sepolia,
  },
});
child.unref();
fs.writeFileSync(path.join(BENCH_DIR, 'raw_backend_pid.txt'), String(child.pid));

for (let i = 0; i < 120; i++) {
  await new Promise((r) => setTimeout(r, 1000));
  try {
    const h = await (await fetch(`http://127.0.0.1:${port}/actuator/health`)).json();
    if (h.status === 'UP') { console.log(`backend UP on ${port} (pid ${child.pid}), admin ${admin.address}, chain ${sepolia.BLOCKCHAIN_CHAIN_ID || 'from .env.local'}`); process.exit(0); }
  }
  catch { /* not up yet */ }
}
console.error('backend did not become healthy; see bench/raw_backend.log');
process.exit(1);
