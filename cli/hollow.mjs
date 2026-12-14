#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Hollow CLI. Every command that changes chain state is a dry run until --broadcast is passed.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ethers } from 'ethers';
import {
  ROOT,
  Rpc,
  OUTCOME,
  appIface,
  attribute,
  buildContext,
  hollowIface,
  fmt,
  loadConfig,
  loadWallet,
  poolReport,
  pharosStakingIface,
  previewDecision,
  redact,
  registryIface,
  sendPlain,
  signVoucher,
  sizeGas,
  sponsorAdapter,
  sponsoredStep,
  stakingIface,
  toJson,
} from './lib/core.mjs';
import { runBoundarySuite, renderProof } from './lib/verify.mjs';
import { selfcheck } from './lib/selfcheck.mjs';
import { SWAP_COMMANDS, SWAP_HELP, swapCommand } from './lib/swap.mjs';

const HELP = `Hollow: preflight guard, gas check, pool monitor and fee attribution for Pharos sponsored transactions (type 0x53)
Works with any sponsor. Ships with a worked example policy, HollowSponsor (stake-earned gas).

Usage: node cli/hollow.mjs <command> [options]

Read-only
  selfcheck                         Offline checks: 0x53 encoding against the proposal's test vector
  status [--account A]              Sponsor configuration, vault, epoch, and one account's pass
  preview --account A [call]        The sponsor's decision and a gas check for a call, without sending anything
  inspect <txHash>                  Who paid for an included transaction, from its receipt
  monitor [--payer <address>]       A sponsor's locked pool against the water level; exit code 0 ok, 1 warn, 2 critical
                                    Options: --lookback <blocks> --warn-margin <percent> --level-gas <units> --json

Sponsored transactions
  send --account A [call] --broadcast      Preview and gas check, then send one 0x53 transaction through the sponsor
  verify --sponsor hollow|challenge        Boundary suite (preflight only)
  verify --sponsor ... --broadcast         Boundary suite with on-chain receipts and a proof file

Stake and vouchers (Hollow)
  stake --account A --amount 0.001 --broadcast    Delegate to the demo staking contract (self-paid)
  sync --for <address> --broadcast                Re-read an account's stake (self-paid, --account pays)
  poke --broadcast                                Advance the epoch if it has ended
  voucher --for <address> --bonus 0.003 [--epochs 12]   Sign an onboarding voucher, print payerData
  grant --for <address> --bonus 0.01 --broadcast  Operator credits an account with a fixed allowance that does not refill

Operating a sponsor
  deploy [--with-demo-app] --broadcast    Deploy DemoStaking and HollowSponsor, set rules and tiers
                                          (--max-fee-gwei <n> lowers the fee ceiling, for a deployer with little balance)
  deploy --stake-source pharos --broadcast   Same, reading real delegations to your Pharos validator pool
  fund --amount 200 --broadcast           Set the vault gas-price cap, then lock funds
  unpause --broadcast                     Start sponsoring

${SWAP_HELP.trim()}

Call options: --to <address> --data <hex> [--value <ether>] [--payer-data <hex>] [--gas-limit <n>]
              With no --to, the call is ReferenceApp.run(1). Use --run <n> for run(n).
Other:        --sponsor hollow|challenge|targeted (default hollow), --account A|B|C|WARMUP|DEPLOYER|DEMO

Keys are read from .env or the environment. They are never accepted on the command line.`;

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) {
      args._.push(a);
      continue;
    }
    const key = a.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) args[key] = true;
    else {
      args[key] = next;
      i++;
    }
  }
  return args;
}

function callFromArgs(config, args) {
  if (args.to) {
    return {
      to: ethers.getAddress(args.to),
      data: args.data && args.data !== true ? args.data : '0x',
      value: args.value ? ethers.parseEther(String(args.value)) : 0n,
    };
  }
  const n = args.run !== undefined ? BigInt(args.run) : 1n;
  return { to: config.contracts.referenceApp, data: appIface.encodeFunctionData('run', [n]), value: 0n };
}

