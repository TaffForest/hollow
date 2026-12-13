// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

/// @notice Test double for SponsorRegistry. It applies the ERC-165 probes from the sponsored
///         transaction proposal before accepting a deposit for a contract payer.
contract MockRegistry {
    mapping(address => uint256) public lockedBalanceOf;
    mapping(address => uint256) public maxGasPriceOf;
    mapping(address => uint256) internal _pendingAmount;
    mapping(address => uint256) internal _readyBlock;

    error ProbeFailed(bytes4 interfaceId);
    error MustWithdrawAll();
    error NothingPending();
    error NotReady();

    function lock() external payable {
        _lock(msg.sender);
    }

    function lockFor(address sponsor) external payable {
        _lock(sponsor);
    }

    function _lock(address sponsor) internal {
        if (sponsor.code.length != 0) {
            _probe(sponsor, 0x01ffc9a7, true);
            _probe(sponsor, 0xffffffff, false);
            _probe(sponsor, 0x1e0cf379, true);
        }
        lockedBalanceOf[sponsor] += msg.value;
    }

    function _probe(address sponsor, bytes4 id, bool expected) internal view {
        (bool ok, bytes memory ret) =
            sponsor.staticcall{gas: 30_000}(abi.encodeWithSignature("supportsInterface(bytes4)", id));
        if (!ok || ret.length != 32) revert ProbeFailed(id);
        uint256 value = uint256(bytes32(ret));
        if (value != (expected ? 1 : 0)) revert ProbeFailed(id);
    }

    function setMaxGasPrice(uint256 price) external {
        maxGasPriceOf[msg.sender] = price;
    }

    function withdraw(uint256 amount) external {
        if (amount != lockedBalanceOf[msg.sender]) revert MustWithdrawAll();
        lockedBalanceOf[msg.sender] = 0;
        _pendingAmount[msg.sender] = amount;
        _readyBlock[msg.sender] = block.number + 256;
    }

    function claim() external {
        uint256 amount = _pendingAmount[msg.sender];
        if (amount == 0) revert NothingPending();
        if (block.number < _readyBlock[msg.sender]) revert NotReady();
        _pendingAmount[msg.sender] = 0;
        (bool ok,) = msg.sender.call{value: amount}("");
        require(ok, "claim transfer failed");
    }

    function withdrawalOf(address sponsor) external view returns (uint256 amount, uint256 readyBlock) {
        return (_pendingAmount[sponsor], _readyBlock[sponsor]);
    }

    function getWithdrawDelayBlocks() external pure returns (uint256) {
        return 256;
    }
}
