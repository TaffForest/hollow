# Runbook: from registration to submission

Everything here runs from the repository root. Commands that send transactions do nothing until `--broadcast` is added.

## 0. Before you start

- Challenge page: https://daffy-helicona-72b.notion.site/Build-Gasless-on-Pharos-Developer-Challenge-42be6346f1e880538bc4d1da4389ca72
- Deadlines, from the Step 2 guide (times are UTC+8, so 15:59 in the UK):
  - Wed 16 Dec 2026, 23:59 UTC+8: last day to email a Track 1 funding request. Optional for this entry (see step 7).
  - Sat 19 Dec 2026, 23:59 UTC+8: final submission.
- Step 2 guide: https://gist.github.com/code-tsao/92d422995552b995c03150009f3c9249
- Registration form: https://forms.gle/7hU3vY5B9r3NMEKi7
- Submission form: https://forms.gle/MZh3wVj4VYKg8qb36
- Support: the Pharos Discord, https://discord.com/invite/pharos

## 1. Register and get accounts

1. Fill in the registration form as Forest Staking. (Done. The entry goes in under Track 2, which is chosen on the submission form.)
2. You receive three pre-activated accounts, A, B and C, with a small gas balance each. A and B have a sponsorship quota on the official ChallengeSponsor. C has none.
3. Do the Step 1 warmup with the official starter kit (`./lab warmup --account warmup --broadcast` in `code-tsao/pharos-sponsored-tx-challenge-starter-kit`). It is one sponsored transaction and one rejected one from your own wallet.

## 2. Set up

```bash
npm ci
cp .env.example .env
```

Open `.env` and set `PRIVATE_KEY_A`, `PRIVATE_KEY_B`, `PRIVATE_KEY_C`. Set `PHAROS_RPC_URL` to a free ZAN or Alchemy Atlantic endpoint if you have one; the public endpoint also works but is rate-limited.

`.env` is in `.gitignore`. Never commit it and never paste a key into a chat or a command line.

## 3. Check the build

```bash
forge build && forge test     # expect: 64 tests passed
npm run selfcheck             # expect: 20 offline checks passed
npm run test:cli              # expect: 2 tests passed (needs anvil, which ships with Foundry)
```

## 4. Read-only checks against the official sponsor

Nothing in this step sends a transaction.

```bash
node cli/hollow.mjs monitor --sponsor challenge
node cli/hollow.mjs preview --account B --sponsor challenge
node cli/hollow.mjs preview --account A --sponsor challenge --run 0
node cli/hollow.mjs verify --sponsor challenge
```

What to expect:

- `monitor` prints the official sponsor's pool and a status. `pool OK` is the expected reading. A warning or alert here is information about their pool, not a fault in the tool, but save the output either way: it is the first live reading and belongs in the submission.
- The first `preview` should say `Approved` with `gas check ok`.
- The second should say `STOP CALL_LIKELY_TO_REVERT`, because `run(0)` reverts.
- `verify` should end with `8/8 checks passed`.

Save the output of the first three commands to `evidence/tool-readonly.txt` (copy and paste is fine). Check that it contains no keys before committing; the tool never prints them. If P1 fails, account B has no quota yet; check the Step 2 guide or ask in Discord before going further.

## 5. Collect the on-chain evidence

Run this once. Quotas are fixed for the round and steps S3 and S4 each spend one reservation.

```bash
node cli/hollow.mjs verify --sponsor challenge --broadcast
```

It sends four transactions and prints a verdict for each:

| Step | Sender | Expected verdict |
| --- | --- | --- |
| S1 | A | `SPONSOR_DECLINED` |
| S2 | C | `SPONSOR_DECLINED` |
| S3 | A | `SPONSORED_APP_REVERT` |
| S4 | B | `SPONSORED_SUCCESS` |

It then writes `evidence/challenge-onchain.json` and `evidence/challenge-onchain.md`. The proof records the sponsor's pool at the start of the run and the gas check finding for S3 (the deliberate revert). It also writes `SUBMISSION_PROOF.md` at the repository root, which is the file name the Step 2 guide asks for.

If a step reports `REJECTED_BEFORE_INCLUSION` or `INCONCLUSIVE_TIMEOUT`, stop. Do not re-run the whole suite. Run `node cli/hollow.mjs inspect <txHash>` for the hash it printed and read the RPC error. The most likely causes are a rate-limited RPC and an account with no gas balance to pay for a decline.

Open each transaction hash on https://atlantic.pharosscan.xyz and confirm it is there.

## 6. Publish the repository

