// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice Minimal slice of the stock Uniswap V2 Router02 interface — Duskpool
/// only ever calls this, never modifies or forks it. Uniswap V2 Router02 has a
/// permanent, well-known Sepolia deployment (verify current address in Uniswap's
/// own deployment docs before wiring SettlementRouter's constructor).
interface IUniswapV2Router02 {
    function swapExactTokensForTokens(
        uint256 amountIn,
        uint256 amountOutMin,
        address[] calldata path,
        address to,
        uint256 deadline
    ) external returns (uint256[] memory amounts);

    function getAmountsOut(
        uint256 amountIn,
        address[] calldata path
    ) external view returns (uint256[] memory amounts);
}
