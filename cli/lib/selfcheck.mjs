// SPDX-License-Identifier: Apache-2.0
// Offline checks. No RPC, no keys from the environment.

import { ethers } from 'ethers';
import { decodeSponsoredTransaction, signSponsoredTransaction, WILLPAY_SELECTOR, WILLPAY_SIGNATURE } from './tx53.js';
import {
  hollowIface,
  challengeIface,
  signVoucher,
  gasFindings,
  classifyPool,
  attribute,
  minOutFor,
  quoteOut,
  signPermit,
  sponsorAdapter,
  swapIface,
  TARGETED_APPROVAL_TOPIC,
} from './core.mjs';
import { agentDecide } from './swap.mjs';

// Test vector from PharosNetwork/pharos-proposal, proposals/sponsored_transaction.md.
// The two keys are the well-known 0x11..11 and 0x22..22 test keys; they hold nothing.
export const VECTOR = {
  senderKey: `0x${'11'.repeat(32)}`,
  sender: '0x19E7E376E7C213B7E7e7e46cc70A5dD086DAff2A',
  payer: '0x1563915e194D8CfBA1943570603F7606A3115508',
  tx: {
    chainId: 1337n,
    nonce: 0n,
    maxPriorityFeePerGas: 1n,
    maxFeePerGas: 10n,
    gasLimit: 50000n,
    to: null,
    value: 0n,
    data: '0x6000',
    accessList: [],
  },
  payerData:
    '0x8db884349cab407ff72e20e2210dce9c197fb20972669e5229c63b6797a9786813be0756a50d40116344bea784813e3edc06c12297b69c28bb517609c3da324f00',
  signed:
    '0x53f8aa82053980010a82c3508080826000c0941563915e194d8cfba1943570603f7606a3115508b8418db884349cab407ff72e20e2210dce9c197fb20972669e5229c63b6797a9786813be0756a50d40116344bea784813e3edc06c12297b69c28bb517609c3da324f0001a095792930f25103b264d0214d94b1474761e60ac682fcf4fb872025f7fc0464d0a04ada0eb20f64b5be56c19f9c34fcf026079129a9393da5d5171ab398a1d441eb',
  hash: '0xc66e09ea428485b2dbf61a7c74b39acaf302aa8670b3dd7d4f212c06709607fe',
};

