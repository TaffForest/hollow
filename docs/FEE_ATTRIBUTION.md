# Fee attribution

This note explains how `hollow verify` and `hollow inspect` decide who paid for a transaction, and what each outcome means. The measured values for a run are in `evidence/<sponsor>-onchain.md`.

## Evidence used

For every included transaction the tool reads three independent things:

1. **The receipt.** `type` must be `0x53`. The fee is `gasUsed * effectiveGasPrice`. `status` says whether the body succeeded.
2. **The sender's balance** before and after, net of any value the call moved. If this is zero, the sender did not pay for gas.
3. **The sponsor's own record.** An approval emits a log in the receipt (`Sponsored` for Hollow, `QuotaReserved` for ChallengeSponsor), and the sender's sponsor budget drops by the reservation, `gasLimit * maxFeePerGas`.

The balance of the shared SponsorRegistry vault is not used. Many participants draw on it at once, so its change proves nothing about one transaction.

## The three outcomes

| Verdict | Receipt | Sponsor log | Sender paid for gas | Budget spent | Who paid the fee |
| --- | --- | --- | --- | --- | --- |
| `SPONSORED_SUCCESS` | status 1 | present | 0 | the reservation | payer |
| `SPONSORED_APP_REVERT` | status 0 | present | 0 | the reservation | payer |
| `SPONSOR_DECLINED` | status 0 | absent | gas used up to the decline | 0 | sender |

Two of these are worth spelling out.

**An application revert still spends quota.** `willPay` runs and commits before the target call. When the target then reverts, the receipt has status 0 and contains only the sponsor's log; the body's own logs and state changes are gone. The payer still owes `gasUsed * effectiveGasPrice` and the sender's budget is still down by the reservation. This is documented protocol behaviour. Step S3 demonstrates it.

**A decline is paid for by the sender.** On Atlantic a sponsor decline is included as a failed transaction. It uses the sender's nonce and charges the sender for the gas used up to the decline. The sponsor's budget for that sender, and for everyone else, does not move. Steps S1 and S2 demonstrate it.

## Reservation and settlement

A quota policy cannot know `gasUsed` inside `willPay`, so it reserves the worst case, `gasLimit * maxFeePerGas`. The registry settles the actual `gasUsed * effectiveGasPrice` at the end of the block. The evidence table shows both numbers for each sponsored step. The reservation is always the larger one, and the difference is not returned to the sender's budget. An inflated `gasLimit` therefore burns quota for nothing, which is why the policy caps it per rule.

## Reading the run

A run supports the two boundaries when:

- S1 and S2 are `SPONSOR_DECLINED`, and the budgets of A and B read the same before and after each;
- S3 is `SPONSORED_APP_REVERT`, A's budget fell by exactly the reservation, and A paid nothing for gas;
- S4 is `SPONSORED_SUCCESS`, B paid nothing for gas, and B's budget before S4 equals B's budget at the start of the run.

The last condition is the control: nothing that A or C did touched B's quota.

Any outcome marked `REJECTED_BEFORE_INCLUSION` (the RPC refused the transaction, for example for the vault gas-price cap or water level) or `INCONCLUSIVE_TIMEOUT` (no receipt yet) is neither a pass nor a sponsor decision. The tool reports it as a failed check and says why.
