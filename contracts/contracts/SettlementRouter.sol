// SPDX-License-Identifier: MIT
pragma solidity ^0.8.35;

import {IUniswapV2Router02} from "./interfaces/IUniswapV2Router02.sol";

/// @title SettlementRouter
/// @notice Executes ONE trade per batch — the net residual computed by
/// DuskpoolIntent — against the stock, unmodified Uniswap V2 Router. This is
/// the only point in the whole flow where Duskpool touches a public AMM, and
/// the only number a chain observer ever sees is the aggregate residual, not
/// any individual user's swap.
contract SettlementRouter {
    IUniswapV2Router02 public immutable uniswapRouter;
    address public immutable duskpoolIntent;

    event ResidualExecuted(
        bytes32 indexed pairKey,
        uint64 indexed batchId,
        uint256 amountIn,
        uint256 amountOut
    );
    event PayoutCredited(uint256 indexed intentId, address indexed user);

    modifier onlyIntentContract() {
        require(msg.sender == duskpoolIntent, "SettlementRouter: unauthorized");
        _;
    }

    constructor(address _uniswapRouter, address _duskpoolIntent) {
        uniswapRouter = IUniswapV2Router02(_uniswapRouter);
        duskpoolIntent = _duskpoolIntent;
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
        address[] memory path = new address[](2);
        path[0] = tokenIn;
        path[1] = tokenOut;

        // NOTE: tokenIn here is the *unwrapped* ERC-20, since Uniswap itself
        // cannot interact with confidential ERC-7984 tokens. The unwrap step
        // (cToken -> plain ERC-20, for exactly the residual amount only)
        // happens just before this call — individual users' wrapped balances
        // never get unwrapped, only the netted contract-owned residual does.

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
    /// their encrypted contribution to the batch. Now confirmed against the
    /// real Nox SDK: `mul(euint256, euint256)` and `div(euint256, euint256)`
    /// both exist, and `Nox.toEuint256(uint256)` lifts a plaintext scalar
    /// (like totalProceeds, now public post-reveal) into encrypted form so it
    /// can be multiplied against each user's still-encrypted amountIn --
    /// keeping the individual payout encrypted even though the batch total
    /// is now public. Implementation is the next task, not this one.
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
