# Hollow, the tool

Track 2 of the *Build Gasless on Pharos* challenge: a preflight guard, gas check, pool monitor and fee attribution for type `0x53` sponsored transactions. [Back to the README](../README.md).

**Know what a sponsored transaction will cost, and who will pay, before you send it.**

Hollow is a command-line tool and a small SDK for Pharos native sponsored transactions (type `0x53`). It works with any sponsor, including the official `ChallengeSponsor`, and does four jobs:

| Job | Command | What it tells you |
| --- | --- | --- |
| **Preflight guard** | `preview`, `send` | The sponsor's decision for a call, by name, before anything is signed. `send` refuses to broadcast a call the sponsor would decline. |
| **Gas check** | `preview`, `send` | Whether the gas limit or fee reserves more quota than the call needs, sits above the sponsor's cap, or belongs to a call that will revert and spend quota anyway. |
| **Pool monitor** | `monitor` | A sponsor's locked balance against the registry water level, with a warning before it runs dry. Exit codes for cron and CI. |
| **Fee attribution** | `inspect`, `verify` | Who paid for an included transaction, from its receipt: the sponsor or the sender. |

It also ships a complete worked example of a sponsor policy, `HollowSponsor`, in which gas allowance is earned by stake. The tool was built alongside that contract, so every decision the contract can make has a name the tool prints.