1. Create a public GitHub repository and push this folder.
2. Before pushing, run `git status` and confirm `.env` is not listed.
3. Commit the files in `evidence/` and `SUBMISSION_PROOF.md`.
4. Update the Status table in `README.md` with the four transaction hashes.

## 7. Optional: ask for funding for the example sponsor

The Track 2 entry is complete without this step. The tool is proven against the official sponsor in steps 4 and 5. Do this only if you also want the example policy, `HollowSponsor`, running on Atlantic.

A self-deployed sponsor needs a locked balance above the registry water level: about 200 test PROS at a 10 gwei gas-price cap (the guide quotes about 400 at 20 gwei). The organisers fund reviewed Track 1 sponsors on request. The request must be emailed by Wed 16 Dec 2026, 23:59 UTC+8, and the repository must be public first.

Email `code@pharos.xyz` with the subject `Track 1 funding: Forest Staking`:

> Team: Forest Staking. Our entry is Hollow, tooling for sponsored transactions (Track 2). It includes a worked example policy, `HollowSponsor`, a stake-earned `willPay` contract, which we would like to run on Atlantic.
> Public source: `<repo link>`
> Sponsor address: not deployed yet. We will deploy on Atlantic once funding is confirmed.
> Planned gas-price cap: 10 gwei.
> `willPay` is deterministic, writes one per-sender slot, and has 64 tests.

## 8. Optional, if funded: run the example sponsor on Atlantic

Set `PRIVATE_KEY_DEPLOYER` and `PRIVATE_KEY_VOUCHER_SIGNER` in `.env` (two fresh testnet keys).

```bash
node cli/hollow.mjs deploy --broadcast
node cli/hollow.mjs fund --amount 200 --broadcast
node cli/hollow.mjs unpause --broadcast

node cli/hollow.mjs stake --account A --amount 0.01 --broadcast
node cli/hollow.mjs stake --account B --amount 0.01 --broadcast
node cli/hollow.mjs sync --for <address of A> --broadcast
node cli/hollow.mjs sync --for <address of B> --broadcast
```

Wait for the epoch to end (10 minutes with the default configuration), then:

```bash
node cli/hollow.mjs poke --broadcast
node cli/hollow.mjs status --account A        # epoch allowance should be above zero
node cli/hollow.mjs verify --sponsor hollow
node cli/hollow.mjs verify --sponsor hollow --broadcast
```

Staking needs a little PHRS in A and B (0.01 each, plus gas for the stake transaction). If their diagnostic balance is too small, top them up from the faucet.

Commit `deployments/hollow-688689.json` and the new files in `evidence/`. Verify the contract source on the explorer.

### Real Pharos delegations

Step 8 uses the demo staking contract, because Forest's Atlantic validator has been decommissioned and there is no Forest pool on the testnet to delegate to.

The adapter for real delegations, `PharosStakeSource`, is in the repository and was verified read-only against Pharos mainnet (see the README's Status table). To use it on a network where you run a validator, set `hollow.pharosPoolId` in `config/atlantic.json` to that pool's id and deploy with `node cli/hollow.mjs deploy --stake-source pharos --broadcast`.

## 9. Submit

Fill in the submission form with the repository link and choose **Track 2**. A summary you can paste:

> Hollow is a command-line tool and SDK for Pharos sponsored transactions that tells you what a transaction will cost, and who will pay, before you send it. It works with any sponsor, including the official ChallengeSponsor. Preflight guard: prints the sponsor's named decision and refuses to broadcast a call that would be declined. Gas check: flags a gas limit above the sponsor's cap, a limit or fee that reserves more quota than the call needs, and a call that will revert and spend quota anyway. Pool monitor: reads a payer's locked balance, gas-price cap and pending exit from the SponsorRegistry, compares them with the water level, and returns an exit code for cron or CI. Fee attribution: classifies any included receipt as sponsored success, sponsored application revert or sponsor decline, and shows who paid. One command runs the A / B / C boundary suite and writes the proof. The gas and pool rules are pure functions with 20 offline checks, and the repository includes a full worked example policy (stake-earned gas allowance, 64 Foundry tests) that the tool was built alongside.

Include the four transaction hashes from `evidence/challenge-onchain.md`, and the Hollow ones if step 8 was done.

## What has and has not been tested

- Tested: the contracts (Foundry), the `0x53` encoding (against the proposal's signed vector), the gas check and pool rules (offline checks), and the CLI end to end on a local chain, including `monitor` and the gas check.
- Not tested before your first run: broadcasting a `0x53` transaction to Atlantic, Atlantic's handling of the `payer` fields in `eth_estimateGas`, and `monitor` against the real SponsorRegistry. The water level it prints is an estimate (see the README). Step 4 exercises the read paths against the real chain without sending anything, so run it first.
