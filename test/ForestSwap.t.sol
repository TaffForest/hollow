// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {TestUSDC} from "../contracts/swap/TestUSDC.sol";
import {ForestSwap} from "../contracts/swap/ForestSwap.sol";

/// A contract trader that tries to re-enter the pool when it is paid.
contract ReentrantTrader {
    ForestSwap public immutable pool;
    TestUSDC public immutable usdc;
    uint8 public mode; // 0 off, 1 swapNativeForUsdc, 2 swapUsdcForNative, 3 let the failure bubble up
    bool public attempted;
    bytes4 public innerError;

    constructor(ForestSwap pool_) {
        pool = pool_;
        usdc = pool_.usdc();
    }

    function setMode(uint8 mode_) external {
        mode = mode_;
    }

    function prepare() external {
        pool.drip();
        pool.drip();
        usdc.approve(address(pool), type(uint256).max);
    }

    function sell(uint256 usdcIn) external returns (uint256) {
        return pool.swapUsdcForNative(usdcIn, 0, block.timestamp, 0, bytes32(0), bytes32(0));
    }

    receive() external payable {
        if (mode == 0) return;
        attempted = true;
        if (mode == 3) {
            pool.swapNativeForUsdc{value: msg.value}(0, block.timestamp);
            return;
        }
        if (mode == 1) {
            try pool.swapNativeForUsdc{value: msg.value}(0, block.timestamp) {}
            catch (bytes memory err) {
                innerError = bytes4(err);
            }
        } else {
            try pool.swapUsdcForNative(1e6, 0, block.timestamp, 0, bytes32(0), bytes32(0)) {}
            catch (bytes memory err) {
                innerError = bytes4(err);
            }
        }
    }
}

/// An owner that cannot receive the native token.
contract RejectingOwner {
    function deployPool(TestUSDC usdc) external returns (ForestSwap) {
        return new ForestSwap(usdc);
    }

    function seed(ForestSwap pool, uint256 usdcAmount) external payable {
        pool.seed{value: msg.value}(usdcAmount);
    }

    function remove(ForestSwap pool, uint256 bps) external {
        pool.removeLiquidity(bps);
    }
}

