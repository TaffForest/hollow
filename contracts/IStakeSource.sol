// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

/// @title IStakeSource
/// @notice The single question Hollow asks about stake: how much does `account` have bonded?
/// @dev Hollow calls this only from `sync()`, never from `willPay()`.
///
///      Security contract for implementers. Hollow turns stake into a gas allowance that refills
///      for up to `syncTtlEpochs` Hollow epochs after a `sync()`. A stake source is safe to plug in
///      when stake reported here cannot be moved to another account, or withdrawn, in less time
///      than that. Report bonded stake only; exclude stake that is already unbonding.
interface IStakeSource {
    function stakeOf(address account) external view returns (uint256);
}