export function runChecks() {
  const checks = [];
  const check = (name, pass, detail = '') => checks.push({ name, pass: Boolean(pass), detail });

  const decoded = decodeSponsoredTransaction(VECTOR.signed);
  check('vector decodes to 14 fields and recovers the sender', decoded.sender === VECTOR.sender, decoded.sender);
  check('vector payer', decoded.payer === VECTOR.payer, decoded.payer);
  check('vector transaction hash', decoded.hash === VECTOR.hash, decoded.hash);

  const wallet = new ethers.Wallet(VECTOR.senderKey);
  const signed = signSponsoredTransaction(wallet, { ...VECTOR.tx, payer: VECTOR.payer, payerData: VECTOR.payerData });
  check('encoder reproduces the signed vector byte for byte', signed.raw === VECTOR.signed);
  check('encoder reproduces the transaction hash', signed.hash === VECTOR.hash, signed.hash);

  check('willPay selector from its signature', ethers.id(WILLPAY_SIGNATURE).slice(0, 10) === WILLPAY_SELECTOR);
  check('Hollow ABI uses the Atlantic willPay selector', hollowIface.getFunction('willPay').selector === WILLPAY_SELECTOR);
  check(
    'ChallengeSponsor preview takes the same context tuple',
    challengeIface.getFunction('checkPayment').inputs[0].type === hollowIface.getFunction('preview').inputs[0].type
  );

  const signer = new ethers.Wallet(`0x${'22'.repeat(32)}`);
  const voucher = signVoucher(signer, {
    chainId: 688689,
    sponsor: '0x000000000000000000000000000000000000c0de',
    sender: VECTOR.sender,
    bonusWei: 3_000_000_000_000_000n,
    validUntilEpoch: 12n,
  });
  check('voucher payerData is 160 bytes', ethers.dataLength(voucher.payerData) === 160);
  const [, , v, r, s] = ethers.AbiCoder.defaultAbiCoder().decode(['uint64', 'uint24', 'uint8', 'bytes32', 'bytes32'], voucher.payerData);
  check('voucher signature recovers its signer', ethers.recoverAddress(voucher.digest, { v, r, s }) === signer.address);

  // Gas check: pure rules, no RPC.
  const codes = (input) => gasFindings(input).map((f) => f.code).join(',');
  check('gas check passes a well-sized call', codes({ gasLimit: 60000n, estimatedGas: 50000n, gasCap: 300000n, maxFeePerGas: 10n ** 9n, networkFeeFloor: 10n ** 9n, appReverts: false }) === '');
  check('gas check flags a limit above the sponsor cap', codes({ gasLimit: 300001n, gasCap: 300000n }) === 'GAS_LIMIT_ABOVE_SPONSOR_CAP');
  check('gas check flags an oversized limit', codes({ gasLimit: 250000n, estimatedGas: 50000n, gasCap: 300000n }) === 'GAS_LIMIT_OVERSIZED');
  check('gas check flags a call that reverts on its own', codes({ gasLimit: 60000n, appReverts: true }) === 'CALL_LIKELY_TO_REVERT');
  check('gas check flags a reserve above the remaining quota', codes({ gasLimit: 100000n, maxFeePerGas: 10n ** 10n, budgetWei: 10n ** 14n }) === 'RESERVE_ABOVE_BUDGET');

  // Pool monitor: 2e10 gas units at a 10 gwei cap is a 200 PROS water level.
  const pros = (n) => ethers.parseEther(String(n));
  const pool = (lockedWei, extra = {}) => classifyPool({ lockedWei, maxGasPriceWei: 10n ** 10n, levelGasUnits: 20_000_000_000n, ...extra });
  check('pool water level is 200 at a 10 gwei cap', pool(pros(250)).waterLevelWei === pros(200) && pool(pros(250)).status === 'OK');
  check('pool warns inside the margin', pool(pros(210)).status === 'WARN' && pool(pros(210)).alerts[0].code === 'NEAR_WATER_LEVEL');
  check('pool is critical below the water level', pool(pros(199)).alerts[0].code === 'BELOW_WATER_LEVEL');
  check('pool is critical while an exit is pending', pool(pros(250), { pendingExitWei: 1n }).status === 'CRITICAL');
  check('pool is critical when the network price passes the cap', pool(pros(250), { networkGasPriceWei: 10n ** 10n + 1n }).alerts[0].code === 'NETWORK_PRICE_ABOVE_CAP');

  // ForestSwap: the pricing rule, the permit, and fee attribution for a swap through TargetedSponsor.
  const usdc = (n) => ethers.parseUnits(String(n), 6);
  const worked = quoteOut(usdc(10), usdc(2000), pros('0.02'));
  check('swap quote matches the worked example in the contract tests', worked === 99_205_460_778_021n, String(worked));
  check('swap minimum output applies the slippage tolerance', minOutFor(1_000_000n, 100n) === 990_000n && quoteOut(1n, 0n, 5n) === 0n);

  const token = '0x00000000000000000000000000000000000c0de1';
  const poolAddr = '0x00000000000000000000000000000000000c0de2';
  const permitArgs = { chainId: 688689, token, spender: poolAddr, value: usdc(10), nonce: 0n, deadline: 1_800_000_000n };
  const permit = signPermit(wallet, permitArgs);
  check('permit signature recovers the token holder', ethers.recoverAddress(permit.digest, { v: permit.v, r: permit.r, s: permit.s }) === wallet.address);
  check('permit digest is bound to the amount and the nonce', signPermit(wallet, { ...permitArgs, value: usdc(11) }).digest !== permit.digest && signPermit(wallet, { ...permitArgs, nonce: 1n }).digest !== permit.digest);

  const targeted = sponsorAdapter({ contracts: { targetedSponsor: '0x78e4F60a08118F57b63f063bAC296cC38a4adA66' } }, 'targeted');
  const topicAddr = (a) => ethers.zeroPadValue(a, 32);
  const swapLog = swapIface.encodeEventLog('Swapped', [wallet.address, true, usdc(10), worked, usdc(2010), pros('0.02') - worked]);
  const receipt = (status, logs) => ({ transactionHash: ethers.ZeroHash, blockNumber: '0x1', type: '0x53', status, gasUsed: '0x186a0', effectiveGasPrice: '0x3b9aca00', logs });
  const approval = { address: targeted.address, topics: [TARGETED_APPROVAL_TOPIC, topicAddr(wallet.address), topicAddr(poolAddr)], data: '0x' };
  // The wallet started with 1 wei and ends with 1 wei plus the swap's output: it paid nothing for gas.
  const paid = attribute(receipt('0x1', [approval, { address: poolAddr, ...swapLog }]), targeted, { sender: wallet.address, valueWei: 0n, receivedWei: worked, balanceBeforeWei: 1n, balanceAfterWei: 1n + worked });
  check('a sponsored swap is attributed to the sponsor, net of the swap output', paid.classification === 'SPONSORED_SUCCESS' && paid.feePayer === 'payer' && paid.senderPaidWei === 0n && paid.consistent, `${paid.classification} ${paid.senderPaidWei}`);
  const declined = attribute(receipt('0x0', []), targeted, { sender: wallet.address, valueWei: 0n, balanceBeforeWei: 10n ** 15n, balanceAfterWei: 10n ** 15n - 28_000n * 10n ** 9n });
  check('a TargetedSponsor decline is attributed to the sender', declined.classification === 'SPONSOR_DECLINED' && declined.feePayer === 'sender');
  // The rule-based agent's policy: one decision per round, from what it can read.
  const agentRules = { usdcIn: 10_000_000n, maxSwaps: 2, minQuote: null };
  const agentState = { activated: true, usdc: 0n, dripsLeft: 3, reserveUsdc: 2_000_000_000n, reserveNative: 20_000_000_000_000_000n, swapsDone: 0 };
  check('agent stops when its wallet does not exist on-chain', agentDecide({ ...agentState, activated: false }, agentRules).action === 'stop');
  check('agent asks the pool for test USDC when it runs short', agentDecide(agentState, agentRules).action === 'drip');
  check('agent stops when it has no test USDC and no requests left', agentDecide({ ...agentState, dripsLeft: 0 }, agentRules).action === 'stop');
  check('agent swaps when it holds enough, at the pool quote', agentDecide({ ...agentState, usdc: 100_000_000n }, agentRules).quote === 99_205_460_778_021n);
  check('agent waits when the price is below its limit', agentDecide({ ...agentState, usdc: 100_000_000n }, { ...agentRules, minQuote: 10n ** 15n }).action === 'wait');
  check('agent stops once it has made its swaps', agentDecide({ ...agentState, usdc: 100_000_000n, swapsDone: 2 }, agentRules).action === 'stop');

  return checks;
}

export function selfcheck() {
  const checks = runChecks();
  for (const c of checks) console.log(`${c.pass ? 'ok  ' : 'FAIL'}  ${c.name}${c.pass || !c.detail ? '' : ` (${c.detail})`}`);
  const failed = checks.filter((c) => !c.pass).length;
  console.log(failed === 0 ? `\n${checks.length} offline checks passed.` : `\n${failed} of ${checks.length} checks failed.`);
  return failed === 0;
}
