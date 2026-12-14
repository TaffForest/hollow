// SPDX-License-Identifier: Apache-2.0
// Hollow core: configuration, a small JSON-RPC client, the PaymentContext builder, policy preview,
// 0x53 submission and receipt-based fee attribution. Everything here is importable as an SDK.

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ethers } from 'ethers';
import { signSponsoredTransaction, WILLPAY_SELECTOR } from './tx53.js';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

// ---------------------------------------------------------------------------
// ABIs
// ---------------------------------------------------------------------------

export const CTX_TUPLE =
  'tuple(uint256 chainId, address sender, uint64 nonce, uint64 gasLimit, uint256 maxFeePerGas, ' +
  'uint256 effectivePriorityFeePerGas, tuple(address to, uint256 value, bytes data)[] calls, bytes payerData)';

export const HOLLOW_DECISIONS = [
  'Approved',
  'Paused',
  'WrongChain',
  'NotSingleCall',
  'CallNotAllowed',
  'ValueNotAllowed',
  'GasLimitTooHigh',
  'Blocked',
  'BadVoucher',
  'StakeProofStale',
  'InsufficientAllowance',
  'CircuitBreaker',
];

// Index order matches ChallengeSponsor.Decision in the official starter kit.
export const CHALLENGE_DECISIONS = [
  'Approved',
  'Paused',
  'WrongChain',
  'SenderMismatch',
  'NotSingleCall',
  'WrongTarget',
  'NonZeroValue',
  'WrongSelector',
  'GasLimitTooHigh',
  'InsufficientBudget',
];

export const hollowIface = new ethers.Interface([
  `function willPay(${CTX_TUPLE} ctx) returns (bool)`,
  `function preview(${CTX_TUPLE} ctx) view returns (uint8 decision, uint256 reserveWei, uint256 epochLeftWei, uint256 bonusLeftWei)`,
  'function available(address account) view returns (uint256 epochLeftWei, uint256 bonusWei, bool stale)',
  'function passOf(address account) view returns (tuple(uint64 epochLeftWei, uint64 perEpochWei, uint64 bonusWei, uint24 epoch, uint24 syncedEpoch, uint8 flags))',
  'function ruleOf(address target, bytes4 selector) view returns (tuple(bool allowed, bool allowValue, uint32 maxGasLimit))',
  'function tiers() view returns (tuple(uint128 minStake, uint64 perEpochWei)[])',
  'function vaultStatus() view returns (uint256 lockedWei, uint256 maxGasPriceWei, uint256 pendingExitWei, uint256 exitReadyBlock)',
  'function voucherDigest(address sender, uint64 bonusWei, uint24 validUntilEpoch) view returns (bytes32)',
  'function DOMAIN_SEPARATOR() view returns (bytes32)',
  'function currentEpoch() view returns (uint24)',
  'function epochStartedAt() view returns (uint40)',
  'function epochLength() view returns (uint32)',
  'function syncTtlEpochs() view returns (uint24)',
  'function paused() view returns (bool)',
  'function owner() view returns (address)',
  'function operator() view returns (address)',
  'function voucherSigner() view returns (address)',
  'function stakeSource() view returns (address)',
  'function bucketCapWei() view returns (uint128)',
  'function sync(address account) returns (uint64)',
  'function poke() returns (uint24)',
  'function setRule(address target, bytes4 selector, bool allowed, bool allowValue, uint32 maxGasLimit)',
  'function setTiers(uint128[] minStake, uint64[] perEpochWei)',
  'function setVoucherSigner(address signer)',
  'function setPaused(bool paused)',
  'function setVaultMaxGasPrice(uint256 priceWei)',
  'function fundAndLock() payable',
  'function grantBonus(address[] accounts, uint64 addWei)',
  'event Sponsored(address indexed sender, uint64 indexed nonce, uint256 reservedWei, uint256 fromEpochWei, uint256 fromBonusWei, uint256 epochLeftWei, uint256 bonusLeftWei)',
  'event VoucherRedeemed(address indexed sender, uint256 bonusWei)',
]);

export const challengeIface = new ethers.Interface([
  `function checkPayment(${CTX_TUPLE} ctx) view returns (uint8 decision, uint256 reserveWei, uint256 remainingWei)`,
  'function remainingBudgetWei(address account) view returns (uint256)',
  'function maxGasLimitPerTx() view returns (uint64)',
  'function vaultStatus() view returns (uint256 lockedWei, uint256 maxGasPriceWei, uint256 pendingExitWei, uint256 exitReadyBlock)',
  'event QuotaReserved(address indexed sender, uint64 indexed nonce, uint256 reservedWei, uint256 remainingWei)',
]);

export const stakingIface = new ethers.Interface([
  'function delegate() payable',
  'function requestUndelegate(uint256 amount)',
  'function stakeOf(address account) view returns (uint256)',
]);

// The Pharos staking system contract, as far as Hollow needs it.
export const pharosStakingIface = new ethers.Interface([
  'function delegate(bytes32 _poolId) payable',
  'function getUserValidators(address) view returns (bytes32[] poolIds, uint256[] stakes, uint256[] rewards)',
]);

// The SponsorRegistry system contract: the locked pool every payer draws fees from.
export const registryIface = new ethers.Interface([
  'function lockedBalanceOf(address sponsor) view returns (uint256)',
  'function maxGasPriceOf(address sponsor) view returns (uint256)',
  'function withdrawalOf(address sponsor) view returns (uint256 amount, uint256 readyBlock)',
  'function getWithdrawDelayBlocks() view returns (uint256)',
]);

