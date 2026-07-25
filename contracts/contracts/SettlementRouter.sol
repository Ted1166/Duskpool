// SPDX-License-Identifier: MIT
pragma solidity ^0.8.35;

import {IUniswapV2Router02} from "./interfaces/IUniswapV2Router02.sol";
import {IERC20} from "./interfaces/IERC20.sol";

/// @title SettlementRouter
/// @notice Executes ONE trade per batch -- the net residual computed by
/// DuskpoolIntent -- against the stock, unmodified Uniswap V2 Router. This is
/// the only point in the whole flow where Duskpool touches a public AMM, and
/// the only number a chain observer ever sees is the aggregate residual, not
/// any individual user's swap.
///
/// HONEST GAP, until IERC20ToERC7984Wrapper custody is wired into
/// DuskpoolIntent.submitIntent(): this contract has no real tokens of its own
/// to trade, because intents never pulled tokens from users in the first
/// place. `depositLiquidity()` below is a deliberate, clearly-temporary
/// stopgap -- the keeper manually funds this contract with test tokens so a
/// REAL Uniswap trade can execute end-to-end for demo purposes. This is not
/// how it should work once user custody is real: at that point tokens should
/// arrive here via unwrapping the batch's own confidential balance, not via
/// an admin deposit. Don't mistake this for the final design.
contract SettlementRouter {
    IUniswapV2Router02 public immutable uniswapRouter;
    address public immutable duskpoolIntent;
    address public owner;

    event ResidualExecuted(
        bytes32 indexed pairKey,
        uint64 indexed batchId,
        uint256 amountIn,
        uint256 amountOut
    );
    event PayoutCredited(uint256 indexed intentId, address indexed user);
    event LiquidityDeposited(
        address indexed token,
        address indexed from,
        uint256 amount
    );

    modifier onlyIntentContract() {
        require(msg.sender == duskpoolIntent, "SettlementRouter: unauthorized");
        _;
    }

    modifier onlyOwner() {
        require(msg.sender == owner, "SettlementRouter: not owner");
        _;
    }

    constructor(address _uniswapRouter, address _duskpoolIntent) {
        uniswapRouter = IUniswapV2Router02(_uniswapRouter);
        duskpoolIntent = _duskpoolIntent;
        owner = msg.sender;
    }

    /// @notice TEMPORARY demo stopgap -- see contract-level note above. Keeper
    /// pre-approves this contract for `token` from their own wallet, then
    /// calls this to pull test liquidity in so executeResidual() has
    /// something real to trade. Delete this once real custody exists.
    function depositLiquidity(
        address token,
        uint256 amount
    ) external onlyOwner {
        require(
            IERC20(token).transferFrom(msg.sender, address(this), amount),
            "SettlementRouter: transferFrom failed"
        );
        emit LiquidityDeposited(token, msg.sender, amount);
    }

    /// @dev Approves the Uniswap router for `amount` of `token` only if the
    /// current allowance is insufficient -- avoids re-approving (and paying
    /// gas for it) on every single trade.
    function _ensureApproval(address token, uint256 amount) internal {
        uint256 current = IERC20(token).allowance(
            address(this),
            address(uniswapRouter)
        );
        if (current < amount) {
            IERC20(token).approve(address(uniswapRouter), type(uint256).max);
        }
    }

    /// @notice Called by DuskpoolIntent once the batch residual has been
    /// revealed. Executes exactly one swap against Uniswap for the net amount.
    function executeResidual(
        bytes32 pairKeyId,
        uint64 batchId,
        address tokenIn,
        address tokenOut,
        uint256 residualAmountIn
    ) external onlyIntentContract {
        require(
            IERC20(tokenIn).balanceOf(address(this)) >= residualAmountIn,
            "SettlementRouter: insufficient liquidity, call depositLiquidity() first"
        );

        _ensureApproval(tokenIn, residualAmountIn);

        address[] memory path = new address[](2);
        path[0] = tokenIn;
        path[1] = tokenOut;

        // NOTE: tokenIn here is the *unwrapped* ERC-20, since Uniswap itself
        // cannot interact with confidential ERC-7984 tokens. Once real
        // custody exists, the unwrap step (cToken -> plain ERC-20, for
        // exactly the residual amount only) happens just before this call --
        // individual users' wrapped balances never get unwrapped, only the
        // netted contract-owned residual does.

        uint256 minOut = 0; // VERIFY: derive a real slippage bound, e.g. from
        // getAmountsOut() with a configurable tolerance,
        // rather than 0, before this goes anywhere near mainnet.

        uint256[] memory amounts = uniswapRouter.swapExactTokensForTokens(
            residualAmountIn,
            minOut,
            path,
            address(this),
            block.timestamp + 300
        );

        uint256 amountOut = amounts[amounts.length - 1];
        emit ResidualExecuted(pairKeyId, batchId, residualAmountIn, amountOut);

        _distributePayouts(pairKeyId, batchId, amountOut);
    }

    /// @dev Distributes proceeds back to each intent's user, proportional to
    /// their encrypted contribution to the batch. Confirmed against the real
    /// Nox SDK: `mul(euint256, euint256)` and `div(euint256, euint256)` both
    /// exist, and `Nox.toEuint256(uint256)` lifts a plaintext scalar (like
    /// totalProceeds, now public post-reveal) into encrypted form so it can
    /// be multiplied against each user's still-encrypted amountIn -- keeping
    /// the individual payout encrypted even though the batch total is now
    /// public. Still a stub: this needs DuskpoolIntent to expose per-batch
    /// intent iteration, which depends on the same wrapper/custody task as
    /// depositLiquidity above. Until then, proceeds sit here, visible on
    /// Etherscan as this contract's token balance -- not silently lost, just
    /// not yet auto-distributed.
    function _distributePayouts(
        bytes32 pairKeyId,
        uint64 batchId,
        uint256 totalProceeds
    ) internal pure {
        pairKeyId;
        batchId;
        totalProceeds;
        // for each intent in this batch:
        //   encTotalProceeds = Nox.toEuint256(totalProceeds)
        //   encBatchTotalIn  = Nox.toEuint256(batchTotalIn)   // also now public post-reveal
        //   share = Nox.div(Nox.mul(intent.amountIn, encTotalProceeds), encBatchTotalIn)
        //   creditEncryptedBalance(intent.user, intent.tokenOut, share)
        //   emit PayoutCredited(intentId, intent.user)
    }
}