Built by [Forest Staking](https://foreststaking.com), a Pharos validator, for the *Build Gasless on Pharos* developer challenge. The tool is the **Track 2** entry (preflight guard and pool watermark tooling).

## Why this exists

Sponsored transactions fail in ways an ordinary transaction does not, and each one costs somebody:

- **A decline is not free.** On Atlantic a sponsor decline is included as a failed transaction. The sender pays for it and loses a nonce.
- **A revert still spends quota.** A sponsor reserves `gasLimit * maxFeePerGas` when it approves. If the application then reverts, the quota is gone and the sponsor's pool is charged.
- **A loose gas limit spends quota quietly.** The reserve is taken at the limit, not at the gas used, and the difference does not come back.
- **A low pool stops everything.** If a sponsor's locked balance falls under the water level, the node rejects every transaction that names it, with no warning beforehand.

Hollow checks for all four before a transaction leaves your machine, and shows afterwards who paid.

## The tool in five commands

```bash
node cli/hollow.mjs monitor --sponsor challenge            # is the sponsor's pool healthy?
node cli/hollow.mjs preview --account A --sponsor challenge   # decision + gas check, nothing sent
node cli/hollow.mjs send --account A --sponsor challenge --broadcast   # guarded send
node cli/hollow.mjs inspect <txHash>                       # who paid
node cli/hollow.mjs verify --sponsor challenge --broadcast # the A / B / C boundary suite and a proof file
```

### Pool monitor

A real reading is shown under [On-chain proof](#on-chain-proof).

| Alert | Level | Meaning |
| --- | --- | --- |
| `BELOW_WATER_LEVEL` | critical | The node rejects every transaction for this payer (`TX_SPONSOR_BELOW_WATER_LEVEL`). |
| `WITHDRAW_PENDING` | critical | An exit has been requested, so sponsorship has stopped (`TX_SPONSOR_WITHDRAW_PENDING`). |
| `NETWORK_PRICE_ABOVE_CAP` | critical | The network gas price has passed the payer's cap (`TX_SPONSOR_GASPRICE_TOO_HIGH`). |
| `NO_GAS_PRICE_CAP` | critical | The cap was never set. |
| `NEAR_WATER_LEVEL` | warn | Headroom is inside the warning margin (10% of the water level by default). |
| `RUNNING_DOWN` | warn | With `--lookback <blocks>`: at the recent spend rate the pool reaches the water level soon. |

The exit code is 0 for ok, 1 for a warning and 2 for critical, so it drops into cron or CI. `--payer <address>` watches any payer, `--json` prints the report as JSON.

The water level is `max transactions per block x max gas per transaction x the payer's gas-price cap`. The registry has no getter for the two block parameters, so the tool uses their product from `config/atlantic.json` (`pool.waterLevelGasUnits`, 2e10, from the organiser's figure of about 200 PROS at a 10 gwei cap). Treat the level as an estimate and override it with `--level-gas` if the chain team gives a different number.

### Gas check

`preview` and `send` print one line per finding:

| Finding | Level | Meaning |
| --- | --- | --- |
| `GAS_LIMIT_ABOVE_SPONSOR_CAP` | stop | The sponsor will decline, and the sender pays for the failed transaction. |
| `CALL_LIKELY_TO_REVERT` | stop | The application call fails on its own. If the sponsor approves, the quota is still spent. |
| `GAS_LIMIT_BELOW_ESTIMATE` | stop | Likely to run out of gas after quota is reserved. |
| `RESERVE_ABOVE_BUDGET` | stop | `gasLimit * maxFeePerGas` is more than the sender's remaining quota. |
| `GAS_LIMIT_OVERSIZED` | note | More than twice the estimate. The line says what limit to use and how much quota that saves. |
| `MAX_FEE_OVERSIZED` | note | `maxFeePerGas` is more than twice the network price, and quota is reserved at `maxFeePerGas`. |

`send --broadcast` refuses to send when the sponsor would decline (exit code 2) or when a stop-level finding is present (exit code 3). `--force` overrides both.

The revert check is a plain `eth_call` of the application call with no sponsor involved, so a call that fails because the sponsor declines is not mistaken for an application revert.

### Use it as a library

`cli/lib/core.mjs` is importable:

```js
import { Rpc, loadConfig, sponsorAdapter, sponsoredStep, previewDecision, gasFindings, poolReport, classifyPool, attribute } from './cli/lib/core.mjs';
```

- `previewDecision` returns the sponsor's named decision and the result of an `eth_call` to `willPay` from the real sender.
- `gasFindings` is a pure function from gas fields to findings. `classifyPool` is a pure function from pool figures to a status and alerts. Neither touches the network, so both are easy to put in a relayer or a test.
- `poolReport` reads any payer's pool from the SponsorRegistry and classifies it.
- `sponsoredStep` sizes gas, runs the gas check, signs the `0x53` envelope, previews, optionally broadcasts, and returns a fee attribution.
- `attribute` classifies any included receipt as `SPONSORED_SUCCESS`, `SPONSORED_APP_REVERT` or `SPONSOR_DECLINED`.

To support another sponsor contract, add an entry to `sponsorAdapter`: its preview function, its decision names, and how to read a sender's budget and gas cap.

## Status

| Part | State |
| --- | --- |
| Tool | 32 offline checks pass (`npm run selfcheck`), covering the gas check rules, the pool classification, the `0x53` encoding and the swap demo's pricing, permit and fee attribution. The end-to-end test passes on a local anvil chain for every command except broadcasting a `0x53` transaction, which only a Pharos node accepts. |
| 0x53 encoding | Reproduces the signed test vector in the Pharos sponsored-transaction proposal byte for byte. |
| Atlantic on-chain evidence | Run on 13 Dec 2026 against the official `ChallengeSponsor`: four type `0x53` transactions, 13 of 13 checks passed. See [On-chain proof](#on-chain-proof), [`SUBMISSION_PROOF.md`](../SUBMISSION_PROOF.md) and [`evidence/`](../evidence/). |
| Pool monitor against Atlantic | Run on 13 Dec 2026 against the live SponsorRegistry. See the reading under [On-chain proof](#on-chain-proof). |
| Example policy contracts | 64 Foundry tests pass, including 4 fuzz tests. 100% line coverage of `HollowSponsor.sol` and `PharosStakeSource.sol`. |
| Pharos staking adapter | The compiled `PharosStakeSource` was run read-only against live Pharos mainnet state on 11 Dec 2026 (an `eth_call` with a state override, nothing deployed). It returned the right stake for all seven delegators of one validator pool, including one staked across 26 pools and one mid-withdrawal. |
| `HollowSponsor` deployed on Atlantic | **Deployed on 13 Dec 2026; funded and switched on, 14 Dec 2026.** `HollowSponsor` [`0x8c14EE55fA0282C1b03fb5E4Be6D66086D109b1c`](https://atlantic.pharosscan.xyz/address/0x8c14EE55fA0282C1b03fb5E4Be6D66086D109b1c) and `DemoStaking` [`0x60a3D1d1F012DC74b6b2388fF4E2692ad2DbAD03`](https://atlantic.pharosscan.xyz/address/0x60a3D1d1F012DC74b6b2388fF4E2692ad2DbAD03), both source-verified, with rules and tiers set (`deployments/hollow-688689.json`). The organisers locked 205 PROS for it in `SponsorRegistry` ([lock tx](https://atlantic.pharosscan.xyz/tx/0x5a8f3a7807bc2abf4d3296bee69c5733e38f67d77d9b6583d3ed3ba58ffaa884), block 34598818). The owner then set the vault gas-price cap to 10 gwei ([tx](https://atlantic.pharosscan.xyz/tx/0x14ed01b6e7f128d81aea298b6475d5684e7602460c974b1b805d1c104945c579)) and unpaused it ([tx](https://atlantic.pharosscan.xyz/tx/0x3dc65273296ec50bcca02b4d6246568929b829322db6dc7827010dc5e35aa005)). Challenge wallets A and B each staked 0.01 PROS in `DemoStaking` and were synced. On 14 Dec 2026 the boundary suite ran through it with **13/13 checks passed** (`evidence/hollow-onchain.md`; control [`0xaaf22039…7820`](https://atlantic.pharosscan.xyz/tx/0xaaf220391a2b26aa1f25291ff2c30f61979a4b5b35cbafce1efefab10aa67820)), and it then paid for a ForestSwap swap ([`0x644abb16…d20d`](https://atlantic.pharosscan.xyz/tx/0x644abb16f385cfd72f73d186700ffab6d7bae45533cc5bcc78b9fea174f6d20d)) and an agent run. See [Track 1 in `SUBMISSION_PROOF.md`](../SUBMISSION_PROOF.md#track-1-the-fuel-card-hollowsponsor). The tool does not need it: everything above runs against the official `ChallengeSponsor`. |

## On-chain proof

Run on Pharos Atlantic (chain ID 688689) on 13 Dec 2026 with the challenge's A / B / C accounts, against the official `ChallengeSponsor` (`0xfa219F1493D5ee63cEbC266327E40F0A299D431B`).

| Step | What was sent | Tool said beforehand | Verdict from the receipt | Transaction |
| --- | --- | --- | --- | --- |
| S1 | A calls a selector that is not allowed | `WrongSelector`, `willPay` false | `SPONSOR_DECLINED`. A paid 0.000027983; sponsor budget unchanged. | [`0xb910...2c68`](https://atlantic.pharosscan.xyz/tx/0xb9108049ae8099fcf41458f77f38e52b210de5f695e86b02e962ef6ab21b2c68) |
| S2 | C, with no budget, makes the call that is valid for A and B | `InsufficientBudget`, gas check `RESERVE_ABOVE_BUDGET` | `SPONSOR_DECLINED`. C paid 0.000028612; sponsor budget unchanged. | [`0xd3ef...04f0`](https://atlantic.pharosscan.xyz/tx/0xd3ef022f2bcbffbfb68820132ce454479a0acacaa9b27e5d0f783ed321d804f0) |
| S3 | A makes a call that the application reverts | `Approved`, gas check `CALL_LIKELY_TO_REVERT` | `SPONSORED_APP_REVERT`. A paid nothing; 0.00053477 of A's budget was spent. | [`0xc17b...cba3`](https://atlantic.pharosscan.xyz/tx/0xc17b5eda9f74e1d95c4cdfc117e5bfe056fdb18cbf8bf5988387a0158ae6cba3) |
| S4 | B makes a clean call (control) | `Approved`, gas check ok | `SPONSORED_SUCCESS`. B paid nothing. | [`0x7428...7bdb`](https://atlantic.pharosscan.xyz/tx/0x7428300f9cd0eb97937d76432fce04a4981456c4465296d691976c24f51b7bdb) |

S1, S2 and S3 were sent on purpose, past the tool's own warnings, because the proof needs them on-chain. In normal use `send` stops at each of them.

The pool monitor's first reading of the same sponsor, at block 34559323:

```
pool WARN  0xfa219F1493D5ee63cEbC266327E40F0A299D431B (challenge) at block 34559323
  locked          409.99345734
  gas-price cap   20.0 gwei (network now 10.0 gwei)
  water level     400.0 (estimate: 20000000000 gas units x cap)
  headroom        9.99345734; warns below 440.0
  pending exit    0.0
  warn  NEAR_WATER_LEVEL: Only 9.99345734 above the water level. Top up before fees take it under.
```

The estimate of 400 at a 20 gwei cap matches the organiser's published figure, and the sponsor is funded about 10 above it.

One more thing the run showed: quota was reserved at `maxFeePerGas` of 10 gwei while the transactions settled at an effective price of 1 gwei, so each approved call reserved about 15 times its real fee (0.00053477 reserved against 0.000034 charged).

## Quickstart

Needs Node 18.18 or later and [Foundry](https://getfoundry.sh).

```bash
git clone <this repo> && cd hollow
npm ci
forge build && forge test          # 123 tests
npm run selfcheck                  # 32 offline checks
npm run test:cli                   # CLI end to end on a local anvil chain
```

## Boundary verification on Atlantic

The suite uses the challenge's A / B / C roles and runs against either sponsor: the official `ChallengeSponsor` (works as soon as you have your accounts) or your own Hollow deployment.

```bash
cp .env.example .env               # set PHAROS_RPC_URL and PRIVATE_KEY_A / _B / _C

node cli/hollow.mjs verify --sponsor challenge               # preflight: sends nothing
node cli/hollow.mjs verify --sponsor challenge --broadcast   # four transactions, then a proof file
node cli/hollow.mjs inspect <txHash>                         # who paid for any included transaction
```

Preflight checks (eight `eth_call` decisions, nothing sent):

| | Check | Expected |
| --- | --- | --- |
| P1 | B makes the clean call | Approved |
| P2 | A changes the selector | declined |
| P3 | A changes the target | declined |
| P4 | A attaches value | declined |
| P5 | A sets a gas limit above the cap | declined |
| P6 | C, with no budget, makes the clean call | declined |
| P7 | C calls `willPay` describing A as the sender | `false` |
| P8 | C presents `payerData` naming A (for Hollow: a genuine voucher made out to A) | declined |

On-chain steps (with `--broadcast`):

| | Step | Boundary | Expected |
| --- | --- | --- | --- |
| S1 | A calls a selector that is not allowed | A. Identity and call isolation | Declined. A's and B's budgets do not move. |
| S2 | C makes the call that is valid for A and B | A. Identity and call isolation | Declined. A's and B's budgets do not move. |
| S3 | A makes a call that the application reverts | B. Fee attribution and quota accounting | Approved. Quota is spent, the payer pays, A pays nothing. |
| S4 | B makes a clean call | Control | Succeeds, sponsored. B pays nothing, and B's budget moved only by this call. |

The run writes `evidence/<sponsor>-onchain.json` and `evidence/<sponsor>-onchain.md`, with the initial and final snapshots of all three accounts, every transaction hash, and a fee-attribution row per transaction. [`docs/FEE_ATTRIBUTION.md`](FEE_ATTRIBUTION.md) explains how each row is derived.

Two things to know before broadcasting:

- On Atlantic a sponsor decline is included as a failed transaction and costs its sender a nonce and a little gas. S1 and S2 are the only declines the suite sends.
- Challenge quotas are fixed for the round. S3 and S4 each spend one reservation. Run the on-chain suite once.

## Limits and assumptions

- **Activation.** On Atlantic the sender account must already exist on-chain before it can send a `0x53` transaction. A voucher pays for gas; it does not create the account.
- **The water level is an estimate.** See Pool monitor above.
- **The gas check is advice.** It reads the chain as it is now. Another transaction can change the answer before yours is included.
- **Worst-case reservation.** Quota is charged at `gasLimit * maxFeePerGas`. Settlement charges `gasUsed * effectiveGasPrice`, which is less. The difference is not returned to the sender's allowance. Size gas limits from an estimate.
- **Preview is not binding.** Only the decision at execution counts. Another transaction in the same block can spend a tight budget first.
- **Stake source trust.** Hollow is as Sybil-resistant as its stake source. If stake can hop between accounts within `syncTtlEpochs`, one stake can earn several allowances. Keep `syncTtlEpochs * epochLength` at or below the source's unbonding period.
- **Vouchers are one per account, for life.** Further grants go through the operator's `grantBonus`.
- **Not audited.** Testnet software. That covers the example policy, the swap demo's contracts and the tool.

## Layout

```
contracts/HollowSponsor.sol     the example policy
contracts/IStakeSource.sol      the one-function stake adapter
contracts/PharosStakeSource.sol reads real delegations from the Pharos staking contract
contracts/ISponsor.sol          the Atlantic 8-field interface (from the official starter kit)
contracts/demo/                 DemoStaking (stake source) and DemoApp (target)
contracts/swap/                 ForestSwap (the pool) and TestUSDC (6 decimals, permit), for the swap demo
test/HollowSponsor.t.sol        54 tests; test/HollowBase.sol models how a node runs a 0x53 transaction
test/PharosStakeSource.t.sol    10 tests of the adapter, alone and under Hollow
test/ForestSwap.t.sol           45 tests of the swap demo's contracts
test/FuelCardSwap.t.sol         14 tests of the fuel card paying for ForestSwap
test/cli/                       CLI end-to-end tests on anvil
cli/hollow.mjs                  the CLI
cli/lib/core.mjs                SDK: preview, gas check, pool monitor, submission, fee attribution, vouchers
cli/lib/verify.mjs              the boundary suite and proof renderer
cli/lib/tx53.js                 0x53 encoder (from the official starter kit)
cli/lib/swap.mjs                the swap demo's commands
cli/lib/selfcheck.mjs           32 offline checks
docs/DESIGN.md                  design decisions and the storage layout
docs/FEE_ATTRIBUTION.md         how fees are attributed, and what each outcome means
docs/RUNBOOK.md                 step-by-step: from registration to submission
docs/ALLOWLIST_REQUEST.md       the TargetedSponsor allowlist request for the swap demo
web/index.html                  demo page: simulation, and live mode on Atlantic
web/swap.html                   the swap demo's page: simulation, and live mode on Atlantic
evidence/                       output of `hollow verify`
```
