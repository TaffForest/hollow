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
forge build && forge test     # expect: 123 tests passed
npm run selfcheck             # expect: 32 offline checks passed
npm run test:cli              # expect: 3 tests passed (needs anvil, which ships with Foundry)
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
4. Update the Status table in `docs/TOOL.md` with the four transaction hashes.

## 7. Optional: ask for funding for the example sponsor

**Status, 13 Dec 2026:** `HollowSponsor` is deployed at `0x8c14EE55fA0282C1b03fb5E4Be6D66086D109b1c` (with `DemoStaking` at `0x60a3D1d1F012DC74b6b2388fF4E2692ad2DbAD03`), source-verified, paused and unfunded. It was deployed with `node cli/hollow.mjs deploy --max-fee-gwei 2 --broadcast`; the lower fee ceiling lets a deployer holding about 0.03 PROS pass the node's balance check. The organisers have offered to lock the vault for it: the reply they need (sponsor address and gas-price cap, by Wed 16 Dec 2026, 23:59 UTC+8) is in [`track1-email.txt`](track1-email.txt), and was sent on 13 Dec 2026. Step 8 below starts at `unpause` once the vault is locked, skipping `deploy` and `fund`.

**Status, 14 Dec 2026:** the organisers locked 205 PROS for the sponsor (block 34598818). A vault locked by someone else has a gas-price cap of 0, and the node rejects every `0x53` transaction naming it (`TX_SPONSOR_GASPRICE_TOO_HIGH`) until the owner sets one. `unpause` now checks this and sends `setVaultMaxGasPrice` first when the cap differs from `hollow.vaultMaxGasPriceGwei`. Run on Atlantic: cap set and unpaused, A and B staked 0.01 PROS each and synced (paid by `--account DEPLOYER`).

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

Staking needs a little PROS in A and B (0.01 each, plus gas for the stake transaction). If their diagnostic balance is too small, top them up from the faucet.

Commit `deployments/hollow-688689.json` and the new files in `evidence/`. Verify the contract source on the explorer.

### Real Pharos delegations

Step 8 uses the demo staking contract, because Forest's Atlantic validator has been decommissioned and there is no Forest pool on the testnet to delegate to.

The adapter for real delegations, `PharosStakeSource`, is in the repository and was verified read-only against Pharos mainnet (see the Status table in `docs/TOOL.md`). To use it on a network where you run a validator, set `hollow.pharosPoolId` in `config/atlantic.json` to that pool's id and deploy with `node cli/hollow.mjs deploy --stake-source pharos --broadcast`.

## 9. Submit

Fill in the submission form with the repository link and choose **Track 2**. A summary you can paste:

> Hollow is a command-line tool and SDK for Pharos sponsored transactions that tells you what a transaction will cost, and who will pay, before you send it. It works with any sponsor, including the official ChallengeSponsor. Preflight guard: prints the sponsor's named decision and refuses to broadcast a call that would be declined. Gas check: flags a gas limit above the sponsor's cap, a limit or fee that reserves more quota than the call needs, and a call that will revert and spend quota anyway. Pool monitor: reads a payer's locked balance, gas-price cap and pending exit from the SponsorRegistry, compares them with the water level, and returns an exit code for cron or CI. Fee attribution: classifies any included receipt as sponsored success, sponsored application revert or sponsor decline, and shows who paid. One command runs the A / B / C boundary suite and writes the proof. The gas and pool rules are pure functions with 20 offline checks, and the repository includes a full worked example policy (stake-earned gas allowance, 64 Foundry tests) that the tool was built alongside.

Include the four transaction hashes from `evidence/challenge-onchain.md`, and the Hollow ones if step 8 was done.

## 10. ForestSwap, the gasless swap demo (Track 3)

Work on the `forestswap` branch. `main` stays a complete Track 2 entry. Read [`FORESTSWAP.md`](FORESTSWAP.md) first for what the demo is and what has and has not been run.

Dates that matter, all UTC+8 (subtract 8 hours for UK time):

- **Wed 16 Dec 2026, 23:59**: last day to email the allowlist request. Requests are added in batches about every 12 hours, and the last batch is Thu 17 Dec. Aim to send it by Tue 15 Dec.
- **Sat 19 Dec 2026, 23:59**: submissions close.

### 10.1 Keys and funds

```bash
node cli/hollow.mjs keygen --slot DEPLOYER
node cli/hollow.mjs keygen --slot DEMO
```

Each creates a fresh testnet key in `.env` and prints only its address. Do not reuse the A / B / C challenge wallets for any of this.

