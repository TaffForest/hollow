# Hollow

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

## Three entries, one product

Forest Staking entered all three tracks. Each piece is live on the Pharos Atlantic testnet with on-chain proof in [`SUBMISSION_PROOF.md`](SUBMISSION_PROOF.md). Testnet only, not audited; the test token has no value.

| Track | Entry | In one line | Result on Atlantic |
| --- | --- | --- | --- |
| 1. `willPay` policy | **The fuel card** (`HollowSponsor`) | Stake with a validator and it covers your gas, up to an allowance set by your stake. | 13/13 boundary checks through it, then it paid for swaps on ForestSwap. [Proof](SUBMISSION_PROOF.md#track-1-the-fuel-card-hollowsponsor) |
| 2. Preflight guard | **Hollow** (this tool) | Know who pays, and what it costs, before you send. | 13/13 boundary checks against the official `ChallengeSponsor`. [Proof](SUBMISSION_PROOF.md) |
| 3. Gasless app | **ForestSwap** | A wallet with test USDC and no gas swaps into PROS; a sponsor pays. | Gasless drip and swap from the CLI, a rule-based agent and the web page. [Proof](SUBMISSION_PROOF.md#track-3-forestswap-a-gasless-swap) |

They fit together: the tool previews every transaction the app sends, and the app's gas can be paid by the public testnet sponsor or by the fuel card. See [ForestSwap](#forestswap-a-gasless-swap-demo) and [`web/swap.html`](web/swap.html).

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
| Atlantic on-chain evidence | Run on 13 Dec 2026 against the official `ChallengeSponsor`: four type `0x53` transactions, 13 of 13 checks passed. See [On-chain proof](#on-chain-proof), [`SUBMISSION_PROOF.md`](SUBMISSION_PROOF.md) and [`evidence/`](evidence/). |
| Pool monitor against Atlantic | Run on 13 Dec 2026 against the live SponsorRegistry. See the reading under [On-chain proof](#on-chain-proof). |
| Example policy contracts | 64 Foundry tests pass, including 4 fuzz tests. 100% line coverage of `HollowSponsor.sol` and `PharosStakeSource.sol`. |
| Pharos staking adapter | The compiled `PharosStakeSource` was run read-only against live Pharos mainnet state on 11 Dec 2026 (an `eth_call` with a state override, nothing deployed). It returned the right stake for all seven delegators of one validator pool, including one staked across 26 pools and one mid-withdrawal. |
| `HollowSponsor` deployed on Atlantic | **Deployed on 13 Dec 2026; funded and switched on, 14 Dec 2026.** `HollowSponsor` [`0x8c14EE55fA0282C1b03fb5E4Be6D66086D109b1c`](https://atlantic.pharosscan.xyz/address/0x8c14EE55fA0282C1b03fb5E4Be6D66086D109b1c) and `DemoStaking` [`0x60a3D1d1F012DC74b6b2388fF4E2692ad2DbAD03`](https://atlantic.pharosscan.xyz/address/0x60a3D1d1F012DC74b6b2388fF4E2692ad2DbAD03), both source-verified, with rules and tiers set (`deployments/hollow-688689.json`). The organisers locked 205 PROS for it in `SponsorRegistry` ([lock tx](https://atlantic.pharosscan.xyz/tx/0x5a8f3a7807bc2abf4d3296bee69c5733e38f67d77d9b6583d3ed3ba58ffaa884), block 34598818). The owner then set the vault gas-price cap to 10 gwei ([tx](https://atlantic.pharosscan.xyz/tx/0x14ed01b6e7f128d81aea298b6475d5684e7602460c974b1b805d1c104945c579)) and unpaused it ([tx](https://atlantic.pharosscan.xyz/tx/0x3dc65273296ec50bcca02b4d6246568929b829322db6dc7827010dc5e35aa005)). Challenge wallets A and B each staked 0.01 PROS in `DemoStaking` and were synced. On 14 Dec 2026 the boundary suite ran through it with **13/13 checks passed** (`evidence/hollow-onchain.md`; control [`0xaaf22039…7820`](https://atlantic.pharosscan.xyz/tx/0xaaf220391a2b26aa1f25291ff2c30f61979a4b5b35cbafce1efefab10aa67820)), and it then paid for a ForestSwap swap ([`0x644abb16…d20d`](https://atlantic.pharosscan.xyz/tx/0x644abb16f385cfd72f73d186700ffab6d7bae45533cc5bcc78b9fea174f6d20d)) and an agent run. See [Track 1 in `SUBMISSION_PROOF.md`](SUBMISSION_PROOF.md#track-1-the-fuel-card-hollowsponsor). The tool does not need it: everything above runs against the official `ChallengeSponsor`. |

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

The run writes `evidence/<sponsor>-onchain.json` and `evidence/<sponsor>-onchain.md`, with the initial and final snapshots of all three accounts, every transaction hash, and a fee-attribution row per transaction. [`docs/FEE_ATTRIBUTION.md`](docs/FEE_ATTRIBUTION.md) explains how each row is derived.

Two things to know before broadcasting:

- On Atlantic a sponsor decline is included as a failed transaction and costs its sender a nonce and a little gas. S1 and S2 are the only declines the suite sends.
- Challenge quotas are fixed for the round. S3 and S4 each spend one reservation. Run the on-chain suite once.

## The worked example: `HollowSponsor`

A `willPay` policy in which a sponsor pays the gas of the accounts staked with it, up to a per-epoch allowance set by their stake. Think of it as a fuel card a validator issues to its delegators. It is here to show a full policy with named decisions the tool can print, and as a starting point for your own.

### Why stake-earned gas

Every sponsor has to answer two questions: who gets free gas, and why would anyone keep paying for it? A flat allowlist answers the first and ignores the second.

Hollow ties sponsorship to stake. A validator already earns commission from its delegators, so it has a reason to pay their gas and a natural limit on how much. The same contract works for a liquid staking protocol or any app with a bonded token, through a one-function adapter.

**Who it is for.** Free gas is not a reason to stake by itself: for someone who sends a few transactions a month the fees are small. It is a reason to stake with one validator and not another. People who hold the token stake it for the yield anyway, validators' rewards are much alike, and "we cover your gas" is a benefit a validator can offer out of its commission. It is worth most to accounts that transact a lot, and to automated agents, which get a gas budget that refills every epoch without touching the stake. It also means a staker does not have to keep unstaked tokens aside for fees.

**Who it is not for.** An account with no tokens cannot stake, so the stake allowance does nothing for it. That case belongs to a public sponsor, as on the swap page, or to the voucher below.

It also covers the newcomer who has no stake and no gas yet. A signed, one-time voucher pays for the first few transactions, such as the swap and the delegation that earn the stake allowance.

```
 newcomer, no gas ──voucher──▶ bonus (one-time, does not refill)
                                  │  pays for: swap, delegate
                                  ▼
 delegator ──────sync()──────▶ per-epoch allowance, sized by stake tier
                                  │  refills every Hollow epoch
                                  ▼
                        willPay(ctx): approve or decline
```

### What the policy enforces

| Rule | Decline reason from `preview` |
| --- | --- |
| The caller must be the sender it describes (`ctx.sender == msg.sender`) | `willPay` returns `false` |
| Exactly one call, to an allowed `(target, selector)` pair | `NotSingleCall`, `CallNotAllowed` |
| Value only where the rule allows it (the sender always pays value itself) | `ValueNotAllowed` |
| `gasLimit` at or below the rule's own cap | `GasLimitTooHigh` |
| Reserve `gasLimit * maxFeePerGas` from this epoch's allowance, then from bonus | `InsufficientAllowance` |
| No refill when the last stake sync is older than `syncTtlEpochs` | `StakeProofStale` |
| A voucher must be signed for this sender, this sponsor, this chain, and unexpired | `BadVoucher` |
| Optional circuit breaker: a cap per epoch on each of 16 sender buckets | `CircuitBreaker` |
| Operator can block an account or pause the sponsor | `Blocked`, `Paused` |

Three properties come from the Atlantic policy notes, and each has a test:

- **Deterministic.** `willPay` reads no block time, block number or blockhash and calls no other contract. Hollow keeps its own epoch counter in storage; `poke()` and `sync()` are ordinary transactions that advance it. The voucher path uses the `ecrecover` precompile, which is a pure function of its input.
- **Parallel.** An approval writes one storage slot, the sender's own. Two senders never touch the same slot, so one busy sponsor does not serialise the chain. With the circuit breaker on, it also writes one of 16 sharded slots.
- **Honest about reverts.** An approval reserves quota before the target runs, so an application revert still spends it. `preview` and the CLI say so before you sign.

Stake rules that close the obvious abuse:

- A new or higher allowance starts with the **next** epoch. A lower one applies **at once**.
- `sync(account)` can be called by anyone for anyone, because it only records what the stake source reports. Anyone can strip an account that has unstaked.
- An allowance expires `syncTtlEpochs` after the last sync. The stake source should not let stake move faster than that (see `contracts/IStakeSource.sol`).

### Run your own Hollow sponsor

```bash
# .env: PRIVATE_KEY_DEPLOYER and, for vouchers, PRIVATE_KEY_VOUCHER_SIGNER
node cli/hollow.mjs deploy --broadcast            # DemoStaking + HollowSponsor, rules, tiers; deploys paused
node cli/hollow.mjs fund --amount 200 --broadcast # sets the gas-price cap, then locks funds in SponsorRegistry
node cli/hollow.mjs unpause --broadcast

node cli/hollow.mjs stake --account A --amount 0.01 --broadcast
node cli/hollow.mjs sync --for <address of A> --broadcast
node cli/hollow.mjs poke --broadcast              # once the epoch has ended; the allowance is now live
node cli/hollow.mjs status --account A
node cli/hollow.mjs send --account A --broadcast  # one sponsored ReferenceApp.run(1)

node cli/hollow.mjs voucher --for <newcomer address> --bonus 0.003
node cli/hollow.mjs send --account C --payer-data <payerData from the voucher> --broadcast
node cli/hollow.mjs verify --sponsor hollow --broadcast
```

Tiers, epoch length, the sync lifetime and the gas-limit cap are in [`config/atlantic.json`](config/atlantic.json). The demo tiers are sized for faucet balances; they are not an economic recommendation.

### Read real Pharos delegations

`contracts/PharosStakeSource.sol` is the adapter for the Pharos staking system contract (`0x4100000000000000000000000000000000000000` on mainnet and on Atlantic). Give it a validator pool id and `stakeOf(account)` returns that account's delegation to the pool. Stake with another validator earns nothing, and stake that is being withdrawn stops counting at once.

```bash
# config/atlantic.json: set hollow.pharosPoolId to your validator pool id (empty by default)
node cli/hollow.mjs deploy --stake-source pharos --broadcast
node cli/hollow.mjs stake --account A --amount 0.01 --broadcast   # delegate(bytes32) on the staking contract
```

The deploy also allows `delegate(bytes32)` on the staking contract as a sponsored call that may carry value, so a voucher can pay the gas for a newcomer's first delegation.

Forest Staking's mainnet pool id is `0xeafeace1003da69eaee009681ae8d6a59c108feecae58ff0121e19e0a9b89130`. Forest's Atlantic validator has been decommissioned, so the testnet demo uses `DemoStaking` and the adapter was verified against mainnet instead (see Status).

Keep `syncTtlEpochs * epochLength` at or below the network's withdrawal window. On mainnet that window was 83 to 84 epochs when checked, a little over a week.

### Plug in your own stake source

Hollow asks one question of the staking system:

```solidity
interface IStakeSource {
    function stakeOf(address account) external view returns (uint256);
}
```

Write an adapter that answers it from your staking contract (bonded stake only, excluding stake that is unbonding) and pass its address to the `HollowSponsor` constructor. `contracts/demo/DemoStaking.sol` is a complete example with an unbonding delay.

## Demo page

[`web/index.html`](web/index.html) is a single-file front end for the example policy: create a test wallet, stake, watch the allowance appear, send transactions, and see who paid for each.

- **Simulation** runs anywhere, including straight from the file. It applies the same rules as the contract to made-up balances and sends nothing.
- **Live testnet** switches on when the page is served from the repository root and `deployments/hollow-688689.json` exists, for example with `python3 -m http.server` or GitHub Pages. It creates a test wallet in the browser, because browser wallets cannot sign type `0x53` transactions yet, and checks its `0x53` encoder against the proposal's test vector before enabling itself. Use that wallet for testnet funds only.

Live mode has been exercised against a local chain for everything except the `0x53` broadcast.

## ForestSwap: a gasless swap demo

A second, separate piece on the `forestswap` branch: a small swap demo for the challenge's **Track 3** (gasless apps). The story it shows is one sentence long. A wallet that holds test USDC and no gas token swaps into PROS, the native token, and a sponsor pays the gas.

> **Testnet demo. Not audited. Test tokens have no value.** `tUSDC` is a test token made for this demo and is not USDC. The pool owner can pause the pool and remove its liquidity. Do not send real funds to any of it.

### What has and has not been run

| Part | State |
| --- | --- |
| Contracts | 45 Foundry tests pass, including 3 fuzz tests: pricing, slippage and deadline reverts, permit replay, drip limits, reentrancy, and the constant-product invariant. Local only. |
| CLI commands | Run end to end on a local anvil chain with self-paid gas: deploy, seed, activate, drip, swap, and every refusal. |
| TargetedSponsor adapter | Run on Atlantic on 13 Dec 2026 against the already-allowlisted ReferenceApp: previewed `Approved`, then one sponsored transaction, [`0x6602...49d2`](https://atlantic.pharosscan.xyz/tx/0x66020e8d8a4d161bb74b9b686a499a6caf31b1d6eb57dffe3b1debd720c549d2), classified `SPONSORED_SUCCESS` from the sponsor's approval log, with the sender paying 0. |
| Deployed on Atlantic | **Yes**, on 13 Dec 2026: ForestSwap [`0xb38AEbB6CB2E9Bb4C00536fBe857d6B415E17A19`](https://atlantic.pharosscan.xyz/address/0xb38AEbB6CB2E9Bb4C00536fBe857d6B415E17A19), TestUSDC [`0xc56cf95d69f949D40087c59b354cc697e6c614f0`](https://atlantic.pharosscan.xyz/address/0xc56cf95d69f949D40087c59b354cc697e6c614f0), seeded with 2000 tUSDC and 0.02 PROS. Four self-paid transactions, listed in `deployments/forestswap-688689.json` and `evidence/forestswap-688689.jsonl`. Both sources are verified on the explorer (exact match). **Not allowlisted yet.** |
| A swap on Atlantic, self-paid | **Run on 13 Dec 2026** from the deployer: `drip` [`0xe273...dc0c`](https://atlantic.pharosscan.xyz/tx/0xe27342cf10dc910c4127e2be1c20b483c78ac4898d4193f6938dea8fd409dc0c) used 82,206 gas and a 10 tUSDC swap with a permit [`0x738f...36f6`](https://atlantic.pharosscan.xyz/tx/0x738f4e62cf6d8b09e7bcfdcb20104715928fd6219478656e750987664a4536f6) used 87,651, the same as the local tests. tUSDC went 100 to 90 and no `approve` transaction was sent. |
| The sponsor's refusal before allowlisting | **Recorded on 13 Dec 2026.** A sponsored `drip` was sent on purpose with `--force` while ForestSwap was not allowlisted: [`0x4678...cbab`](https://atlantic.pharosscan.xyz/tx/0x46781f50e9a74a336b80fcb6d5eb852a541d52fb6377f38e7928b97691b0cbab), type `0x53`, status 0, `SPONSOR_DECLINED`. The sender paid 0.000033194 PROS and received nothing. The preview had said `TargetNotAllowlisted`, and without `--force` the tool does not send it. |
| A sponsored swap on Atlantic | **Run on 14 Dec 2026**, after the allowlist was granted. The demo wallet `0x8250b56A929775F6ad5d94AbA8126C68eE0E824e`, holding 1 wei, sent two type `0x53` transactions with TargetedSponsor as payer: `drip`, [`0x0b17...baa5`](https://atlantic.pharosscan.xyz/tx/0x0b17f7fa9d1bcca32292f55ca27875516a1bea385949af1f6dff762d85cabaa5) (gas 97,262, fee 0.000097262 PROS paid by the sponsor), and a swap of 10 tUSDC, [`0x3edc...f0a5`](https://atlantic.pharosscan.xyz/tx/0x3edca4c24ec83a6c43a0b2066b31b6b0dbf4dd657f14ed5a6d6887efdab2f0a5) (gas 102,732, fee 0.000102732 PROS paid by the sponsor). The wallet paid 0 for gas; its balances went from 0 to 90 tUSDC and from 1 wei to 0.000098224687275575 PROS. The agent's run is under [The agent](#the-agent). The page's live mode was run the same day from a wallet created in the browser: a sponsored drip [`0xad39...390b`](https://atlantic.pharosscan.xyz/tx/0xad39c6a5d69d25e13c3e20970967a86eff8aaae9250e01ceed13add9e5f6390b) and a sponsored swap [`0x57b9...ffaa`](https://atlantic.pharosscan.xyz/tx/0x57b9eb20810d280f2528a8bc070c2972447d7be2a69e955d4bfdea96671effaa), both paid by TargetedSponsor with the wallet paying 0. |
| Page, simulation mode | Checked in a browser: the full flow, both themes, phone width. |
| Page, live mode | **Not run yet.** It needs the deployment. |
| Activating a new wallet with 1 wei | **Confirmed on Atlantic, 13 Dec 2026.** A never-funded wallet was refused before inclusion; after receiving 1 wei it sent a type `0x53` transaction that TargetedSponsor paid for. See [Activation](#activation-the-one-thing-sponsorship-cannot-do). |

### How it works

Every target a sponsor pays for has to be allowlisted, so the whole user journey calls **one contract**, `ForestSwap`:

| Step | Call | Why it needs no gas and no second contract |
| --- | --- | --- |
| Get test USDC | `ForestSwap.drip()` | The pool is the token's only minter. 100 tUSDC per call, three calls per address, ever. |
| Swap | `ForestSwap.swapUsdcForNative(usdcIn, minNativeOut, deadline, v, r, s)` | `v, r, s` is an EIP-2612 permit signed off-chain for exactly `usdcIn`. The pool applies it and pulls the tokens in the same call, so there is no `approve` transaction. |

Both are sent as type `0x53` transactions naming `TargetedSponsor` (`0x78e4F60a08118F57b63f063bAC296cC38a4adA66`, the public example sponsor) as payer. It pays for any sender calling an allowlisted contract and has no per-wallet quota, so the limits are in the app:

- a lifetime drip cap per address and a cap of 300 tUSDC per swap;
- no loops, and a swap touches one storage slot of the pool (both reserves and the reentrancy flag share it). Measured locally: about 82,000 gas for `drip` and 88,000 for the swap, before the sponsor's own check;
- a pause switch for the owner;
- reserves are the pool's own accounts, so tokens or coin pushed at the contract cannot move the price.

The pool is a constant-product pool written from scratch for this demo, with a 0.3% fee that stays in the pool. The pricing rule is one line, `out = inAfterFee * reserveOut / (reserveIn * 10000 + inAfterFee)` with `inAfterFee = in * 9970`, and the tests and the CLI each restate it independently.

What a sponsor cannot be protected from by the app: a call that reverts after the sponsor has agreed to pay still costs the sponsor. The CLI and the page both refuse to send a call that their preview shows would revert.

### Activation: the one thing sponsorship cannot do

On Atlantic a sender account must already exist on-chain before the node accepts a `0x53` transaction from it. Sponsorship pays gas; it does not create the account. So a brand-new wallet needs to receive something once.

The demo's answer is `swap-activate`: the deployer sends the new wallet **1 wei**. That is enough for the account to exist and far too little to pay for anything (a plain transfer costs about 21,000,000,000,000 wei at 1 gwei). The page and the CLI therefore say "1 wei", not "zero", and they report the wallet's gas token balance in wei so the difference is visible. A visitor with nobody to activate them can use the faucet instead.

This was tested on Atlantic on 13 Dec 2026 with a fresh wallet, `0x8250b56A929775F6ad5d94AbA8126C68eE0E824e`, calling the already-allowlisted ReferenceApp through TargetedSponsor:

| Step | Result |
| --- | --- |
| Sponsored call from the wallet before it had received anything | Refused before inclusion: `errcode: 80004, errmsg: INVALID_ACCOUNT_ADDRESS`. No nonce used, nothing charged. |
| The deployer sends it 1 wei | [`0xa9a5...0af2`](https://atlantic.pharosscan.xyz/tx/0xa9a5c658c1fd3adb6a99d4f9f79dcfbb66180e3028c3186d3cb491de823a0af2), 21,000 gas, paid by the deployer. |
| The same sponsored call, from the wallet now holding 1 wei at nonce 0 | [`0x6602...49d2`](https://atlantic.pharosscan.xyz/tx/0x66020e8d8a4d161bb74b9b686a499a6caf31b1d6eb57dffe3b1debd720c549d2): type `0x53`, status 1, `SPONSORED_SUCCESS`. Fee 0.000036575 PROS paid by the sponsor. The wallet paid 0 and still holds its 1 wei. |

So receiving funds once is enough, even at nonce 0, as the starter kit's README says (its `AGENT.md` describes an activated sender as one with a nonce above zero, which is not required).

One trap for tools: `eth_call` and `eth_estimateGas` do **not** enforce activation. The never-funded wallet previewed as `Approved` and estimated normally, and was then refused on submission. The tools here check the balance and nonce themselves and report `NEEDS_ONE_TIME_ACTIVATION`.

### Commands

Every command that sends a transaction is a dry run until `--broadcast` is added, and prints a preview and a gas check first.

```bash
node cli/hollow.mjs keygen --slot DEPLOYER        # fresh testnet key into .env; prints the address only
node cli/hollow.mjs keygen --slot DEMO            # the wallet that will hold test USDC and no gas

forge build
node cli/hollow.mjs swap-deploy --broadcast       # TestUSDC, ForestSwap, setMinter (self-paid by DEPLOYER)
node cli/hollow.mjs swap-seed --broadcast         # 2000 tUSDC and 0.02 PROS of liquidity
node cli/hollow.mjs swap-status --account DEMO    # reserves, price, allowlist status, balances

node cli/hollow.mjs swap-activate --to DEMO --broadcast   # 1 wei, so the account exists
node cli/hollow.mjs swap-drip --account DEMO --broadcast  # sponsored
node cli/hollow.mjs swap --account DEMO --amount 10 --broadcast   # sponsored, with a permit
```

A sponsored command stops, without sending, when the wallet does not exist on-chain yet (exit code 4), when the sponsor would decline, for example because the pool is not allowlisted (exit code 2), or when the call itself would revert (exit code 3). After an included transaction it prints who paid, from the receipt, and appends the step to `evidence/forestswap-<chainId>.jsonl`.

`--self-paid` on `swap-drip` or `swap` pays gas from the account itself. It is there for testing the contracts on a chain before the allowlist is granted.

### The page

[`web/swap.html`](web/swap.html) walks through it: create a test wallet, activate it, get test USDC, swap, then read the balances and the line that says who paid the gas, with an explorer link.

- **Simulation** runs anywhere, with no deployment. It applies the pool's rules to made-up balances and sends nothing.
- **Live testnet** switches on when the page is served from the repository root and `deployments/forestswap-688689.json` exists. Browser wallets cannot sign type `0x53` yet, so the page creates a throwaway test wallet in the browser and checks its `0x53` encoder against the proposal's test vector first. It previews every transaction and does not send one the sponsor would decline, because a wallet with no gas cannot pay for a decline.

### The fuel card pays for ForestSwap

The three parts of this repository join up here. `HollowSponsor`, the fuel card, can be the payer for ForestSwap in place of the public `TargetedSponsor`. Then the line is: stake with Forest, and your swaps cost you no gas, paid from an allowance your stake earns.

Neither contract changes and nothing is redeployed. The sponsor's owner adds two rules, one per call:

```bash
node cli/hollow.mjs swap-link                       # dry run: shows both rules and what would be sent
node cli/hollow.mjs swap-link --broadcast           # setRule for drip and for swapUsdcForNative
node cli/hollow.mjs swap-status                     # "fuel card ... drip sponsored, swapUsdcForNative sponsored"

node cli/hollow.mjs swap-drip --account A --sponsor hollow --broadcast
node cli/hollow.mjs swap --account A --amount 10 --sponsor hollow --broadcast
node cli/hollow.mjs swap-link --remove --broadcast  # turns both rules off again
```

What the fuel card adds that the public sponsor does not have:

- **A budget per account.** Each call reserves `gasLimit * maxFeePerGas` from the sender's allowance for the epoch. When it runs out the next call is declined until the allowance refills.
- **Who is covered.** Accounts with synced stake, by tier. An account with no stake is declined, or can be given a one-time newcomer voucher (`--payer-data`).
- **Which calls.** Only `drip` and `swapUsdcForNative`, each with a gas limit cap. The pool's other functions, the token itself, and any call carrying value are declined by name (`CallNotAllowed`, `ValueNotAllowed`).

What it cannot do, like any sponsor: know that a swap will revert. A swap that fails on slippage after the sponsor agreed still spends the sender's allowance. The CLI's preview stops those before they are sent.

#### Choosing the payer on the swap page

`web/swap.html` has a "Who pays the gas" switch in the swap step: the public sponsor, or the Forest fuel card. With the fuel card chosen, the page shows the wallet's allowance for the epoch as a meter. Each call draws it down by the reservation, the next call is declined when it runs out, and it refills at the next epoch.

- **Simulation:** complete. Staking and the next epoch are one click each, and are labelled as simulated. The numbers follow the contract: the lowest tier in `config/atlantic.json` (0.006 per epoch) and a reservation of `gasLimit * maxFeePerGas`.
- **Live testnet:** the page reads the wallet's allowance and the fuel card's decision from the deployed `HollowSponsor`, and names it as the payer. Today that decision is `Paused`, so the page reports "will decline" and sends nothing. Sending a fuel-card-sponsored transaction from the page has not been run.

### The agent

`swap-agent` is a small rule-based agent. It is not AI: its whole policy is the function `agentDecide` in `cli/lib/swap.mjs`, which is checked offline. It holds no gas, so the only thing that pays for what it does is the sponsor.

The fuel card does not know what is deciding to send a transaction; it sees a wallet, a call and that wallet's stake. So the same card works as a gas budget for any autonomous agent, AI or otherwise, and its limits (listed calls only, an allowance per epoch, a block and a pause held by the operator) sit outside the agent's control. The agent in this repository is rule-based. Separately, on 14 Dec 2026 an AI model (Claude, working in Claude Code) was given a plain-English goal and acted on it from wallet A through this CLI with the fuel card paying: four sponsored swaps, then it stopped when the goal was met. Its decisions and transactions are in [`evidence/ai-agent-688689.md`](evidence/ai-agent-688689.md). That is a demonstration, not an AI agent shipped here.

```bash
node cli/hollow.mjs swap-agent --account DEMO                       # dry run: plans and checks its first action
node cli/hollow.mjs swap-agent --account DEMO --broadcast           # public sponsor pays
node cli/hollow.mjs swap-agent --account A --sponsor hollow --broadcast   # the fuel card pays, up to A's allowance
```

Each round it reads its wallet and the pool and makes one decision:

1. If its wallet does not exist on-chain, stop.
2. If it has made the swaps it was asked for (`--max-swaps`, default 3), stop.
3. If it holds less test USDC than it sells per swap (`--amount`, default 10), ask the pool for more; if it has no requests left, stop.
4. If `--min-price` is set and the pool's price is below it, wait and send nothing.
5. Otherwise swap.

Before every call it runs the same preview and gas check as the other commands, and it stops when the sponsor would decline. With the fuel card as payer that is the point of the demo: the agent's spending is capped by the sponsor contract (listed calls only, a gas limit cap per call, an allowance per epoch), not by the agent's own rules.

**Status:** run on Atlantic on 14 Dec 2026 from the demo wallet with TargetedSponsor as payer and `--max-swaps 2`. It made two swaps of 10 tUSDC, [`0x5fd8...8573`](https://atlantic.pharosscan.xyz/tx/0x5fd8cc672200b4b5e982005e0a4ecba434b9152d0f101c35c9939a03e6508573) and [`0xf112...42d1`](https://atlantic.pharosscan.xyz/tx/0xf1125ebe12c9703149a96b0e7933eeb6a9bf3dfcb28b2c7b5dbc8b177a7642d1), both `SPONSORED_SUCCESS` with the wallet paying 0, then stopped because it had made the swaps it was asked for. It has not been run with the fuel card as payer on Atlantic, so the stop on a used-up allowance is tested locally only. It ran again that day from wallet A with the fuel card paying (`--sponsor hollow`): one drip and two swaps, all sponsored by `HollowSponsor`, then it stopped; hashes are in the Track 1 section of `SUBMISSION_PROOF.md`. The agent being stopped by an exhausted allowance has not been run on Atlantic.

**Status: run on Atlantic, 14 Dec 2026.** The two rules were set ([`0x809f8b48…33ca`](https://atlantic.pharosscan.xyz/tx/0x809f8b4899608cc976114ead7bcdcc119db34016b18e648e408bb0815b6233ca), [`0x5edecf46…a6c9`](https://atlantic.pharosscan.xyz/tx/0x5edecf46696a37319e15d5dc1a6617af8bb6d1dfb088c568e3c53ab8d9eea6c9)). Wallet B, a staker, then swapped 10 tUSDC with the fuel card paying: [`0x644abb16…d20d`](https://atlantic.pharosscan.xyz/tx/0x644abb16f385cfd72f73d186700ffab6d7bae45533cc5bcc78b9fea174f6d20d), fee 0.000106836 PROS paid by `HollowSponsor`, B paid 0, and 0.00194658 PROS of B's allowance was reserved. Locally, 14 Foundry tests in `test/FuelCardSwap.t.sol` run the two contracts together through a model of how a node executes a type `0x53` transaction, and the CLI commands run end to end on a local chain. Not run on Atlantic: an allowance running out, and a newcomer voucher (vouchers are off in this deployment).

### The allowlist

`TargetedSponsor` only pays for contracts its operators have allowlisted. The steps, and the exact request to send, are in [`docs/ALLOWLIST_REQUEST.md`](docs/ALLOWLIST_REQUEST.md).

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

## Licence

Apache-2.0. See [`LICENSE`](LICENSE) and [`NOTICE`](NOTICE).
