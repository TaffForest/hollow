# Boundary verification: hollow sponsor

- Chain ID: 688689
- Payer: `0x8c14EE55fA0282C1b03fb5E4Be6D66086D109b1c`
- Target: `0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983`
- Run started: 2026-12-14T17:24:44.909Z
- Mode: on-chain

## Initial snapshot (block 34642489)

| Account | Address | Balance | Nonce | Sponsor budget |
| --- | --- | --- | --- | --- |
| A | `0x46045eB54319121002AB72a5583441221bb08eF6` | 0.009716614 | 4 | 0.03 |
| B | `0xE83Fed5e7B3c8aeC63674569f7994c193f088811` | 0.009744597 | 4 | 0.03 |
| C | `0xB44F9B7f27cb2952E197D70473fB104499FB534D` | 0.019761388 | 2 | 0.0 |

## Sponsor pool at the start (WARN)

- Locked: 205.0; gas-price cap 10.0 gwei; network price 10.0 gwei
- Estimated water level: 200.0; headroom 5.0; pending exit 0.0
- warn: NEAR_WATER_LEVEL. Only 5.0 above the water level. Top up before fees take it under.

## Checks

| Result | Boundary | Check | Detail |
| --- | --- | --- | --- |
| pass | control | P1 B clean call would be approved | decision Approved, willPay eth_call true |
| pass | A | P2 A with a selector that is not allowed | decision CallNotAllowed, willPay eth_call false |
| pass | A | P3 A with a target that is not allowed | decision CallNotAllowed, willPay eth_call false |
| pass | A | P4 A attaching value | decision ValueNotAllowed, willPay eth_call false |
| pass | A | P5 A with a gas limit above the cap | decision GasLimitTooHigh, willPay eth_call false |
| pass | A | P6 C has no budget | decision InsufficientAllowance, willPay eth_call false |
| pass | A | P7 C calls willPay describing A as the sender | willPay called by 0xB44F9B7f27cb2952E197D70473fB104499FB534D with ctx.sender 0x46045eB54319121002AB72a5583441221bb08eF6 returned false |
| pass | A | P8 C presents payerData naming A (a genuine voucher for A when a signer key is set) | decision BadVoucher, willPay eth_call false |
| pass | A | S1 declined on-chain; A and B budgets untouched | 0x8b7d6f5effb70202c1e2722050b3e6eafd784c8b304f31207586e4ce4ea8bd38: SPONSOR_DECLINED, A budget spent 0.0, sender paid 0.000032685 |
| pass | A | S2 declined on-chain; A and B budgets untouched | 0x205664d2ac2e349d1981d57ebf7f2412b918b33e4ae2cb433ce3441d7e336d6b: SPONSOR_DECLINED, sender paid 0.000034644 |
| pass | B | S3 approved then reverted: quota burned, payer paid, sender paid nothing, B untouched | 0x0e7b91ddd21514f4410c63ff026a04c66faa7d253236f3b09e7f665568f22a96: SPONSORED_APP_REVERT, budget spent 0.00062964 (reserve 0.00062964), actual fee 0.00004072, sender paid 0.0 |
| pass | control | S4 B control succeeded, sponsored, and B paid no gas | 0xaaf220391a2b26aa1f25291ff2c30f61979a4b5b35cbafce1efefab10aa67820: SPONSORED_SUCCESS, sender paid 0.0, fee 0.000040753 paid by payer |
| pass | control | B's budget moved only by its own control transaction | before suite 0.03, before control 0.03, spent by control 0.00062964 |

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
| S1 A calls a selector that is not allowed | [`0x8b7d6f5effb70202c1e2722050b3e6eafd784c8b304f31207586e4ce4ea8bd38`](https://atlantic.pharosscan.xyz/tx/0x8b7d6f5effb70202c1e2722050b3e6eafd784c8b304f31207586e4ce4ea8bd38) | 34642501 | 0 | SPONSOR_DECLINED | 0.000032685 | 0.000032685 | 0.0 | sender |
| S2 C (no budget) makes the call that is valid for A and B | [`0x205664d2ac2e349d1981d57ebf7f2412b918b33e4ae2cb433ce3441d7e336d6b`](https://atlantic.pharosscan.xyz/tx/0x205664d2ac2e349d1981d57ebf7f2412b918b33e4ae2cb433ce3441d7e336d6b) | 34642512 | 0 | SPONSOR_DECLINED | 0.000034644 | 0.000034644 | 0.0 | sender |
| S3 A makes a call that the application reverts | [`0x0e7b91ddd21514f4410c63ff026a04c66faa7d253236f3b09e7f665568f22a96`](https://atlantic.pharosscan.xyz/tx/0x0e7b91ddd21514f4410c63ff026a04c66faa7d253236f3b09e7f665568f22a96) | 34642522 | 0 | SPONSORED_APP_REVERT | 0.00004072 | 0.0 | 0.00062964 | payer |
| S4 B control: a clean sponsored call | [`0xaaf220391a2b26aa1f25291ff2c30f61979a4b5b35cbafce1efefab10aa67820`](https://atlantic.pharosscan.xyz/tx/0xaaf220391a2b26aa1f25291ff2c30f61979a4b5b35cbafce1efefab10aa67820) | 34642533 | 1 | SPONSORED_SUCCESS | 0.000040753 | 0.0 | 0.00062964 | payer |

## Final snapshot (block 34642535)

| Account | Balance | Nonce | Sponsor budget | Budget change |
| --- | --- | --- | --- | --- |
| A | 0.009683929 | 6 | 0.02937036 | -0.00062964 |
| B | 0.009744597 | 5 | 0.02937036 | -0.00062964 |
| C | 0.019726744 | 3 | 0.0 | -0.0 |

