# Review-4 Final Viva document: verification summary

Prepared on 2 Dec 2026 from the local copy of the repository at commit `4d5f4ae` (branch `feature/risk-scoring-hardening`, the same commit as `main` on GitHub), plus the uncommitted local files named below.

## Revision 2 (2 Dec 2026): simplified wording

Sections 1-8 were rewritten in simple English for non-technical readers.

- **Removed:** technology version tables, module/file tables, code listings, measurement tables and charts (latency, load, gas, anomaly AUC), and long test-suite tables.
- **Kept unchanged:** the cover, index, the five diagrams, the nine screenshots, the references (renumbered by first citation, all still cited) and the Thank You page.
- **Results section:** now describes what the system does, the problems it solves, and the live-test situations with their decisions. It keeps only a few plain facts: all 16 features work, 588 tests passed, Sepolia deployment, 100 users at once on the local setup, and the attempt limit.
- **New statements, each checked in the code before writing:**
  - a device is trusted for 30 days after the second step (`SessionRegistry`, `TRUSTED_DEVICE_DAYS`)
  - an address is blocked for 15 minutes after 10 failed attempts in 15 minutes (`RateLimiter`)
  - administrators come from the configured wallet list (`BLOCKAUTH_ADMIN_WALLETS`)
  - the AI "enforce" mode is a server setting (`ANOMALY_MODE`), not an in-app switch
- Everything below still describes the checks and open items; the measured figures listed below remain in the repository's `bench/` files but are no longer shown in the PDF.

## Deliverables (folder `review-4-final-viva/`)

| Item | Path |
|---|---|
| Final PDF (A4, 28 pages, black/white/grey) | `review-4-final-viva/BlockAuth_Review4_Final_Viva.pdf` |
| Diagrams, separate (PNG 300 dpi + SVG) | `review-4-final-viva/diagrams/fig-*` (5 diagrams). The `chart-*` files are from the earlier version and are no longer used in the PDF |
| Screenshots used in the PDF, original full-colour files | `docs/BlockAuth-Feature-Screenshots/` (04, 08) and `docs/BlockAuth-Live-Test-Screenshots/` (01, 02, 03, 05, 06, 07, 10) |
| Editable source (LaTeX) | `review-4-final-viva/source/main.tex`; diagrams and charts in `source/figures/*.tex`; greyscale/cropped screenshot copies in `source/screenshots/` |

Rebuild: in `review-4-final-viva/source/figures`, `sh build.sh <name>` for each diagram or chart; in `source`, run `pdflatex main.tex` twice. MiKTeX and Poppler (`pdftoppm`, `pdftocairo`) are needed.

## What was checked

- **Template.** All 13 slides were read, including images: cover (slide 1), details (2), index (3), the eight topic slides, the Literature slide (6, which the index slide leaves out), and the Thank You slide (13). The PDF follows the same order.
- **Codebase.** Read the source rather than relying on `README.md`: `LoginService`, `RegistrationService`, `TrustPolicy`, `ChallengeMessageFactory`, `SecurityConfig` (filter order), `RequestSizeLimitFilter`, `ChainStatusReconciler`, `EmergencyStopService`, `AdminWalletService`, `StepUpAction`, `AttackType`, `AuthEventType`, `WalletRegistry.sol`, `application.yml`, Flyway migrations, `App.jsx`, `metamask.js`, `pom.xml` and the `package.json` files.
  - The README is out of date in places, and the PDF uses the values in the code: 17 tables (not 15), 27 authentication event types (not 21), 16 attack types (not 15), 32 contract tests (not 15), and 52 endpoints.
- **Tests re-run on 2 Dec 2026.** Contract tests: 32/32 passed. Backend unit tests: 218/218 passed. Frontend unit tests: 88/88 passed.
  - Backend integration (224), Playwright end-to-end (19) and SUS-scorer (7) results are taken from `bench/raw_test_counts.json` (24 Nov 2026). They were not re-run, because they need the database, chain and Redis.
- **GitHub.** Checked through the GitHub API without signing in:
  - The repository is public, now at `abhinand-bs/...`; the old `abhinandbs12/...` address redirects to it.
  - `main` is at `4d5f4ae`, and GitHub Actions CI passed all 7 jobs on that commit.
  - The repository has no PPT, no project report file and no IEEE paper.
- **Sepolia.** Read the contract code and one registration receipt from a public Sepolia node. Both match `bench/raw_sepolia_*.json`: 5,040 bytes of code, gas 132,516, the same block.
- **References.** All DOIs were looked up in Crossref, and all URLs return HTTP 200. The ERC authors and dates come from the EIP source files, and the WebAuthn Level 2 date from the W3C page.
- **Diagrams.** Every box and arrow was checked against the code. For example, the chain status check in session management is `ChainStatusReconciler`, which calls `UserService.walletState`. Pause on the chain is in `EmergencyStopService.pauseOnChain`. The filter order is from `SecurityConfig` and the `@Order` of `RequestSizeLimitFilter`.
- **PDF.** Every page was rendered and inspected. The final build has no overfull lines, no undefined references, no image split from its caption, and no text outside the margins.

## Information that is missing or needs confirmation (marked in the PDF)

1. **Cover page details are not in the project:**
   - project ID
   - panel number
   - supervisor name and designation
   - program name
   - HoD
   - program project coordinator
   - roll numbers of all three members
2. **Project title.** The PDF uses the repository name, "AI-Augmented Decentralized Authentication System", with the app name BlockAuth as the subtitle. Confirm the officially registered title.
3. **Objectives.** They are stated from the code and README; the original Review-1 objectives are not in the repository.
4. **Citation style.** The template says both "IEEE Paper format" and "APA". The PDF uses IEEE throughout and gives an APA 7 list on a separate page. Confirm which is required.
5. **GitHub contents.** The PPT, project report and IEEE paper are missing from the repository. The local folders `bench/`, `review-evidence/`, `contracts/deployments/` and the Sepolia fixes (9 modified files and 1 new test) are not committed or pushed.
6. **Results the data cannot explain:**
   - why the 11 Sepolia revocations stopped (the benchmark admin's session was ended; the cause is not in the logs)
   - why 25 Sepolia sign-ins under load failed with `SESSION_REVOKED`
   - why registration uses more gas on Sepolia (132,516) than locally (50,496)
   - why the two Neon runs differ under load
7. **Not done in the project:**
   - usability study (0 of at least 10 participants), so there is no comparison with password login
   - evaluation of the anomaly model on real sign-ins (synthetic data only)
   - a recorded test with the real MetaMask extension (the live test used a signing stand-in)

## Notes on how content was produced

- The screenshots are the project's own captures from the 24 Nov 2026 live test and feature runs; no new screenshots were made. In the PDF they are greyscale, and four are cropped (marked in their captions). The originals are unchanged in `docs/BlockAuth-Feature-Screenshots/` and `docs/BlockAuth-Live-Test-Screenshots/`.
- No results were invented. Every number in the PDF comes from `bench/raw_*.json`, `BLOCKAUTH_LIVE_TEST_REPORT.md`, `docs/VERIFICATION.md`, `docs/RISK_MODEL.md`, or the test runs on 2 Dec 2026.
- Implementation completion is reported as three separate measures, not one blended percentage:
  - software features: 16 of 16
  - verification work: 4 done, 1 partial, 3 not done
  - repository items: 1 of 4
