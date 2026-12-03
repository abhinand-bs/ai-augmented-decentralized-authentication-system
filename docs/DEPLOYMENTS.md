# Deployments

Public record of WalletRegistry deployments on public networks. `npm run deploy:sepolia` (in `contracts/`)
appends a row here after a successful deployment; it writes addresses, hashes and settings only, never a key or
an RPC URL.

No live deployment yet: the Sepolia deployment needs a funded deployer key and an RPC URL (see `docs/SEPOLIA.md`).
The deploy script, its guards and `scripts/check-deployment.js` were rehearsed on a local Hardhat node running
with chain ID 11155111 (see `docs/IMPLEMENTATION_LOG.md`).

| Network | Address | Deploy transaction | Block | Guardian | Delay (s) | Date | Explorer |
|---|---|---|---|---|---|---|---|
| sepolia | `0xce1D819DE147d4a1b9D7181023Bbf909184A7Eca` | `0xc42985dda2985d86b2f645369398ca5de3b56a7faff4d34a3e38ad9342ed22fe` | 12203901 | `0x6a5962fD37C077017ea07Ed8d3508E9566ce7e95` | 600 | 2026-11-24 | [Etherscan](https://sepolia.etherscan.io/address/0xce1D819DE147d4a1b9D7181023Bbf909184A7Eca) |
