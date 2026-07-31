// SPDX-License-Identifier: MIT
pragma solidity ^0.8.35;

import {
    Nox,
    euint256,
    ebool,
    externalEuint256
} from "@iexec-nox/nox-protocol-contracts/contracts/sdk/Nox.sol";
import {IUniswapV2Router02} from "./interfaces/IUniswapV2Router02.sol";
import {IERC20} from "./interfaces/IERC20.sol";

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
/// Price conversion (fixes a real bug from an earlier draft): sellFlow
/// accumulates in token0's raw units, buyFlow in token1's raw units -- these
/// are NOT directly comparable numbers (different decimals, different
/// prices). closeBatch() now reads a live price from Uniswap's own
/// getAmountsOut() -- reserves/prices on an AMM are already public data, so
/// this leaks nothing new -- and applies it via Nox.mul/div to convert one
/// encrypted flow into the other's terms BEFORE comparing. What stays
/// private is unchanged: every individual intent's contribution, and the
/// matched (netted) portion of the batch, which never gets compared against
/// anything public at all.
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

    /// Live price source for closeBatch()'s unit conversion. Deliberately a
    /// separate reference from SettlementRouter's own router, even though
    /// they'll typically be the same address in practice -- closeBatch()
    /// shouldn't be coupled to settlementRouter being set yet.
    IUniswapV2Router02 public immutable priceRouter;

    /// Fixed-point precision used for the price ratio in _scale(). Kept
    /// deliberately modest (1e6, not a full 1e18) to keep intermediate
    /// Nox.mul() products well clear of uint256 overflow for realistic
    /// hackathon-scale amounts. VERIFY / harden before any real value relies
    /// on this -- this has not had a rigorous precision/overflow audit.
    uint256 public constant PRICE_PRECISION = 1e6;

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

    constructor(address _keeper, address _priceRouter) {
        keeper = _keeper;
        priceRouter = IUniswapV2Router02(_priceRouter);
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

    /// @dev Reads a live price from Uniswap: how much `tokenOut` you get for
    /// exactly one whole unit of `tokenIn`, scaled to PRICE_PRECISION rather
    /// than tokenIn's own decimals -- this is public AMM data, reading it
    /// leaks nothing about any Duskpool user or intent.
    function _priceRatioScaled(
        address tokenIn,
        address tokenOut
    ) internal view returns (uint256 ratioScaled) {
        uint256 oneUnit = 10 ** IERC20(tokenIn).decimals();
        address[] memory path = new address[](2);
        path[0] = tokenIn;
        path[1] = tokenOut;
        uint256[] memory amounts = priceRouter.getAmountsOut(oneUnit, path);
        uint256 amountOut = amounts[amounts.length - 1];
        ratioScaled = (amountOut * PRICE_PRECISION) / oneUnit;
    }

    /// @dev Converts an encrypted amount (in tokenIn's raw units) into
    /// tokenOut's raw units, using a plaintext price ratio applied
    /// homomorphically -- the amount itself never leaves the encrypted
    /// domain. Uses Nox.mul/Nox.div/Nox.toEuint256, all confirmed against
    /// the real Nox SDK.
    function _scale(
        euint256 amount,
        uint256 ratioScaled
    ) internal returns (euint256) {
        euint256 scaled = Nox.div(
            Nox.mul(amount, Nox.toEuint256(ratioScaled)),
            Nox.toEuint256(PRICE_PRECISION)
        );
        Nox.allowThis(scaled);
        return scaled;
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

        (address t0, address t1) = tokenA < tokenB
            ? (tokenA, tokenB)
            : (tokenB, tokenA);

        // sellFlow is in t0's raw units, buyFlow in t1's raw units -- convert
        // each into the OTHER token's terms using a live Uniswap price, so
        // both the comparison AND the eventual trade amount are computed in
        // units that actually mean something, not raw numbers assumed equal.
        euint256 buyFlowInT0Terms = _scale(
            b.buyFlow,
            _priceRatioScaled(t1, t0)
        );
        euint256 sellFlowInT1Terms = _scale(
            b.sellFlow,
            _priceRatioScaled(t0, t1)
        );

        // matched = min(sellFlow, buyFlowInT0Terms) in t0 terms; residual is
        // whichever side is larger, expressed in the token actually needed
        // to execute the trade -- t0 units if selling t0, t1 units if buying
        // t0. Both branches are computed (Nox.select can't short-circuit on
        // an encrypted condition) and the unused one is simply discarded.
        ebool sellIsLarger = Nox.ge(b.sellFlow, buyFlowInT0Terms);
        euint256 residualAmount = Nox.select(
            sellIsLarger,
            Nox.sub(b.sellFlow, buyFlowInT0Terms), // t0 units: trade t0 -> t1
            Nox.sub(b.buyFlow, sellFlowInT1Terms) // t1 units: trade t1 -> t0
        );
        // residualIsBuy == true means the buy side was >= the sell side
        // (same comparison basis as sellIsLarger, computed as its own ge()
        // call since the real Nox SDK has no ebool negation primitive).
        ebool residualIsBuy = Nox.ge(buyFlowInT0Terms, b.sellFlow);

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
