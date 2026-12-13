// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

import {IStakeSource} from "../IStakeSource.sol";

/// @title DemoStaking
/// @notice A minimal bonded-stake contract for testnets and tests. It stands in for a real staking
///         contract so Hollow can be shown end to end. Not for production value.
/// @dev Stake that is unbonding stops counting at once and can be withdrawn only after
///      `unbondingSeconds`, which is the property `IStakeSource` asks for.
contract DemoStaking is IStakeSource {
    struct Unbonding {
        uint128 amount;
        uint64 readyAt;
    }

    uint64 public immutable unbondingSeconds;

    mapping(address => uint256) public bonded;
    mapping(address => Unbonding) public unbonding;

    event Delegated(address indexed account, uint256 amount, uint256 bonded);
    event UndelegateRequested(address indexed account, uint256 amount, uint256 readyAt);
    event Withdrawn(address indexed account, uint256 amount);

    error ZeroAmount();
    error InsufficientStake();
    error NotReady();
    error TransferFailed();

    constructor(uint64 unbondingSeconds_) {
        unbondingSeconds = unbondingSeconds_;
    }

    function delegate() external payable {
        if (msg.value == 0) revert ZeroAmount();
        bonded[msg.sender] += msg.value;
        emit Delegated(msg.sender, msg.value, bonded[msg.sender]);
    }

    function requestUndelegate(uint256 amount) external {
        if (amount == 0) revert ZeroAmount();
        if (amount > bonded[msg.sender]) revert InsufficientStake();
        bonded[msg.sender] -= amount;
        Unbonding memory u = unbonding[msg.sender];
        u.amount += uint128(amount);
        u.readyAt = uint64(block.timestamp) + unbondingSeconds;
        unbonding[msg.sender] = u;
        emit UndelegateRequested(msg.sender, amount, u.readyAt);
    }

    function withdraw() external {
        Unbonding memory u = unbonding[msg.sender];
        if (u.amount == 0) revert ZeroAmount();
        if (block.timestamp < u.readyAt) revert NotReady();
        delete unbonding[msg.sender];
        (bool ok,) = msg.sender.call{value: u.amount}("");
        if (!ok) revert TransferFailed();
        emit Withdrawn(msg.sender, u.amount);
    }

    /// @inheritdoc IStakeSource
    function stakeOf(address account) external view returns (uint256) {
        return bonded[account];
    }
}
