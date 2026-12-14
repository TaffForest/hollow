# Submission form answers

The form is https://forms.gle/MZh3wVj4VYKg8qb36 and takes one track per submission, so fill it in three times. The organisers confirmed on 14 Dec 2026 that one team may submit under all three tracks. Submissions close Sat 19 Dec 2026, 23:59 UTC+8 (15:59 UK time).

The answers below are plain text, ready to paste. The first four fields and the last are the same every time.

## Same for all three

Your Name / Your Team Name:

```text
Forest Staking
```

Discord Username and Telegram Username: yours. They are not stored in this repository.

Assigned Account B Public Address:

```text
0xE83Fed5e7B3c8aeC63674569f7994c193f088811
```

Public GitHub Repo URL & Commit Hash:

```text
https://github.com/TaffForest/hollow  commit 61c1b7df030c83b6f30afb72cb5ed23c0c3a7204
```

Confirmations: tick both. The repository holds no private keys and no `.env` file (`.env` is gitignored).

## Track 1: Custom willPay Policy Contract

What Did You Build?

```text
Forest Staking's fuel card for Pharos: HollowSponsor, a willPay policy a validator can run. It pays the gas of accounts staked with it, up to an allowance per epoch set by the size of their stake, and only for calls the owner has listed. It is live on Atlantic, passed our 13-check boundary suite on-chain, and pays for swaps on our Track 3 app, including runs by a rule-based agent; the same card can be the gas budget for any autonomous agent, AI or otherwise.
```

On-Chain Proof:

```text
B control: 0xaaf220391a2b26aa1f25291ff2c30f61979a4b5b35cbafce1efefab10aa67820
Boundary A, declined on-chain (unlisted call; account with no stake): 0x8b7d6f5effb70202c1e2722050b3e6eafd784c8b304f31207586e4ce4ea8bd38 and 0x205664d2ac2e349d1981d57ebf7f2412b918b33e4ae2cb433ce3441d7e336d6b
Boundary B, approved then app revert, allowance still spent: 0x0e7b91ddd21514f4410c63ff026a04c66faa7d253236f3b09e7f665568f22a96
Full proof: https://github.com/TaffForest/hollow/blob/main/SUBMISSION_PROOF.md#track-1-the-fuel-card-hollowsponsor
```

## Track 2: Preflight Guard / Monitor (SDK or CLI)

What Did You Build?

```text
Hollow, a CLI and small SDK for type 0x53 sponsored transactions that works with any sponsor. Before sending it names the sponsor's decision, checks the gas reserve against the sender's quota, and warns when a sponsor's pool is near the registry water level; afterwards it reads the receipt and says who paid. It refuses to broadcast a call the sponsor would decline.
```

On-Chain Proof:

```text
B control: 0x7428300f9cd0eb97937d76432fce04a4981456c4465296d691976c24f51b7bdb
Boundaries: 13/13 checks against the official ChallengeSponsor, four type 0x53 transactions, all in the proof file.
Full proof: https://github.com/TaffForest/hollow/blob/main/SUBMISSION_PROOF.md
```

## Track 3: Minimal Gasless App or Agent

What Did You Build?

```text
ForestSwap, a gasless swap: a wallet holding test USDC and no gas swaps into PROS and a sponsor pays the fee. The user calls one contract, and a permit signature removes the approve step. It runs from a CLI, a web page that signs 0x53 in the browser, and a rule-based agent, with gas paid by TargetedSponsor or by our own Track 1 sponsor.
```

On-Chain Proof:

```text
B control (sponsored drip on ForestSwap): 0xcc20d3b4a5040ccbdb9f557b86642338f949724bf91cd45f638b7e58e5a29aaa
Gasless swap from a wallet holding 1 wei: 0x3edca4c24ec83a6c43a0b2066b31b6b0dbf4dd657f14ed5a6d6887efdab2f0a5
Boundary 1, sponsor declined on-chain before allowlisting: 0x46781f50e9a74a336b80fcb6d5eb852a541d52fb6377f38e7928b97691b0cbab
Boundary 2, never-funded wallet refused by the network, then sponsored once it held 1 wei: 0x66020e8d8a4d161bb74b9b686a499a6caf31b1d6eb57dffe3b1debd720c549d2
Full proof: https://github.com/TaffForest/hollow/blob/main/SUBMISSION_PROOF.md#track-3-forestswap-a-gasless-swap
```
