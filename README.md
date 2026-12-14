# Hollow

**Gasless on Pharos, three ways.** Built by [Forest Staking](https://foreststaking.com), a Pharos validator, for the *Build Gasless on Pharos* developer challenge.

On Pharos someone else can pay your transaction fee. That someone is a sponsor contract, which says yes or no to each transaction before it runs. This repository holds three pieces built around that, one for each track of the challenge, and they work together.

| Track | Entry | What it is |
| --- | --- | --- |
| 1. Sponsor policy | **[The fuel card](docs/FUEL_CARD.md)** (`HollowSponsor`) | A sponsor a validator can run. Stake with it and it covers your gas, up to an allowance set by your stake. |
| 2. Preflight tool | **[Hollow](docs/TOOL.md)** | A command-line tool that tells you who will pay and what it will cost before you send, and who did pay afterwards. |
| 3. Gasless app | **[ForestSwap](docs/FORESTSWAP.md)** | A swap demo. A wallet with test USDC and no gas swaps into PROS, and a sponsor pays the fee. |

**Testnet only. Not audited. Test tokens have no value.**

## Watch it

[A two-minute video](docs/media/forestswap-demo.mp4) of the swap page on the live testnet: a brand-new wallet with no gas gets test USDC and swaps, first with the public testnet sponsor paying and then with the fuel card paying.

## What has been proven on the testnet

Everything below ran on Pharos Atlantic (chain 688689). Hashes, tables and limits are in [`SUBMISSION_PROOF.md`](SUBMISSION_PROOF.md).

| Entry | Result | Proof |
| --- | --- | --- |
| The fuel card | Funded by the organisers and live. 13 of 13 boundary checks passed through it. It then paid for swaps on ForestSwap sent from the CLI, a rule-based agent, the web page, and an AI model acting on a plain-English goal. | [Track 1](SUBMISSION_PROOF.md#track-1-the-fuel-card-hollowsponsor) |
| Hollow | 13 of 13 boundary checks against the official `ChallengeSponsor`, in four type `0x53` transactions. | [Track 2](SUBMISSION_PROOF.md) |
| ForestSwap | Allowlisted by the organisers. A wallet holding 1 wei got test USDC and swapped, with the sponsor paying both fees. | [Track 3](SUBMISSION_PROOF.md#track-3-forestswap-a-gasless-swap) |

All contracts are source-verified on the [explorer](https://atlantic.pharosscan.xyz). Locally: 123 Foundry tests, 32 offline checks and 3 end-to-end CLI tests.

## What it is not

- **A product.** It is a testnet demo, written quickly and not audited.
- **Real delegations.** On Atlantic the fuel card reads stake from a demo staking contract, because Forest Staking has no validator pool there. The adapter for real Pharos delegations is written and was checked read-only against mainnet; it is not deployed.
- **An AI agent.** The agent in this repository follows fixed rules. An AI model did use the fuel card once, operating this CLI, and that run is logged in [`evidence/ai-agent-688689.md`](evidence/ai-agent-688689.md).
- **A way to onboard a wallet from nothing.** An account must receive something once (1 wei is enough) before the network accepts a sponsored transaction from it.

Each doc lists what was and was not run in more detail.

## Try it

You need Node 18.18 or later. Nothing here sends a transaction: every command that can is a dry run unless you add `--broadcast`.

```bash
npm install
npm run selfcheck                                           # 32 offline checks
node cli/hollow.mjs monitor --sponsor challenge             # is the official sponsor's pool healthy?
node cli/hollow.mjs swap-status                             # the live pool, and which sponsors pay for it
python3 -m http.server 8765                                 # then open http://localhost:8765/web/swap.html
```

The swap page opens in a simulation that needs no setup. Its live testnet mode, the keys it needs and every other command are in [`docs/RUNBOOK.md`](docs/RUNBOOK.md).

## Where to read more

| If you want | Read |
| --- | --- |
| The tool: commands, gas check, pool monitor, using it as a library | [`docs/TOOL.md`](docs/TOOL.md) |
| The fuel card: the policy, why stake-earned gas, running your own | [`docs/FUEL_CARD.md`](docs/FUEL_CARD.md) |
| ForestSwap: how it works, the page, the agent, activation | [`docs/FORESTSWAP.md`](docs/FORESTSWAP.md) |
| The on-chain proof for all three tracks | [`SUBMISSION_PROOF.md`](SUBMISSION_PROOF.md) |
| Step-by-step commands for every run | [`docs/RUNBOOK.md`](docs/RUNBOOK.md) |
| Design notes and how fees are attributed | [`docs/DESIGN.md`](docs/DESIGN.md), [`docs/FEE_ATTRIBUTION.md`](docs/FEE_ATTRIBUTION.md) |

## Licence

Apache-2.0. See [`LICENSE`](LICENSE) and [`NOTICE`](NOTICE).
