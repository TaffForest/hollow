// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

import {Vm} from "forge-std/Test.sol";
import {ISponsor} from "../contracts/ISponsor.sol";
import {HollowSponsor} from "../contracts/HollowSponsor.sol";
import {DemoStaking} from "../contracts/demo/DemoStaking.sol";
import {DemoApp} from "../contracts/demo/DemoApp.sol";
import {HollowBase} from "./HollowBase.sol";

contract HollowSponsorTest is HollowBase {
    // ------------------------------------------------------------------
    // Interface
    // ------------------------------------------------------------------

    function test_selector_isTheAtlanticWillPaySelector() public pure {
        assertEq(ISponsor.willPay.selector, bytes4(0x1e0cf379));
        assertEq(type(ISponsor).interfaceId, bytes4(0x1e0cf379));
    }

    function test_erc165_answersTheThreeRegistryProbes() public view {
        assertTrue(sponsor.supportsInterface(0x01ffc9a7));
        assertFalse(sponsor.supportsInterface(0xffffffff));
        assertTrue(sponsor.supportsInterface(0x1e0cf379));
    }

    function test_deploysPaused() public {
        HollowSponsor s = new HollowSponsor(address(registry), address(staking), operator, EPOCH, TTL, 0);
        assertTrue(s.paused());
        assertEq(s.currentEpoch(), 1);
    }

    // ------------------------------------------------------------------
    // Stake route
    // ------------------------------------------------------------------

    function test_unstakedAccountIsDeclined() public {
        _assertDecision(_run(C), HollowSponsor.Decision.InsufficientAllowance);
        Outcome memory o = _send(_run(C));
        assertFalse(o.approved);
        assertEq(app.runs(C), 0);
    }

    function test_allowanceStartsTheEpochAfterSync() public {
        _stake(A, 1 ether);
        assertEq(sponsor.sync(A), TIER1_ALLOWANCE);

        // Same epoch: recorded, not yet spendable.
        (uint256 left,,) = sponsor.available(A);
        assertEq(left, 0);
        assertFalse(_send(_run(A)).approved);

        _nextEpoch();
        (left,,) = sponsor.available(A);
        assertEq(left, TIER1_ALLOWANCE);

        Outcome memory o = _send(_run(A));
        assertTrue(o.approved);
        assertTrue(o.bodyOk);
        assertEq(app.runs(A), 1, "body ran as the sender");

        (left,,) = sponsor.available(A);
        assertEq(left, TIER1_ALLOWANCE - RESERVE);
    }

    function test_approvalReservesGasLimitTimesMaxFee_andEmits() public {
        _stakeAndActivate(A, 1 ether);
        ISponsor.PaymentContext memory ctx = _ctx(A, address(app), 0, abi.encodeCall(DemoApp.run, (7)), 50_000, 4 gwei, "");

        vm.expectEmit(true, true, false, true, address(sponsor));
        emit HollowSponsor.Sponsored(A, ctx.nonce, 50_000 * 4 gwei, 50_000 * 4 gwei, 0, TIER1_ALLOWANCE - 50_000 * 4 gwei, 0);
        vm.prank(A, A);
        assertTrue(sponsor.willPay(ctx));
    }

    function test_quotaExhaustsThenRefillsNextEpoch() public {
        _stakeAndActivate(A, 1 ether);
        assertTrue(_send(_run(A)).approved);
        assertTrue(_send(_run(A)).approved);

        _assertDecision(_run(A), HollowSponsor.Decision.InsufficientAllowance);
        assertFalse(_send(_run(A)).approved, "third call in the epoch");
        assertEq(app.runs(A), 2);

        _nextEpoch();
        assertTrue(_send(_run(A)).approved, "refilled");
    }

    function test_unusedAllowanceDoesNotCarryOver() public {
        _stakeAndActivate(A, 1 ether);
        _nextEpoch();
        _nextEpoch();
        (uint256 left,,) = sponsor.available(A);
        assertEq(left, TIER1_ALLOWANCE);
    }

    function test_pokeIsANoOpBeforeTheEpochEnds() public {
        uint24 before = sponsor.currentEpoch();
        vm.warp(block.timestamp + EPOCH - 1);
        assertEq(sponsor.poke(), before);
        vm.warp(block.timestamp + 1);
        assertEq(sponsor.poke(), before + 1);
    }

    function test_higherTierGetsHigherAllowance() public {
        _stakeAndActivate(A, 100 ether);
        (uint256 left,,) = sponsor.available(A);
        assertEq(left, TIER2_ALLOWANCE);
        assertEq(sponsor.allowanceFor(0.99 ether), 0);
        assertEq(sponsor.allowanceFor(99 ether), TIER1_ALLOWANCE);
        assertEq(sponsor.allowanceFor(1_000_000 ether), TIER2_ALLOWANCE);
    }

    function test_upgradeAppliesNextEpoch_downgradeAppliesNow() public {
        _stakeAndActivate(A, 100 ether);

        // Downgrade: unstake most of it, anyone syncs, the allowance is cut at once.
        vm.prank(A);
        staking.requestUndelegate(99 ether);
        vm.prank(C);
        sponsor.sync(A);
        (uint256 left,,) = sponsor.available(A);
        assertEq(left, TIER1_ALLOWANCE, "clamped to the lower tier");

        // Upgrade: stake again, sync, the current epoch stays at the lower tier.
        _stake(A, 99 ether);
        sponsor.sync(A);
        (left,,) = sponsor.available(A);
        assertEq(left, TIER1_ALLOWANCE);
        _nextEpoch();
        (left,,) = sponsor.available(A);
        assertEq(left, TIER2_ALLOWANCE);
    }

    function test_fullUnstakeThenSyncStripsTheAllowance() public {
        _stakeAndActivate(A, 1 ether);
        vm.prank(A);
        staking.requestUndelegate(1 ether);
        vm.prank(C);
        sponsor.sync(A);

        _assertDecision(_run(A), HollowSponsor.Decision.InsufficientAllowance);
        _nextEpoch();
        _assertDecision(_run(A), HollowSponsor.Decision.InsufficientAllowance);
    }

    function test_staleSyncStopsRefills_untilSyncedAgain() public {
        _stakeAndActivate(A, 1 ether); // synced in epoch 1, now epoch 2
        for (uint256 i = 0; i < TTL - 1; ++i) {
            _nextEpoch(); // epochs 3..TTL+1 still refill
        }
        assertEq(sponsor.currentEpoch(), 1 + TTL);
        _assertDecision(_run(A), HollowSponsor.Decision.Approved);

        _nextEpoch(); // epoch TTL+2: stale
        (uint256 left,, bool stale) = sponsor.available(A);
        assertEq(left, 0);
        assertTrue(stale);
        _assertDecision(_run(A), HollowSponsor.Decision.StakeProofStale);
        assertFalse(_send(_run(A)).approved);

        sponsor.sync(A);
        _nextEpoch();
        _assertDecision(_run(A), HollowSponsor.Decision.Approved);
    }

    function test_syncManyAndSyncAdvanceTheEpoch() public {
        _stake(A, 1 ether);
        _stake(B, 1 ether);
        address[] memory accounts = new address[](2);
        (accounts[0], accounts[1]) = (A, B);
        vm.warp(block.timestamp + EPOCH);
        sponsor.syncMany(accounts);
        assertEq(sponsor.currentEpoch(), 2, "sync pokes");
        assertEq(sponsor.passOf(A).syncedEpoch, 2);
        assertEq(sponsor.passOf(B).perEpochWei, TIER1_ALLOWANCE);
    }

    // ------------------------------------------------------------------
    // Boundary A: identity and call isolation
    // ------------------------------------------------------------------

    function test_identity_callerCannotDescribeAnotherSender() public {
        _stakeAndActivate(A, 1 ether);
        ISponsor.PaymentContext memory ctx = _run(A);

        vm.prank(C, C);
        assertFalse(sponsor.willPay(ctx), "C describing A");
        (uint256 left,,) = sponsor.available(A);
        assertEq(left, TIER1_ALLOWANCE, "A untouched");
    }

    function test_identity_voucherForAIsUselessToC() public {
        bytes memory forA = _voucher(A, 0.003 ether, 10);
        ISponsor.PaymentContext memory ctx = _ctx(C, address(app), 0, abi.encodeCall(DemoApp.run, (1)), GAS, FEE, forA);
        _assertDecision(ctx, HollowSponsor.Decision.BadVoucher);
        assertFalse(_send(ctx).approved);

        // A can still redeem it afterwards.
        ctx = _ctx(A, address(app), 0, abi.encodeCall(DemoApp.run, (1)), GAS, FEE, forA);
        assertTrue(_send(ctx).approved);
    }

    function test_isolation_wrongTarget() public {
        _stakeAndActivate(A, 1 ether);
        DemoApp other = new DemoApp();
        _assertDecision(
            _ctx(A, address(other), 0, abi.encodeCall(DemoApp.run, (1)), GAS, FEE, ""), HollowSponsor.Decision.CallNotAllowed
        );
    }

    function test_isolation_wrongSelector() public {
        _stakeAndActivate(A, 1 ether);
        ISponsor.PaymentContext memory ctx = _ctx(A, address(app), 0, abi.encodeCall(DemoApp.other, (1)), GAS, FEE, "");
        _assertDecision(ctx, HollowSponsor.Decision.CallNotAllowed);
        assertFalse(_send(ctx).approved);
        (uint256 left,,) = sponsor.available(A);
        assertEq(left, TIER1_ALLOWANCE, "a blocked request costs no quota");
    }

    function test_isolation_shortCalldataAndContractCreation() public {
        _stakeAndActivate(A, 1 ether);
        _assertDecision(_ctx(A, address(app), 0, hex"a444f5", GAS, FEE, ""), HollowSponsor.Decision.CallNotAllowed);
        _assertDecision(_ctx(A, address(0), 0, hex"60006000", GAS, FEE, ""), HollowSponsor.Decision.CallNotAllowed);
    }

    function test_isolation_valueOnlyWhereTheRuleAllowsIt() public {
        _stakeAndActivate(A, 1 ether);
        _assertDecision(
            _ctx(A, address(app), 1, abi.encodeCall(DemoApp.run, (1)), GAS, FEE, ""), HollowSponsor.Decision.ValueNotAllowed
        );

        // delegate() is allowed to carry value. The sender pays the value; Hollow pays the gas.
        vm.deal(A, 5 ether);
        ISponsor.PaymentContext memory ctx =
            _ctx(A, address(staking), 2 ether, abi.encodeCall(DemoStaking.delegate, ()), GAS, FEE, "");
        Outcome memory o = _send(ctx);
        assertTrue(o.approved);
        assertTrue(o.bodyOk);
        assertEq(staking.stakeOf(A), 3 ether);
        assertEq(A.balance, 3 ether, "sender paid value only");
    }

    function test_isolation_gasLimitCap() public {
        _stakeAndActivate(A, 100 ether);
        _assertDecision(
            _ctx(A, address(app), 0, abi.encodeCall(DemoApp.run, (1)), GAS_CAP, 1 gwei, ""), HollowSponsor.Decision.Approved
        );
        _assertDecision(
            _ctx(A, address(app), 0, abi.encodeCall(DemoApp.run, (1)), GAS_CAP + 1, 1 gwei, ""),
            HollowSponsor.Decision.GasLimitTooHigh
        );
    }

    function test_isolation_exactlyOneCall() public {
        _stakeAndActivate(A, 1 ether);
        ISponsor.PaymentContext memory ctx = _run(A);

        ISponsor.Call[] memory two = new ISponsor.Call[](2);
        two[0] = ctx.calls[0];
        two[1] = ctx.calls[0];
        ctx.calls = two;
        _assertDecision(ctx, HollowSponsor.Decision.NotSingleCall);

        ctx.calls = new ISponsor.Call[](0);
        _assertDecision(ctx, HollowSponsor.Decision.NotSingleCall);
    }

    function test_isolation_wrongChain() public {
        _stakeAndActivate(A, 1 ether);
        ISponsor.PaymentContext memory ctx = _run(A);
        ctx.chainId = block.chainid + 1;
        _assertDecision(ctx, HollowSponsor.Decision.WrongChain);

        // A fork of the chain: the context matches the new chain id, the deployment does not.
        ctx = _run(A);
        vm.chainId(block.chainid + 1);
        ctx.chainId = block.chainid;
        _assertDecision(ctx, HollowSponsor.Decision.WrongChain);
    }

    function test_isolation_blockedRequestsDoNotTouchB() public {
        _stakeAndActivate(A, 1 ether);
        sponsor.sync(B); // B has no stake yet
        _stake(B, 1 ether);
        sponsor.sync(B);
        _nextEpoch();

        _send(_ctx(A, address(app), 0, abi.encodeCall(DemoApp.other, (1)), GAS, FEE, ""));
        _send(_ctx(A, address(app), 1, abi.encodeCall(DemoApp.run, (1)), GAS, FEE, ""));
        _send(_ctx(A, address(app), 0, abi.encodeCall(DemoApp.run, (1)), GAS_CAP + 1, FEE, ""));
        vm.prank(C, C);
        sponsor.willPay(_run(B));

        (uint256 leftA,,) = sponsor.available(A);
        (uint256 leftB,,) = sponsor.available(B);
        assertEq(leftA, TIER1_ALLOWANCE);
        assertEq(leftB, TIER1_ALLOWANCE);
        assertTrue(_send(_run(B)).approved, "B control");
    }

    // ------------------------------------------------------------------
    // Boundary B: fee attribution and quota accounting
    // ------------------------------------------------------------------

    function test_accounting_applicationRevertStillBurnsQuota() public {
        _stakeAndActivate(A, 1 ether);
        ISponsor.PaymentContext memory ctx = _ctx(A, address(app), 0, abi.encodeCall(DemoApp.run, (0)), GAS, FEE, "");

        Outcome memory o = _send(ctx);
        assertTrue(o.approved, "sponsor agreed");
        assertFalse(o.bodyOk, "app reverted");
        assertEq(app.runs(A), 0, "body rolled back");

        (uint256 left,,) = sponsor.available(A);
        assertEq(left, TIER1_ALLOWANCE - RESERVE, "quota spent on a failed call");

        // The receipt holds the sponsor's log and nothing from the reverted body.
        assertEq(o.logs.length, 1);
        assertEq(o.logs[0].emitter, address(sponsor));
        assertEq(o.logs[0].topics[0], HollowSponsor.Sponsored.selector);
    }

    function test_accounting_declineRollsEverythingBack() public {
        // A voucher that would be valid, on a call that is not allowed: nothing may stick.
        bytes memory voucher = _voucher(A, 0.003 ether, 10);
        ISponsor.PaymentContext memory ctx = _ctx(A, address(app), 0, abi.encodeCall(DemoApp.other, (1)), GAS, FEE, voucher);
        Outcome memory o = _send(ctx);
        assertFalse(o.approved);
        assertEq(sponsor.passOf(A).flags, 0, "voucher not consumed");
        assertEq(sponsor.passOf(A).bonusWei, 0);
    }

    function test_accounting_directSelfCallDebitsOnlyTheCaller() public {
        _stakeAndActivate(A, 1 ether);
        _stake(B, 1 ether);
        sponsor.sync(B);
        _nextEpoch();

        // A calls willPay itself, in an ordinary self-paid transaction. It can only spend its own quota.
        vm.prank(A, A);
        assertTrue(sponsor.willPay(_run(A)));
        (uint256 leftA,,) = sponsor.available(A);
        (uint256 leftB,,) = sponsor.available(B);
        assertEq(leftA, TIER1_ALLOWANCE - RESERVE);
        assertEq(leftB, TIER1_ALLOWANCE, "B intact");
    }

    function test_accounting_interleavedOutcomesReconcile() public {
        _stakeAndActivate(A, 100 ether);
        _stake(B, 1 ether);
        sponsor.sync(B);
        _nextEpoch();

        uint256 expectedA = TIER2_ALLOWANCE;
        assertTrue(_send(_run(A)).approved); // sponsored success
        expectedA -= RESERVE;
        Outcome memory reverted = _send(_ctx(A, address(app), 0, abi.encodeCall(DemoApp.run, (0)), GAS, FEE, ""));
        assertTrue(reverted.approved && !reverted.bodyOk); // sponsored, app reverted
        expectedA -= RESERVE;
        assertFalse(_send(_ctx(A, address(app), 0, abi.encodeCall(DemoApp.other, (1)), GAS, FEE, "")).approved); // declined
        vm.prank(A, A);
        sponsor.willPay(_run(A)); // direct self-paid call
        expectedA -= RESERVE;

        (uint256 leftA,,) = sponsor.available(A);
        (uint256 leftB,,) = sponsor.available(B);
        assertEq(leftA, expectedA);
        assertEq(leftB, TIER1_ALLOWANCE);
        assertTrue(_send(_run(B)).approved, "B control");
    }

    // ------------------------------------------------------------------
    // Voucher route
    // ------------------------------------------------------------------

    function test_voucher_onboardsAnAccountWithNoStakeAndNoGas() public {
        assertEq(C.balance, 0);
        bytes memory voucher = _voucher(C, 0.003 ether, 10);
        ISponsor.PaymentContext memory ctx = _ctx(C, address(app), 0, abi.encodeCall(DemoApp.run, (1)), GAS, FEE, voucher);

        vm.expectEmit(true, false, false, true, address(sponsor));
        emit HollowSponsor.VoucherRedeemed(C, 0.003 ether);
        vm.prank(C, C);
        assertTrue(sponsor.willPay(ctx));

        (uint256 left, uint256 bonus,) = sponsor.available(C);
        assertEq(left, 0);
        assertEq(bonus, 0.003 ether - RESERVE);

        // Later calls need no payerData.
        assertTrue(_send(_run(C)).approved);
        assertTrue(_send(_run(C)).approved);
        assertFalse(_send(_run(C)).approved, "bonus does not refill");
        _nextEpoch();
        assertFalse(_send(_run(C)).approved);
    }

    function test_voucher_creditsOnce() public {
        bytes memory voucher = _voucher(C, 0.002 ether, 10);
        ISponsor.PaymentContext memory ctx = _ctx(C, address(app), 0, abi.encodeCall(DemoApp.run, (1)), GAS, FEE, voucher);
        assertTrue(_send(ctx).approved);
        ctx.nonce += 1;
        assertTrue(_send(ctx).approved, "same payerData again is ignored, the first credit pays");
        ctx.nonce += 1;
        assertFalse(_send(ctx).approved, "no second credit");
        (, uint256 bonus,) = sponsor.available(C);
        assertEq(bonus, 0);
    }

    function test_voucher_secondVoucherIsIgnored() public {
        _send(_ctx(C, address(app), 0, abi.encodeCall(DemoApp.run, (1)), GAS, FEE, _voucher(C, 0.001 ether, 10)));
        ISponsor.PaymentContext memory ctx =
            _ctx(C, address(app), 0, abi.encodeCall(DemoApp.run, (1)), GAS, FEE, _voucher(C, 1 ether, 10));
        _assertDecision(ctx, HollowSponsor.Decision.InsufficientAllowance);
    }

    function test_voucher_rejections() public {
        bytes memory data = abi.encodeCall(DemoApp.run, (1));

        // Wrong signer.
        _assertDecision(
            _ctx(C, address(app), 0, data, GAS, FEE, _voucherSignedBy(0xBAD, C, 0.003 ether, 10)),
            HollowSponsor.Decision.BadVoucher
        );

        // Wrong length.
        _assertDecision(_ctx(C, address(app), 0, data, GAS, FEE, hex"01"), HollowSponsor.Decision.BadVoucher);

        // Amount edited after signing.
        bytes32 digest = sponsor.voucherDigest(C, 0.003 ether, 10);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(signerKey, digest);
        _assertDecision(
            _ctx(C, address(app), 0, data, GAS, FEE, abi.encode(uint64(3 ether), uint24(10), v, r, s)),
            HollowSponsor.Decision.BadVoucher
        );

        // High-s twin of a valid signature.
        bytes32 highS = bytes32(0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141 - uint256(s));
        uint8 flippedV = v == 27 ? 28 : 27;
        _assertDecision(
            _ctx(C, address(app), 0, data, GAS, FEE, abi.encode(uint64(0.003 ether), uint24(10), flippedV, r, highS)),
            HollowSponsor.Decision.BadVoucher
        );

        // Expired by epoch.
        bytes memory shortLived = _voucher(C, 0.003 ether, 2);
        _nextEpoch();
        _assertDecision(_ctx(C, address(app), 0, data, GAS, FEE, shortLived), HollowSponsor.Decision.Approved);
        _nextEpoch();
        _assertDecision(_ctx(C, address(app), 0, data, GAS, FEE, shortLived), HollowSponsor.Decision.BadVoucher);

        // Vouchers turned off.
        sponsor.setVoucherSigner(address(0));
        _assertDecision(
            _ctx(C, address(app), 0, data, GAS, FEE, _voucher(C, 0.003 ether, 100)), HollowSponsor.Decision.BadVoucher
        );
    }

    function test_voucher_isBoundToThisSponsorAndChain() public {
        HollowSponsor other = _deploy(0);
        bytes32 digest = other.voucherDigest(C, 0.003 ether, 10);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(signerKey, digest);
        bytes memory forOther = abi.encode(uint64(0.003 ether), uint24(10), v, r, s);
        _assertDecision(
            _ctx(C, address(app), 0, abi.encodeCall(DemoApp.run, (1)), GAS, FEE, forOther), HollowSponsor.Decision.BadVoucher
        );
    }

    function test_spendOrder_epochAllowanceBeforeBonus() public {
        _stakeAndActivate(A, 1 ether);
        address[] memory accounts = new address[](1);
        accounts[0] = A;
        vm.prank(operator);
        sponsor.grantBonus(accounts, 0.001 ether);

        // One call worth 0.0025: 0.002 from the epoch, 0.0005 from bonus.
        ISponsor.PaymentContext memory ctx = _ctx(A, address(app), 0, abi.encodeCall(DemoApp.run, (1)), 250_000, FEE, "");
        vm.expectEmit(true, true, false, true, address(sponsor));
        emit HollowSponsor.Sponsored(A, ctx.nonce, 0.0025 ether, 0.002 ether, 0.0005 ether, 0, 0.0005 ether);
        vm.prank(A, A);
        assertTrue(sponsor.willPay(ctx));
    }

    function test_onboardingJourney_voucherThenStakeThenStakeEarnedGas() public {
        // C arrives with funds to stake but spends none of them on gas.
        vm.deal(C, 1 ether);
        bytes memory voucher = _voucher(C, 0.002 ether, 10);

        // 1. Sponsored delegate, paid from the voucher bonus.
        Outcome memory o =
            _send(_ctx(C, address(staking), 1 ether, abi.encodeCall(DemoStaking.delegate, ()), GAS, FEE, voucher));
        assertTrue(o.approved && o.bodyOk);
        assertEq(C.balance, 0, "every wei went to stake");

        // 2. Anyone syncs C. From the next epoch C runs on stake-earned allowance.
        sponsor.sync(C);
        _nextEpoch();
        (uint256 left, uint256 bonus,) = sponsor.available(C);
        assertEq(left, TIER1_ALLOWANCE);
        assertEq(bonus, 0.001 ether);
        assertTrue(_send(_run(C)).approved);
    }

    // ------------------------------------------------------------------
    // Determinism and parallelism
    // ------------------------------------------------------------------

    function test_determinism_decisionIgnoresBlockTimeHeightAndRandomness() public {
        _stakeAndActivate(A, 1 ether);
        ISponsor.PaymentContext memory ctx = _run(A);
        (HollowSponsor.Decision d0, uint256 r0, uint256 e0, uint256 b0) = sponsor.preview(ctx);

        vm.warp(block.timestamp + 365 days);
        vm.roll(block.number + 1_000_000);
        vm.prevrandao(bytes32(uint256(42)));
        (HollowSponsor.Decision d1, uint256 r1, uint256 e1, uint256 b1) = sponsor.preview(ctx);

        assertEq(uint8(d0), uint8(d1));
        assertEq(r0, r1);
        assertEq(e0, e1);
        assertEq(b0, b1);
    }

    function test_parallelism_willPayWritesOnlyTheSendersSlot() public {
        _stakeAndActivate(A, 1 ether);
        ISponsor.PaymentContext memory ctx = _run(A);

        vm.record();
        vm.prank(A, A);
        assertTrue(sponsor.willPay(ctx));
        (, bytes32[] memory writes) = vm.accesses(address(sponsor));
        bytes32[] memory unique = _unique(writes);

        assertEq(unique.length, 1, "one slot written");
        assertEq(unique[0], _passSlot(A), "and it is the sender's pass");
    }

    function test_parallelism_voucherRedemptionAlsoWritesOneSlot() public {
        ISponsor.PaymentContext memory ctx =
            _ctx(C, address(app), 0, abi.encodeCall(DemoApp.run, (1)), GAS, FEE, _voucher(C, 0.003 ether, 10));
        vm.record();
        vm.prank(C, C);
        assertTrue(sponsor.willPay(ctx));
        (, bytes32[] memory writes) = vm.accesses(address(sponsor));
        bytes32[] memory unique = _unique(writes);
        assertEq(unique.length, 1);
        assertEq(unique[0], _passSlot(C));
    }

    function test_parallelism_declineWritesNothing() public {
        vm.record();
        vm.prank(C, C);
        assertFalse(sponsor.willPay(_run(C)));
        (, bytes32[] memory writes) = vm.accesses(address(sponsor));
        assertEq(writes.length, 0);
    }

    // ------------------------------------------------------------------
    // Circuit breaker
    // ------------------------------------------------------------------

    function test_breaker_capsOneBucketPerEpoch_andWritesOneShardedSlot() public {
        sponsor = _deploy(uint128(RESERVE * 3)); // three calls per bucket per epoch
        _stakeAndActivate(A, 100 ether);

        ISponsor.PaymentContext memory ctx = _run(A);
        vm.record();
        vm.prank(A, A);
        assertTrue(sponsor.willPay(ctx));
        (, bytes32[] memory writes) = vm.accesses(address(sponsor));
        bytes32[] memory unique = _unique(writes);
        assertEq(unique.length, 2, "pass + one bucket");
        bytes32 bucketSlot = keccak256(abi.encode(uint256(uint160(A)) % 16, BUCKETS_SLOT));
        assertTrue(unique[0] == bucketSlot || unique[1] == bucketSlot);

        assertTrue(_send(_run(A)).approved);
        assertTrue(_send(_run(A)).approved);
        _assertDecision(_run(A), HollowSponsor.Decision.CircuitBreaker);
        assertFalse(_send(_run(A)).approved, "fourth call trips the breaker with allowance to spare");
        (uint256 left,,) = sponsor.available(A);
        assertEq(left, TIER2_ALLOWANCE - 3 * RESERVE);

        _nextEpoch();
        assertTrue(_send(_run(A)).approved, "breaker resets with the epoch");
    }

    // ------------------------------------------------------------------
    // Operator and owner controls
    // ------------------------------------------------------------------

    function test_pause_operatorCanPause_onlyOwnerResumes() public {
        _stakeAndActivate(A, 1 ether);
        vm.prank(operator);
        sponsor.setPaused(true);
        _assertDecision(_run(A), HollowSponsor.Decision.Paused);
        assertFalse(_send(_run(A)).approved);

        vm.prank(operator);
        vm.expectRevert(HollowSponsor.NotOwner.selector);
        sponsor.setPaused(false);

        sponsor.setPaused(false);
        _assertDecision(_run(A), HollowSponsor.Decision.Approved);
    }

    function test_block_forfeitsBudgetAndDeclines() public {
        _stakeAndActivate(A, 1 ether);
        address[] memory accounts = new address[](1);
        accounts[0] = A;
        vm.startPrank(operator);
        sponsor.grantBonus(accounts, 0.01 ether);
        sponsor.setBlocked(accounts, true);
        vm.stopPrank();

        _assertDecision(_run(A), HollowSponsor.Decision.Blocked);
        assertFalse(_send(_run(A)).approved);

        // Unblocked in the same epoch: the bonus and this epoch's allowance are gone.
        vm.prank(operator);
        sponsor.setBlocked(accounts, false);
        (uint256 left, uint256 bonus,) = sponsor.available(A);
        assertEq(bonus, 0, "bonus was forfeited");
        assertEq(left, 0, "this epoch's allowance was forfeited");

        // A block outlasts epochs. Once lifted, the stake-earned allowance refills as usual.
        vm.prank(operator);
        sponsor.setBlocked(accounts, true);
        _nextEpoch();
        _assertDecision(_run(A), HollowSponsor.Decision.Blocked);
        vm.prank(operator);
        sponsor.setBlocked(accounts, false);
        _assertDecision(_run(A), HollowSponsor.Decision.Approved);
    }

    function test_removingARuleStopsSponsorship() public {
        _stakeAndActivate(A, 1 ether);
        sponsor.setRule(address(app), DemoApp.run.selector, false, false, 0);
        _assertDecision(_run(A), HollowSponsor.Decision.CallNotAllowed);
    }

    function test_accessControl() public {
        address[] memory accounts = new address[](1);
        accounts[0] = A;
        uint128[] memory minStake = new uint128[](0);
        uint64[] memory perEpoch = new uint64[](0);

        vm.startPrank(C);
        vm.expectRevert(HollowSponsor.NotOwner.selector);
        sponsor.setRule(address(app), DemoApp.run.selector, true, true, 1);
        vm.expectRevert(HollowSponsor.NotOwner.selector);
        sponsor.setTiers(minStake, perEpoch);
        vm.expectRevert(HollowSponsor.NotOwner.selector);
        sponsor.setVoucherSigner(C);
        vm.expectRevert(HollowSponsor.NotOwner.selector);
        sponsor.setSyncTtlEpochs(1);
        vm.expectRevert(HollowSponsor.NotOwner.selector);
        sponsor.setEpochLength(1);
        vm.expectRevert(HollowSponsor.NotOwner.selector);
        sponsor.setOperator(C);
        vm.expectRevert(HollowSponsor.NotOwner.selector);
        sponsor.transferOwnership(C);
        vm.expectRevert(HollowSponsor.NotOwner.selector);
        sponsor.setVaultMaxGasPrice(1);
        vm.expectRevert(HollowSponsor.NotOwner.selector);
        sponsor.fundAndLock();
        vm.expectRevert(HollowSponsor.NotOwner.selector);
        sponsor.requestVaultExit();
        vm.expectRevert(HollowSponsor.NotOwner.selector);
        sponsor.claimVaultExit();
        vm.expectRevert(HollowSponsor.NotOwner.selector);
        sponsor.sweep(payable(C));
        vm.expectRevert(HollowSponsor.NotOperator.selector);
        sponsor.grantBonus(accounts, 1);
        vm.expectRevert(HollowSponsor.NotOperator.selector);
        sponsor.setBlocked(accounts, true);
        vm.expectRevert(HollowSponsor.NotOperator.selector);
        sponsor.setPaused(true);
        vm.stopPrank();
    }

    function test_ownership_isTwoStep() public {
        sponsor.transferOwnership(B);
        assertEq(sponsor.owner(), address(this));
        vm.prank(C);
        vm.expectRevert(HollowSponsor.NotPendingOwner.selector);
        sponsor.acceptOwnership();
        vm.prank(B);
        sponsor.acceptOwnership();
        assertEq(sponsor.owner(), B);
        assertEq(sponsor.pendingOwner(), address(0));
    }

    function test_settersAndViews() public {
        sponsor.setSyncTtlEpochs(9);
        assertEq(sponsor.syncTtlEpochs(), 9);
        vm.expectRevert(HollowSponsor.InvalidConfig.selector);
        sponsor.setSyncTtlEpochs(0);

        sponsor.setEpochLength(60);
        assertEq(sponsor.epochLength(), 60);
        vm.expectRevert(HollowSponsor.InvalidConfig.selector);
        sponsor.setEpochLength(0);

        sponsor.setOperator(B);
        assertEq(sponsor.operator(), B);
        vm.expectRevert(HollowSponsor.ZeroAddress.selector);
        sponsor.setOperator(address(0));

        HollowSponsor.Rule memory rule = sponsor.ruleOf(address(app), DemoApp.run.selector);
        assertTrue(rule.allowed);
        assertFalse(rule.allowValue);
        assertEq(rule.maxGasLimit, GAS_CAP);
        assertFalse(sponsor.ruleOf(address(app), DemoApp.other.selector).allowed);

        HollowSponsor.Tier[] memory t = sponsor.tiers();
        assertEq(t.length, 2);
        assertEq(t[1].minStake, TIER2_STAKE);
        assertEq(t[1].perEpochWei, TIER2_ALLOWANCE);
        assertEq(sponsor.bucketOf(0).spentWei, 0);

        vm.deal(address(sponsor), 1 ether);
        vm.expectRevert(HollowSponsor.ZeroAddress.selector);
        sponsor.sweep(payable(address(0)));
        sponsor.sweep(payable(B));
        assertEq(B.balance, 1 ether);
    }

    function test_breaker_declineReportsTheStateBeforeTheVoucher() public {
        sponsor = _deploy(uint128(RESERVE)); // one call per bucket per epoch
        _stakeAndActivate(A, 100 ether);
        assertTrue(_send(_run(A)).approved);

        ISponsor.PaymentContext memory ctx =
            _ctx(A, address(app), 0, abi.encodeCall(DemoApp.run, (1)), GAS, FEE, _voucher(A, 0.001 ether, 10));
        (HollowSponsor.Decision d,, uint256 left, uint256 bonus) = sponsor.preview(ctx);
        assertEq(uint8(d), uint8(HollowSponsor.Decision.CircuitBreaker));
        assertEq(left, TIER2_ALLOWANCE - RESERVE);
        assertEq(bonus, 0, "the voucher is not credited by a decline");
        assertFalse(_send(ctx).approved);
        assertEq(sponsor.passOf(A).flags, 0);
    }

    function test_config_validation() public {
        vm.expectRevert(HollowSponsor.ZeroAddress.selector);
        new HollowSponsor(address(0), address(staking), operator, EPOCH, TTL, 0);
        vm.expectRevert(HollowSponsor.InvalidConfig.selector);
        new HollowSponsor(address(registry), address(staking), operator, 0, TTL, 0);
        vm.expectRevert(HollowSponsor.InvalidConfig.selector);
        new HollowSponsor(address(registry), address(staking), operator, EPOCH, 0, 0);

        vm.expectRevert(HollowSponsor.InvalidConfig.selector);
        sponsor.setRule(address(app), DemoApp.run.selector, true, false, 0);

        uint128[] memory minStake = new uint128[](2);
        uint64[] memory perEpoch = new uint64[](2);
        (minStake[0], minStake[1]) = (2 ether, 1 ether); // not ascending
        vm.expectRevert(HollowSponsor.InvalidConfig.selector);
        sponsor.setTiers(minStake, perEpoch);

        minStake = new uint128[](9);
        perEpoch = new uint64[](9);
        vm.expectRevert(HollowSponsor.InvalidConfig.selector);
        sponsor.setTiers(minStake, perEpoch);
    }

    // ------------------------------------------------------------------
    // Vault
    // ------------------------------------------------------------------

    function test_vault_lockPassesTheRegistryProbes_thenExitAndClaim() public {
        sponsor.setVaultMaxGasPrice(10 gwei);
        vm.deal(address(this), 300 ether);
        sponsor.fundAndLock{value: 200 ether}();

        (uint256 locked, uint256 cap, uint256 pending,) = sponsor.vaultStatus();
        assertEq(locked, 200 ether);
        assertEq(cap, 10 gwei);
        assertEq(pending, 0);

        sponsor.requestVaultExit();
        (locked,, pending,) = sponsor.vaultStatus();
        assertEq(locked, 0);
        assertEq(pending, 200 ether);

        vm.roll(block.number + 256);
        uint256 before = address(this).balance;
        sponsor.claimVaultExit();
        assertEq(address(this).balance, before + 200 ether, "proceeds swept to the owner");
    }

    // ------------------------------------------------------------------
    // Fuzz
    // ------------------------------------------------------------------

    /// preview() and willPay() must agree for any context, in any account state.
    function testFuzz_previewAgreesWithWillPay(
        uint64 gasLimit,
        uint256 maxFee,
        uint256 value,
        uint8 shape,
        uint64 bonus,
        bool staked,
        bool withVoucher
    ) public {
        if (staked) _stakeAndActivate(A, 100 ether);
        if (bonus != 0) {
            address[] memory accounts = new address[](1);
            accounts[0] = A;
            vm.prank(operator);
            sponsor.grantBonus(accounts, bonus);
        }
        ISponsor.PaymentContext memory ctx = _fuzzCtx(gasLimit, maxFee, value, shape, withVoucher);

        (HollowSponsor.Decision d, uint256 reserve, uint256 epochAfter, uint256 bonusAfter) = sponsor.preview(ctx);
        vm.prank(A, A);
        bool approved = sponsor.willPay(ctx);

        assertEq(approved, d == HollowSponsor.Decision.Approved);
        if (approved) {
            assertEq(reserve, uint256(ctx.gasLimit) * ctx.maxFeePerGas);
            (uint256 left, uint256 bonusLeft,) = sponsor.available(A);
            assertEq(left, epochAfter);
            assertEq(bonusLeft, bonusAfter);
        }
    }

    function _fuzzCtx(uint64 gasLimit, uint256 maxFee, uint256 value, uint8 shape, bool withVoucher)
        internal
        view
        returns (ISponsor.PaymentContext memory)
    {
        bytes memory data = shape % 3 == 0 ? abi.encodeCall(DemoApp.other, (1)) : abi.encodeCall(DemoApp.run, (1));
        address to = shape % 5 == 0 ? address(staking) : address(app);
        if (shape % 7 == 0) value = 0;
        if (shape % 2 == 0) {
            gasLimit = uint64(bound(gasLimit, 21_000, GAS_CAP));
            maxFee = bound(maxFee, 1, 100 gwei);
            value = 0;
        }
        bytes memory payerData = withVoucher ? _voucher(A, 0.001 ether, 5) : bytes("");
        return _ctx(A, to, value, data, gasLimit, maxFee, payerData);
    }

    /// Whatever a sender asks for, an epoch never pays out more than allowance plus bonus.
    function testFuzz_anEpochNeverOverspends(uint64[12] memory gasLimits, uint64 bonus) public {
        bonus = uint64(bound(bonus, 0, 0.02 ether));
        _stakeAndActivate(A, 100 ether);
        address[] memory accounts = new address[](1);
        accounts[0] = A;
        vm.prank(operator);
        sponsor.grantBonus(accounts, bonus);

        uint256 budget = uint256(TIER2_ALLOWANCE) + bonus;
        uint256 reserved;
        for (uint256 i = 0; i < gasLimits.length; ++i) {
            uint64 gasLimit = uint64(bound(gasLimits[i], 21_000, GAS_CAP));
            ISponsor.PaymentContext memory ctx = _ctx(A, address(app), 0, abi.encodeCall(DemoApp.run, (1)), gasLimit, FEE, "");
            vm.prank(A, A);
            if (sponsor.willPay(ctx)) reserved += uint256(gasLimit) * FEE;
        }
        (uint256 left, uint256 bonusLeft,) = sponsor.available(A);
        assertLe(reserved, budget);
        assertEq(left + bonusLeft, budget - reserved, "every reserved wei is accounted for");
    }

    /// A sender's decisions and budget never depend on what other senders do (breaker off).
    function testFuzz_sendersAreIndependent(uint8 callsByA) public {
        _stakeAndActivate(A, 100 ether);
        _stake(B, 100 ether);
        sponsor.sync(B);
        _nextEpoch();

        uint256 n = bound(callsByA, 0, 20);
        for (uint256 i = 0; i < n; ++i) {
            vm.prank(A, A);
            sponsor.willPay(_run(A));
        }
        (uint256 leftB,,) = sponsor.available(B);
        assertEq(leftB, TIER2_ALLOWANCE);
        _assertDecision(_run(B), HollowSponsor.Decision.Approved);
    }
}

contract DemoStakingTest is HollowBase {
    function test_unbondingStakeStopsCountingAtOnce_andWithdrawsAfterTheDelay() public {
        _stake(A, 3 ether);
        assertEq(staking.stakeOf(A), 3 ether);

        vm.startPrank(A);
        staking.requestUndelegate(2 ether);
        assertEq(staking.stakeOf(A), 1 ether);

        vm.expectRevert(DemoStaking.NotReady.selector);
        staking.withdraw();
        vm.warp(block.timestamp + 1 days);
        staking.withdraw();
        vm.stopPrank();
        assertEq(A.balance, 2 ether);
    }

    function test_guards() public {
        vm.startPrank(A);
        vm.expectRevert(DemoStaking.ZeroAmount.selector);
        staking.delegate();
        vm.expectRevert(DemoStaking.InsufficientStake.selector);
        staking.requestUndelegate(1);
        vm.expectRevert(DemoStaking.ZeroAmount.selector);
        staking.withdraw();
        vm.stopPrank();
    }
}
