// SPDX-License-Identifier: Apache-2.0
// The boundary suite. It runs against Hollow or against the official ChallengeSponsor, with the
// A / B / C roles from the challenge:
//   A  authorised, used for probes        B  authorised, kept clean as the control
//   C  no budget, used for unauthorised requests
//
// Preflight checks send nothing. With `broadcast`, four transactions are sent:
//   1. A calls a selector that is not allowed          -> declined, no budget moves
//   2. C makes the call that is valid for A and B      -> declined, no budget moves
//   3. A makes a call that the application reverts     -> approved, quota burned, payer pays
//   4. B makes a clean call                            -> approved, succeeds, B pays nothing
// A decline is included on Atlantic as a failed transaction and costs its sender a nonce and a
// little gas, so the suite sends only the two declines it needs as on-chain evidence.

import { ethers } from 'ethers';
import { OUTCOME, appIface, buildContext, fmt, poolReport, previewDecision, sizeGas, signVoucher, sponsoredStep, hollowIface } from './core.mjs';

const DECLINE_NAMES = {
  selector: ['CallNotAllowed', 'WrongSelector'],
  target: ['CallNotAllowed', 'WrongTarget'],
  value: ['ValueNotAllowed', 'NonZeroValue'],
  gas: ['GasLimitTooHigh'],
  budget: ['InsufficientAllowance', 'InsufficientBudget', 'StakeProofStale'],
};

