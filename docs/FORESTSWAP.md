# ForestSwap: a gasless swap demo

Track 3 of the *Build Gasless on Pharos* challenge. [Back to the README](../README.md).

A small swap demo for the challenge's **Track 3** (gasless apps). The story it shows is one sentence long. A wallet that holds test USDC and no gas token swaps into PROS, the native token, and a sponsor pays the gas.

> **Testnet demo. Not audited. Test tokens have no value.** `tUSDC` is a test token made for this demo and is not USDC. The pool owner can pause the pool and remove its liquidity. Do not send real funds to any of it.

## What has and has not been run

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

## How it works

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

## Activation: the one thing sponsorship cannot do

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

## Commands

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

## The page

[`web/swap.html`](../web/swap.html) walks through it: create a test wallet, activate it, get test USDC, swap, then read the balances and the line that says who paid the gas, with an explorer link.

- **Simulation** runs anywhere, with no deployment. It applies the pool's rules to made-up balances and sends nothing.
- **Live testnet** switches on when the page is served from the repository root and `deployments/forestswap-688689.json` exists. Browser wallets cannot sign type `0x53` yet, so the page creates a throwaway test wallet in the browser and checks its `0x53` encoder against the proposal's test vector first. It previews every transaction and does not send one the sponsor would decline, because a wallet with no gas cannot pay for a decline.

## The fuel card pays for ForestSwap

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

### Choosing the payer on the swap page

`web/swap.html` has a "Who pays the gas" switch in the swap step: the public sponsor, or the Forest fuel card. With the fuel card chosen, the page shows the wallet's allowance for the epoch as a meter. Each call draws it down by the reservation, the next call is declined when it runs out, and it refills at the next epoch.

- **Simulation:** complete. Staking and the next epoch are one click each, and are labelled as simulated. The numbers follow the contract: the lowest tier in `config/atlantic.json` (0.006 per epoch) and a reservation of `gasLimit * maxFeePerGas`.
- **Live testnet:** the page reads the wallet's allowance and the fuel card's decision from the deployed `HollowSponsor`, and names it as the payer. Today that decision is `Paused`, so the page reports "will decline" and sends nothing. Sending a fuel-card-sponsored transaction from the page has not been run.

## The agent

`swap-agent` is a small rule-based agent. It is not AI: its whole policy is the function `agentDecide` in `cli/lib/swap.mjs`, which is checked offline. It holds no gas, so the only thing that pays for what it does is the sponsor.

The fuel card does not know what is deciding to send a transaction; it sees a wallet, a call and that wallet's stake. So the same card works as a gas budget for any autonomous agent, AI or otherwise, and its limits (listed calls only, an allowance per epoch, a block and a pause held by the operator) sit outside the agent's control. The agent in this repository is rule-based. Separately, on 14 Dec 2026 an AI model (Claude, working in Claude Code) was given a plain-English goal and acted on it from wallet A through this CLI with the fuel card paying: four sponsored swaps, then it stopped when the goal was met. Its decisions and transactions are in [`evidence/ai-agent-688689.md`](../evidence/ai-agent-688689.md). That is a demonstration, not an AI agent shipped here.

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

## The allowlist

`TargetedSponsor` only pays for contracts its operators have allowlisted. The steps, and the exact request to send, are in [`docs/ALLOWLIST_REQUEST.md`](ALLOWLIST_REQUEST.md).
