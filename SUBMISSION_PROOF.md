# Boundary verification: challenge sponsor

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