Fund the **DEPLOYER** address from the Pharos faucet (https://testnet.pharosnetwork.xyz). It pays for three deployment transactions, the seed, and one 1-wei activation, and it supplies the pool's 0.02 PROS of liquidity. About 0.05 PROS is plenty at current prices; `swap-deploy` and `swap-seed` without `--broadcast` print the exact amounts they need. Do **not** fund the DEMO wallet: the point of the demo is that it holds no gas.

### 10.2 Check the build

```bash
forge build && forge test     # expect: 123 tests passed
npm run selfcheck             # expect: 32 offline checks passed
npm run test:cli              # expect: 3 tests passed
```

### 10.3 Deploy and seed

```bash
node cli/hollow.mjs swap-deploy               # dry run: sizes the gas, checks the balance
node cli/hollow.mjs swap-deploy --broadcast   # TestUSDC, ForestSwap, TestUSDC.setMinter(ForestSwap)
node cli/hollow.mjs swap-seed --broadcast     # 2000 tUSDC and 0.02 PROS
node cli/hollow.mjs swap-status
```

The addresses are written to `deployments/forestswap-688689.json`. Commit that file.

Optional but worth doing before asking anyone to sponsor it: one self-paid swap from the deployer, to see the contracts work on the real chain.

```bash
node cli/hollow.mjs swap-drip --account DEPLOYER --self-paid --broadcast
node cli/hollow.mjs swap --account DEPLOYER --amount 10 --self-paid --broadcast
```

### 10.4 Verify the source on the explorer

Unverified contracts are not reviewed for the allowlist. Both contracts were compiled with solc 0.8.24, optimizer on with 200 runs, EVM version paris, and have no library dependencies.

The explorer is run by SocialScan. These commands worked on 13 Dec 2026 for both contracts ("Pass - Verified", shown on the explorer as an exact match):

```bash
forge verify-contract <TestUSDC address> contracts/swap/TestUSDC.sol:TestUSDC \
  --chain-id 688689 --verifier custom \
  --verifier-url https://api.socialscan.io/pharos-atlantic-testnet/v1/explorer/command_api/contract \
  --verifier-api-key unused --compiler-version 0.8.24 --num-of-optimizations 200 --evm-version paris --watch

forge verify-contract <ForestSwap address> contracts/swap/ForestSwap.sol:ForestSwap \
  --chain-id 688689 --verifier custom \
  --verifier-url https://api.socialscan.io/pharos-atlantic-testnet/v1/explorer/command_api/contract \
  --verifier-api-key unused --compiler-version 0.8.24 --num-of-optimizations 200 --evm-version paris --watch \
  --constructor-args $(cast abi-encode "constructor(address)" <TestUSDC address>)
```

If that is refused, use the form at https://atlantic.pharosscan.xyz/verify-contract with a single flattened file per contract (`forge flatten contracts/swap/ForestSwap.sol`) and the compiler settings above. Either way, open both addresses on the explorer afterwards and confirm the source is shown.

### 10.5 Ask for the allowlist

Push the branch so the source is public, then send the email in [`docs/ALLOWLIST_REQUEST.md`](ALLOWLIST_REQUEST.md) with the two addresses filled in. Only `ForestSwap` needs allowlisting, because it is the only contract a user calls.

`node cli/hollow.mjs swap-status` shows whether the allowlist has been granted.

### 10.6 Settle the activation question

Done on 13 Dec 2026, and the answer is yes: 1 wei is enough (results in the Activation section of [`FORESTSWAP.md`](FORESTSWAP.md)). ReferenceApp is already allowlisted on TargetedSponsor, so this was tested before the pool was, without touching the A / B / C quotas. The three commands, for a new demo wallet:

```bash
node cli/hollow.mjs send --account DEMO --sponsor targeted --broadcast    # before activation: expect a refusal before inclusion
node cli/hollow.mjs swap-activate --to DEMO --broadcast                   # 1 wei from the deployer
node cli/hollow.mjs send --account DEMO --sponsor targeted --broadcast    # expect SPONSORED_SUCCESS, sender paid 0
```

The public RPC allows 500 requests per 5 minutes. If a command answers `HTTP 429`, wait a minute and run it again; nothing was sent.

### 10.7 The sponsored run

**Status:** the drip and the swap below were run on 14 Dec 2026 from the DEMO wallet, both `SPONSORED_SUCCESS` with the wallet paying 0. The hashes are in the status table of [`FORESTSWAP.md`](FORESTSWAP.md) and in `evidence/forestswap-688689.jsonl`.

Once `swap-status` shows the pool is allowlisted:

```bash
node cli/hollow.mjs swap-drip --account DEMO                 # dry run: preview and gas check
node cli/hollow.mjs swap-drip --account DEMO --broadcast
node cli/hollow.mjs swap --account DEMO --amount 10
node cli/hollow.mjs swap --account DEMO --amount 10 --broadcast
node cli/hollow.mjs inspect <txHash>
```

Each prints who paid, from the receipt. The steps are appended to `evidence/forestswap-688689.jsonl`. Two boundaries that belong to this app and need no transaction, because the preview stops them:

```bash
node cli/hollow.mjs swap --account DEMO --amount 10 --min-out 1 --broadcast   # SlippageExceeded: not sent, exit 3
node cli/hollow.mjs swap-drip --account DEMO --broadcast                      # after three drips: DripLimitReached, not sent
```

Then serve the page and run the same flow in live mode:

```bash
python3 -m http.server 8765      # from the repository root
# open http://localhost:8765/web/swap.html and choose "Live testnet"
```

### 10.8 Which track to submit

The submission form takes one track per submission. `main` is a complete Track 2 entry with its proof already recorded. Whether to submit the swap under Track 3 instead, or as well, depends on it working on the testnet in time and on whether the organisers accept two submissions from one team. Ask in the Pharos Telegram group before relying on the second. The B control and the boundary proof in `SUBMISSION_PROOF.md` are against the official ChallengeSponsor and stand for either track; add the sponsored swap's transaction hashes for Track 3.

### 10.9 The fuel card pays for ForestSwap

This joins Track 1 and Track 3: `HollowSponsor` becomes the payer for ForestSwap, so a staked account swaps on its stake-earned allowance. It needs the fuel card's vault to be funded and the sponsor unpaused (section 8). It does **not** need the TargetedSponsor allowlist.

**Status:** run on Atlantic on 14 Dec 2026. `swap-link --broadcast` set both rules, and wallet B (staked 0.01 PROS) swapped 10 tUSDC with `--sponsor hollow`: the fuel card paid the fee and B paid nothing. Hashes are in the Track 1 section of `SUBMISSION_PROOF.md`.

```bash
node cli/hollow.mjs swap-link                 # dry run
node cli/hollow.mjs swap-link --broadcast     # two setRule transactions, self-paid by DEPLOYER (the sponsor's owner)
node cli/hollow.mjs swap-status               # expect: fuel card ... drip sponsored, swapUsdcForNative sponsored
```

Then, with an account that has stake, has been synced, and is in an epoch after the sync (section 8 does this for A and B):

```bash
node cli/hollow.mjs swap-drip --account A --sponsor hollow                 # expect: preview Approved
node cli/hollow.mjs swap-drip --account A --sponsor hollow --broadcast
node cli/hollow.mjs swap --account A --amount 10 --sponsor hollow --broadcast
```

Boundaries that belong to this pairing: an account with no stake (`StakeProofStale` or `InsufficientAllowance`), a pool function that is not listed (`CallNotAllowed`), and the allowance running out inside one epoch.

### 10.10 The agent

A rule-based agent that gets test USDC when it runs short, swaps a fixed amount a fixed number of times, checks the sponsor before every call, and stops when the sponsor would decline. It is not AI. [`FORESTSWAP.md`](FORESTSWAP.md#the-agent) lists its rules.

**Status:** run on Atlantic on 14 Dec 2026 from the DEMO wallet with the public sponsor paying: two sponsored swaps, then it stopped. Run again the same day from wallet A with the fuel card paying (`--sponsor hollow --max-swaps 2`): one sponsored drip, two sponsored swaps, then it stopped. A's allowance went from 0.02937036 to 0.02419558 PROS. The agent being stopped by an exhausted allowance has not been run on Atlantic.

```bash
node cli/hollow.mjs swap-agent --account DEMO                              # dry run: one planned action, nothing sent
node cli/hollow.mjs swap-agent --account DEMO --max-swaps 2 --broadcast    # public sponsor pays: one drip, two swaps
node cli/hollow.mjs swap-agent --account A --sponsor hollow --broadcast    # after 10.9: the fuel card pays, and the
                                                                           # agent stops when A's allowance runs out
```

Each transaction is recorded in `evidence/forestswap-688689.jsonl` as `agent-drip` or `agent-swap`. The drip limit is three per address, ever, so one wallet can only feed the agent 300 tUSDC.

## What has and has not been tested

- Tested: the contracts (Foundry), the `0x53` encoding (against the proposal's signed vector), the gas check and pool rules (offline checks), and the CLI end to end on a local chain, including `monitor` and the gas check.
- Not tested before your first run: broadcasting a `0x53` transaction to Atlantic, Atlantic's handling of the `payer` fields in `eth_estimateGas`, and `monitor` against the real SponsorRegistry. The water level it prints is an estimate (see `docs/TOOL.md`). Step 4 exercises the read paths against the real chain without sending anything, so run it first.
- ForestSwap: tested locally only (Foundry, and the CLI on a local chain with self-paid gas). Nothing of it has been deployed or sent on Atlantic. Section 10 lists what remains, in order.
