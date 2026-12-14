// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.24;

import {TestUSDC} from "./TestUSDC.sol";

/// @title ForestSwap
/// @notice A gasless swap demo for Pharos Atlantic testnet. One pool holds test USDC and the
///         native token and prices trades with the constant-product rule: the product of the two
///         reserves never goes down.
///
///         A user only ever calls this one contract, so it is the only address a sponsor has to
///         allowlist:
///           - `drip()` gives the caller test USDC;
///           - `swapUsdcForNative(...)` carries a permit signature, so no separate `approve`
///             transaction is needed.
///         Sent as Pharos sponsored transactions (type 0x53), both work from a wallet that cannot
///         pay for gas.
///
/// @dev Testnet demo. Written from scratch with no external dependencies. Not audited. The owner
///      can pause the pool and remove its liquidity. Test USDC has no value.
///
///      The sponsor this is built for pays for every sender, so the limits live here: a lifetime
///      drip cap per address, a cap on each swap, no loops, and a pause switch.
contract ForestSwap {
    // ------------------------------------------------------------------
    // Constants
    // ------------------------------------------------------------------

    /// @notice Test USDC given by one `drip()` (100 tUSDC).
    uint256 public constant DRIP_AMOUNT = 100e6;
    /// @notice How many times one address can call `drip()`, ever.
    uint8 public constant MAX_DRIPS_PER_ADDRESS = 3;
    /// @notice The most test USDC one swap can sell (300 tUSDC, the lifetime drip of one address).
    uint256 public constant MAX_USDC_IN = 300e6;
    /// @notice Swap fee in basis points. It stays in the pool.
    uint256 public constant FEE_BPS = 30;

    uint256 private constant BPS = 10_000;
    uint8 private constant OPEN = 1;
    uint8 private constant ENTERED = 2;
    uint8 private constant PAUSED = 3;

    // ------------------------------------------------------------------
    // Storage
    // ------------------------------------------------------------------

    TestUSDC public immutable usdc;
    address public immutable owner;

    // One slot: both reserves and the pool state. A swap reads and writes this slot only.
    // Reserves are the pool's own accounts. Tokens or native coin pushed at the contract outside
    // these functions are not counted and cannot move the price.
    uint120 private _reserveUsdc;
    uint120 private _reserveNative;
    uint8 private _state;

    /// @notice How many drips each address has taken.
    mapping(address account => uint8) public dripsTaken;

    // ------------------------------------------------------------------
    // Events and errors
    // ------------------------------------------------------------------

    event Dripped(address indexed account, uint256 amount, uint8 dripsTaken);
    /// @param usdcIn True when test USDC was sold for native, false for the other direction.
    event Swapped(
        address indexed trader, bool usdcIn, uint256 amountIn, uint256 amountOut, uint256 reserveUsdc, uint256 reserveNative
    );
    event LiquidityAdded(uint256 usdcAmount, uint256 nativeAmount);
    event LiquidityRemoved(uint256 usdcAmount, uint256 nativeAmount);
    event PausedSet(bool paused);

    error NotOwner();
    error PoolPaused();
    error Reentrancy();
    error DripLimitReached();
    error Expired();
    error BadAmount();
    error NoLiquidity();
    error SlippageExceeded(uint256 amountOut, uint256 minAmountOut);
    error TransferFailed();
    error NativeSendFailed();

    // ------------------------------------------------------------------
    // Modifiers
    // ------------------------------------------------------------------

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    /// @dev Blocks re-entry and, with `whenOpen`, use while paused. The flag shares the reserves'
    ///      storage slot, so it adds no cold storage access to a swap.
    modifier guarded(bool whenOpen) {
        uint8 state = _state;
        if (state == ENTERED) revert Reentrancy();
        if (whenOpen && state == PAUSED) revert PoolPaused();
        _state = ENTERED;
        _;
        _state = state;
    }

    constructor(TestUSDC usdc_) {
        usdc = usdc_;
        owner = msg.sender;
        _state = OPEN;
    }

    // ------------------------------------------------------------------
    // User functions
    // ------------------------------------------------------------------

    /// @notice Gives the caller `DRIP_AMOUNT` of test USDC, up to `MAX_DRIPS_PER_ADDRESS` times.
    function drip() external {
        if (_state == PAUSED) revert PoolPaused();
        uint8 taken = dripsTaken[msg.sender];
        if (taken >= MAX_DRIPS_PER_ADDRESS) revert DripLimitReached();
        unchecked {
            taken += 1;
        }
        dripsTaken[msg.sender] = taken;
        usdc.mint(msg.sender, DRIP_AMOUNT);
        emit Dripped(msg.sender, DRIP_AMOUNT, taken);
    }

    /// @notice Sells `usdcIn` test USDC for the native token and sends it to the caller.
    /// @param usdcIn Amount of test USDC to sell, in its 6-decimal units.
    /// @param minNativeOut The least native token the caller will accept. The call reverts below it.
    /// @param deadline Unix time after which the call reverts. Also the permit's deadline.
    /// @param v,r,s The caller's EIP-2612 permit for this contract to take exactly `usdcIn`.
    /// @dev If the permit cannot be applied (for example somebody already submitted it), the swap
    ///      still goes ahead when the allowance is there, and reverts when it is not.
    function swapUsdcForNative(uint256 usdcIn, uint256 minNativeOut, uint256 deadline, uint8 v, bytes32 r, bytes32 s)
        external
        guarded(true)
        returns (uint256 nativeOut)
    {
        if (block.timestamp > deadline) revert Expired();
        if (usdcIn == 0 || usdcIn > MAX_USDC_IN) revert BadAmount();

        uint256 reserveUsdc = _reserveUsdc;
        uint256 reserveNative = _reserveNative;
        nativeOut = _amountOut(usdcIn, reserveUsdc, reserveNative);
        if (nativeOut == 0 || nativeOut < minNativeOut) revert SlippageExceeded(nativeOut, minNativeOut);

        try usdc.permit(msg.sender, address(this), usdcIn, deadline, v, r, s) {} catch {}
        if (!usdc.transferFrom(msg.sender, address(this), usdcIn)) revert TransferFailed();

        reserveUsdc += usdcIn;
        reserveNative -= nativeOut;
        _reserveUsdc = _toUint120(reserveUsdc);
        _reserveNative = uint120(reserveNative);
        emit Swapped(msg.sender, true, usdcIn, nativeOut, reserveUsdc, reserveNative);

        (bool sent,) = msg.sender.call{value: nativeOut}("");
        if (!sent) revert NativeSendFailed();
    }

    /// @notice Sells the native token sent with the call for test USDC.
    function swapNativeForUsdc(uint256 minUsdcOut, uint256 deadline)
        external
        payable
        guarded(true)
        returns (uint256 usdcOut)
    {
        if (block.timestamp > deadline) revert Expired();
        if (msg.value == 0) revert BadAmount();

        uint256 reserveUsdc = _reserveUsdc;
        uint256 reserveNative = _reserveNative;
        usdcOut = _amountOut(msg.value, reserveNative, reserveUsdc);
        if (usdcOut == 0 || usdcOut < minUsdcOut) revert SlippageExceeded(usdcOut, minUsdcOut);

        reserveNative += msg.value;
        reserveUsdc -= usdcOut;
        _reserveNative = _toUint120(reserveNative);
        _reserveUsdc = uint120(reserveUsdc);
        emit Swapped(msg.sender, false, msg.value, usdcOut, reserveUsdc, reserveNative);

        if (!usdc.transfer(msg.sender, usdcOut)) revert TransferFailed();
    }

    // ------------------------------------------------------------------
    // Views
    // ------------------------------------------------------------------

    function reserves() external view returns (uint256 reserveUsdc, uint256 reserveNative) {
        return (_reserveUsdc, _reserveNative);
    }

    function paused() external view returns (bool) {
        return _state == PAUSED;
    }

    /// @notice Native token a sale of `usdcIn` test USDC would return right now.
    function quoteUsdcForNative(uint256 usdcIn) external view returns (uint256) {
        return _amountOut(usdcIn, _reserveUsdc, _reserveNative);
    }

    /// @notice Test USDC a sale of `nativeIn` native token would return right now.
    function quoteNativeForUsdc(uint256 nativeIn) external view returns (uint256) {
        return _amountOut(nativeIn, _reserveNative, _reserveUsdc);
    }

    function dripsLeft(address account) external view returns (uint8) {
        return MAX_DRIPS_PER_ADDRESS - dripsTaken[account];
    }

    // ------------------------------------------------------------------
    // Owner functions
    // ------------------------------------------------------------------

    /// @notice Adds liquidity: the native token sent with the call, and `usdcAmount` of freshly
    ///         minted test USDC. The first call sets the price.
    function seed(uint256 usdcAmount) external payable onlyOwner guarded(false) {
        if (usdcAmount == 0 || msg.value == 0) revert BadAmount();
        _reserveUsdc = _toUint120(uint256(_reserveUsdc) + usdcAmount);
        _reserveNative = _toUint120(uint256(_reserveNative) + msg.value);
        usdc.mint(address(this), usdcAmount);
        emit LiquidityAdded(usdcAmount, msg.value);
    }

    /// @notice Removes `bps` basis points of both reserves. The native token goes to the owner and
    ///         the test USDC is burned.
    function removeLiquidity(uint256 bps) external onlyOwner guarded(false) {
        if (bps == 0 || bps > BPS) revert BadAmount();
        uint256 usdcAmount = (uint256(_reserveUsdc) * bps) / BPS;
        uint256 nativeAmount = (uint256(_reserveNative) * bps) / BPS;
        _reserveUsdc -= uint120(usdcAmount);
        _reserveNative -= uint120(nativeAmount);
        usdc.burn(usdcAmount);
        emit LiquidityRemoved(usdcAmount, nativeAmount);
        (bool sent,) = owner.call{value: nativeAmount}("");
        if (!sent) revert NativeSendFailed();
    }

    function setPaused(bool paused_) external onlyOwner {
        if (_state == ENTERED) revert Reentrancy();
        _state = paused_ ? PAUSED : OPEN;
        emit PausedSet(paused_);
    }

    // ------------------------------------------------------------------
    // Internals
    // ------------------------------------------------------------------

    /// @dev Constant product with the fee taken from the input:
    ///        (reserveIn + inAfterFee) * (reserveOut - out) >= reserveIn * reserveOut
    ///      Solving for the largest whole `out` gives the line below. Division rounds down, so the
    ///      pool keeps the remainder and the product of the reserves never decreases.
    function _amountOut(uint256 amountIn, uint256 reserveIn, uint256 reserveOut) private pure returns (uint256) {
        if (reserveIn == 0 || reserveOut == 0) revert NoLiquidity();
        uint256 inAfterFee = amountIn * (BPS - FEE_BPS);
        return (inAfterFee * reserveOut) / (reserveIn * BPS + inAfterFee);
    }

    function _toUint120(uint256 value) private pure returns (uint120) {
        if (value > type(uint120).max) revert BadAmount();
        return uint120(value);
    }
}
