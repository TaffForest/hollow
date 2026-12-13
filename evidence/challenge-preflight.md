# Boundary verification: challenge sponsor

- Chain ID: 688689
- Payer: `0xfa219F1493D5ee63cEbC266327E40F0A299D431B`
- Target: `0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983`
- Run started: 2026-12-13T11:31:40.715Z
- Mode: preflight only (nothing was sent)

## Initial snapshot (block 34559325)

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

