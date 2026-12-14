// SPDX-License-Identifier: Apache-2.0
// End-to-end test of the CLI against a local anvil chain. It covers everything except the
// broadcast of a type 0x53 transaction, which only a Pharos node accepts: deploy, configure, fund,
// stake, sync, epochs, vouchers, the gas check, the pool monitor, and every preflight decision
// in the boundary suite.
//
// Needs `anvil` on PATH (or ANVIL=/path/to/anvil) and `forge build` to have run. Skips otherwise.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { ethers } from 'ethers';
import { ROOT, Rpc, hollowIface, sendPlain, loadConfig } from '../../cli/lib/core.mjs';
import { runChecks } from '../../cli/lib/selfcheck.mjs';

const ANVIL = process.env.ANVIL || 'anvil';
const PORT = 8600 + Math.floor(Math.random() * 300);
const CHAIN_ID = 31337;
const artifactsReady = existsSync(path.join(ROOT, 'out', 'HollowSponsor.sol', 'HollowSponsor.json'));
const anvilReady = spawnSync(ANVIL, ['--version']).status === 0;

// anvil's default accounts, derived from the public test mnemonic so no key literal lives here.
const MNEMONIC = 'test test test test test test test test test test test junk';
const key = (i) => ethers.HDNodeWallet.fromPhrase(MNEMONIC, undefined, `m/44'/60'/0'/0/${i}`).privateKey;
const wallet = (i) => new ethers.Wallet(key(i));

test('offline self-check', () => {
  for (const c of runChecks()) assert.ok(c.pass, c.name);
});