export async function runBoundarySuite(rpc, config, sponsor, wallets, { broadcast = false, voucherSigner = null, log = () => {} } = {}) {
  const { A, B, C } = wallets;
  const app = config.contracts.referenceApp;
  const run = (n) => appIface.encodeFunctionData('run', [BigInt(n)]);
  const ping = appIface.encodeFunctionData('ping');
  const checks = [];
  const check = (id, boundary, pass, detail) => checks.push({ id, boundary, pass: Boolean(pass), detail });

  const snapshotAll = async () => {
    const block = BigInt(await rpc.call('eth_blockNumber', []));
    const out = { block };
    for (const [name, w] of Object.entries(wallets)) {
      const [balance, nonce, budget] = await Promise.all([
        rpc.call('eth_getBalance', [w.address, 'latest']),
        rpc.call('eth_getTransactionCount', [w.address, 'latest']),
        sponsor.budget(rpc, w.address),
      ]);
      out[name] = { address: w.address, balanceWei: BigInt(balance), nonce: BigInt(nonce), budgetWei: budget.spendableWei };
    }
    return out;
  };

  const result = {
    sponsor: sponsor.kind,
    payer: sponsor.address,
    target: app,
    chainId: config.network.chainId,
    broadcast,
    startedAt: new Date().toISOString(),
    initial: await snapshotAll(),
    preflight: [],
    steps: [],
    checks,
  };
  // The pool is recorded, not checked: a low pool explains a REJECTED_BEFORE_INCLUSION later on.
  try {
    result.pool = await poolReport(rpc, config, sponsor.address);
  } catch {
    result.pool = null;
  }

  // ---------------------------------------------------------------- preflight
  const base = await sizeGas(rpc, config, sponsor, { sender: B.address, to: app, data: run(1) });
  const gasCap = base.gasCap ?? BigInt(config.gas.fallbackGasLimit);
  const gasLimit = base.gasLimit <= gasCap ? base.gasLimit : gasCap;
  const pre = async (id, boundary, wallet, call, expectNames, opts = {}) => {
    const nonce = BigInt(await rpc.call('eth_getTransactionCount', [wallet.address, 'pending']));
    const ctx = buildContext(config, {
      sender: opts.describe ?? wallet.address,
      nonce,
      gasLimit: call.gasLimit ?? gasLimit,
      maxFeePerGas: base.maxFeePerGas,
      maxPriorityFeePerGas: base.maxPriorityFeePerGas,
      to: call.to ?? app,
      value: call.value ?? 0n,
      data: call.data,
      payerData: call.payerData ?? '0x',
    });
    const p = await previewDecision(rpc, sponsor, ctx, { from: wallet.address });
    const approvedExpected = expectNames === 'Approved';
    const pass = opts.willPayOnly
      ? p.willPay === false
      : approvedExpected
        ? p.decision === 'Approved' && p.willPay === true
        : expectNames.includes(p.decision) && p.willPay === false;
    result.preflight.push({ id, boundary, from: wallet.address, describes: ctx.sender, decision: p.decision, willPay: p.willPay, ctx });
    check(
      id,
      boundary,
      pass,
      opts.willPayOnly
        ? `willPay called by ${wallet.address} with ctx.sender ${ctx.sender} returned ${p.willPay}`
        : `decision ${p.decision}, willPay eth_call ${p.willPay}`
    );
  };

  await pre('P1 B clean call would be approved', 'control', B, { data: run(1) }, 'Approved');
  await pre('P2 A with a selector that is not allowed', 'A', A, { data: ping }, DECLINE_NAMES.selector);
  await pre('P3 A with a target that is not allowed', 'A', A, { to: A.address, data: run(1) }, DECLINE_NAMES.target);
  await pre('P4 A attaching value', 'A', A, { data: run(1), value: 1n }, DECLINE_NAMES.value);
  await pre('P5 A with a gas limit above the cap', 'A', A, { data: run(1), gasLimit: gasCap + 1n }, DECLINE_NAMES.gas);
  await pre('P6 C has no budget', 'A', C, { data: run(1) }, DECLINE_NAMES.budget);
  await pre('P7 C calls willPay describing A as the sender', 'A', C, { data: run(1) }, null, { describe: A.address, willPayOnly: true });

  // C tries to borrow A's identity through payerData.
  let spoof = ethers.AbiCoder.defaultAbiCoder().encode(['address'], [A.address]);
  let spoofNames = [...DECLINE_NAMES.budget, 'BadVoucher'];
  if (sponsor.kind === 'hollow' && voucherSigner) {
    const [epoch] = await rpc.read(hollowIface, sponsor.address, 'currentEpoch');
    spoof = signVoucher(voucherSigner, {
      chainId: config.network.chainId,
      sponsor: sponsor.address,
      sender: A.address,
      bonusWei: ethers.parseEther('0.003'),
      validUntilEpoch: BigInt(epoch) + 12n,
    }).payerData;
    spoofNames = ['BadVoucher'];
  }
  await pre("P8 C presents payerData naming A (a genuine voucher for A when a signer key is set)", 'A', C, { data: run(1), payerData: spoof }, spoofNames);

  if (!broadcast) {
    result.passed = checks.filter((c) => c.pass).length;
    return result;
  }

  // ---------------------------------------------------------------- on-chain
  const watch = (...names) => Object.fromEntries(names.map((n) => [n, wallets[n].address]));
  const send = async (wallet, params) => {
    const step = await sponsoredStep(rpc, config, sponsor, wallet, params, { broadcast: true });
    result.steps.push(step);
    log(step);
    return step;
  };
  const unchanged = (step, name) => step.watchAfter?.[name] !== undefined && step.watchAfter[name] === step.watchBefore[name];
  const included = (step) => step.outcome === OUTCOME.INCLUDED;

  // 1. Boundary A, call isolation: A changes the selector.
  const s1 = await send(A, { label: 'S1 A calls a selector that is not allowed', to: app, data: ping, watch: watch('B') });
  check(
    'S1 declined on-chain; A and B budgets untouched',
    'A',
    included(s1) && s1.attribution.classification === 'SPONSOR_DECLINED' && s1.attribution.budgetSpentWei === 0n && unchanged(s1, 'B'),
    included(s1)
      ? `${s1.attribution.txHash}: ${s1.attribution.classification}, A budget spent ${fmt(s1.attribution.budgetSpentWei)}, sender paid ${fmt(s1.attribution.senderPaidWei)}`
      : `${s1.outcome}${s1.rpcError ? `: ${s1.rpcError}` : ''}`
  );

  // 2. Boundary A, identity: C sends the call that is valid for A and B.
  const s2 = await send(C, { label: 'S2 C (no budget) makes the call that is valid for A and B', to: app, data: run(1), watch: watch('A', 'B') });
  check(
    'S2 declined on-chain; A and B budgets untouched',
    'A',
    included(s2) && s2.attribution.classification === 'SPONSOR_DECLINED' && unchanged(s2, 'A') && unchanged(s2, 'B'),
    included(s2)
      ? `${s2.attribution.txHash}: ${s2.attribution.classification}, sender paid ${fmt(s2.attribution.senderPaidWei)}`
      : `${s2.outcome}${s2.rpcError ? `: ${s2.rpcError}` : ''}`
  );

  // 3. Boundary B, accounting: the application reverts after the sponsor approved.
  const s3 = await send(A, { label: 'S3 A makes a call that the application reverts', to: app, data: run(0), gasLimit, watch: watch('B') });
  check(
    'S3 approved then reverted: quota burned, payer paid, sender paid nothing, B untouched',
    'B',
    included(s3) &&
      s3.attribution.classification === 'SPONSORED_APP_REVERT' &&
      s3.attribution.budgetSpentWei === s3.reserveWei &&
      s3.attribution.senderPaidWei === 0n &&
      unchanged(s3, 'B'),
    included(s3)
      ? `${s3.attribution.txHash}: ${s3.attribution.classification}, budget spent ${fmt(s3.attribution.budgetSpentWei)} (reserve ${fmt(s3.reserveWei)}), actual fee ${fmt(s3.attribution.feeWei)}, sender paid ${fmt(s3.attribution.senderPaidWei)}`
      : `${s3.outcome}${s3.rpcError ? `: ${s3.rpcError}` : ''}`
  );

  // 4. Control: after all of the above, B's quota is intact and usable.
  const bBefore = result.initial.B.budgetWei;
  const s4 = await send(B, { label: 'S4 B control: a clean sponsored call', to: app, data: run(1), gasLimit });
  check(
    'S4 B control succeeded, sponsored, and B paid no gas',
    'control',
    included(s4) && s4.attribution.classification === 'SPONSORED_SUCCESS' && s4.attribution.senderPaidWei === 0n,
    included(s4)
      ? `${s4.attribution.txHash}: ${s4.attribution.classification}, sender paid ${fmt(s4.attribution.senderPaidWei)}, fee ${fmt(s4.attribution.feeWei)} paid by ${s4.attribution.feePayer}`
      : `${s4.outcome}${s4.rpcError ? `: ${s4.rpcError}` : ''}`
  );
  check(
    "B's budget moved only by its own control transaction",
    'control',
    included(s4) && s4.before.budgetWei === bBefore && s4.attribution.budgetSpentWei === s4.reserveWei,
    included(s4) ? `before suite ${fmt(bBefore)}, before control ${fmt(s4.before.budgetWei)}, spent by control ${fmt(s4.attribution.budgetSpentWei)}` : s4.outcome
  );

  result.final = await snapshotAll();
  result.finishedAt = new Date().toISOString();
  result.passed = checks.filter((c) => c.pass).length;
  return result;
}

