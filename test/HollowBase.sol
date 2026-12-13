// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

import {Test, Vm} from "forge-std/Test.sol";
import {ISponsor} from "../contracts/ISponsor.sol";
import {HollowSponsor} from "../contracts/HollowSponsor.sol";
import {DemoStaking} from "../contracts/demo/DemoStaking.sol";
import {DemoApp} from "../contracts/demo/DemoApp.sol";
import {MockRegistry} from "./mocks/MockRegistry.sol";

/// @notice Shared fixture plus `_send`, a model of how an Atlantic node runs a type 0x53
///         transaction whose payer is a contract:
///           1. call `willPay(ctx)` as the sender;
///           2. unless it returns canonical `true`, roll the whole frame back and skip the body;
///           3. otherwise keep its writes and logs, then run the body as the sender. A body revert
///              rolls back the body only.
abstract contract HollowBase is Test {
    uint32 internal constant EPOCH = 600;
    uint24 internal constant TTL = 3;
    uint32 internal constant GAS_CAP = 300_000;
    uint64 internal constant GAS = 100_000;
    uint256 internal constant FEE = 10 gwei;
    uint256 internal constant RESERVE = uint256(GAS) * FEE; // 0.001 ether

    uint128 internal constant TIER1_STAKE = 1 ether;
    uint64 internal constant TIER1_ALLOWANCE = 0.002 ether; // two calls per epoch
    uint128 internal constant TIER2_STAKE = 100 ether;
    uint64 internal constant TIER2_ALLOWANCE = 0.01 ether; // ten calls per epoch

    uint256 internal constant PASSES_SLOT = 5;
    uint256 internal constant BUCKETS_SLOT = 7;

    HollowSponsor internal sponsor;
    DemoStaking internal staking;
    DemoApp internal app;
    MockRegistry internal registry;

    address internal operator = makeAddr("operator");
    uint256 internal signerKey = 0xA11CE;
    address internal signer;

    address internal A = makeAddr("A");
    address internal B = makeAddr("B");
    address internal C = makeAddr("C");

    struct Outcome {
        bool approved;
        bool bodyOk;
        Vm.Log[] logs;
    }

    function setUp() public virtual {
        vm.warp(1_800_000_000);
        signer = vm.addr(signerKey);
        registry = new MockRegistry();
        staking = new DemoStaking(1 days);
        app = new DemoApp();
        sponsor = _deploy(0);
    }

    function _deploy(uint128 bucketCapWei) internal returns (HollowSponsor s) {
        s = new HollowSponsor(address(registry), address(staking), operator, EPOCH, TTL, bucketCapWei);
        s.setRule(address(app), DemoApp.run.selector, true, false, GAS_CAP);
        s.setRule(address(staking), DemoStaking.delegate.selector, true, true, GAS_CAP);

        uint128[] memory minStake = new uint128[](2);
        uint64[] memory perEpoch = new uint64[](2);
        (minStake[0], perEpoch[0]) = (TIER1_STAKE, TIER1_ALLOWANCE);
        (minStake[1], perEpoch[1]) = (TIER2_STAKE, TIER2_ALLOWANCE);
        s.setTiers(minStake, perEpoch);
        s.setVoucherSigner(signer);
        s.setPaused(false);
    }

    receive() external payable {}

    // ------------------------------------------------------------------
    // Builders
    // ------------------------------------------------------------------

    function _ctx(address sender, address to, uint256 value, bytes memory data, uint64 gasLimit, uint256 maxFee, bytes memory payerData)
        internal
        view
        returns (ISponsor.PaymentContext memory ctx)
    {
        ISponsor.Call[] memory calls = new ISponsor.Call[](1);
        calls[0] = ISponsor.Call(to, value, data);
        ctx = ISponsor.PaymentContext({
            chainId: block.chainid,
            sender: sender,
            nonce: vm.getNonce(sender),
            gasLimit: gasLimit,
            maxFeePerGas: maxFee,
            effectivePriorityFeePerGas: 0,
            calls: calls,
            payerData: payerData
        });
    }

    function _run(address sender) internal view returns (ISponsor.PaymentContext memory) {
        return _ctx(sender, address(app), 0, abi.encodeCall(DemoApp.run, (1)), GAS, FEE, "");
    }

    function _voucher(address sender, uint64 bonusWei, uint24 validUntilEpoch) internal view returns (bytes memory) {
        return _voucherSignedBy(signerKey, sender, bonusWei, validUntilEpoch);
    }

    function _voucherSignedBy(uint256 key, address sender, uint64 bonusWei, uint24 validUntilEpoch)
        internal
        view
        returns (bytes memory)
    {
        bytes32 digest = sponsor.voucherDigest(sender, bonusWei, validUntilEpoch);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encode(bonusWei, validUntilEpoch, v, r, s);
    }

    // ------------------------------------------------------------------
    // Actions
    // ------------------------------------------------------------------

    function _nextEpoch() internal {
        vm.warp(block.timestamp + EPOCH);
        sponsor.poke();
    }

    function _stake(address account, uint256 amount) internal {
        vm.deal(account, account.balance + amount);
        vm.prank(account);
        staking.delegate{value: amount}();
    }

    /// @dev Stake, sync, and move to the epoch in which the allowance is live.
    function _stakeAndActivate(address account, uint256 amount) internal {
        _stake(account, amount);
        sponsor.sync(account);
        _nextEpoch();
    }

    function _decision(ISponsor.PaymentContext memory ctx) internal view returns (HollowSponsor.Decision d) {
        (d,,,) = sponsor.preview(ctx);
    }

    function _assertDecision(ISponsor.PaymentContext memory ctx, HollowSponsor.Decision expected) internal view {
        assertEq(uint8(_decision(ctx)), uint8(expected), "decision");
    }

    /// @dev Model of node execution for a 0x53 transaction with a contract payer.
    function _send(ISponsor.PaymentContext memory ctx) internal returns (Outcome memory o) {
        address sender = ctx.sender;
        uint256 snapshot = vm.snapshotState();
        vm.recordLogs();

        vm.prank(sender, sender);
        (bool ok, bytes memory ret) = address(sponsor).call(abi.encodeCall(ISponsor.willPay, (ctx)));
        o.approved = ok && ret.length == 32 && uint256(bytes32(ret)) == 1;

        if (!o.approved) {
            vm.getRecordedLogs();
            vm.revertToState(snapshot);
            return o;
        }

        ISponsor.Call memory c = ctx.calls[0];
        vm.prank(sender, sender);
        (o.bodyOk,) = c.to.call{value: c.value, gas: ctx.gasLimit}(c.data);
        o.logs = vm.getRecordedLogs();
        vm.setNonce(sender, vm.getNonce(sender) + 1);
    }

    function _passSlot(address account) internal pure returns (bytes32) {
        return keccak256(abi.encode(account, PASSES_SLOT));
    }

    function _unique(bytes32[] memory slots) internal pure returns (bytes32[] memory out) {
        bytes32[] memory tmp = new bytes32[](slots.length);
        uint256 n;
        for (uint256 i = 0; i < slots.length; ++i) {
            bool seen;
            for (uint256 j = 0; j < n; ++j) {
                if (tmp[j] == slots[i]) {
                    seen = true;
                    break;
                }
            }
            if (!seen) tmp[n++] = slots[i];
        }
        out = new bytes32[](n);
        for (uint256 i = 0; i < n; ++i) {
            out[i] = tmp[i];
        }
    }
}