contract ForestSwapTest is Test {
    TestUSDC internal usdc;
    ForestSwap internal pool;

    address internal owner = makeAddr("owner");
    uint256 internal constant ALICE_KEY = 0xA11CE;
    uint256 internal constant BOB_KEY = 0xB0B;
    address internal alice;
    address internal bob;

    uint256 internal constant SEED_USDC = 2_000e6;
    uint256 internal constant SEED_NATIVE = 0.02 ether;

    event Dripped(address indexed account, uint256 amount, uint8 dripsTaken);
    event Swapped(
        address indexed trader, bool usdcIn, uint256 amountIn, uint256 amountOut, uint256 reserveUsdc, uint256 reserveNative
    );

    function setUp() public {
        alice = vm.addr(ALICE_KEY);
        bob = vm.addr(BOB_KEY);
        vm.deal(owner, 10 ether);
        vm.startPrank(owner);
        usdc = new TestUSDC();
        pool = new ForestSwap(usdc);
        usdc.setMinter(address(pool));
        pool.seed{value: SEED_NATIVE}(SEED_USDC);
        vm.stopPrank();
    }

    // ------------------------------------------------------------------
    // Helpers
    // ------------------------------------------------------------------

    function _permitDigest(address holder, address spender, uint256 value, uint256 nonce, uint256 deadline)
        internal
        view
        returns (bytes32)
    {
        bytes32 structHash = keccak256(abi.encode(usdc.PERMIT_TYPEHASH(), holder, spender, value, nonce, deadline));
        return keccak256(abi.encodePacked("\x19\x01", usdc.DOMAIN_SEPARATOR(), structHash));
    }

    function _signPermit(uint256 key, address spender, uint256 value, uint256 deadline)
        internal
        view
        returns (uint8 v, bytes32 r, bytes32 s)
    {
        address holder = vm.addr(key);
        return vm.sign(key, _permitDigest(holder, spender, value, usdc.nonces(holder), deadline));
    }

    function _drip(address who) internal {
        vm.prank(who);
        pool.drip();
    }

    function _swap(uint256 key, uint256 usdcIn, uint256 minOut) internal returns (uint256) {
        uint256 deadline = block.timestamp + 600;
        (uint8 v, bytes32 r, bytes32 s) = _signPermit(key, address(pool), usdcIn, deadline);
        vm.prank(vm.addr(key));
        return pool.swapUsdcForNative(usdcIn, minOut, deadline, v, r, s);
    }

    function _k() internal view returns (uint256) {
        (uint256 u, uint256 n) = pool.reserves();
        return u * n;
    }

    /// The pricing rule written out independently of the contract, for comparison.
    function _expectedOut(uint256 amountIn, uint256 reserveIn, uint256 reserveOut) internal pure returns (uint256) {
        uint256 inAfterFee = amountIn * 9970;
        return (inAfterFee * reserveOut) / (reserveIn * 10_000 + inAfterFee);
    }

    // ------------------------------------------------------------------
    // TestUSDC
    // ------------------------------------------------------------------

    function test_token_metadata() public view {
        assertEq(usdc.name(), "Forest Test USDC");
        assertEq(usdc.symbol(), "tUSDC");
        assertEq(usdc.decimals(), 6);
        assertEq(usdc.minter(), address(pool));
        assertEq(usdc.deployer(), owner);
        assertEq(usdc.totalSupply(), SEED_USDC);
    }

    function test_token_onlyMinterCanMint() public {
        vm.prank(owner);
        vm.expectRevert(TestUSDC.NotMinter.selector);
        usdc.mint(owner, 1e6);
    }

    function test_token_minterIsSetOnceByDeployer() public {
        TestUSDC fresh = new TestUSDC();
        vm.prank(alice);
        vm.expectRevert(TestUSDC.NotDeployer.selector);
        fresh.setMinter(alice);

        vm.expectRevert(TestUSDC.ZeroAddress.selector);
        fresh.setMinter(address(0));

        fresh.setMinter(alice);
        vm.expectRevert(TestUSDC.MinterAlreadySet.selector);
        fresh.setMinter(bob);
        assertEq(fresh.minter(), alice);
    }

    function test_token_transferAndAllowance() public {
        _drip(alice);
        vm.prank(alice);
        usdc.transfer(bob, 40e6);
        assertEq(usdc.balanceOf(bob), 40e6);

        vm.prank(alice);
        usdc.approve(bob, 10e6);
        vm.prank(bob);
        usdc.transferFrom(alice, bob, 4e6);
        assertEq(usdc.allowance(alice, bob), 6e6);

        vm.prank(bob);
        vm.expectRevert(TestUSDC.InsufficientAllowance.selector);
        usdc.transferFrom(alice, bob, 7e6);

        vm.prank(alice);
        vm.expectRevert(TestUSDC.InsufficientBalance.selector);
        usdc.transfer(bob, 1_000e6);

        vm.prank(alice);
        vm.expectRevert(TestUSDC.ZeroAddress.selector);
        usdc.transfer(address(0), 1);
    }

    function test_token_unlimitedAllowanceIsNotSpent() public {
        _drip(alice);
        vm.prank(alice);
        usdc.approve(bob, type(uint256).max);
        vm.prank(bob);
        usdc.transferFrom(alice, bob, 5e6);
        assertEq(usdc.allowance(alice, bob), type(uint256).max);
    }

    function test_token_burn() public {
        _drip(alice);
        uint256 supply = usdc.totalSupply();
        vm.prank(alice);
        usdc.burn(30e6);
        assertEq(usdc.balanceOf(alice), 70e6);
        assertEq(usdc.totalSupply(), supply - 30e6);

        vm.prank(alice);
        vm.expectRevert(TestUSDC.InsufficientBalance.selector);
        usdc.burn(71e6);
    }

    function test_permit_setsAllowanceAndAdvancesNonce() public {
        uint256 deadline = block.timestamp + 60;
        (uint8 v, bytes32 r, bytes32 s) = _signPermit(ALICE_KEY, bob, 25e6, deadline);
        // Anyone can submit a permit; it acts for the signer only.
        usdc.permit(alice, bob, 25e6, deadline, v, r, s);
        assertEq(usdc.allowance(alice, bob), 25e6);
        assertEq(usdc.nonces(alice), 1);
    }

    function test_permit_cannotBeReplayed() public {
        uint256 deadline = block.timestamp + 60;
        (uint8 v, bytes32 r, bytes32 s) = _signPermit(ALICE_KEY, bob, 25e6, deadline);
        usdc.permit(alice, bob, 25e6, deadline, v, r, s);
        vm.expectRevert(TestUSDC.InvalidSignature.selector);
        usdc.permit(alice, bob, 25e6, deadline, v, r, s);
    }

    function test_permit_rejectsWrongSignerValueAndSpender() public {
        uint256 deadline = block.timestamp + 60;
        (uint8 v, bytes32 r, bytes32 s) = _signPermit(BOB_KEY, bob, 25e6, deadline);
        // Bob's signature presented as Alice's.
        vm.expectRevert(TestUSDC.InvalidSignature.selector);
        usdc.permit(alice, bob, 25e6, deadline, v, r, s);

        (v, r, s) = _signPermit(ALICE_KEY, bob, 25e6, deadline);
        vm.expectRevert(TestUSDC.InvalidSignature.selector);
        usdc.permit(alice, bob, 26e6, deadline, v, r, s);
        vm.expectRevert(TestUSDC.InvalidSignature.selector);
        usdc.permit(alice, address(pool), 25e6, deadline, v, r, s);
    }

    function test_permit_rejectsExpired() public {
        uint256 deadline = block.timestamp + 60;
        (uint8 v, bytes32 r, bytes32 s) = _signPermit(ALICE_KEY, bob, 25e6, deadline);
        vm.warp(deadline + 1);
        vm.expectRevert(TestUSDC.PermitExpired.selector);
        usdc.permit(alice, bob, 25e6, deadline, v, r, s);
    }

    function test_permit_rejectsMalleableAndMalformedSignatures() public {
        uint256 deadline = block.timestamp + 60;
        (uint8 v, bytes32 r, bytes32 s) = _signPermit(ALICE_KEY, bob, 25e6, deadline);
        uint256 n = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141;
        bytes32 flippedS = bytes32(n - uint256(s));
        uint8 flippedV = v == 27 ? 28 : 27;
        vm.expectRevert(TestUSDC.InvalidSignature.selector);
        usdc.permit(alice, bob, 25e6, deadline, flippedV, r, flippedS);
        vm.expectRevert(TestUSDC.InvalidSignature.selector);
        usdc.permit(alice, bob, 25e6, deadline, 0, r, s);
        // A zero signature recovers address(0); it must not act for the zero address either.
        vm.expectRevert(TestUSDC.InvalidSignature.selector);
        usdc.permit(address(0), bob, 25e6, deadline, 27, bytes32(0), bytes32(0));
    }

    function test_permit_domainSeparatorFollowsTheChain() public {
        bytes32 before = usdc.DOMAIN_SEPARATOR();
        vm.chainId(1);
        assertTrue(usdc.DOMAIN_SEPARATOR() != before);
    }

    // ------------------------------------------------------------------
    // Drip
    // ------------------------------------------------------------------

    function test_drip_givesTestUsdc() public {
        vm.expectEmit(true, false, false, true, address(pool));
        emit Dripped(alice, 100e6, 1);
        _drip(alice);
        assertEq(usdc.balanceOf(alice), 100e6);
        assertEq(pool.dripsTaken(alice), 1);
        assertEq(pool.dripsLeft(alice), 2);
    }

    function test_drip_isLimitedPerAddress() public {
        _drip(alice);
        _drip(alice);
        _drip(alice);
        assertEq(usdc.balanceOf(alice), 300e6);
        assertEq(pool.dripsLeft(alice), 0);

        vm.prank(alice);
        vm.expectRevert(ForestSwap.DripLimitReached.selector);
        pool.drip();

        // One address reaching its limit does not affect another.
        _drip(bob);
        assertEq(usdc.balanceOf(bob), 100e6);
    }

    function test_drip_doesNotTouchReserves() public {
        uint256 k = _k();
        _drip(alice);
        assertEq(_k(), k);
    }

    // ------------------------------------------------------------------
    // Pricing
    // ------------------------------------------------------------------

    function test_quote_matchesWorkedExample() public view {
        // 10 tUSDC into a 2000 tUSDC / 0.02 native pool with a 0.3% fee:
        //   inAfterFee = 10e6 * 9970
        //   out = inAfterFee * 0.02e18 / (2000e6 * 10000 + inAfterFee) = 99_205_460_778_021 wei
        assertEq(pool.quoteUsdcForNative(10e6), 99_205_460_778_021);
        assertEq(pool.quoteUsdcForNative(10e6), _expectedOut(10e6, SEED_USDC, SEED_NATIVE));
        assertEq(pool.quoteNativeForUsdc(0.001 ether), _expectedOut(0.001 ether, SEED_NATIVE, SEED_USDC));
    }

    function test_quote_feeMakesOutputLowerThanFeeless() public view {
        uint256 feeless = (uint256(10e6) * SEED_NATIVE) / (SEED_USDC + 10e6);
        assertLt(pool.quoteUsdcForNative(10e6), feeless);
    }

    function test_quote_revertsWithoutLiquidity() public {
        TestUSDC t = new TestUSDC();
        ForestSwap empty = new ForestSwap(t);
        vm.expectRevert(ForestSwap.NoLiquidity.selector);
        empty.quoteUsdcForNative(1e6);
    }

    // ------------------------------------------------------------------
    // Swap: test USDC for native
    // ------------------------------------------------------------------

    function test_swap_worksFromAWalletWithNoNativeAndNoApproveTransaction() public {
        _drip(alice);
        assertEq(alice.balance, 0);
        assertEq(usdc.allowance(alice, address(pool)), 0);

        uint256 expected = pool.quoteUsdcForNative(10e6);
        vm.expectEmit(true, false, false, true, address(pool));
        emit Swapped(alice, true, 10e6, expected, SEED_USDC + 10e6, SEED_NATIVE - expected);
        uint256 out = _swap(ALICE_KEY, 10e6, expected);

        assertEq(out, expected);
        assertEq(alice.balance, expected);
        assertEq(usdc.balanceOf(alice), 90e6);
        assertEq(usdc.allowance(alice, address(pool)), 0);
        (uint256 rU, uint256 rN) = pool.reserves();
        assertEq(rU, SEED_USDC + 10e6);
        assertEq(rN, SEED_NATIVE - expected);
        assertEq(address(pool).balance, rN);
        assertEq(usdc.balanceOf(address(pool)), rU);
    }

    function test_swap_revertsBelowMinimumOutput() public {
        _drip(alice);
        uint256 quoted = pool.quoteUsdcForNative(10e6);
        uint256 deadline = block.timestamp + 600;
        (uint8 v, bytes32 r, bytes32 s) = _signPermit(ALICE_KEY, address(pool), 10e6, deadline);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ForestSwap.SlippageExceeded.selector, quoted, quoted + 1));
        pool.swapUsdcForNative(10e6, quoted + 1, deadline, v, r, s);
        // Nothing moved, and the permit was not consumed.
        assertEq(usdc.balanceOf(alice), 100e6);
        assertEq(usdc.nonces(alice), 0);
    }

    function test_swap_revertsWhenPriceMovedPastTheMinimum() public {
        _drip(alice);
        _drip(bob);
        uint256 quoted = pool.quoteUsdcForNative(10e6);
        _swap(BOB_KEY, 100e6, 0); // Bob trades first and moves the price.
        uint256 deadline = block.timestamp + 600;
        (uint8 v, bytes32 r, bytes32 s) = _signPermit(ALICE_KEY, address(pool), 10e6, deadline);
        vm.prank(alice);
        vm.expectRevert(
            abi.encodeWithSelector(ForestSwap.SlippageExceeded.selector, pool.quoteUsdcForNative(10e6), quoted)
        );
        pool.swapUsdcForNative(10e6, quoted, deadline, v, r, s);
    }

    function test_swap_revertsAfterDeadline() public {
        _drip(alice);
        uint256 deadline = block.timestamp + 600;
        (uint8 v, bytes32 r, bytes32 s) = _signPermit(ALICE_KEY, address(pool), 10e6, deadline);
        vm.warp(deadline + 1);
        vm.prank(alice);
        vm.expectRevert(ForestSwap.Expired.selector);
        pool.swapUsdcForNative(10e6, 0, deadline, v, r, s);

        vm.warp(deadline); // the deadline itself is still in time
        vm.prank(alice);
        pool.swapUsdcForNative(10e6, 0, deadline, v, r, s);
    }

    function test_swap_permitCannotBeReplayed() public {
        _drip(alice);
        uint256 deadline = block.timestamp + 600;
        (uint8 v, bytes32 r, bytes32 s) = _signPermit(ALICE_KEY, address(pool), 10e6, deadline);
        vm.prank(alice);
        pool.swapUsdcForNative(10e6, 0, deadline, v, r, s);

        // The same signature again: the permit no longer applies and there is no allowance left.
        vm.prank(alice);
        vm.expectRevert(TestUSDC.InsufficientAllowance.selector);
        pool.swapUsdcForNative(10e6, 0, deadline, v, r, s);
        assertEq(usdc.balanceOf(alice), 90e6);
    }

    function test_swap_permitFromSomeoneElseIsUseless() public {
        _drip(alice);
        _drip(bob);
        uint256 deadline = block.timestamp + 600;
        (uint8 v, bytes32 r, bytes32 s) = _signPermit(ALICE_KEY, address(pool), 10e6, deadline);
        // Bob submits Alice's permit in his own swap. It cannot spend Alice's tokens or his own.
        vm.prank(bob);
        vm.expectRevert(TestUSDC.InsufficientAllowance.selector);
        pool.swapUsdcForNative(10e6, 0, deadline, v, r, s);
        assertEq(usdc.balanceOf(alice), 100e6);
        assertEq(usdc.balanceOf(bob), 100e6);
    }

    function test_swap_permitForADifferentAmountIsRejected() public {
        _drip(alice);
        uint256 deadline = block.timestamp + 600;
        (uint8 v, bytes32 r, bytes32 s) = _signPermit(ALICE_KEY, address(pool), 10e6, deadline);
        vm.prank(alice);
        vm.expectRevert(TestUSDC.InsufficientAllowance.selector);
        pool.swapUsdcForNative(50e6, 0, deadline, v, r, s);
    }

    function test_swap_stillWorksIfThePermitWasSubmittedFirstBySomeoneElse() public {
        _drip(alice);
        uint256 deadline = block.timestamp + 600;
        (uint8 v, bytes32 r, bytes32 s) = _signPermit(ALICE_KEY, address(pool), 10e6, deadline);
        vm.prank(bob);
        usdc.permit(alice, address(pool), 10e6, deadline, v, r, s);

        vm.prank(alice);
        uint256 out = pool.swapUsdcForNative(10e6, 0, deadline, v, r, s);
        assertGt(out, 0);
        assertEq(usdc.balanceOf(alice), 90e6);
    }

    function test_swap_rejectsZeroAndOversizedAmounts() public {
        _drip(alice);
        vm.startPrank(alice);
        vm.expectRevert(ForestSwap.BadAmount.selector);
        pool.swapUsdcForNative(0, 0, block.timestamp, 0, bytes32(0), bytes32(0));
        vm.expectRevert(ForestSwap.BadAmount.selector);
        pool.swapUsdcForNative(300e6 + 1, 0, block.timestamp, 0, bytes32(0), bytes32(0));
        vm.stopPrank();
    }

    function test_swap_revertsWithoutLiquidity() public {
        TestUSDC t = new TestUSDC();
        ForestSwap empty = new ForestSwap(t);
        t.setMinter(address(empty));
        vm.prank(alice);
        vm.expectRevert(ForestSwap.NoLiquidity.selector);
        empty.swapUsdcForNative(1e6, 0, block.timestamp, 0, bytes32(0), bytes32(0));
    }

    function test_swap_gasStaysUnderBudget() public {
        _drip(alice);
        uint256 deadline = block.timestamp + 600;
        (uint8 v, bytes32 r, bytes32 s) = _signPermit(ALICE_KEY, address(pool), 10e6, deadline);
        vm.prank(alice);
        uint256 before = gasleft();
        pool.swapUsdcForNative(10e6, 0, deadline, v, r, s);
        uint256 used = before - gasleft();
        assertLt(used, 120_000, "swap execution gas");

        vm.prank(bob);
        before = gasleft();
        pool.drip();
        assertLt(before - gasleft(), 90_000, "drip execution gas");
    }

    // ------------------------------------------------------------------
    // Swap: native for test USDC
    // ------------------------------------------------------------------

    function test_swapNative_buysTestUsdc() public {
        vm.deal(bob, 1 ether);
        uint256 expected = pool.quoteNativeForUsdc(0.001 ether);
        vm.prank(bob);
        uint256 out = pool.swapNativeForUsdc{value: 0.001 ether}(expected, block.timestamp);
        assertEq(out, expected);
        assertEq(usdc.balanceOf(bob), expected);
        (uint256 rU, uint256 rN) = pool.reserves();
        assertEq(rU, SEED_USDC - expected);
        assertEq(rN, SEED_NATIVE + 0.001 ether);
    }

    function test_swapNative_slippageDeadlineAndZero() public {
        vm.deal(bob, 1 ether);
        uint256 quoted = pool.quoteNativeForUsdc(0.001 ether);
        vm.startPrank(bob);
        vm.expectRevert(abi.encodeWithSelector(ForestSwap.SlippageExceeded.selector, quoted, quoted + 1));
        pool.swapNativeForUsdc{value: 0.001 ether}(quoted + 1, block.timestamp);
        vm.expectRevert(ForestSwap.Expired.selector);
        pool.swapNativeForUsdc{value: 0.001 ether}(0, block.timestamp - 1);
        vm.expectRevert(ForestSwap.BadAmount.selector);
        pool.swapNativeForUsdc{value: 0}(0, block.timestamp);
        vm.stopPrank();
    }

    // ------------------------------------------------------------------
    // Reentrancy
    // ------------------------------------------------------------------

    function test_reentrancy_nativeSwapFromReceiveIsBlocked() public {
        ReentrantTrader trader = new ReentrantTrader(pool);
        trader.prepare();
        trader.setMode(1);
        uint256 kBefore = _k();
        trader.sell(50e6);
        assertTrue(trader.attempted());
        assertEq(trader.innerError(), ForestSwap.Reentrancy.selector);
        assertGe(_k(), kBefore);
        (uint256 rU, uint256 rN) = pool.reserves();
        assertEq(rU, SEED_USDC + 50e6);
        assertEq(address(pool).balance, rN);
    }

    function test_reentrancy_usdcSwapFromReceiveIsBlocked() public {
        ReentrantTrader trader = new ReentrantTrader(pool);
        trader.prepare();
        trader.setMode(2);
        trader.sell(50e6);
        assertTrue(trader.attempted());
        assertEq(trader.innerError(), ForestSwap.Reentrancy.selector);
        assertEq(usdc.balanceOf(address(trader)), 150e6);
    }

    function test_reentrancy_unhandledFailureRevertsTheWholeSwap() public {
        ReentrantTrader trader = new ReentrantTrader(pool);
        trader.prepare();
        trader.setMode(3);
        vm.expectRevert(ForestSwap.NativeSendFailed.selector);
        trader.sell(50e6);
        assertEq(usdc.balanceOf(address(trader)), 200e6);
    }

    function test_reentrancy_poolIsUsableAfterwards() public {
        ReentrantTrader trader = new ReentrantTrader(pool);
        trader.prepare();
        trader.setMode(1);
        trader.sell(50e6);
        _drip(alice);
        assertGt(_swap(ALICE_KEY, 10e6, 0), 0);
    }

    // ------------------------------------------------------------------
    // Accounting cannot be pushed from outside
    // ------------------------------------------------------------------

    function test_plainNativeTransfersAreRejected() public {
        vm.deal(bob, 1 ether);
        vm.prank(bob);
        (bool ok,) = address(pool).call{value: 0.1 ether}("");
        assertFalse(ok);
    }

    function test_tokensSentDirectlyDoNotMoveThePrice() public {
        _drip(alice);
        uint256 quote = pool.quoteUsdcForNative(10e6);
        vm.prank(alice);
        usdc.transfer(address(pool), 50e6);
        assertEq(pool.quoteUsdcForNative(10e6), quote);
        vm.deal(address(pool), address(pool).balance + 1 ether); // forced native, as selfdestruct would
        assertEq(pool.quoteUsdcForNative(10e6), quote);
    }

    // ------------------------------------------------------------------
    // Owner functions
    // ------------------------------------------------------------------

    function test_owner_onlyOwnerCanSeedRemoveAndPause() public {
        vm.deal(alice, 1 ether);
        vm.startPrank(alice);
        vm.expectRevert(ForestSwap.NotOwner.selector);
        pool.seed{value: 1}(1);
        vm.expectRevert(ForestSwap.NotOwner.selector);
        pool.removeLiquidity(1);
        vm.expectRevert(ForestSwap.NotOwner.selector);
        pool.setPaused(true);
        vm.stopPrank();
    }

    function test_owner_seedAddsToReserves() public {
        vm.prank(owner);
        pool.seed{value: 0.01 ether}(1_000e6);
        (uint256 rU, uint256 rN) = pool.reserves();
        assertEq(rU, 3_000e6);
        assertEq(rN, 0.03 ether);
        assertEq(usdc.balanceOf(address(pool)), 3_000e6);

        vm.startPrank(owner);
        vm.expectRevert(ForestSwap.BadAmount.selector);
        pool.seed{value: 0}(1e6);
        vm.expectRevert(ForestSwap.BadAmount.selector);
        pool.seed{value: 1}(0);
        vm.stopPrank();
    }

    function test_owner_removeLiquidityIsProportional() public {
        uint256 ownerBefore = owner.balance;
        vm.prank(owner);
        pool.removeLiquidity(2_500);
        (uint256 rU, uint256 rN) = pool.reserves();
        assertEq(rU, 1_500e6);
        assertEq(rN, 0.015 ether);
        assertEq(owner.balance, ownerBefore + 0.005 ether);
        assertEq(usdc.totalSupply(), 1_500e6);

        vm.startPrank(owner);
        vm.expectRevert(ForestSwap.BadAmount.selector);
        pool.removeLiquidity(0);
        vm.expectRevert(ForestSwap.BadAmount.selector);
        pool.removeLiquidity(10_001);
        pool.removeLiquidity(10_000);
        vm.stopPrank();
        (rU, rN) = pool.reserves();
        assertEq(rU, 0);
        assertEq(rN, 0);
    }

    function test_owner_removeLiquidityRevertsIfOwnerCannotBePaid() public {
        RejectingOwner ro = new RejectingOwner();
        TestUSDC t = new TestUSDC();
        ForestSwap p = ro.deployPool(t);
        t.setMinter(address(p));
        ro.seed{value: 0.01 ether}(p, 100e6);
        vm.expectRevert(ForestSwap.NativeSendFailed.selector);
        ro.remove(p, 10_000);
    }

    function test_owner_pauseStopsDripAndSwapsButNotTheOwner() public {
        _drip(alice);
        vm.prank(owner);
        pool.setPaused(true);
        assertTrue(pool.paused());

        vm.prank(alice);
        vm.expectRevert(ForestSwap.PoolPaused.selector);
        pool.drip();
        vm.prank(alice);
        vm.expectRevert(ForestSwap.PoolPaused.selector);
        pool.swapUsdcForNative(10e6, 0, block.timestamp, 0, bytes32(0), bytes32(0));
        vm.deal(alice, 1 ether);
        vm.prank(alice);
        vm.expectRevert(ForestSwap.PoolPaused.selector);
        pool.swapNativeForUsdc{value: 1}(0, block.timestamp);

        // The owner can still add and remove liquidity, and the pool stays paused afterwards.
        vm.startPrank(owner);
        pool.seed{value: 0.001 ether}(100e6);
        pool.removeLiquidity(1_000);
        assertTrue(pool.paused());
        pool.setPaused(false);
        vm.stopPrank();
        assertFalse(pool.paused());
        assertGt(_swap(ALICE_KEY, 10e6, 0), 0);
    }

    // ------------------------------------------------------------------
    // Fuzz
    // ------------------------------------------------------------------

    /// The product of the reserves never decreases across any sequence of swaps in either
    /// direction, the pool always holds at least its reserves, and no swap empties a reserve.
    function testFuzz_invariant_productNeverDecreases(uint256[8] memory amounts, uint8 directions) public {
        address trader = makeAddr("fuzzTrader");
        vm.deal(trader, 1_000 ether);
        vm.startPrank(trader);
        pool.drip();
        pool.drip();
        pool.drip();
        usdc.approve(address(pool), type(uint256).max);

        for (uint256 i = 0; i < amounts.length; i++) {
            uint256 kBefore = _k();
            (uint256 rU, uint256 rN) = pool.reserves();
            if ((directions >> i) & 1 == 1) {
                uint256 nativeIn = bound(amounts[i], 1, 5 ether);
                if (_expectedOut(nativeIn, rN, rU) == 0) continue;
                uint256 out = pool.swapNativeForUsdc{value: nativeIn}(0, block.timestamp);
                assertLt(out, rU, "a swap never empties the USDC reserve");
            } else {
                uint256 balance = usdc.balanceOf(trader);
                if (balance == 0) continue;
                uint256 usdcIn = bound(amounts[i], 1, balance < 300e6 ? balance : 300e6);
                if (_expectedOut(usdcIn, rU, rN) == 0) continue;
                uint256 out = pool.swapUsdcForNative(usdcIn, 0, block.timestamp, 0, bytes32(0), bytes32(0));
                assertLt(out, rN, "a swap never empties the native reserve");
            }
            assertGe(_k(), kBefore, "product of reserves decreased");
            (rU, rN) = pool.reserves();
            assertGe(usdc.balanceOf(address(pool)), rU, "pool holds less test USDC than its reserve");
            assertGe(address(pool).balance, rN, "pool holds less native than its reserve");
        }
        vm.stopPrank();
    }

    /// Selling and immediately buying back never returns more than was put in.
    function testFuzz_roundTripNeverProfits(uint256 usdcIn) public {
        address trader = makeAddr("roundTripper");
        vm.startPrank(trader);
        pool.drip();
        pool.drip();
        pool.drip();
        usdc.approve(address(pool), type(uint256).max);
        usdcIn = bound(usdcIn, 1e4, 300e6);
        uint256 nativeOut = pool.swapUsdcForNative(usdcIn, 0, block.timestamp, 0, bytes32(0), bytes32(0));
        uint256 usdcBack = pool.swapNativeForUsdc{value: nativeOut}(0, block.timestamp);
        vm.stopPrank();
        assertLt(usdcBack, usdcIn);
    }

    /// The contract's quote equals the rule written out in the test, for any reserves.
    function testFuzz_quoteMatchesTheRule(uint256 usdcIn, uint96 extraNative, uint64 extraUsdc) public {
        vm.deal(owner, uint256(extraNative) + 1 ether);
        vm.prank(owner);
        pool.seed{value: uint256(extraNative) + 1}(uint256(extraUsdc) + 1);
        (uint256 rU, uint256 rN) = pool.reserves();
        usdcIn = bound(usdcIn, 0, 300e6);
        assertEq(pool.quoteUsdcForNative(usdcIn), _expectedOut(usdcIn, rU, rN));
    }
}
