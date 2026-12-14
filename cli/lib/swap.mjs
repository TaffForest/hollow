// SPDX-License-Identifier: Apache-2.0
// ForestSwap commands: deploy, seed, activate, drip, swap and status for the gasless swap demo.
// Every command that sends a transaction is a dry run until --broadcast is passed, and prints a
// preview and a gas check first. Sponsored calls go through sponsoredStep, the same path the
// boundary suite proved on Atlantic.

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ethers } from 'ethers';
import {
  ROOT,
  OUTCOME,
  decodeSwapError,
  fmt,
  hollowIface,
  keySlotName,
  loadDotEnv,
  loadWallet,
  minOutFor,
  nativeOutFromReceipt,
  quoteOut,
  redact,
  sendPlain,
  signPermit,
  sponsorAdapter,
  sponsoredStep,
  swapIface,
  toJson,
  usdcIface,
} from './core.mjs';

export const SWAP_COMMANDS = ['keygen', 'swap-status', 'swap-deploy', 'swap-seed', 'swap-activate', 'swap-link', 'swap-drip', 'swap', 'swap-agent'];

/** The ForestSwap calls the fuel card is asked to sponsor. Buying tUSDC with native needs gas money anyway, so it is left out. */
const FUEL_CARD_CALLS = ['drip', 'swapUsdcForNative'];

export const SWAP_HELP = `
ForestSwap: the gasless swap demo (Track 3)
  swap-status [--account DEMO]            Pool reserves, price, allowlist status and one account's balances
  swap-drip --account DEMO --broadcast    Sponsored: get 100 test USDC from the pool
  swap --account DEMO --amount 10 --broadcast
                                          Sponsored: sell test USDC for the native token, with a permit signature
                                          Options: --slippage <percent> (default 1) --min-out <native> --force
  swap-deploy --broadcast                 Deploy TestUSDC and ForestSwap (self-paid by DEPLOYER)
  swap-seed [--usdc 2000] [--native 0.02] --broadcast   Add liquidity (self-paid by DEPLOYER)
  swap-activate --to <address|slot> --broadcast         Send 1 wei so a new wallet exists on-chain (self-paid by DEPLOYER)
  keygen --slot DEPLOYER|DEMO             Create a fresh testnet key in .env if the slot is empty. Prints the address only
              Add --self-paid to swap-drip or swap to pay gas from the account itself instead of the sponsor.
              Sponsored commands use TargetedSponsor (--sponsor targeted), which pays for any sender
              calling an allowlisted contract.
  swap-link [--remove] --broadcast        Let the fuel card (HollowSponsor) pay for ForestSwap's drip and swap: two
                                          rules, set by its owner (self-paid by DEPLOYER). Then add --sponsor hollow
                                          to swap-drip or swap, and the sender's stake-earned allowance pays the gas.
                                          --payer-data <hex> passes a newcomer voucher to the fuel card.
  swap-agent --account DEMO [--sponsor targeted|hollow] --broadcast
                                          A rule-based agent, no AI: it gets test USDC when it runs short and swaps
                                          --amount (default 10) up to --max-swaps (default 3) times, checking the
                                          sponsor before every call. It stops when the sponsor would decline, for
                                          example when a fuel card allowance is used up. --min-price <native per tUSDC>
                                          makes it swap only at that price or better. --self-paid for local testing.`;

const usdc6 = (units) => ethers.formatUnits(units, 6);
const str = (v) => (v === undefined || v === true ? null : String(v));

function requireDeployment(config) {
  const { forestSwap, testUsdc } = config.contracts;
  if (!forestSwap || !testUsdc) {
    throw new Error('ForestSwap is not deployed yet. Run "hollow swap-deploy --broadcast" or set FORESTSWAP and FORESTSWAP_USDC in .env.');
  }
  return { pool: ethers.getAddress(forestSwap), token: ethers.getAddress(testUsdc) };
}

function requireFuelCard(config) {
  const card = config.contracts.hollow;
  if (!card || !ethers.isAddress(card)) throw new Error('The fuel card (HollowSponsor) is not deployed. Run "hollow deploy --broadcast" or set HOLLOW_SPONSOR in .env.');
  return ethers.getAddress(card);
}

const walletOrAddress = (value) => (ethers.isAddress(value) ? ethers.getAddress(value) : loadWallet(value).address);

async function accountState(rpc, address) {
  const [balanceHex, nonceHex] = await Promise.all([
    rpc.call('eth_getBalance', [address, 'latest']),
    rpc.call('eth_getTransactionCount', [address, 'latest']),
  ]);
  const balanceWei = BigInt(balanceHex);
  const nonce = BigInt(nonceHex);
  // The chain has no "does this account exist" call. An account that has received funds or sent
  // a transaction exists; one with neither has probably never been touched.
  return { balanceWei, nonce, activated: balanceWei > 0n || nonce > 0n };
}

