# An AI agent on the fuel card

Run on Pharos Atlantic (chain 688689) on 14 Dec 2026.

**What this is.** The agent was Claude, an AI model made by Anthropic, working in Claude Code. It was given a goal in plain English, read the chain state with the Hollow CLI before each move, decided what to do, and sent each transaction with `node cli/hollow.mjs swap --account A --amount 5 --sponsor hollow --broadcast`. The team approved the goal and the run beforehand; the decisions inside it were the model's. This file was written by the same model from the command output.

**What this is not.** There is no AI agent in this repository for anyone to run. The repository's own agent, `swap-agent`, is rule-based. This run cannot be repeated exactly; what can be checked is every transaction below.

- Agent wallet: challenge wallet A, `0x46045eB54319121002AB72a5583441221bb08eF6`, staked 0.01 PROS with the fuel card
- Payer: HollowSponsor `0x8c14EE55fA0282C1b03fb5E4Be6D66086D109b1c`
- App: ForestSwap `0xb38AEbB6CB2E9Bb4C00536fBe857d6B415E17A19`

## The goal

> Swap about 20 tUSDC into PROS in small pieces, but stop if the price drops more than 2% or the card's allowance gets below half.

How the model read it: pieces of 5 tUSDC; "price" is the pool's spot price, PROS reserve divided by tUSDC reserve, measured against its value before the first swap; "half" is 0.015 PROS, half of the 0.03 PROS the card gives this wallet per epoch.

## Decisions

Start: pool 2080.0 tUSDC and 0.019233026574986901 PROS (spot 9.2466e-6 PROS per tUSDC); wallet 80 tUSDC; allowance 0.02419558 PROS.

| # | Seen before deciding | Decision and reason | Tx | Block | Fee, paid by the card | Wallet paid | Allowance after |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Price at the baseline; allowance 0.02419558; 0 of 20 swapped | Swap 5. Nothing is near a limit. | [`0x48ea9461fc3c403f6958f1196c4a1084dea22aaff7a28f91611f09ddfdc1a749`](https://atlantic.pharosscan.xyz/tx/0x48ea9461fc3c403f6958f1196c4a1084dea22aaff7a28f91611f09ddfdc1a749) | 34643588 | 0.000089716 | 0 | 0.02250726 |
| 2 | Price down 0.48%; allowance 0.02250726; 5 of 20 | Swap 5. Both limits have room. | [`0xe26030b521ee28b37cd52ca936e6da5f28a8addd5b4a07c33f875f10e0debe8c`](https://atlantic.pharosscan.xyz/tx/0xe26030b521ee28b37cd52ca936e6da5f28a8addd5b4a07c33f875f10e0debe8c) | 34643610 | 0.000089736 | 0 | 0.02081864 |
| 3 | Price down 0.95%; allowance 0.02081864; 10 of 20 | Swap 5. | [`0x679c7f9b9892ba08253c85b104537190768c12355dc31b971c228f76874a48f9`](https://atlantic.pharosscan.xyz/tx/0x679c7f9b9892ba08253c85b104537190768c12355dc31b971c228f76874a48f9) | 34643639 | 0.000089716 | 0 | 0.01913032 |
| 4 | Price down 1.42%; allowance 0.01913032; 15 of 20. One more piece leaves about 0.0174, above the 0.015 floor. | Swap 5, the last piece. | [`0xbcf0c7f47b723ec0ca93d174be94c273eafff213ed1115bd9a4807405515738c`](https://atlantic.pharosscan.xyz/tx/0xbcf0c7f47b723ec0ca93d174be94c273eafff213ed1115bd9a4807405515738c) | 34643664 | 0.000089716 | 0 | 0.017442 |
| 5 | Price down 1.89%; allowance 0.017442; 20 of 20 | Stop. The goal is met. Another piece would also have taken the price past the 2% limit. | none | | | | |

End: pool 2100.0 tUSDC and 0.019050401139406678 PROS; wallet 60 tUSDC; the wallet's PROS rose from 0.009870095879064207 to 0.01005272131464443, all of it swap proceeds. All four transactions are type `0x53`, status 1, verdict `SPONSORED_SUCCESS`; the receipts were read back from the chain and match.

## The card's limits hold whatever the agent decides

The model then tried something the card does not cover: a tUSDC `transfer` sent straight to the token contract with the card named as payer. It was a preview only (`node cli/hollow.mjs preview --account A --sponsor hollow --to <TestUSDC> --data <transfer>`); nothing was sent.

Result: `CallNotAllowed; willPay eth_call -> false`. The card pays for ForestSwap's two listed calls and nothing else. The same refusal is shown on-chain, for a different unlisted call, in step S1 of the Track 1 boundary suite.

## Not shown here

- The agent being stopped by the card (an exhausted allowance, a block, or a pause). The model stopped itself when its goal was met.
- The epoch did not roll over during the run, so no refill was involved.
