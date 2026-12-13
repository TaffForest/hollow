// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

import {ISponsor, ISponsorRegistry} from "./ISponsor.sol";
import {IStakeSource} from "./IStakeSource.sol";

/**
 * @title HollowSponsor
 * @author Forest Staking
 * @notice A `willPay` policy for Pharos native sponsored transactions (type 0x53) in which gas
 *         allowance is earned by stake. Whoever runs the sponsor (a validator, a liquid staking
 *         protocol, an app with a bonded token) pays the gas of the accounts bonded to it, up to a
 *         per-epoch allowance set by a stake tier table.
 *
 * Two ways an account gets budget:
 *
 *   1. Stake. Anyone calls `sync(account)`. It reads the account's stake from `stakeSource`, maps it
 *      to a tier, and records the per-epoch allowance. The allowance starts with the next Hollow
 *      epoch and refills each epoch for `syncTtlEpochs` epochs, after which the account must be
 *      synced again. A sync that finds less stake cuts the allowance immediately.
 *
 *   2. Voucher. A newcomer with no stake and no gas presents a one-time EIP-712 voucher in
 *      `payerData`, signed by `voucherSigner`. It credits a small bonus that does not refill, enough
 *      to make the first transactions (for example: swap, then delegate) that earn route 1.
 *
 * `willPay` follows the Atlantic policy notes:
 *   - it trusts only `msg.sender` and declines when `ctx.sender != msg.sender`;
 *   - it declines by returning `false`, so an `eth_call` preview can show the reason via `preview`;
 *   - it reads no block time, block number or blockhash, and makes no call to another contract
 *     (the voucher path uses the `ecrecover` precompile, a pure function of its input);
 *   - it writes one per-sender slot. With the optional circuit breaker enabled it also writes one of
 *     16 sharded slots. It never writes a slot shared by every sender.
 *
 * Time without `block.timestamp`: Hollow keeps its own epoch counter in storage. `poke()` and
 * `sync()` are ordinary transactions and may read the clock; they advance the counter. `willPay`
 * only reads the counter, so every node reaches the same decision for the same state.
 */