// TargetedSponsor, the public example sponsor: it pays for any sender calling an allowlisted
// contract. `sponsoredTarget(target)` returns the target when it is allowlisted and zero otherwise.
// Its approval log is matched by topic, as the starter kit does, because its source is not public.
export const targetedIface = new ethers.Interface([
  'function sponsoredTarget(address target) view returns (address)',
]);
export const TARGETED_APPROVAL_TOPIC = '0xb0cea34ae7776e233b4853d167b84e1b3c2cf280c406f3686b704fe85a9cf47b';
export const TARGETED_DECISIONS = ['Approved', 'TargetNotAllowlisted'];

// ForestSwap, the gasless swap demo, and its test token.
export const swapIface = new ethers.Interface([
  'function drip()',
  'function swapUsdcForNative(uint256 usdcIn, uint256 minNativeOut, uint256 deadline, uint8 v, bytes32 r, bytes32 s) returns (uint256 nativeOut)',
  'function swapNativeForUsdc(uint256 minUsdcOut, uint256 deadline) payable returns (uint256 usdcOut)',
  'function seed(uint256 usdcAmount) payable',
  'function removeLiquidity(uint256 bps)',
  'function setPaused(bool paused)',
  'function reserves() view returns (uint256 reserveUsdc, uint256 reserveNative)',
  'function quoteUsdcForNative(uint256 usdcIn) view returns (uint256)',
  'function quoteNativeForUsdc(uint256 nativeIn) view returns (uint256)',
  'function dripsTaken(address account) view returns (uint8)',
  'function dripsLeft(address account) view returns (uint8)',
  'function paused() view returns (bool)',
  'function owner() view returns (address)',
  'function usdc() view returns (address)',
  'function DRIP_AMOUNT() view returns (uint256)',
  'function MAX_DRIPS_PER_ADDRESS() view returns (uint8)',
  'function MAX_USDC_IN() view returns (uint256)',
  'event Dripped(address indexed account, uint256 amount, uint8 dripsTaken)',
  'event Swapped(address indexed trader, bool usdcIn, uint256 amountIn, uint256 amountOut, uint256 reserveUsdc, uint256 reserveNative)',
  'error NotOwner()',
  'error PoolPaused()',
  'error Reentrancy()',
  'error DripLimitReached()',
  'error Expired()',
  'error BadAmount()',
  'error NoLiquidity()',
  'error SlippageExceeded(uint256 amountOut, uint256 minAmountOut)',
  'error TransferFailed()',
  'error NativeSendFailed()',
  'error InsufficientBalance()',
  'error InsufficientAllowance()',
]);

export const usdcIface = new ethers.Interface([
  'function balanceOf(address account) view returns (uint256)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function nonces(address owner) view returns (uint256)',
  'function minter() view returns (address)',
  'function setMinter(address minter)',
  'function DOMAIN_SEPARATOR() view returns (bytes32)',
  'function name() view returns (string)',
]);

export const appIface = new ethers.Interface([
  'function run(uint256 input) returns (uint256)',
  'function ping() returns (bool)',
]);

// ---------------------------------------------------------------------------
// Configuration and keys
// ---------------------------------------------------------------------------

/** Minimal .env reader. Variables already in the environment win. */
export function loadDotEnv(envPath = path.join(ROOT, '.env')) {
  if (!existsSync(envPath)) return;
  for (const raw of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1);
    if (process.env[key] === undefined) process.env[key] = val;
  }
}

export function loadConfig() {
  loadDotEnv();
  const base = JSON.parse(readFileSync(path.join(ROOT, 'config', 'atlantic.json'), 'utf8'));
  const chainId = Number(process.env.HOLLOW_CHAIN_ID || base.network.chainId);
  const deploymentFile = path.join(ROOT, 'deployments', `hollow-${chainId}.json`);
  const deployment = existsSync(deploymentFile) ? JSON.parse(readFileSync(deploymentFile, 'utf8')) : {};
  const swapDeploymentFile = path.join(ROOT, 'deployments', `forestswap-${chainId}.json`);
  const swapDeployment = existsSync(swapDeploymentFile) ? JSON.parse(readFileSync(swapDeploymentFile, 'utf8')) : {};
  const env = (name, fallback = '') => (process.env[name] || fallback || '').trim();
  return {
    ...base,
    network: { ...base.network, chainId },
    rpcUrl: env('PHAROS_RPC_URL', base.network.defaultRpcUrl),
    deploymentFile,
    swapDeploymentFile,
    contracts: {
      targetedSponsor: env('PHAROS_TARGETED_SPONSOR', base.contracts.targetedSponsor),
      forestSwap: env('FORESTSWAP', swapDeployment.forestSwap),
      testUsdc: env('FORESTSWAP_USDC', swapDeployment.testUsdc),
      sponsorRegistry: env('HOLLOW_REGISTRY', base.contracts.sponsorRegistry),
      challengeSponsor: env('PHAROS_CHALLENGE_SPONSOR', base.contracts.challengeSponsor),
      referenceApp: env('PHAROS_REFERENCE_APP', deployment.demoApp || base.contracts.referenceApp),
      hollow: env('HOLLOW_SPONSOR', deployment.hollowSponsor),
      // `staking` answers stakeOf(account). `stakingTarget` is where a delegation is sent.
      staking: env('HOLLOW_STAKING', deployment.stakeSource || deployment.demoStaking),
      stakingTarget: env('HOLLOW_STAKING_TARGET', deployment.stakingTarget || deployment.demoStaking),
      poolId: env('HOLLOW_POOL_ID', deployment.poolId),
      pharosStaking: env('HOLLOW_PHAROS_STAKING', base.contracts.pharosStaking),
      pharosPoolId: env('HOLLOW_PHAROS_POOL_ID', base.hollow.pharosPoolId),
    },
  };
}

const KEY_SLOTS = {
  A: 'PRIVATE_KEY_A',
  B: 'PRIVATE_KEY_B',
  C: 'PRIVATE_KEY_C',
  WARMUP: 'PRIVATE_KEY_WARMUP',
  DEPLOYER: 'PRIVATE_KEY_DEPLOYER',
  DEMO: 'PRIVATE_KEY_DEMO',
  VOUCHER: 'PRIVATE_KEY_VOUCHER_SIGNER',
};