/**
 * Preview and gas check for an ordinary self-paid transaction: does the call succeed, what will
 * it cost, and can the sender afford it. Returns { ok, gasLimit, feeWei, problems }.
 */
export async function plainPreview(rpc, wallet, { to = null, data = '0x', value = 0n }, label) {
  const problems = [];
  const call = { from: wallet.address, ...(to ? { to } : {}), data, value: ethers.toQuantity(value) };
  if (to) {
    try {
      await rpc.call('eth_call', [call, 'latest']);
    } catch (err) {
      const name = err.data ? decodeSwapError(err.data) : null;
      problems.push(`the call would revert${name ? `: ${name}` : ` (${redact(err.message).slice(0, 120)})`}`);
    }
  }
  let gasLimit = null;
  try {
    gasLimit = (BigInt(await rpc.call('eth_estimateGas', [call])) * 13n) / 10n;
  } catch (err) {
    if (!problems.length) problems.push(`gas could not be estimated (${redact(err.message).slice(0, 120)})`);
  }
  const [gasPriceHex, balanceHex] = await Promise.all([
    rpc.call('eth_gasPrice', []),
    rpc.call('eth_getBalance', [wallet.address, 'latest']),
  ]);
  const maxFeePerGas = BigInt(gasPriceHex) * 2n;
  const feeWei = gasLimit !== null ? gasLimit * maxFeePerGas : null;
  const balanceWei = BigInt(balanceHex);
  if (feeWei !== null && balanceWei < feeWei + value) {
    problems.push(`${wallet.address} holds ${fmt(balanceWei)} but needs up to ${fmt(feeWei + value)} (value plus the most gas could cost)`);
  }
  console.log(`\n[${label}] ${wallet.address} -> ${to ?? '(new contract)'}  self-paid`);
  if (value > 0n) console.log(`  value        ${fmt(value)}`);
  console.log(`  gas          ${gasLimit !== null ? `limit ${gasLimit} x maxFee ${ethers.formatUnits(maxFeePerGas, 'gwei')} gwei = at most ${fmt(feeWei)}` : 'no estimate'}`);
  console.log(`  balance      ${fmt(balanceWei)}`);
  console.log(`  gas check    ${problems.length ? problems.map((p) => `STOP ${p}`).join('\n               ') : 'ok'}`);
  return { ok: problems.length === 0, gasLimit, feeWei, problems };
}

/** Previews a self-paid transaction and, with `broadcast`, sends it. Returns the receipt or null. */
async function plainStep(rpc, config, wallet, tx, label, { broadcast, force = false }) {
  const pre = await plainPreview(rpc, wallet, tx, label);
  if (!broadcast) return null;
  if (!pre.ok && !force) {
    console.log('  Not sent. Fix the problem above, or pass --force to send it anyway.');
    process.exitCode = 3;
    return null;
  }
  const receipt = await sendPlain(rpc, config, wallet, { ...tx, gasLimit: pre.gasLimit });
  console.log(`  sent         ${receipt.transactionHash} (block ${BigInt(receipt.blockNumber)}, gas used ${BigInt(receipt.gasUsed)})`);
  return receipt;
}

/**
 * The guarded sponsored send: preview first, and do not broadcast a call the sponsor would
 * decline, a call the gas check stops, or a call from a wallet that does not exist on-chain yet.
 */
export async function guardedSponsoredStep(rpc, config, sponsor, wallet, params, { broadcast, force = false, printStep }) {
  const state = await accountState(rpc, wallet.address);
  const dry = await sponsoredStep(rpc, config, sponsor, wallet, params, { broadcast: false });
  if (!broadcast) {
    printStep(dry);
    if (!state.activated) console.log('  activation   NEEDS_ONE_TIME_ACTIVATION: this wallet has never received funds, so the node will not accept a 0x53 transaction from it.');
    return dry;
  }
  if (!force) {
    let stop = null;
    if (!state.activated) {
      stop = [4, 'Not sent. NEEDS_ONE_TIME_ACTIVATION: this wallet does not exist on-chain yet. Sponsorship pays gas; it does not', 'create the account. Run "hollow swap-activate --to <address> --broadcast" or use the faucet, then retry.'];
    } else if (!dry.preview.willPay) {
      stop = [2, 'Not sent. The sponsor would decline, and on Atlantic a decline is included as a failed transaction', 'that costs the sender a nonce and gas. Pass --force to send it anyway.'];
    } else if (dry.gasCheck.some((f) => f.level === 'block')) {
      stop = [3, 'Not sent. The gas check expects this transaction to fail after the sponsor has agreed to pay.', 'Fix the call, or pass --force to send it anyway.'];
    }
    if (stop) {
      printStep(dry);
      console.log(`\n${stop[1]}\n${stop[2]}`);
      process.exitCode = stop[0];
      return dry;
    }
  }
  const step = await sponsoredStep(rpc, config, sponsor, wallet, params, { broadcast: true });
  printStep(step);
  return step;
}

