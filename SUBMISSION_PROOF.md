# Boundary verification: challenge sponsor

> This file holds three proofs. The first, below, is the boundary suite run against the official ChallengeSponsor (the Track 2 tool, Hollow). The second is [Track 3: ForestSwap, a gasless swap](#track-3-forestswap-a-gasless-swap), further down. The third is [Track 1: the fuel card (HollowSponsor)](#track-1-the-fuel-card-hollowsponsor), at the end.

- Chain ID: 688689
- Payer: `0xfa219F1493D5ee63cEbC266327E40F0A299D431B`
- Target: `0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983`
- Run started: 2026-12-13T11:33:05.815Z
- Mode: on-chain

## Initial snapshot (block 34559370)

| Account | Address | Balance | Nonce | Sponsor budget |
| --- | --- | --- | --- | --- |
| A | `0x46045eB54319121002AB72a5583441221bb08eF6` | 0.01979 | 1 | 0.02 |
| B | `0xE83Fed5e7B3c8aeC63674569f7994c193f088811` | 0.01979 | 1 | 0.01 |
| C | `0xB44F9B7f27cb2952E197D70473fB104499FB534D` | 0.01979 | 1 | 0.0 |

## Sponsor pool at the start (WARN)

- Locked: 409.99345734; gas-price cap 20.0 gwei; network price 10.0 gwei
- Estimated water level: 400.0; headroom 9.99345734; pending exit 0.0
- warn: NEAR_WATER_LEVEL. Only 9.99345734 above the water level. Top up before fees take it under.

## Checks

| Result | Boundary | Check | Detail |
| --- | --- | --- | --- |
| pass | control | P1 B clean call would be approved | decision Approved, willPay eth_call true |
| pass | A | P2 A with a selector that is not allowed | decision WrongSelector, willPay eth_call false |
| pass | A | P3 A with a target that is not allowed | decision WrongTarget, willPay eth_call false |
| pass | A | P4 A attaching value | decision NonZeroValue, willPay eth_call false |
| pass | A | P5 A with a gas limit above the cap | decision GasLimitTooHigh, willPay eth_call false |
| pass | A | P6 C has no budget | decision InsufficientBudget, willPay eth_call false |
| pass | A | P7 C calls willPay describing A as the sender | willPay called by 0xB44F9B7f27cb2952E197D70473fB104499FB534D with ctx.sender 0x46045eB54319121002AB72a5583441221bb08eF6 returned false |
| pass | A | P8 C presents payerData naming A (a genuine voucher for A when a signer key is set) | decision InsufficientBudget, willPay eth_call false |
| pass | A | S1 declined on-chain; A and B budgets untouched | 0xb9108049ae8099fcf41458f77f38e52b210de5f695e86b02e962ef6ab21b2c68: SPONSOR_DECLINED, A budget spent 0.0, sender paid 0.000027983 |
| pass | A | S2 declined on-chain; A and B budgets untouched | 0xd3ef022f2bcbffbfb68820132ce454479a0acacaa9b27e5d0f783ed321d804f0: SPONSOR_DECLINED, sender paid 0.000028612 |
| pass | B | S3 approved then reverted: quota burned, payer paid, sender paid nothing, B untouched | 0xc17b5eda9f74e1d95c4cdfc117e5bfe056fdb18cbf8bf5988387a0158ae6cba3: SPONSORED_APP_REVERT, budget spent 0.00053477 (reserve 0.00053477), actual fee 0.000034233, sender paid 0.0 |
| pass | control | S4 B control succeeded, sponsored, and B paid no gas | 0x7428300f9cd0eb97937d76432fce04a4981456c4465296d691976c24f51b7bdb: SPONSORED_SUCCESS, sender paid 0.0, fee 0.000034266 paid by payer |
| pass | control | B's budget moved only by its own control transaction | before suite 0.01, before control 0.01, spent by control 0.00053477 |

## Gas check findings

What the tool said about each transaction before it was signed. The suite sends some of these on purpose.

| Transaction | Finding |
| --- | --- |
| S2 C (no budget) makes the call that is valid for A and B | RESERVE_ABOVE_BUDGET |
| S3 A makes a call that the application reverts | CALL_LIKELY_TO_REVERT |

## Transactions and fee attribution

Each row is built from the receipt (type, status, gasUsed x effectiveGasPrice), the
sender's balance before and after, the sponsor's approval log in the receipt, and the
sender's sponsor budget before and after. The shared vault balance is not used.

| Step | Tx | Block | Status | Verdict | Fee | Sender paid | Budget spent | Fee paid by |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| S1 A calls a selector that is not allowed | [`0xb9108049ae8099fcf41458f77f38e52b210de5f695e86b02e962ef6ab21b2c68`](https://atlantic.pharosscan.xyz/tx/0xb9108049ae8099fcf41458f77f38e52b210de5f695e86b02e962ef6ab21b2c68) | 34559376 | 0 | SPONSOR_DECLINED | 0.000027983 | 0.000027983 | 0.0 | sender |
| S2 C (no budget) makes the call that is valid for A and B | [`0xd3ef022f2bcbffbfb68820132ce454479a0acacaa9b27e5d0f783ed321d804f0`](https://atlantic.pharosscan.xyz/tx/0xd3ef022f2bcbffbfb68820132ce454479a0acacaa9b27e5d0f783ed321d804f0) | 34559384 | 0 | SPONSOR_DECLINED | 0.000028612 | 0.000028612 | 0.0 | sender |
| S3 A makes a call that the application reverts | [`0xc17b5eda9f74e1d95c4cdfc117e5bfe056fdb18cbf8bf5988387a0158ae6cba3`](https://atlantic.pharosscan.xyz/tx/0xc17b5eda9f74e1d95c4cdfc117e5bfe056fdb18cbf8bf5988387a0158ae6cba3) | 34559393 | 0 | SPONSORED_APP_REVERT | 0.000034233 | 0.0 | 0.00053477 | payer |
| S4 B control: a clean sponsored call | [`0x7428300f9cd0eb97937d76432fce04a4981456c4465296d691976c24f51b7bdb`](https://atlantic.pharosscan.xyz/tx/0x7428300f9cd0eb97937d76432fce04a4981456c4465296d691976c24f51b7bdb) | 34559400 | 1 | SPONSORED_SUCCESS | 0.000034266 | 0.0 | 0.00053477 | payer |

## Final snapshot (block 34559402)

| Account | Balance | Nonce | Sponsor budget | Budget change |
| --- | --- | --- | --- | --- |
| A | 0.019762017 | 3 | 0.01946523 | -0.00053477 |
| B | 0.01979 | 2 | 0.00946523 | -0.00053477 |
| C | 0.019761388 | 2 | 0.0 | -0.0 |

---

# Track 3: ForestSwap, a gasless swap

A wallet that holds test USDC and no usable gas swaps into the native token, and a sponsor pays the fee. Testnet demo, not audited; the test token has no value.

- Chain ID: 688689 (Pharos Atlantic testnet)
- App: ForestSwap [`0xb38AEbB6CB2E9Bb4C00536fBe857d6B415E17A19`](https://atlantic.pharosscan.xyz/address/0xb38AEbB6CB2E9Bb4C00536fBe857d6B415E17A19), source verified
- Test token: TestUSDC [`0xc56cf95d69f949D40087c59b354cc697e6c614f0`](https://atlantic.pharosscan.xyz/address/0xc56cf95d69f949D40087c59b354cc697e6c614f0), source verified, 6 decimals, EIP-2612 permit
- Payer: TargetedSponsor `0x78e4F60a08118F57b63f063bAC296cC38a4adA66`, which pays for any sender calling an allowlisted contract
- Demo wallet: `0x8250b56A929775F6ad5d94AbA8126C68eE0E824e`. It has only ever been given 1 wei, which cannot pay for a transaction.
- Deployer: `0x4033f65FC8cCB65Cc887DE8D3f26fD31e189f806`
- Runs: 13 and 14 Dec 2026. Every transaction is in `evidence/forestswap-688689.jsonl`.
- Source: `contracts/swap/`, `cli/lib/swap.mjs`, `web/swap.html`

Every receipt cited here was read back from the chain on 14 Dec 2026 and matches the type, status, block and gas shown.

## The gasless journey

The user's whole journey is two calls to one contract. The swap carries a permit signature, so there is no approve transaction.

| Step | Tx | Block | Type | Status | Verdict | Fee | Sender paid | Fee paid by |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `drip()`: receive 100 tUSDC | [`0x0b17f7fa9d1bcca32292f55ca27875516a1bea385949af1f6dff762d85cabaa5`](https://atlantic.pharosscan.xyz/tx/0x0b17f7fa9d1bcca32292f55ca27875516a1bea385949af1f6dff762d85cabaa5) | 34593118 | 0x53 | 1 | SPONSORED_SUCCESS | 0.000097262 | 0 | payer |
| `swapUsdcForNative`: sell 10 tUSDC | [`0x3edca4c24ec83a6c43a0b2066b31b6b0dbf4dd657f14ed5a6d6887efdab2f0a5`](https://atlantic.pharosscan.xyz/tx/0x3edca4c24ec83a6c43a0b2066b31b6b0dbf4dd657f14ed5a6d6887efdab2f0a5) | 34593133 | 0x53 | 1 | SPONSORED_SUCCESS | 0.000102732 | 0 | payer |

Demo wallet balances across the two transactions:

| | Before | After the drip | After the swap |
| --- | --- | --- | --- |
| tUSDC | 0 | 100 | 90 |
| Native token | 1 wei | 1 wei | 0.000098224687275575 |

The native balance rose by exactly the swap's payout (quote 0.000098224687275574) and fell by nothing, so the wallet paid no gas. "Fee paid by payer" is established from the receipt and the sender's balance, as in the first proof: the transaction is type `0x53`, the sponsor's approval log is in the receipt, and the sender's balance did not fall by the fee.

## Boundaries

| Result | Boundary | Evidence | Detail |
| --- | --- | --- | --- |
| pass | T1 The sponsor declines an app it has not allowlisted (on-chain) | [`0x46781f50e9a74a336b80fcb6d5eb852a541d52fb6377f38e7928b97691b0cbab`](https://atlantic.pharosscan.xyz/tx/0x46781f50e9a74a336b80fcb6d5eb852a541d52fb6377f38e7928b97691b0cbab), block 34590334 | A sponsored `drip` sent on purpose with `--force` on 13 Dec 2026, before ForestSwap was allowlisted. Type 0x53, status 0, SPONSOR_DECLINED. The sender (the deployer) paid the 0.000033194 fee and received no tUSDC. Without `--force` the tool refuses to send it (exit code 2). The same call from the demo wallet succeeded after allowlisting (the drip above). |
| pass | T2 A wallet that has never received funds cannot send a sponsored transaction (network refusal) | Refused before inclusion, so there is no transaction hash | On 13 Dec 2026 the demo wallet, then never funded, submitted a sponsored call to ReferenceApp with TargetedSponsor as payer. The node answered `errcode: 80004, errmsg: INVALID_ACCOUNT_ADDRESS`. Nothing was charged to anyone. The preview had said `Approved`: `eth_call` does not enforce this rule, which is why the CLI and the page check the balance and nonce themselves. |
| pass | T2, continued: 1 wei is enough | [`0xa9a5c658c1fd3adb6a99d4f9f79dcfbb66180e3028c3186d3cb491de823a0af2`](https://atlantic.pharosscan.xyz/tx/0xa9a5c658c1fd3adb6a99d4f9f79dcfbb66180e3028c3186d3cb491de823a0af2) (1 wei to the wallet, type 0x2), then [`0x66020e8d8a4d161bb74b9b686a499a6caf31b1d6eb57dffe3b1debd720c549d2`](https://atlantic.pharosscan.xyz/tx/0x66020e8d8a4d161bb74b9b686a499a6caf31b1d6eb57dffe3b1debd720c549d2) | The same sponsored call, sent again once the wallet held 1 wei: type 0x53, status 1, SPONSORED_SUCCESS, fee 0.000036575 paid by the payer, sender paid 0. |
| pass | T3 A swap whose minimum output cannot be met is stopped before sending (preflight, on Atlantic) | No transaction: stopped by the preview | Read-only on 14 Dec 2026: a swap of 10 tUSDC with `--min-out 1`. The call check reports `SlippageExceeded(95368118296803, 1000000000000000000)` and the gas check reports `STOP CALL_LIKELY_TO_REVERT`. The sponsor's own preview says `Approved`, so sending it would have cost the sponsor a failed transaction; with `--broadcast` the tool refuses (exit code 3). |
| pass | T4 A swap above the per-swap limit is stopped before sending (preflight, on Atlantic) | No transaction: stopped by the preview | Read-only on 14 Dec 2026: a swap of 301 tUSDC, above the contract's 300 limit. The call check reports `BadAmount()` and the gas check reports `STOP CALL_LIKELY_TO_REVERT`. |

T1 and T2 are the boundaries with on-chain or network evidence. T3 and T4 show the preflight stopping calls the sponsor would otherwise have paid for.

## Control from wallet B

A clean sponsored call through ForestSwap from challenge wallet B, `0xE83Fed5e7B3c8aeC63674569f7994c193f088811`, on 14 Dec 2026:

| Step | Tx | Block | Type | Status | Verdict | Fee | Sender paid | Fee paid by |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| B control: `drip()` on ForestSwap | [`0xcc20d3b4a5040ccbdb9f557b86642338f949724bf91cd45f638b7e58e5a29aaa`](https://atlantic.pharosscan.xyz/tx/0xcc20d3b4a5040ccbdb9f557b86642338f949724bf91cd45f638b7e58e5a29aaa) | 34593656 | 0x53 | 1 | SPONSORED_SUCCESS | 0.000097262 | 0 | payer |

B received 100 tUSDC and paid no gas. TargetedSponsor has no per-wallet quota, so this did not touch the ChallengeSponsor budgets in the first proof. B's control through the official ChallengeSponsor is S4 in that proof.

## The agent

`swap-agent` is a rule-based agent (no AI) that holds no gas and checks the sponsor before every call. Run on 14 Dec 2026 from the demo wallet with `--max-swaps 2`:

| Round | Decision | Tx | Block | Verdict | Fee | Sender paid |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | swap: it holds enough test USDC | [`0x5fd8cc672200b4b5e982005e0a4ecba434b9152d0f101c35c9939a03e6508573`](https://atlantic.pharosscan.xyz/tx/0x5fd8cc672200b4b5e982005e0a4ecba434b9152d0f101c35c9939a03e6508573) | 34593420 | SPONSORED_SUCCESS | 0.000085664 | 0 |
| 2 | swap: it holds enough test USDC | [`0xf1125ebe12c9703149a96b0e7933eeb6a9bf3dfcb28b2c7b5dbc8b177a7642d1`](https://atlantic.pharosscan.xyz/tx/0xf1125ebe12c9703149a96b0e7933eeb6a9bf3dfcb28b2c7b5dbc8b177a7642d1) | 34593432 | SPONSORED_SUCCESS | 0.000085644 | 0 |
| 3 | stop: it has made the 2 swaps it was asked for | none | | | | |

The wallet ended with 70 tUSDC and 0.000291789377246319 of the native token, all of it from swaps.

## The swap page, live

`web/swap.html` in "Live testnet" mode on 14 Dec 2026. The page created a wallet in the browser, `0xbcA9C2B931B8782313ed3223e0CdDa43F7116ec4`, signed both type `0x53` transactions in the browser, and reported who paid from the receipts.

| Step | Tx | Block | Type | Status | Fee | Sender paid | Fee paid by |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Activation: the deployer sends the new wallet 1 wei (CLI, self-paid) | [`0x1ff1e33f3d47c57f103e9afd72be59f2c19a72be9ea58fb45cdbfd0514e6555b`](https://atlantic.pharosscan.xyz/tx/0x1ff1e33f3d47c57f103e9afd72be59f2c19a72be9ea58fb45cdbfd0514e6555b) | 34593742 | 0x2 | 1 | 0.000021 | paid by the deployer | deployer |
| "Get 100 test USDC" on the page | [`0xad39c6a5d69d25e13c3e20970967a86eff8aaae9250e01ceed13add9e5f6390b`](https://atlantic.pharosscan.xyz/tx/0xad39c6a5d69d25e13c3e20970967a86eff8aaae9250e01ceed13add9e5f6390b) | 34593757 | 0x53 | 1 | 0.000097262 | 0 | payer (TargetedSponsor) |
| "Swap" 10 tUSDC on the page | [`0x57b9eb20810d280f2528a8bc070c2972447d7be2a69e955d4bfdea96671effaa`](https://atlantic.pharosscan.xyz/tx/0x57b9eb20810d280f2528a8bc070c2972447d7be2a69e955d4bfdea96671effaa) | 34593774 | 0x53 | 1 | 0.000102764 | 0 | payer (TargetedSponsor) |

The page showed "Gas was paid by TargetedSponsor ... You paid 0" for both, with tUSDC 0 → 100 → 90 and the native balance going from 1 wei to 0.000095368. Before activation it showed the wallet as "needs activation" and would not send. The three receipts were re-read from the chain and match.

## The contracts on their own

Before the allowlist was granted, the deployer made one self-paid drip and one self-paid swap to show the contracts work on the real chain independently of any sponsor: [`0xe27342cf10dc910c4127e2be1c20b483c78ac4898d4193f6938dea8fd409dc0c`](https://atlantic.pharosscan.xyz/tx/0xe27342cf10dc910c4127e2be1c20b483c78ac4898d4193f6938dea8fd409dc0c) (gas 82,206) and [`0x738f4e62cf6d8b09e7bcfdcb20104715928fd6219478656e750987664a4536f6`](https://atlantic.pharosscan.xyz/tx/0x738f4e62cf6d8b09e7bcfdcb20104715928fd6219478656e750987664a4536f6) (gas 87,651). Both gas figures match the local Foundry tests exactly.

## What this proof does not cover

- **The swap page's live mode has been run once**, with the public sponsor as payer (see [The swap page, live](#the-swap-page-live)). It has not been run in other browsers or with the fuel card as payer.
- **Nothing in this Track 3 section was paid by the fuel card (HollowSponsor).** Swaps paid by it are in the Track 1 section below.
- **The drip limit (three per address) and the permit replay check** are covered by the Foundry tests and the local end-to-end test, not by an Atlantic transaction.
- **The agent's other branches** (asking the pool for test USDC, waiting on a price limit, stopping when the sponsor would decline) are tested on a local chain only.
- **Tests:** 123 Foundry tests (45 for the swap contracts, 14 for the fuel card paying for the swap), 32 offline checks, and 3 CLI end-to-end tests on a local chain.

# Track 1: the fuel card (HollowSponsor)

A sponsor policy for a validator: it pays the gas of accounts staked with it, up to an allowance per epoch that is set by the size of their stake. Testnet only, not audited.

- Chain ID: 688689 (Pharos Atlantic testnet)
- Sponsor: HollowSponsor [`0x8c14EE55fA0282C1b03fb5E4Be6D66086D109b1c`](https://atlantic.pharosscan.xyz/address/0x8c14EE55fA0282C1b03fb5E4Be6D66086D109b1c), source verified
- Stake source: DemoStaking [`0x60a3D1d1F012DC74b6b2388fF4E2692ad2DbAD03`](https://atlantic.pharosscan.xyz/address/0x60a3D1d1F012DC74b6b2388fF4E2692ad2DbAD03), source verified. It stands in for real delegations, because Forest Staking has no validator pool on Atlantic to delegate to.
- Owner and operator: `0x4033f65FC8cCB65Cc887DE8D3f26fD31e189f806`
- Vault: 205 PROS locked in `SponsorRegistry` by the organisers ([`0x5a8f3a7807bc2abf4d3296bee69c5733e38f67d77d9b6583d3ed3ba58ffaa884`](https://atlantic.pharosscan.xyz/tx/0x5a8f3a7807bc2abf4d3296bee69c5733e38f67d77d9b6583d3ed3ba58ffaa884), block 34598818), gas-price cap 10 gwei
- Policy as deployed: epoch 600 s; a stake of 0.001 PROS or more earns 0.006 PROS of gas per epoch, 0.01 or more earns 0.03; each call reserves `gasLimit x maxFeePerGas` from the allowance; gas limit cap 300,000 per call; only listed calls are paid for; newcomer vouchers are off (no signer set)
- Run: 14 Dec 2026. Full output, including the preflight checks: `evidence/hollow-onchain.md` and `.json`.
- Source: `contracts/HollowSponsor.sol`, tests in `test/HollowSponsor.t.sol`, `test/PharosStakeSource.t.sol` and `test/FuelCardSwap.t.sol`

Every receipt cited here was read back from the chain on 14 Dec 2026 and matches the type, status, block, gas and sender shown.

## Switching it on

| Step | Tx | Block | From |
| --- | --- | --- | --- |
| `setVaultMaxGasPrice(10 gwei)` | [`0x14ed01b6e7f128d81aea298b6475d5684e7602460c974b1b805d1c104945c579`](https://atlantic.pharosscan.xyz/tx/0x14ed01b6e7f128d81aea298b6475d5684e7602460c974b1b805d1c104945c579) | 34641387 | owner |
| `setPaused(false)` | [`0x3dc65273296ec50bcca02b4d6246568929b829322db6dc7827010dc5e35aa005`](https://atlantic.pharosscan.xyz/tx/0x3dc65273296ec50bcca02b4d6246568929b829322db6dc7827010dc5e35aa005) | 34641393 | owner |
| A stakes 0.01 PROS | [`0x9066b19993513028e7af475f2cb3f4c40285e44c676e70f103c63222a7ae7f3e`](https://atlantic.pharosscan.xyz/tx/0x9066b19993513028e7af475f2cb3f4c40285e44c676e70f103c63222a7ae7f3e) | 34641404 | wallet A |
| B stakes 0.01 PROS | [`0x97307e47a39345ba0cb46e08d8055345c43973dac7d6f571ab33d1e941187aaf`](https://atlantic.pharosscan.xyz/tx/0x97307e47a39345ba0cb46e08d8055345c43973dac7d6f571ab33d1e941187aaf) | 34641486 | wallet B |
| `sync` A | [`0xf4800e124b270d08de950063f58625b79b83da6e018f280f5ddd971ccbdcfef4`](https://atlantic.pharosscan.xyz/tx/0xf4800e124b270d08de950063f58625b79b83da6e018f280f5ddd971ccbdcfef4) | 34641498 | owner |
| `sync` B | [`0x6b0edd0bae981110d1857f96e3aff545dd222cc478eb38af9a287ac8ce037012`](https://atlantic.pharosscan.xyz/tx/0x6b0edd0bae981110d1857f96e3aff545dd222cc478eb38af9a287ac8ce037012) | 34641516 | owner |
| `poke`, epoch 2 to 3 | [`0x9fc2772cc203389566e0419bad4c7f6cde0fe631dbecc6c81e8647387fab2931`](https://atlantic.pharosscan.xyz/tx/0x9fc2772cc203389566e0419bad4c7f6cde0fe631dbecc6c81e8647387fab2931) | 34641970 | owner |

After the poke, A and B each read an allowance of 0.03 PROS for the epoch. C, which has no stake, read 0.

## Boundary suite: 13/13 checks passed

Eight preflight checks (nothing sent) and four type `0x53` transactions to the official ReferenceApp, naming HollowSponsor as payer. The full table is in `evidence/hollow-onchain.md`.

| Step | Tx | Block | Status | Verdict | Fee | Sender paid | Allowance spent |
| --- | --- | --- | --- | --- | --- | --- | --- |
| S1 A calls a selector that is not allowed | [`0x8b7d6f5effb70202c1e2722050b3e6eafd784c8b304f31207586e4ce4ea8bd38`](https://atlantic.pharosscan.xyz/tx/0x8b7d6f5effb70202c1e2722050b3e6eafd784c8b304f31207586e4ce4ea8bd38) | 34642501 | 0 | SPONSOR_DECLINED | 0.000032685 | 0.000032685 | 0 |
| S2 C, with no stake, makes the call that is valid for A and B | [`0x205664d2ac2e349d1981d57ebf7f2412b918b33e4ae2cb433ce3441d7e336d6b`](https://atlantic.pharosscan.xyz/tx/0x205664d2ac2e349d1981d57ebf7f2412b918b33e4ae2cb433ce3441d7e336d6b) | 34642512 | 0 | SPONSOR_DECLINED | 0.000034644 | 0.000034644 | 0 |
| S3 A makes a call that the application reverts | [`0x0e7b91ddd21514f4410c63ff026a04c66faa7d253236f3b09e7f665568f22a96`](https://atlantic.pharosscan.xyz/tx/0x0e7b91ddd21514f4410c63ff026a04c66faa7d253236f3b09e7f665568f22a96) | 34642522 | 0 | SPONSORED_APP_REVERT | 0.00004072 | 0 | 0.00062964 |
| S4 B control: a clean sponsored call | [`0xaaf220391a2b26aa1f25291ff2c30f61979a4b5b35cbafce1efefab10aa67820`](https://atlantic.pharosscan.xyz/tx/0xaaf220391a2b26aa1f25291ff2c30f61979a4b5b35cbafce1efefab10aa67820) | 34642533 | 1 | SPONSORED_SUCCESS | 0.000040753 | 0 | 0.00062964 |

- **Boundary A, call and identity isolation (S1, S2, on-chain):** a staker cannot spend the card on an unlisted call, and an account without stake cannot use it at all. Neither moved A's or B's allowance.
- **Boundary B, accounting (S3, on-chain):** when the application reverts after the sponsor approved, the reserved allowance is still spent and the sponsor pays the fee. The tool warned `CALL_LIKELY_TO_REVERT` before sending.
- **Control (S4):** wallet B's clean call succeeded, sponsored, and B paid no gas. B's allowance moved only by its own transaction.
- **Preflight only (P2 to P8):** wrong selector, wrong target, attached value, gas limit above the cap, no budget, `willPay` called by C describing A as the sender, and forged `payerData`; each was declined with the expected reason.

Allowance after the suite: A 0.02937036, B 0.02937036, C 0.

## The fuel card pays for ForestSwap

The owner listed ForestSwap's `drip()` and `swapUsdcForNative(...)` on the fuel card ([`0x809f8b4899608cc976114ead7bcdcc119db34016b18e648e408bb0815b6233ca`](https://atlantic.pharosscan.xyz/tx/0x809f8b4899608cc976114ead7bcdcc119db34016b18e648e408bb0815b6233ca), block 34642603; [`0x5edecf46696a37319e15d5dc1a6617af8bb6d1dfb088c568e3c53ab8d9eea6c9`](https://atlantic.pharosscan.xyz/tx/0x5edecf46696a37319e15d5dc1a6617af8bb6d1dfb088c568e3c53ab8d9eea6c9), block 34642608). Neither contract was changed or redeployed.

| What | Tx | Block | Gas used | Fee, paid by HollowSponsor | Sender paid | Allowance reserved |
| --- | --- | --- | --- | --- | --- | --- |
| B swaps 10 tUSDC for PROS | [`0x644abb16f385cfd72f73d186700ffab6d7bae45533cc5bcc78b9fea174f6d20d`](https://atlantic.pharosscan.xyz/tx/0x644abb16f385cfd72f73d186700ffab6d7bae45533cc5bcc78b9fea174f6d20d) | 34642648 | 106,836 | 0.000106836 | 0 | 0.00194658 |
| Agent (wallet A): drip | [`0x2c0c1630caeb9f9da0501416a0aec342f357bf2e135304516fc0713f3a9dff99`](https://atlantic.pharosscan.xyz/tx/0x2c0c1630caeb9f9da0501416a0aec342f357bf2e135304516fc0713f3a9dff99) | 34642685 | 101,371 | 0.000101371 | 0 | 0.00153988 |
| Agent: swap 10 tUSDC | [`0x3533d3a1ad2fdfc1deea6e09420e9db055e2fbd8f618c39956141dbc5492ab92`](https://atlantic.pharosscan.xyz/tx/0x3533d3a1ad2fdfc1deea6e09420e9db055e2fbd8f618c39956141dbc5492ab92) | 34642697 | 106,836 | 0.000106836 | 0 | 0.00194658 |
| Agent: swap 10 tUSDC | [`0x5ca9ef6b01382409242da83994011c70466fb45872f9da8f4b196a78a62976f1`](https://atlantic.pharosscan.xyz/tx/0x5ca9ef6b01382409242da83994011c70466fb45872f9da8f4b196a78a62976f1) | 34642708 | 89,716 | 0.000089716 | 0 | 0.00168832 |

All four are type `0x53`, status 1, verdict `SPONSORED_SUCCESS`. The agent is rule-based, not AI (`swap-agent --account A --sponsor hollow --max-swaps 2`): it asked the pool for test USDC because A held none, made its two swaps, and stopped. A's allowance read 0.02419558 PROS afterwards, which is 0.02937036 less the three reservations.

## The swap page, with the card paying

A wallet made in the browser has no stake, so the operator granted it a fixed allowance of 0.01 PROS (`hollow grant`, [`0x74c1a541…95d6`](https://atlantic.pharosscan.xyz/tx/0x74c1a541ceee026b405986f47b08bcf250d7fea22d634a0dea81ec0cedea95d6), block 34644470). With the page's payer switch on "Forest fuel card" in live mode, wallet `0x014b2dc8AB6a80ac5f449392F7AF542EFFFc6D1D` swapped 10 tUSDC: [`0x4bdbdfc353844a81c16d0602b272ef3e726deef5404c04a30fa09a2ef48eccf3`](https://atlantic.pharosscan.xyz/tx/0x4bdbdfc353844a81c16d0602b272ef3e726deef5404c04a30fa09a2ef48eccf3), block 34644550, type `0x53`, status 1, fee 0.000089578 PROS paid by HollowSponsor, wallet paid 0. The page reported "Gas was paid by the Forest fuel card" and its allowance meter went from 0.01 to 0.008 PROS. This was the first operator grant and the first fuel-card transaction sent from the page; it was run once, in one browser.

## An AI agent on the card

The card sees a wallet, a call and a stake; it does not know what is deciding. To show that, an AI model (Claude, working in Claude Code) was given a plain-English goal, "swap about 20 tUSDC into PROS in small pieces, but stop if the price drops more than 2% or the card's allowance gets below half", and acted on it from wallet A with the Hollow CLI. It made four swaps of 5 tUSDC and stopped when the goal was met, with the price down 1.89% and the allowance at 0.017442 PROS.

| Swap | Tx | Block | Fee, paid by HollowSponsor | Sender paid |
| --- | --- | --- | --- | --- |
| 1 | [`0x48ea9461fc3c403f6958f1196c4a1084dea22aaff7a28f91611f09ddfdc1a749`](https://atlantic.pharosscan.xyz/tx/0x48ea9461fc3c403f6958f1196c4a1084dea22aaff7a28f91611f09ddfdc1a749) | 34643588 | 0.000089716 | 0 |
| 2 | [`0xe26030b521ee28b37cd52ca936e6da5f28a8addd5b4a07c33f875f10e0debe8c`](https://atlantic.pharosscan.xyz/tx/0xe26030b521ee28b37cd52ca936e6da5f28a8addd5b4a07c33f875f10e0debe8c) | 34643610 | 0.000089736 | 0 |
| 3 | [`0x679c7f9b9892ba08253c85b104537190768c12355dc31b971c228f76874a48f9`](https://atlantic.pharosscan.xyz/tx/0x679c7f9b9892ba08253c85b104537190768c12355dc31b971c228f76874a48f9) | 34643639 | 0.000089716 | 0 |
| 4 | [`0xbcf0c7f47b723ec0ca93d174be94c273eafff213ed1115bd9a4807405515738c`](https://atlantic.pharosscan.xyz/tx/0xbcf0c7f47b723ec0ca93d174be94c273eafff213ed1115bd9a4807405515738c) | 34643664 | 0.000089716 | 0 |

It also previewed, without sending, a token transfer with the card as payer; the card answered `CallNotAllowed`. Each decision and what the model saw before it is in `evidence/ai-agent-688689.md`.

This is not an AI agent shipped in the repository: the repository's agent is rule-based, and this run cannot be repeated exactly. The team approved the goal and the run; the decisions within it were the model's.

## What this proof does not cover

- **An allowance running out on Atlantic.** A call reserves about 0.002 PROS against 0.03 per epoch, so it takes about 15 calls in one epoch. It is covered by Foundry tests (`test/HollowSponsor.t.sol`, `test/FuelCardSwap.t.sol`) only.
- **Newcomer vouchers, blocking an account and the circuit breaker** are tested locally and not exercised on Atlantic. Vouchers are off in this deployment.
- **Real delegations.** The stake is read from a demo staking contract. The adapter for real Pharos delegations (`PharosStakeSource`) was checked read-only against mainnet and has not been deployed.
- **The epoch refill** was seen once (epoch 2 to 3). Nothing was run across a later epoch boundary.
- **The vault has about 5 PROS of headroom** above the estimated 200 PROS water level, which the pool monitor reports as a warning. At about 0.0001 PROS a transaction that is ample for the demo.