/** Loads a wallet for a named slot. Keys come from the environment or .env only, never from argv. */
export const keySlotName = (slot) => KEY_SLOTS[String(slot).toUpperCase()] ?? null;

export function loadWallet(slot) {
  loadDotEnv();
  const name = KEY_SLOTS[String(slot).toUpperCase()];
  if (!name) throw new Error(`Unknown account "${slot}". Use one of: ${Object.keys(KEY_SLOTS).join(', ')}.`);
  const raw = (process.env[name] || '').trim();
  if (!raw) throw new Error(`${name} is empty. Copy .env.example to .env and set it. Never commit .env.`);
  if (!/^(0x)?[0-9a-fA-F]{64}$/.test(raw)) throw new Error(`${name} must be a 32-byte hex private key.`);
  return new ethers.Wallet(raw.startsWith('0x') ? raw : `0x${raw}`);
}

/** Removes anything that looks like a private key or an RPC API key from text before printing. */
export function redact(text) {
  return String(text)
    .replace(/\b(0x)?[0-9a-fA-F]{64}\b/g, (m) => `${m.slice(0, 10)}…`)
    .replace(/(https?:\/\/[^\s/]+)\/[^\s"']+/g, '$1/…');
}

// ---------------------------------------------------------------------------
// JSON-RPC
// ---------------------------------------------------------------------------

export class Rpc {
  constructor(url) {
    this.url = url;
    this.id = 0;
  }

  async call(method, params = []) {
    const res = await fetch(this.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++this.id, method, params }),
    });
    if (!res.ok) throw new Error(`RPC ${method} failed with HTTP ${res.status}`);
    const body = await res.json();
    if (body.error) {
      const err = new Error(body.error.message || `RPC ${method} error`);
      err.code = body.error.code;
      err.data = body.error.data;
      throw err;
    }
    return body.result;
  }

  async ethCall(to, data, from = null, block = 'latest') {
    return this.call('eth_call', [{ to, data, ...(from ? { from } : {}) }, block]);
  }

  async read(iface, to, fn, args = [], { from = null, block = 'latest' } = {}) {
    const raw = await this.ethCall(to, iface.encodeFunctionData(fn, args), from, block);
    return iface.decodeFunctionResult(fn, raw);
  }

  async waitForReceipt(hash, timeoutSeconds = 90) {
    const deadline = Date.now() + timeoutSeconds * 1000;
    while (Date.now() < deadline) {
      const receipt = await this.call('eth_getTransactionReceipt', [hash]);
      if (receipt) return receipt;
      await new Promise((r) => setTimeout(r, 1500));
    }
    return null;
  }
}

/** Sends an ordinary self-paid EIP-1559 transaction and waits for its receipt. */
export async function sendPlain(rpc, config, wallet, { to = null, data = '0x', value = 0n, gasLimit = null, maxFeePerGas = null }) {
  const [nonceHex, gasPriceHex] = await Promise.all([
    rpc.call('eth_getTransactionCount', [wallet.address, 'pending']),
    rpc.call('eth_gasPrice', []),
  ]);
  // The node checks the balance against gasLimit x maxFeePerGas, so a caller short of funds can pass a lower ceiling.
  if (maxFeePerGas === null) maxFeePerGas = BigInt(gasPriceHex) * 2n;
  if (gasLimit === null) {
    const est = await rpc.call('eth_estimateGas', [
      { from: wallet.address, ...(to ? { to } : {}), data, value: ethers.toQuantity(value) },
    ]);
    gasLimit = (BigInt(est) * 13n) / 10n;
  }
  const raw = await wallet.signTransaction({
    type: 2,
    chainId: config.network.chainId,
    nonce: Number(BigInt(nonceHex)),
    maxFeePerGas,
    maxPriorityFeePerGas: 0n,
    gasLimit,
    to,
    data,
    value,
  });
  const hash = await rpc.call('eth_sendRawTransaction', [raw]);
  const receipt = await rpc.waitForReceipt(hash, config.gas.receiptTimeoutSeconds);
  if (!receipt) throw new Error(`No receipt for ${hash} yet. Check the explorer before retrying.`);
  if (BigInt(receipt.status) !== 1n) throw new Error(`Transaction ${hash} reverted.`);
  return receipt;
}

// ---------------------------------------------------------------------------
// Sponsor adapters: one shape for Hollow and for the official ChallengeSponsor
// ---------------------------------------------------------------------------

