// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {ISponsor} from "../contracts/ISponsor.sol";
import {HollowSponsor} from "../contracts/HollowSponsor.sol";
import {PharosStakeSource} from "../contracts/PharosStakeSource.sol";
import {DemoApp} from "../contracts/demo/DemoApp.sol";
import {MockRegistry} from "./mocks/MockRegistry.sol";
import {MockPharosStaking} from "./mocks/MockPharosStaking.sol";

contract PharosStakeSourceTest is Test {
    bytes32 internal constant FOREST = keccak256("forest-pool");
    bytes32 internal constant OTHER = keccak256("another-validator");
    uint32 internal constant EPOCH = 600;
    uint64 internal constant GAS = 100_000;
    uint256 internal constant FEE = 10 gwei;
    uint64 internal constant ALLOWANCE = 0.002 ether;

    MockPharosStaking internal staking;
    PharosStakeSource internal source;
    HollowSponsor internal sponsor;
    DemoApp internal app;

    uint256 internal signerKey = 0xA11CE;
    address internal A = makeAddr("A");
    address internal B = makeAddr("B");

    function setUp() public {
        vm.warp(1_800_000_000);
        staking = new MockPharosStaking(84);
        source = new PharosStakeSource(address(staking), FOREST);
        app = new DemoApp();
        sponsor = new HollowSponsor(address(new MockRegistry()), address(source), address(this), EPOCH, 6, 0);
        sponsor.setRule(address(app), DemoApp.run.selector, true, false, 300_000);
        sponsor.setRule(address(staking), MockPharosStaking.delegate.selector, true, true, 300_000);
        uint128[] memory minStake = new uint128[](1);
        uint64[] memory perEpoch = new uint64[](1);
        (minStake[0], perEpoch[0]) = (1 ether, ALLOWANCE);
        sponsor.setTiers(minStake, perEpoch);
        sponsor.setVoucherSigner(vm.addr(signerKey));
        sponsor.setPaused(false);
        vm.deal(A, 100 ether);
        vm.deal(B, 100 ether);
    }

    function _nextEpoch() internal {
        vm.warp(block.timestamp + EPOCH);
        sponsor.poke();
    }

    function _ctx(address sender, address to, uint256 value, bytes memory data, bytes memory payerData)
        internal
        view
        returns (ISponsor.PaymentContext memory ctx)
    {
        ISponsor.Call[] memory calls = new ISponsor.Call[](1);
        calls[0] = ISponsor.Call(to, value, data);
        ctx = ISponsor.PaymentContext(block.chainid, sender, vm.getNonce(sender), GAS, FEE, 0, calls, payerData);
    }

    function _approved(ISponsor.PaymentContext memory ctx) internal view returns (bool) {
        (HollowSponsor.Decision d,,,) = sponsor.preview(ctx);
        return d == HollowSponsor.Decision.Approved;
    }

    // ------------------------------------------------------------------
    // The adapter
    // ------------------------------------------------------------------

    function test_delegateSelectorMatchesPharos() public pure {
        assertEq(MockPharosStaking.delegate.selector, bytes4(0xc3254c23)); // delegate(bytes32)
    }

    function test_constructorRejectsZeroes() public {
        vm.expectRevert(PharosStakeSource.ZeroAddress.selector);
        new PharosStakeSource(address(0), FOREST);
        vm.expectRevert(PharosStakeSource.ZeroPoolId.selector);
        new PharosStakeSource(address(staking), bytes32(0));
    }

    function test_countsOnlyStakeWithThisPool() public {
        assertEq(source.stakeOf(A), 0, "never staked");

        vm.startPrank(A);
        staking.delegate{value: 3 ether}(OTHER);
        assertEq(source.stakeOf(A), 0, "stake with another validator does not count");
        staking.delegate{value: 5 ether}(FOREST);
        staking.delegate{value: 2 ether}(keccak256("a-third"));
        vm.stopPrank();

        assertEq(source.stakeOf(A), 5 ether);
        assertEq(source.stakeOf(B), 0);
    }

    function test_rewardsAreNotStake() public {
        vm.prank(A);
        staking.delegate{value: 5 ether}(FOREST);
        staking.setReward(A, FOREST, 9 ether);
        assertEq(source.stakeOf(A), 5 ether);
    }

    function test_undelegatedStakeStopsCountingAtOnce() public {
        vm.startPrank(A);
        staking.delegate{value: 5 ether}(OTHER);
        staking.delegate{value: 5 ether}(FOREST);
        staking.undelegate(FOREST);
        vm.stopPrank();
        assertEq(source.stakeOf(A), 0, "unbonding stake is not counted");
    }

    function testFuzz_matchesTheStakingContract(uint96 forest, uint96 other, bool forestFirst) public {
        forest = uint96(bound(forest, 0, 40 ether));
        other = uint96(bound(other, 0, 40 ether));
        vm.startPrank(A);
        if (forestFirst && forest != 0) staking.delegate{value: forest}(FOREST);
        if (other != 0) staking.delegate{value: other}(OTHER);
        if (!forestFirst && forest != 0) staking.delegate{value: forest}(FOREST);
        vm.stopPrank();
        assertEq(source.stakeOf(A), forest);
    }

    // ------------------------------------------------------------------
    // Hollow on top of Pharos staking
    // ------------------------------------------------------------------

    function test_delegationEarnsAnAllowanceFromTheNextEpoch() public {
        vm.prank(A);
        staking.delegate{value: 5 ether}(FOREST);
        assertEq(sponsor.sync(A), ALLOWANCE);

        ISponsor.PaymentContext memory ctx = _ctx(A, address(app), 0, abi.encodeCall(DemoApp.run, (1)), "");
        assertFalse(_approved(ctx), "not in the same epoch");
        _nextEpoch();
        assertTrue(_approved(ctx));
    }

    function test_stakeWithAnotherValidatorEarnsNothing() public {
        vm.prank(A);
        staking.delegate{value: 50 ether}(OTHER);
        assertEq(sponsor.sync(A), 0);
        _nextEpoch();
        assertFalse(_approved(_ctx(A, address(app), 0, abi.encodeCall(DemoApp.run, (1)), "")));
    }

    function test_undelegateThenAnyoneSyncsStripsTheAllowance() public {
        vm.prank(A);
        staking.delegate{value: 5 ether}(FOREST);
        sponsor.sync(A);
        _nextEpoch();

        vm.prank(A);
        staking.undelegate(FOREST);
        vm.prank(B);
        sponsor.sync(A);

        (uint256 left,,) = sponsor.available(A);
        assertEq(left, 0);
        assertFalse(_approved(_ctx(A, address(app), 0, abi.encodeCall(DemoApp.run, (1)), "")));
    }

    /// A newcomer's first delegation, to the real `delegate(bytes32)` shape, paid for by a voucher.
    function test_voucherPaysForTheFirstDelegation() public {
        address newcomer = makeAddr("newcomer");
        vm.deal(newcomer, 5 ether);
        uint64 bonus = 0.002 ether;
        bytes32 digest = sponsor.voucherDigest(newcomer, bonus, 10);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(signerKey, digest);
        bytes memory voucher = abi.encode(bonus, uint24(10), v, r, s);

        ISponsor.PaymentContext memory ctx =
            _ctx(newcomer, address(staking), 5 ether, abi.encodeCall(MockPharosStaking.delegate, (FOREST)), voucher);
        vm.prank(newcomer, newcomer);
        assertTrue(sponsor.willPay(ctx), "sponsor agrees to pay for the delegation");
        vm.prank(newcomer, newcomer);
        staking.delegate{value: 5 ether}(FOREST);

        assertEq(newcomer.balance, 0, "every wei went to stake, none to gas");
        assertEq(source.stakeOf(newcomer), 5 ether);
        sponsor.sync(newcomer);
        _nextEpoch();
        (uint256 left,,) = sponsor.available(newcomer);
        assertEq(left, ALLOWANCE, "now on a stake-earned allowance");
    }
}
