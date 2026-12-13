// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

/// @title DemoApp
/// @notice A target with the same shape as the challenge ReferenceApp: `run(n)` succeeds for
///         `n > 0` and reverts for `n == 0`. It also records the caller, to show that a sponsored
///         call keeps the original `msg.sender`.
contract DemoApp {
    error ZeroInput();

    event Ran(address indexed caller, uint256 input);

    mapping(address => uint256) public runs;

    function run(uint256 input) external returns (uint256) {
        if (input == 0) revert ZeroInput();
        runs[msg.sender] += 1;
        emit Ran(msg.sender, input);
        return input;
    }

    function other(uint256 input) external pure returns (uint256) {
        return input;
    }
}