function recordEvidence(config, entry) {
  const dir = path.join(ROOT, 'evidence');
  mkdirSync(dir, { recursive: true });
  appendFileSync(path.join(dir, `forestswap-${config.network.chainId}.jsonl`), `${JSON.stringify(JSON.parse(toJson(entry)))}\n`);
}

function whoPaidLine(config, step) {
  const a = step.attribution;
  if (!a) return null;
  const explorer = `${config.network.explorerUrl}/tx/${a.txHash}`;
  if (a.feePayer === 'payer') return `Gas of ${fmt(a.feeWei)} ${config.network.nativeSymbol} was paid by the sponsor ${step.payer}. The wallet paid ${fmt(a.senderPaidWei)}.\n  ${explorer}`;
  return `Gas of ${fmt(a.feeWei)} ${config.network.nativeSymbol} was paid by ${a.feePayer === 'sender' ? 'the wallet itself' : 'an undetermined party'} (${a.classification}).\n  ${explorer}`;
}

// The agent's whole policy, as a pure function so it can be checked offline. It decides one step from
// what it can read: it never holds gas, so the only thing that pays for its actions is the sponsor.
export function agentDecide(state, rules) {
  if (!state.activated) return { action: 'stop', why: 'the wallet does not exist on-chain yet, so the network would refuse its transactions' };
  if (state.swapsDone >= rules.maxSwaps) return { action: 'stop', why: `it has made the ${rules.maxSwaps} swap${rules.maxSwaps === 1 ? '' : 's'} it was asked for` };
  if (state.usdc < rules.usdcIn) {
    return state.dripsLeft > 0
      ? { action: 'drip', why: `it holds ${usdc6(state.usdc)} tUSDC, less than the ${usdc6(rules.usdcIn)} it sells per swap` }
      : { action: 'stop', why: 'it is out of test USDC and has used all its requests to the pool' };
  }
  const quote = quoteOut(rules.usdcIn, state.reserveUsdc, state.reserveNative);
  if (quote === 0n) return { action: 'stop', why: 'the pool has no liquidity' };
  if (rules.minQuote && quote < rules.minQuote) return { action: 'wait', quote, why: 'the pool price is below its limit' };
  return { action: 'swap', quote, why: rules.minQuote ? 'the pool price meets its limit' : 'it holds enough test USDC' };
}

// Builds one swap: reads the pool and the token, signs the permit, and encodes the call.
async function buildSwap(rpc, config, wallet, { pool, token }, { usdcIn, slippageBps, minOut = null }) {
  const [[reserveUsdc, reserveNative], [balance], [nonce], [separator], block, before] = await Promise.all([
    rpc.read(swapIface, pool, 'reserves'),
    rpc.read(usdcIface, token, 'balanceOf', [wallet.address]),
    rpc.read(usdcIface, token, 'nonces', [wallet.address]),
    rpc.read(usdcIface, token, 'DOMAIN_SEPARATOR'),
    rpc.call('eth_getBlockByNumber', ['latest', false]),
    accountState(rpc, wallet.address),
  ]);
  const quote = quoteOut(usdcIn, reserveUsdc, reserveNative);
  const minNativeOut = minOut ?? minOutFor(quote, slippageBps);
  // The deadline is measured on the chain's clock, not this machine's.
  const deadline = BigInt(block.timestamp) + BigInt(config.swap.deadlineSeconds);
  const permit = signPermit(wallet, { chainId: config.network.chainId, token, spender: pool, value: usdcIn, nonce, deadline });
  if (permit.domainSeparator !== separator) throw new Error('The permit domain does not match the token. Check the chain id and the token address.');
  const data = swapIface.encodeFunctionData('swapUsdcForNative', [usdcIn, minNativeOut, deadline, permit.v, permit.r, permit.s]);
  return { data, quote, minNativeOut, balance, reserveUsdc, reserveNative, before };
}