export function sponsorAdapter(config, which) {
  if (which === 'challenge') {
    const address = config.contracts.challengeSponsor;
    if (!address) throw new Error('ChallengeSponsor address is not configured.');
    return {
      kind: 'challenge',
      address: ethers.getAddress(address),
      decisions: CHALLENGE_DECISIONS,
      iface: challengeIface,
      previewFn: 'checkPayment',
      approvalEvent: 'QuotaReserved',
      async budget(rpc, account, block = 'latest') {
        const [remaining] = await rpc.read(challengeIface, address, 'remainingBudgetWei', [account], { block });
        return { spendableWei: remaining, epochLeftWei: remaining, bonusWei: 0n };
      },
      async gasCap(rpc) {
        const [cap] = await rpc.read(challengeIface, address, 'maxGasLimitPerTx');
        return cap;
      },
    };
  }
  if (which === 'hollow') {
    const address = config.contracts.hollow;
    if (!address) {
      throw new Error('Hollow is not deployed yet. Run "hollow deploy --broadcast" or set HOLLOW_SPONSOR in .env.');
    }
    return {
      kind: 'hollow',
      address: ethers.getAddress(address),
      decisions: HOLLOW_DECISIONS,
      iface: hollowIface,
      previewFn: 'preview',
      approvalEvent: 'Sponsored',
      async budget(rpc, account, block = 'latest') {
        const [epochLeftWei, bonusWei] = await rpc.read(hollowIface, address, 'available', [account], { block });
        return { spendableWei: epochLeftWei + bonusWei, epochLeftWei, bonusWei };
      },
      async gasCap(rpc, target, selector) {
        const [rule] = await rpc.read(hollowIface, address, 'ruleOf', [target, selector]);
        return rule.allowed ? rule.maxGasLimit : null;
      },
    };
  }
  if (which === 'targeted') {
    const address = config.contracts.targetedSponsor;
    if (!address) throw new Error('TargetedSponsor address is not configured.');
    return {
      kind: 'targeted',
      address: ethers.getAddress(address),
      decisions: TARGETED_DECISIONS,
      iface: targetedIface,
      previewFn: null,
      approvalEvent: 'TargetedSponsored',
      // TargetedSponsor has no named-decision preview. Its one published rule is the allowlist,
      // so the name comes from that; the eth_call of willPay remains the real answer.
      async preview(rpc, ctx) {
        const to = ctx.calls[0].to;
        const [allowed] = await rpc.read(targetedIface, address, 'sponsoredTarget', [to]);
        const yes = allowed.toLowerCase() === to.toLowerCase() && allowed !== ethers.ZeroAddress;
        return { decision: yes ? 'Approved' : 'TargetNotAllowlisted', reserveWei: null };
      },
      async isAllowlisted(rpc, target) {
        const [allowed] = await rpc.read(targetedIface, address, 'sponsoredTarget', [target]);
        return allowed !== ethers.ZeroAddress && allowed.toLowerCase() === target.toLowerCase();
      },
      // No per-sender quota: every sender calling an allowlisted contract is sponsored.
      async budget() {
        return { spendableWei: null, epochLeftWei: null, bonusWei: null };
      },
      // No published gas-limit cap.
      async gasCap() {
        return null;
      },
    };
  }
  throw new Error(`Unknown sponsor "${which}". Use "hollow", "challenge" or "targeted".`);
}

// ---------------------------------------------------------------------------
// PaymentContext, preview, gas sizing
// ---------------------------------------------------------------------------

/** The context the node builds from a signed 0x53 transaction. */
export function buildContext(config, tx) {
  return {
    chainId: BigInt(config.network.chainId),
    sender: tx.sender,
    nonce: BigInt(tx.nonce),
    gasLimit: BigInt(tx.gasLimit),
    maxFeePerGas: BigInt(tx.maxFeePerGas),
    effectivePriorityFeePerGas: BigInt(tx.maxPriorityFeePerGas ?? 0n),
    calls: [{ to: tx.to ?? ethers.ZeroAddress, value: BigInt(tx.value ?? 0n), data: tx.data ?? '0x' }],
    payerData: tx.payerData ?? '0x',
  };
}

/**
 * Asks the sponsor what it would decide, two ways:
 *   - `decision`: the named reason from the sponsor's read-only preview function;
 *   - `willPay`: an eth_call of willPay itself. `from` defaults to the real sender, because
 *     msg.sender is the only identity willPay trusts.
 * Neither is binding. Only the decision at execution counts.
 */
export async function previewDecision(rpc, sponsor, ctx, { from = null } = {}) {
  const out = { decision: null, reserveWei: null, willPay: null, error: null };
  try {
    if (sponsor.preview) {
      const res = await sponsor.preview(rpc, ctx);
      out.decision = res.decision;
      out.reserveWei = res.reserveWei;
    } else {
      const res = await rpc.read(sponsor.iface, sponsor.address, sponsor.previewFn, [ctx]);
      out.decision = sponsor.decisions[Number(res[0])] ?? `Unknown(${res[0]})`;
      out.reserveWei = res[1];
    }
  } catch (err) {
    out.error = redact(err.message);
  }
  try {
    const raw = await rpc.ethCall(
      sponsor.address,
      hollowIface.encodeFunctionData('willPay', [ctx]),
      from ?? ctx.sender
    );
    out.willPay = raw.length === 66 && BigInt(raw) === 1n;
  } catch (err) {
    out.willPay = false;
    out.error = out.error ?? redact(err.message);
  }
  return out;
}

