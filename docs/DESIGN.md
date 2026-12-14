# Design notes

## The problem

A sponsor contract is a standing offer to pay strangers' gas. The policy has to decide who qualifies, how much each account gets, and how the offer is paid for. Flat allowlists and fixed per-account budgets answer the first two and leave the operator funding an open-ended cost.

Hollow uses stake as the answer to all three. Stake identifies who qualifies, sizes the allowance, and comes with revenue (validator commission, protocol fees) that funds it.

## Time without the clock

The Atlantic policy notes rule out `block.timestamp`, `block.number` and `blockhash` inside `willPay`, because nodes must reach the same decision. That makes a refilling allowance awkward: there is no "today".

Hollow keeps an epoch counter in storage.

- `poke()` is an ordinary transaction. It reads the clock and adds one to `currentEpoch` once `epochLength` seconds have passed. Anyone can call it. `sync()` calls it too.
- `willPay` reads `currentEpoch` and compares it with the epoch stored in the sender's pass. If they differ, the allowance refills lazily, in memory, and is written back with the rest of the pass on approval.

`willPay` therefore depends only on the context and on contract storage. `test_determinism_decisionIgnoresBlockTimeHeightAndRandomness` warps time, rolls the block number and changes `prevrandao`, and the decision does not move.

A missed `poke()` only delays a refill. It never grants one early.

## One slot per sender

Atlantic runs transactions in parallel and treats two transactions that write the same slot as conflicting. A sponsor that keeps a global counter serialises every transaction it sponsors.

An account's whole state fits in one 256-bit slot:

| Field | Bits | Meaning |
| --- | --- | --- |
| `epochLeftWei` | 64 | allowance left in `epoch` |
| `perEpochWei` | 64 | refill size, set by `sync()` |
| `bonusWei` | 64 | balance that does not refill |
| `epoch` | 24 | the epoch `epochLeftWei` belongs to |
| `syncedEpoch` | 24 | epoch of the last `sync()`; 0 means never |
| `flags` | 8 | voucher used, blocked |

An approval is one `SSTORE`, to `keccak256(sender, 5)`. `test_parallelism_willPayWritesOnlyTheSendersSlot` records storage accesses and asserts exactly that slot. A decline writes nothing. Redeeming a voucher sets a bit in the same slot, so replay protection costs no extra write and no shared nonce map.

`uint64` wei caps any single balance at about 18.4 PROS, which is far above a sensible per-account gas allowance. Reservations above that are declined.

The only shared state `willPay` can write is the optional circuit breaker: 16 buckets keyed by `sender % 16`, each capped per epoch. It bounds the sponsor's total exposure per epoch at `16 * bucketCapWei` whatever happens to individual accounts. It is off when `bucketCapWei` is zero, and then nothing shared is written.

`willPay` reads one packed configuration slot (`voucherSigner`, `currentEpoch`, `syncTtlEpochs`, `paused`, `epochStartedAt`) and one rule slot. Reads do not conflict with each other. They conflict with a write to the same slot, which happens once per epoch in `poke()`.

## Stake to allowance

`sync(account)` reads `stakeSource.stakeOf(account)`, maps it through the tier table and stores the result.

- **Upgrades wait an epoch.** A sync never tops up the current epoch. Stake that arrives and leaves inside one epoch earns nothing.
- **Downgrades are immediate.** If the new tier is lower, the current allowance is clamped at once.
- **Anyone can sync anyone.** The function writes only what the stake source says, so there is nothing to protect. This lets a keeper, or a competitor, strip an account the moment it unstakes.
- **Allowances expire.** `willPay` cannot call the stake source, so it cannot check that stake is still there. Instead a sync is valid for `syncTtlEpochs` epochs. After that the pass stops refilling and `preview` answers `StakeProofStale`.

The residual risk is stake that moves between accounts faster than a sync expires. That is a property of the stake source, and `IStakeSource` states the requirement. Pharos staking has a withdrawal window measured in epochs, which is the kind of source Hollow is meant for.

## Reading Pharos staking

`PharosStakeSource` answers `stakeOf` from one call to the Pharos staking contract, `getUserValidators(account)`, which returns the account's pool ids with a stake and a reward figure for each. The adapter returns the stake for its one pool and zero if the pool is not in the list.

What that call reports was checked against mainnet on 11 Dec 2026, on the seven delegators of one pool:

- The delegators' stakes added up to the pool's `totalStake` exactly, so the figure is the whole delegation.
- One delegator had called `undelegate` and had funds in the withdrawal window. That account's list no longer contained the pool. Unbonding stake is therefore excluded, as `IStakeSource` requires.
- Rewards are reported in a separate array and are not counted.

The compiled adapter was then run against the same mainnet state with an `eth_call` state override. It matched the direct reading for all seven accounts, including one with delegations in 26 pools.

Not checked: whether a delegation made in the current network epoch appears in the list before it activates. Hollow does not depend on the answer, because an allowance earned by new stake only starts with the next Hollow epoch.

The loop over pool ids runs only in `sync()`, an ordinary transaction. `willPay` never calls the adapter.

## Vouchers

A voucher is an EIP-712 message `Voucher(address sender, uint64 bonusWei, uint24 validUntilEpoch)` signed by `voucherSigner`, sent as `payerData = abi.encode(bonusWei, validUntilEpoch, v, r, s)`.

- It is bound to the sender, the sponsor contract and the chain through the digest. Another account presenting it fails signature recovery and is declined with `BadVoucher`.
- Expiry is in Hollow epochs, not seconds, for the same determinism reason.
- One per account, enforced by a flag in the pass. Once used, any `payerData` is ignored, so a client can keep sending the same bytes.
- A decline rolls the whole frame back, so a voucher is never consumed by a transaction that was not sponsored (`test_accounting_declineRollsEverythingBack`).
- Low-`s` signatures only, `v` of 27 or 28.

## Spend order

Epoch allowance first, then bonus. A staked user's one-time bonus is kept for when it is needed.

## What the tests model

`test/HollowBase.sol` has `_send`, a model of how an Atlantic node runs a `0x53` transaction with a contract payer:

1. call `willPay(ctx)` as the sender;
2. unless it returns canonical `true`, roll the frame back and skip the body;
3. otherwise keep its writes and logs and run the body as the sender; a body revert rolls back the body only.

The boundary tests use it, so "application revert still burns quota" and "a decline leaves no trace" are tested as sequences, not just as return values.

## Not done

- Charging only for successful calls. `willPay` runs before the target and cannot see the result. The Atlantic notes recommend compensating off-chain from receipt status.
- Refunding the gap between the reservation and the settled fee, for the same reason.