export async function swapCommand(command, { args, config, rpc, broadcast, printStep }) {
  const sponsorName = str(args.sponsor) ?? 'targeted';
  const selfPaid = Boolean(args['self-paid']);
  const force = Boolean(args.force);
  const symbol = config.network.nativeSymbol;
  // A newcomer voucher for the fuel card travels in payerData; other sponsors ignore it.
  const payerData = str(args['payer-data']) ? { payerData: str(args['payer-data']) } : {};

  switch (command) {
    case 'keygen': {
      const slot = (str(args.slot) ?? '').toUpperCase();
      if (!['DEPLOYER', 'DEMO'].includes(slot)) throw new Error('Usage: hollow keygen --slot DEPLOYER|DEMO');
      const name = keySlotName(slot);
      const envPath = path.join(ROOT, '.env');
      loadDotEnv(envPath);
      if ((process.env[name] || '').trim()) {
        console.log(`${name} is already set. Address: ${loadWallet(slot).address}. Nothing changed.`);
        break;
      }
      const wallet = ethers.Wallet.createRandom();
      const text = existsSync(envPath) ? readFileSync(envPath, 'utf8') : '';
      const line = new RegExp(`^${name}=.*$`, 'm');
      const next = line.test(text) ? text.replace(line, `${name}=${wallet.privateKey}`) : `${text}${text.endsWith('\n') || !text ? '' : '\n'}${name}=${wallet.privateKey}\n`;
      writeFileSync(envPath, next, { mode: 0o600 });
      console.log(`Created a fresh testnet key in .env as ${name}. The key was not printed.`);
      console.log(`Address: ${wallet.address}`);
      break;
    }

    case 'swap-status': {
      const { pool, token } = requireDeployment(config);
      const [[reserveUsdc, reserveNative], [paused], [owner], heldHex] = await Promise.all([
        rpc.read(swapIface, pool, 'reserves'),
        rpc.read(swapIface, pool, 'paused'),
        rpc.read(swapIface, pool, 'owner'),
        rpc.call('eth_getBalance', [pool, 'latest']),
      ]);
      console.log(`ForestSwap ${pool}  (test USDC ${token})`);
      console.log(`  owner        ${owner}; paused ${paused}`);
      console.log(`  reserves     ${usdc6(reserveUsdc)} tUSDC and ${fmt(reserveNative)} ${symbol} (contract holds ${fmt(BigInt(heldHex))})`);
      if (reserveUsdc > 0n && reserveNative > 0n) {
        const ten = ethers.parseUnits(String(config.swap.swapUsdc), 6);
        console.log(`  price        ${config.swap.swapUsdc} tUSDC buys ${fmt(quoteOut(ten, reserveUsdc, reserveNative))} ${symbol} after the 0.3% fee`);
      } else console.log('  price        no liquidity yet. Run "hollow swap-seed --broadcast".');
      try {
        const sponsor = sponsorAdapter(config, 'targeted');
        const allowed = await sponsor.isAllowlisted(rpc, pool);
        console.log(`  sponsor      TargetedSponsor ${sponsor.address}: ${allowed ? 'ForestSwap is allowlisted' : 'ForestSwap is NOT allowlisted yet, so sponsored calls would be declined'}`);
      } catch (err) {
        console.log(`  sponsor      could not read TargetedSponsor (${redact(err.message).slice(0, 80)})`);
      }
      if (config.contracts.hollow && ethers.isAddress(config.contracts.hollow)) {
        const card = ethers.getAddress(config.contracts.hollow);
        try {
          const [[cardPaused], ...rules] = await Promise.all([
            rpc.read(hollowIface, card, 'paused'),
            ...FUEL_CARD_CALLS.map((fn) => rpc.read(hollowIface, card, 'ruleOf', [pool, swapIface.getFunction(fn).selector])),
          ]);
          const linked = FUEL_CARD_CALLS.map((fn, i) => `${fn} ${rules[i][0].allowed ? 'sponsored' : 'not sponsored'}`).join(', ');
          console.log(`  fuel card    HollowSponsor ${card}: ${linked}${cardPaused ? '; the sponsor is paused' : ''}`);
        } catch (err) {
          console.log(`  fuel card    could not read HollowSponsor (${redact(err.message).slice(0, 80)})`);
        }
      }
      if (args.account) {
        const account = walletOrAddress(str(args.account));
        const [state, [bal], [left]] = await Promise.all([
          accountState(rpc, account),
          rpc.read(usdcIface, token, 'balanceOf', [account]),
          rpc.read(swapIface, pool, 'dripsLeft', [account]),
        ]);
        console.log(`account ${account}`);
        console.log(`  balances     ${usdc6(bal)} tUSDC, ${fmt(state.balanceWei)} ${symbol} (${state.balanceWei} wei); nonce ${state.nonce}`);
        console.log(`  drips left   ${left}`);
        console.log(`  activation   ${state.activated ? 'exists on-chain' : 'NEEDS_ONE_TIME_ACTIVATION (never received funds)'}`);
      }
      break;
    }

    case 'swap-deploy': {
      const wallet = loadWallet('DEPLOYER');
      const artifact = (name) => {
        const file = path.join(ROOT, 'out', `${name}.sol`, `${name}.json`);
        if (!existsSync(file)) throw new Error(`Missing ${file}. Run "forge build" first.`);
        return JSON.parse(readFileSync(file, 'utf8'));
      };
      const usdcArt = artifact('TestUSDC');
      const poolArt = artifact('ForestSwap');
      const poolCode = (token) => ethers.concat([poolArt.bytecode.object, new ethers.Interface(poolArt.abi).encodeDeploy([token])]);
      console.log(`deployer ${wallet.address} on chain ${config.network.chainId}`);
      console.log('Three transactions: deploy TestUSDC, deploy ForestSwap, then TestUSDC.setMinter(ForestSwap).');

      const out = { chainId: config.network.chainId, deployer: wallet.address, compiler: { solc: '0.8.24', optimizerRuns: 200, evmVersion: 'paris' }, steps: [] };
      const note = (step, r) => out.steps.push({ step, txHash: r.transactionHash, block: Number(BigInt(r.blockNumber)) });

      const r1 = await plainStep(rpc, config, wallet, { data: usdcArt.bytecode.object }, 'deploy TestUSDC', { broadcast, force });
      if (!broadcast) {
        // The pool's constructor only stores the token address, so a placeholder sizes it correctly.
        await plainPreview(rpc, wallet, { data: poolCode(wallet.address) }, 'deploy ForestSwap');
        console.log('\nDry run. Add --broadcast to deploy.');
        break;
      }
      if (!r1) break;
      const token = ethers.getAddress(r1.contractAddress);
      note('deploy TestUSDC', r1);
      const r2 = await plainStep(rpc, config, wallet, { data: poolCode(token) }, 'deploy ForestSwap', { broadcast, force });
      if (!r2) break;
      const pool = ethers.getAddress(r2.contractAddress);
      note('deploy ForestSwap', r2);
      const r3 = await plainStep(rpc, config, wallet, { to: token, data: usdcIface.encodeFunctionData('setMinter', [pool]) }, 'TestUSDC.setMinter', { broadcast, force });
      if (!r3) break;
      note('TestUSDC.setMinter(ForestSwap)', r3);
      Object.assign(out, { testUsdc: token, forestSwap: pool });
      mkdirSync(path.dirname(config.swapDeploymentFile), { recursive: true });
      writeFileSync(config.swapDeploymentFile, `${toJson(out)}\n`);
      console.log(`\nTestUSDC   ${token}\nForestSwap ${pool}`);
      console.log(`Wrote ${path.relative(ROOT, config.swapDeploymentFile)}. Next: hollow swap-seed --broadcast, then verify both sources on the explorer.`);
      break;
    }

    case 'swap-seed': {
      const { pool } = requireDeployment(config);
      const wallet = loadWallet('DEPLOYER');
      const usdcAmount = ethers.parseUnits(str(args.usdc) ?? String(config.swap.seedUsdc), 6);
      const nativeAmount = ethers.parseEther(str(args.native) ?? String(config.swap.seedNative));
      const [reserveUsdc, reserveNative] = await rpc.read(swapIface, pool, 'reserves');
      console.log(`seed ${usdc6(usdcAmount)} tUSDC (minted by the pool) and ${fmt(nativeAmount)} ${symbol} into ${pool}`);
      console.log(`  reserves     now ${usdc6(reserveUsdc)} tUSDC / ${fmt(reserveNative)} ${symbol}; after ${usdc6(reserveUsdc + usdcAmount)} / ${fmt(reserveNative + nativeAmount)}`);
      const r = await plainStep(rpc, config, wallet, { to: pool, data: swapIface.encodeFunctionData('seed', [usdcAmount]), value: nativeAmount }, 'seed', { broadcast, force });
      if (!broadcast) console.log('\nDry run. Add --broadcast to send.');
      else if (r) recordEvidence(config, { kind: 'seed', txHash: r.transactionHash, block: BigInt(r.blockNumber), usdcAmount, nativeAmount, selfPaidBy: wallet.address });
      break;
    }

    case 'swap-activate': {
      const wallet = loadWallet('DEPLOYER');
      const target = str(args.to);
      if (!target) throw new Error('Usage: hollow swap-activate --to <address|DEMO> --broadcast');
      const to = walletOrAddress(target);
      const value = BigInt(str(args.wei) ?? '1');
      const state = await accountState(rpc, to);
      console.log(`activate ${to}: send ${value} wei from ${wallet.address}`);
      console.log(`  target now   balance ${state.balanceWei} wei, nonce ${state.nonce}: ${state.activated ? 'already exists on-chain' : 'has never received funds'}`);
      if (state.activated && !force) {
        console.log('  Nothing to do. Pass --force to send anyway.');
        break;
      }
      const r = await plainStep(rpc, config, wallet, { to, value }, 'activate', { broadcast, force });
      if (!broadcast) console.log('\nDry run. Add --broadcast to send.');
      else if (r) recordEvidence(config, { kind: 'activate', txHash: r.transactionHash, block: BigInt(r.blockNumber), to, valueWei: value, selfPaidBy: wallet.address });
      break;
    }

    case 'swap-link': {
      // The fuel card pays for ForestSwap: two rules on HollowSponsor, set by its owner. No contract is redeployed.
      const { pool } = requireDeployment(config);
      const card = requireFuelCard(config);
      const wallet = loadWallet('DEPLOYER');
      const allow = !args.remove;
      const cap = Number(config.hollow.maxGasLimitPerCall);
      console.log(`${allow ? 'link' : 'unlink'} fuel card ${card} ${allow ? 'to' : 'from'} ForestSwap ${pool}; owner ${wallet.address}`);
      let sent = 0;
      for (const fn of FUEL_CARD_CALLS) {
        const selector = swapIface.getFunction(fn).selector;
        const [rule] = await rpc.read(hollowIface, card, 'ruleOf', [pool, selector]);
        const same = rule.allowed === allow && (!allow || (Number(rule.maxGasLimit) === cap && rule.allowValue === false));
        console.log(`\n  ${fn} (${selector}): now ${rule.allowed ? `sponsored, gas limit cap ${rule.maxGasLimit}` : 'not sponsored'}`);
        if (same && !force) {
          console.log('  Nothing to do.');
          continue;
        }
        const data = hollowIface.encodeFunctionData('setRule', [pool, selector, allow, false, allow ? cap : 0]);
        const r = await plainStep(rpc, config, wallet, { to: card, data }, `setRule ${fn} ${allow ? 'on' : 'off'}`, { broadcast, force });
        if (r) {
          sent++;
          recordEvidence(config, { kind: allow ? 'link' : 'unlink', fn, selector, sponsor: card, target: pool, txHash: r.transactionHash, block: BigInt(r.blockNumber), selfPaidBy: wallet.address });
        }
      }
      if (!broadcast) console.log('\nDry run. Add --broadcast to send.');
      else if (sent) console.log(`\n${allow ? 'Linked' : 'Unlinked'}. Sponsored commands can now name the fuel card: --sponsor hollow.`);
      break;
    }

    case 'swap-drip': {
      const { pool, token } = requireDeployment(config);
      const wallet = loadWallet(str(args.account) ?? 'DEMO');
      const data = swapIface.encodeFunctionData('drip');
      const [[left], [amount]] = await Promise.all([
        rpc.read(swapIface, pool, 'dripsLeft', [wallet.address]),
        rpc.read(swapIface, pool, 'DRIP_AMOUNT'),
      ]);
      console.log(`drip ${usdc6(amount)} tUSDC to ${wallet.address} (${left} drips left for this address)`);
      if (selfPaid) {
        const r = await plainStep(rpc, config, wallet, { to: pool, data }, 'drip', { broadcast, force });
        if (!broadcast) console.log('\nDry run. Add --broadcast to send.');
        else if (r) recordEvidence(config, { kind: 'drip', txHash: r.transactionHash, block: BigInt(r.blockNumber), account: wallet.address, selfPaid: true });
      } else {
        const sponsor = sponsorAdapter(config, sponsorName);
        const step = await guardedSponsoredStep(rpc, config, sponsor, wallet, { label: 'drip', to: pool, data, ...payerData }, { broadcast, force, printStep });
        if (!broadcast) console.log('\nDry run. Add --broadcast to send.');
        if (step.outcome === OUTCOME.INCLUDED) {
          recordEvidence(config, { kind: 'drip', ...step });
          console.log(`\n${whoPaidLine(config, step)}`);
        }
      }
      if (broadcast) {
        const [bal] = await rpc.read(usdcIface, token, 'balanceOf', [wallet.address]);
        console.log(`balance now ${usdc6(bal)} tUSDC`);
      }
      break;
    }

    case 'swap': {
      const { pool, token } = requireDeployment(config);
      const wallet = loadWallet(str(args.account) ?? 'DEMO');
      const usdcIn = ethers.parseUnits(str(args.amount) ?? String(config.swap.swapUsdc), 6);
      const slippageBps = args.slippage !== undefined ? BigInt(Math.round(Number(args.slippage) * 100)) : BigInt(config.swap.slippageBps);

      const minOut = args['min-out'] !== undefined ? ethers.parseEther(str(args['min-out'])) : null;
      const { data, quote, minNativeOut, balance, reserveUsdc, reserveNative, before } = await buildSwap(rpc, config, wallet, { pool, token }, { usdcIn, slippageBps, minOut });

      console.log(`swap ${usdc6(usdcIn)} tUSDC for ${symbol} from ${wallet.address}`);
      console.log(`  wallet       ${usdc6(balance)} tUSDC, ${fmt(before.balanceWei)} ${symbol} (${before.balanceWei} wei)`);
      console.log(`  pool         ${usdc6(reserveUsdc)} tUSDC / ${fmt(reserveNative)} ${symbol}`);
      console.log(`  quote        ${fmt(quote)} ${symbol}; minimum accepted ${fmt(minNativeOut)}; deadline in ${config.swap.deadlineSeconds}s`);
      console.log('  permit       signed off-chain for exactly this amount, so no approve transaction is needed');
      try {
        await rpc.call('eth_call', [{ from: wallet.address, to: pool, data }, 'latest']);
      } catch (err) {
        const name = err.data ? decodeSwapError(err.data) : null;
        console.log(`  call check   would revert${name ? `: ${name}` : ` (${redact(err.message).slice(0, 120)})`}`);
      }

      let included = null;
      if (selfPaid) {
        const r = await plainStep(rpc, config, wallet, { to: pool, data }, 'swap', { broadcast, force });
        if (r) {
          included = { kind: 'swap', txHash: r.transactionHash, block: BigInt(r.blockNumber), account: wallet.address, selfPaid: true, usdcIn, nativeOut: nativeOutFromReceipt(r, pool, wallet.address) };
          console.log(`\nGas was paid by the wallet itself (self-paid run).\n  ${config.network.explorerUrl}/tx/${r.transactionHash}`);
        }
      } else {
        const sponsor = sponsorAdapter(config, sponsorName);
        const params = { label: 'swap', to: pool, data, ...payerData, nativeReceived: (receipt) => nativeOutFromReceipt(receipt, pool, wallet.address) };
        const step = await guardedSponsoredStep(rpc, config, sponsor, wallet, params, { broadcast, force, printStep });
        if (step.outcome === OUTCOME.INCLUDED) {
          included = { kind: 'swap', usdcIn, minNativeOut, quote, ...step };
          console.log(`\n${whoPaidLine(config, step)}`);
        }
      }
      if (!broadcast) console.log('\nDry run. Add --broadcast to send.');
      if (included) {
        recordEvidence(config, included);
        const [after, [balAfter]] = await Promise.all([accountState(rpc, wallet.address), rpc.read(usdcIface, token, 'balanceOf', [wallet.address])]);
        console.log(`balances     tUSDC ${usdc6(balance)} -> ${usdc6(balAfter)}; ${symbol} ${fmt(before.balanceWei)} -> ${fmt(after.balanceWei)}`);
      }
      break;
    }

    case 'swap-agent': {
      const { pool, token } = requireDeployment(config);
      const wallet = loadWallet(str(args.account) ?? 'DEMO');
      const usdcIn = ethers.parseUnits(str(args.amount) ?? String(config.swap.swapUsdc), 6);
      const maxSwaps = args['max-swaps'] !== undefined ? Number(args['max-swaps']) : 3;
      if (!Number.isInteger(maxSwaps) || maxSwaps < 1 || maxSwaps > 20) throw new Error('--max-swaps must be a whole number from 1 to 20.');
      const slippageBps = BigInt(config.swap.slippageBps);
      // --min-price is native token per 1 tUSDC; the agent compares it with the quote for its own amount.
      const minQuote = args['min-price'] !== undefined ? (ethers.parseEther(str(args['min-price'])) * usdcIn) / 1_000_000n : null;
      const rules = { usdcIn, maxSwaps, minQuote };
      const sponsor = selfPaid ? null : sponsorAdapter(config, sponsorName);
      const payerLine = selfPaid ? 'the wallet itself (self-paid run)' : `${sponsor.address} (${sponsorName})`;

      console.log(`agent        ${wallet.address}`);
      console.log(`  rules      sell ${usdc6(usdcIn)} tUSDC per swap, at most ${maxSwaps} swap${maxSwaps === 1 ? '' : 's'}${minQuote ? `, only when 1 tUSDC buys at least ${str(args['min-price'])} ${symbol}` : ''}`);
      console.log('             get test USDC from the pool when it runs short; check the sponsor before every call; stop when it would decline');
      console.log(`  gas payer  ${payerLine}`);

      const tally = { swapsDone: 0, calls: 0, sponsorPaidWei: 0n, walletPaidWei: 0n };
      let stopped = null;
      // Each round is one decision. The cap is generous: three requests to the pool plus the swaps.
      for (let round = 1; round <= maxSwaps + 4 && !stopped; round++) {
        const [acct, [usdc], [left], [reserveUsdc, reserveNative]] = await Promise.all([
          accountState(rpc, wallet.address),
          rpc.read(usdcIface, token, 'balanceOf', [wallet.address]),
          rpc.read(swapIface, pool, 'dripsLeft', [wallet.address]),
          rpc.read(swapIface, pool, 'reserves'),
        ]);
        // A self-paid run only needs gas; a sponsored one needs the account to exist.
        const state = { activated: selfPaid ? acct.balanceWei > 0n : acct.activated, usdc, dripsLeft: Number(left), reserveUsdc, reserveNative, swapsDone: tally.swapsDone };
        const d = agentDecide(state, rules);
        console.log(`\nround ${round}    ${d.action.toUpperCase()}: ${d.why}`);
        if (d.action === 'stop' || d.action === 'wait') { stopped = d.action === 'wait' ? `${d.why} (the quote is ${fmt(d.quote)} ${symbol}); run it again later` : d.why; break; }

        const call = d.action === 'drip'
          ? { label: 'agent drip', data: swapIface.encodeFunctionData('drip') }
          : { label: 'agent swap', data: (await buildSwap(rpc, config, wallet, { pool, token }, { usdcIn, slippageBps })).data };
        let receipt = null, step = null;
        if (selfPaid) {
          receipt = await plainStep(rpc, config, wallet, { to: pool, data: call.data }, call.label, { broadcast, force });
        } else {
          const params = { label: call.label, to: pool, data: call.data, ...payerData, nativeReceived: (r) => nativeOutFromReceipt(r, pool, wallet.address) };
          step = await guardedSponsoredStep(rpc, config, sponsor, wallet, params, { broadcast, force, printStep });
        }
        if (!broadcast) { stopped = 'this is a dry run, so it planned and checked its first action and sent nothing'; break; }

        if (selfPaid) {
          if (!receipt) { stopped = 'the check before sending expects this call to fail'; break; }
          tally.calls++;
          recordEvidence(config, { kind: d.action === 'drip' ? 'agent-drip' : 'agent-swap', txHash: receipt.transactionHash, block: BigInt(receipt.blockNumber), account: wallet.address, selfPaid: true });
        } else if (step.outcome !== OUTCOME.INCLUDED) {
          // Running out of sponsored budget is how this agent is meant to end, so it is not an error.
          if (step.preview && step.preview.willPay === false) { stopped = `the sponsor would decline its next call (${step.preview.decision ?? 'no reason given'}), so it sent nothing more`; process.exitCode = 0; }
          else stopped = 'its next call was not sent; see the check above';
          break;
        } else {
          tally.calls++;
          const a = step.attribution;
          if (a && a.feePayer === 'payer') tally.sponsorPaidWei += BigInt(a.feeWei);
          if (a) tally.walletPaidWei += BigInt(a.senderPaidWei ?? 0);
          recordEvidence(config, { kind: d.action === 'drip' ? 'agent-drip' : 'agent-swap', ...step });
          console.log(whoPaidLine(config, step));
          if (!a || a.classification !== 'SPONSORED_SUCCESS') { stopped = `its last call ended as ${a ? a.classification : 'unknown'}, so it stopped to be safe`; break; }
        }
        if (d.action === 'swap') tally.swapsDone++;
      }

      const [[usdcEnd], end] = await Promise.all([rpc.read(usdcIface, token, 'balanceOf', [wallet.address]), accountState(rpc, wallet.address)]);
      console.log(`\nagent stopped: ${stopped ?? 'it reached the end of its rounds'}.`);
      console.log(`  swaps made   ${tally.swapsDone} of ${maxSwaps}; transactions sent ${tally.calls}`);
      if (!selfPaid && broadcast) console.log(`  gas          sponsor paid ${fmt(tally.sponsorPaidWei)} ${symbol}; the agent's wallet paid ${fmt(tally.walletPaidWei)}`);
      console.log(`  wallet now   ${usdc6(usdcEnd)} tUSDC, ${fmt(end.balanceWei)} ${symbol}`);
      if (!broadcast) console.log('\nDry run. Add --broadcast to let the agent act.');
      break;
    }

    default:
      throw new Error(`Unknown swap command "${command}".`);
  }
}