test('CLI end to end on anvil', { skip: !(artifactsReady && anvilReady) && 'needs anvil and forge build' }, async (t) => {
  const anvil = spawn(ANVIL, ['--port', String(PORT), '--chain-id', String(CHAIN_ID), '--silent'], { stdio: 'ignore' });
  const deploymentFile = path.join(ROOT, 'deployments', `hollow-${CHAIN_ID}.json`);
  t.after(() => {
    anvil.kill();
    rmSync(deploymentFile, { force: true });
    for (const f of ['hollow-preflight.json', 'hollow-preflight.md']) rmSync(path.join(ROOT, 'evidence', f), { force: true });
  });

  const url = `http://127.0.0.1:${PORT}`;
  const rpc = new Rpc(url);
  for (let i = 0; i < 50; i++) {
    try {
      await rpc.call('eth_chainId');
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  const env = {
    ...process.env,
    PHAROS_RPC_URL: url,
    HOLLOW_CHAIN_ID: String(CHAIN_ID),
    HOLLOW_SPONSOR: '',
    HOLLOW_STAKING: '',
    PHAROS_REFERENCE_APP: '',
    PRIVATE_KEY_DEPLOYER: key(0),
    PRIVATE_KEY_A: key(1),
    PRIVATE_KEY_B: key(2),
    PRIVATE_KEY_C: key(3),
    PRIVATE_KEY_VOUCHER_SIGNER: key(4),
  };
  const [A, B, C] = [wallet(1), wallet(2), wallet(3)];

  // A registry that applies the ERC-165 probes, deployed from the test artifacts.
  Object.assign(process.env, { PHAROS_RPC_URL: url, HOLLOW_CHAIN_ID: String(CHAIN_ID) });
  const config = loadConfig();
  const registryArtifact = JSON.parse(readFileSync(path.join(ROOT, 'out', 'MockRegistry.sol', 'MockRegistry.json'), 'utf8'));
  const registry = (await sendPlain(rpc, config, wallet(0), { data: registryArtifact.bytecode.object })).contractAddress;
  env.HOLLOW_REGISTRY = registry;

  const cli = (...args) => {
    const r = spawnSync(process.execPath, [path.join(ROOT, 'cli', 'hollow.mjs'), ...args], { env, encoding: 'utf8' });
    return { code: r.status, out: `${r.stdout}${r.stderr}` };
  };
  const ok = (...args) => {
    const r = cli(...args);
    assert.equal(r.code, 0, `hollow ${args.join(' ')}\n${r.out}`);
    return r.out;
  };

  // Deploy, fund, unpause.
  ok('deploy', '--with-demo-app', '--broadcast');
  const deployment = JSON.parse(readFileSync(deploymentFile, 'utf8'));
  const sponsor = deployment.hollowSponsor;
  assert.ok(ethers.isAddress(sponsor));
  assert.match(ok('fund', '--amount', '5', '--broadcast'), /locked in/);
  ok('unpause', '--broadcast');
  const status = ok('status');
  assert.match(status, /locked 5\.0/);
  assert.match(status, /paused false/);

  // Nobody has stake yet: the control would be declined.
  let r = cli('verify', '--sponsor', 'hollow');
  assert.equal(r.code, 1, 'suite must fail before A and B have an allowance');

  // A and B stake and are synced. The allowance is not live in the same epoch.
  ok('stake', '--account', 'A', '--amount', '0.02', '--broadcast');
  ok('stake', '--account', 'B', '--amount', '0.02', '--broadcast');
  ok('sync', '--for', A.address, '--broadcast');
  ok('sync', '--for', B.address, '--broadcast');
  assert.match(ok('preview', '--account', 'A'), /preview\s+InsufficientAllowance/);

  // Next epoch.
  await rpc.call('evm_increaseTime', [config.hollow.epochLengthSeconds + 1]);
  await rpc.call('evm_mine', []);
  assert.match(ok('poke', '--broadcast'), /Epoch is now 2/);
  assert.match(ok('preview', '--account', 'A'), /preview\s+Approved; willPay eth_call -> true/);
  assert.match(ok('status', '--account', 'A'), /epoch allowance 0\.03/);

  // An operator grant: a fixed allowance for one account, with no stake. Dry run first, then sent.
  const grantee = '0x00000000000000000000000000000000000000A1';
  assert.match(ok('grant', '--for', grantee, '--bonus', '0.002'), /bonus now 0\.0; after 0\.002[\s\S]*Dry run/);
  assert.match(ok('grant', '--for', grantee, '--bonus', '0.002', '--broadcast'), /Bonus is now 0\.002/);
  assert.match(ok('grant', '--for', grantee, '--bonus', '0.001', '--broadcast'), /Bonus is now 0\.003/);

  // The whole preflight suite passes, including C presenting a genuine voucher made out to A.
  r = cli('verify', '--sponsor', 'hollow');
  assert.equal(r.code, 0, r.out);
  const evidence = JSON.parse(readFileSync(path.join(ROOT, 'evidence', 'hollow-preflight.json'), 'utf8'));
  assert.equal(evidence.checks.length, 8);
  assert.equal(evidence.passed, 8);
  const p8 = evidence.preflight.find((p) => p.id.startsWith('P8'));
  assert.equal(p8.decision, 'BadVoucher');

  // A voucher made out to C onboards C, who has no stake.
  assert.match(cli('preview', '--account', 'C').out, /preview\s+InsufficientAllowance/);
  const voucher = JSON.parse(ok('voucher', '--for', C.address, '--bonus', '0.004'));
  assert.equal(ethers.dataLength(voucher.payerData), 160);
  assert.match(ok('preview', '--account', 'C', '--payer-data', voucher.payerData), /preview\s+Approved; willPay eth_call -> true/);
  // The same voucher is useless to A's neighbour B.
  assert.match(ok('preview', '--account', 'B', '--payer-data', voucher.payerData), /preview\s+BadVoucher/);

  // send refuses to broadcast a call the sponsor would decline.
  r = cli('send', '--account', 'C', '--broadcast');
  assert.equal(r.code, 2, r.out);
  assert.match(r.out, /Not sent/);

  // Gas check: a clean call passes; a loose limit, a limit over the cap and a reverting call are named.
  assert.match(ok('preview', '--account', 'A'), /gas check\s+ok/);
  assert.match(ok('preview', '--account', 'A', '--gas-limit', '290000'), /GAS_LIMIT_OVERSIZED/);
  assert.match(ok('preview', '--account', 'A', '--gas-limit', '300001'), /STOP GAS_LIMIT_ABOVE_SPONSOR_CAP/);
  assert.match(ok('preview', '--account', 'A', '--run', '0'), /STOP CALL_LIKELY_TO_REVERT/);

  // Pool monitor: 5 locked is far below the default water level, and fine against a small one.
  r = cli('monitor');
  assert.equal(r.code, 2, r.out);
  assert.match(r.out, /pool CRITICAL/);
  assert.match(r.out, /BELOW_WATER_LEVEL/);
  r = cli('monitor', '--level-gas', '100000000');
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /pool OK/);
  assert.match(r.out, /water level\s+1\.0/);
  r = cli('monitor', '--level-gas', '480000000');
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /NEAR_WATER_LEVEL/);
  const asJson = JSON.parse(cli('monitor', '--payer', sponsor, '--level-gas', '100000000', '--json').out);
  assert.equal(asJson.status, 'OK');
  assert.equal(asJson.lockedWei, ethers.parseEther('5').toString());

  // The sponsor's own view agrees with what the CLI printed.
  const [left] = await rpc.read(hollowIface, sponsor, 'available', [A.address]);
  assert.equal(left, ethers.parseEther('0.03'));

  // Second deployment: stake read from a Pharos-shaped staking contract through PharosStakeSource.
  const stakingArtifact = JSON.parse(readFileSync(path.join(ROOT, 'out', 'MockPharosStaking.sol', 'MockPharosStaking.json'), 'utf8'));
  const stakingCode = ethers.concat([stakingArtifact.bytecode.object, new ethers.Interface(stakingArtifact.abi).encodeDeploy([84])]);
  const pharosStaking = (await sendPlain(rpc, config, wallet(0), { data: stakingCode })).contractAddress;
  const poolId = ethers.id('forest-test-pool');
  Object.assign(env, { HOLLOW_PHAROS_STAKING: pharosStaking, HOLLOW_PHAROS_POOL_ID: poolId });
  ok('deploy', '--with-demo-app', '--stake-source', 'pharos', '--broadcast');
  const second = JSON.parse(readFileSync(deploymentFile, 'utf8'));
  assert.equal(second.stakeSourceKind, 'pharos');
  assert.equal(second.poolId, poolId);
  assert.equal(second.stakingTarget.toLowerCase(), pharosStaking.toLowerCase());
  assert.notEqual(second.hollowSponsor, sponsor);
  ok('fund', '--amount', '5', '--broadcast');
  ok('unpause', '--broadcast');
  assert.match(ok('stake', '--account', 'A', '--amount', '0.02', '--broadcast'), /pool 0x/);
  assert.match(ok('status', '--account', 'A'), /stake 0\.02;/);
  ok('sync', '--for', A.address, '--broadcast');
  await rpc.call('evm_increaseTime', [config.hollow.epochLengthSeconds + 1]);
  await rpc.call('evm_mine', []);
  ok('poke', '--broadcast');
  assert.match(ok('preview', '--account', 'A'), /preview\s+Approved; willPay eth_call -> true/);
  // B staked only with the demo contract, not with this pool, so B earns nothing here.
  ok('sync', '--for', B.address, '--broadcast');
  assert.match(ok('preview', '--account', 'B'), /preview\s+InsufficientAllowance/);
});