/** Sizes gas the way the starter kit does: estimate with the payer fields, then add 20%. */
export async function sizeGas(rpc, config, sponsor, tx, explicitGasLimit = null) {
  const [block, gasPriceHex] = await Promise.all([
    rpc.call('eth_getBlockByNumber', ['latest', false]),
    rpc.call('eth_gasPrice', []),
  ]);
  const gasPrice = BigInt(gasPriceHex);
  const baseFee = block?.baseFeePerGas ? BigInt(block.baseFeePerGas) : gasPrice;
  const tip = ethers.parseUnits(String(config.gas.defaultTipGwei), 'gwei');
  const configured = ethers.parseUnits(String(config.gas.defaultMaxFeeGwei), 'gwei');
  const floor = gasPrice > baseFee + tip ? gasPrice : baseFee + tip;
  const maxFeePerGas = configured >= floor ? configured : floor;

  let cap = null;
  try {
    cap = await sponsor.gasCap(rpc, tx.to, (tx.data ?? '0x').slice(0, 10).padEnd(10, '0'));
  } catch {
    cap = null;
  }

  let estimatedGas = null;
  let estimateError = null;
  try {
    const est = await rpc.call('eth_estimateGas', [
      {
        from: tx.sender,
        to: tx.to,
        data: tx.data ?? '0x',
        value: ethers.toQuantity(tx.value ?? 0n),
        maxFeePerGas: ethers.toQuantity(maxFeePerGas),
        maxPriorityFeePerGas: ethers.toQuantity(tip),
        payer: sponsor.address,
        payerData: tx.payerData ?? '0x',
        // A sponsor that caps gasLimit declines the node's default estimation ceiling.
        ...(cap ? { gas: ethers.toQuantity(cap) } : {}),
      },
      'latest',
    ]);
    estimatedGas = BigInt(est);
  } catch (err) {
    estimateError = redact(err.message);
  }

  // Does the application call itself fail, with no sponsor involved? An estimate can also fail
  // because the sponsor declines, so the two are told apart with a plain eth_call.
  let appReverts = null;
  let appRevertReason = null;
  try {
    await rpc.call('eth_call', [{ from: tx.sender, to: tx.to, data: tx.data ?? '0x', value: ethers.toQuantity(tx.value ?? 0n) }, 'latest']);
    appReverts = false;
  } catch (err) {
    const text = redact(err.message);
    if (/revert/i.test(text)) {
      appReverts = true;
      appRevertReason = text.slice(0, 160);
    }
  }

  const buffer = BigInt(config.gas.estimateBufferBps);
  const recommended = estimatedGas ? (estimatedGas * buffer + 9999n) / 10000n : BigInt(config.gas.fallbackGasLimit);
  const gasLimit = explicitGasLimit !== null ? BigInt(explicitGasLimit) : recommended;
  return {
    gasLimit,
    maxFeePerGas,
    maxPriorityFeePerGas: tip,
    estimatedGas,
    estimateError,
    gasCap: cap,
    recommendedGasLimit: estimatedGas ? recommended : null,
    networkFeeFloor: floor,
    appReverts,
    appRevertReason,
  };
}

// ---------------------------------------------------------------------------
// Gas check
// ---------------------------------------------------------------------------

/**
 * Looks at the gas fields of a sponsored transaction before it is sent. A sponsor reserves
 * gasLimit x maxFeePerGas from the sender's quota when it approves, so a loose limit or fee spends
 * quota for nothing, and a call that reverts still spends it. Pure: no RPC.
 *
 * Each finding is { code, level, message }. `level: 'block'` means sending is expected to waste
 * quota or gas; `level: 'warn'` means it will work but costs more than it needs to.
 */