function printStep(step) {
  const p = step.preview;
  console.log(`\n[${step.label}] ${step.sender} -> ${step.to}`);
  console.log(`  payer        ${step.payer} (${step.sponsor})`);
  console.log(`  gas          limit ${step.gasLimit} x maxFee ${ethers.formatUnits(step.maxFeePerGas, 'gwei')} gwei = reserve ${fmt(step.reserveWei)}`);
  if (step.estimateError) console.log(`  estimate     failed (${step.estimateError}); using the fallback gas limit`);
  console.log(`  preview      ${p.decision ?? 'unavailable'}; willPay eth_call -> ${p.willPay}`);
  for (const f of step.gasCheck ?? []) console.log(`  gas check    ${f.level === 'block' ? 'STOP' : 'note'} ${f.code}: ${f.message}`);
  if (step.gasCheck && step.gasCheck.length === 0) console.log(`  gas check    ok${step.estimatedGas ? ` (estimate ${step.estimatedGas})` : ''}`);
  console.log(`  outcome      ${step.outcome}`);
  if (step.rpcError) console.log(`  rpc error    ${step.rpcError}`);
  if (step.note) console.log(`  note         ${step.note}`);
  const a = step.attribution;
  if (a) {
    console.log(`  tx           ${a.txHash} (block ${a.block}, type ${a.type}, status ${a.status})`);
    console.log(`  fee          gasUsed ${a.gasUsed} x ${ethers.formatUnits(a.effectiveGasPrice, 'gwei')} gwei = ${fmt(a.feeWei)}`);
    console.log(`  sender paid  ${fmt(a.senderPaidWei)} for gas; sponsor budget spent ${fmt(a.budgetSpentWei)}`);
    console.log(`  verdict      ${a.classification}; fee paid by ${a.feePayer}`);
  }
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  const args = parseArgs(rest);
  if (!command || command === 'help' || args.help) {
    console.log(HELP);
    return;
  }
  if (command === 'selfcheck') {
    const ok = selfcheck();
    process.exitCode = ok ? 0 : 1;
    return;
  }

  const config = loadConfig();
  const rpc = new Rpc(config.rpcUrl);
  const broadcast = Boolean(args.broadcast);
  const which = args.sponsor && args.sponsor !== true ? String(args.sponsor) : 'hollow';

  if (SWAP_COMMANDS.includes(command)) {
    await swapCommand(command, { args, config, rpc, broadcast, printStep });
    return;
  }

  switch (command) {
    case 'status': {
      const sponsor = sponsorAdapter(config, which);
      const chainId = BigInt(await rpc.call('eth_chainId', []));
      console.log(`chain ${chainId}; sponsor ${sponsor.address} (${sponsor.kind})`);
      const [locked, cap, pending] = await rpc.read(sponsor.iface, sponsor.address, 'vaultStatus');
      console.log(`vault: locked ${fmt(locked)}, gas-price cap ${ethers.formatUnits(cap, 'gwei')} gwei, pending exit ${fmt(pending)}`);
      if (sponsor.kind === 'hollow') {
        const read = async (fn, a = []) => (await rpc.read(hollowIface, sponsor.address, fn, a))[0];
        const [epoch, startedAt, length, ttl, paused, signer, source] = await Promise.all(
          ['currentEpoch', 'epochStartedAt', 'epochLength', 'syncTtlEpochs', 'paused', 'voucherSigner', 'stakeSource'].map((f) => read(f))
        );
        console.log(`epoch ${epoch} (started ${new Date(Number(startedAt) * 1000).toISOString()}, length ${length}s, sync valid for ${ttl} epochs)`);
        console.log(`paused ${paused}; voucher signer ${signer}; stake source ${source}`);
        for (const t of await read('tiers')) console.log(`tier: stake >= ${fmt(t.minStake)} earns ${fmt(t.perEpochWei)} per epoch`);
      }
      if (args.account) {
        const account = ethers.isAddress(args.account) ? args.account : loadWallet(args.account).address;
        const b = await sponsor.budget(rpc, account);
        const balance = BigInt(await rpc.call('eth_getBalance', [account, 'latest']));
        console.log(`account ${account}: balance ${fmt(balance)}, epoch allowance ${fmt(b.epochLeftWei)}, bonus ${fmt(b.bonusWei)}`);
        if (sponsor.kind === 'hollow' && config.contracts.staking) {
          const [stake] = await rpc.read(stakingIface, config.contracts.staking, 'stakeOf', [account]);
          const [pass] = await rpc.read(hollowIface, sponsor.address, 'passOf', [account]);
          console.log(`  stake ${fmt(stake)}; per-epoch allowance ${fmt(pass.perEpochWei)}; last synced in epoch ${pass.syncedEpoch}`);
        }
      }
      break;
    }

    case 'monitor': {
      // Any payer can be watched: --payer <address>, or a configured sponsor by name.
      let payer;
      let label;
      if (args.payer && args.payer !== true) {
        payer = ethers.getAddress(String(args.payer));
        label = 'payer';
      } else {
        let chosen = which;
        if (!args.sponsor && !config.contracts.hollow) chosen = 'challenge';
        const sponsor = sponsorAdapter(config, chosen);
        payer = sponsor.address;
        label = sponsor.kind;
      }
      const report = await poolReport(rpc, config, payer, {
        levelGasUnits: args['level-gas'] && args['level-gas'] !== true ? BigInt(args['level-gas']) : null,
        warnMarginBps: args['warn-margin'] && args['warn-margin'] !== true ? BigInt(Math.round(Number(args['warn-margin']) * 100)) : BigInt(config.pool?.warnMarginBps ?? 1000),
        lookbackBlocks: args.lookback && args.lookback !== true ? BigInt(args.lookback) : 0n,
      });
      if (args.json) {
        console.log(toJson({ sponsor: label, ...report }));
      } else {
        const gwei = (w) => `${ethers.formatUnits(w, 'gwei')} gwei`;
        console.log(`pool ${report.status}  ${report.payer} (${label}) at block ${report.block}`);
        console.log(`  locked          ${fmt(report.lockedWei)}`);
        console.log(`  gas-price cap   ${gwei(report.maxGasPriceWei)} (network now ${gwei(report.networkGasPriceWei)})`);
        console.log(`  water level     ${fmt(report.waterLevelWei)} (estimate: ${report.levelGasUnits} gas units x cap)`);
        console.log(`  headroom        ${fmt(report.headroomWei)}; warns below ${fmt(report.warnBelowWei)}`);
        console.log(`  pending exit    ${fmt(report.pendingExitWei)}${report.pendingExitWei > 0n ? ` (claimable from block ${report.exitReadyBlock})` : ''}`);
        if (report.burnPerBlockWei !== null) {
          console.log(`  spend rate      ${fmt(report.burnPerBlockWei)} per block over the last ${report.lookbackBlocks} blocks${report.blocksLeft !== null ? `; about ${report.blocksLeft} blocks of headroom` : ''}`);
        }
        if (report.burnNote) console.log(`  spend rate      ${report.burnNote}`);
        for (const a of report.alerts) console.log(`  ${a.level === 'critical' ? 'ALERT' : 'warn '} ${a.code}: ${a.message}`);
        if (!report.alerts.length) console.log('  no alerts');
      }
      // Exit code for cron and CI: 0 ok, 1 warning, 2 critical.
      process.exitCode = report.status === 'OK' ? 0 : report.status === 'WARN' ? 1 : 2;
      break;
    }

    case 'preview':
    case 'send': {
      const sponsor = sponsorAdapter(config, which);
      const wallet = loadWallet(args.account || 'A');
      const call = callFromArgs(config, args);
      const params = {
        label: command,
        ...call,
        payerData: args['payer-data'] && args['payer-data'] !== true ? args['payer-data'] : '0x',
        gasLimit: args['gas-limit'] ? BigInt(args['gas-limit']) : null,
      };
      if (command === 'send' && broadcast && !args.force) {
        const dry = await sponsoredStep(rpc, config, sponsor, wallet, params, { broadcast: false });
        if (!dry.preview.willPay) {
          printStep(dry);
          console.log('\nNot sent. The sponsor would decline, and on Atlantic a decline is included as a failed');
          console.log('transaction that costs the sender a nonce and gas. Pass --force to send it anyway.');
          process.exitCode = 2;
          break;
        }
        const stops = dry.gasCheck.filter((f) => f.level === 'block');
        if (stops.length) {
          printStep(dry);
          console.log('\nNot sent. The gas check expects this transaction to spend quota or gas for nothing.');
          console.log('Fix the call or its gas limit, or pass --force to send it anyway.');
          process.exitCode = 3;
          break;
        }
      }
      const step = await sponsoredStep(rpc, config, sponsor, wallet, params, { broadcast: command === 'send' && broadcast });
      printStep(step);
      if (command === 'send' && !broadcast) console.log('\nDry run. Add --broadcast to send.');
      break;
    }

    case 'inspect': {
      const hash = args._[0];
      if (!hash) throw new Error('Usage: hollow inspect <txHash>');
      const [receipt, tx] = await Promise.all([
        rpc.call('eth_getTransactionReceipt', [hash]),
        rpc.call('eth_getTransactionByHash', [hash]),
      ]);
      if (!receipt) throw new Error('No receipt for that hash.');
      const sender = ethers.getAddress(receipt.from ?? tx.from);
      const n = BigInt(receipt.blockNumber);
      const payer = tx?.payer ?? null;
      let sponsor = null;
      for (const kind of ['hollow', 'challenge', 'targeted']) {
        try {
          const s = sponsorAdapter(config, kind);
          const named = payer && s.address.toLowerCase() === payer.toLowerCase();
          const logged = (receipt.logs ?? []).some((l) => l.address.toLowerCase() === s.address.toLowerCase());
          if (named || logged || (!payer && !sponsor && kind === which)) sponsor = s;
        } catch {
          /* that sponsor is not configured */
        }
      }
      const at = async (fn) => {
        try {
          return await fn();
        } catch {
          return null;
        }
      };
      const tag = (b) => ethers.toQuantity(b);
      const facts = {
        sender,
        valueWei: tx?.value ? BigInt(tx.value) : 0n,
        balanceBeforeWei: await at(async () => BigInt(await rpc.call('eth_getBalance', [sender, tag(n - 1n)]))),
        balanceAfterWei: await at(async () => BigInt(await rpc.call('eth_getBalance', [sender, tag(n)]))),
        budgetBeforeWei: sponsor ? await at(async () => (await sponsor.budget(rpc, sender, tag(n - 1n))).spendableWei) : null,
        budgetAfterWei: sponsor ? await at(async () => (await sponsor.budget(rpc, sender, tag(n))).spendableWei) : null,
      };
      const a = attribute(receipt, sponsor, facts);
      console.log(toJson({ sender, payer, sponsor: sponsor?.kind ?? null, ...a, balancesAtBlocks: { before: n - 1n, after: n }, ...facts }));
      if (facts.balanceBeforeWei === null) console.log('\nNote: this RPC did not serve balances at past blocks, so the sender side could not be checked.');
      break;
    }

    case 'verify': {
      const sponsor = sponsorAdapter(config, which);
      const wallets = { A: loadWallet('A'), B: loadWallet('B'), C: loadWallet('C') };
      let voucherSigner = null;
      try {
        voucherSigner = loadWallet('VOUCHER');
      } catch {
        voucherSigner = null;
      }
      const result = await runBoundarySuite(rpc, config, sponsor, wallets, { broadcast, voucherSigner, log: printStep });
      const dir = path.join(ROOT, 'evidence');
      mkdirSync(dir, { recursive: true });
      const stem = `${sponsor.kind}-${broadcast ? 'onchain' : 'preflight'}`;
      writeFileSync(path.join(dir, `${stem}.json`), `${toJson(result)}\n`);
      writeFileSync(path.join(dir, `${stem}.md`), renderProof(result, config));
      // The Step 2 guide asks for the on-chain proof under this name at the repository root.
      if (broadcast && sponsor.kind === 'challenge') writeFileSync(path.join(ROOT, 'SUBMISSION_PROOF.md'), renderProof(result, config));
      console.log(`\n${result.passed}/${result.checks.length} checks passed. Evidence: evidence/${stem}.json and evidence/${stem}.md`);
      for (const c of result.checks.filter((x) => !x.pass)) console.log(`  FAILED  ${c.id}: ${c.detail}`);
      if (!broadcast) console.log('Preflight only. Add --broadcast to collect on-chain receipts.');
      process.exitCode = result.passed === result.checks.length ? 0 : 1;
      break;
    }

    case 'stake': {
      const wallet = loadWallet(args.account || 'A');
      const amount = ethers.parseEther(String(args.amount || '0.001'));
      const target = config.contracts.stakingTarget || config.contracts.staking;
      if (!target) throw new Error('No staking contract configured. Deploy first or set HOLLOW_STAKING.');
      const poolId = config.contracts.poolId;
      const data = poolId ? pharosStakingIface.encodeFunctionData('delegate', [poolId]) : stakingIface.encodeFunctionData('delegate');
      console.log(`delegate ${fmt(amount)} from ${wallet.address} to ${target}${poolId ? ` (pool ${poolId.slice(0, 10)}…)` : ''}`);
      if (!broadcast) return console.log('Dry run. Add --broadcast to send.');
      const r = await sendPlain(rpc, config, wallet, { to: target, data, value: amount });
      console.log(`done in ${r.transactionHash}. Next: hollow sync --for ${wallet.address} --broadcast`);
      break;
    }

    case 'sync':
    case 'poke': {
      const sponsor = sponsorAdapter(config, 'hollow');
      const wallet = loadWallet(args.account || 'DEPLOYER');
      const target = command === 'sync' ? ethers.getAddress(String(args.for || wallet.address)) : null;
      const data = command === 'sync' ? hollowIface.encodeFunctionData('sync', [target]) : hollowIface.encodeFunctionData('poke');
      console.log(command === 'sync' ? `sync ${target} (paid by ${wallet.address})` : `poke (paid by ${wallet.address})`);
      if (!broadcast) return console.log('Dry run. Add --broadcast to send.');
      const r = await sendPlain(rpc, config, wallet, { to: sponsor.address, data });
      const [epoch] = await rpc.read(hollowIface, sponsor.address, 'currentEpoch');
      console.log(`done in ${r.transactionHash}. Epoch is now ${epoch}.`);
      if (target) console.log('A new or higher allowance starts with the next epoch.');
      break;
    }

    case 'grant': {
      // The operator credits an account with a fixed, non-refilling gas allowance. No stake is needed,
      // so it is the way to give one wallet (a demo wallet, an agent) a hard spending cap.
      const sponsor = sponsorAdapter(config, 'hollow');
      const wallet = loadWallet('DEPLOYER');
      if (!args.for || !args.bonus) throw new Error('grant needs --for <address> and --bonus <PROS>');
      const target = ethers.getAddress(String(args.for));
      const add = ethers.parseEther(String(args.bonus));
      if (add <= 0n || add >= 2n ** 64n) throw new Error('--bonus must be above 0 and below about 18.4');
      const [, bonusBefore] = await rpc.read(hollowIface, sponsor.address, 'available', [target]);
      console.log(`grant ${fmt(add)} of bonus allowance to ${target} on ${sponsor.address} (sent by ${wallet.address})`);
      console.log(`  bonus now ${fmt(bonusBefore)}; after ${fmt(bonusBefore + add)}. It does not refill.`);
      if (!broadcast) return console.log('Dry run. Add --broadcast to send.');
      const r = await sendPlain(rpc, config, wallet, { to: sponsor.address, data: hollowIface.encodeFunctionData('grantBonus', [[target], add]) });
      const [, bonusAfter] = await rpc.read(hollowIface, sponsor.address, 'available', [target]);
      console.log(`done in ${r.transactionHash}. Bonus is now ${fmt(bonusAfter)}.`);
      break;
    }

    case 'voucher': {
      const sponsor = sponsorAdapter(config, 'hollow');
      const signer = loadWallet('VOUCHER');
      const sender = ethers.getAddress(String(args.for));
      const bonusWei = ethers.parseEther(String(args.bonus || '0.003'));
      const [epoch] = await rpc.read(hollowIface, sponsor.address, 'currentEpoch');
      const validUntilEpoch = BigInt(epoch) + BigInt(args.epochs || 12);
      const v = signVoucher(signer, { chainId: config.network.chainId, sponsor: sponsor.address, sender, bonusWei, validUntilEpoch });
      const [onchain] = await rpc.read(hollowIface, sponsor.address, 'voucherDigest', [sender, bonusWei, validUntilEpoch]);
      if (onchain !== v.digest) throw new Error('Voucher digest does not match the contract. Check chain id and sponsor address.');
      console.log(toJson({ sender, bonusWei, validUntilEpoch, signer: signer.address, payerData: v.payerData }));
      break;
    }

    case 'deploy': {
      const wallet = loadWallet('DEPLOYER');
      const c = config.hollow;
      const artifact = (name) => {
        const file = path.join(ROOT, 'out', `${name}.sol`, `${name}.json`);
        if (!existsSync(file)) throw new Error(`Missing ${file}. Run "forge build" first.`);
        return JSON.parse(readFileSync(file, 'utf8'));
      };
      const deployOne = async (name, ctorArgs) => {
        const art = artifact(name);
        const data = ethers.concat([art.bytecode.object, new ethers.Interface(art.abi).encodeDeploy(ctorArgs)]);
        const r = await sendPlain(rpc, config, wallet, { data, maxFeePerGas: deployMaxFee });
        console.log(`  ${name} at ${r.contractAddress} (${r.transactionHash})`);
        return { address: ethers.getAddress(r.contractAddress), tx: r.transactionHash };
      };
      // --max-fee-gwei lowers the fee ceiling for the deployment, and with it the balance the node asks the deployer to hold.
      const deployMaxFee = args['max-fee-gwei'] ? ethers.parseUnits(String(args['max-fee-gwei']), 'gwei') : null;
      const cap = c.maxGasLimitPerCall;
      const registry = config.contracts.sponsorRegistry;
      console.log(`deployer ${wallet.address}; registry ${registry}; epoch ${c.epochLengthSeconds}s; sync valid for ${c.syncTtlEpochs} epochs`);
      if (!broadcast) return console.log('Dry run. Add --broadcast to deploy.');

      const out = { chainId: config.network.chainId, deployer: wallet.address, sponsorRegistry: registry, steps: [] };
      const step = async (label, to, data) => {
        const r = await sendPlain(rpc, config, wallet, { to, data, maxFeePerGas: deployMaxFee });
        out.steps.push({ step: label, txHash: r.transactionHash, block: Number(BigInt(r.blockNumber)) });
        console.log(`  ${label} (${r.transactionHash})`);
      };

      const usePharos = args['stake-source'] === 'pharos';
      let staking = null;
      let stakingTarget = null;
      let poolId = null;
      let delegateSelector = stakingIface.getFunction('delegate').selector;
      if (usePharos) {
        // Real delegations: a small adapter reads this validator pool from the Pharos staking contract.
        poolId = config.contracts.pharosPoolId;
        if (!/^0x[0-9a-fA-F]{64}$/.test(poolId || '')) {
          throw new Error('Set hollow.pharosPoolId in config/atlantic.json (or HOLLOW_PHAROS_POOL_ID) to your validator pool id.');
        }
        stakingTarget = ethers.getAddress(config.contracts.pharosStaking);
        const d = await deployOne('PharosStakeSource', [stakingTarget, poolId]);
        staking = d.address;
        delegateSelector = pharosStakingIface.getFunction('delegate').selector;
        out.steps.push({ step: 'deploy PharosStakeSource', txHash: d.tx });
      } else {
        staking = config.contracts.staking && !args['new-staking'] ? config.contracts.staking : null;
        if (!staking) {
          const d = await deployOne('DemoStaking', [c.unbondingSeconds]);
          staking = d.address;
          out.steps.push({ step: 'deploy DemoStaking', txHash: d.tx });
        }
        stakingTarget = staking;
      }
      let app = config.contracts.referenceApp;
      if (args['with-demo-app']) {
        const d = await deployOne('DemoApp', []);
        app = d.address;
        out.demoApp = app;
        out.steps.push({ step: 'deploy DemoApp', txHash: d.tx });
      }
      const d = await deployOne('HollowSponsor', [registry, staking, wallet.address, c.epochLengthSeconds, c.syncTtlEpochs, c.bucketCapWei]);
      const sponsor = d.address;
      out.steps.push({ step: 'deploy HollowSponsor', txHash: d.tx });
      Object.assign(out, {
        hollowSponsor: sponsor,
        stakeSourceKind: usePharos ? 'pharos' : 'demo',
        stakeSource: staking,
        stakingTarget,
        ...(usePharos ? { poolId } : { demoStaking: staking }),
        target: app,
      });

      await step('setRule app.run(uint256)', sponsor, hollowIface.encodeFunctionData('setRule', [app, appIface.getFunction('run').selector, true, false, cap]));
      await step('setRule delegate with value', sponsor, hollowIface.encodeFunctionData('setRule', [stakingTarget, delegateSelector, true, true, cap]));
      await step('setTiers', sponsor, hollowIface.encodeFunctionData('setTiers', [c.tiers.map((t) => ethers.parseEther(t.minStake)), c.tiers.map((t) => ethers.parseEther(t.perEpoch))]));
      try {
        const signer = loadWallet('VOUCHER').address;
        await step(`setVoucherSigner ${signer}`, sponsor, hollowIface.encodeFunctionData('setVoucherSigner', [signer]));
        out.voucherSigner = signer;
      } catch {
        console.log('  PRIVATE_KEY_VOUCHER_SIGNER is not set; vouchers stay off.');
      }
      mkdirSync(path.dirname(config.deploymentFile), { recursive: true });
      writeFileSync(config.deploymentFile, `${toJson(out)}\n`);
      console.log(`\nWrote ${path.relative(ROOT, config.deploymentFile)}. The sponsor is paused and unfunded.`);
      console.log('Next: hollow fund --amount <PROS> --broadcast, then hollow unpause --broadcast.');
      break;
    }

    case 'fund': {
      const sponsor = sponsorAdapter(config, 'hollow');
      const wallet = loadWallet('DEPLOYER');
      const amount = ethers.parseEther(String(args.amount));
      const price = ethers.parseUnits(String(config.hollow.vaultMaxGasPriceGwei), 'gwei');
      console.log(`set gas-price cap ${config.hollow.vaultMaxGasPriceGwei} gwei, then lock ${fmt(amount)} for ${sponsor.address}`);
      if (!broadcast) return console.log('Dry run. Add --broadcast to send.');
      await sendPlain(rpc, config, wallet, { to: sponsor.address, data: hollowIface.encodeFunctionData('setVaultMaxGasPrice', [price]) });
      const r = await sendPlain(rpc, config, wallet, { to: sponsor.address, data: hollowIface.encodeFunctionData('fundAndLock'), value: amount });
      console.log(`locked in ${r.transactionHash}. Funds locked in block N can sponsor from block N + 1.`);
      break;
    }

    case 'unpause': {
      const sponsor = sponsorAdapter(config, 'hollow');
      const wallet = loadWallet('DEPLOYER');
      // A vault locked by someone else (the organisers) has no gas-price cap yet. With a cap of 0 the
      // node rejects every 0x53 transaction naming this sponsor, so set it before unpausing.
      const price = ethers.parseUnits(String(config.hollow.vaultMaxGasPriceGwei), 'gwei');
      const [[cap], [locked]] = await Promise.all([
        rpc.read(registryIface, config.contracts.sponsorRegistry, 'maxGasPriceOf', [sponsor.address]),
        rpc.read(registryIface, config.contracts.sponsorRegistry, 'lockedBalanceOf', [sponsor.address]),
      ]);
      console.log(`vault for ${sponsor.address}: ${fmt(locked)} locked, gas-price cap ${ethers.formatUnits(cap, 'gwei')} gwei`);
      const needCap = cap !== price;
      if (needCap) console.log(`1. setVaultMaxGasPrice(${price}) on the sponsor: sets the cap to ${config.hollow.vaultMaxGasPriceGwei} gwei`);
      console.log(`${needCap ? '2' : '1'}. setPaused(false) on the sponsor: start sponsoring`);
      if (!broadcast) return console.log('Dry run. Add --broadcast to send.');
      if (needCap) {
        const c = await sendPlain(rpc, config, wallet, { to: sponsor.address, data: hollowIface.encodeFunctionData('setVaultMaxGasPrice', [price]) });
        console.log(`cap set in ${c.transactionHash}`);
      }
      const r = await sendPlain(rpc, config, wallet, { to: sponsor.address, data: hollowIface.encodeFunctionData('setPaused', [false]) });
      console.log(`unpaused in ${r.transactionHash}`);
      break;
    }

    default:
      console.log(HELP);
      process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(`error: ${redact(err.message)}`);
  process.exitCode = 1;
});

export { buildContext, previewDecision, sizeGas, OUTCOME };