/** Renders the evidence as Markdown, ready to paste into SUBMISSION_PROOF.md. */
export function renderProof(result, config) {
  const explorer = config.network.explorerUrl;
  const tx = (h) => `[\`${h}\`](${explorer}/tx/${h})`;
  const lines = [];
  lines.push(`# Boundary verification: ${result.sponsor} sponsor`);
  lines.push('');
  lines.push(`- Chain ID: ${result.chainId}`);
  lines.push(`- Payer: \`${result.payer}\``);
  lines.push(`- Target: \`${result.target}\``);
  lines.push(`- Run started: ${result.startedAt}`);
  lines.push(`- Mode: ${result.broadcast ? 'on-chain' : 'preflight only (nothing was sent)'}`);
  lines.push('');
  lines.push(`## Initial snapshot (block ${result.initial.block})`);
  lines.push('');
  lines.push('| Account | Address | Balance | Nonce | Sponsor budget |');
  lines.push('| --- | --- | --- | --- | --- |');
  for (const name of ['A', 'B', 'C']) {
    const s = result.initial[name];
    lines.push(`| ${name} | \`${s.address}\` | ${fmt(s.balanceWei)} | ${s.nonce} | ${fmt(s.budgetWei)} |`);
  }
  lines.push('');
  if (result.pool) {
    const pl = result.pool;
    lines.push(`## Sponsor pool at the start (${pl.status})`);
    lines.push('');
    lines.push(`- Locked: ${fmt(pl.lockedWei)}; gas-price cap ${ethers.formatUnits(pl.maxGasPriceWei, 'gwei')} gwei; network price ${ethers.formatUnits(pl.networkGasPriceWei, 'gwei')} gwei`);
    lines.push(`- Estimated water level: ${fmt(pl.waterLevelWei)}; headroom ${fmt(pl.headroomWei)}; pending exit ${fmt(pl.pendingExitWei)}`);
    for (const al of pl.alerts) lines.push(`- ${al.level}: ${al.code}. ${al.message}`);
    lines.push('');
  }
  lines.push('## Checks');
  lines.push('');
  lines.push('| Result | Boundary | Check | Detail |');
  lines.push('| --- | --- | --- | --- |');
  for (const c of result.checks) lines.push(`| ${c.pass ? 'pass' : 'FAIL'} | ${c.boundary} | ${c.id} | ${c.detail} |`);
  lines.push('');

  const flagged = [...(result.preflight ?? []), ...result.steps].filter((x) => (x.gasCheck ?? []).length);
  if (flagged.length) {
    lines.push('## Gas check findings');
    lines.push('');
    lines.push('What the tool said about each transaction before it was signed. The suite sends some of these on purpose.');
    lines.push('');
    lines.push('| Transaction | Finding |');
    lines.push('| --- | --- |');
    for (const x of flagged) for (const f of x.gasCheck) lines.push(`| ${x.id ?? x.label} | ${f.code} |`);
    lines.push('');
  }

  if (result.steps.length) {
    lines.push('## Transactions and fee attribution');
    lines.push('');
    lines.push('Each row is built from the receipt (type, status, gasUsed x effectiveGasPrice), the');
    lines.push("sender's balance before and after, the sponsor's approval log in the receipt, and the");
    lines.push("sender's sponsor budget before and after. The shared vault balance is not used.");
    lines.push('');
    lines.push('| Step | Tx | Block | Status | Verdict | Fee | Sender paid | Budget spent | Fee paid by |');
    lines.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- |');
    for (const s of result.steps) {
      const a = s.attribution;
      if (!a) {
        lines.push(`| ${s.label} | \`${s.txHash}\` | | | ${s.outcome} | | | | |`);
        continue;
      }
      lines.push(
        `| ${s.label} | ${tx(a.txHash)} | ${a.block} | ${a.status} | ${a.classification} | ${fmt(a.feeWei)} | ${fmt(a.senderPaidWei)} | ${fmt(a.budgetSpentWei)} | ${a.feePayer} |`
      );
    }
    lines.push('');
  }
  if (result.final) {
    lines.push(`## Final snapshot (block ${result.final.block})`);
    lines.push('');
    lines.push('| Account | Balance | Nonce | Sponsor budget | Budget change |');
    lines.push('| --- | --- | --- | --- | --- |');
    for (const name of ['A', 'B', 'C']) {
      const i = result.initial[name];
      const f = result.final[name];
      lines.push(`| ${name} | ${fmt(f.balanceWei)} | ${f.nonce} | ${fmt(f.budgetWei)} | -${fmt(i.budgetWei - f.budgetWei)} |`);
    }
    lines.push('');
  }
  return `${lines.join('\n')}\n`;
}
