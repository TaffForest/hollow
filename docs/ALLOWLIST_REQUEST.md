# Allowlist request for ForestSwap

`TargetedSponsor` pays the gas for any sender calling a contract its operators have allowlisted. This is the request to have `ForestSwap` added, following the Step 2 guide (https://gist.github.com/code-tsao/92d422995552b995c03150009f3c9249).

## Before sending

1. Both contracts are deployed on Atlantic and their addresses are in `deployments/forestswap-688689.json`. Done, 13 Dec 2026.
2. Both sources are verified on https://atlantic.pharosscan.xyz. Done, 13 Dec 2026. Unverified contracts are not reviewed.
3. The `forestswap` branch is pushed, so the repository link shows the source. Done, 13 Dec 2026.

**Status: the request was emailed to code@pharos.xyz on 13 Dec 2026.** Awaiting review. A plain-text copy of what was sent is in [`allowlist-email.txt`](allowlist-email.txt).

Deadline: Wed 16 Dec 2026, 23:59 UTC+8 (15:59 in the UK). Requests are added in batches about every 12 hours, and the last batch is Thu 17 Dec.

## The email

**To:** code@pharos.xyz

**Subject:** Allowlist: Forest Staking

> Hello,
>
> Please add our contract to TargetedSponsor's allowlist.
>
> Team: Forest Staking
> Contract to allowlist: ForestSwap, `0xb38AEbB6CB2E9Bb4C00536fBe857d6B415E17A19` (source verified)
> https://atlantic.pharosscan.xyz/address/0xb38AEbB6CB2E9Bb4C00536fBe857d6B415E17A19
> Public source: https://github.com/TaffForest/hollow/tree/forestswap (contracts in `contracts/swap/`, tests in `test/ForestSwap.t.sol`)
>
> What it does: ForestSwap is a small gasless swap demo for the challenge. It is a constant-product pool between a test token, tUSDC (`0xc56cf95d69f949D40087c59b354cc697e6c614f0`, source verified, 6 decimals, EIP-2612 permit), and PROS. A wallet with no gas calls `drip()` to receive 100 tUSDC, then `swapUsdcForNative(...)` to sell tUSDC for PROS. The swap carries a permit signature, so there is no separate approve transaction, and ForestSwap is the only contract a user calls. Only ForestSwap needs allowlisting.
>
> Limits in the contract, since TargetedSponsor sponsors every sender:
> - `drip()`: 100 tUSDC per call, three calls per address, ever.
> - `swapUsdcForNative`: at most 300 tUSDC per swap, with a minimum-output argument and a deadline.
> - No loops and no unbounded work. Measured locally, `drip` uses about 82,000 gas and a swap about 88,000, before the sponsor's own check.
> - The owner can pause the pool, which stops `drip` and both swaps.
> - A swap reads and writes one storage slot of the pool; it is guarded against re-entry.
>
> It is testnet only and not audited. tUSDC has no value and can only be minted by the pool. The pool holds about 0.02 PROS of our own liquidity.
>
> Thank you,
> Forest Staking

## What is being asked for, exactly

Only the `ForestSwap` address. `TestUSDC` is called by the pool, never directly by a sponsored user, so it does not need to be on the allowlist. It is verified so that reviewers can read it.

## After it is granted

```bash
node cli/hollow.mjs swap-status
```

prints `ForestSwap is allowlisted` once the sponsor reports it. Then follow section 10.7 of [`RUNBOOK.md`](RUNBOOK.md).
