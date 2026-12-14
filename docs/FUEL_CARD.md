# The fuel card (`HollowSponsor`)

Track 1 of the *Build Gasless on Pharos* challenge: a `willPay` policy in which gas allowance is earned by stake. [Back to the README](../README.md).

A `willPay` policy in which a sponsor pays the gas of the accounts staked with it, up to a per-epoch allowance set by their stake. Think of it as a fuel card a validator issues to its delegators. It is here to show a full policy with named decisions the tool can print, and as a starting point for your own.

## Why stake-earned gas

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

## What the policy enforces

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

## Run your own Hollow sponsor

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
node cli/hollow.mjs grant --for <address> --bonus 0.01 --broadcast   # operator gives one account a fixed allowance, no stake needed
node cli/hollow.mjs verify --sponsor hollow --broadcast
```

Tiers, epoch length, the sync lifetime and the gas-limit cap are in [`config/atlantic.json`](../config/atlantic.json). The demo tiers are sized for faucet balances; they are not an economic recommendation.

## Read real Pharos delegations

`contracts/PharosStakeSource.sol` is the adapter for the Pharos staking system contract (`0x4100000000000000000000000000000000000000` on mainnet and on Atlantic). Give it a validator pool id and `stakeOf(account)` returns that account's delegation to the pool. Stake with another validator earns nothing, and stake that is being withdrawn stops counting at once.

```bash
# config/atlantic.json: set hollow.pharosPoolId to your validator pool id (empty by default)
node cli/hollow.mjs deploy --stake-source pharos --broadcast
node cli/hollow.mjs stake --account A --amount 0.01 --broadcast   # delegate(bytes32) on the staking contract
```

The deploy also allows `delegate(bytes32)` on the staking contract as a sponsored call that may carry value, so a voucher can pay the gas for a newcomer's first delegation.

Forest Staking's mainnet pool id is `0xeafeace1003da69eaee009681ae8d6a59c108feecae58ff0121e19e0a9b89130`. Forest's Atlantic validator has been decommissioned, so the testnet demo uses `DemoStaking` and the adapter was verified against mainnet instead (see Status).

Keep `syncTtlEpochs * epochLength` at or below the network's withdrawal window. On mainnet that window was 83 to 84 epochs when checked, a little over a week.

## Plug in your own stake source

Hollow asks one question of the staking system:

```solidity
interface IStakeSource {
    function stakeOf(address account) external view returns (uint256);
}
```

Write an adapter that answers it from your staking contract (bonded stake only, excluding stake that is unbonding) and pass its address to the `HollowSponsor` constructor. `contracts/demo/DemoStaking.sol` is a complete example with an unbonding delay.

# Demo page

[`web/index.html`](../web/index.html) is a single-file front end for the example policy: create a test wallet, stake, watch the allowance appear, send transactions, and see who paid for each.

- **Simulation** runs anywhere, including straight from the file. It applies the same rules as the contract to made-up balances and sends nothing.
- **Live testnet** switches on when the page is served from the repository root and `deployments/hollow-688689.json` exists, for example with `python3 -m http.server` or GitHub Pages. It creates a test wallet in the browser, because browser wallets cannot sign type `0x53` transactions yet, and checks its `0x53` encoder against the proposal's test vector before enabling itself. Use that wallet for testnet funds only.

Live mode has been exercised against a local chain for everything except the `0x53` broadcast.
