// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

import {IStakeSource} from "./IStakeSource.sol";

/// @notice The one view of the Pharos staking system contract that this adapter needs.
/// @dev The staking contract lives at 0x4100000000000000000000000000000000000000 on Pharos mainnet
///      (chain 1672) and on the Atlantic testnet (chain 688689).
interface IPharosStaking {
    function getUserValidators(address user)
        external
        view
        returns (bytes32[] memory poolIds, uint256[] memory stakes, uint256[] memory rewards);
}

/**
 * @title PharosStakeSource
 * @notice Lets Hollow read real Pharos delegations: `stakeOf(account)` is the account's stake with
 *         one validator pool, as reported by the Pharos staking contract.
 *
 * What the staking contract reports, checked against Pharos mainnet on 11 Dec 2026:
 *   - `stakes[i]` is the account's delegated stake in `poolIds[i]`. For one pool, the delegators'
 *     entries added up to the pool's `totalStake` exactly.
 *   - An account that has called `undelegate` is dropped from the list at once, while its funds sit
 *     in the withdrawal window. Unbonding stake is therefore never counted here, which is what
 *     `IStakeSource` asks for.
 *   - Unclaimed rewards are reported separately and are not counted as stake.
 *
 * Hollow adds its own delay on top: an allowance earned by new stake starts with the next Hollow
 * epoch. Keep `syncTtlEpochs * epochLength` at or below the network's withdrawal window, so stake
 * cannot leave one account and earn an allowance for another while the first is still valid.
 */
contract PharosStakeSource is IStakeSource {
    IPharosStaking public immutable staking;
    bytes32 public immutable poolId;

    error ZeroAddress();
    error ZeroPoolId();

    constructor(address staking_, bytes32 poolId_) {
        if (staking_ == address(0)) revert ZeroAddress();
        if (poolId_ == bytes32(0)) revert ZeroPoolId();
        staking = IPharosStaking(staking_);
        poolId = poolId_;
    }

    /// @inheritdoc IStakeSource
    function stakeOf(address account) external view returns (uint256) {
        (bytes32[] memory poolIds, uint256[] memory stakes,) = staking.getUserValidators(account);
        uint256 n = poolIds.length < stakes.length ? poolIds.length : stakes.length;
        for (uint256 i = 0; i < n; ++i) {
            if (poolIds[i] == poolId) return stakes[i];
        }
        return 0;
    }
}
