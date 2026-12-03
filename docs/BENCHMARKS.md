# bench: reviewer measurements and usability kit

The scripts and raw files listed here are in `bench/`; run the commands from the repository root.

Scripts and raw outputs behind `review-evidence/`. Every figure on the evidence pages is generated from the
`raw_*` files here by `render.mjs`; nothing is typed by hand. Wallet keys are created in memory per run and never
written; the throwaway admin key lives outside the repository (`BENCH_ADMIN_KEY_FILE`, default the OS temp dir).

| File | What it is |
|---|---|
| `lib.mjs` | API client per simulated browser (cookies, CSRF, client address via the trusted proxy headers), sign-in/register helpers, JSON-RPC, statistics (nearest-rank percentiles, sample SD) |
| `rpc-proxy.mjs` | pass-through JSON-RPC proxy that times every chain call (`raw_rpc_calls.jsonl`) |
| `start-backend.mjs` | starts the built jar for the run (profile prod, port 18080, Neon `test` database, RPC via the proxy) |
| `perf.mjs` | registrations (gas), sequential sign-in latency, 1-100 concurrent sign-ins, revocations (gas + state after) |
| `sepolia-check.mjs` | read-only public Sepolia check and the testnet ETH a Sepolia run would need |
| `test-counts.mjs` | totals of every test suite from the runners' own report files |
| `sus.mjs`, `sus.vectors.mjs`, `sus.test.mjs` | SUS scorer, statistics, exact Wilcoxon signed-rank, CSV validation; hand-calculated tests |
| `docs/USABILITY_PROTOCOL.md`, `usability_responses.csv` | study protocol (consent, tasks, SUS) and the empty data file |
| `render.mjs` | builds, checks and saves the evidence screenshots (and, with `pdf`, the PDF) |

## Reproduce (local chain; PowerShell or bash)

    cd contracts; npx hardhat node                                     # separate shell
    npx hardhat run scripts/deploy.js --network localhost
    cd ..; node bench/rpc-proxy.mjs 8547 http://127.0.0.1:8545        # separate shell
    cd backend; ./mvnw clean verify -Pblockchain-it                    # builds the jar and runs the suite
    cd ..; node bench/start-backend.mjs
    node bench/perf.mjs
    node bench/sepolia-check.mjs
    node bench/test-counts.mjs                                         # after the suite outputs exist
    node --test --test-reporter=tap bench/sus.test.mjs > bench/raw_sus_tests.tap
    node bench/sus.mjs analyse
    node bench/render.mjs 01 02 03 04 05 06 07 08 09 10

Supplementary run against a local PostgreSQL (separates application cost from cloud-database round trips):
stop the backend, then `BENCH_DB=local node bench/start-backend.mjs` and `BENCH_TAG=localdb node bench/perf.mjs`
(writes `raw_localdb_*`). This is a comparison, not a deployment configuration.

For Sepolia: deploy with `docs/SEPOLIA.md`, run the backend with that RPC and contract, and set
`BENCH_RPC` to the Sepolia RPC so receipts are read from it. Results are labelled by the chain ID the node reports.