// ForestSwap: deploy, seed, activate, drip and swap through the CLI. Gas is self-paid here,
// because only a Pharos node accepts a 0x53 transaction; the sponsored path is exercised up to
// the point of broadcast.
test('ForestSwap CLI end to end on anvil', { skip: !(artifactsReady && anvilReady && existsSync(path.join(ROOT, 'out', 'ForestSwap.sol', 'ForestSwap.json'))) && 'needs anvil and forge build' }, async (t) => {
  const port = PORT + 301;
  const anvil = spawn(ANVIL, ['--port', String(port), '--chain-id', String(CHAIN_ID), '--silent'], { stdio: 'ignore' });
  const deploymentFile = path.join(ROOT, 'deployments', `forestswap-${CHAIN_ID}.json`);
  const evidenceFile = path.join(ROOT, 'evidence', `forestswap-${CHAIN_ID}.jsonl`);
  t.after(() => {
    anvil.kill();
    rmSync(deploymentFile, { force: true });
    rmSync(evidenceFile, { force: true });
  });
  const url = `http://127.0.0.1:${port}`;
  const rpc = new Rpc(url);
  for (let i = 0; i < 50; i++) {
    try {
      await rpc.call('eth_chainId');
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  // DEMO is a brand-new wallet that has never received anything. A is funded by anvil.
  const demo = ethers.Wallet.createRandom();
  const trader = wallet(1);
  const env = {
    ...process.env,
    PHAROS_RPC_URL: url,
    HOLLOW_CHAIN_ID: String(CHAIN_ID),
    FORESTSWAP: '',
    FORESTSWAP_USDC: '',
    PRIVATE_KEY_DEPLOYER: key(0),
    PRIVATE_KEY_A: key(1),
    PRIVATE_KEY_DEMO: demo.privateKey,
  };
  const cli = (...args) => {
    const r = spawnSync(process.execPath, [path.join(ROOT, 'cli', 'hollow.mjs'), ...args], { env, encoding: 'utf8' });
    return { code: r.status, out: `${r.stdout}${r.stderr}` };
  };
  const ok = (...args) => {
    const r = cli(...args);
    assert.equal(r.code, 0, `hollow ${args.join(' ')}\n${r.out}`);
    return r.out;
  };

  // Nothing is deployed by a dry run.
  assert.match(ok('swap-deploy'), /Dry run/);
  assert.ok(!existsSync(deploymentFile));
  assert.match(cli('swap-status').out, /not deployed yet/);

  ok('swap-deploy', '--broadcast');
  const deployment = JSON.parse(readFileSync(deploymentFile, 'utf8'));
  assert.ok(ethers.isAddress(deployment.forestSwap) && ethers.isAddress(deployment.testUsdc));
  assert.equal(deployment.steps.length, 3);
  assert.match(ok('swap-status'), /no liquidity yet/);

  assert.match(ok('swap-seed'), /Dry run/);
  ok('swap-seed', '--broadcast');
  let status = ok('swap-status', '--account', 'DEMO');
  assert.match(status, /reserves\s+2000\.0 tUSDC and 0\.02 /);
  assert.match(status, /10 tUSDC buys 0\.000099205460778021 /);
  assert.match(status, /could not read TargetedSponsor/); // there is no TargetedSponsor on a local chain
  assert.match(status, /NEEDS_ONE_TIME_ACTIVATION/);

  // A sponsored call from a wallet that does not exist on-chain is stopped before it is sent.
  let r = cli('swap-drip', '--account', 'DEMO', '--broadcast');
  assert.equal(r.code, 4, r.out);
  assert.match(r.out, /NEEDS_ONE_TIME_ACTIVATION/);

  // Activation is one wei from the deployer.
  assert.match(ok('swap-activate', '--to', 'DEMO'), /Dry run/);
  ok('swap-activate', '--to', 'DEMO', '--broadcast');
  assert.equal(BigInt(await rpc.call('eth_getBalance', [demo.address, 'latest'])), 1n);
  assert.match(ok('swap-status', '--account', 'DEMO'), /exists on-chain/);
  assert.match(ok('swap-activate', '--to', 'DEMO', '--broadcast'), /Nothing to do/);

  // Activated, but the pool is not allowlisted on this chain: the sponsor would decline, so
  // nothing is sent.
  r = cli('swap-drip', '--account', 'DEMO', '--broadcast');
  assert.equal(r.code, 2, r.out);
  assert.match(r.out, /Not sent\. The sponsor would decline/);
  assert.equal(BigInt(await rpc.call('eth_getTransactionCount', [demo.address, 'latest'])), 0n);

  // Self-paid drip and swap from a funded account.
  assert.match(ok('swap-drip', '--account', 'A', '--self-paid'), /Dry run/);
  assert.match(ok('swap-drip', '--account', 'A', '--self-paid', '--broadcast'), /balance now 100\.0 tUSDC/);
  assert.match(ok('swap', '--account', 'A', '--self-paid'), /Dry run/);
  const nativeBefore = BigInt(await rpc.call('eth_getBalance', [trader.address, 'latest']));
  const swapOut = ok('swap', '--account', 'A', '--amount', '10', '--self-paid', '--broadcast');
  assert.match(swapOut, /tUSDC 100\.0 -> 90\.0/);
  assert.match(swapOut, /Gas was paid by the wallet itself/);
  const entries = readFileSync(evidenceFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const swapEntry = entries.find((e) => e.kind === 'swap');
  assert.equal(swapEntry.nativeOut, '99205460778021');
  assert.ok(BigInt(await rpc.call('eth_getBalance', [trader.address, 'latest'])) < nativeBefore + 99205460778021n, 'the trader paid its own gas');
  // No approve transaction was sent: drip and swap are the trader's only two transactions.
  assert.equal(BigInt(await rpc.call('eth_getTransactionCount', [trader.address, 'latest'])), 2n);

  // A minimum output above the quote is caught by the preview and not sent.
  r = cli('swap', '--account', 'A', '--amount', '10', '--min-out', '1', '--self-paid', '--broadcast');
  assert.equal(r.code, 3, r.out);
  assert.match(r.out, /SlippageExceeded/);
  assert.match(r.out, /Not sent/);

  // The drip limit: three per address, the fourth is caught by the preview.
  ok('swap-drip', '--account', 'A', '--self-paid', '--broadcast');
  ok('swap-drip', '--account', 'A', '--self-paid', '--broadcast');
  r = cli('swap-drip', '--account', 'A', '--self-paid', '--broadcast');
  assert.equal(r.code, 3, r.out);
  assert.match(r.out, /DripLimitReached/);

  // ---- The rule-based agent: decides one step per round and stops by itself. ----
  // A (now holding 290 tUSDC, no drips left) makes exactly the two swaps it was asked for.
  const agentDry = ok('swap-agent', '--account', 'A', '--self-paid', '--max-swaps', '2');
  assert.match(agentDry, /round 1\s+SWAP/);
  assert.match(agentDry, /dry run, so it planned and checked its first action and sent nothing/);
  const nonceBeforeAgent = BigInt(await rpc.call('eth_getTransactionCount', [trader.address, 'latest']));
  const agentRun = ok('swap-agent', '--account', 'A', '--self-paid', '--max-swaps', '2', '--broadcast');
  assert.match(agentRun, /round 3\s+STOP: it has made the 2 swaps it was asked for/);
  assert.match(agentRun, /swaps made\s+2 of 2; transactions sent 2/);
  assert.match(agentRun, /wallet now\s+270\.0 tUSDC/);
  assert.equal(BigInt(await rpc.call('eth_getTransactionCount', [trader.address, 'latest'])), nonceBeforeAgent + 2n);
  // A price limit above the market makes it wait and send nothing.
  const agentWait = ok('swap-agent', '--account', 'A', '--self-paid', '--min-price', '1', '--broadcast');
  assert.match(agentWait, /round 1\s+WAIT: the pool price is below its limit/);
  assert.match(agentWait, /transactions sent 0/);
  // With a sponsor that would decline, it sends nothing and ends cleanly.
  const agentDeclined = ok('swap-agent', '--account', 'A', '--max-swaps', '1', '--broadcast');
  assert.match(agentDeclined, /agent stopped: the sponsor would decline its next call/);
  assert.match(agentDeclined, /transactions sent 0/);

  // The sponsored swap builds, signs its permit and previews; it is not sent without --broadcast.
  const dry = ok('swap', '--account', 'A', '--amount', '10');
  assert.match(dry, /payer\s+0x78e4F60a08118F57b63f063bAC296cC38a4adA66 \(targeted\)/);
  assert.match(dry, /Dry run/);

  // ---- The fuel card pays for ForestSwap: HollowSponsor as the payer, linked by two rules. ----
  const fuelCardFile = path.join(ROOT, 'deployments', `hollow-${CHAIN_ID}.json`);
  t.after(() => rmSync(fuelCardFile, { force: true }));
  Object.assign(process.env, { PHAROS_RPC_URL: url, HOLLOW_CHAIN_ID: String(CHAIN_ID) });
  const registryArtifact = JSON.parse(readFileSync(path.join(ROOT, 'out', 'MockRegistry.sol', 'MockRegistry.json'), 'utf8'));
  env.HOLLOW_REGISTRY = (await sendPlain(rpc, loadConfig(), wallet(0), { data: registryArtifact.bytecode.object })).contractAddress;
  Object.assign(env, { HOLLOW_SPONSOR: '', HOLLOW_STAKING: '' });

  // Without a fuel card there is nothing to link.
  r = cli('swap-link');
  assert.notEqual(r.code, 0);
  assert.match(r.out, /fuel card \(HollowSponsor\) is not deployed/);

  ok('deploy', '--broadcast');
  ok('unpause', '--broadcast');
  assert.match(ok('swap-status'), /fuel card\s+HollowSponsor 0x[0-9a-fA-F]{40}: drip not sponsored, swapUsdcForNative not sponsored/);

  // Before the link the fuel card declines a ForestSwap call by name.
  assert.match(ok('swap-drip', '--account', 'A', '--sponsor', 'hollow'), /CallNotAllowed/);

  // A dry run sends nothing; the real run sets exactly two rules, and a second run has nothing to do.
  assert.match(ok('swap-link'), /Dry run/);
  assert.match(ok('swap-status'), /drip not sponsored/);
  const linked = ok('swap-link', '--broadcast');
  assert.equal((linked.match(/\n {2}sent {9}0x/g) || []).length, 2, linked);
  assert.match(ok('swap-status'), /drip sponsored, swapUsdcForNative sponsored/);
  assert.equal((ok('swap-link', '--broadcast').match(/Nothing to do/g) || []).length, 2);

  // After the link the call is allowed, so the decision moves on to the sender's allowance: A has no stake yet.
  const noStake = ok('swap-drip', '--account', 'A', '--sponsor', 'hollow');
  assert.doesNotMatch(noStake, /CallNotAllowed/);
  assert.match(noStake, /StakeProofStale|InsufficientAllowance/);

  // A stakes, is synced, and the allowance goes live in the next epoch. The fuel card then approves both calls.
  ok('stake', '--account', 'A', '--amount', '0.02', '--broadcast');
  ok('sync', '--for', trader.address, '--broadcast');
  await rpc.call('evm_increaseTime', [loadConfig().hollow.epochLengthSeconds + 1]);
  await rpc.call('evm_mine', []);
  ok('poke', '--broadcast');
  // A has used its three drips, so the sponsor would approve and the pool would then revert: the gas check stops it.
  const cardDrip = ok('swap-drip', '--account', 'A', '--sponsor', 'hollow');
  assert.match(cardDrip, /\(hollow\)/);
  assert.match(cardDrip, /preview\s+Approved/);
  const cardSwap = ok('swap', '--account', 'A', '--amount', '10', '--sponsor', 'hollow');
  assert.match(cardSwap, /\(hollow\)/);
  assert.match(cardSwap, /preview\s+Approved/);

  // Unlinking turns both rules off again.
  ok('swap-link', '--remove', '--broadcast');
  assert.match(ok('swap-status'), /drip not sponsored, swapUsdcForNative not sponsored/);
  assert.match(ok('swap', '--account', 'A', '--amount', '10', '--sponsor', 'hollow'), /CallNotAllowed/);
});
