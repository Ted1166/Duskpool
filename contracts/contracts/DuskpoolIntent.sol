// SPDX-License-Identifier: MIT
pragma solidity ^0.8.35;

import {
    Nox,
    euint256,
    ebool,
    externalEuint256
} from "@iexec-nox/nox-protocol-contracts/contracts/sdk/Nox.sol";

interface ISettlementRouter {
    function executeResidual(
        bytes32 pairKeyId,
        uint64 batchId,
        address tokenIn,
        address tokenOut,
        uint256 residualAmountIn
    ) external;
}

/// @title DuskpoolIntent
/// @notice Accepts confidential swap intents for a token pair, nets opposing
/// flows inside the encrypted domain (CoW-style), and reveals ONLY the final
/// batch residual -- never individual amounts, never even the running total --
/// so it can be executed as a single trade against an unmodified DEX router.
///
/// Reveal flow (real Nox primitives are proof-based, not callback-based):
///   1. closeBatch() computes the residual amount handle AND a residual
///      direction handle on-chain, marking both allowPublicDecryption.
///      Nothing is revealed yet -- matched flow and every individual intent
///      stay encrypted forever, they are never marked decryptable at all.
///   2. Off-chain, the keeper uses the Nox JS SDK to fetch decryption proofs
///      for those two handles from the Nox gateway/TEE.
///   3. revealResidual() is called with both proofs; Nox.publicDecrypt()
///      verifies each and returns the plaintext synchronously, in the same
///      transaction -- no on-chain callback/oracle involved.
contract DuskpoolIntent {
    struct Intent {
        address user;
        address tokenIn;
        address tokenOut;
        euint256 amountIn; // encrypted
        euint256 minOut; // encrypted
        uint64 batchId;
        bool settled;
    }

    struct Batch {
        euint256 sellFlow; // net encrypted demand to SELL token0 for token1
        euint256 buyFlow; // net encrypted demand to BUY token0 with token1
        uint256 intentCount;
        bool closed;
        euint256 residualAmountHandle; // set at closeBatch(), still encrypted
        ebool residualIsBuyHandle; // set at closeBatch(), still encrypted
        uint256 residualAmount; // plaintext, only set after revealResidual()
        bool residualIsBuy; // plaintext, only set after revealResidual()
        bool residualRevealed;
    }

    mapping(bytes32 => mapping(uint64 => Batch)) public batches;
    mapping(bytes32 => uint64) public currentBatchId;
    mapping(uint256 => Intent) public intents;
    uint256 public nextIntentId;

    /// VERIFY: batch window strategy -- for the hackathon demo, keep this simple:
    /// close a batch manually via a keeper call once N intents arrive, or after
    /// a fixed block interval. Both are fine; block-count is simpler to demo.
    uint256 public constant BATCH_BLOCK_WINDOW = 20; // ~ a few minutes on Sepolia
    mapping(bytes32 => uint256) public batchOpenedAtBlock;

    address public settlementRouter;
    address public keeper;

    event IntentSubmitted(
        uint256 indexed intentId,
        address indexed user,
        bytes32 indexed pairKey,
        uint64 batchId
    );
    event BatchClosed(
        bytes32 indexed pairKey,
        uint64 indexed batchId,
        uint256 intentCount
    );
    event ResidualRevealed(
        bytes32 indexed pairKey,
        uint64 indexed batchId,
        uint256 amount,
        bool isBuy
    );

    modifier onlyKeeper() {
        require(msg.sender == keeper, "Duskpool: not keeper");
        _;
    }

    constructor(address _keeper) {
        keeper = _keeper;
    }

    function setSettlementRouter(address _router) external onlyKeeper {
        settlementRouter = _router;
    }

    function pairKey(
        address tokenA,
        address tokenB
    ) public pure returns (bytes32) {
        (address t0, address t1) = tokenA < tokenB
            ? (tokenA, tokenB)
            : (tokenB, tokenA);
        return keccak256(abi.encodePacked(t0, t1));
    }

    /// @dev Pulled out of submitIntent() to keep that function's stack shallow.
    function _openBatchIfNeeded(bytes32 key) internal returns (uint64 batchId) {
        if (
            batchOpenedAtBlock[key] == 0 ||
            block.number - batchOpenedAtBlock[key] > BATCH_BLOCK_WINDOW
        ) {
            currentBatchId[key] += 1;
            batchOpenedAtBlock[key] = block.number;
        }
        return currentBatchId[key];
    }

    /// @dev Pulled out of submitIntent() to keep that function's stack shallow.
    /// Returns true if tokenIn is the canonical "token0" of the pair (i.e. this
    /// intent contributes to sellFlow rather than buyFlow).
    function _isSellDirection(
        address tokenIn,
        address tokenOut
    ) internal pure returns (bool) {
        address t0 = tokenIn < tokenOut ? tokenIn : tokenOut;
        return tokenIn == t0;
    }

    /// @notice Submit a confidential swap intent.
    /// @param tokenIn token the user is selling
    /// @param tokenOut token the user wants to receive
    /// @param encAmountIn externally-encrypted amountIn handle (from JS SDK encryptInput)
    /// @param amountInProof input proof accompanying the encrypted amountIn
    /// @param encMinOut externally-encrypted minOut handle
    /// @param minOutProof input proof accompanying the encrypted minOut
    function submitIntent(
        address tokenIn,
        address tokenOut,
        externalEuint256 encAmountIn,
        bytes calldata amountInProof,
        externalEuint256 encMinOut,
        bytes calldata minOutProof
    ) external returns (uint256 intentId) {
        bytes32 key = pairKey(tokenIn, tokenOut);
        uint64 batchId = _openBatchIfNeeded(key);
        Batch storage b = batches[key][batchId];
        require(!b.closed, "Duskpool: batch closed");

        euint256 amountIn = Nox.fromExternal(encAmountIn, amountInProof);
        euint256 minOut = Nox.fromExternal(encMinOut, minOutProof);

        // Grant this contract ACL rights to operate on the handles.
        Nox.allowThis(amountIn);
        Nox.allowThis(minOut);

        // Direction: tokenIn == canonical token0 -> this is "sell" flow, else "buy" flow.
        if (_isSellDirection(tokenIn, tokenOut)) {
            b.sellFlow = Nox.add(b.sellFlow, amountIn);
        } else {
            b.buyFlow = Nox.add(b.buyFlow, amountIn);
        }
        // The running totals are new handles each time this runs -- keep the
        // contract allowed to operate on them for the next intent/close.
        Nox.allowThis(b.sellFlow);
        Nox.allowThis(b.buyFlow);
        b.intentCount += 1;

        intentId = nextIntentId++;
        intents[intentId] = Intent({
            user: msg.sender,
            tokenIn: tokenIn,
            tokenOut: tokenOut,
            amountIn: amountIn,
            minOut: minOut,
            batchId: batchId,
            settled: false
        });

        // NOTE: actual token custody (pulling the wrapped confidential token
        // from the user into this contract) happens via IERC20ToERC7984Wrapper
        // / IERC7984 confidential transfer here -- next task after this one.

        emit IntentSubmitted(intentId, msg.sender, key, batchId);
    }

    /// @notice Keeper closes the current batch. Computes matched/residual
    /// entirely on encrypted handles -- matched flow (the CoW-netted portion)
    /// never leaves the encrypted domain and never touches the DEX. Marks
    /// only the residual amount + residual direction handles as publicly
    /// decryptable; nothing is revealed in this call itself.
    function closeBatch(address tokenA, address tokenB) external onlyKeeper {
        bytes32 key = pairKey(tokenA, tokenB);
        uint64 batchId = currentBatchId[key];
        Batch storage b = batches[key][batchId];
        require(!b.closed, "Duskpool: already closed");
        require(b.intentCount > 0, "Duskpool: empty batch");
        b.closed = true;

        // matched = min(sellFlow, buyFlow); residual = |sellFlow - buyFlow|
        ebool sellIsLarger = Nox.ge(b.sellFlow, b.buyFlow);
        euint256 residualAmount = Nox.select(
            sellIsLarger,
            Nox.sub(b.sellFlow, b.buyFlow),
            Nox.sub(b.buyFlow, b.sellFlow)
        );
        // residualIsBuy == true means the buy side was >= the sell side, i.e.
        // the pool itself must BUY the residual on the DEX to net out.
        // Computed as its own comparison rather than negating sellIsLarger --
        // the real Nox SDK has no ebool negation/eq primitive to do that with.
        ebool residualIsBuy = Nox.ge(b.buyFlow, b.sellFlow);

        b.residualAmountHandle = residualAmount;
        b.residualIsBuyHandle = residualIsBuy;

        // Mark ONLY these two aggregate handles as publicly decryptable.
        // The running totals, matched amount, and every individual intent
        // are never marked decryptable at all -- they stay encrypted forever.
        Nox.allowPublicDecryption(residualAmount);
        Nox.allowPublicDecryption(residualIsBuy);

        // Force the "open new batch on next intent" branch in submitIntent
        batchOpenedAtBlock[key] = 0;

        emit BatchClosed(key, batchId, b.intentCount);
    }

    /// @notice Called by the keeper once it has fetched decryption proofs for
    /// the batch's residual handles from the Nox gateway (off-chain, via the
    /// JS SDK). Verifies both proofs and reveals ONLY these two aggregate
    /// values -- not attributable to any individual user.
    function revealResidual(
        address tokenA,
        address tokenB,
        uint64 batchId,
        bytes calldata residualAmountProof,
        bytes calldata residualIsBuyProof
    ) external onlyKeeper {
        bytes32 key = pairKey(tokenA, tokenB);
        Batch storage b = batches[key][batchId];
        require(b.closed, "Duskpool: batch not closed");
        require(!b.residualRevealed, "Duskpool: already revealed");

        uint256 residualAmount = Nox.publicDecrypt(
            b.residualAmountHandle,
            residualAmountProof
        );
        bool residualIsBuy = Nox.publicDecrypt(
            b.residualIsBuyHandle,
            residualIsBuyProof
        );

        b.residualAmount = residualAmount;
        b.residualIsBuy = residualIsBuy;
        b.residualRevealed = true;

        emit ResidualRevealed(key, batchId, residualAmount, residualIsBuy);

        if (residualAmount > 0 && settlementRouter != address(0)) {
            // residualIsBuy == true means net demand was to BUY token0 with
            // token1, i.e. the pool must sell token1 to acquire token0 --
            // trade direction is token1 -> token0. False is the reverse.
            (address t0, address t1) = tokenA < tokenB
                ? (tokenA, tokenB)
                : (tokenB, tokenA);
            address tradeTokenIn = residualIsBuy ? t1 : t0;
            address tradeTokenOut = residualIsBuy ? t0 : t1;
            ISettlementRouter(settlementRouter).executeResidual(
                key,
                batchId,
                tradeTokenIn,
                tradeTokenOut,
                residualAmount
            );
        }
    }
}
