// Read-only Sepolia check: is BlockAuth deployed/configured for a public testnet, what does the public chain
// report right now, and how much Sepolia ETH would the same measurement plan need. Sends no transaction and
// holds no key. Public RPC: SEPOLIA_RPC_URL if set, else the free publicnode endpoint (4 read calls).
// Gas units come from this run's local receipts (raw_registrations.json, raw_revocations.json, deploy receipt).
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, readJson, writeJson, readEnvFile, rpc } from './lib.mjs';

const url = process.env.SEPOLIA_RPC_URL || 'https://ethereum-sepolia-rpc.publicnode.com';
const env = readEnvFile();
const sepoliaFile = path.join(ROOT, 'contracts', 'deployments', 'sepolia.json');
const deploymentsMd = fs.readFileSync(path.join(ROOT, 'docs', 'DEPLOYMENTS.md'), 'utf8');
const config = {
  backendChainId: Number(env.BLOCKCHAIN_CHAIN_ID), backendRpcIsLocal: /127\.0\.0\.1|localhost/.test(env.BLOCKCHAIN_RPC_URL),
  sepoliaDeploymentFile: fs.existsSync(sepoliaFile), deploymentsTableRows: (deploymentsMd.match(/^\| *sepolia/gim) || []).length,
  hardhatSepoliaNetworkNeeds: ['SEPOLIA_RPC_URL', 'DEPLOYER_PRIVATE_KEY (funded)', 'GUARDIAN_ADDRESS', 'ETHERSCAN_API_KEY (optional)'],
  presentInEnvironment: ['SEPOLIA_RPC_URL', 'DEPLOYER_PRIVATE_KEY', 'GUARDIAN_ADDRESS', 'ETHERSCAN_API_KEY'].filter((k) => process.env[k]),
};

const observedAt = new Date().toISOString();
const [chainId, gasPrice, block, tip] = await Promise.all([rpc(url, 'eth_chainId'), rpc(url, 'eth_gasPrice'), rpc(url, 'eth_getBlockByNumber', ['latest', false]), rpc(url, 'eth_maxPriorityFeePerGas')]);
const publicChain = {
  rpc: process.env.SEPOLIA_RPC_URL ? 'SEPOLIA_RPC_URL (private, not recorded)' : url, observedAt,
  chainId: Number(BigInt(chainId)), blockNumber: Number(BigInt(block.number)), blockTimestamp: new Date(Number(BigInt(block.timestamp)) * 1000).toISOString(),
  baseFeeWei: BigInt(block.baseFeePerGas).toString(), gasPriceWei: BigInt(gasPrice).toString(), suggestedTipWei: BigInt(tip).toString(),
};
// The backend's own fee rule (WalletRegistryClient.Fees): tip = max(eth_maxPriorityFeePerGas, 0.1 gwei);
// the price actually paid is base fee + tip.
const minTip = 10n ** 8n;
const backendTip = BigInt(tip) > minTip ? BigInt(tip) : minTip;
publicChain.backendEffectivePriceWei = (BigInt(block.baseFeePerGas) + backendTip).toString();

const regs = readJson('raw_registrations.json');
const revs = readJson('raw_revocations.json');
const deploy = JSON.parse(fs.readFileSync(path.join(ROOT, 'contracts', 'deployments', 'localhost.json'), 'utf8'));
const deployGas = BigInt((await rpc('http://127.0.0.1:8545', 'eth_getTransactionReceipt', [deploy.transactionHash])).gasUsed);
const maxGas = (records) => records.filter((r) => r.status === 'success').reduce((m, r) => (BigInt(r.gasUsed) > m ? BigInt(r.gasUsed) : m), 0n);
const plan = { deployments: 1, registrations: regs.count, revocations: revs.count };
const gasTotal = deployGas + BigInt(plan.registrations) * maxGas(regs.records) + BigInt(plan.revocations) * maxGas(revs.records);
const eth = (wei) => Number(wei) / 1e18;
const capGwei = 50n; // BLOCKCHAIN_MAX_FEE_GWEI recommended for Sepolia in docs/SEPOLIA.md
const estimate = {
  gasUnitsSource: 'LOCAL Hardhat receipts of this run (max per call type); same bytecode and calls on Sepolia',
  plan, deployGas: deployGas.toString(), registrationGasMax: maxGas(regs.records).toString(), revocationGasMax: maxGas(revs.records).toString(),
  totalGas: gasTotal.toString(),
  ethAtBackendFeeRuleNow: eth(gasTotal * BigInt(publicChain.backendEffectivePriceWei)),
  ethAtConfiguredCap50Gwei: eth(gasTotal * capGwei * 10n ** 9n),
};
const file = writeJson('raw_sepolia_check.json', {
  status: config.sepoliaDeploymentFile || config.deploymentsTableRows ? 'DEPLOYED' : 'BLOCKED: not deployed on Sepolia',
  config, publicChain, estimate,
  missing: ['a funded Sepolia deployer/operator key (DEPLOYER_PRIVATE_KEY, then BLOCKCHAIN_OPERATOR_PRIVATE_KEY)', 'a Sepolia RPC URL with an API key (SEPOLIA_RPC_URL)', 'a guardian address (GUARDIAN_ADDRESS)'],
});
console.log(file);
console.log(JSON.stringify({ publicChain, estimate }, null, 2));