contract HollowSponsor is ISponsor {
    // ---------------------------------------------------------------------
    // Types
    // ---------------------------------------------------------------------

    /// @notice Outcome of the policy check. Index 0 is the only approval.
    enum Decision {
        Approved,
        Paused,
        WrongChain,
        NotSingleCall,
        CallNotAllowed,
        ValueNotAllowed,
        GasLimitTooHigh,
        Blocked,
        BadVoucher,
        StakeProofStale,
        InsufficientAllowance,
        CircuitBreaker
    }

    /// @dev One storage slot per account (248 bits).
    struct Pass {
        uint64 epochLeftWei; // allowance left in `epoch`
        uint64 perEpochWei; // refill size, set by sync()
        uint64 bonusWei; // balance that does not refill (voucher or operator grant)
        uint24 epoch; // the epoch `epochLeftWei` belongs to
        uint24 syncedEpoch; // epoch of the last sync(); 0 means never
        uint8 flags; // FLAG_*
    }

    /// @dev One storage slot per rule.
    struct Rule {
        bool allowed;
        bool allowValue; // the sender pays `value` itself; this only says whether Hollow sponsors such a call
        uint32 maxGasLimit;
    }

    /// @dev One storage slot per tier.
    struct Tier {
        uint128 minStake;
        uint64 perEpochWei;
    }

    /// @dev One storage slot per bucket.
    struct Bucket {
        uint24 epoch;
        uint128 spentWei;
    }

    struct Eval {
        Decision decision;
        uint256 reserveWei;
        uint256 fromEpochWei;
        uint256 fromBonusWei;
        bool voucherRedeemed;
        uint64 voucherBonusWei;
        uint256 bucketIndex;
        Pass pass;
        Bucket bucket;
    }

    uint8 internal constant FLAG_VOUCHER_USED = 1;
    uint8 internal constant FLAG_BLOCKED = 2;

    uint256 public constant BUCKETS = 16;
    uint256 public constant MAX_TIERS = 8;
    uint256 internal constant VOUCHER_LENGTH = 160; // abi.encode(uint64, uint24, uint8, bytes32, bytes32)
    uint256 internal constant SECP256K1_HALF_N = 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0;

    bytes32 public constant VOUCHER_TYPEHASH =
        keccak256("Voucher(address sender,uint64 bonusWei,uint24 validUntilEpoch)");
    bytes32 internal constant DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");

    // ---------------------------------------------------------------------
    // Storage
    // ---------------------------------------------------------------------

    ISponsorRegistry public immutable registry;
    IStakeSource public immutable stakeSource;
    /// @notice Most wei that one bucket of senders can reserve per epoch. 0 turns the breaker off.
    uint128 public immutable bucketCapWei;
    bytes32 public immutable DOMAIN_SEPARATOR;
    uint256 internal immutable DEPLOY_CHAIN_ID;

    address public owner;
    address public pendingOwner;
    address public operator;

    // One packed slot. willPay reads it; only poke(), sync() at an epoch boundary, and the
    // owner and operator write it.
    address public voucherSigner;
    uint24 public currentEpoch;
    uint24 public syncTtlEpochs;
    bool public paused;
    uint40 public epochStartedAt;

    uint32 public epochLength;

    mapping(address => Pass) internal _passes;
    mapping(bytes32 => Rule) internal _rules;
    mapping(uint256 => Bucket) internal _buckets;
    Tier[] internal _tiers;

    // ---------------------------------------------------------------------
    // Events and errors
    // ---------------------------------------------------------------------

    event Sponsored(
        address indexed sender,
        uint64 indexed nonce,
        uint256 reservedWei,
        uint256 fromEpochWei,
        uint256 fromBonusWei,
        uint256 epochLeftWei,
        uint256 bonusLeftWei
    );
    event VoucherRedeemed(address indexed sender, uint256 bonusWei);
    event Synced(address indexed account, uint256 stake, uint256 perEpochWei, uint24 epoch);
    event EpochAdvanced(uint24 epoch, uint256 startedAt);
    event RuleSet(address indexed target, bytes4 indexed selector, bool allowed, bool allowValue, uint32 maxGasLimit);
    event TiersSet(uint256 count);
    event BonusGranted(address indexed account, uint256 addedWei, uint256 bonusWei);
    event AccountBlocked(address indexed account, bool blocked);
    event VoucherSignerSet(address indexed signer);
    event SyncTtlSet(uint24 epochs);
    event EpochLengthSet(uint32 secondsPerEpoch);
    event PausedSet(bool paused);
    event OperatorSet(address indexed operator);
    event OwnershipTransferStarted(address indexed owner, address indexed pendingOwner);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);

    error NotOwner();
    error NotOperator();
    error NotPendingOwner();
    error ZeroAddress();
    error InvalidConfig();
    error TransferFailed();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlyOperator() {
        if (msg.sender != operator && msg.sender != owner) revert NotOperator();
        _;
    }

    /// @dev Deploys paused. Set rules and tiers, set the vault gas-price cap, lock funds, then unpause.
    constructor(
        address registry_,
        address stakeSource_,
        address operator_,
        uint32 epochLength_,
        uint24 syncTtlEpochs_,
        uint128 bucketCapWei_
    ) {
        if (registry_ == address(0) || stakeSource_ == address(0) || operator_ == address(0)) revert ZeroAddress();
        if (epochLength_ == 0 || syncTtlEpochs_ == 0) revert InvalidConfig();
        registry = ISponsorRegistry(registry_);
        stakeSource = IStakeSource(stakeSource_);
        bucketCapWei = bucketCapWei_;
        DEPLOY_CHAIN_ID = block.chainid;
        DOMAIN_SEPARATOR = keccak256(
            abi.encode(DOMAIN_TYPEHASH, keccak256("HollowSponsor"), keccak256("1"), block.chainid, address(this))
        );

        owner = msg.sender;
        operator = operator_;
        paused = true;
        currentEpoch = 1;
        epochStartedAt = uint40(block.timestamp);
        epochLength = epochLength_;
        syncTtlEpochs = syncTtlEpochs_;

        emit OwnershipTransferred(address(0), msg.sender);
        emit OperatorSet(operator_);
        emit PausedSet(true);
        emit EpochAdvanced(1, block.timestamp);
    }

    // ---------------------------------------------------------------------
    // Sponsorship
    // ---------------------------------------------------------------------

    /// @inheritdoc ISponsor
    function willPay(PaymentContext calldata ctx) external override returns (bool) {
        // The node calls as the recovered sender. A direct caller can only describe, and debit, itself.
        if (ctx.sender != msg.sender) return false;

        Eval memory e = _evaluate(ctx);
        if (e.decision != Decision.Approved) return false;

        _passes[msg.sender] = e.pass;
        if (bucketCapWei != 0) _buckets[e.bucketIndex] = e.bucket;

        if (e.voucherRedeemed) emit VoucherRedeemed(msg.sender, e.voucherBonusWei);
        emit Sponsored(
            msg.sender, ctx.nonce, e.reserveWei, e.fromEpochWei, e.fromBonusWei, e.pass.epochLeftWei, e.pass.bonusWei
        );
        return true;
    }

    /**
     * @notice The decision `willPay` would make if `ctx.sender` sent `ctx`, on the latest state.
     * @dev For preflight tools. A transaction earlier in the same block can still change the outcome.
     * @return decision      Decision.Approved, or the first rule that declines.
     * @return reserveWei    `gasLimit * maxFeePerGas`, the amount an approval reserves.
     * @return epochLeftWei  Epoch allowance left after this call if approved, before it otherwise.
     * @return bonusLeftWei  Bonus left after this call if approved, before it otherwise.
     */
    function preview(PaymentContext calldata ctx)
        external
        view
        returns (Decision decision, uint256 reserveWei, uint256 epochLeftWei, uint256 bonusLeftWei)
    {
        Eval memory e = _evaluate(ctx);
        return (e.decision, e.reserveWei, e.pass.epochLeftWei, e.pass.bonusWei);
    }

    function _evaluate(PaymentContext calldata ctx) internal view returns (Eval memory e) {
        address sender = ctx.sender;
        uint24 cur = currentEpoch;
        (Pass memory p, bool fresh) = _rolledPass(sender, cur);
        e.pass = p;

        if (paused) return _decline(e, Decision.Paused);
        if (ctx.chainId != block.chainid || block.chainid != DEPLOY_CHAIN_ID) return _decline(e, Decision.WrongChain);
        if (p.flags & FLAG_BLOCKED != 0) return _decline(e, Decision.Blocked);
        if (ctx.calls.length != 1) return _decline(e, Decision.NotSingleCall);

        Call calldata c = ctx.calls[0];
        if (c.data.length < 4) return _decline(e, Decision.CallNotAllowed);
        Rule memory rule = _rules[_ruleKey(c.to, bytes4(c.data[:4]))];
        if (!rule.allowed) return _decline(e, Decision.CallNotAllowed);
        if (c.value != 0 && !rule.allowValue) return _decline(e, Decision.ValueNotAllowed);
        if (ctx.gasLimit > rule.maxGasLimit) return _decline(e, Decision.GasLimitTooHigh);

        // Worst case. Settlement charges gasUsed * effectiveGasPrice, which is never more.
        if (ctx.maxFeePerGas > type(uint128).max) return _decline(e, Decision.InsufficientAllowance);
        uint256 reserve = uint256(ctx.gasLimit) * ctx.maxFeePerGas;
        e.reserveWei = reserve;

        // A voucher is read once per account. After that, any payerData is ignored.
        if (ctx.payerData.length != 0 && p.flags & FLAG_VOUCHER_USED == 0) {
            (bool ok, uint64 bonus) = _checkVoucher(sender, ctx.payerData, cur);
            if (!ok) return _decline(e, Decision.BadVoucher);
            uint256 credited = uint256(p.bonusWei) + bonus;
            p.bonusWei = credited > type(uint64).max ? type(uint64).max : uint64(credited);
            p.flags |= FLAG_VOUCHER_USED;
            e.voucherRedeemed = true;
            e.voucherBonusWei = bonus;
        }

        // Spend this epoch's allowance first, then bonus.
        uint256 fromEpoch = reserve < p.epochLeftWei ? reserve : p.epochLeftWei;
        uint256 fromBonus = reserve - fromEpoch;
        if (fromBonus > p.bonusWei) {
            (e.pass,) = _rolledPass(sender, cur); // report the state without the voucher credit
            return _decline(e, !fresh && p.perEpochWei != 0 ? Decision.StakeProofStale : Decision.InsufficientAllowance);
        }

        if (bucketCapWei != 0) {
            uint256 idx = uint256(uint160(sender)) % BUCKETS;
            Bucket memory b = _buckets[idx];
            if (b.epoch != cur) {
                b.epoch = cur;
                b.spentWei = 0;
            }
            if (uint256(b.spentWei) + reserve > bucketCapWei) {
                (e.pass,) = _rolledPass(sender, cur);
                return _decline(e, Decision.CircuitBreaker);
            }
            b.spentWei += uint128(reserve);
            e.bucketIndex = idx;
            e.bucket = b;
        }

        p.epochLeftWei -= uint64(fromEpoch);
        p.bonusWei -= uint64(fromBonus);
        e.fromEpochWei = fromEpoch;
        e.fromBonusWei = fromBonus;
        e.pass = p;
        e.decision = Decision.Approved;
    }

    /// @dev The stored pass, rolled into epoch `cur`. Unused allowance does not carry over, and an
    ///      account whose last sync is older than `syncTtlEpochs` gets no refill.
    function _rolledPass(address account, uint24 cur) private view returns (Pass memory p, bool fresh) {
        p = _passes[account];
        fresh = p.syncedEpoch != 0 && cur - p.syncedEpoch <= syncTtlEpochs;
        if (p.epoch != cur) {
            p.epochLeftWei = fresh ? p.perEpochWei : 0;
            p.epoch = cur;
        }
    }

    function _decline(Eval memory e, Decision d) private pure returns (Eval memory) {
        e.decision = d;
        return e;
    }

    function _ruleKey(address target, bytes4 selector) private pure returns (bytes32) {
        return keccak256(abi.encodePacked(target, selector));
    }

    /// @dev payerData = abi.encode(uint64 bonusWei, uint24 validUntilEpoch, uint8 v, bytes32 r, bytes32 s).
    function _checkVoucher(address sender, bytes calldata data, uint24 cur)
        private
        view
        returns (bool ok, uint64 bonusWei)
    {
        address signer = voucherSigner;
        if (signer == address(0) || data.length != VOUCHER_LENGTH) return (false, 0);

        uint256 rawBonus = uint256(bytes32(data[0:32]));
        uint256 rawUntil = uint256(bytes32(data[32:64]));
        uint256 rawV = uint256(bytes32(data[64:96]));
        bytes32 r = bytes32(data[96:128]);
        bytes32 s = bytes32(data[128:160]);

        if (rawBonus > type(uint64).max || rawUntil > type(uint24).max) return (false, 0);
        if (rawV != 27 && rawV != 28) return (false, 0);
        if (uint256(s) > SECP256K1_HALF_N) return (false, 0);
        if (cur > rawUntil) return (false, 0);

        bytes32 digest = keccak256(
            abi.encodePacked(
                "\x19\x01",
                DOMAIN_SEPARATOR,
                keccak256(abi.encode(VOUCHER_TYPEHASH, sender, uint64(rawBonus), uint24(rawUntil)))
            )
        );
        address recovered = ecrecover(digest, uint8(rawV), r, s);
        if (recovered == address(0) || recovered != signer) return (false, 0);
        return (true, uint64(rawBonus));
    }

    // ---------------------------------------------------------------------
    // Stake sync and epochs (ordinary transactions; these may read the clock)
    // ---------------------------------------------------------------------

    /**
     * @notice Re-reads `account`'s stake and records its per-epoch allowance. Anyone may call this
     *         for any account, because it only writes what the stake source reports.
     * @dev A higher allowance starts with the next epoch. A lower one applies immediately, so a
     *      keeper (or anyone) can strip an account that has unstaked.
     */
    function sync(address account) public returns (uint64 perEpochWei) {
        uint24 cur = poke();
        uint256 stake = stakeSource.stakeOf(account);
        perEpochWei = allowanceFor(stake);

        (Pass memory p,) = _rolledPass(account, cur);
        if (perEpochWei < p.epochLeftWei) p.epochLeftWei = perEpochWei;
        p.perEpochWei = perEpochWei;
        p.syncedEpoch = cur;
        _passes[account] = p;

        emit Synced(account, stake, perEpochWei, cur);
    }

    function syncMany(address[] calldata accounts) external {
        for (uint256 i = 0; i < accounts.length; ++i) {
            sync(accounts[i]);
        }
    }

    /// @notice Advances the epoch counter by one once `epochLength` seconds have passed. Anyone may call.
    function poke() public returns (uint24 epoch) {
        epoch = currentEpoch;
        if (block.timestamp >= uint256(epochStartedAt) + epochLength) {
            epoch += 1;
            currentEpoch = epoch;
            epochStartedAt = uint40(block.timestamp);
            emit EpochAdvanced(epoch, block.timestamp);
        }
    }

    /// @notice The per-epoch allowance the tier table gives for `stake`.
    function allowanceFor(uint256 stake) public view returns (uint64 perEpochWei) {
        uint256 n = _tiers.length;
        for (uint256 i = n; i > 0; --i) {
            Tier memory t = _tiers[i - 1];
            if (stake >= t.minStake) return t.perEpochWei;
        }
        return 0;
    }

    // ---------------------------------------------------------------------
    // Views
    // ---------------------------------------------------------------------

    /// @notice The stored pass for `account`, without rolling it into the current epoch.
    function passOf(address account) external view returns (Pass memory) {
        return _passes[account];
    }

    /// @notice What `account` can spend right now: allowance for the current epoch, and bonus.
    function available(address account) external view returns (uint256 epochLeftWei, uint256 bonusWei, bool stale) {
        (Pass memory p, bool fresh) = _rolledPass(account, currentEpoch);
        epochLeftWei = p.epochLeftWei;
        bonusWei = p.bonusWei;
        stale = !fresh && p.perEpochWei != 0;
    }

    function ruleOf(address target, bytes4 selector) external view returns (Rule memory) {
        return _rules[_ruleKey(target, selector)];
    }

    function tiers() external view returns (Tier[] memory) {
        return _tiers;
    }

    function bucketOf(uint256 index) external view returns (Bucket memory) {
        return _buckets[index];
    }

    /// @notice The EIP-712 digest `voucherSigner` signs to grant `sender` a one-time bonus.
    function voucherDigest(address sender, uint64 bonusWei, uint24 validUntilEpoch) external view returns (bytes32) {
        return keccak256(
            abi.encodePacked(
                "\x19\x01",
                DOMAIN_SEPARATOR,
                keccak256(abi.encode(VOUCHER_TYPEHASH, sender, bonusWei, validUntilEpoch))
            )
        );
    }

    /// @notice ERC-165. SponsorRegistry probes this before it accepts a deposit for a contract payer.
    function supportsInterface(bytes4 interfaceId) external pure returns (bool) {
        return interfaceId == 0x01ffc9a7 || interfaceId == type(ISponsor).interfaceId;
    }

    // ---------------------------------------------------------------------
    // Policy configuration (owner)
    // ---------------------------------------------------------------------

    /// @notice Allows or removes one (target, selector) pair, with its own gas-limit cap.
    function setRule(address target, bytes4 selector, bool allowed, bool allowValue, uint32 maxGasLimit)
        external
        onlyOwner
    {
        if (target == address(0)) revert ZeroAddress();
        if (allowed && maxGasLimit == 0) revert InvalidConfig();
        _rules[_ruleKey(target, selector)] = Rule(allowed, allowValue, maxGasLimit);
        emit RuleSet(target, selector, allowed, allowValue, maxGasLimit);
    }

    /// @notice Replaces the tier table. `minStake` must be strictly ascending and above zero.
    function setTiers(uint128[] calldata minStake, uint64[] calldata perEpochWei) external onlyOwner {
        uint256 n = minStake.length;
        if (n != perEpochWei.length || n > MAX_TIERS) revert InvalidConfig();
        delete _tiers;
        uint128 last = 0;
        for (uint256 i = 0; i < n; ++i) {
            if (minStake[i] <= last) revert InvalidConfig();
            last = minStake[i];
            _tiers.push(Tier(minStake[i], perEpochWei[i]));
        }
        emit TiersSet(n);
    }

    /// @notice Sets the key that signs onboarding vouchers. The zero address turns vouchers off.
    function setVoucherSigner(address signer) external onlyOwner {
        voucherSigner = signer;
        emit VoucherSignerSet(signer);
    }

    function setSyncTtlEpochs(uint24 epochs) external onlyOwner {
        if (epochs == 0) revert InvalidConfig();
        syncTtlEpochs = epochs;
        emit SyncTtlSet(epochs);
    }

    function setEpochLength(uint32 secondsPerEpoch) external onlyOwner {
        if (secondsPerEpoch == 0) revert InvalidConfig();
        epochLength = secondsPerEpoch;
        emit EpochLengthSet(secondsPerEpoch);
    }

    // ---------------------------------------------------------------------
    // Accounts (operator)
    // ---------------------------------------------------------------------

    /// @notice Adds non-refilling bonus to accounts, for support cases and campaigns.
    function grantBonus(address[] calldata accounts, uint64 addWei) external onlyOperator {
        for (uint256 i = 0; i < accounts.length; ++i) {
            address account = accounts[i];
            if (account == address(0)) revert ZeroAddress();
            uint256 total = uint256(_passes[account].bonusWei) + addWei;
            uint64 capped = total > type(uint64).max ? type(uint64).max : uint64(total);
            _passes[account].bonusWei = capped;
            emit BonusGranted(account, addWei, capped);
        }
    }

    /// @notice Blocks or unblocks accounts. Blocking also forfeits bonus and this epoch's allowance.
    function setBlocked(address[] calldata accounts, bool blocked) external onlyOperator {
        for (uint256 i = 0; i < accounts.length; ++i) {
            Pass memory p = _passes[accounts[i]];
            if (blocked) {
                p.flags |= FLAG_BLOCKED;
                p.bonusWei = 0;
                p.epochLeftWei = 0;
                p.epoch = currentEpoch; // mark this epoch as rolled, so the zero is not refilled
            } else {
                p.flags &= ~FLAG_BLOCKED;
            }
            _passes[accounts[i]] = p;
            emit AccountBlocked(accounts[i], blocked);
        }
    }

    /// @notice The operator can pause in an emergency. Only the owner can resume.
    function setPaused(bool paused_) external {
        if (paused_) {
            if (msg.sender != operator && msg.sender != owner) revert NotOperator();
        } else if (msg.sender != owner) {
            revert NotOwner();
        }
        paused = paused_;
        emit PausedSet(paused_);
    }

    // ---------------------------------------------------------------------
    // Administration and vault (owner)
    // ---------------------------------------------------------------------

    function setOperator(address operator_) external onlyOwner {
        if (operator_ == address(0)) revert ZeroAddress();
        operator = operator_;
        emit OperatorSet(operator_);
    }

    function transferOwnership(address newOwner) external onlyOwner {
        pendingOwner = newOwner;
        emit OwnershipTransferStarted(owner, newOwner);
    }

    function acceptOwnership() external {
        if (msg.sender != pendingOwner) revert NotPendingOwner();
        emit OwnershipTransferred(owner, msg.sender);
        owner = msg.sender;
        pendingOwner = address(0);
    }

    /// @notice Set the cap before locking funds. Raising it also raises the registry water level.
    function setVaultMaxGasPrice(uint256 priceWei) external onlyOwner {
        registry.setMaxGasPrice(priceWei);
    }

    /// @notice Locks `msg.value` in the registry for this sponsor.
    function fundAndLock() external payable onlyOwner {
        registry.lockFor{value: msg.value}(address(this));
    }

    /// @notice Starts a full exit. Sponsorship stops while the exit is pending.
    function requestVaultExit() external onlyOwner {
        registry.withdraw(registry.lockedBalanceOf(address(this)));
    }

    /// @notice Claims an exit after the registry delay and sends the proceeds to the owner.
    function claimVaultExit() external onlyOwner {
        registry.claim();
        _sweep(payable(owner));
    }

    function sweep(address payable to) external onlyOwner {
        if (to == address(0)) revert ZeroAddress();
        _sweep(to);
    }

    function vaultStatus()
        external
        view
        returns (uint256 lockedWei, uint256 maxGasPriceWei, uint256 pendingExitWei, uint256 exitReadyBlock)
    {
        lockedWei = registry.lockedBalanceOf(address(this));
        maxGasPriceWei = registry.maxGasPriceOf(address(this));
        (pendingExitWei, exitReadyBlock) = registry.withdrawalOf(address(this));
    }

    function _sweep(address payable to) internal {
        uint256 amount = address(this).balance;
        if (amount == 0) return;
        (bool ok,) = to.call{value: amount}("");
        if (!ok) revert TransferFailed();
    }

    /// @dev Receives registry claims.
    receive() external payable {}
}
