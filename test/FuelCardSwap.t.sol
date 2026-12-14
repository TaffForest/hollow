// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import {ISponsor} from "../contracts/ISponsor.sol";
import {HollowSponsor} from "../contracts/HollowSponsor.sol";
import {TestUSDC} from "../contracts/swap/TestUSDC.sol";
import {ForestSwap} from "../contracts/swap/ForestSwap.sol";
import {HollowBase} from "./HollowBase.sol";

/// @notice The fuel card paying for ForestSwap: HollowSponsor is the payer, ForestSwap is the target.
///         Neither contract is changed. The operator adds two rules to the sponsor, one for `drip`
///         and one for `swapUsdcForNative`, and a staked account then swaps without holding gas.
///         `_send` (in HollowBase) models how a node runs a type 0x53 transaction.
contract FuelCardSwapTest is HollowBase {
    uint256 internal constant STAKER_KEY = 0x57A4E;
    uint256 internal constant NEWCOMER_KEY = 0xBEEF1;

    uint64 internal constant SWAP_GAS = 150_000;
    uint256 internal constant SWAP_RESERVE = uint256(SWAP_GAS) * FEE; // 0.0015 ether

    uint256 internal constant SEED_USDC = 2_000e6;
    uint256 internal constant SEED_NATIVE = 0.02 ether;
    uint256 internal constant DRIP = 100e6;
    uint256 internal constant TEN_USDC_OUT = 99_205_460_778_021; // 10 tUSDC into the seeded pool

    TestUSDC internal usdc;
    ForestSwap internal pool;
    address internal staker;
    address internal newcomer;

    function setUp() public override {
        super.setUp();
        staker = vm.addr(STAKER_KEY);
        newcomer = vm.addr(NEWCOMER_KEY);

        usdc = new TestUSDC();
        pool = new ForestSwap(usdc);
        usdc.setMinter(address(pool));
        vm.deal(address(this), SEED_NATIVE);
        pool.seed{value: SEED_NATIVE}(SEED_USDC);

        // The link: two rules on the sponsor. Nothing else changes.
        sponsor.setRule(address(pool), ForestSwap.drip.selector, true, false, GAS_CAP);
        sponsor.setRule(address(pool), ForestSwap.swapUsdcForNative.selector, true, false, GAS_CAP);
    }

    // ------------------------------------------------------------------
    // Helpers
    // ------------------------------------------------------------------

    function _dripCtx(address sender, bytes memory payerData) internal view returns (ISponsor.PaymentContext memory) {
        return _ctx(sender, address(pool), 0, abi.encodeCall(ForestSwap.drip, ()), SWAP_GAS, FEE, payerData);
    }

    function _swapCtx(uint256 key, uint256 usdcIn, uint256 minOut)
        internal
        view
        returns (ISponsor.PaymentContext memory)
    {
        address holder = vm.addr(key);
        uint256 deadline = block.timestamp + 600;
        bytes32 structHash =
            keccak256(abi.encode(usdc.PERMIT_TYPEHASH(), holder, address(pool), usdcIn, usdc.nonces(holder), deadline));
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", usdc.DOMAIN_SEPARATOR(), structHash));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        bytes memory data = abi.encodeCall(ForestSwap.swapUsdcForNative, (usdcIn, minOut, deadline, v, r, s));
        return _ctx(holder, address(pool), 0, data, SWAP_GAS, FEE, "");
    }

    function _epochLeft(address account) internal view returns (uint256 left) {
        // preview() of a call that would be declined reports the allowance as it stands.
        ISponsor.PaymentContext memory probe =
            _ctx(account, address(pool), 0, abi.encodeCall(ForestSwap.drip, ()), GAS_CAP + 1, FEE, "");
        (,, left,) = sponsor.preview(probe);
    }

    // ------------------------------------------------------------------
    // The story
    // ------------------------------------------------------------------

    function test_staker_dripsAndSwaps_holdingNoGas() public {
        _stakeAndActivate(staker, TIER2_STAKE);
        assertEq(staker.balance, 0, "the staker holds no gas token");

        Outcome memory d = _send(_dripCtx(staker, ""));
        assertTrue(d.approved, "drip approved");
        assertTrue(d.bodyOk, "drip ran");
        assertEq(usdc.balanceOf(staker), DRIP);
        assertEq(staker.balance, 0, "still no gas token after the drip");

        Outcome memory s = _send(_swapCtx(STAKER_KEY, 10e6, 1));
        assertTrue(s.approved, "swap approved");
        assertTrue(s.bodyOk, "swap ran");
        assertEq(usdc.balanceOf(staker), DRIP - 10e6);
        assertEq(staker.balance, TEN_USDC_OUT, "the only native the staker holds is what the swap paid out");
        assertEq(usdc.allowance(staker, address(pool)), 0, "the permit was for exactly the amount swapped");
    }

    function test_eachCall_debitsTheReservation_fromTheStakersAllowance() public {
        _stakeAndActivate(staker, TIER2_STAKE);
        assertEq(_epochLeft(staker), TIER2_ALLOWANCE);

        _send(_dripCtx(staker, ""));
        assertEq(_epochLeft(staker), TIER2_ALLOWANCE - SWAP_RESERVE);

        _send(_swapCtx(STAKER_KEY, 10e6, 1));
        assertEq(_epochLeft(staker), TIER2_ALLOWANCE - 2 * SWAP_RESERVE);
    }

    function test_newcomerVoucher_coversDripAndSwap_withNoStake() public {
        uint64 bonus = uint64(2 * SWAP_RESERVE);
        bytes memory voucher = _voucher(newcomer, bonus, sponsor.currentEpoch() + 2);
        assertEq(newcomer.balance, 0);

        Outcome memory d = _send(_dripCtx(newcomer, voucher));
        assertTrue(d.approved && d.bodyOk, "voucher pays for the drip");

        Outcome memory s = _send(_swapCtx(NEWCOMER_KEY, 10e6, 1));
        assertTrue(s.approved && s.bodyOk, "the rest of the voucher pays for the swap");
        assertEq(newcomer.balance, TEN_USDC_OUT);

        _assertDecision(_dripCtx(newcomer, ""), HollowSponsor.Decision.InsufficientAllowance);
    }

    // ------------------------------------------------------------------
    // Boundaries
    // ------------------------------------------------------------------

    function test_accountWithNoStake_isDeclined_andNothingRuns() public {
        ISponsor.PaymentContext memory ctx = _dripCtx(newcomer, "");
        assertTrue(_decision(ctx) != HollowSponsor.Decision.Approved, "not approved");

        Outcome memory o = _send(ctx);
        assertFalse(o.approved);
        assertEq(usdc.balanceOf(newcomer), 0, "no tokens");
        assertEq(pool.dripsLeft(newcomer), 3, "no drip used");
    }

    function test_allowanceRunsOut_thenRefillsNextEpoch() public {
        _stakeAndActivate(staker, TIER1_STAKE); // 0.002 per epoch: one call at this gas limit
        assertTrue(_send(_dripCtx(staker, "")).approved, "first call");

        _assertDecision(_dripCtx(staker, ""), HollowSponsor.Decision.InsufficientAllowance);
        assertFalse(_send(_dripCtx(staker, "")).approved, "second call in the same epoch");
        assertEq(usdc.balanceOf(staker), DRIP, "only one drip happened");

        _nextEpoch();
        assertTrue(_send(_dripCtx(staker, "")).approved, "refilled");
        assertEq(usdc.balanceOf(staker), 2 * DRIP);
    }

    function test_otherPoolFunctions_areNotSponsored() public {
        _stakeAndActivate(staker, TIER2_STAKE);
        bytes memory buy = abi.encodeCall(ForestSwap.swapNativeForUsdc, (1, block.timestamp + 600));
        _assertDecision(
            _ctx(staker, address(pool), 0, buy, SWAP_GAS, FEE, ""), HollowSponsor.Decision.CallNotAllowed
        );
        bytes memory pause = abi.encodeCall(ForestSwap.setPaused, (true));
        _assertDecision(
            _ctx(staker, address(pool), 0, pause, SWAP_GAS, FEE, ""), HollowSponsor.Decision.CallNotAllowed
        );
    }

    function test_theTokenItself_isNotSponsored() public {
        _stakeAndActivate(staker, TIER2_STAKE);
        bytes memory approve = abi.encodeCall(TestUSDC.approve, (address(pool), 1));
        _assertDecision(
            _ctx(staker, address(usdc), 0, approve, SWAP_GAS, FEE, ""), HollowSponsor.Decision.CallNotAllowed
        );
    }

    function test_valueWithASponsoredSwapCall_isDeclined() public {
        _stakeAndActivate(staker, TIER2_STAKE);
        vm.deal(staker, 1 ether);
        bytes memory data = abi.encodeCall(ForestSwap.drip, ());
        _assertDecision(
            _ctx(staker, address(pool), 1, data, SWAP_GAS, FEE, ""), HollowSponsor.Decision.ValueNotAllowed
        );
    }

    function test_gasLimitAboveTheRuleCap_isDeclined() public {
        _stakeAndActivate(staker, TIER2_STAKE);
        bytes memory data = abi.encodeCall(ForestSwap.drip, ());
        _assertDecision(
            _ctx(staker, address(pool), 0, data, GAS_CAP + 1, FEE, ""), HollowSponsor.Decision.GasLimitTooHigh
        );
    }

    /// @dev A sponsor cannot know a swap will revert. It has agreed to pay by then, so the allowance is spent.
    function test_swapThatReverts_stillSpendsAllowance_butMovesNoTokens() public {
        _stakeAndActivate(staker, TIER2_STAKE);
        _send(_dripCtx(staker, ""));
        uint256 before = _epochLeft(staker);

        Outcome memory o = _send(_swapCtx(STAKER_KEY, 10e6, 1 ether)); // asks for far more than the pool pays
        assertTrue(o.approved, "the sponsor agreed");
        assertFalse(o.bodyOk, "the swap reverted on slippage");
        assertEq(_epochLeft(staker), before - SWAP_RESERVE, "allowance spent");
        assertEq(usdc.balanceOf(staker), DRIP, "no tokens moved");
        assertEq(staker.balance, 0);
    }

    function test_dripLimit_stillApplies_underSponsorship() public {
        _stakeAndActivate(staker, TIER2_STAKE);
        for (uint256 i = 0; i < 3; ++i) {
            assertTrue(_send(_dripCtx(staker, "")).bodyOk);
        }
        Outcome memory o = _send(_dripCtx(staker, ""));
        assertTrue(o.approved, "the sponsor has no way to know");
        assertFalse(o.bodyOk, "the pool refuses a fourth drip");
        assertEq(usdc.balanceOf(staker), 3 * DRIP);
    }

    function test_removingTheRule_stopsSponsorship() public {
        _stakeAndActivate(staker, TIER2_STAKE);
        _assertDecision(_dripCtx(staker, ""), HollowSponsor.Decision.Approved);

        sponsor.setRule(address(pool), ForestSwap.drip.selector, false, false, 0);
        _assertDecision(_dripCtx(staker, ""), HollowSponsor.Decision.CallNotAllowed);
        _assertDecision(_swapCtx(STAKER_KEY, 10e6, 1), HollowSponsor.Decision.Approved);
    }

    function test_onlyTheOwner_canAddTheRules() public {
        vm.prank(staker);
        vm.expectRevert();
        sponsor.setRule(address(pool), ForestSwap.swapNativeForUsdc.selector, true, true, GAS_CAP);
    }

    function test_pausedSponsor_declinesSwaps() public {
        _stakeAndActivate(staker, TIER2_STAKE);
        sponsor.setPaused(true);
        _assertDecision(_dripCtx(staker, ""), HollowSponsor.Decision.Paused);
    }
}
