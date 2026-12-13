// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

/// @notice Test double for the Pharos staking system contract. It keeps the behaviour the adapter
///         relies on, as observed on mainnet: a delegation appears in `getUserValidators` at once,
///         and `undelegate` removes the pool from the list at once while the funds wait out a
///         withdrawal window.
contract MockPharosStaking {
    struct Withdrawal {
        uint256 amount;
        uint256 unlockEpoch;
    }

    uint256 public epoch = 1;
    uint256 public immutable withdrawWindow;

    mapping(address => bytes32[]) internal _pools;
    mapping(address => mapping(bytes32 => uint256)) internal _stake;
    mapping(address => mapping(bytes32 => uint256)) internal _reward;
    mapping(address => mapping(bytes32 => Withdrawal)) internal _withdrawal;

    error ZeroAmount();
    error NothingStaked();
    error NotUnlocked();

    constructor(uint256 withdrawWindow_) {
        withdrawWindow = withdrawWindow_;
    }

    function delegate(bytes32 poolId) external payable {
        if (msg.value == 0) revert ZeroAmount();
        if (_stake[msg.sender][poolId] == 0) _pools[msg.sender].push(poolId);
        _stake[msg.sender][poolId] += msg.value;
    }

    function undelegate(bytes32 poolId) external returns (uint256 amount, uint256 unlockEpoch) {
        amount = _stake[msg.sender][poolId];
        if (amount == 0) revert NothingStaked();
        _stake[msg.sender][poolId] = 0;
        bytes32[] storage list = _pools[msg.sender];
        for (uint256 i = 0; i < list.length; ++i) {
            if (list[i] == poolId) {
                list[i] = list[list.length - 1];
                list.pop();
                break;
            }
        }
        unlockEpoch = epoch + withdrawWindow;
        _withdrawal[msg.sender][poolId] = Withdrawal(amount, unlockEpoch);
    }

    function claimStake(bytes32 poolId) external {
        Withdrawal memory w = _withdrawal[msg.sender][poolId];
        if (w.amount == 0) revert NothingStaked();
        if (epoch < w.unlockEpoch) revert NotUnlocked();
        delete _withdrawal[msg.sender][poolId];
        (bool ok,) = msg.sender.call{value: w.amount}("");
        require(ok, "transfer failed");
    }

    function getUserValidators(address user)
        external
        view
        returns (bytes32[] memory poolIds, uint256[] memory stakes, uint256[] memory rewards)
    {
        poolIds = _pools[user];
        stakes = new uint256[](poolIds.length);
        rewards = new uint256[](poolIds.length);
        for (uint256 i = 0; i < poolIds.length; ++i) {
            stakes[i] = _stake[user][poolIds[i]];
            rewards[i] = _reward[user][poolIds[i]];
        }
    }

    // Test helpers.
    function setReward(address user, bytes32 poolId, uint256 amount) external {
        _reward[user][poolId] = amount;
    }

    function advanceEpochs(uint256 n) external {
        epoch += n;
    }
}