export function gasFindings({
  gasLimit,
  estimatedGas = null,
  recommendedGasLimit = null,
  gasCap = null,
  maxFeePerGas = null,
  networkFeeFloor = null,
  appReverts = null,
  appRevertReason = null,
  budgetWei = null,
}) {
  const out = [];
  const add = (code, level, message) => out.push({ code, level, message });
  const limit = BigInt(gasLimit);
  if (gasCap !== null && limit > BigInt(gasCap)) {
    add('GAS_LIMIT_ABOVE_SPONSOR_CAP', 'block', `Gas limit ${limit} is above the sponsor's cap of ${gasCap} for this call. The sponsor will decline and the sender pays for the failed transaction.`);
  }
  if (appReverts === true) {
    add('CALL_LIKELY_TO_REVERT', 'block', `The application call fails on its own${appRevertReason ? ` (${appRevertReason})` : ''}. If the sponsor approves it, the reserved quota is still spent.`);
  }
  if (estimatedGas !== null && limit < BigInt(estimatedGas)) {
    add('GAS_LIMIT_BELOW_ESTIMATE', 'block', `Gas limit ${limit} is below the estimate of ${estimatedGas}. The call is likely to run out of gas after the sponsor has reserved quota.`);
  }
  if (estimatedGas !== null && limit > BigInt(estimatedGas) * 2n) {
    const want = recommendedGasLimit ?? estimatedGas;
    const extra = maxFeePerGas !== null ? (limit - BigInt(want)) * BigInt(maxFeePerGas) : null;
    add('GAS_LIMIT_OVERSIZED', 'warn', `Gas limit ${limit} is more than twice the estimate of ${estimatedGas}. Use about ${want}${extra !== null ? ` and reserve ${ethers.formatEther(extra)} less quota` : ''}.`);
  }
  if (maxFeePerGas !== null && networkFeeFloor !== null && BigInt(networkFeeFloor) > 0n && BigInt(maxFeePerGas) > BigInt(networkFeeFloor) * 2n) {
    add('MAX_FEE_OVERSIZED', 'warn', `maxFeePerGas ${ethers.formatUnits(maxFeePerGas, 'gwei')} gwei is more than twice the current network price of ${ethers.formatUnits(networkFeeFloor, 'gwei')} gwei. Quota is reserved at maxFeePerGas, so this reserves more than needed.`);
  }
  if (budgetWei !== null && maxFeePerGas !== null && limit * BigInt(maxFeePerGas) > BigInt(budgetWei)) {
    add('RESERVE_ABOVE_BUDGET', 'block', `This transaction reserves ${ethers.formatEther(limit * BigInt(maxFeePerGas))} but the sender has ${ethers.formatEther(budgetWei)} of quota left.`);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Pool monitor
// ---------------------------------------------------------------------------

/**
 * Classifies a sponsor's locked pool against the registry's water level. Pure: no RPC.
 *
 * The node admits a payer's transactions only while its locked balance covers a full block of
 * sponsored transactions at the payer's own gas-price cap:
 *   water level = max transactions per block x max gas per transaction x maxGasPrice.
 * The registry has no getter for the block parameters, so `levelGasUnits` (their product) comes
 * from configuration. The organiser's figure of about 200 PROS at 10 gwei gives 2e10 gas units.
 */
export function classifyPool({ lockedWei, maxGasPriceWei, pendingExitWei = 0n, networkGasPriceWei = null, levelGasUnits, warnMarginBps = 1000n, burnPerBlockWei = null }) {
  const locked = BigInt(lockedWei);
  const cap = BigInt(maxGasPriceWei);
  const level = BigInt(levelGasUnits) * cap;
  const headroom = locked - level;
  const warnAt = level + (level * BigInt(warnMarginBps)) / 10000n;
  const alerts = [];
  const add = (code, level_, message) => alerts.push({ code, level: level_, message });
  if (BigInt(pendingExitWei) > 0n) add('WITHDRAW_PENDING', 'critical', 'An exit is pending. The node rejects every transaction for this payer (TX_SPONSOR_WITHDRAW_PENDING).');
  if (cap === 0n) add('NO_GAS_PRICE_CAP', 'critical', 'The gas-price cap is zero. Set it before locking funds.');
  if (cap > 0n && headroom < 0n) add('BELOW_WATER_LEVEL', 'critical', `Locked balance is ${ethers.formatEther(-headroom)} short of the water level. The node rejects every transaction for this payer (TX_SPONSOR_BELOW_WATER_LEVEL).`);
  else if (cap > 0n && locked < warnAt) add('NEAR_WATER_LEVEL', 'warn', `Only ${ethers.formatEther(headroom)} above the water level. Top up before fees take it under.`);
  if (networkGasPriceWei !== null && cap > 0n && BigInt(networkGasPriceWei) > cap) {
    add('NETWORK_PRICE_ABOVE_CAP', 'critical', `The network gas price (${ethers.formatUnits(networkGasPriceWei, 'gwei')} gwei) is above this payer's cap (${ethers.formatUnits(cap, 'gwei')} gwei). Transactions priced to be included are rejected (TX_SPONSOR_GASPRICE_TOO_HIGH).`);
  }
  let blocksLeft = null;
  if (burnPerBlockWei !== null && BigInt(burnPerBlockWei) > 0n && headroom > 0n) {
    blocksLeft = headroom / BigInt(burnPerBlockWei);
    if (blocksLeft < 50000n && !alerts.some((a) => a.code === 'NEAR_WATER_LEVEL')) {
      add('RUNNING_DOWN', 'warn', `At the recent spend rate the pool reaches the water level in about ${blocksLeft} blocks.`);
    }
  }
  const status = alerts.some((a) => a.level === 'critical') ? 'CRITICAL' : alerts.length ? 'WARN' : 'OK';
  return { status, lockedWei: locked, maxGasPriceWei: cap, waterLevelWei: level, headroomWei: headroom, warnBelowWei: warnAt, blocksLeft, alerts };
}

/** Reads a payer's pool from the SponsorRegistry and classifies it. Works for any payer address. */
export async function poolReport(rpc, config, payer, { levelGasUnits = null, warnMarginBps = 1000n, lookbackBlocks = 0n } = {}) {
  const registry = config.contracts.sponsorRegistry;
  if (!registry) throw new Error('SponsorRegistry address is not configured.');
  const [[lockedWei], [maxGasPriceWei], [pendingExitWei, exitReadyBlock], gasPriceHex, blockHex] = await Promise.all([
    rpc.read(registryIface, registry, 'lockedBalanceOf', [payer]),
    rpc.read(registryIface, registry, 'maxGasPriceOf', [payer]),
    rpc.read(registryIface, registry, 'withdrawalOf', [payer]),
    rpc.call('eth_gasPrice', []),
    rpc.call('eth_blockNumber', []),
  ]);
  const block = BigInt(blockHex);
  let burnPerBlockWei = null;
  let burnNote = null;
  const back = BigInt(lookbackBlocks);
  if (back > 0n && block > back) {
    try {
      const [then] = await rpc.read(registryIface, registry, 'lockedBalanceOf', [payer], { block: ethers.toQuantity(block - back) });
      if (then >= lockedWei) burnPerBlockWei = (then - lockedWei) / back;
      else burnNote = 'The pool was topped up inside the lookback window, so no spend rate is shown.';
    } catch {
      burnNote = 'This RPC did not serve the balance at the earlier block, so no spend rate is shown.';
    }
  }
  const units = BigInt(levelGasUnits ?? config.pool?.waterLevelGasUnits ?? '20000000000');
  const report = classifyPool({ lockedWei, maxGasPriceWei, pendingExitWei, networkGasPriceWei: BigInt(gasPriceHex), levelGasUnits: units, warnMarginBps, burnPerBlockWei });
  return {
    payer: ethers.getAddress(payer),
    registry: ethers.getAddress(registry),
    block,
    networkGasPriceWei: BigInt(gasPriceHex),
    pendingExitWei,
    exitReadyBlock,
    levelGasUnits: units,
    lookbackBlocks: back,
    burnPerBlockWei,
    burnNote,
    ...report,
  };
}

// ---------------------------------------------------------------------------
// Submission and fee attribution
// ---------------------------------------------------------------------------

export const OUTCOME = Object.freeze({
  PREVIEW: 'PREVIEW_ONLY',
  INCLUDED: 'INCLUDED',
  REJECTED: 'REJECTED_BEFORE_INCLUSION',
  TIMEOUT: 'INCONCLUSIVE_TIMEOUT',
});

async function snapshot(rpc, sponsor, account, block = 'latest') {
  const [balanceHex, nonceHex, blockHex] = await Promise.all([
    rpc.call('eth_getBalance', [account, block]),
    rpc.call('eth_getTransactionCount', [account, block === 'latest' ? 'pending' : block]),
    block === 'latest' ? rpc.call('eth_blockNumber', []) : Promise.resolve(block),
  ]);
  let budget = null;
  try {
    budget = await sponsor.budget(rpc, account, block);
  } catch {
    budget = null;
  }
  return {
    block: BigInt(blockHex),
    balanceWei: BigInt(balanceHex),
    nonce: BigInt(nonceHex),
    budgetWei: budget ? budget.spendableWei : null,
  };
}

/**
 * Builds, previews and (with `broadcast`) submits one sponsored transaction, then says who paid.
 * `params`: { label, to, data, value?, payerData?, gasLimit?, watch?, nativeReceived? } where
 * `watch` is a list of other accounts whose budget must not move (for example Account B), and
 * `nativeReceived(receipt)` returns native coin the call paid to the sender, so that it is not
 * mistaken for a refund when the sender's balance is compared.
 */
export async function sponsoredStep(rpc, config, sponsor, wallet, params, { broadcast = false } = {}) {
  const tx = {
    sender: wallet.address,
    to: params.to,
    data: params.data ?? '0x',
    value: params.value ?? 0n,
    payerData: params.payerData ?? '0x',
  };
  const before = await snapshot(rpc, sponsor, wallet.address);
  const watchBefore = {};
  for (const [name, account] of Object.entries(params.watch ?? {})) {
    watchBefore[name] = (await sponsor.budget(rpc, account)).spendableWei;
  }

  const gas = await sizeGas(rpc, config, sponsor, tx, params.gasLimit ?? null);
  const fields = {
    chainId: BigInt(config.network.chainId),
    nonce: before.nonce,
    maxPriorityFeePerGas: gas.maxPriorityFeePerGas,
    maxFeePerGas: gas.maxFeePerGas,
    gasLimit: gas.gasLimit,
    to: tx.to,
    value: tx.value,
    data: tx.data,
    accessList: [],
    payer: sponsor.address,
    payerData: tx.payerData,
  };
  const signed = signSponsoredTransaction(wallet, fields);
  const ctx = buildContext(config, { ...tx, ...fields });
  const policy = await previewDecision(rpc, sponsor, ctx);

  const step = {
    label: params.label,
    sponsor: sponsor.kind,
    payer: sponsor.address,
    sender: wallet.address,
    to: ethers.getAddress(tx.to),
    data: tx.data,
    valueWei: tx.value,
    payerData: tx.payerData,
    nonce: fields.nonce,
    gasLimit: gas.gasLimit,
    gasCap: gas.gasCap,
    estimatedGas: gas.estimatedGas,
    estimateError: gas.estimateError,
    maxFeePerGas: gas.maxFeePerGas,
    reserveWei: gas.gasLimit * gas.maxFeePerGas,
    gasCheck: gasFindings({ ...gas, budgetWei: before.budgetWei }),
    appReverts: gas.appReverts,
    preview: policy,
    txHash: signed.hash,
    before,
    watchBefore,
    outcome: OUTCOME.PREVIEW,
  };
  if (!broadcast) return step;

  try {
    await rpc.call('eth_sendRawTransaction', [signed.raw]);
  } catch (err) {
    step.outcome = OUTCOME.REJECTED;
    step.rpcError = redact(err.message);
    return step;
  }

  const receipt = await rpc.waitForReceipt(signed.hash, config.gas.receiptTimeoutSeconds);
  if (!receipt) {
    step.outcome = OUTCOME.TIMEOUT;
    step.note = `No receipt yet. Run "hollow inspect ${signed.hash}" before retrying. This step proves nothing.`;
    return step;
  }

  step.outcome = OUTCOME.INCLUDED;
  step.after = await snapshot(rpc, sponsor, wallet.address);
  step.watchAfter = {};
  for (const [name, account] of Object.entries(params.watch ?? {})) {
    step.watchAfter[name] = (await sponsor.budget(rpc, account)).spendableWei;
  }
  step.attribution = attribute(receipt, sponsor, {
    sender: wallet.address,
    valueWei: tx.value,
    // Native coin the call itself paid to the sender, read from the receipt's logs by the caller.
    receivedWei: params.nativeReceived ? params.nativeReceived(receipt) : 0n,
    balanceBeforeWei: before.balanceWei,
    balanceAfterWei: step.after.balanceWei,
    budgetBeforeWei: before.budgetWei,
    budgetAfterWei: step.after.budgetWei,
  });
  return step;
}

/** Decodes the sponsor's approval log (Hollow `Sponsored` or ChallengeSponsor `QuotaReserved`). */
export function decodeApprovalLogs(logs, sponsorAddress) {
  const out = [];
  for (const log of logs ?? []) {
    if (!sponsorAddress || log.address.toLowerCase() !== sponsorAddress.toLowerCase()) continue;
    if ((log.topics?.[0] ?? '').toLowerCase() === TARGETED_APPROVAL_TOPIC) {
      const addr = (t) => (t ? ethers.getAddress(`0x${t.slice(-40)}`) : null);
      out.push({ event: 'TargetedSponsored', sender: addr(log.topics[1]), target: addr(log.topics[2]), nonce: null, reservedWei: null });
      continue;
    }
    for (const iface of [hollowIface, challengeIface]) {
      let parsed = null;
      try {
        parsed = iface.parseLog({ topics: log.topics, data: log.data });
      } catch {
        parsed = null;
      }
      if (!parsed) continue;
      if (parsed.name === 'Sponsored' || parsed.name === 'QuotaReserved') {
        out.push({ event: parsed.name, sender: parsed.args.sender, nonce: parsed.args.nonce, reservedWei: parsed.args.reservedWei });
      }
      break;
    }
  }
  return out;
}

/**
 * Says who paid for an included 0x53 transaction, from three independent facts:
 *   1. the receipt: type, status, gasUsed * effectiveGasPrice;
 *   2. the sender's balance change, net of any value it sent;
 *   3. the sponsor's own approval log in the receipt, and its budget change.
 * The shared SponsorRegistry vault balance is never used as evidence.
 */
export function attribute(receipt, sponsor, facts) {
  const status = Number(BigInt(receipt.status));
  const gasUsed = BigInt(receipt.gasUsed);
  const effectiveGasPrice = BigInt(receipt.effectiveGasPrice ?? 0);
  const feeWei = gasUsed * effectiveGasPrice;
  const approvals = decodeApprovalLogs(receipt.logs, sponsor?.address);
  const approved = approvals.length > 0;

  let senderPaidWei = null;
  if (facts.balanceBeforeWei != null && facts.balanceAfterWei != null) {
    const delta = facts.balanceBeforeWei - facts.balanceAfterWei;
    // A successful call moved `value` out and may have paid the sender native coin (for example a
    // swap's output, `receivedWei`); a failed one moved nothing.
    senderPaidWei = delta - (status === 1 ? (facts.valueWei ?? 0n) - (facts.receivedWei ?? 0n) : 0n);
  }
  const budgetSpentWei =
    facts.budgetBeforeWei != null && facts.budgetAfterWei != null ? facts.budgetBeforeWei - facts.budgetAfterWei : null;

  let classification;
  if (status === 1 && approved) classification = 'SPONSORED_SUCCESS';
  else if (status === 0 && approved) classification = 'SPONSORED_APP_REVERT';
  else if (status === 0) classification = 'SPONSOR_DECLINED';
  else classification = 'SUCCESS_WITHOUT_APPROVAL_LOG';

  const feePayer = approved ? 'payer' : senderPaidWei !== null && senderPaidWei > 0n ? 'sender' : 'undetermined';
  return {
    txHash: receipt.transactionHash,
    block: BigInt(receipt.blockNumber),
    type: receipt.type,
    status,
    gasUsed,
    effectiveGasPrice,
    feeWei,
    approvals,
    senderPaidWei,
    budgetSpentWei,
    classification,
    feePayer,
    consistent:
      classification === 'SPONSOR_DECLINED'
        ? budgetSpentWei === null || budgetSpentWei === 0n
        : approved && (senderPaidWei === null || senderPaidWei === 0n),
  };
}

// ---------------------------------------------------------------------------
// Vouchers
// ---------------------------------------------------------------------------

/** Signs a one-time onboarding voucher and returns it as `payerData`. Pure; needs no RPC. */
export function signVoucher(signerWallet, { chainId, sponsor, sender, bonusWei, validUntilEpoch }) {
  const domain = { name: 'HollowSponsor', version: '1', chainId, verifyingContract: sponsor };
  const types = {
    Voucher: [
      { name: 'sender', type: 'address' },
      { name: 'bonusWei', type: 'uint64' },
      { name: 'validUntilEpoch', type: 'uint24' },
    ],
  };
  const message = { sender, bonusWei, validUntilEpoch };
  const digest = ethers.TypedDataEncoder.hash(domain, types, message);
  const sig = signerWallet.signingKey.sign(digest);
  const payerData = ethers.AbiCoder.defaultAbiCoder().encode(
    ['uint64', 'uint24', 'uint8', 'bytes32', 'bytes32'],
    [bonusWei, validUntilEpoch, sig.v, sig.r, sig.s]
  );
  return { digest, payerData };
}

// ---------------------------------------------------------------------------
// ForestSwap helpers
// ---------------------------------------------------------------------------

export const SWAP_FEE_BPS = 30n;

/** The pool's pricing rule, as in ForestSwap._amountOut. Pure. */
export function quoteOut(amountIn, reserveIn, reserveOut) {
  const [a, rin, rout] = [BigInt(amountIn), BigInt(reserveIn), BigInt(reserveOut)];
  if (rin === 0n || rout === 0n) return 0n;
  const inAfterFee = a * (10000n - SWAP_FEE_BPS);
  return (inAfterFee * rout) / (rin * 10000n + inAfterFee);
}

/** The least output to accept for a quote and a slippage tolerance in basis points. Pure. */
export const minOutFor = (quote, slippageBps) => (BigInt(quote) * (10000n - BigInt(slippageBps))) / 10000n;

/** Signs an EIP-2612 permit for TestUSDC. Pure; needs no RPC. */
export function signPermit(ownerWallet, { chainId, token, spender, value, nonce, deadline, name = 'Forest Test USDC' }) {
  const domain = { name, version: '1', chainId, verifyingContract: token };
  const types = {
    Permit: [
      { name: 'owner', type: 'address' },
      { name: 'spender', type: 'address' },
      { name: 'value', type: 'uint256' },
      { name: 'nonce', type: 'uint256' },
      { name: 'deadline', type: 'uint256' },
    ],
  };
  const digest = ethers.TypedDataEncoder.hash(domain, types, { owner: ownerWallet.address, spender, value, nonce, deadline });
  const sig = ownerWallet.signingKey.sign(digest);
  return { digest, v: sig.v, r: sig.r, s: sig.s, domainSeparator: ethers.TypedDataEncoder.hashDomain(domain) };
}

/** Native coin a receipt's ForestSwap `Swapped` log says was paid to `trader`. */
export function nativeOutFromReceipt(receipt, pool, trader) {
  let total = 0n;
  for (const log of receipt.logs ?? []) {
    if (log.address.toLowerCase() !== pool.toLowerCase()) continue;
    try {
      const parsed = swapIface.parseLog({ topics: log.topics, data: log.data });
      if (parsed?.name === 'Swapped' && parsed.args.usdcIn && parsed.args.trader.toLowerCase() === trader.toLowerCase()) total += parsed.args.amountOut;
    } catch {
      /* not a ForestSwap log */
    }
  }
  return total;
}

/** Turns revert data from ForestSwap or TestUSDC into the error's name. */
export function decodeSwapError(data) {
  try {
    const parsed = swapIface.parseError(data);
    return parsed ? `${parsed.name}(${parsed.args.join(', ')})` : null;
  } catch {
    return null;
  }
}

export const toJson = (obj) => JSON.stringify(obj, (_, v) => (typeof v === 'bigint' ? v.toString() : v), 2);
export const fmt = (wei) => (wei === null || wei === undefined ? 'n/a' : `${ethers.formatEther(wei)}`);
export { WILLPAY_SELECTOR };
